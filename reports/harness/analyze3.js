// v3: classify each vsync (frame_sequence) in the motion window of the main layer tree.
//  on_time : single PRESENTED_ALL reporter            -> new island pose shown in its own vsync
//  late    : PRESENTED_ALL + PRESENTED_PARTIAL split  -> pose shown, but main work spilled into next vsync (+1 frame latency)
//  stalled : only PARTIAL/DROPPED, no ALL             -> vsync showed no new main-thread pose (visible hitch for JS-driven motion)
//  missed  : gap in frame_sequence                    -> no frame produced for that vsync
const path = require('path'); const pct = (a, b) => b ? (100 * a / b).toFixed(1) : 'n/a';
for (const f of process.argv.slice(2)) {
  const d = require(path.resolve(f)); const agg = {}; const T = { v: 0, on: 0, late: 0, st: 0, miss: 0 };
  for (const r of d.results) {
    const offs = r.host.filter(h => h[0] === 'activity' && h[2] === false).map(h => h[1]);
    const win = (offs.length ? offs[offs.length - 1] : r.t0 + 1000) - r.t0;
    const byL = {}; r.trace.frames.forEach(x => (byL[x.lth] ||= []).push(x));
    const m = Object.values(byL).sort((a, b) => b.length - a.length)[0] || []; if (!m.length) continue;
    const t0 = m[0].ts; const bySeq = new Map();
    for (const x of m) if (x.ts - t0 <= win) { const a = bySeq.get(x.seq) || []; a.push(x.state); bySeq.set(x.seq, a); }
    const seqs = [...bySeq.keys()].sort((a, b) => a - b); let on = 0, late = 0, st = 0, miss = 0;
    for (let i = 0; i < seqs.length; i++) {
      if (i && seqs[i] - seqs[i - 1] > 1) miss += seqs[i] - seqs[i - 1] - 1;
      const s = bySeq.get(seqs[i]); const all = s.includes('STATE_PRESENTED_ALL');
      if (!all) st++; else if (s.length > 1) late++; else on++;
    }
    const A = agg[r.label] ||= { v: 0, on: 0, late: 0, st: 0, miss: 0 };
    const v = on + late + st + miss; A.v += v; A.on += on; A.late += late; A.st += st; A.miss += miss;
    T.v += v; T.on += on; T.late += late; T.st += st; T.miss += miss;
  }
  console.log(`\n== ${path.basename(f)}  cpu-throttle=${d.throttle}x  effect-disabled=${d.effect}`);
  console.log('transition         vsyncs  on_time%  late(+1f)%  stalled%  missed%  shown_every_vsync%');
  for (const [k, A] of Object.entries(agg)) console.log(`${k.padEnd(17)} ${String(A.v).padStart(7)}  ${pct(A.on, A.v).padStart(8)}  ${pct(A.late, A.v).padStart(10)}  ${pct(A.st, A.v).padStart(8)}  ${pct(A.miss, A.v).padStart(7)}  ${pct(A.on + A.late, A.v).padStart(18)}`);
  console.log(`TOTAL ${T.v} vsyncs | on-time ${pct(T.on, T.v)}% | late ${pct(T.late, T.v)}% | stalled ${pct(T.st, T.v)}% | missed ${pct(T.miss, T.v)}% | new pose every vsync ${pct(T.on + T.late, T.v)}%`);
}
