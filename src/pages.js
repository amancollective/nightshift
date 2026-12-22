// The apply page for each job: a plain HTML form that works without JavaScript.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function shell(title, inner, company = '') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><link rel="stylesheet" href="/apply.css"></head><body><main class="ap">${inner}</main><footer class="ap-foot">${esc(company)}</footer></body></html>`;
}

export function applyPage(v, { values = {}, error = '', source = '' } = {}) {
  const val = (k) => esc(values[k] ?? '');
  return shell(`${v.job.title} at ${v.company}`, `
<header><p class="co">${esc(v.company)}</p><h1>${esc(v.job.title)}</h1><p class="where">${esc([v.location.name, v.location.address].filter(Boolean).join(' · '))}</p></header>
<form method="post" action="/apply/${esc(v.job.slug)}" class="card">
${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
<label for="f-name">Your name<input id="f-name" name="name" autocomplete="name" required maxlength="100" value="${val('name')}"></label>
<label for="f-phone">Mobile number<input id="f-phone" name="phone" type="tel" autocomplete="tel" required maxlength="30" value="${val('phone')}"></label>
<label for="f-email">Email <span class="hint">Optional</span><input id="f-email" name="email" type="email" autocomplete="email" maxlength="200" value="${val('email')}"></label>
<label class="check"><input type="checkbox" name="texts" value="yes"${values.texts === 'yes' ? ' checked' : ''}> Text me about this job: a few questions and an interview time. Message and data rates may apply. Reply STOP to stop.</label>
<label class="hp" aria-hidden="true">Leave this empty <input name="website" tabindex="-1" autocomplete="off"></label>
${source ? `<input type="hidden" name="source" value="${esc(source.slice(0, 60))}">` : ''}
<button type="submit">Apply</button>
<p class="fine">Without the box ticked, ${esc(v.company)} will call or email you instead.</p>
</form>`, v.company);
}

export function thanks(v, a) {
  const texted = a.smsOk;
  return shell('Thanks for applying', `<header><p class="co">${esc(v.company)}</p><h1>Thanks, ${esc(a.name.split(' ')[0])}</h1></header><div class="card"><p>${texted ? 'We\'re texting you now with a few quick questions. Answer them and you can pick an interview time.' : `${esc(v.company)} will be in touch about the ${esc(v.job.title)} job.`}</p></div>`, v.company);
}

export const notOpen = () => shell('Not open', '<header><h1>This job isn\'t open any more.</h1></header>');
