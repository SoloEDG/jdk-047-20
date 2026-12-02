import { useCallback, useRef, useState } from 'react';
import type { BandDocument, Grid, RehearsalPlan, RehearsalResult, RehearsalSpec } from '../../../shared/types';
import { buildTrajectory, planSignature } from './trajectory';
import { defaultConstraints, MAX_REHEARSAL_GENERATIONS, rehearse } from './planner';

export interface RehearsalState {
  spec: RehearsalSpec;
  result: RehearsalResult | null;
  confirmed: RehearsalPlan | null;
  /** 已确认拍程对应的工作区起点与签名，用于判断是否需要重新排演。 */
  origin: { grid: Grid; signature: string } | null;
}

export function useRehearsal() {
  const [spec, setSpec] = useState<RehearsalSpec>(() => ({
    generations: 32,
    constraints: defaultConstraints(),
    locks: [],
  }));
  const [result, setResult] = useState<RehearsalResult | null>(null);
  const [confirmed, setConfirmed] = useState<RehearsalPlan | null>(null);
  const origin = useRef<RehearsalState['origin']>(null);

  const run = useCallback((document: BandDocument, start: Grid, next?: Partial<RehearsalSpec>) => {
    const merged: RehearsalSpec = {
      generations: next?.generations ?? spec.generations,
      constraints: next?.constraints ?? spec.constraints,
      locks: next?.locks ?? spec.locks,
    };
    const generations = Math.min(MAX_REHEARSAL_GENERATIONS, Math.max(16, Math.round(merged.generations)));
    const bounded: RehearsalSpec = { ...merged, generations };
    setSpec(bounded);
    const trajectory = buildTrajectory(start, document, generations);
    const planned = rehearse(bounded, trajectory, document.rhythm.bpm, planSignature(document, start), start);
    setResult(planned);
    return planned;
  }, [spec]);

  const update = useCallback((document: BandDocument, start: Grid, patch: Partial<RehearsalSpec>) => {
    run(document, start, patch);
  }, [run]);

  const confirm = useCallback((plan: RehearsalPlan, start: Grid, document: BandDocument) => {
    setConfirmed(plan);
    origin.current = { grid: [...start], signature: planSignature(document, start) };
  }, []);

  const cancel = useCallback(() => {
    setConfirmed(null);
    origin.current = null;
  }, []);

  /** 规则或图案等变化后，已确认拍程失效；旧演出仍独立存档，可随时重放。 */
  const invalidate = useCallback((document: BandDocument, start: Grid) => {
    if (confirmed && origin.current && origin.current.signature !== planSignature(document, start)) {
      setConfirmed(null);
      origin.current = null;
      return true;
    }
    return false;
  }, [confirmed]);

  const reset = useCallback(() => {
    setSpec(current => ({ ...current, generations: 32, constraints: defaultConstraints(), locks: [] }));
    setResult(null);
    setConfirmed(null);
    origin.current = null;
  }, []);

  return { spec, result, confirmed, run, update, confirm, cancel, invalidate, reset };
}
