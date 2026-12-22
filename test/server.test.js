import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../server.mjs';
import { validTwilio } from '../src/send.js';
import { NOW } from './helpers.js';

const sign = (token, url, params) => crypto.createHmac('sha1', token).update(url + Object.keys(params).sort().map((k) => k + params[k]).join('')).digest('base64');

test('a Twilio signature covers the address and every field', () => {
  const params = { CallSid: 'CA1234567890ABCDE', Caller: '+12349013030', Digits: '1234', From: '+12349013030', To: '+18005551212' };
  assert.equal(validTwilio('12345', 'https://example.com/myapp', params, sign('12345', 'https://example.com/myapp', params)), true);
  assert.equal(validTwilio('12345', 'https://example.com/myapp', { ...params, Digits: '9' }, sign('12345', 'https://example.com/myapp', params)), false);
});

test('apply page, a job board webhook, Twilio replies and the dashboard', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nightshift-'));
  const outbox = [];
  const server = await createServer({ env: { NIGHTSHIFT_PASSWORD: 'correct horse', NIGHTSHIFT_PUBLIC_URL: 'https://ns.example' }, dataDir: dir, log: () => {}, now: () => NOW, sender: { text: async (c, m) => { outbox.push(m); } } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (method, p, body, headers = {}) => {
    const form = typeof body === 'string';
    const res = await fetch(base + p, { method, redirect: 'manual', headers: { 'X-Nightshift': '1', ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' } : {}), ...headers }, body: body ? (form ? body : JSON.stringify(body)) : undefined });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let data = text; try { data = JSON.parse(text); } catch { /* html */ }
    return { status: res.status, data, headers: res.headers };
  };
  try {
    assert.equal((await call('GET', '/api/state')).status, 401);
    assert.equal((await call('POST', '/api/login', { password: 'correct horse' })).status, 200);
    await call('POST', '/api/settings', { twilio: { sid: 'AC' + 'b'.repeat(32), token: 'twilio-token', from: '+14165550100' } });
    const loc = (await call('POST', '/api/locations', { name: 'Depot', address: '1 Dock Rd', hours: { tz: 'America/Toronto' } })).data.locations[0].id;
    const st = await call('POST', '/api/jobs', { title: 'Picker', location: loc });
    const slug = st.data.jobs[0].slug;
    const page = await call('GET', `/apply/${slug}`);
    assert.match(page.data, /Picker/);
    assert.match(page.headers.get('content-security-policy'), /form-action 'self'/);
    const bad = await call('POST', `/apply/${slug}`, 'name=Ann&phone=12&texts=yes');
    assert.equal(bad.status, 400);
    const ok = await call('POST', `/apply/${slug}`, 'name=Ann%20Lee&phone=416-555-0111&texts=yes');
    assert.match(ok.data, /texting you now/);
    assert.match(outbox[0].body, /^Hi Ann, thanks for applying/);
    const st2 = await call('GET', '/api/state');
    assert.equal((await call('POST', new URL(st2.data.hookUrl).pathname.replace(/.$/, 'x'), { job: slug, name: 'X', phone: '4165550112' })).status, 404);
    const h = await call('POST', new URL(st2.data.hookUrl).pathname, { job: slug, name: 'Bo Diaz', phone: '4165550112', source: 'Indeed', sms_consent: true });
    assert.equal(h.data.texted, true);
    const params = { From: '+14165550111', To: '+14165550100', Body: 'YES' };
    const unsigned = await fetch(`${base}/twilio/sms`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params).toString() });
    assert.equal(unsigned.status, 403);
    const signed = await fetch(`${base}/twilio/sms`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Twilio-Signature': sign('twilio-token', 'https://ns.example/twilio/sms', params) }, body: new URLSearchParams(params).toString() });
    assert.equal(signed.status, 200);
    assert.match(await signed.text(), /<Response><\/Response>/);
    assert.match(outbox.at(-1).body, /^Can you work weekend evenings\?/);
    server.store.flush();
    assert.equal(fs.readFileSync(path.join(dir, 'nightshift.json'), 'utf8').includes('twilio-token'), false, 'the token is sealed');
    assert.equal((await call('GET', '/app/../server.mjs')).status, 404);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
