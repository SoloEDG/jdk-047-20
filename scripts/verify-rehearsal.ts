/* 纯逻辑验证脚本：npx tsx scripts/verify-rehearsal.ts */
import { makePattern } from '../src/features/grid';
import { defaultRule } from '../src/features/rules';
import { defaultVoices } from '../src/features/mapping';
import { defaultRhythm, gateNotes } from '../src/features/rhythm';
import { mapEvents } from '../src/features/mapping';
import { evolve } from '../src/features/grid';
import { buildTrajectory, planSignature, beatMs } from '../src/features/rehearsal/lib/trajectory';
import { rehearse, defaultConstraints } from '../src/features/rehearsal/lib/planner';
import { gatePlannedNotes, plannedGenerationMs } from '../src/features/rehearsal/lib/runtime';
import type { BandDocument, RehearsalSpec } from '../src/shared/types';

let failures = 0;
function check(name: string, condition: boolean, detail = '') {
  if (condition) console.log(`  ✓ ${name}`);
  else { failures++; console.error(`  ✗ ${name} ${detail}`); }
}

const document: BandDocument = {
  size: 24,
  seed: makePattern('garden', 24),
  rule: structuredClone(defaultRule),
  voices: structuredClone(defaultVoices),
  rhythm: defaultRhythm(),
};
const N = 32;
const bpm = document.rhythm.bpm;
const beat = beatMs(bpm);
const stepMs = beat / 2;

console.log('1) 轨迹构建与门控计数');
const trajectory = buildTrajectory(document.seed, document, N);
check('轨迹代数正确', trajectory.length === N);
// 独立复算第一代
const first = evolve(document.seed, document.size, document.rule);
const firstNotes = mapEvents(first.events, document.voices, document.size);
check('门控前事件数一致', trajectory[0].events === first.events.length);
for (let b = 0; b < 16; b++) {
  check(`第${b + 1}拍门控后数量一致`, trajectory[0].audible[b] === gateNotes(firstNotes, document.rhythm.gates, b).length);
}
check('可听量不超过门控前事件', trajectory.every(g => g.audible.every(a => a <= g.events)));

console.log('2) 默认约束下可行且完整覆盖');
const spec: RehearsalSpec = { generations: N, constraints: defaultConstraints(), locks: [] };
const result = rehearse(spec, trajectory, bpm, planSignature(document, document.seed), document.seed);
check('排演可行', result.feasible && !!result.plan);
const plan = result.plan!;
check('分配长度等于代数', plan.assignment.length === N);
check('每拍非空', plan.beats.every(row => row.generationCount >= 1));
const covered = plan.beats.flatMap(row => Array.from({ length: row.generationCount }, (_, i) => row.fromGeneration + i));
check('代连续且无重复无遗漏', covered.length === N && covered.every((g, i) => g === i));
check('拍号单调不减', plan.assignment.every((b, i) => i === 0 || b >= plan.assignment[i - 1]));
check('16 拍全部出现', new Set(plan.assignment).size === 16);
check('总新时间=16拍', plan.totalNewMs === 16 * beat);
check('总原时间=N×半拍', plan.totalOriginalMs === N * stepMs);

console.log('3) 每拍预览数据复算');
for (const row of plan.beats) {
  let eventsBefore = 0;
  let audibleAfter = 0;
  for (let g = row.fromGeneration; g <= row.toGeneration; g++) {
    eventsBefore += trajectory[g].events;
    audibleAfter += trajectory[g].audible[row.beat];
  }
  check(`拍${row.beat + 1}门控前计数`, row.eventsBefore === eventsBefore);
  check(`拍${row.beat + 1}门控后计数`, row.audibleAfter === audibleAfter);
  check(`拍${row.beat + 1}每代均分`, Math.abs(row.perGenerationMs - beat / row.generationCount) < 1e-9);
  check(`拍${row.beat + 1}原时间`, Math.abs(row.originalMs - row.generationCount * stepMs) < 1e-9);
}

console.log('4) 平滑目标：枚举比较 DP 与最优目标值');
function totalVariation(counts: number[]): number {
  let total = 0;
  for (let i = 1; i < counts.length; i++) total += Math.abs(beat / counts[i] - beat / counts[i - 1]);
  return total;
}
// 小枚举：N=20 时容量上界设为 2，枚举所有 16 段非空组合（每段 1~2 代）
function enumerate(n: number, beats: number, maxK: number): number[][] {
  const out: number[][] = [];
  const cur: number[] = [];
  function go(remaining: number, left: number) {
    if (left === 1) { if (remaining >= 1 && remaining <= maxK) out.push([...cur, remaining]); return; }
    for (let k = 1; k <= Math.min(maxK, remaining - (left - 1)); k++) { cur.push(k); go(remaining - k, left - 1); cur.pop(); }
  }
  go(n, beats);
  return out;
}
const smallN = 20;
const smallTraj = buildTrajectory(document.seed, document, smallN);
const loose = defaultConstraints().map(c => ({ ...c, maxAudible: 999 }));
const smallResult = rehearse({ generations: smallN, constraints: loose.map(c => ({ ...c, capacity: 2 })), locks: [] }, smallTraj, bpm, 'sig', document.seed);
const options = enumerate(smallN, 16, 2);
const best = Math.min(...options.map(totalVariation));
const dpCounts = smallResult.plan!.beats.map(r => r.generationCount);
check('DP 达到枚举最优平滑度', Math.abs(totalVariation(dpCounts) - best) < 1e-9, `dp=${totalVariation(dpCounts)} best=${best}`);

