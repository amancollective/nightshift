// The demo: a restaurant group hiring cooks and dishwashers, with a weekend of applicants
// texted back at night. Used by the in-browser demo on GitHub Pages, the tests and the
// screenshots. All made up, and nothing is sent.

export const DEMO_NOW = Date.parse('2026-12-16T15:05:00Z'); // a Wednesday, 10:05 in Toronto
const T = (iso) => Date.parse(iso);

/** clock is { t }, the same clock the Nightshift instance reads. */
export async function demoSetup(n, clock) {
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
