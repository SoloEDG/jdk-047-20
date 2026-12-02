import type {
  BeatConstraint,
  PlanConflict,
  RehearsalGeneration,
  RehearsalLock,
  RehearsalPlan,
  RehearsalResult,
  RehearsalSpec,
  RehearsalBeat,
} from '../../../shared/types';
import { BEAT_COUNT, beatMs } from './trajectory';

export const MAX_REHEARSAL_GENERATIONS = 256;
const INFINITY = Number.POSITIVE_INFINITY;

export function defaultConstraints(): BeatConstraint[] {
  return Array.from({ length: BEAT_COUNT }, () => ({ minAudible: 0, maxAudible: 32, capacity: 8 }));
}

interface DpOptions { useMin: boolean; useMax: boolean; useLocks: boolean; useCapacity: boolean }

interface SegmentRule {
  lockBeat: Int8Array;
  locksByBeat: number[][];
}

function buildLockRules(trajectory: RehearsalGeneration[], locks: RehearsalLock[]): SegmentRule {
  const lockBeat = new Int8Array(trajectory.length).fill(-1);
  const locksByBeat = Array.from({ length: BEAT_COUNT }, () => [] as number[]);
  for (const lock of locks) {
    lockBeat[lock.generation] = lock.beat;
    locksByBeat[lock.beat].push(lock.generation);
  }
  return { lockBeat, locksByBeat };
}

function segmentAudible(trajectory: RehearsalGeneration[], from: number, count: number, beat: number): number {
  let sum = 0;
  for (let g = from; g < from + count; g++) sum += trajectory[g].audible[beat];
  return sum;
}

function lockAccepts(rule: SegmentRule, from: number, count: number, beat: number): boolean {
  for (let g = from; g < from + count; g++) {
    const locked = rule.lockBeat[g];
    if (locked !== -1 && locked !== beat) return false;
  }
  for (const g of rule.locksByBeat[beat]) {
    if (g < from || g >= from + count) return false;
  }
  return true;
}

/**
 * 动态规划：把连续的 N 代有序、完整地切给 16 个拍，每拍非空。
 * 状态 dp[b][i] = 前 b 拍已放入 i 代时，相邻拍每代用时突变总量的最小值。
 * 代作为原子整体进入同一拍，不拆代、不按声部分拍。
 */
function runDp(
  trajectory: RehearsalGeneration[],
  constraints: BeatConstraint[],
  rule: SegmentRule,
  bpm: number,
  options: DpOptions,
): number[] | null {
  const n = trajectory.length;
  const beat = beatMs(bpm);
  const dp = Array.from({ length: BEAT_COUNT + 1 }, () => new Array<number>(n + 1).fill(INFINITY));
  const parent = Array.from({ length: BEAT_COUNT }, () => new Array<number>(n + 1).fill(-1));
  dp[0][0] = 0;
  for (let b = 0; b < BEAT_COUNT; b++) {
    const limit = options.useCapacity ? constraints[b].capacity : n;
    for (let i = 0; i <= n; i++) {
      if (dp[b][i] === INFINITY) continue;
      for (let k = 1; k <= limit && i + k <= n; k++) {
        if (options.useLocks && !lockAccepts(rule, i, k, b)) continue;
        if (options.useMin || options.useMax) {
          const audible = segmentAudible(trajectory, i, k, b);
          if (options.useMin && audible < constraints[b].minAudible) continue;
          if (options.useMax && audible > constraints[b].maxAudible) continue;
        }
        let cost = 0;
        if (b > 0) {
          const previousK = parent[b - 1][i];
          if (previousK <= 0) continue;
          cost = dp[b][i] + Math.abs(beat / k - beat / previousK);
        }
        if (cost < dp[b + 1][i + k]) {
          dp[b + 1][i + k] = cost;
          parent[b][i + k] = k;
        }
      }
    }
  }
  if (dp[BEAT_COUNT][n] === INFINITY) return null;
  const counts = new Array<number>(BEAT_COUNT).fill(0);
  let remaining = n;
  for (let b = BEAT_COUNT - 1; b >= 0; b--) {
    const k = parent[b][remaining];
    if (k <= 0) return null;
    counts[b] = k;
    remaining -= k;
  }
  return counts;
}

