// v2: dedupe compositor frames to the busiest layer tree; per-frame main-thread busy time vs 60/120 Hz budgets.
const path = require('path');
const VSYNC = 1000 / 60;
const pct = (a, b) => b ? (100 * a / b).toFixed(1) : 'n/a';
function union(iv) { iv.sort((a, b) => a[0] - b[0]); const out = []; for (const x of iv) { const l = out[out.length - 1]; if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]); else out.push([...x]); } return out; }
function overlap(u, a, b) { let s = 0; for (const [x, y] of u) { if (y <= a) continue; if (x >= b) break; s += Math.min(y, b) - Math.max(x, a); } return s; }
const rows = [];
for (const f of process.argv.slice(2)) {
  const d = require(path.resolve(f));
  const agg = {}; const tot = { raf: 0, rafOn: 0, fr: 0, part: 0, drop: 0, busy: [], rbusy: [] };
  for (const r of d.results) {
    const offs = r.host.filter(h => h[0] === 'activity' && h[2] === false).map(h => h[1]);
    const start = r.t0, end = offs.length ? offs[offs.length - 1] : start + 1000, win = end - start;
    const raf = r.raf.filter(t => t >= start && t <= end); let on = 0, n = 0, missed = 0;
    for (let i = 1; i < raf.length; i++) { const dt = raf[i] - raf[i - 1]; n++; if (dt <= VSYNC * 1.5) on++; else missed += Math.round(dt / VSYNC) - 1; }
    // frames: busiest layer tree host only
    const byL = {}; for (const x of r.trace.frames) (byL[x.lth] ||= []).push(x);
    const main = Object.values(byL).sort((a, b) => b.length - a.length)[0] || [];
    const t0 = main.length ? main[0].ts : 0; const fw = main.filter(x => x.ts - t0 <= win);
    const part = fw.filter(x => x.state === 'STATE_PRESENTED_PARTIAL').length, drop = fw.filter(x => x.state === 'STATE_DROPPED').length;
    // per-frame busy (main thread and raster) between consecutive frame begins
    const mu = union(r.trace.work.filter(w => w.main).map(w => [w.ts, w.ts + w.dur]));
    const ru = union(r.trace.work.filter(w => w.n === 'RasterTask').map(w => [w.ts, w.ts + w.dur]));
    const busy = [], rbusy = [];
    for (let i = 1; i < fw.length; i++) { busy.push(overlap(mu, fw[i - 1].ts, fw[i].ts)); rbusy.push(overlap(ru, fw[i - 1].ts, fw[i].ts)); }
    const A = agg[r.label] ||= { raf: 0, rafOn: 0, missed: 0, fr: 0, part: 0, drop: 0, busy: [], rbusy: [], cnt: [] };
    A.raf += n; A.rafOn += on; A.missed += missed; A.fr += fw.length; A.part += part; A.drop += drop; A.busy.push(...busy); A.rbusy.push(...rbusy); if (r.cnt) A.cnt.push(r.cnt);
    tot.raf += n; tot.rafOn += on; tot.fr += fw.length; tot.part += part; tot.drop += drop; tot.busy.push(...busy); tot.rbusy.push(...rbusy);
  }
  const q = (a, p) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  const over = (a, t) => pct(a.filter(x => x > t).length, a.length);
  console.log(`\n== ${path.basename(f)}  cpu-throttle=${d.throttle}x  effect-disabled=${d.effect}`);
  console.log('transition        rAF_on%  missed  cc_frames  partial%  dropped  main_p50  main_p95  main>8.3ms%  main>16.7ms%  raster_p95' + (Object.values(agg)[0].cnt.length ? '  gBCR/tr  gCS/tr  RO/tr  rafCb_avg_ms  rafCb_max_ms' : ''));
  for (const [k, A] of Object.entries(agg)) {
    let extra = '';
    if (A.cnt.length) { const m = key => A.cnt.reduce((s, c) => s + c[key], 0) / A.cnt.length; extra = `  ${m('gbcr').toFixed(0).padStart(7)}  ${m('gcs').toFixed(0).padStart(6)}  ${m('ro').toFixed(0).padStart(5)}  ${(m('rafMs') / Math.max(1, m('rafCb'))).toFixed(2).padStart(12)}  ${Math.max(...A.cnt.map(c => c.rafMax)).toFixed(1).padStart(12)}`; }
    console.log(`${k.padEnd(17)} ${pct(A.rafOn, A.raf).padStart(7)}  ${String(A.missed).padStart(6)}  ${String(A.fr).padStart(9)}  ${pct(A.part, A.fr).padStart(8)}  ${String(A.drop).padStart(7)}  ${q(A.busy, .5).toFixed(1).padStart(8)}  ${q(A.busy, .95).toFixed(1).padStart(8)}  ${over(A.busy, 1000 / 120).padStart(11)}  ${over(A.busy, VSYNC).padStart(12)}  ${q(A.rbusy, .95).toFixed(1).padStart(10)}${extra}`);
  }
  console.log(`TOTAL  rAF on-time ${pct(tot.rafOn, tot.raf)}% (${tot.raf})  |  cc partial ${pct(tot.part, tot.fr)}%  dropped ${pct(tot.drop, tot.fr)}% (${tot.fr})  |  main busy p50 ${q(tot.busy, .5).toFixed(1)}ms p95 ${q(tot.busy, .95).toFixed(1)}ms  >8.3ms ${over(tot.busy, 1000 / 120)}%  >16.7ms ${over(tot.busy, VSYNC)}%`);
}
