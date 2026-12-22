// Made from src/ by scripts/build.mjs. Don't edit this copy; run "npm run build".
(function () {
'use strict';
var mods = {};
mods["crypto"] = (function () {
// Random ids, hashes, and sealing the Meta access tokens, with WebCrypto, so the same
// code runs in Node and in the browser demo.
const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

const ABC = 'abcdefghijklmnopqrstuvwxyz0123456789';
/** A random id such as acc_k3j9x2m1q8w4. */
function newId(prefix, n = 12) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  return prefix + Array.from(a, (b) => ABC[b % 36]).join('');
}
/** A long random secret, as URL-safe base64. */
function newSecret(n = 32) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  let s = '';
  for (const b of a) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(text) { return hex(await subtle().digest('SHA-256', enc.encode(String(text)))); }

async function hmacHex(secret, text) {
  const key = await subtle().importKey('raw', enc.encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await subtle().sign('HMAC', key, enc.encode(String(text))));
}

const b64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Seals and opens account secrets (the Twilio token) with AES-256-GCM. */
async function sealer(secret) {
  const raw = await subtle().digest('SHA-256', enc.encode(`nightshift-tokens:${secret}`));
  const key = await subtle().importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  return {
    async seal(obj) {
      const iv = new Uint8Array(12);
      globalThis.crypto.getRandomValues(iv);
      const ct = await subtle().encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
      return `v1.${b64(iv)}.${b64(new Uint8Array(ct))}`;
    },
    async open(sealed) {
      const [v, iv, ct] = String(sealed ?? '').split('.');
      if (v !== 'v1') throw new Error('This token is in a format Nightshift doesn\'t know.');
      try {
        const pt = await subtle().decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ct));
        return JSON.parse(new TextDecoder().decode(pt));
      } catch { throw new Error('Nightshift couldn\'t open a saved token. Was NIGHTSHIFT_SECRET changed?'); }
    },
  };
}

return { newId, newSecret, sha256Hex, hmacHex, sealer };
})();
mods["http"] = (function () {
// JSON (or text) over HTTP for Twilio and your calendar: waits and tries again when a platform
// says to slow down, and turns errors into plain words.

class SourceError extends Error {
  constructor(message, { status = 502, code = 'SOURCE', retryable = false } = {}) { super(message); this.status = status; this.code = code; this.retryable = retryable; }
}

async function request(f, url, { method = 'GET', headers = {}, body, label = 'The platform', tries = 3, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), explain = () => '', raw = false } = {}) {
  for (let i = 0; ; i++) {
    let res;
    try { res = await f(url, { method, headers, body }); } catch (e) {
      if (i < tries - 1) { await sleep(1000 * (i + 1)); continue; }
      throw new SourceError(`Couldn't reach ${label}: ${e.message}`, { code: 'NETWORK', retryable: true });
    }
    if ((res.status === 429 || res.status === 503) && i < tries - 1) {
      await sleep(Math.min(Number(res.headers.get('retry-after')) || 2 ** i * 2, 60) * 1000);
      continue;
    }
    const text = await res.text();
    if (raw && res.ok) return text;
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (res.ok) return data;
    const err = Array.isArray(data) ? data[0]?.error : data?.error;
    const msg = (typeof err === 'string' ? err : err?.message) ?? data?.error_description ?? '';
    const own = explain(res.status, data, msg);
    if (own) throw new SourceError(own, { status: res.status === 401 ? 401 : 502, code: res.status === 401 ? 'AUTH' : 'SOURCE' });
    if (res.status === 401) throw new SourceError(`${label} didn't accept the sign-in. Connect it again under Connections.`, { status: 401, code: 'AUTH' });
    throw new SourceError(`${label} said: ${res.status}${msg ? ` ${msg}` : ''}`, { retryable: res.status >= 500 });
  }
}

return { SourceError, request };
})();
mods["store"] = (function () {
// Locations, jobs, applicants and their texts, kept in one JSON file (or in memory, for the
// demo).

class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const DEFAULT_SETTINGS = {
  company: 'Your company',
  quiet: { on: true, from: '21:00', to: '08:00', answerNew: true },
  reminders: { dayBefore: true, hoursBefore: 2 },
  twilio: { sid: '', token: null, from: '' },
};

class Store {
  constructor({ now = () => Date.now(), persist = null } = {}) {
    this.now = now;
    this.persist = persist;
    const saved = persist?.load() ?? null;
    this.data = { version: 1, settings: JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), locations: [], jobs: [], applicants: [], logs: [], hookKey: null, feedKey: null, ...(saved ?? {}) };
  }
  save() { this.persist?.save(this.data); }
  iso() { return new Date(this.now()).toISOString(); }
  get settings() { return this.data.settings; }
  find(kind, id, what) { const x = this.data[kind].find((y) => y.id === id); if (!x) throw new InputError(`That ${what} isn't here any more.`, 404); return x; }
  location(id) { return this.find('locations', id, 'location'); }
  job(id) { return this.find('jobs', id, 'job'); }
  applicant(id) { return this.find('applicants', id, 'applicant'); }
  log(level, text) {
    this.data.logs.unshift({ at: this.iso(), level, text: String(text).slice(0, 500) });
    if (this.data.logs.length > 500) this.data.logs.length = 500;
    this.save();
  }
}

/** Keeps the store in nightshift.json in a folder. Writes are gathered for a second. */
async function fileStore(dir, opts = {}) {
  const fs = await import('node:fs');
  const path = await import('node:path');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'nightshift.json');
  let timer = null, latest = null;
  const flush = () => { if (!latest) return; const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(latest), { mode: 0o600 }); fs.renameSync(tmp, file); latest = null; clearTimeout(timer); timer = null; };
  const store = new Store({ ...opts, persist: {
    load: () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
    save: (d) => { latest = d; if (!timer) { timer = setTimeout(flush, 1000); timer.unref?.(); } },
  } });
  store.flush = flush;
  return store;
}

return { InputError, DEFAULT_SETTINGS, Store, fileStore };
})();
mods["slots"] = (function () {
// Free interview times: your interview hours, minus interviews already booked, and an iCal
// feed of the interviews Nightshift books, to add to the calendar you already use.

const pad = (n) => String(n).padStart(2, '0');
const fmts = new Map();
function fmt(tz) {
  if (!fmts.has(tz)) fmts.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }));
  return fmts.get(tz);
}
function validZone(tz) { try { fmt(tz); return true; } catch { return false; } }

