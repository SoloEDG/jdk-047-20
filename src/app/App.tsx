import { useEffect, useRef, useState } from 'react';
import type { Performance, Grid, BandDocument } from '../shared/types';
import { frameDocument } from '../shared/copy';
import { gridHash } from '../shared/grid';
import { RulesPanel } from '../features/rules';
import { GridPanel, evolve, makePattern, paintLine } from '../features/grid';
import type { PatternName } from '../features/grid';
import { MappingPanel, createAudioEngine, mapEvents } from '../features/mapping';
import { RhythmPanel, gateNotes, stepDuration } from '../features/rhythm';
import { RecordingPanel, appendFrame, createTake, exportPerformance, MAX_FRAMES } from '../features/recording';
import { RehearsalPanel, useRehearsal, planSignature, plannedGenerationMs } from '../features/rehearsal';
import type { BeatConstraint, RehearsalLock } from '../shared/types';
import { useBand } from './useBand';
import { useArchive } from './useArchive';
import { useTransport } from './useTransport';
import { TransportBar } from './TransportBar';
export function App() {
  const band = useBand();
  const archive = useArchive();
  const rehearsal = useRehearsal();
  const engine = useRef<ReturnType<typeof createAudioEngine> | null>(null);
  engine.current ??= createAudioEngine();
  const [sound, setSound] = useState(false);
  const audible = useRef(false);
  const [busy, setBusy] = useState(false);
  const operation = useRef(0);
  const [recording, setRecording] = useState(false);
  const take = useRef<Performance | null>(null);
  const [frameCount, setFrameCount] = useState(0);
  const [replaying, setReplaying] = useState(false);
  const [replayIndex, setReplayIndex] = useState(0);
  const replay = useRef<{ take: Performance; index: number; saved: { document: BandDocument; grid: Grid; generation: number } } | null>(null);
  const randomSeed = useRef(47);
  const soundRef = useRef(sound);
  soundRef.current = sound;
  useEffect(() => () => { engine.current?.dispose(); }, []);
  function finishRecording() {
    if (take.current?.frames.length) archive.store(take.current);
    else archive.setStatus('录制尚未包含演化，可单步或开始演奏。');
    take.current = null;
    setRecording(false);
  }
  function endReplay() {
    const active = replay.current;
    if (active) band.restore(active.saved);
    replay.current = null;
    setReplaying(false);
    if (rehearsal.confirmed && active) {
      rehearsal.confirm(rehearsal.confirmed, active.saved.grid, active.saved.document);
    }
    archive.setStatus('重放结束，已回到演出前的工作区。');
  }
  /** gateStep 为门控列编号：常规演奏取 generation % 16，确认拍程或重放取该代所属拍。 */
  function publish(document: BandDocument, input: Grid, generation: number, gateStep: number) {
    const output = evolve(input, document.size, document.rule);
    const notes = gateNotes(mapEvents(output.events, document.voices, document.size), document.rhythm.gates, gateStep);
    band.updateGrid(output.grid, generation + 1);
    band.setEvents(output.events);
    band.setNotes(notes);
    if (audible.current) engine.current?.play(notes);
    return output;
  }
  function tick(): number | null {
    const active = replay.current;
    if (active) {
      const frame = active.take.frames[active.index];
      if (!frame) { endReplay(); return null; }
      const document = frameDocument(frame, active.take.size);
      const verified = evolve(frame.input, document.size, document.rule);
      if (gridHash(verified.grid) !== frame.outputHash) {
        endReplay(); archive.setStatus('录制校验失败，已恢复工作区。'); return null;
      }
      band.updateDocument(document);
      publish(document, frame.input, frame.generation, frame.beat ?? frame.generation % 16);
      active.index++;
      setReplayIndex(active.index);
      return frame.stepMs ?? stepDuration(frame.rhythm);
    }
    const { document, grid, generation } = band.current.current;
    const plan = rehearsal.confirmed;
    const inPlan = plan && plan.signature === planSignature(document, grid) && generation < plan.generations;
    const plannedBeat = inPlan ? plan!.assignment[generation] : undefined;
    const output = publish(document, grid, generation, plannedBeat ?? generation % 16);
    if (take.current) {
      take.current = appendFrame(take.current, document, grid, generation, output.grid,
        plannedBeat === undefined ? undefined : { beat: plannedBeat, stepMs: plannedGenerationMs(plan!, generation) });
      setFrameCount(take.current.frames.length);
      if (take.current.frames.length === MAX_FRAMES) finishRecording();
    }
    if (plan && generation + 1 >= plan.generations) {
      archive.setStatus('确认拍程的固定代数已演完，演奏停止。');
      transport.stop();
      return null;
    }
    return plannedBeat === undefined ? stepDuration(document.rhythm) : plannedGenerationMs(plan!, generation);
  }
  const transport = useTransport(tick, () => engine.current?.stop());
  async function enableSound(): Promise<boolean> {
    try { await engine.current?.unlock(); return true; }
    catch { archive.setStatus('浏览器未能启动声音，可继续无声演化。'); return false; }
  }
  async function play() {
    if (transport.running) { transport.stop(); return; }
    const token = ++operation.current;
    setBusy(true);
    if (soundRef.current) audible.current = await enableSound();
    if (token === operation.current) transport.start();
    setBusy(false);
  }
  function reset() {
    operation.current++;
    transport.stop();
    if (replay.current) endReplay();
    else {
      rehearsal.cancel();
      band.updateGrid([...band.current.current.document.seed], 0);
      band.setEvents([]); band.setNotes([]);
    }
  }
  function applyDocument(next: BandDocument) {
    const current = band.current.current;
    if (rehearsal.invalidate(next, current.grid)) archive.setStatus('规则或编排已改变，已确认拍程失效，请重新排演；旧演出仍可独立重放。');
    band.updateDocument(next);
  }
  function pattern(name: PatternName) {
    transport.stop();
    const document = band.current.current.document;
    const grid = makePattern(name, document.size, randomSeed.current++);
    if (rehearsal.invalidate({ ...document, seed: [...grid] }, grid)) archive.setStatus('图案已改变，已确认拍程失效，请重新排演；旧演出仍可独立重放。');
    band.updateDocument({ ...document, seed: [...grid] });
    band.updateGrid(grid, 0); band.setEvents([]); band.setNotes([]);
  }
  function paint(from: number, to: number, value: number) {
    const document = band.current.current.document;
    const grid = paintLine(band.current.current.grid, document.size, from, to, value);
    if (band.current.current.generation === 0) {
      if (rehearsal.invalidate({ ...document, seed: [...grid] }, grid)) archive.setStatus('网格已修改，已确认拍程失效，请重新排演。');
      band.updateDocument({ ...document, seed: [...grid] });
    }
    band.updateGrid(grid);
  }
  function beginReplay(selected: Performance) {
    transport.stop();
    replay.current = { take: selected, index: 0, saved: structuredClone(band.current.current) };
    setReplaying(true); setReplayIndex(0); transport.start();
  }
  const currentDocument = band.current.current.document;
  const currentGrid = band.current.current.grid;
  const activePlan = rehearsal.confirmed && rehearsal.confirmed.signature === planSignature(currentDocument, currentGrid) ? rehearsal.confirmed : null;
  const lastGeneration = Math.max(0, band.generation - 1);
  const activeStep = activePlan ? (activePlan.assignment[lastGeneration] ?? lastGeneration % 16) : lastGeneration % 16;
  function runRehearsal() {
    rehearsal.run(currentDocument, currentGrid);
  }
  function confirmRehearsal() {
    const planned = rehearsal.result?.plan;
    if (!planned) return;
    rehearsal.confirm(planned, currentGrid, currentDocument);
    archive.setStatus('拍程已确认：画面逐代推进，拍内均分时间，声音与录制使用同一代到拍的对应。');
  }
  function changeGenerations(generations: number) {
    rehearsal.update(currentDocument, currentGrid, { generations });
  }
  function changeConstraint(beat: number, patch: Partial<BeatConstraint>) {
    const constraints = rehearsal.spec.constraints.map((constraint, index): BeatConstraint => {
      if (index !== beat) return constraint;
      const next = { ...constraint, ...patch };
      next.minAudible = Math.max(0, Math.min(next.minAudible, next.maxAudible));
      next.maxAudible = Math.max(next.minAudible, next.maxAudible);
      return next;
    });
    rehearsal.update(currentDocument, currentGrid, { constraints });
  }
  function addLock(beat: number, generation: number) {
    const locks = [...rehearsal.spec.locks.filter(lock => lock.generation !== generation), { generation, beat }];
    rehearsal.update(currentDocument, currentGrid, { locks });
  }
  function removeLock(lock: RehearsalLock) {
    rehearsal.update(currentDocument, currentGrid, { locks: rehearsal.spec.locks.filter(item => item !== lock) });
  }
  const autoRan = useRef(false);
  useEffect(() => {
    if (autoRan.current) return;
    autoRan.current = true;
    rehearsal.run(currentDocument, currentGrid);
    // 仅挂载时按初始工作区自动排演一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <main>
    <header className="page-header"><div className="brand-mark" aria-hidden="true"><span/><span/><span/><span/></div><div className="brand"><span className="eyebrow">CELLULAR BAND</span><h1>细胞自动机乐队</h1></div><p>让规则生长，让变化发声。</p><span className="studio-label">演奏工作台</span></header>
    <TransportBar running={transport.running} replaying={replaying} generation={band.generation} sound={sound} busy={busy} onPlay={() => { void play(); }} onStep={() => { tick(); }} onReset={reset} onSound={() => {
      const next = !sound;
      soundRef.current = next;
      setSound(next);
      if (!next) { audible.current = false; engine.current?.stop(); }
      else { void enableSound().then(ok => { if (soundRef.current) audible.current = ok; }); }
    }}/>
    <div className="workspace"><GridPanel grid={band.grid} size={band.document.size} generation={band.generation} events={band.events} disabled={replaying} onPaint={paint} onPattern={pattern}/><aside><RulesPanel rule={band.document.rule} disabled={replaying} onChange={rule => applyDocument({ ...band.current.current.document, rule })}/><MappingPanel voices={band.document.voices} notes={band.notes} disabled={replaying} onChange={voices => applyDocument({ ...band.current.current.document, voices })}/></aside></div>
    <RhythmPanel rhythm={band.document.rhythm} voices={band.document.voices} generation={band.generation} activeStep={activeStep} disabled={replaying} onChange={rhythm => applyDocument({ ...band.current.current.document, rhythm })}/>
    <RehearsalPanel spec={rehearsal.spec} result={rehearsal.result} confirmed={rehearsal.confirmed} generation={band.generation} disabled={replaying || transport.running}
      onRun={runRehearsal} onConfirm={confirmRehearsal} onCancel={rehearsal.cancel} onReset={rehearsal.reset}
      onGenerations={changeGenerations} onConstraint={changeConstraint} onLock={addLock} onRemoveLock={removeLock}/>
    <RecordingPanel takes={archive.takes} recording={recording} frameCount={frameCount} replaying={replaying} replayIndex={replayIndex} status={archive.status} onRecord={() => {
      if (take.current) finishRecording();
      else { take.current = createTake(band.document.size); setRecording(true); setFrameCount(0); archive.setStatus('录制中，演奏或单步以写入每一代。'); }
    }} onReplay={beginReplay} onExport={exportPerformance} onDelete={archive.remove} onImport={archive.importTake}/>
    <footer className="page-footer"><span>出生与消亡，都是一次演奏。</span><span className="mono">BAND / JDK–047</span></footer>
  </main>;
}
