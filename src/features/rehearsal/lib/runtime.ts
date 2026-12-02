import type { Note, RehearsalPlan, Voice, CellEvent } from '../../../shared/types';
import { gateNotes } from '../../rhythm';
import { mapEvents } from '../../mapping';
import { beatMs } from './trajectory';

/** 确认拍程后，代的门控按其所属拍取值，而不是 generation % 16。 */
export function gatePlannedNotes(
  events: CellEvent[],
  plan: RehearsalPlan,
  voices: Voice[],
  size: number,
  gates: boolean[][],
  generation: number,
): Note[] {
  const notes = mapEvents(events, voices, size);
  const beat = plan.assignment[generation] ?? generation % 16;
  return gateNotes(notes, gates, beat);
}

/** 拍内各代均分这一拍。 */
export function plannedGenerationMs(plan: RehearsalPlan, generation: number): number {
  const beat = plan.assignment[generation];
  if (beat === undefined) return beatMs(plan.bpm) / 2;
  return plan.beats[beat].perGenerationMs;
}