console.log('5) 容量约束被遵守');
check('每拍代数不超过容量', plan.beats.every((row, b) => row.generationCount <= spec.constraints[b].capacity));
const tight = defaultConstraints().map((c, b) => ({ ...c, capacity: b === 0 ? 1 : c.capacity }));
const tightResult = rehearse({ generations: N, constraints: tight, locks: [] }, trajectory, bpm, 'sig', document.seed);
check('收紧首拍容量仍可行', tightResult.feasible && tightResult.plan!.beats[0].generationCount === 1);
const impossibleCap = defaultConstraints().map(c => ({ ...c, capacity: 1 }));
const impossible = rehearse({ generations: N, constraints: impossibleCap, locks: [] }, trajectory, bpm, 'sig', document.seed);
check('容量总和不足时不可行并定位', !impossible.feasible && impossible.conflicts.some(c => c.code === 'global-capacity'));

console.log('6) 锁点：代必须落在指定拍');
const locks = [{ generation: 0, beat: 0 }, { generation: N - 1, beat: 15 }, { generation: 10, beat: 7 }];
const locked = rehearse({ generations: N, constraints: loose, locks }, trajectory, bpm, 'sig', document.seed);
check('带锁排演可行', locked.feasible);
check('锁点代落在指定拍', locks.every(l => locked.plan!.assignment[l.generation] === l.beat));
check('预览标记锁定拍', locked.plan!.beats.filter(r => r.locked).map(r => r.beat).sort((a, b) => a - b).join(',') === '0,7,15');

console.log('7) 冲突定位');
const badOrder = rehearse({ generations: N, constraints: loose, locks: [{ generation: 5, beat: 8 }, { generation: 6, beat: 4 }] }, trajectory, bpm, 'sig', document.seed);
check('锁点拍序倒退被定位', !badOrder.feasible && badOrder.conflicts.some(c => c.code === 'lock-order'));
const outRange = rehearse({ generations: N, constraints: loose, locks: [{ generation: 99, beat: 0 }] }, trajectory, bpm, 'sig', document.seed);
check('锁点越界被定位', !outRange.feasible && outRange.conflicts.some(c => c.code === 'lock-out-of-range'));
// 强制可听量下限高于该拍任何容量内分段可达值
let beatZeroMax = 0;
for (let i = 0; i < N; i++) {
  let sum = 0;
  for (let k = 1; k <= 8 && i + k <= N; k++) {
    sum += trajectory[i + k - 1].audible[0];
    beatZeroMax = Math.max(beatZeroMax, sum);
  }
}
const impossibleAudible = defaultConstraints().map((c, b) => b === 0 ? { ...c, minAudible: beatZeroMax + 10, maxAudible: 999 } : { ...c, maxAudible: 999 });
const aud = rehearse({ generations: N, constraints: impossibleAudible, locks: [] }, trajectory, bpm, 'sig', document.seed);
check('可听量下限不可达被定位', !aud.feasible && aud.conflicts.some(c => c.code === 'beat-audible' && c.beat === 0));
// 相邻两代锁同一拍但该拍容量仅 1 代 -> 锁点容量冲突
const capOne = defaultConstraints().map((c, b) => ({ ...c, capacity: b === 3 ? 1 : 8, maxAudible: 999 }));
const lockCap = rehearse({ generations: N, constraints: capOne, locks: [{ generation: 7, beat: 3 }, { generation: 8, beat: 3 }] }, trajectory, bpm, 'sig', document.seed);
check('锁点超容量被定位', !lockCap.feasible && lockCap.conflicts.some(c => c.code === 'lock-capacity'));
// 同拍多代在容量足够时合法
const capFine = defaultConstraints().map(c => ({ ...c, maxAudible: 999 }));
const sameBeat = rehearse({ generations: N, constraints: capFine, locks: [{ generation: 7, beat: 3 }, { generation: 8, beat: 3 }] }, trajectory, bpm, 'sig', document.seed);
check('同拍多代锁点合法', sameBeat.feasible && sameBeat.plan!.assignment[7] === 3 && sameBeat.plan!.assignment[8] === 3);

console.log('8) 运行时：门控按拍、拍内均分');
let live = document.seed;
const outputs = [];
for (let g = 0; g < N; g++) {
  const out = evolve(live, document.size, document.rule);
  outputs.push(out);
  live = out.grid;
}
for (const row of plan.beats) {
  for (let g = row.fromGeneration; g <= row.toGeneration; g++) {
    const out = outputs[g];
    const notes = gatePlannedNotes(out.events, plan, document.voices, document.size, document.rhythm.gates, g);
    const expected = gateNotes(mapEvents(out.events, document.voices, document.size), document.rhythm.gates, row.beat);
    check(`代${g}按拍${row.beat + 1}门控`, notes.length === expected.length);
    check(`代${g}每代用时`, Math.abs(plannedGenerationMs(plan, g) - beat / row.generationCount) < 1e-9);
  }
}

console.log('9) 稀疏段更快、密集段舒展的定性检查');
const perGen = plan.beats.map(r => r.perGenerationMs);
const eventDensity = plan.beats.map(r => r.eventsBefore / r.generationCount);
// 相关系数：事件密度与每代用时应呈正相关（约束允许时）
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const mx = mean(eventDensity); const my = mean(perGen);
let cov = 0; let vx = 0; let vy = 0;
eventDensity.forEach((x, i) => { cov += (x - mx) * (perGen[i] - my); vx += (x - mx) ** 2; vy += (perGen[i] - my) ** 2; });
const corr = cov / Math.sqrt(vx * vy);
console.log(`  密度-每代用时相关系数 = ${corr.toFixed(3)}`);
check('相关系数为正', corr > 0, `corr=${corr}`);

if (failures) { console.error(`\n${failures} 项验证失败`); process.exit(1); }
console.log('\n全部验证通过');