function validateLocks(spec: RehearsalSpec): PlanConflict[] {
  const conflicts: PlanConflict[] = [];
  const seen = new Set<number>();
  for (const lock of spec.locks) {
    if (!Number.isInteger(lock.generation) || lock.generation < 0 || lock.generation >= spec.generations
      || !Number.isInteger(lock.beat) || lock.beat < 0 || lock.beat >= BEAT_COUNT) {
      conflicts.push({ code: 'lock-out-of-range', message: `锁点第 ${lock.generation} 代→第 ${lock.beat + 1} 拍超出固定代数或拍号范围。`, lock: { ...lock } });
      continue;
    }
    if (seen.has(lock.generation)) {
      conflicts.push({ code: 'lock-order', message: `第 ${lock.generation} 代被重复锁定，每代只能属于一个拍。`, lock: { ...lock } });
    }
    seen.add(lock.generation);
  }
  const ordered = spec.locks
    .filter(lock => lock.generation >= 0 && lock.generation < spec.generations && lock.beat >= 0 && lock.beat < BEAT_COUNT)
    .sort((a, b) => a.generation - b.generation);
  for (let i = 1; i < ordered.length; i++) {
    // 同拍可容纳多代，因此拍号只要求非递减；严格倒退才破坏演化顺序。
    if (ordered[i].beat < ordered[i - 1].beat) {
      conflicts.push({
        code: 'lock-order',
        message: `锁点冲突：第 ${ordered[i - 1].generation} 代在第 ${ordered[i - 1].beat + 1} 拍，第 ${ordered[i].generation} 代却在第 ${ordered[i].beat + 1} 拍，演化顺序要求拍号不可倒退。`,
        lock: { ...ordered[i] },
      });
    }
  }
  return conflicts;
}

