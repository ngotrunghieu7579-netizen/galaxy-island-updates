// Time from navigation start to GalaxyIslandHost.ready() at various CPU throttles (cold page each time, cache disabled).
const http = require('http'), fs = require('fs'), path = require('path'); const { chromium } = require('playwright');
const A = path.resolve(process.argv[2]);
const srv = http.createServer((q, s) => { const p = path.join(A, q.url.split('?')[0].replace(/^\/+/, '') || 'index.html'); if (!fs.existsSync(p)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'content-type': { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[path.extname(p)] || 'text/plain', 'cache-control': 'no-store' }); fs.createReadStream(p).pipe(s); });
(async () => {
  await new Promise(r => srv.listen(0, r)); const b = await chromium.launch();
  for (const thr of [1, 4, 6, 10, 20]) {
    const out = [];
    for (let i = 0; i < 3; i++) {
      const ctx = await b.newContext({ viewport: { width: 395, height: 320 }, deviceScaleFactor: 2.625 });
      await ctx.addInitScript(`window.GalaxyIslandHost={diagnosticsEnabled:()=>false,ready(){window.__readyAt=performance.now()},activity(){},stateAck(){},bounds(){},gesture(){},seek(){},timelineFocus(){},pointerAck(){},artworkMiss(){}};`);
      const p = await ctx.newPage(); const c = await ctx.newCDPSession(p);
      await c.send('Network.setCacheDisabled', { cacheDisabled: true }); await c.send('Emulation.setCPUThrottlingRate', { rate: thr });
      await p.goto(`http://127.0.0.1:${srv.address().port}/index.html`); await p.waitForFunction(() => window.__readyAt, null, { timeout: 120000 });
      out.push(await p.evaluate(() => window.__readyAt)); await ctx.close();
    }
    console.log(`throttle ${String(thr).padStart(2)}x  navigation->ready(): ${out.map(x => x.toFixed(0) + 'ms').join(', ')}`);
  }
  await b.close(); srv.close();
})();
