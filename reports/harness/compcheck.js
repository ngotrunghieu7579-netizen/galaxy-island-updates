// Why is .icn-level-bar's animation not composited? Read Blink's Animation trace events (compositeFailed reasons).
const http = require('http'), fs = require('fs'), path = require('path'); const { chromium } = require('playwright');
const A = path.resolve(process.argv[2]);
const srv = http.createServer((q, s) => { const p = path.join(A, q.url.split('?')[0].replace(/^\/+/, '') || 'index.html'); if (!fs.existsSync(p)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'content-type': { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[path.extname(p)] || 'text/plain' }); fs.createReadStream(p).pipe(s); });
(async () => {
  await new Promise(r => srv.listen(0, r));
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 395, height: 320 }, deviceScaleFactor: 2.625 });
  await ctx.addInitScript(`window.GalaxyIslandHost={diagnosticsEnabled:()=>true,ready(){},activity(){},stateAck(){},bounds(){},gesture(){},seek(){},timelineFocus(){},pointerAck(){},artworkMiss(){}};`);
  const p = await ctx.newPage(); const c = await ctx.newCDPSession(p); const ev = []; c.on('Tracing.dataCollected', d => ev.push(...d.value));
  await p.goto(`http://127.0.0.1:${srv.address().port}/index.html`); await p.waitForFunction(() => window.galaxyIsland);
  await c.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline', 'blink.animations', 'disabled-by-default-devtools.timeline'] } });
  const now = Date.now();
  await p.evaluate(n => galaxyIsland.render({ schemaVersion: 1, revision: 5, kind: 'compact', boundedOverlay: true, fontScale: 1, items: [{ key: 'media:1', title: 'Music', actions: ['pause','previous','next','output','open'], activity: { type: 'now-playing', title: 'T', artist: 'A', duration: 215000, seekable: true, positionKnown: true, playback: { kind: 'playing', startedAt: n - 30000, speed: 1 } } }] }), now);
  await p.waitForTimeout(2500);
  const info = await p.evaluate(() => document.getAnimations().map(a => ({ name: a.animationName, target: a.effect?.target?.className?.baseVal ?? a.effect?.target?.className, state: a.playState, kf: JSON.stringify(a.effect.getKeyframes()).slice(0, 160) })));
  const vis = await p.evaluate(() => document.getAnimations().map(a => { const t = a.effect.target; let el = t, why = []; while (el && el.nodeType === 1) { const cs = getComputedStyle(el); if (cs.visibility === 'hidden') why.push('visibility:hidden@' + el.tagName + '.' + (el.getAttribute('data-layer') || el.getAttribute('data-slot') || el.className?.baseVal || el.className)); if (cs.opacity === '0') why.push('opacity0@' + el.tagName + '[' + (el.getAttribute('data-layer') || el.getAttribute('data-slot') || '') + ']'); if (cs.display === 'none') why.push('display:none@' + el.tagName); el = el.parentElement; } const r = t.getBoundingClientRect(); return { w: +r.width.toFixed(1), h: +r.height.toFixed(1), hiddenBy: why.slice(0, 3) }; })); console.log('animated targets visibility:', JSON.stringify(vis)); const chain = await p.evaluate(() => { let el = document.getAnimations()[0].effect.target, out = []; while (el && el.nodeType === 1 && out.length < 14) { const cs = getComputedStyle(el); const pick = {}; for (const k of ['transform','filter','clipPath','opacity','willChange','zoom','contain','mixBlendMode','transformStyle','backfaceVisibility','visibility','overflow','mask','isolation']) { const v = cs[k]; if (v && !['none','1','auto','normal','visible','flat','noslice','0px'].includes(v) && !(k==='overflow' && v==='visible')) pick[k] = String(v).slice(0, 60); } out.push(el.tagName.toLowerCase() + (el.getAttribute('data-layer') ? '[layer=' + el.getAttribute('data-layer') + ']' : '') + (el.getAttribute('data-slot') ? '[slot=' + el.getAttribute('data-slot') + ']' : '') + ' ' + JSON.stringify(pick)); el = el.parentElement; } return out; }); console.log(chain.join('\n'));
  const done = new Promise(r => c.once('Tracing.tracingComplete', r)); await c.send('Tracing.end'); await done;
  console.log('running animations:', info.length); console.log(info.slice(0, 4));
  const an = ev.filter(e => e.name === 'Animation' && e.args?.data);
  const reasons = {}; an.forEach(e => { const k = JSON.stringify({ compositeFailed: e.args.data.compositeFailed, unsupported: e.args.data.unsupportedProperties, name: e.args.data.name }); reasons[k] = (reasons[k] || 0) + 1; });
  console.log('Animation trace events by composite result:'); console.log(reasons);
  await b.close(); srv.close();
})();
