import type { Note, Rhythm } from '../../../shared/types';
export function stepDuration(rhythm: Rhythm): number {
  return 60000 / rhythm.bpm / 2;
}
export function gateNotes(notes: Note[], gates: boolean[][], step: number): Note[] {
  return notes.filter(note => gates[note.region][step]);
}
export function toggleGate(rhythm: Rhythm, region: number, step: number): Rhythm {
  return {
    ...rhythm,
    gates: rhythm.gates.map((row, index) => index === region ? row.map((on, column) => column === step ? !on : on) : row),
  };
}
