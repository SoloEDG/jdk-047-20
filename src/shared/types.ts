export type Grid = number[];
export type Boundary = 'wrap' | 'wall';
export interface Rule { birth: number[]; survive: number[]; boundary: Boundary }
export type Instrument = 'bell' | 'pluck' | 'bass' | 'drum';
export type EventKind = 'birth' | 'death';
export interface CellEvent { index: number; x: number; y: number; kind: EventKind }
export interface Voice {
  name: string;
  birth: Instrument;
  death: Instrument;
  root: number;
  gain: number;
  muted: boolean;
}
export interface Rhythm { bpm: number; gates: boolean[][] }
/** 单个拍的用户约束：可听变化量闭区间与最多容纳的完整代数。 */
export interface BeatConstraint { minAudible: number; maxAudible: number; capacity: number }
export interface RehearsalLock { generation: number; beat: number }
/** 排演请求：固定代数、每拍约束、锁住少量细胞事件所属的拍。 */
export interface RehearsalSpec {
  generations: number;
  constraints: BeatConstraint[];
  locks: RehearsalLock[];
}
export interface RehearsalGeneration {
  generation: number;
  events: number;
  /** 按 16 个拍的门控列分别计算的门控后可听量，下标即拍号。 */
  audible: number[];
  outputHash: string;
}
export interface RehearsalBeat {
  beat: number;
  fromGeneration: number;
  toGeneration: number;
  generationCount: number;
  eventsBefore: number;
  audibleAfter: number;
  originalMs: number;
  newMs: number;
  perGenerationMs: number;
  locked: boolean;
}
export interface PlanConflict {
  code: 'lock-out-of-range' | 'lock-order' | 'lock-capacity' | 'lock-audible' | 'global-capacity' | 'beat-audible' | 'beat-capacity';
  message: string;
  beat?: number;
  generation?: number;
  lock?: RehearsalLock;
}
export interface RehearsalPlan {
  version: 1;
  id: string;
  bpm: number;
  generations: number;
  signature: string;
  seed: Grid;
  assignment: number[];
  beats: RehearsalBeat[];
  locks: RehearsalLock[];
  totalOriginalMs: number;
  totalNewMs: number;
  trajectory: RehearsalGeneration[];
}
export interface RehearsalResult {
  feasible: boolean;
  plan: RehearsalPlan | null;
  conflicts: PlanConflict[];
}
export interface BandDocument {
  size: number;
  seed: Grid;
  rule: Rule;
  voices: Voice[];
  rhythm: Rhythm;
}
export interface Note {
  index: number;
  region: number;
  kind: EventKind;
  instrument: Instrument;
  midi: number;
  pan: number;
  gain: number;
  duration: number;
}
export interface PerformanceFrame {
  generation: number;
  input: Grid;
  rule: Rule;
  voices: Voice[];
  rhythm: Rhythm;
  outputHash: string;
  /** 确认拍程后该代所属的拍（16 拍）；旧演出缺省，按旧的逐代步进逻辑重放。 */
  beat?: number;
  /** 该代实际占用的毫秒；旧演出缺省，按 BPM 的半拍计算。 */
  stepMs?: number;
}
export interface Performance {
  version: 1;
  id: string;
  name: string;
  created: string;
  size: number;
  frames: PerformanceFrame[];
}
export interface Evolution {
  grid: Grid;
  events: CellEvent[];
}
