import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demo, who, NOW } from './helpers.js';
import { checkScript, matchOption, yesNo } from '../src/screen.js';
import { dashboard, cleanPhone } from '../src/core.js';

test('a late-night applicant is texted at once, screened and booked', async () => {
  const { n, clock, outbox } = await demo();
  clock.t = Date.parse('2026-12-19T04:30:00Z'); // Friday 11:30 PM in Toronto
  const job = n.data.jobs[0];
  const { applicant: a } = await n.apply({ job: job.slug, name: 'Nina Cole', phone: '(416) 555-0199', texts: 'yes' }, { source: 'Indeed' });
  assert.equal(a.phone, '+14165550199');
  assert.equal(a.stage, 'invited');
  assert.match(outbox.at(-1).body, /^Hi Nina, thanks for applying to Harbor Kitchen for Line Cook/);
  assert.equal(outbox.at(-1).cfg.token, 'tok', 'the sealed token is opened to send');
  for (const t of ['Yes', 'yeah', 'yes', '1']) { clock.t += 60e3; await n.receive('+14165550199', t); }
  assert.equal(a.stage, 'pick');
  assert.match(outbox.at(-1).body, /Pick an interview time:\n1\) Tue 10 AM\n2\) Tue 1 PM\n3\) Another time/);
  await n.receive('+14165550199', 'tuesday 1pm');
  assert.equal(a.stage, 'booked');
  assert.match(outbox.at(-1).body, /Booked\. See you Tuesday December 22 at 1 PM at Harbor Kitchen Harbourfront/);
  assert.deepEqual(a.answers, { hours: 'Yes', card: 'Yes', start: 'Right away' });
  assert.equal(n.free(job.location).includes(a.interview.start), false, 'the time is taken');
  const sent = outbox.length;
  clock.t = Date.parse('2026-12-21T23:05:00Z'); // Monday 6:05 PM
  await n.tick();
  assert.match(outbox.at(-1).body, /^Reminder: your interview at Harbor Kitchen is Tuesday December 22 at 1 PM/);
  clock.t = Date.parse('2026-12-22T16:05:00Z'); // 11:05 AM, 2 hours before
  await n.tick(); await n.tick();
  assert.equal(outbox.length, sent + 2, 'two reminders, each once');
});

test('an answer that doesn\'t fit goes to a person; questions about pay go to a person', async () => {
  const { n } = await demo({ demo: true });
  assert.equal(who(n, 'Jordan Lee').stage, 'review');
  assert.deepEqual(who(n, 'Jordan Lee').misses, ['hours']);
  assert.match(who(n, 'Priya Natarajan').needsYou, /pay/);
  const j = n.data.jobs[0];
  n.saveJob(j.id, { script: { onFail: 'decline' } });
  const { applicant: a } = await n.apply({ job: j.id, name: 'Lou', phone: '4165550123', texts: 'yes' });
  for (const t of ['yes', 'no', 'no', '3']) await n.receive(a.phone, t);
  assert.equal(a.stage, 'declined');
  assert.match(a.messages.at(-1).text, /isn't the right fit just now/);
});

test('STOP ends texts; no consent means no texts; quiet hours hold nudges and old applicants', async () => {
  const { n, clock, outbox } = await demo();
  const aisha = who(n, 'Aisha Rahman');
  await n.receive(aisha.phone, 'STOP');
  assert.equal(aisha.stage, 'stopped');
  const before = outbox.length;
  await n.receive(aisha.phone, 'yes');
  assert.equal(outbox.length, before, 'nothing after STOP');
  await assert.rejects(() => n.sendByHand(aisha.id, 'Hi'), /replied STOP/);
  const { applicant: b } = await n.apply({ job: n.data.jobs[0].id, name: 'No Texts', phone: '4165550124' });
  assert.equal(b.stage, 'no_text');
  assert.equal(outbox.length, before);
  clock.t = Date.parse('2026-12-17T03:00:00Z'); // 10 PM in Toronto: Chris's nudge waits
  await n.tick();
  assert.equal(who(n, 'Chris Martin').nudgedAt, undefined);
  clock.t = Date.parse('2026-12-17T13:30:00Z'); // 8:30 AM
  await n.tick();
  assert.match(outbox.at(-1).body, /just checking you saw this/);
  clock.t = Date.parse('2026-12-19T13:30:00Z');
  await n.tick();
  assert.equal(who(n, 'Chris Martin').stage, 'no_reply');
  n.settings.quiet.answerNew = false;
  clock.t = Date.parse('2026-12-19T04:30:00Z');
  const { applicant: c } = await n.apply({ job: n.data.jobs[0].id, name: 'Night Owl', phone: '4165550125', texts: 'yes' });
  assert.equal(c.stage, 'queued');
  assert.equal(new Date(c.sendAt).toISOString(), '2026-12-19T13:00:00.000Z', '8 AM in Toronto');
});

test('taking over, texting by hand, booking by hand, outcomes and the report', async () => {
  const { n, outbox } = await demo();
  const p = who(n, 'Priya Natarajan');
  await n.sendByHand(p.id, 'It starts at $18 an hour. Shall I book you in?');
  assert.equal(p.stage, 'paused');
  await n.receive(p.phone, 'yes please');
  assert.equal(p.needsYou, 'They texted. Read it and reply.');
  const loc = n.data.jobs.find((j) => j.id === p.job).location;
  await n.bookByHand(p.id, n.free(loc)[0]);
  assert.equal(p.stage, 'booked');
  assert.match(outbox.at(-1).body, /^Booked\./);
  n.setOutcome(p.id, { outcome: 'hired' });
  const rep = n.report();
  assert.equal(rep.find((r) => r.title === 'Dishwasher').hired, 1);
  assert.equal(rep.find((r) => r.title === 'Line Cook').afterHours, 100);
  assert.match(n.calendar(n.data.feedKey), /SUMMARY:Interview: Sam Okafor \(Dishwasher\)/);
  const r = await dashboard(n, 'POST', '/api/jobs', { title: '', location: loc });
  assert.equal(r.status, 400);
  assert.equal(JSON.stringify(n.state()).includes('"tok"'), false);
});

test('reading replies', () => {
  assert.equal(matchOption('2', ['a', 'b']), 1);
  assert.equal(matchOption('the second one', ['a', 'b']), 1);
  assert.equal(matchOption('TTC', ['TTC', 'Drive']), 0);
  assert.equal(yesNo('Yep, I can'), 'yes');
  assert.equal(yesNo("I can't"), 'no');
  assert.equal(cleanPhone('416 555 0100'), '+14165550100');
  assert.equal(cleanPhone('555'), null);
  assert.throws(() => checkScript({ booked: 'Booked' }), /\{when\}/);
  void NOW;
});
