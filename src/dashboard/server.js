import http from 'node:http';
import { HermesBusinessService } from '../../integrations/hermes/service.js';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createLeadGenOrganism, presentTask } from '../../applications/leadgen/index.js';
import { createHospitalityOrganism } from '../../applications/hospitality/index.js';
import { createPrintLabOrganism } from '../../applications/printlab/index.js';

async function body(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (Buffer.byteLength(text) > 65536) throw Object.assign(new Error('Request too large'), { statusCode: 413 });
  }
  try { return JSON.parse(text || '{}'); }
  catch { throw Object.assign(new Error('Invalid JSON'), { statusCode: 400 }); }
}

export function createDashboardServer({
  app = createLeadGenOrganism(),
  hospitality = createHospitalityOrganism(),
  printlab = createPrintLabOrganism(),
} = {}) {
  const business = new HermesBusinessService(app, { hospitality, printlab });
  return http.createServer(async (req, res) => {
    const send = (status, value) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff' });
      res.end(JSON.stringify(value));
    };
    try {
      // Local single-user control plane. Reject DNS rebinding and cross-origin mutations.
      const host = req.headers.host || '';
      if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) return send(403, { error: 'Local access only' });
      if (req.headers.origin && req.headers.origin !== `http://${host}`) return send(403, { error: 'Origin rejected' });
      const url = new URL(req.url, `http://${host}`);
      if (req.method === 'GET' && url.pathname === '/api/health') return send(200, { service: 'thinking-organism', version: 2, hermes: true });
      if (req.method === 'GET' && url.pathname === '/api/forecasts') return send(200, await business.forecasts());
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store',
          'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'" });
        return res.end(await readFile(new URL('./public/index.html', import.meta.url)));
      }
      if (req.method === 'GET' && url.pathname === '/app.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript' });
        return res.end(await readFile(new URL('./public/app.js', import.meta.url)));
      }
      if (req.method === 'GET' && url.pathname === '/api/tasks') return send(200, (await app.runtime.list()).map(presentTask));
      if (req.method === 'GET' && url.pathname === '/api/hospitality/status') return send(200, hospitality.getKitchenStatus());
      if (req.method === 'GET' && url.pathname === '/api/printlab/status') return send(200, printlab.getLabStatus());
      if (req.method === 'POST') {
        if (!req.headers['content-type']?.startsWith('application/json')) return send(415, { error: 'JSON required' });
        const data = await body(req);
        if (url.pathname === '/api/hospitality/dispatch') return send(200, hospitality.dispatchOrder(data));
        if (url.pathname === '/api/hospitality/review') return send(200, hospitality.processReview(data.reviewText, data.customerPhone));
        if (url.pathname === '/api/printlab/quote') return send(200, printlab.calculateQuote(data));
        if (url.pathname === '/api/printlab/schedule') return send(200, printlab.schedulePrint(data));
        const tool = url.pathname.match(/^\/api\/business\/([a-z0-9_]+)$/);
        if (tool) return send(200, await business.invoke(tool[1], data));
        const resolution = url.pathname.match(/^\/api\/forecasts\/([^/]+)\/resolve$/);
        if (resolution) return send(200, await business.resolve(resolution[1], data));
        if (url.pathname === '/api/discover') return send(200, await app.runCycle(data.input, { idempotencyKey: data.idempotencyKey }));
        if (url.pathname === '/api/leads') return send(200, await app.submitLead(data.input, { idempotencyKey: data.idempotencyKey }));
        const match = url.pathname.match(/^\/api\/tasks\/([^/]+)\/(resume|decision|outcome)$/);
        if (match) {
          const [, id, action] = match;
          const result = action === 'resume' ? await app.resume(id) : action === 'decision' ?
            presentTask(await app.runtime.decide(id, data)) : presentTask(await app.runtime.recordOutcome(id, data));
          return send(200, result);
        }
      }
      const history = url.pathname.match(/^\/api\/tasks\/([^/]+)\/events$/);
      if (history && req.method === 'GET') return send(200, await app.runtime.history(history[1]));
      send(404, { error: 'Not found' });
    } catch (error) { send(error.statusCode || (error.name === 'ZodError' ? 400 : 500), { error: error.message }); }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = createDashboardServer();
  server.listen(Number(process.env.PORT || 3900), '127.0.0.1', () => console.error('Task dashboard: http://127.0.0.1:' + server.address().port));
}
