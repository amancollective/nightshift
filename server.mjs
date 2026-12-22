// Runs Nightshift.
//   /app/                        the dashboard: applicants and their texts, jobs, locations, reports
//   /apply/<job>                 each job's apply page
//   /hooks/applicant/<key>       where a job board or form tool can send new applicants (JSON)
//   /twilio/sms                  where Twilio sends the texts applicants reply with
//   /calendar/<key>.ics          booked interviews, for your calendar app to subscribe to
// Settings:
//   PORT, HOST                   where to listen (default 127.0.0.1:8080; set HOST=0.0.0.0 on a server)
//   NIGHTSHIFT_PASSWORD          the dashboard password (needed when not on your own computer)
//   NIGHTSHIFT_SECRET            seals the Twilio token, and signs sign-ins. Keep it safe.
//   NIGHTSHIFT_PUBLIC_URL        the https address of this server, exactly as Twilio calls it
//   NIGHTSHIFT_DATA_DIR          where everything is kept (default ./data)
//   NIGHTSHIFT_TRUST_PROXY       set to 1 behind a proxy such as Render's
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { fileStore, InputError } from './src/store.js';
import { Nightshift, dashboard } from './src/core.js';
import * as pages from './src/pages.js';
import * as send from './src/send.js';
import { sameText, loadSecret, sessions, readCookie, sessionCookie, limiter, COOKIE } from './src/auth.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(here, 'site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const PUBLIC_CSP = "default-src 'none'; img-src 'self' data:; style-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const LOOPBACK = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

export function staticFile(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel.endsWith('/')) rel += 'index.html';
  const parts = rel.split('/').filter(Boolean);
  if (!parts.length || !['app', 'shared', 'fonts', 'logo.svg', 'favicon.svg', 'index.html', 'docs.css', 'apply.css', 'example.png'].includes(parts[0])) return null;
  if (parts.some((p) => p === '..' || p.startsWith('.'))) return null;
  const file = path.join(SITE, ...parts);
  return file.startsWith(SITE + path.sep) ? file : null;
}