export function rehearse(
  spec: RehearsalSpec,
  trajectory: RehearsalGeneration[],
  bpm: number,
  signature: string,
  seed: RehearsalPlan['seed'],
): RehearsalResult {
  const conflicts = validateLocks(spec);
  const n = spec.generations;
  const capacityConflict = n < BEAT_COUNT
    || spec.constraints.some(constraint => constraint.capacity < 1)
    || spec.constraints.reduce((sum, constraint) => sum + constraint.capacity, 0) < n;
  if (capacityConflict) {
    conflicts.push({ code: 'global-capacity', message: `16 个拍均须容纳至少一代且总容量不小于 ${n} 代；当前总容量 ${spec.constraints.reduce((sum, c) => sum + c.capacity, 0)}，请调整容量或固定代数（至少 ${BEAT_COUNT} 代）。` });
  }
  if (conflicts.length > 0) return { feasible: false, plan: null, conflicts };

  const rule = buildLockRules(trajectory, spec.locks);
  const full = runDp(trajectory, spec.constraints, rule, bpm, { useMin: true, useMax: true, useLocks: true, useCapacity: true });
  if (full) {
    return { feasible: true, plan: buildPlan(spec, trajectory, full, rule, bpm, signature, seed), conflicts: [] };
  }

  // 分层放宽约束，定位无法兼容的来源。
  const withoutMin = runDp(trajectory, spec.constraints, rule, bpm, { useMin: false, useMax: true, useLocks: true, useCapacity: true });
  if (withoutMin) {
    for (let b = 0; b < BEAT_COUNT; b++) {
      const from = withoutMin.slice(0, b).reduce((sum, k) => sum + k, 0);
      const audible = segmentAudible(trajectory, from, withoutMin[b], b);
      if (audible < spec.constraints[b].minAudible) {
        conflicts.push({ code: 'beat-audible', beat: b, message: `第 ${b + 1} 拍要求至少 ${spec.constraints[b].minAudible} 个可听变化，但在其余约束下该拍的可行分段只能凑出 ${audible} 个。` });
      }
    }
    return { feasible: false, plan: null, conflicts };
  }
  const locksOnly = runDp(trajectory, spec.constraints, rule, bpm, { useMin: false, useMax: false, useLocks: true, useCapacity: true });
  if (!locksOnly) {
    for (const lock of spec.locks) {
      const reduced = spec.locks.filter(item => item !== lock);
      const probeRule = buildLockRules(trajectory, reduced);
      const probe = runDp(trajectory, spec.constraints, probeRule, bpm, { useMin: false, useMax: false, useLocks: true, useCapacity: true });
      if (probe) {
        conflicts.push({ code: 'lock-capacity', beat: lock.beat, generation: lock.generation, lock: { ...lock }, message: `锁点第 ${lock.generation} 代→第 ${lock.beat + 1} 拍与拍容量或其它锁点无法兼容，解除该锁点后即可排演。` });
      }
    }
    if (conflicts.length === 0) conflicts.push({ code: 'global-capacity', message: '拍容量组合无法容纳全部代数，请放宽容量上限。' });
    return { feasible: false, plan: null, conflicts };
  }
  const withoutLocks = runDp(trajectory, spec.constraints, buildLockRules(trajectory, []), bpm, { useMin: false, useMax: true, useLocks: false, useCapacity: true });
  if (withoutLocks) {
    for (const lock of spec.locks) {
      const reduced = spec.locks.filter(item => item !== lock);
      const probe = runDp(trajectory, spec.constraints, buildLockRules(trajectory, reduced), bpm, { useMin: false, useMax: true, useLocks: true, useCapacity: true });
      if (probe) {
        conflicts.push({ code: 'lock-audible', beat: lock.beat, generation: lock.generation, lock: { ...lock }, message: `锁点第 ${lock.generation} 代→第 ${lock.beat + 1} 拍超出该拍可听量上限（该代门控后 ${trajectory[lock.generation].audible[lock.beat]} 音，上限 ${spec.constraints[lock.beat].maxAudible}）。` });
      }
    }
    if (conflicts.length === 0) conflicts.push({ code: 'beat-audible', message: '锁点与可听量区间无法同时满足，请放宽上限或调整锁点。' });
    return { feasible: false, plan: null, conflicts };
  }
  for (let b = 0; b < BEAT_COUNT; b++) {
    conflicts.push({ code: 'beat-capacity', beat: b, message: `第 ${b + 1} 拍的可听量上限 ${spec.constraints[b].maxAudible} 过低，任何容量内的分段都超过该上限。` });
  }
  return { feasible: false, plan: null, conflicts };
}

function buildPlan(
  spec: RehearsalSpec,
  trajectory: RehearsalGeneration[],
  counts: number[],
  rule: SegmentRule,
  bpm: number,
  seedHash: string,
  seed: RehearsalPlan['seed'],
): RehearsalPlan {
  const beat = beatMs(bpm);
  const stepMs = beat / 2;
  const assignment = new Array<number>(trajectory.length).fill(0);
  const beats: RehearsalBeat[] = [];
  let cursor = 0;
  for (let b = 0; b < BEAT_COUNT; b++) {
    const count = counts[b];
    const from = cursor;
    const to = cursor + count;
    let eventsBefore = 0;
    for (let g = from; g < to; g++) {
      assignment[g] = b;
      eventsBefore += trajectory[g].events;
    }
    beats.push({
      beat: b,
      fromGeneration: from,
      toGeneration: to - 1,
      generationCount: count,
      eventsBefore,
      audibleAfter: segmentAudible(trajectory, from, count, b),
      originalMs: count * stepMs,
      newMs: beat,
      perGenerationMs: beat / count,
      locked: rule.locksByBeat[b].length > 0,
    });
    cursor = to;
  }
  return {
    version: 1,
    id: crypto.randomUUID(),
    bpm,
    generations: trajectory.length,
    signature: seedHash,
    seed: [...seed],
    assignment,
    beats,
    locks: spec.locks.map(lock => ({ ...lock })),
    totalOriginalMs: trajectory.length * stepMs,
    totalNewMs: BEAT_COUNT * beat,
    trajectory,
  };
}
