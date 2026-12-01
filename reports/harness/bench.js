// Frame-timing harness for the Galaxy Island web renderer (assets/island from the release APK).
// Usage: node bench.js <assetsDir> <outJson> [cpuThrottle] [effect|none] [reps]
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const [,, ASSETS_RAW, OUT, THR = '4', EFFECT = 'none', REPS = '3'] = process.argv;

const ASSETS = path.resolve(ASSETS_RAW);
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const p = path.join(ASSETS, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
  if (!p.startsWith(ASSETS) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': mime[path.extname(p)] || 'text/plain' }); fs.createReadStream(p).pipe(res);
});

// Host stub mirrors WebIslandSurface.HostBridge; diagnostics on so galaxyIslandDebug exists.
const EXTRA_CSS = process.env.EXTRA_CSS || '';
const HOST_STUB = `
  if (${JSON.stringify(!!process.env.EXTRA_CSS)}) document.addEventListener('DOMContentLoaded', () => { const st = document.createElement('style'); st.textContent = ${JSON.stringify(process.env.EXTRA_CSS || '')}; document.head.appendChild(st); });
  window.__hostLog = [];
  window.GalaxyIslandHost = {
    diagnosticsEnabled: () => true,
    ready: () => __hostLog.push(['ready', performance.now()]),
    activity: (a) => __hostLog.push(['activity', performance.now(), a]),
    stateAck: (r, a) => __hostLog.push(['stateAck', performance.now(), r, a]),
    pointerAck: () => {}, artworkMiss: (r) => __hostLog.push(['artworkMiss', performance.now(), r]),
    bounds: (r, w, h) => __hostLog.push(['bounds', performance.now(), r, w, h]),
    gesture: () => {}, seek: () => {}, timelineFocus: () => {},
  };

  // --- instrumentation (only when INSTRUMENT=1) ---
  if (window.__INSTRUMENT) {
    window.__cnt = { gbcr: 0, gcs: 0, ro: 0, rafCb: 0, rafMs: 0, rafMax: 0 };
    const g = Element.prototype.getBoundingClientRect; Element.prototype.getBoundingClientRect = function () { __cnt.gbcr++; return g.apply(this, arguments); };
    const c = window.getComputedStyle; window.getComputedStyle = function () { __cnt.gcs++; return c.apply(this, arguments); };
    const RO = window.ResizeObserver; window.ResizeObserver = class extends RO { constructor(cb) { super((...a) => { __cnt.ro++; return cb(...a); }); } };
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => raf((t) => { const s = performance.now(); try { return cb(t); } finally { const d = performance.now() - s; __cnt.rafCb++; __cnt.rafMs += d; if (d > __cnt.rafMax) __cnt.rafMax = d; } });
  }
  // rAF interval recorder (what JS animation actually observes)
  window.__raf = []; (function loop(t){ __raf.push(t); requestAnimationFrame(loop); })(0);
`;

const now = Date.now();
const items = {
  timer: { key: 'timer:1', title: 'Timer', actions: ['pause-timer','cancel','open'],
    activity: { type: 'timer', title: 'Pasta', duration: 600000, state: { kind: 'running', endsAt: now + 540000 } } },
  music: (title) => ({ key: 'media:1', title: 'Music', contentRevision: title === 'B' ? 2 : 1, transition: 'crossfade',
    actions: ['pause','previous','next','output','open'],
    activity: { type: 'now-playing', title: 'Track ' + title, artist: 'Artist ' + title, duration: 215000, seekable: true,
      positionKnown: true, artwork: './artwork/fixture-cover.svg', playback: { kind: 'playing', startedAt: now - 30000, speed: 1 } } }),
  call: { key: 'call:1', title: 'Call', actions: ['end-call','open'],
    activity: { type: 'call', caller: 'Alex Doe', state: { kind: 'active', since: now - 65000 } } },
};
let rev = 1;
const st = (kind, its, extra = {}) => ({ schemaVersion: 1, revision: rev++, kind, items: its, boundedOverlay: true, fontScale: 1, ...extra });

// Each step: [label, payloadFactory, settleMs]; boundsReserved mirrors native needsEnvelopeReservation on kind change.
const steps = [
  ['appear-compact',   () => st('compact', [items.timer], { boundsReserved: true }), 2000],
  ['expand',           () => st('expanded', [items.timer], { boundsReserved: true, expandedKey: 'timer:1' }), 2000],
  ['collapse',         () => st('compact', [items.timer], { boundsReserved: true }), 2000],
  ['split',            () => st('split', [items.timer, items.call], { boundsReserved: true }), 2000],
  ['unsplit',          () => st('compact', [items.call], { boundsReserved: true }), 2000],
  ['swap-to-music',    () => st('compact', [items.music('A')], { boundsReserved: true }), 2000],
  ['expand-music',     () => st('expanded', [items.music('A')], { boundsReserved: true, expandedKey: 'media:1' }), 2000],
  ['track-crossfade',  () => st('expanded', [items.music('B')], { expandedKey: 'media:1' }), 2000],
  ['collapse-music',   () => st('compact', [items.music('B')], { boundsReserved: true }), 2000],
  ['rest-music-3s',    () => null, 3000],
  ['dismiss',          () => st('idle', [], { boundsReserved: true }), 2000],
];

