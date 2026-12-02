import { Fragment } from 'react';
import type { BeatConstraint, RehearsalLock, RehearsalPlan, RehearsalResult, RehearsalSpec } from '../../../shared/types';
import { BEAT_COUNT } from '../lib/trajectory';
import { MAX_REHEARSAL_GENERATIONS } from '../lib/planner';

interface Props {
  spec: RehearsalSpec;
  result: RehearsalResult | null;
  confirmed: RehearsalPlan | null;
  generation: number;
  disabled: boolean;
  onRun: () => void;
  onConfirm: () => void;
  onCancel: () => void;
  onReset: () => void;
  onGenerations: (value: number) => void;
  onConstraint: (beat: number, patch: Partial<BeatConstraint>) => void;
  onLock: (beat: number, generation: number) => void;
  onRemoveLock: (lock: RehearsalLock) => void;
}

function formatMs(value: number): string {
  return value >= 1000 ? `${(value / 1000).toFixed(2)}s` : `${Math.round(value)}ms`;
}

export function RehearsalPanel(props: Props) {
  const { spec, result, confirmed } = props;
  const plan = result?.plan ?? null;
  return <section className="panel rehearsal-panel" aria-label="拍程排演">
    <div className="section-heading">
      <div><h2>拍程排演</h2><p className="hint">固定代数连续切给 16 拍 · 每代整体入拍，门控后再算可听量 · 优先平滑相邻拍每代用时</p></div>
      <span className={`small-label ${confirmed ? 'confirmed' : ''}`}>{confirmed ? '拍程已确认' : '未确认'}</span>
    </div>
    <div className="rehearsal-controls">
      <label>固定代数
        <input aria-label="固定代数" type="number" min={16} max={MAX_REHEARSAL_GENERATIONS} value={spec.generations} disabled={props.disabled}
          onChange={e => props.onGenerations(Math.min(MAX_REHEARSAL_GENERATIONS, Math.max(16, Number(e.target.value) || 16)))}/>
      </label>
      <button onClick={props.onRun} disabled={props.disabled}>重新排演</button>
      <button className="confirm-button" onClick={props.onConfirm} disabled={props.disabled || !result?.feasible || !plan}>确认拍程</button>
      {confirmed && <button onClick={props.onCancel} disabled={props.disabled}>退出拍程</button>}
      <button onClick={props.onReset} disabled={props.disabled}>清空排演</button>
    </div>
    <div className="constraint-table-wrap">
      <table className="constraint-table">
        <thead><tr><th>拍</th><th>可听量≥</th><th>可听量≤</th><th>容量(代)</th><th>锁定代</th></tr></thead>
        <tbody>
          {Array.from({ length: BEAT_COUNT / 2 }, (_, row) => [row, row + BEAT_COUNT / 2]).map(pair => <tr key={pair[0]}>
            {pair.map(beat => {
              const constraint = spec.constraints[beat];
              const lockedGens = spec.locks.filter(lock => lock.beat === beat).map(lock => lock.generation);
              return <Fragment key={beat}>
                <td className={`beat-no ${lockedGens.length ? 'locked' : ''}`}>{beat + 1}</td>
                <td><input aria-label={`第${beat + 1}拍可听量下限`} type="number" min={0} max={64} value={constraint.minAudible} disabled={props.disabled}
                  onChange={e => props.onConstraint(beat, { minAudible: Math.max(0, Number(e.target.value) || 0) })}/></td>
                <td><input aria-label={`第${beat + 1}拍可听量上限`} type="number" min={0} max={64} value={constraint.maxAudible} disabled={props.disabled}
                  onChange={e => props.onConstraint(beat, { maxAudible: Math.max(0, Number(e.target.value) || 0) })}/></td>
                <td><input aria-label={`第${beat + 1}拍容量`} type="number" min={1} max={MAX_REHEARSAL_GENERATIONS} value={constraint.capacity} disabled={props.disabled}
                  onChange={e => props.onConstraint(beat, { capacity: Math.max(1, Number(e.target.value) || 1) })}/></td>
                <td className="mono lock-cell">{lockedGens.length ? lockedGens.join(',') : '—'}</td>
              </Fragment>;
            })}
          </tr>)}
        </tbody>
      </table>
    </div>
    <div className="lock-editor">
      <span className="hint">锁住少量细胞事件所属的拍：</span>
      <LockEditor spec={spec} disabled={props.disabled} onLock={props.onLock} onRemoveLock={props.onRemoveLock}/>
    </div>
    {result && !result.feasible && <div className="rehearsal-conflicts" role="alert">
      <strong>无法兼容的锁点 / 约束：</strong>
      <ul>{result.conflicts.map((conflict, index) => <li key={index}>{conflict.message}</li>)}</ul>
    </div>}
    {result?.feasible && plan && <>
      <p className="hint rehearsal-summary">
        {plan.generations} 代 · 原时间 {formatMs(plan.totalOriginalMs)} → 新时间 {formatMs(plan.totalNewMs)}（均为 16 拍 / {plan.bpm} BPM）
        {confirmed ? ' · 已按此对应推进画面、声音与录制' : ''}
      </p>
      <div className="rehearsal-table-wrap">
        <table className="rehearsal-table">
          <thead><tr><th>拍</th><th>所用代</th><th>代数</th><th>门控前</th><th>门控后</th><th>原时间</th><th>新时间</th><th>每代用时</th><th>锁</th></tr></thead>
          <tbody>
            {plan.beats.map(row => {
              const last = Math.max(0, props.generation - 1);
              const current = last >= row.fromGeneration && last <= row.toGeneration;
              return <tr key={row.beat} className={`${row.locked ? 'locked' : ''} ${current ? 'current-beat' : ''}`}>
                <td>{row.beat + 1}</td>
                <td className="mono">{row.fromGeneration}–{row.toGeneration}</td>
                <td className="mono">{row.generationCount}</td>
                <td className="mono">{row.eventsBefore}</td>
                <td className="mono strong">{row.audibleAfter}</td>
                <td className="mono">{formatMs(row.originalMs)}</td>
                <td className="mono">{formatMs(row.newMs)}</td>
                <td className="mono">{formatMs(row.perGenerationMs)}</td>
                <td>{row.locked ? '🔒' : ''}</td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>
    </>}
    {!result && <p className="empty-takes">设置每拍可听量范围与容量，锁住少量代后点击“重新排演”。</p>}
  </section>;
}

function LockEditor({ spec, disabled, onLock, onRemoveLock }: { spec: RehearsalSpec; disabled: boolean; onLock: (beat: number, generation: number) => void; onRemoveLock: (lock: RehearsalLock) => void }) {
  return <div className="lock-rows">
    {spec.locks.map(lock => <div className="lock-row" key={`${lock.generation}-${lock.beat}`}>
      <span className="mono">第 {lock.generation} 代 → 第 {lock.beat + 1} 拍</span>
      <button aria-label={`移除锁点第${lock.generation}代`} disabled={disabled} onClick={() => onRemoveLock(lock)}>×</button>
    </div>)}
    <LockAdd spec={spec} disabled={disabled} onAdd={onLock}/>
  </div>;
}

function LockAdd({ spec, disabled, onAdd }: { spec: RehearsalSpec; disabled: boolean; onAdd: (beat: number, generation: number) => void }) {
  return <div className="lock-add">
    <input aria-label="锁定代号" type="number" min={0} max={spec.generations - 1} placeholder="代" className="lock-input"/>
    <input aria-label="锁定拍号" type="number" min={1} max={BEAT_COUNT} placeholder="拍" className="lock-input"/>
    <button disabled={disabled} onClick={event => {
      const inputs = (event.currentTarget.parentElement?.querySelectorAll('input') ?? []) as HTMLInputElement[];
      const generation = Number(inputs[0]?.value);
      const beat = Number(inputs[1]?.value) - 1;
      if (Number.isInteger(generation) && generation >= 0 && generation < spec.generations && Number.isInteger(beat) && beat >= 0 && beat < BEAT_COUNT) {
        onAdd(beat, generation);
        inputs.forEach(input => { input.value = ''; });
      }
    }}>加锁</button>
  </div>;
}
