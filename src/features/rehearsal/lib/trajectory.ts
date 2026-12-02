import type { BandDocument, Grid, RehearsalGeneration } from '../../../shared/types';
import { evolve } from '../../grid';
import { mapEvents } from '../../mapping';
import { gateNotes, stepDuration } from '../../rhythm';
import { gridHash } from '../../../shared/grid';

export const BEAT_COUNT = 16;

/**
 * 从当前网格出发，按当前规则预演化 generations 代。
 * 每代的变化（含跨声部的出生与消亡）整体保留，并分别按 16 个拍的门控列
 * 计算门控后的实际可听量——代是原子单位，门控只改变可听量，不拆代。
 */
export function buildTrajectory(start: Grid, document: BandDocument, generations: number): RehearsalGeneration[] {
  const result: RehearsalGeneration[] = [];
  let grid = [...start];
  for (let generation = 0; generation < generations; generation++) {
    const output = evolve(grid, document.size, document.rule);
    const notes = mapEvents(output.events, document.voices, document.size);
    const audible = Array.from({ length: BEAT_COUNT }, (_, beat) => gateNotes(notes, document.rhythm.gates, beat).length);
    result.push({
      generation,
      events: output.events.length,
      audible,
      outputHash: gridHash(output.grid),
    });
    grid = output.grid;
  }
  return result;
}

/** 规则、图案、声部或门控一旦改变，已确认的拍程即失效，需重新排演。 */
export function planSignature(document: BandDocument, start: Grid): string {
  return JSON.stringify({
    seed: gridHash(start),
    rule: document.rule,
    voices: document.voices,
    rhythm: document.rhythm,
  });
}

export function beatMs(bpm: number): number {
  return stepDuration({ bpm, gates: [] }) * 2;
}