export async function createServer({ env = process.env, dataDir, log = console.log, now = () => Date.now(), fetch: f = globalThis.fetch, sender } = {}) {
  const dir = dataDir ?? env.NIGHTSHIFT_DATA_DIR ?? path.join(here, 'data');
  const store = await fileStore(dir, { now });
  const password = env.NIGHTSHIFT_PASSWORD || '';
  const trustProxy = env.NIGHTSHIFT_TRUST_PROXY === '1';
  const secret = loadSecret(env, dir);
  const auth = sessions(secret, { now });
  const version = crypto.createHash('sha256').update(password).digest('hex').slice(0, 12);
  const loginLimit = limiter({ max: 10, windowMs: 15 * 60e3, now });
  const formLimit = limiter({ max: 20, windowMs: 60 * 60e3, now });
  const hookLimit = limiter({ max: 600, windowMs: 60 * 60e3, now });
  const publicUrl = String(env.NIGHTSHIFT_PUBLIC_URL || '').replace(/\/$/, '');
  const nightshift = await Nightshift.create({
    store, secret: secret.toString('base64'), now, publicUrl,
    log: (level, text) => { if (level !== 'ok') log(text); },
    send: sender ?? { text: (cfg, m) => send.text(cfg, m, f) },
  });

  const json = (res, status, data, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(JSON.stringify(data));
  };
  const html = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': PUBLIC_CSP }); res.end(body); };
  const remoteOf = (req) => (trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress : req.socket.remoteAddress);
  const signedIn = (req) => {
    const ses = auth.read(readCookie(req.headers.cookie, COOKIE));
    if (ses?.who === 'owner' && password && ses.version === version) return true;
    return !password && LOOPBACK(remoteOf(req)) && !(req.headers['x-forwarded-for'] && !trustProxy);
  };
  async function readRaw(req, max) {
    const chunks = [];
    let total = 0;
    for await (const c of req) { total += c.length; if (total > max) throw new InputError('That\'s too big.', 413); chunks.push(c); }
    return Buffer.concat(chunks);
  }
  const readJson = async (req, max = 3e6) => { const t = (await readRaw(req, max)).toString('utf8'); try { return JSON.parse(t || '{}'); } catch { throw new InputError("The request isn't valid JSON."); } };
  const readForm = async (req) => Object.fromEntries(new URLSearchParams((await readRaw(req, 20000)).toString('utf8')));

  async function applyPage(req, res, url, slug) {
    let v;
    try { v = nightshift.publicJob(slug); } catch (e) { if (e instanceof InputError) return html(res, 404, pages.notOpen()); throw e; }
    if (req.method === 'GET' || req.method === 'HEAD') return html(res, 200, pages.applyPage(v, { source: url.searchParams.get('source') || url.searchParams.get('utm_source') || '' }));
    if (req.method !== 'POST') { res.writeHead(405, { Allow: 'GET, POST' }); return res.end(); }
    if (!formLimit.take(remoteOf(req))) return html(res, 429, pages.applyPage(v, { error: 'Too many tries from here. Wait an hour and try again.' }));
    const form = await readForm(req);
    if (String(form.website ?? '').trim()) return html(res, 200, pages.thanks(v, { name: String(form.name ?? 'there'), smsOk: false }));
    try {
      const r = await nightshift.apply({ ...form, job: v.job.id, source: form.source || 'Apply page' }, { source: 'Apply page' });
      return html(res, 200, pages.thanks(v, r.applicant));
    } catch (e) {
      if (!(e instanceof InputError)) throw e;
      return html(res, 400, pages.applyPage(v, { values: form, error: e.message }));
    }
  }

  async function hook(req, res, key) {
    if (!sameText(key, nightshift.data.hookKey)) return json(res, 404, { error: 'Not found.' });
    if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); return res.end(); }
    if (!hookLimit.take('hook')) return json(res, 429, { error: 'Too many applicants this hour.' });
    const b = await readJson(req, 20000);
    const consent = b.sms_consent === true || b.sms_consent === 'true' || b.sms_consent === 'yes';
    const r = await nightshift.apply({ job: b.job, name: b.name, phone: b.phone, email: b.email, source: b.source, texts: consent }, { source: 'Webhook' });
    return json(res, 200, { ok: true, id: r.applicant.id, duplicate: Boolean(r.duplicate), texted: r.applicant.stage === 'invited' });
  }

  async function twilio(req, res) {
    if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); return res.end(); }
    const params = await readForm(req);
    const token = await nightshift.twilioToken();
    if (!publicUrl || !send.validTwilio(token, `${publicUrl}/twilio/sms`, params, req.headers['x-twilio-signature'])) { log('Turned away a text that wasn\'t signed by your Twilio account. Check NIGHTSHIFT_PUBLIC_URL matches the address in Twilio.'); res.writeHead(403); return res.end(); }
    await nightshift.receive(params.From, params.Body);
    res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
    return res.end('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
  }

  async function dash(req, res, url) {
    const method = req.method;
    const route = url.pathname.replace(/\/+$/, '');
    if (route === '/api/login' && method === 'POST') {
      if (req.headers['x-nightshift'] !== '1') return json(res, 403, { error: 'Sign in from the dashboard.' });
      if (!loginLimit.take(remoteOf(req))) return json(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.' });
      const b = await readJson(req, 10000);
      if (!password || !sameText(String(b.password ?? ''), password)) return json(res, 401, { error: password ? 'That password isn\'t right.' : 'Set NIGHTSHIFT_PASSWORD to sign in from another device.' });
      return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(auth.make('owner', version), { secure: trustProxy || req.socket.encrypted, days: 30 }) });
    }
    if (route === '/api/logout' && method === 'POST') return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', {}) });
    if (!signedIn(req)) return json(res, 401, { error: 'Please sign in.', passwordSet: Boolean(password) });
    if (method !== 'GET' && req.headers['x-nightshift'] !== '1') return json(res, 403, { error: 'Changes must come from the dashboard.' });
    const body = method === 'GET' ? {} : await readJson(req);
    const r = await dashboard(nightshift, method, route, body);
    if (r) return json(res, r.status, { passwordSet: Boolean(password), ...r.data });
    return json(res, 404, { error: 'Not found.' });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let m;
    try {
      if (url.pathname === '/health') return json(res, 200, { ok: true });
      if (url.pathname.startsWith('/api/')) return await dash(req, res, url);
      if ((m = url.pathname.match(/^\/apply\/([a-z0-9-]{1,40})\/?$/))) return await applyPage(req, res, url, m[1]);
      if ((m = url.pathname.match(/^\/hooks\/applicant\/([A-Za-z0-9_-]{10,60})$/))) return await hook(req, res, m[1]);
      if (url.pathname === '/twilio/sms') return await twilio(req, res);
      if ((m = url.pathname.match(/^\/calendar\/([A-Za-z0-9_-]{10,60})\.ics$/)) && req.method === 'GET') {
        let body;
        try { body = nightshift.calendar(m[1]); } catch { res.writeHead(404); return res.end('Not found.'); }
        res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(body);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
      if (url.pathname === '/' || url.pathname === '/app') { res.writeHead(302, { Location: '/app/' }); return res.end(); }
      const file = staticFile(url.pathname);
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found.'); }
      const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
      if (file.endsWith('.html')) headers['Content-Security-Policy'] = CSP;
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      const status = e instanceof InputError ? e.status : 500;
      if (status === 500) log(e);
      if (res.headersSent) return res.end();
      json(res, status, { error: status === 500 ? 'Something went wrong.' : e.message });
    }
  });
  server.on('close', () => store.flush());
  Object.assign(server, { store, nightshift, password });
  const timer = setInterval(() => nightshift.tick().catch((e) => log(e)), 60e3);
  timer.unref();
  server.on('close', () => clearInterval(timer));
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  let server;
  try { server = await createServer(); } catch (e) { console.error(e.message); process.exit(1); }
  server.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`Nightshift is running at http://localhost:${port}/app/`);
    if (!server.password) console.log('  No NIGHTSHIFT_PASSWORD set, so the dashboard only works from this computer.');
    if (!process.env.NIGHTSHIFT_PUBLIC_URL) console.log('  No NIGHTSHIFT_PUBLIC_URL set, so replies from Twilio can\'t be checked and are turned away.');
  });
  const stop = () => { server.store.flush(); process.exit(0); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