/** The wall clock in a time zone. */
function local(ms, tz) {
  const p = Object.fromEntries(fmt(tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, minute: +p.minute, weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}
/** The moment a wall-clock date and time happens in a time zone. */
function at(date, time, tz) {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const want = Date.UTC(y, mo - 1, d, h, mi);
  let guess = want;
  for (let i = 0; i < 3; i++) {
    const l = local(guess, tz);
    const [ly, lm, ld] = l.date.split('-').map(Number);
    guess += want - Date.UTC(ly, lm - 1, ld, l.hour, l.minute);
  }
  return guess;
}
const addDay = (date, n) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const mins = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

const DEFAULT_HOURS = { tz: 'UTC', days: [1, 2, 3, 4, 5], from: '09:00', to: '17:00', length: 15, buffer: 0, noticeHours: 2, horizonDays: 10 };

function checkHours(h = {}) {
  const out = { ...DEFAULT_HOURS, ...h };
  if (!validZone(out.tz)) throw new Error(`"${out.tz}" isn't a time zone. Use one like America/Toronto or Europe/London.`);
  for (const k of ['from', 'to']) if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(out[k])) throw new Error('Write times as HH:MM, such as 09:00.');
  if (mins(out.to) <= mins(out.from)) throw new Error('The day has to end after it starts.');
  out.days = [...new Set((out.days ?? []).map(Number))].filter((d) => d >= 0 && d <= 6).sort();
  if (!out.days.length) throw new Error('Choose at least one day for interviews.');
  for (const [k, lo, hi] of [['length', 5, 240], ['buffer', 0, 120], ['noticeHours', 0, 168], ['horizonDays', 1, 60]]) {
    const n = Number(out[k]);
    if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`Choose ${k} from ${lo} to ${hi}.`);
    out[k] = n;
  }
  return out;
}

/** Every free start time, as ms, from now. busy is a list of { start, end } in ms. */
function freeSlots(hours, busy, now, { max = 200 } = {}) {
  const h = checkHours(hours);
  const step = Math.max(h.length, 15);
  const earliest = now + h.noticeHours * 3600e3;
  const out = [];
  const today = local(now, h.tz).date;
  for (let i = 0; i <= h.horizonDays && out.length < max; i++) {
    const date = addDay(today, i);
    const wd = new Date(`${date}T12:00:00Z`).getUTCDay();
    if (!h.days.includes(wd)) continue;
    for (let m = mins(h.from); m + h.length <= mins(h.to); m += step) {
      const start = at(date, `${pad(Math.floor(m / 60))}:${pad(m % 60)}`, h.tz);
      const end = start + h.length * 60e3;
      if (start < earliest) continue;
      const pad0 = h.buffer * 60e3;
      if (busy.some((b) => start < b.end + pad0 && end > b.start - pad0)) continue;
      out.push(start);
    }
  }
  return out;
}

/** A few times to offer: the first free one, then the first that's at least 3 hours later, and so on. */
function pickOffer(free, count = 2, { after = 0 } = {}) {
  const list = free.filter((t) => t > after);
  const out = [];
  for (const t of list) {
    if (out.length >= count) break;
    if (!out.length || t - out[out.length - 1] >= 3 * 3600e3) out.push(t);
  }
  for (const t of list) { if (out.length >= count) break; if (!out.includes(t)) out.push(t); }
  return out.sort((a, b) => a - b);
}

/** "Thu 2:30 PM" in the business's time zone. */
function label(ms, tz, { long = false } = {}) {
  const o = long ? { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz } : { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: tz };
  return new Intl.DateTimeFormat('en-US', o).format(new Date(ms)).replace(/:00(?= [AP]M)/, '').replace(',', '');
}

/* ------------------------------------------------------------ iCal */

const icsStamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const icsText = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const fold = (l) => { const out = []; let s = l; while (s.length > 74) { out.push(s.slice(0, 74)); s = ' ' + s.slice(74); } out.push(s); return out.join('\r\n'); };

