export { RehearsalPanel } from './ui/RehearsalPanel';
export { useRehearsal } from './lib/useRehearsal';
export { buildTrajectory, planSignature, beatMs, BEAT_COUNT } from './lib/trajectory';
export { rehearse, defaultConstraints, MAX_REHEARSAL_GENERATIONS } from './lib/planner';
export { gatePlannedNotes, plannedGenerationMs } from './lib/runtime';