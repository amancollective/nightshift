// A job's screening script, and how Nightshift follows it by text.
// Nightshift doesn't write its own messages: every text it sends comes from the job's
// script. It works out what an applicant meant with plain rules (a number, yes or no, a
// word from an answer, a time), and passes anything it doesn't understand to a person.
// An answer that doesn't fit never rejects anyone by itself: it puts them in front of a
// person, unless you choose to send a polite "not this time".

export const DEFAULT_SCRIPT = {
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

export function checkScript(input = {}) {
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

export const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m));
const norm = (s) => String(s ?? '').toLowerCase().replace(/[’']/g, "'").replace(/[^\p{L}\p{N}:' ]+/gu, ' ').replace(/\s+/g, ' ').trim();
const YES = /^(y|ya|yes|yeah|yep|yup|sure|ok|okay|sounds good|please|definitely|absolutely|of course|i can|i do|i have|go ahead|ready)\b/;
const NO = /^(n|no|nope|nah|not really|i can't|i cant|i don't|i dont|i do not|i cannot)\b/;
export const STOP = /^(stop|stopall|unsubscribe|cancel|end|quit)$/;
const BOT = /\b(are you|is this|am i talking to) (a |an )?(bot|robot|ai|automated|real person|human|person|computer)\b|\b(bot|ai)\?/;
const THANKS = /^(thanks|thank you|thx|ty|great|perfect|awesome|cool|ok|okay|see you|👍|🙏)\b/;
const ORD = { first: 1, '1st': 1, one: 1, second: 2, '2nd': 2, two: 2, third: 3, '3rd': 3, three: 3, fourth: 4, '4th': 4, four: 4 };
const OTHER = /\b(none|neither|other|another|different|later|next week|doesn't work|doesnt work|can't make|cant make|busy)\b/;

export function yesNo(text) { const t = norm(text); return NO.test(t) ? 'no' : YES.test(t) ? 'yes' : null; }

/** Which option a reply means, by number, ordinal or the option's words. Returns an index or -1. */
export function matchOption(text, labels) {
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
export function matchTime(text, times, labelOf) {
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
export function opening(script, vars) { return fill(script.intro, { ...vars, count: script.questions.length }); }

/**
 * One step of a conversation: what Nightshift texts back to the applicant's message.
 * conv: { stage, q, answers, offered, rounds, retries }
 * ctx: { vars, offerTimes(after) => [ms], label(ms), longLabel(ms) }
 * Returns { replies: [text], patch, book?, needsYou?, event? }.
 */
export function step(script, conv, text, ctx) {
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
