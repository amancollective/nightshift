// Nightshift: locations and their interview hours, jobs and their screening scripts,
// applicants and their texts, interviews and reminders, and the dashboard's routes (shared
// by the server and the in-browser demo).
import { newId, newSecret, sealer } from './crypto.js';
import { InputError } from './store.js';
import { checkHours, freeSlots, pickOffer, label, local, at, feed } from './slots.js';
import { checkScript, step, opening, fill, STOP } from './screen.js';

const clean = (s, max = 120) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanBlock = (s, max = 2000) => String(s ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
const slugOf = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const NUDGE_HOURS = 24, GIVE_UP_HOURS = 72;
export const STAGES = { queued: 'Waiting to text', invited: 'Texted', q: 'Answering', pick: 'Picking a time', booked: 'Interview booked', review: 'Needs a look', handoff: 'Needs you', declined: 'Told not this time', no_reply: 'No reply', stopped: 'Replied STOP', paused: 'You took over', no_text: 'Call them' };

/** Phone numbers as +15551234567. A number without a country code gets +1. */
export function cleanPhone(s) {
  const raw = String(s ?? '').trim();
  if (!raw) return '';
  const d = raw.replace(/[^\d]/g, '');
  if (raw.startsWith('+')) return d.length >= 8 && d.length <= 15 ? `+${d}` : null;
  if (d.length === 10) return `+1${d}`;
  if (d.length === 11 && d.startsWith('1')) return `+${d}`;
  return null;
}
const first = (name) => String(name ?? '').trim().split(/\s+/)[0] || 'there';

export class Nightshift {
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
export async function dashboard(n, method, path, body = {}) {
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