/** An iCal feed of bookings. */
function feed(name, bookings, now = Date.now()) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Nightshift//Interviews//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${icsText(name)}`];
  for (const b of bookings) {
    lines.push('BEGIN:VEVENT', `UID:${b.id}@nightshift`, `DTSTAMP:${icsStamp(now)}`, `DTSTART:${icsStamp(b.start)}`, `DTEND:${icsStamp(b.end)}`, `SUMMARY:${icsText(b.title)}`, `DESCRIPTION:${icsText(b.notes)}`, b.status === 'cancelled' ? 'STATUS:CANCELLED' : 'STATUS:CONFIRMED', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

return { validZone, local, at, DEFAULT_HOURS, checkHours, freeSlots, pickOffer, label, feed };
})();
mods["screen"] = (function () {
// A job's screening script, and how Nightshift follows it by text.
// Nightshift doesn't write its own messages: every text it sends comes from the job's
// script. It works out what an applicant meant with plain rules (a number, yes or no, a
// word from an answer, a time), and passes anything it doesn't understand to a person.
// An answer that doesn't fit never rejects anyone by itself: it puts them in front of a
// person, unless you choose to send a polite "not this time".

const DEFAULT_SCRIPT = {
  intro: 'Hi {first_name}, thanks for applying to {company} for {job}. Got 2 minutes for {count} quick questions? Reply YES to start.',
  questions: [
    { id: 'hours', text: 'Can you work weekend evenings?', kind: 'yesno', fit: 'yes' },
    { id: 'card', text: 'Do you have a food handler card?', kind: 'yesno', fit: 'any' },
    { id: 'start', text: 'When could you start?', kind: 'choice', options: [{ label: 'Right away', fit: true }, { label: 'In 2 weeks', fit: true }, { label: 'Later than that', fit: true }] },
  ],
  offer: 'Thanks, {first_name}. Pick an interview time:',
  booked: 'Booked. See you {when} at {place}. Reply here if anything changes.',
  review: 'Thanks, {first_name}. The hiring manager will look at your answers and get back to you.',
  decline: 'Thanks for your time, {first_name}. This role isn\'t the right fit just now, but we\'d be glad to hear from you for future openings.',
  onFail: 'review',
  nudge: 'Hi {first_name}, just checking you saw this. Reply YES and we\'ll get your interview booked.',
  confused: 'Sorry, I didn\'t catch that. Reply with the number:',
  handoff: 'Thanks. I\'ll ask the hiring manager to reply.',
  handoffWords: ['pay', 'wage', 'hourly', 'salary', 'tips', 'benefits', 'visa', 'accommodation', 'disability', 'pregnant', 'complaint'],
  bot: 'This is {company}\'s automated hiring assistant. A person reads every conversation. Reply YES to carry on, or ask your question and the hiring manager will reply.',
  noTimes: 'Thanks, {first_name}. The hiring manager will text you to find an interview time.',
  remind: 'Reminder: your interview at {company} is {when}, at {place}. Reply here if you can\'t make it.',
};

const KINDS = ['yesno', 'choice', 'text'];
const clean = (s, max = 600) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function checkScript(input = {}) {
  const s = { ...DEFAULT_SCRIPT, ...input };
  const out = {};
  for (const k of ['intro', 'offer', 'booked', 'review', 'decline', 'nudge', 'confused', 'handoff', 'bot', 'noTimes', 'remind']) out[k] = clean(s[k], 480);
  for (const k of ['bot', 'confused', 'handoff', 'noTimes', 'review', 'nudge', 'remind']) if (!out[k]) out[k] = DEFAULT_SCRIPT[k];
  if (!out.intro) throw new Error('Write the first text, which asks if they have a couple of minutes.');
  if (!out.booked.includes('{when}')) throw new Error('The booked text needs {when} in it, so they know the time.');
  out.onFail = s.onFail === 'decline' ? 'decline' : 'review';
  if (out.onFail === 'decline' && !out.decline) throw new Error('Write the "not this time" text, or send people who don\'t fit to a person instead.');
  out.questions = (s.questions ?? []).slice(0, 8).map((q, i) => {
    const kind = KINDS.includes(q.kind) ? q.kind : q.options?.length ? 'choice' : 'text';
    const text = clean(q.text, 300);
    if (!text) throw new Error(`Question ${i + 1} needs words.`);
    const o = { id: String(q.id || `q${i + 1}`).replace(/[^\w-]/g, '').slice(0, 30) || `q${i + 1}`, text, kind };
    if (kind === 'yesno') o.fit = ['yes', 'no'].includes(q.fit) ? q.fit : 'any';
    if (kind === 'choice') {
      o.options = (q.options ?? []).map((x) => ({ label: clean(typeof x === 'string' ? x : x.label, 60), fit: typeof x === 'string' ? true : x.fit !== false })).filter((x) => x.label).slice(0, 6);
      if (o.options.length < 2) throw new Error(`Question ${i + 1} needs at least two answers to choose from.`);
    }
    return o;
  });
  if (!out.questions.length) throw new Error('Add at least one question.');
  out.handoffWords = (Array.isArray(s.handoffWords) ? s.handoffWords : String(s.handoffWords ?? '').split(',')).map((w) => clean(w, 40).toLowerCase()).filter(Boolean).slice(0, 50);
  return out;
}

const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m));
const norm = (s) => String(s ?? '').toLowerCase().replace(/[’']/g, "'").replace(/[^\p{L}\p{N}:' ]+/gu, ' ').replace(/\s+/g, ' ').trim();
const YES = /^(y|ya|yes|yeah|yep|yup|sure|ok|okay|sounds good|please|definitely|absolutely|of course|i can|i do|i have|go ahead|ready)\b/;
const NO = /^(n|no|nope|nah|not really|i can't|i cant|i don't|i dont|i do not|i cannot)\b/;
const STOP = /^(stop|stopall|unsubscribe|cancel|end|quit)$/;
const BOT = /\b(are you|is this|am i talking to) (a |an )?(bot|robot|ai|automated|real person|human|person|computer)\b|\b(bot|ai)\?/;
const THANKS = /^(thanks|thank you|thx|ty|great|perfect|awesome|cool|ok|okay|see you|👍|🙏)\b/;
const ORD = { first: 1, '1st': 1, one: 1, second: 2, '2nd': 2, two: 2, third: 3, '3rd': 3, three: 3, fourth: 4, '4th': 4, four: 4 };
const OTHER = /\b(none|neither|other|another|different|later|next week|doesn't work|doesnt work|can't make|cant make|busy)\b/;

function yesNo(text) { const t = norm(text); return NO.test(t) ? 'no' : YES.test(t) ? 'yes' : null; }

/** Which option a reply means, by number, ordinal or the option's words. Returns an index or -1. */
function matchOption(text, labels) {
  const t = norm(text);
  if (!t) return -1;
  const num = t.match(/^(\d)\b/);
  if (num && Number(num[1]) >= 1 && Number(num[1]) <= labels.length) return Number(num[1]) - 1;
  const ord = t.match(/^(the )?(first|1st|one|second|2nd|two|third|3rd|three|fourth|4th|four)( one)?$/);
  if (ord && ORD[ord[2]] <= labels.length) return ORD[ord[2]] - 1;
  const L = labels.map(norm);
  const i = L.indexOf(t);
  if (i >= 0) return i;
  const hits = L.map((l, k) => (l.length >= 2 && (` ${t} `.includes(` ${l} `) || (t.length >= 3 && l.includes(t))) ? k : -1)).filter((k) => k >= 0);
  return hits.length === 1 ? hits[0] : -1;
}

/** Which offered time a reply means. labelOf gives "Tue 10:00 AM". */
function matchTime(text, times, labelOf) {
  const i = matchOption(text, times.map(labelOf));
  if (i >= 0) return times[i];
  const t = norm(text);
  const m = t.match(/\b(\d{1,2})(?::|\.| )?(\d{2})?\s*(am|pm)?\b/);
  if (!m) return null;
  const hits = times.filter((x) => {
    const l = norm(labelOf(x));
    const lm = l.match(/(\d{1,2})(?::(\d{2}))? (am|pm)/);
    if (!lm) return false;
    const day = t.match(/\b(mon|tue|wed|thu|fri|sat|sun)/);
    return Number(lm[1]) === Number(m[1]) && (m[2] ?? '00') === (lm[2] ?? '00') && (!m[3] || m[3] === lm[3]) && (!day || l.startsWith(day[1]));
  });
  return hits.length === 1 ? hits[0] : null;
}

const list = (labels) => labels.map((l, i) => `${i + 1}) ${l}`).join('\n');

/**
 * The text that opens a conversation.
 */
function opening(script, vars) { return fill(script.intro, { ...vars, count: script.questions.length }); }

/**
 * One step of a conversation: what Nightshift texts back to the applicant's message.
 * conv: { stage, q, answers, offered, rounds, retries }
 * ctx: { vars, offerTimes(after) => [ms], label(ms), longLabel(ms) }
 * Returns { replies: [text], patch, book?, needsYou?, event? }.
 */
function step(script, conv, text, ctx) {
  const vars = { ...ctx.vars, count: script.questions.length };
  const say = (t) => fill(t, vars);
  const t = norm(text);
  const stage = conv.stage ?? 'invited';
  const out = { replies: [], patch: {} };
  if (['stopped', 'handoff', 'paused'].includes(stage)) return out;
  if (STOP.test(t)) return { replies: [], patch: { stage: 'stopped' }, event: 'stopped' }; // the carrier or Twilio sends the opt-out confirmation
  const words = script.handoffWords.find((w) => ` ${t} `.includes(` ${w} `) || (w.includes(' ') && t.includes(w)));
  if (words && !['booked', 'declined', 'review'].includes(stage)) return { replies: [say(script.handoff)], patch: { stage: 'handoff' }, needsYou: `They asked about "${words}".`, event: 'handoff' };
  if (BOT.test(t)) return { replies: [say(script.bot)], patch: {} };

  const ask = (i) => {
    const q = script.questions[i];
    if (q.kind === 'choice') return `${q.text}\n${list(q.options.map((o) => o.label))}`;
    if (q.kind === 'yesno') return `${q.text} Reply YES or NO.`;
    return q.text;
  };
  const offer = (after = 0) => {
    const times = ctx.offerTimes(after);
    if (!times.length) return { replies: [say(script.noTimes)], patch: { stage: 'handoff' }, needsYou: 'There were no free interview times to offer.', event: 'handoff' };
    return { replies: [`${say(script.offer)}\n${list([...times.map(ctx.label), 'Another time'])}`], patch: { stage: 'pick', offered: times, retries: 0 } };
  };
  const giveUp = (why) => ({ replies: [say(script.handoff)], patch: { stage: 'handoff' }, needsYou: why, event: 'handoff' });

  if (stage === 'invited') {
    const yn = yesNo(text);
    if (yn === 'yes') return { replies: [ask(0)], patch: { stage: 'q', q: 0, answers: {}, retries: 0 }, event: 'started' };
    if (yn === 'no') return { replies: [say(script.noTimes)], patch: { stage: 'handoff' }, needsYou: 'They said they can\'t answer the questions now.', event: 'handoff' };
    if ((conv.retries ?? 0) >= 1) return giveUp('Nightshift couldn\'t tell if they wanted to start.');
    return { replies: ['Reply YES to start the questions.'], patch: { retries: (conv.retries ?? 0) + 1 } };
  }

  if (stage === 'q') {
    const i = conv.q ?? 0;
    const q = script.questions[i];
    let value, fit = true;
    if (q.kind === 'yesno') {
      const yn = yesNo(text);
      if (!yn) { if ((conv.retries ?? 0) >= 1) return giveUp(`Nightshift didn't understand the answer to "${q.text}".`); return { replies: ['Please reply YES or NO.'], patch: { retries: (conv.retries ?? 0) + 1 } }; }
      value = yn === 'yes' ? 'Yes' : 'No';
      fit = q.fit === 'any' || q.fit === yn;
    } else if (q.kind === 'choice') {
      const k = matchOption(text, q.options.map((o) => o.label));
      if (k < 0) { if ((conv.retries ?? 0) >= 1) return giveUp(`Nightshift didn't understand the answer to "${q.text}".`); return { replies: [`${say(script.confused)}\n${list(q.options.map((o) => o.label))}`], patch: { retries: (conv.retries ?? 0) + 1 } }; }
      value = q.options[k].label;
      fit = q.options[k].fit;
    } else {
      value = String(text).trim().slice(0, 500);
      if (!value) return out;
    }
    const answers = { ...(conv.answers ?? {}), [q.id]: value };
    const misses = [...(conv.misses ?? []), ...(fit ? [] : [q.id])];
    if (i + 1 < script.questions.length) return { replies: [ask(i + 1)], patch: { q: i + 1, answers, misses, retries: 0 } };
    if (misses.length) {
      if (script.onFail === 'decline') return { replies: [say(script.decline)], patch: { stage: 'declined', answers, misses }, event: 'declined' };
      return { replies: [say(script.review)], patch: { stage: 'review', answers, misses }, needsYou: 'Some answers didn\'t match what the job needs. Have a look.', event: 'review' };
    }
    const r = offer();
    r.patch = { ...r.patch, answers, misses };
    r.event = r.event ?? 'qualified';
    return r;
  }

  if (stage === 'pick') {
    const times = conv.offered ?? [];
    const k = matchOption(text, [...times.map(ctx.label), 'Another time']);
    const chosen = k >= 0 && k < times.length ? times[k] : k === times.length ? null : matchTime(text, times, ctx.label);
    if (chosen) { vars.when = ctx.longLabel(chosen); return { replies: [say(script.booked)], patch: { stage: 'booked', retries: 0 }, book: chosen, event: 'booked' }; }
    if (k === times.length || OTHER.test(t)) {
      if ((conv.rounds ?? 0) >= 2) return giveUp('None of the offered interview times worked.');
      const r = offer(Math.max(...times) + 1);
      r.patch.rounds = (conv.rounds ?? 0) + 1;
      return r;
    }
    if ((conv.retries ?? 0) >= 1) return giveUp('Nightshift couldn\'t tell which time they meant.');
    return { replies: [`${say(script.confused)}\n${list([...times.map(ctx.label), 'Another time'])}`], patch: { retries: (conv.retries ?? 0) + 1 } };
  }

  // After booking or review, thanks needs nothing, and anything else goes to a person.
  if (THANKS.test(t) && t.split(' ').length <= 4) return out;
  return giveUp(stage === 'booked' ? 'They wrote again after booking their interview.' : 'They wrote again after the questions.');
}

return { DEFAULT_SCRIPT, checkScript, fill, STOP, yesNo, matchOption, matchTime, opening, step };
})();
mods["core"] = (function () {
// Nightshift: locations and their interview hours, jobs and their screening scripts,
// applicants and their texts, interviews and reminders, and the dashboard's routes (shared
// by the server and the in-browser demo).
const { newId, newSecret, sealer } = mods["crypto"];
const { InputError } = mods["store"];
const { checkHours, freeSlots, pickOffer, label, local, at, feed } = mods["slots"];
const { checkScript, step, opening, fill, STOP } = mods["screen"];

const clean = (s, max = 120) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanBlock = (s, max = 2000) => String(s ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
const slugOf = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const NUDGE_HOURS = 24, GIVE_UP_HOURS = 72;
const STAGES = { queued: 'Waiting to text', invited: 'Texted', q: 'Answering', pick: 'Picking a time', booked: 'Interview booked', review: 'Needs a look', handoff: 'Needs you', declined: 'Told not this time', no_reply: 'No reply', stopped: 'Replied STOP', paused: 'You took over', no_text: 'Call them' };

/** Phone numbers as +15551234567. A number without a country code gets +1. */
function cleanPhone(s) {
  const raw = String(s ?? '').trim();
  if (!raw) return '';
  const d = raw.replace(/[^\d]/g, '');
  if (raw.startsWith('+')) return d.length >= 8 && d.length <= 15 ? `+${d}` : null;
  if (d.length === 10) return `+1${d}`;
  if (d.length === 11 && d.startsWith('1')) return `+${d}`;
  return null;
}
const first = (name) => String(name ?? '').trim().split(/\s+/)[0] || 'there';

class Nightshift {
  constructor({ store, now = () => Date.now(), log = () => {}, publicUrl = '', send = null, demo = false }) {
    Object.assign(this, { store, now, logger: log, publicUrl: publicUrl.replace(/\/$/, ''), sender: send, demo });
  }
  static async create(opts) {
    const n = new Nightshift(opts);
    n.box = await sealer(opts.secret);
    if (!n.data.hookKey) n.data.hookKey = newSecret(18);
    if (!n.data.feedKey) n.data.feedKey = newSecret(18);
    n.store.save();
    return n;
  }
  get settings() { return this.store.settings; }
  get data() { return this.store.data; }
  log(level, text) { this.store.log(level, text); this.logger(level, text); }
  iso(ms = this.now()) { return new Date(ms).toISOString(); }
  textReady() { const t = this.settings.twilio; return this.demo || Boolean(t.sid && t.token && t.from); }

  /* ------------------------------------------------------------ settings */
  async saveSettings(b) {
    const s = this.settings;
    if ('company' in b) s.company = clean(b.company, 80) || 'Your company';
    if (b.quiet) {
      const q = { on: Boolean(b.quiet.on), from: String(b.quiet.from ?? s.quiet.from), to: String(b.quiet.to ?? s.quiet.to), answerNew: b.quiet.answerNew !== false };
      if (![q.from, q.to].every((x) => /^([01]\d|2[0-3]):[0-5]\d$/.test(x))) throw new InputError('Write quiet hours as HH:MM, such as 21:00.');
      s.quiet = q;
    }
    if (b.reminders) {
      const h = Number(b.reminders.hoursBefore);
      if (!(Number.isInteger(h) && h >= 0 && h <= 12)) throw new InputError('Choose 0 to 12 hours for the reminder on the day (0 turns it off).');
      s.reminders = { dayBefore: Boolean(b.reminders.dayBefore), hoursBefore: h };
    }
    if (b.twilio) {
      const t = b.twilio;
      const sid = clean(t.sid ?? s.twilio.sid, 64);
      if (sid && !/^AC[0-9a-f]{32}$/i.test(sid)) throw new InputError('Your Twilio account SID starts with AC and has 34 characters.');
      const from = clean(t.from ?? s.twilio.from, 40);
      if (from && !/^(\+\d{8,15}|MG[0-9a-f]{32})$/i.test(from)) throw new InputError('Write the from number like +14165550100, or paste a messaging service SID (it starts with MG).');
      s.twilio = { ...s.twilio, sid, from };
      if (t.token) s.twilio.token = await this.box.seal({ v: String(t.token).trim() });
    }
    this.store.save();
  }
  async twilioToken() { return this.settings.twilio.token ? (await this.box.open(this.settings.twilio.token)).v : null; }

  /* ------------------------------------------------------------ locations and jobs */
  saveLocation(id, b) {
    const l = id ? this.store.location(id) : { id: newId('lc_') };
    l.name = clean(b.name ?? l.name, 80);
    if (!l.name) throw new InputError('Give the location a name.');
    l.address = clean(b.address ?? l.address, 200);
    l.interviewer = clean(b.interviewer ?? l.interviewer, 80);
    try { l.hours = checkHours({ length: 20, buffer: 10, noticeHours: 12, horizonDays: 7, ...(l.hours ?? {}), ...(b.hours ?? {}) }); } catch (e) { throw new InputError(e.message); }
    if (!id) this.data.locations.push(l);
    this.store.save();
    return l;
  }
  saveJob(id, b) {
    const j = id ? this.store.job(id) : { id: newId('jb_'), on: true, script: checkScript({}) };
    j.title = clean(b.title ?? j.title, 80);
    if (!j.title) throw new InputError('Give the job a title, such as Line Cook.');
    const loc = b.location ?? j.location;
    this.store.location(loc);
    j.location = loc;
    const slug = slugOf(b.slug ?? j.slug ?? `${j.title}-${this.store.location(loc).name}`);
    if (!slug) throw new InputError('Give the apply page a short address.');
    if (this.data.jobs.some((x) => x.slug === slug && x.id !== j.id)) throw new InputError(`Another job already uses /apply/${slug}.`);
    j.slug = slug;
    if ('on' in b) j.on = Boolean(b.on);
    if (b.script) { try { j.script = checkScript({ ...j.script, ...b.script }); } catch (e) { throw new InputError(e.message); } }
    if (!id) this.data.jobs.push(j);
    this.store.save();
    return j;
  }

  /* ------------------------------------------------------------ applicants */
  vars(a) {
    const j = this.data.jobs.find((x) => x.id === a.job);
    const l = j && this.data.locations.find((x) => x.id === j.location);
    return { first_name: first(a.name), name: a.name, company: this.settings.company, job: j?.title ?? 'the job', place: l ? [l.name, l.address].filter(Boolean).join(', ') : this.settings.company, when: a.interview ? this.longLabel(a, a.interview.start) : '' };
  }
  tzOf(a) { const j = this.data.jobs.find((x) => x.id === a.job); const l = j && this.data.locations.find((x) => x.id === j.location); return l?.hours.tz ?? 'UTC'; }
  longLabel(a, ms) { return label(ms, this.tzOf(a), { long: true }); }
  quietNow(tz) {
    const q = this.settings.quiet;
    if (!q.on) return false;
    const l = local(this.now(), tz);
    const m = l.hour * 60 + l.minute;
    const [f, t] = [q.from, q.to].map((x) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3)));
    return f > t ? m >= f || m < t : m >= f && m < t;
  }
  quietEnds(tz) {
    const q = this.settings.quiet;
    const l = local(this.now(), tz);
    let ms = at(l.date, q.to, tz);
    if (ms <= this.now()) ms = at(new Date(Date.parse(`${l.date}T12:00:00Z`) + 86400e3).toISOString().slice(0, 10), q.to, tz);
    return ms;
  }

  /** A new applicant, from the apply page, a job board's webhook, a CSV or by hand. */
  async apply(b, { source = 'added by hand' } = {}) {
    const j = this.data.jobs.find((x) => x.id === b.job || x.slug === b.job);
    if (!j) throw new InputError('Choose which job they applied for.');
    const name = clean(b.name, 100);
    if (!name) throw new InputError('Please give your name.');
    const phone = cleanPhone(b.phone);
    if (phone === null || !phone) throw new InputError('Please give a mobile number we can text, with its area code.');
    const email = clean(b.email, 200);
    const smsOk = b.texts === true || b.texts === 'yes';
    const dup = this.data.applicants.find((x) => x.phone === phone && x.job === j.id && !['stopped'].includes(x.stage));
    if (dup) return { applicant: dup, duplicate: true };
    const a = { id: newId('ap_'), job: j.id, name, phone, email, source: clean(b.source, 60) || source, createdAt: this.store.iso(), smsOk, consentAt: smsOk ? this.store.iso() : null, stage: smsOk && j.on ? 'queued' : 'no_text', answers: {}, misses: [], messages: [], needsYou: smsOk ? null : 'They didn\'t agree to texts. Call or email them.', interview: null, reminded: {}, outcome: null, notes: cleanBlock(b.notes, 1000) };
    this.data.applicants.unshift(a);
    this.store.save();
    this.log('ok', `${name} applied for ${j.title} (${a.source}).`);
    if (a.stage === 'queued') await this.invite(a);
    return { applicant: a };
  }
  async invite(a) {
    const tz = this.tzOf(a);
    // Someone who applied a few minutes ago is waiting for the text, so it goes at any hour
    // unless you turned that off. Nudges and reminders always wait for quiet hours to end.
    const fresh = this.now() - Date.parse(a.createdAt) < 30 * 60e3 && this.settings.quiet.answerNew !== false;
    if (this.quietNow(tz) && !fresh) { a.sendAt = this.quietEnds(tz); this.store.save(); return false; }
    if (!this.textReady()) return false;
    const j = this.store.job(a.job);
    a.stage = 'invited';
    a.invitedAt = this.store.iso();
    a.sendAt = null;
    await this.text(a, opening(j.script, this.vars(a)));
    return true;
  }
  async text(a, body, { by = 'Nightshift' } = {}) {
    if (!a.smsOk || a.stage === 'stopped') return null;
    const msg = { at: this.store.iso(), dir: 'out', text: body, by, status: this.demo ? 'demo' : 'sent' };
    a.messages.push(msg);
    if (!this.demo) {
      try {
        const t = this.settings.twilio;
        await this.sender.text({ sid: t.sid, token: await this.twilioToken(), from: t.from }, { to: a.phone, body });
      } catch (e) {
        msg.status = 'failed';
        msg.error = e.message;
        if (/STOP/.test(e.message)) a.stage = 'stopped';
        this.log('warn', `Couldn't text ${a.name}: ${e.message}`);
      }
    }
    this.store.save();
    return msg;
  }
  /** A text from an applicant. */
  async receive(from, body) {
    const phone = cleanPhone(from);
    const mine = this.data.applicants.filter((x) => x.phone === phone);
    const a = mine.find((x) => !['stopped', 'no_text'].includes(x.stage)) ?? mine[0];
    if (!a) { this.log('warn', `A text came from a number that isn't an applicant. Nothing was sent back.`); return null; }
    const text = String(body ?? '').slice(0, 1600);
    a.messages.push({ at: this.store.iso(), dir: 'in', text });
    a.lastIn = this.store.iso();
    const j = this.data.jobs.find((x) => x.id === a.job);
    if (STOP.test(text.trim().toLowerCase())) { a.stage = 'stopped'; a.needsYou = null; this.log('ok', `${a.name} replied STOP. No more texts go to them.`); this.store.save(); return a; }
    if (a.stage === 'queued') { a.stage = 'invited'; a.invitedAt = this.store.iso(); a.sendAt = null; }
    if (a.stage === 'no_reply') a.stage = 'invited';
    const r = step(j.script, { stage: a.stage, q: a.q, answers: a.answers, misses: a.misses, offered: a.offered, rounds: a.rounds, retries: a.retries }, text, {
      vars: this.vars(a), label: (ms) => label(ms, this.tzOf(a)), longLabel: (ms) => this.longLabel(a, ms),
      offerTimes: (after) => pickOffer(this.free(j.location), 2, { after }),
    });
    Object.assign(a, r.patch);
    if (r.book) {
      const free = this.free(j.location);
      if (!free.includes(r.book)) { Object.assign(a, { stage: 'handoff' }); r.replies = ['Sorry, that time was just taken. The hiring manager will text you another.']; r.needsYou = 'The time they picked was taken a moment before.'; }
      else this.book(a, r.book);
    }
    if (r.needsYou) a.needsYou = r.needsYou;
    else if (!r.replies.length && ['paused', 'handoff'].includes(a.stage)) a.needsYou = 'They texted. Read it and reply.';
    for (const t of r.replies) await this.text(a, t);
    if (r.event && r.event !== 'started') this.log('ok', `${a.name}: ${STAGES[a.stage] ?? a.stage}${r.needsYou ? ` (${r.needsYou})` : ''}.`);
    this.store.save();
    return a;
  }
  book(a, start) {
    const j = this.store.job(a.job);
    const l = this.store.location(j.location);
    a.interview = { start, end: start + l.hours.length * 60e3, status: 'booked', at: this.store.iso() };
    a.reminded = {};
    a.stage = 'booked';
    this.store.save();
  }
  /** Free interview times at a location. */
  free(location) {
    const l = this.store.location(location);
    const busy = this.data.applicants.filter((x) => x.interview?.status === 'booked' && this.data.jobs.find((j) => j.id === x.job)?.location === location).map((x) => ({ start: x.interview.start, end: x.interview.end }));
    return freeSlots(l.hours, busy, this.now(), { max: 80 });
  }
  takeOver(id, on) {
    const a = this.store.applicant(id);
    if (on) { if (a.stage !== 'paused') a.resume = a.stage; a.stage = 'paused'; } else { a.stage = ['invited', 'q', 'pick'].includes(a.resume) ? a.resume : a.interview?.status === 'booked' ? 'booked' : 'review'; }
    a.needsYou = null;
    this.store.save();
  }
  async sendByHand(id, body) {
    const a = this.store.applicant(id);
    const text = cleanBlock(body, 480);
    if (!text) throw new InputError('Write the text.');
    if (!a.smsOk) throw new InputError(`${a.name} didn't agree to texts. Call or email them.`);
    if (a.stage === 'stopped') throw new InputError(`${a.name} replied STOP, so Nightshift won't text them.`);
    if (!this.textReady()) throw new InputError('Set up Twilio in Settings first.');
    if (a.stage !== 'paused') { a.resume = a.stage; a.stage = 'paused'; }
    a.needsYou = null;
    const m = await this.text(a, text, { by: 'You' });
    if (m?.status === 'failed') throw new InputError(`It didn't send: ${m.error}`, 502);
  }
  async bookByHand(id, start) {
    const a = this.store.applicant(id);
    const j = this.store.job(a.job);
    if (!this.free(j.location).includes(start)) throw new InputError('That time isn\'t free any more. Pick another.');
    this.book(a, start);
    a.needsYou = null;
    if (a.smsOk) await this.text(a, fill(j.script.booked, this.vars(a)), { by: 'You' });
  }
  cancelInterview(id) {
    const a = this.store.applicant(id);
    if (!a.interview || a.interview.status !== 'booked') throw new InputError('There\'s no interview booked.');
    a.interview.status = 'cancelled';
    a.stage = 'review';
    this.store.save();
  }
  remove(id) {
    const a = this.store.applicant(id);
    this.data.applicants = this.data.applicants.filter((x) => x !== a);
    this.log('ok', 'An applicant and their texts were deleted.');
    this.store.save();
  }
  setOutcome(id, b) {
    const a = this.store.applicant(id);
    if (!['hired', 'not_hired', 'withdrew', 'no_show', null].includes(b.outcome ?? null)) throw new InputError('Choose hired, not hired, withdrew or didn\'t show.');
    a.outcome = b.outcome ?? null;
    if (b.note) a.notes = cleanBlock(`${a.notes ? `${a.notes}\n` : ''}${b.note}`, 4000);
    if (a.outcome) a.needsYou = null;
    this.store.save();
  }

  /** Every few minutes: first texts held for quiet hours, one nudge, giving up, reminders. */
  async tick() {
    const r = { invited: 0, nudged: 0, reminded: 0 };
    const now = this.now();
    for (const a of this.data.applicants) {
      const tz = this.tzOf(a);
      if (a.stage === 'queued' && (!a.sendAt || a.sendAt <= now) && !this.quietNow(tz)) { if (await this.invite(a)) r.invited++; continue; }
      if (a.stage === 'invited' && !a.lastIn && a.invitedAt) {
        const h = (now - Date.parse(a.invitedAt)) / 3600e3;
        if (h >= GIVE_UP_HOURS) { a.stage = 'no_reply'; this.store.save(); continue; }
        if (h >= NUDGE_HOURS && !a.nudgedAt && !this.quietNow(tz)) { a.nudgedAt = this.store.iso(); await this.text(a, fill(this.store.job(a.job).script.nudge, this.vars(a))); r.nudged++; }
      }
      if (a.interview?.status === 'booked' && a.stage === 'booked' && a.interview.start > now) {
        const s = this.settings.reminders;
        const due = [];
        if (s.dayBefore) { const d = local(a.interview.start, tz).date; const prev = new Date(Date.parse(`${d}T12:00:00Z`) - 86400e3).toISOString().slice(0, 10); due.push(['day', at(prev, '18:00', tz)]); }
        if (s.hoursBefore) due.push(['hours', a.interview.start - s.hoursBefore * 3600e3]);
        for (const [k, when] of due) {
          if (a.reminded[k] || when > now || when < Date.parse(a.interview.at)) continue;
          if (now - when > 3 * 3600e3) { a.reminded[k] = 'skipped'; continue; } // too late to be useful
          if (k === 'day' && this.quietNow(tz)) continue;
          a.reminded[k] = this.store.iso();
          await this.text(a, fill(this.store.job(a.job).script.remind, this.vars(a)));
          r.reminded++;
        }
      }
    }
    this.store.save();
    return r;
  }

  /* ------------------------------------------------------------ reports and state */
  report() {
    return this.data.jobs.map((j) => {
      const list = this.data.applicants.filter((a) => a.job === j.id);
      const firsts = list.map((a) => { const o = a.messages.find((m) => m.dir === 'out' && m.by === 'Nightshift'); return o ? (Date.parse(o.at) - Date.parse(a.createdAt)) / 60e3 : null; }).filter((x) => x !== null).sort((x, y) => x - y);
      const tz = this.store.location(j.location).hours.tz;
      const after = list.filter((a) => { const l = local(Date.parse(a.createdAt), tz); return l.weekday === 0 || l.weekday === 6 || l.hour < 9 || l.hour >= 17; }).length;
      return { job: j.id, title: j.title, applicants: list.length, answered: list.filter((a) => Object.keys(a.answers).length).length, booked: list.filter((a) => a.interview).length, hired: list.filter((a) => a.outcome === 'hired').length, afterHours: list.length ? Math.round((after / list.length) * 100) : 0, medianFirst: firsts.length ? Math.round(firsts[Math.floor(firsts.length / 2)]) : null };
    });
  }
  calendar(key) {
    if (!key || key !== this.data.feedKey) throw new InputError('Not found.', 404);
    const list = this.data.applicants.filter((a) => a.interview && a.interview.status !== 'moved').map((a) => ({ id: a.id, start: a.interview.start, end: a.interview.end, status: a.interview.status, title: `Interview: ${a.name} (${this.data.jobs.find((j) => j.id === a.job)?.title ?? ''})`, notes: `${a.phone}${a.email ? ` · ${a.email}` : ''}\n${Object.entries(a.answers).map(([k, v]) => `${k}: ${v}`).join('\n')}` }));
    return feed(`${this.settings.company} interviews`, list, this.now());
  }
  publicJob(slug) {
    const j = this.data.jobs.find((x) => x.slug === slug && x.on);
    if (!j) throw new InputError('This job isn\'t open.', 404);
    const l = this.store.location(j.location);
    return { job: j, location: l, company: this.settings.company };
  }
  state() {
    const s = this.settings;
    return {
      demo: this.demo,
      settings: { company: s.company, quiet: s.quiet, reminders: s.reminders, twilio: { sid: s.twilio.sid, from: s.twilio.from, tokenSet: Boolean(s.twilio.token) } },
      textReady: this.textReady(), publicUrl: this.publicUrl, stages: STAGES,
      hookUrl: `${this.publicUrl}/hooks/applicant/${this.data.hookKey}`, smsUrl: `${this.publicUrl}/twilio/sms`, feedUrl: `${this.publicUrl}/calendar/${this.data.feedKey}.ics`,
      locations: this.data.locations, jobs: this.data.jobs.map((j) => ({ ...j, url: `${this.publicUrl}/apply/${j.slug}` })),
      applicants: this.data.applicants.map((a) => ({ ...a, interviewLabel: a.interview ? this.longLabel(a, a.interview.start) : null })),
      report: this.report(), logs: this.data.logs.slice(0, 200),
    };
  }
}

/** The dashboard's routes. */
async function dashboard(n, method, path, body = {}) {
  let m;
  const ok = (data, status = 200) => ({ status, data });
  const st = (extra = {}) => ok({ ...n.state(), ...extra });
  try {
    if (path === '/api/state' && method === 'GET') return st();
    if (path === '/api/settings' && method === 'POST') { await n.saveSettings(body); return st({ message: 'Saved.' }); }
    if (path === '/api/locations' && method === 'POST') { n.saveLocation(null, body); return st({ message: 'Location added.' }); }
    if ((m = path.match(/^\/api\/locations\/(lc_[a-z0-9]+)$/)) && method === 'POST') { n.saveLocation(m[1], body); return st({ message: 'Saved.' }); }
    if (path === '/api/jobs' && method === 'POST') { const j = n.saveJob(null, body); return st({ job: j.id, message: `Added ${j.title}. Its apply page is ready.` }); }
    if ((m = path.match(/^\/api\/jobs\/(jb_[a-z0-9]+)$/)) && method === 'POST') { n.saveJob(m[1], body); return st({ message: 'Saved.' }); }
    if (path === '/api/applicants' && method === 'POST') { const r = await n.apply(body, { source: 'added by hand' }); return st({ applicant: r.applicant.id, message: r.duplicate ? 'They\'ve already applied for this job.' : r.applicant.stage === 'queued' ? 'Added. The first text goes when quiet hours end.' : r.applicant.stage === 'invited' ? 'Added and texted.' : 'Added.' }); }
    if ((m = path.match(/^\/api\/applicants\/(ap_[a-z0-9]+)$/)) && method === 'DELETE') { n.remove(m[1]); return st({ message: 'Deleted, with their texts.' }); }
    if ((m = path.match(/^\/api\/applicants\/(ap_[a-z0-9]+)\/(takeover|resume|text|book|cancel|outcome)$/)) && method === 'POST') {
      if (m[2] === 'takeover' || m[2] === 'resume') { n.takeOver(m[1], m[2] === 'takeover'); return st({ message: m[2] === 'takeover' ? 'Nightshift won\'t text them until you hand back.' : 'Nightshift is back on.' }); }
      if (m[2] === 'text') { await n.sendByHand(m[1], body.text); return st({ message: n.demo ? 'In the demo nothing is sent.' : 'Sent.' }); }
      if (m[2] === 'book') { await n.bookByHand(m[1], Number(body.start)); return st({ message: 'Booked, and they were texted the time.' }); }
      if (m[2] === 'cancel') { n.cancelInterview(m[1]); return st({ message: 'Interview cancelled. Nightshift didn\'t text them, so let them know.' }); }
      n.setOutcome(m[1], body); return st({ message: 'Saved.' });
    }
    if ((m = path.match(/^\/api\/locations\/(lc_[a-z0-9]+)\/slots$/)) && method === 'GET') { const l = n.store.location(m[1]); return ok({ slots: n.free(m[1]).slice(0, 30).map((ms) => ({ start: ms, label: label(ms, l.hours.tz, { long: true }) })) }); }
    if (path === '/api/demo/reply' && method === 'POST' && n.demo) { const a = n.store.applicant(body.applicant); await n.receive(a.phone, body.text); return st(); }
    if (path === '/api/demo/apply' && method === 'POST' && n.demo) { const r = await n.apply({ ...body, texts: 'yes' }, { source: 'Indeed' }); return st({ applicant: r.applicant.id, message: 'A new applicant, texted in a minute. Answer as them on the right.' }); }
    if (path === '/api/tick' && method === 'POST') { const r = await n.tick(); return st({ message: `${r.invited} first texts, ${r.nudged} nudges, ${r.reminded} reminders.` }); }
    return null;
  } catch (e) {
    if (e instanceof InputError) return { status: e.status ?? 400, data: { error: e.message } };
    throw e;
  }
}

return { STAGES, cleanPhone, Nightshift, dashboard };
})();
mods["sim"] = (function () {
// The demo: a restaurant group hiring cooks and dishwashers, with a weekend of applicants
// texted back at night. Used by the in-browser demo on GitHub Pages, the tests and the
// screenshots. All made up, and nothing is sent.

const DEMO_NOW = Date.parse('2026-12-16T15:05:00Z'); // a Wednesday, 10:05 in Toronto
const T = (iso) => Date.parse(iso);

/** clock is { t }, the same clock the Nightshift instance reads. */
async function demoSetup(n, clock) {
  const start = clock.t;
  clock.t = T('2026-12-09T15:00:00Z');
  await n.saveSettings({ company: 'Harbor Kitchen' });
  const hf = n.saveLocation(null, { name: 'Harbor Kitchen Harbourfront', address: '207 Queens Quay W, Toronto', interviewer: 'Dana (kitchen manager)', hours: { tz: 'America/Toronto', days: [2, 3, 4], from: '10:00', to: '15:00', length: 20, buffer: 10, noticeHours: 12, horizonDays: 7 } });
  const yv = n.saveLocation(null, { name: 'Harbor Kitchen Yorkville', address: '88 Yorkville Ave, Toronto', interviewer: 'Luis (general manager)', hours: { tz: 'America/Toronto', days: [1, 2, 4], from: '14:00', to: '17:00', length: 20, buffer: 10, noticeHours: 12, horizonDays: 7 } });
  const cook = n.saveJob(null, { title: 'Line Cook', location: hf.id, slug: 'line-cook-harbourfront' });
  const dish = n.saveJob(null, { title: 'Dishwasher', location: yv.id, slug: 'dishwasher-yorkville', script: { questions: [
    { id: 'hours', text: 'Can you work evenings until close (around midnight)?', kind: 'yesno', fit: 'yes' },
    { id: 'travel', text: 'How will you get to Yorkville?', kind: 'choice', options: ['TTC', 'Drive', 'Bike or walk'] },
  ] } });
  const story = async (when, who, replies) => {
    clock.t = T(when);
    const { applicant: a } = await n.apply({ job: who.job, name: who.name, phone: who.phone, email: who.email, texts: 'yes', source: who.source });
    if (a.stage === 'queued') { clock.t = a.sendAt; await n.tick(); }
    for (const [mins, text] of replies) { clock.t += mins * 60e3; await n.receive(a.phone, text); }
    return a;
  };
  await story('2026-12-12T04:42:00Z', { job: cook.id, name: 'Maya Rodriguez', phone: '+14165550131', source: 'Indeed' }, [[1, 'yes!'], [1, 'yes'], [1, 'Yes I have it'], [1, '1'], [2, '1']]);
  await story('2026-12-12T23:10:00Z', { job: cook.id, name: 'Jordan Lee', phone: '+16475550118', source: 'Indeed' }, [[3, 'Yes'], [1, 'no, weekdays only'], [1, 'no'], [2, 'In 2 weeks']]);
  await story('2026-12-16T01:25:00Z', { job: dish.id, name: 'Sam Okafor', phone: '+14375550164', source: 'Your site' }, [[2, 'sure'], [1, 'yes'], [1, 'TTC'], [1, '1']]);
  await story('2026-12-14T02:50:00Z', { job: dish.id, name: 'Priya Natarajan', phone: '+16475550147', source: 'Indeed' }, [[5, 'ok'], [1, 'Yes'], [2, 'What does it pay?']]);
  await story('2026-12-15T22:05:00Z', { job: cook.id, name: 'Chris Martin', phone: '+14165550190', source: 'Indeed' }, []);
  await story('2026-12-16T13:40:00Z', { job: cook.id, name: 'Aisha Rahman', phone: '+14165550177', source: 'Your site' }, [[1, 'Yes'], [1, 'yes']]);
  const maya = n.data.applicants.find((a) => a.name === 'Maya Rodriguez');
  maya.notes = 'Two years on the line at a brunch place.';
  clock.t = T('2026-12-15T15:40:00Z');
  n.setOutcome(maya.id, { outcome: 'hired', note: 'Great interview. Starts Saturday.' });
  clock.t = start;
  await n.tick();
  n.log('ok', 'Demo set up: Harbor Kitchen, with 2 locations and 6 applicants.');
}

return { DEMO_NOW, demoSetup };
})();
window.NightshiftEngine = mods;
})();