(async () => {
  await new Promise(r => server.listen(0, r));
  const url = `http://127.0.0.1:${server.address().port}/index.html`;
  const browser = await chromium.launch({ args: ['--enable-gpu-benchmarking', '--disable-gpu-vsync=false'] });
  // Pixel 7: 1080px wide, density 2.625 -> WebView viewport min(400dp, 1080px-16dp) = 395 x 320 CSS px
  const ctx = await browser.newContext({ viewport: { width: 395, height: 320 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true });
  await ctx.addInitScript((process.env.INSTRUMENT ? 'window.__INSTRUMENT=1;' : '') + HOST_STUB);
  const page = await ctx.newPage();
  const consoleMsgs = []; page.on('console', m => consoleMsgs.push(m.type() + ': ' + m.text()));
  page.on('requestfailed', r => consoleMsgs.push('reqfail: ' + r.url()));
  page.on('pageerror', e => consoleMsgs.push('pageerror: ' + e.message));
  const cdp = await ctx.newCDPSession(page);
  await page.goto(url);
  await page.waitForFunction(() => window.galaxyIsland && __hostLog.some(e => e[0] === "ready"), null, { timeout: 15000 }).catch(e => { console.error("CONSOLE", consoleMsgs); throw e; });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(THR) });
  if (EFFECT !== 'none') await page.evaluate(e => galaxyIslandDebug.setEffect(e), EFFECT);
  await page.evaluate(p => galaxyIsland.render(p), st('idle', []));
  await page.waitForTimeout(800);

  const results = [];
  for (let rep = 0; rep < Number(REPS); rep++) {
    for (const [label, mk, settle] of steps.filter(s => !process.env.ONLY || process.env.ONLY.split(',').includes(s[0]))) {
      // trace frames for this one transition
      const events = [];
      const onData = d => events.push(...d.value);
      cdp.on('Tracing.dataCollected', onData);
      await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories:
        ['disabled-by-default-devtools.timeline.frame', 'devtools.timeline', 'benchmark', 'cc', 'viz', 'disabled-by-default-devtools.timeline'] } });
      const t0 = await page.evaluate(p => { const t = performance.now(); window.__raf.length = 0; if (window.__cnt) for (const k in __cnt) __cnt[k] = 0; const ok = p ? galaxyIsland.render(p) : 'rest'; window.__t0 = t; return { t, ok }; }, mk());
      await page.waitForTimeout(settle);
      const done = new Promise(r => cdp.once('Tracing.tracingComplete', r));
      await cdp.send('Tracing.end'); await done; cdp.off('Tracing.dataCollected', onData);
      const js = await page.evaluate(() => ({ raf: __raf.slice(), host: __hostLog.splice(0), cnt: window.__cnt ? { ...__cnt } : null }));
      results.push({ rep, label, accepted: t0.ok, t0: t0.t, raf: js.raf, host: js.host, cnt: js.cnt, trace: summarizeTrace(events) });
    }
  }
  fs.writeFileSync(OUT, JSON.stringify({ throttle: Number(THR), effect: EFFECT, console: consoleMsgs.slice(0, 50), results }, null, 1));
  await browser.close(); server.close();
})().catch(e => { console.error(e); process.exit(1); });

function summarizeTrace(ev) {
  // Renderer process = the one running JS (FunctionCall). Frames = PipelineReporter begin events in that process.
  const rpid = (ev.find(e => e.name === 'FunctionCall') || {}).pid;
  const frames = [], work = [], names = {};
  for (const e of ev) {
    if (e.name === 'PipelineReporter' && e.ph === 'b' && e.pid === rpid) {
      const r = e.args?.frame_reporter || {};
      frames.push({ ts: e.ts / 1000, lth: r.layer_tree_host_id, seq: r.frame_sequence, src: r.frame_source, state: r.state, mainAnim: r.has_main_animation, compAnim: r.has_compositor_animation, smooth: r.affects_smoothness, missing: r.has_missing_content, ckb: r.checkerboarded_needs_raster });
    }
    if (e.ph === 'X' && e.pid === rpid && ['FunctionCall','UpdateLayoutTree','Layout','PrePaint','Paint','Layerize','Commit','RasterTask','UpdateLayer','HitTest','ParseHTML','GPUTask','ImageDecodeTask'].includes(e.name)) {
      work.push({ n: e.name, ts: e.ts / 1000, dur: e.dur / 1000, main: e.tid === (ev.find(x => x.name === 'FunctionCall') || {}).tid });
    }
  }
  return { frames, work };
}
