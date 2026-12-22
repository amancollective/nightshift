/* Nightshift's dashboard: applicants and their texts, jobs and their questions, locations
   and interview hours, reports and settings. On GitHub Pages (or with #demo) it runs a demo:
   the same code, with a made-up restaurant group. You can apply and answer as an applicant,
   and nothing is sent. */
(function () {
  'use strict';
  var E = window.NightshiftEngine;
  if (location.hash.indexOf('#demo') === 0) { try { sessionStorage.setItem('nightshift-demo', '1'); } catch (e) { /* private mode */ } history.replaceState(null, '', location.pathname + '#/'); }
  var DEMO = location.hostname.endsWith('github.io') || location.protocol === 'file:' || (function () { try { return sessionStorage.getItem('nightshift-demo') === '1'; } catch (e) { return false; } })();
  var S = null, D = null, clock = null;
  var ui = { busy: false, job: '', slots: null };
  var OUT = { hired: 'Hired', not_hired: 'Not hired', withdrew: 'Withdrew', no_show: 'Didn\'t show' };
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'text') n.textContent = v; else if (k === 'class') n.className = v; else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v; else if (k === 'checked' || k === 'disabled' || k === 'selected') n[k] = Boolean(v); else n.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined && c !== false) n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c); });
    return n;
  }
  function toast(t) { var x = $('toast'); x.textContent = t; x.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { x.hidden = true; }, 6500); }
  function head(title, acts) { return el('div', { class: 'head' }, [el('h1', { text: title }), el('div', { class: 'acts' }, acts || [])]); }
  function field(label, input, hint) { return el('label', {}, [label, hint ? el('span', { class: 'hint', text: hint }) : null, input]); }
  function sel(options, value) { return el('select', {}, options.map(function (o) { return el('option', { value: o[0], selected: o[0] === value, text: o[1] }); })); }
  function jobOf(id) { return S.jobs.filter(function (j) { return j.id === id; })[0] || null; }
  function locOf(id) { return S.locations.filter(function (l) { return l.id === id; })[0] || null; }
  function nowMs() { return DEMO ? clock.t : Date.now(); }
  function when(iso) {
    var d = new Date(iso), s = Math.round((nowMs() - d.getTime()) / 1000);
    var t = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Toronto' });
    if (s < 60) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    return d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'America/Toronto' }) + ' ' + t;
  }
  function stageBadge(a) { return el('span', { class: 'stage ' + a.stage, text: a.outcome ? OUT[a.outcome] : S.stages[a.stage] || a.stage }); }

  async function call(method, path, body) {
    var r;
    if (DEMO) {
      r = await E.core.dashboard(D, method, path, body || {});
      if (!r) r = { status: 404, data: { error: 'Not found.' } };
      r = JSON.parse(JSON.stringify(r));
    } else {
      var res = await fetch(path, { method: method, credentials: 'same-origin', headers: Object.assign({ 'X-Nightshift': '1' }, body !== undefined ? { 'Content-Type': 'application/json' } : {}), body: body === undefined ? undefined : JSON.stringify(body) });
      var data = {};
      try { data = await res.json(); } catch (e) { /* not JSON */ }
      if (res.status === 401) { showLogin(); throw new Error(data.error || 'Please sign in.'); }
      r = { status: res.status, data: data };
    }
    if (r.data.applicants) S = r.data;
    if (r.status >= 400) throw new Error(r.data.error || 'Something went wrong. Try again.');
    return r.data;
  }
  async function act(method, path, body, done) {
    if (ui.busy) return null;
    ui.busy = true;
    try { var r = await call(method, path, body); var msg = typeof done === 'function' ? done(r) : done || r.message; if (msg) toast(msg); return r; } catch (e) { toast(e.message); return null; } finally { ui.busy = false; render(); }
  }
  async function demoSetup() {
    clock = { t: E.sim.DEMO_NOW };
    var store = new E.store.Store({ now: function () { return clock.t; } });
    D = await E.core.Nightshift.create({ store: store, now: function () { return clock.t; }, secret: 'demo-secret', publicUrl: '', demo: true });
    await E.sim.demoSetup(D, clock);
    S = D.state();
    setInterval(function () { clock.t += 1000; }, 1000);
  }

  function render() {
    if (!S) return;
    $('shell').hidden = false;
    $('demo-bar').hidden = !DEMO;
    var v = (location.hash.replace(/^#\/?/, '').split('?')[0] || 'applicants').split('/');
    document.querySelectorAll('[data-nav]').forEach(function (a) { a.classList.toggle('on', a.getAttribute('data-nav') === v[0]); });
    var main = $('main');
    var keep = document.activeElement && main.contains(document.activeElement) ? document.activeElement.id : null;
    main.textContent = '';
    main.appendChild(v[0] === 'applicants' && v[1] ? applicantPage(v[1]) : v[0] === 'jobs' ? (v[1] ? jobPage(v[1]) : jobsPage()) : v[0] === 'locations' ? locationsPage() : v[0] === 'reports' ? reportsPage() : v[0] === 'settings' ? settingsPage() : v[0] === 'logs' ? logsPage() : applicantsPage());
    if (keep && $(keep)) $(keep).focus();
  }

  function row(a) {
    var j = jobOf(a.job), last = a.messages[a.messages.length - 1];
    return el('a', { class: 'app-row' + (a.needsYou && !a.outcome ? ' needs' : ''), href: '#/applicants/' + a.id }, [
      el('div', { class: 'who' }, [el('b', { text: a.name }), el('span', { class: 'meta', text: (j ? j.title : '') + ' · ' + a.source + ' · applied ' + when(a.createdAt) })]),
      el('div', { class: 'last meta', text: a.needsYou && !a.outcome ? a.needsYou : a.interviewLabel && a.stage === 'booked' ? 'Interview ' + a.interviewLabel : last ? (last.dir === 'in' ? '“' + last.text + '”' : 'Sent: ' + last.text.split('\n')[0]) : '' }),
      stageBadge(a),
    ]);
  }
  function applicantsPage() {
    var list = S.applicants.filter(function (a) { return !ui.job || a.job === ui.job; });
    var needs = list.filter(function (a) { return a.needsYou && !a.outcome; });
    var booked = list.filter(function (a) { return a.stage === 'booked' && a.interview && a.interview.start > nowMs() && !a.outcome; });
    var rest = list.filter(function (a) { return needs.indexOf(a) < 0 && booked.indexOf(a) < 0; });
    var filter = sel([['', 'All jobs']].concat(S.jobs.map(function (j) { return [j.id, j.title]; })), ui.job);
    filter.addEventListener('change', function () { ui.job = filter.value; render(); });
    var section = function (title, items, empty) { return el('div', { class: 'card list' }, [el('h2', { text: title + ' (' + items.length + ')' })].concat(items.length ? items.map(row) : [el('p', { class: 'meta', text: empty })])); };
    return el('div', {}, [
      head('Applicants', [filter]),
      !S.textReady ? el('div', { class: 'card warn' }, ['Texts can\'t go out yet. ', el('a', { href: '#/settings', text: 'Connect Twilio' }), ' first.']) : null,
      DEMO ? tryCard() : null,
      section('Needs you', needs, 'Nothing needs you. Nightshift is handling the rest.'),
      section('Interviews coming up', booked, 'None booked yet.'),
      section('Everyone else', rest, 'No one yet.'),
      !DEMO && S.jobs.length ? addCard() : null,
    ]);
  }
  function addCard() {
    var name = el('input', { placeholder: 'Name' }), phone = el('input', { placeholder: 'Mobile number' }), email = el('input', { type: 'email', placeholder: 'Email (optional)' }), job = sel(S.jobs.map(function (j) { return [j.id, j.title + ', ' + (locOf(j.location) || {}).name]; })), ok = el('input', { type: 'checkbox' });
    return el('form', { class: 'card stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/applicants', { job: job.value, name: name.value, phone: phone.value, email: email.value, texts: ok.checked }); } }, [
      el('h2', { text: 'Add an applicant yourself' }), el('div', { class: 'inline' }, [name, phone, email, job]),
      el('label', { class: 'check' }, [ok, 'They agreed to be texted about this job']),
      el('div', {}, [el('button', { class: 'btn', type: 'submit', text: 'Add' })]),
    ]);
  }
  function tryCard() {
    var name = el('input', { placeholder: 'Your name', value: 'Riley Demo' }), job = sel(S.jobs.map(function (j) { return [j.id, j.title + ', ' + (locOf(j.location) || {}).name]; }));
    return el('form', { class: 'card try', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/demo/apply', { job: job.value, name: name.value, phone: '+1416555' + String(1000 + Math.floor(Math.random() * 8999)) }).then(function (r) { if (r) location.hash = '#/applicants/' + r.applicant; }); } }, [
      el('h2', { text: 'Try it as an applicant' }), el('p', { class: 'meta', text: 'Apply, then answer the texts yourself on the next screen. Nothing is sent anywhere.' }),
      el('div', { class: 'inline' }, [name, job, el('button', { class: 'btn primary', type: 'submit', text: 'Apply' })]),
    ]);
  }

  function applicantPage(id) {
    var a = S.applicants.filter(function (x) { return x.id === id; })[0];
    if (!a) return el('div', {}, [head('Applicant'), el('div', { class: 'card', text: 'This applicant isn\'t here any more.' })]);
    var j = jobOf(a.job), l = j && locOf(j.location);
    var box = el('textarea', { id: 'reply', rows: 2, placeholder: 'Text ' + a.name.split(' ')[0] + ' yourself' });
    var as = el('input', { id: 'as-them', placeholder: 'Type their reply, such as yes or 1' });
    var slot = el('select', {}, (ui.slots || []).map(function (s) { return el('option', { value: String(s.start), text: s.label }); }));
    var qs = j ? j.script.questions : [];
    var chat = el('div', { class: 'chat' }, a.messages.map(function (m) { return el('div', { class: 'bubble ' + m.dir + (m.status === 'failed' ? ' failed' : '') }, [el('span', { class: 'by', text: (m.dir === 'in' ? a.name.split(' ')[0] : m.by) + ' · ' + when(m.at) + (m.status === 'failed' ? ' · not sent: ' + m.error : '') }), m.text]); }));
    setTimeout(function () { chat.scrollTop = chat.scrollHeight; }, 0);
    return el('div', {}, [
      head(a.name, [el('a', { class: 'btn', href: '#/applicants', text: 'All applicants' })]),
      a.needsYou && !a.outcome ? el('div', { class: 'card needs-box' }, [el('b', { text: 'Needs you: ' }), a.needsYou]) : null,
      el('div', { class: 'two-col top' }, [
        el('div', { class: 'stack' }, [
          el('div', { class: 'card' }, [
            el('div', { class: 'row' }, [el('div', {}, [el('b', { class: 'big', text: j ? j.title : '' }), el('div', { class: 'meta', text: (l ? l.name : '') + ' · ' + a.source })]), stageBadge(a)]),
            el('p', { class: 'meta', text: a.phone + (a.email ? ' · ' + a.email : '') + ' · ' + (a.smsOk ? 'agreed to texts ' + when(a.consentAt) : 'didn\'t agree to texts') }),
            a.interview ? el('p', {}, [el('b', { text: (a.interview.status === 'booked' ? 'Interview: ' : 'Cancelled: ') + a.interviewLabel }), l && l.interviewer ? ' with ' + l.interviewer : '']) : null,
            el('h3', { text: 'Answers' }),
            el('dl', { class: 'answers' }, qs.map(function (q) { var v = a.answers[q.id]; return el('div', { class: a.misses.indexOf(q.id) >= 0 ? 'miss' : '' }, [el('dt', { text: q.text }), el('dd', { text: v === undefined ? 'Not answered yet' : v + (a.misses.indexOf(q.id) >= 0 ? ' (doesn\'t match what the job needs)' : '') })]); })),
            a.notes ? el('p', { class: 'pre', text: a.notes }) : null,
          ]),
          el('div', { class: 'card stack' }, [
            el('h3', { text: 'Outcome' }),
            el('div', { class: 'acts' }, Object.keys(OUT).map(function (k) { return el('button', { class: 'btn small' + (a.outcome === k ? ' primary' : ''), type: 'button', text: OUT[k], onclick: function () { act('POST', '/api/applicants/' + a.id + '/outcome', { outcome: a.outcome === k ? null : k }); } }); })),
            el('div', { class: 'acts' }, [
              a.stage === 'paused' ? el('button', { class: 'btn', type: 'button', text: 'Hand back to Nightshift', onclick: function () { act('POST', '/api/applicants/' + a.id + '/resume', {}); } }) : ['stopped', 'no_text'].indexOf(a.stage) < 0 ? el('button', { class: 'btn', type: 'button', text: 'Take over', onclick: function () { act('POST', '/api/applicants/' + a.id + '/takeover', {}); } }) : null,
              el('button', { class: 'btn danger', type: 'button', text: 'Delete', onclick: function () { if (window.confirm('Delete ' + a.name + ' and their texts? This can\'t be undone.')) act('DELETE', '/api/applicants/' + a.id).then(function (r) { if (r) location.hash = '#/applicants'; }); } }),
              a.interview && a.interview.status === 'booked' ? el('button', { class: 'btn danger', type: 'button', text: 'Cancel the interview', onclick: function () { if (window.confirm('Cancel this interview? Nightshift won\'t text them, so let them know.')) act('POST', '/api/applicants/' + a.id + '/cancel', {}); } }) : null,
            ]),
            a.smsOk && a.stage !== 'stopped' ? (ui.slots ? el('div', { class: 'inline' }, [slot, el('button', { class: 'btn primary', type: 'button', text: 'Book and text them', onclick: function () { act('POST', '/api/applicants/' + a.id + '/book', { start: Number(slot.value) }, function (r) { ui.slots = null; return r.message; }); } })]) : el('div', {}, [el('button', { class: 'btn', type: 'button', text: 'Book an interview yourself', onclick: async function () { try { ui.slots = (await call('GET', '/api/locations/' + j.location + '/slots')).slots; render(); } catch (e) { toast(e.message); } } })])) : null,
          ]),
        ]),
        el('div', { class: 'card phone' }, [
          el('h3', { text: 'Texts' }), chat,
          a.smsOk && a.stage !== 'stopped' ? el('form', { class: 'stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/applicants/' + a.id + '/text', { text: box.value }); } }, [box, el('p', { class: 'meta', text: 'Sending a text yourself takes over: Nightshift stops texting them until you hand back.' }), el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: DEMO ? 'Send (demo, nothing goes)' : 'Send' })])]) : el('p', { class: 'meta', text: a.stage === 'stopped' ? 'They replied STOP, so no more texts go to them.' : 'They didn\'t agree to texts. Call or email them.' }),
          DEMO && a.smsOk && a.stage !== 'stopped' ? el('form', { class: 'as', onsubmit: function (e) { e.preventDefault(); if (!as.value.trim()) return; clock.t += 60e3; act('POST', '/api/demo/reply', { applicant: a.id, text: as.value }, ''); } }, [el('span', { class: 'meta', text: 'Demo: reply as ' + a.name.split(' ')[0] }), el('div', { class: 'inline' }, [as, el('button', { class: 'btn', type: 'submit', text: 'Reply' })])]) : null,
        ]),
      ]),
    ]);
  }

  function jobsPage() {
    var t = el('input', { placeholder: 'Job title, such as Line Cook' }), loc = sel(S.locations.map(function (l) { return [l.id, l.name]; }));
    return el('div', {}, [head('Jobs'),
      el('div', { class: 'card list' }, S.jobs.map(function (j) { var n = S.applicants.filter(function (a) { return a.job === j.id; }).length; return el('a', { class: 'app-row', href: '#/jobs/' + j.id }, [el('div', { class: 'who' }, [el('b', { text: j.title }), el('span', { class: 'meta', text: (locOf(j.location) || {}).name + ' · ' + j.script.questions.length + ' questions' })]), el('div', { class: 'meta', text: n + ' applicants' }), el('span', { class: 'stage ' + (j.on ? 'booked' : 'stopped'), text: j.on ? 'Open' : 'Closed' })]); })),
      S.locations.length ? el('form', { class: 'card stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/jobs', { title: t.value, location: loc.value }).then(function (r) { if (r) location.hash = '#/jobs/' + r.job; }); } }, [el('h2', { text: 'Add a job' }), el('div', { class: 'inline' }, [t, loc, el('button', { class: 'btn primary', type: 'submit', text: 'Add' })]), el('p', { class: 'meta', text: 'It starts with three example questions. Change them to fit the job.' })]) : el('div', { class: 'card' }, ['Add a ', el('a', { href: '#/locations', text: 'location' }), ' first.']),
    ]);
  }
  function jobPage(id) {
    var j = jobOf(id);
    if (!j) return el('div', {}, [head('Job'), el('div', { class: 'card', text: 'This job isn\'t here any more.' })]);
    var sc = j.script;
    var f = { title: el('input', { value: j.title }), slug: el('input', { value: j.slug }), on: el('input', { type: 'checkbox', checked: j.on }) };
    var qrows = sc.questions.map(function (q) { return qRow(q); });
    var add = el('button', { class: 'btn small', type: 'button', text: 'Add a question', onclick: function () { var r = qRow({ text: '', kind: 'yesno', fit: 'any' }); qrows.push(r); qbox.appendChild(r.node); } });
    var qbox = el('div', { class: 'stack' }, qrows.map(function (r) { return r.node; }));
    var texts = {};
    [['intro', 'First text', 'Use {first_name}, {company}, {job} and {count}.'], ['offer', 'Before the interview times'], ['booked', 'Booked', 'Needs {when}. {place} is the location.'], ['review', 'When an answer doesn\'t fit (they wait for a person)'], ['decline', '"Not this time" (only if you choose it below)'], ['nudge', 'Nudge, 24 hours after the first text if there\'s no reply'], ['remind', 'Interview reminder'], ['handoff', 'When a person needs to answer'], ['bot', 'If they ask if it\'s a bot']].forEach(function (x) { texts[x[0]] = { label: x[1], hint: x[2], input: el('textarea', { rows: 2, value: sc[x[0]] }) }; });
    var onFail = sel([['review', 'Send them to a person to decide'], ['decline', 'Send the "not this time" text']], sc.onFail);
    var words = el('input', { value: sc.handoffWords.join(', ') });
    return el('div', {}, [
      head(j.title, [el('a', { class: 'btn', href: '#/jobs', text: 'All jobs' })]),
      el('div', { class: 'card' }, [el('p', {}, ['Apply page: ', DEMO ? el('code', { text: '/apply/' + j.slug }) : el('a', { href: j.url, target: '_blank', rel: 'noopener', text: j.url })]), el('p', { class: 'meta', text: 'Link to it from your job posts. Add ?source=indeed (or any name) to see where applicants come from.' })]),
      el('form', { class: 'card stack', onsubmit: function (e) {
        e.preventDefault();
        var s = { questions: qrows.filter(function (r) { return r.alive(); }).map(function (r) { return r.value(); }), onFail: onFail.value, handoffWords: words.value };
        Object.keys(texts).forEach(function (k) { s[k] = texts[k].input.value; });
        act('POST', '/api/jobs/' + j.id, { title: f.title.value, slug: f.slug.value, on: f.on.checked, script: s });
      } }, [
        el('div', { class: 'two-col' }, [field('Title', f.title), field('Apply page address', f.slug, '/apply/ and this')]),
        el('label', { class: 'check' }, [f.on, 'Open: the apply page works and new applicants are texted']),
        el('h2', { text: 'Questions' }), el('p', { class: 'meta', text: 'Ask only what the job needs: availability, location, certificates. Don\'t ask about age, health, family, religion or anything else that hiring law protects.' }),
        qbox, el('div', {}, [add]),
        field('When an answer doesn\'t fit', onFail),
        field('Words that go straight to a person', words, 'Comma-separated, such as pay, wage, benefits'),
        el('h2', { text: 'Texts' }),
      ].concat(Object.keys(texts).map(function (k) { return field(texts[k].label, texts[k].input, texts[k].hint); })).concat([el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: 'Save' })])])),
    ]);
  }
  function qRow(q) {
    var text = el('input', { value: q.text, placeholder: 'Question' });
    var kind = sel([['yesno', 'Yes or no'], ['choice', 'Choose one'], ['text', 'Their own words']], q.kind);
    var fit = sel([['any', 'Any answer is fine'], ['yes', 'Must be yes'], ['no', 'Must be no']], q.fit || 'any');
    var opts = el('textarea', { rows: 3, value: (q.options || []).map(function (o) { return (o.fit ? '' : '! ') + o.label; }).join('\n'), placeholder: 'One answer a line. Start a line with ! if that answer doesn\'t fit.' });
    var dead = false;
    var node = el('div', { class: 'qrow' }, [el('div', { class: 'inline' }, [text, kind, fit, el('button', { class: 'btn small danger', type: 'button', text: 'Remove', onclick: function () { dead = true; node.remove(); } })]), opts]);
    var sync = function () { fit.hidden = kind.value !== 'yesno'; opts.hidden = kind.value !== 'choice'; };
    kind.addEventListener('change', sync); sync();
    return { node: node, alive: function () { return !dead; }, value: function () { return { id: q.id, text: text.value, kind: kind.value, fit: fit.value, options: opts.value.split('\n').map(function (l) { return l.trim(); }).filter(Boolean).map(function (l) { return { label: l.replace(/^!\s*/, ''), fit: l.charAt(0) !== '!' }; }) }; } };
  }

  function locationsPage() {
    var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    var form = function (l) {
      var h = l ? l.hours : { tz: 'America/Toronto', days: [2, 3, 4], from: '10:00', to: '15:00', length: 20, buffer: 10, noticeHours: 12, horizonDays: 7 };
      var f = { name: el('input', { value: l ? l.name : '', placeholder: 'Name, such as Harbourfront' }), address: el('input', { value: l ? l.address : '', placeholder: 'Address' }), who: el('input', { value: l ? l.interviewer : '', placeholder: 'Who interviews' }), tz: el('input', { value: h.tz }), from: el('input', { value: h.from, class: 'w90' }), to: el('input', { value: h.to, class: 'w90' }), length: el('input', { value: String(h.length), class: 'w90' }), buffer: el('input', { value: String(h.buffer), class: 'w90' }), notice: el('input', { value: String(h.noticeHours), class: 'w90' }), days: DAYS.map(function (d, i) { return el('input', { type: 'checkbox', checked: h.days.indexOf(i) >= 0 }); }) };
      return el('form', { class: 'card stack', onsubmit: function (e) { e.preventDefault(); var days = []; f.days.forEach(function (x, i) { if (x.checked) days.push(i); }); act('POST', l ? '/api/locations/' + l.id : '/api/locations', { name: f.name.value, address: f.address.value, interviewer: f.who.value, hours: { tz: f.tz.value, from: f.from.value, to: f.to.value, length: Number(f.length.value), buffer: Number(f.buffer.value), noticeHours: Number(f.notice.value), days: days } }); } }, [
        el('h2', { text: l ? l.name : 'Add a location' }),
        el('div', { class: 'inline' }, [f.name, f.address, f.who]),
        el('div', { class: 'inline days' }, DAYS.map(function (d, i) { return el('label', { class: 'check' }, [f.days[i], d]); })),
        el('div', { class: 'inline' }, [field('Interviews from', f.from), field('To', f.to), field('Minutes each', f.length), field('Gap', f.buffer), field('Notice, hours', f.notice), field('Time zone', f.tz)]),
        el('div', {}, [el('button', { class: 'btn ' + (l ? '' : 'primary'), type: 'submit', text: l ? 'Save' : 'Add' })]),
      ]);
    };
    return el('div', {}, [head('Locations and interview hours')].concat(S.locations.map(form)).concat([form(null)]));
  }

  function reportsPage() {
    return el('div', {}, [head('Reports'), el('div', { class: 'card table-wrap' }, [el('table', {}, [
      el('thead', {}, [el('tr', {}, ['Job', 'Applicants', 'Answered', 'Interviews', 'Hired', 'Applied after hours', 'First text, median'].map(function (h, i) { return el('th', { class: i ? 'num' : '', text: h }); }))]),
      el('tbody', {}, S.report.map(function (r) { return el('tr', {}, [el('td', { text: r.title }), el('td', { class: 'num', text: String(r.applicants) }), el('td', { class: 'num', text: String(r.answered) }), el('td', { class: 'num', text: String(r.booked) }), el('td', { class: 'num', text: String(r.hired) }), el('td', { class: 'num', text: r.afterHours + '%' }), el('td', { class: 'num', text: r.medianFirst === null ? '–' : r.medianFirst < 1 ? 'under a minute' : r.medianFirst + ' min' })]); })),
    ])]), el('p', { class: 'meta', text: 'After hours means before 9 AM, after 5 PM or at the weekend, at the job\'s location.' })]);
  }

  function settingsPage() {
    var s = S.settings;
    var company = el('input', { value: s.company });
    var q = { on: el('input', { type: 'checkbox', checked: s.quiet.on }), from: el('input', { value: s.quiet.from, class: 'w90' }), to: el('input', { value: s.quiet.to, class: 'w90' }), fresh: el('input', { type: 'checkbox', checked: s.quiet.answerNew !== false }) };
    var r = { day: el('input', { type: 'checkbox', checked: s.reminders.dayBefore }), hours: el('input', { value: String(s.reminders.hoursBefore), class: 'w90' }) };
    var t = { sid: el('input', { value: s.twilio.sid, placeholder: 'AC…' }), token: el('input', { type: 'password', autocomplete: 'off', placeholder: s.twilio.tokenSet ? 'Saved. Paste a new one to change it.' : 'Auth token' }), from: el('input', { value: s.twilio.from, placeholder: '+14165550100' }) };
    return el('div', {}, [head('Settings'),
      el('form', { class: 'card stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/settings', { company: company.value, quiet: { on: q.on.checked, from: q.from.value, to: q.to.value, answerNew: q.fresh.checked }, reminders: { dayBefore: r.day.checked, hoursBefore: Number(r.hours.value) } }); } }, [
        el('h2', { text: 'Your company and when texts go' }), field('Company name', company, 'Used in every text'),
        el('label', { class: 'check' }, [q.on, 'Quiet hours: no nudges, reminders or held texts between']), el('div', { class: 'inline' }, [q.from, 'and', q.to, el('span', { class: 'meta', text: 'at each job\'s location' })]),
        el('label', { class: 'check' }, [q.fresh, 'Still text someone who applied in the last 30 minutes, even in quiet hours, because they\'re waiting for it']),
        el('label', { class: 'check' }, [r.day, 'Remind them at 6 PM the day before the interview']), el('div', { class: 'inline' }, ['And', r.hours, 'hours before (0 for none)']),
        el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: 'Save' })]),
      ]),
      el('form', { class: 'card stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/settings', { twilio: { sid: t.sid.value, token: t.token.value || undefined, from: t.from.value } }); } }, [
        el('div', { class: 'row' }, [el('h2', { text: 'Twilio' }), el('span', { class: 'stage ' + (S.textReady ? 'booked' : 'stopped'), text: S.textReady ? 'Ready' : 'Not set up' })]),
        el('p', { class: 'meta', text: 'Texts go through your own Twilio number. In the US and Canada, register it for business texting (A2P 10DLC, or use a toll-free number and verify it) first, or carriers may block your texts.' }),
        el('div', { class: 'inline' }, [field('Account SID', t.sid), field('Auth token', t.token), field('From', t.from, 'A number, or a messaging service SID')]),
        el('p', { class: 'meta' }, ['In Twilio, set your number\'s "A message comes in" webhook to ', el('code', { text: DEMO ? 'https://<your Nightshift>/twilio/sms' : S.smsUrl }), ' (HTTP POST).']),
        el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: 'Save' })]),
      ]),
      el('div', { class: 'card stack' }, [el('h2', { text: 'Connections' }),
        el('p', {}, ['Job boards and form tools (with Zapier or Make, for example) can send new applicants as JSON to ', el('code', { text: DEMO ? 'https://<your Nightshift>/hooks/applicant/<key>' : S.hookUrl }), '. Send job (the apply page address), name, phone, and sms_consent: true only when the applicant agreed to texts.']),
        el('p', {}, ['Subscribe to your interviews in Google Calendar or Outlook: ', el('code', { text: DEMO ? 'https://<your Nightshift>/calendar/<key>.ics' : S.feedUrl })]),
      ]),
    ]);
  }
  function logsPage() {
    return el('div', {}, [head('Logs'), el('div', { class: 'card table-wrap' }, [S.logs.length ? el('table', {}, [el('tbody', {}, S.logs.map(function (l) { return el('tr', {}, [el('td', { class: 'meta', text: when(l.at) }), el('td', { text: l.text })]); }))]) : el('p', { class: 'meta', text: 'Nothing yet.' })])]);
  }

  function showLogin() { $('shell').hidden = true; $('login').hidden = false; $('login-password').focus(); }
  $('login-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Nightshift': '1' }, body: JSON.stringify({ password: $('login-password').value }) });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) { $('login-error').textContent = data.error || 'That didn\'t work.'; return; }
    $('login').hidden = true;
    start();
  });
  window.addEventListener('hashchange', function () { ui.slots = null; render(); $('main').focus(); });
  async function start() {
    try {
      if (DEMO) await demoSetup(); else { await call('GET', '/api/state'); setInterval(function () { if (!ui.busy && document.visibilityState === 'visible' && !document.activeElement.matches('input, textarea, select')) call('GET', '/api/state').then(render).catch(function () {}); }, 20000); }
      render();
    } catch (e) { if (!$('login').hidden) return; toast(e.message); }
  }
  start();
})();
