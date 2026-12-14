// Page logic: fetch everything from /api/all, render the four tabs, post forms back, reload.
// All the money math is in engine.js. Pip, the helper at the top of each tab, is an inline SVG with CSS poses;
// its lines are plain observations built from your own numbers. It never gives advice.
const $ = sel => document.querySelector(sel);
const { addMonths, monthsBetween, ageAt } = engine;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const byMonth = key => (a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0);
const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const wait = ms => new Promise(r => setTimeout(r, ms));
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---- formats: currency and locale come from settings (USD and en-US by default) ---------------------------------

let fmt;
function setupFormats(settings) {
  const make = (locale, currency) => {
    const cur = { style: 'currency', currency, maximumFractionDigits: 0 };
    return {
      locale, currency,
      money: new Intl.NumberFormat(locale, cur),
      signed: new Intl.NumberFormat(locale, { ...cur, signDisplay: 'exceptZero' }),
      pct: new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0, signDisplay: 'exceptZero' }),
      pct0: new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }),
      axis: new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }),
    };
  };
  try {
    fmt = make(settings.locale || 'en-US', (settings.currency || 'USD').toUpperCase());
  } catch {
    fmt = make('en-US', 'USD'); // an unknown currency code or locale: fall back rather than break the page
  }
}
const money = v => fmt.money.format(v || 0);
const signedMoney = v => fmt.signed.format(Math.round(v || 0));
const pct = v => fmt.pct.format(v || 0);
const pct0 = v => fmt.pct0.format(v || 0);
const monthDate = m => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1));
const fmtMonth = m => monthDate(m).toLocaleString(fmt.locale, { month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthName = m => monthDate(m).toLocaleString(fmt.locale, { month: 'long', timeZone: 'UTC' });
const fmtDate = iso => new Date(iso + 'T00:00:00Z').toLocaleDateString(fmt.locale, { dateStyle: 'medium', timeZone: 'UTC' });
const fmtTime = ts => (ts ? new Date(ts).toLocaleString(fmt.locale, { dateStyle: 'short', timeStyle: 'short' }) : '—');

const PAY = { hourly: 'Hourly', global: 'Fixed monthly' };
const TYPES = { etf: 'Fund / ETF', cash: 'Cash' };
const FUNDING = { cash: 'Cash', portfolio: 'Sell from funds', mixed: 'Cash first, then funds' };
const WORKWEEKS = { 'mon-fri': 'Monday to Friday', 'sun-thu': 'Sunday to Thursday' };

const options = (map, selected) =>
  Object.entries(map).map(([v, t]) => `<option value="${v}"${v === selected ? ' selected' : ''}>${t}</option>`).join('');
const field = (label, name, value, attrs = '') => `<label>${label}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;
const num = (label, name, value, attrs = '') => field(label, name, value, `type="number" step="any" ${attrs}`);
const hidden = (name, value) => `<input type="hidden" name="${name}" value="${value}" data-num>`;
const delBtn = (table, id, text = '✕') => `<button type="button" class="ghost" data-del="${table}" data-id="${id}" aria-label="Delete">${text}</button>`;

let db, ctx, chart;
const moves = {};                       // holding id -> { on, month }: "what if I move this into the funds". Never saved.
const stop = { on: false, months: 12 }; // "what if deposits stop in N months". Never saved.

async function api(method, path, body) {
  const res = await fetch('api/' + path, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const out = await res.json();
  if (!res.ok) {
    alert('Could not save: ' + out.error);
    throw new Error(out.error);
  }
  return out;
}

async function load() {
  db = await (await fetch('api/all')).json();
  setupFormats(db.settings);
  render();
}

// ---- Pip ------------------------------------------------------------------------------------------------------

const PIP_SVG = `<svg viewBox="0 0 100 110" aria-hidden="true">
  <ellipse class="shadow" cx="50" cy="104" rx="24" ry="4"/>
  <g class="pip-body">
    <path class="arm left" d="M22 62 L9 75"/>
    <path class="arm right" d="M78 62 L91 75"/>
    <circle class="rim" cx="50" cy="56" r="34"/>
    <circle class="face" cx="50" cy="56" r="26"/>
    <g class="eyes"><ellipse cx="41" cy="51" rx="3.6" ry="5"/><ellipse cx="59" cy="51" rx="3.6" ry="5"/></g>
    <path class="mouth" d="M42 64 Q50 70 58 64"/>
  </g>
</svg>`;

function mountPips() {
  for (const el of document.querySelectorAll('.pip')) el.innerHTML = PIP_SVG;
}

// Types lines into `box` one after another, switching Pip's pose per line. A newer say() or finish() on the same
// box cancels this one.
function say(box, pip, lines) {
  const run = (box.run = (box.run || 0) + 1);
  box.lines = lines;
  box.speaking = true;
  box.innerHTML = '';
  (async () => {
    for (const line of lines) {
      if (box.run !== run) return;
      pip.dataset.pose = line.pose;
      const p = box.appendChild(document.createElement('p'));
      if (!reduced) {
        p.className = 'typing';
        for (let n = 2; n < line.text.length; n += 2) {
          p.textContent = line.text.slice(0, n);
          await wait(18);
          if (box.run !== run) return;
        }
        p.className = '';
      }
      p.textContent = line.text;
      if (!reduced) await wait(500);
    }
    box.speaking = false;
    pip.dataset.pose = 'idle';
  })();
}

function finish(box, pip) {
  box.run = (box.run || 0) + 1;
  box.speaking = false;
  box.innerHTML = (box.lines || []).map(l => `<p>${esc(l.text)}</p>`).join('');
  pip.dataset.pose = 'idle';
}

// Speaks `lines` unless the box already says exactly that.
function perform(box, pip, lines) {
  const key = lines.map(l => l.text).join('|');
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  say(box, pip, lines);
}

// Click Pip or the bubble: skip to the end, or hear it again.
document.addEventListener('click', ev => {
  const scene = ev.target.closest('.scene');
  if (!scene || !ev.target.closest('.pip, .bubble')) return;
  const box = scene.querySelector('[aria-live]'), pip = scene.querySelector('.pip');
  if (box.speaking) return finish(box, pip);
  if (ev.target.closest('.pip') && box.lines) say(box, pip, box.lines);
});

// ---- forms and controls -------------------------------------------------------------------------------------

// Every form carries data-table. Numbers become numbers, empty becomes null.
// data-unique="job_id,month" turns re-entering an existing month into an update of that row.
document.addEventListener('submit', async ev => {
  ev.preventDefault();
  const form = ev.target, table = form.dataset.table, row = {};
  if (!table) return;
  for (const el of form.elements) {
    if (!el.name) continue;
    row[el.name] = el.type === 'number' || 'num' in el.dataset ? (el.value === '' ? null : Number(el.value)) : el.value.trim() || null;
  }
  if (form.dataset.unique && !row.id) {
    const keys = form.dataset.unique.split(',');
    row.id = db[table].find(r => keys.every(k => String(r[k]) === String(row[k])))?.id;
  }
  await api('POST', table, row);
  form.reset();
  await load();
});

document.addEventListener('click', async ev => {
  const b = ev.target.closest('[data-del]');
  if (!b || !confirm('Delete this? It cannot be undone.')) return;
  await api('DELETE', `${b.dataset.del}/${b.dataset.id}`);
  await load();
});

document.addEventListener('change', async ev => {
  const el = ev.target, d = el.dataset;
  if (d.move || d.moveMonth) {
    const id = d.move || d.moveMonth;
    moves[id] = { ...moves[id], ...(d.move ? { on: el.checked } : { month: el.value }) };
    return renderProjection();
  }
  if (d.toggle) await api('POST', 'planned_expenses', { id: Number(d.toggle), enabled: el.checked ? 1 : 0 });
  else if (d.setting) await api('POST', 'settings', { [d.setting]: el.value });
  else return;
  await load();
});

// Sliders redraw live while dragging; letting go (change) saves.
for (const [id, key] of [['#horizon', 'horizon_years'], ['#deposit-amount', 'deposit_amount']]) {
  $(id).addEventListener('input', ev => {
    db.settings[key] = ev.target.value;
    renderProjection();
  });
}
$('#stop-on').addEventListener('change', ev => { stop.on = ev.target.checked; renderProjection(); });
$('#stop-months').addEventListener('input', ev => { stop.months = Math.max(1, Math.round(Number(ev.target.value) || 1)); renderProjection(); });

$('#theme').addEventListener('click', () => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = localStorage.theme = theme;
  if (db) renderProjection();
});

function showTab() {
  const id = location.hash.slice(1) || 'overview';
  document.querySelectorAll('main > section').forEach(s => { s.hidden = s.id !== 'tab-' + id; }); // 'tab-' prefix: the hash never scrolls a section under the sticky header
  document.querySelectorAll('nav a').forEach(a => a.toggleAttribute('aria-current', a.hash === '#' + id));
  speakScene(id);
}

// ---- what Pip says at the top of each tab ---------------------------------------------------------------------

const SCENES = { overview: overviewLines, income: incomeLines, expenses: expenseLines, settings: settingsLines };

function speakScene(id) {
  const section = document.getElementById('tab-' + id);
  if (!SCENES[id] || !db || !section) return;
  const lines = SCENES[id]();
  if (lines?.length) perform(section.querySelector('.scene [aria-live]'), section.querySelector('.scene .pip'), lines);
}

// Last month in plain numbers, against the 3 months before it.
function overviewLines() {
  const m = addMonths(ctx.month, -1), name = monthName(m);
  const r = engine.monthReview({ month: m, jobs: db.jobs, jobMonths: db.job_months, expenseMonths: db.expense_months, history: db.holding_history });
  const change = (a, b) => (a != null && b ? a / b - 1 : null);
  const lines = [], line = (pose, text) => lines.push({ pose, text });
  $('#overview-title').textContent = `${name} in numbers`;

  if (r.income == null && r.spend == null) {
    line('point', `Nothing is recorded for ${name} yet. Add hours or pay on Income and a total on Expenses, and the month's summary shows up here.`);
    return lines;
  }
  if (r.surplus != null) {
    if (r.surplus < 0) line('point', `In ${name}, ${money(-r.surplus)} more went out than came in.`);
    else line(r.rate >= 0.3 ? 'cheer' : 'idle', `In ${name} you kept ${money(r.surplus)}, ${pct0(r.rate)} of what came in.`);
  }
  const s = change(r.spend, r.spendBefore);
  if (r.spend != null) {
    if (s == null) line('idle', `Spending: ${money(r.spend)}.`);
    else if (s > 0.25) line('point', `Spending was ${money(r.spend)}, ${pct(s)} against the three months before.`);
    else if (s < -0.1) line('cheer', `Spending was ${money(r.spend)}, ${pct(s)} against the three months before.`);
    else line('idle', `Spending was ${money(r.spend)}, in line with recent months.`);
  }
  const i = change(r.income, r.incomeBefore);
  if (r.income != null) {
    const got = `Income was ${money(r.income)}${r.hours != null ? ` for ${Math.round(r.hours)} hours` : ''}`;
    if (i == null || Math.abs(i) <= 0.1) line('idle', `${got}.`);
    else line(i > 0 ? 'cheer' : 'point', `${got}, ${pct(i)} against the three months before.`);
  }
  if (r.worthChange != null) {
    line(r.worthChange >= 0 ? 'cheer' : 'point', r.worthChange >= 0
      ? `Net worth rose by ${money(r.worthChange)} to ${money(r.worth)}.`
      : `Net worth fell by ${money(-r.worthChange)} to ${money(r.worth)}.`);
  }
  return lines;
}

function incomeLines() {
  const lines = [], line = (pose, text) => lines.push({ pose, text });
  if (!db.jobs.length) {
    line('point', 'No jobs yet. Add one below and its next-paycheck estimate appears here.');
    return lines;
  }
  const prev = addMonths(ctx.month, -1);
  for (const j of db.jobs) {
    const st = ctx.stats.get(j.id);
    if (!st.count) {
      line('point', `${j.name} has no months recorded yet. Add the first one to start its forecast.`);
      continue;
    }
    const trend = st.allAvg ? st.delta / st.allAvg : 0;
    line(trend > 0.1 ? 'cheer' : trend < -0.1 ? 'point' : 'idle',
      `${j.name} brought in ${money(st.recent)} last month, ${pct(trend)} against its ${st.count}-month average.`);
    line('idle', `Next paycheck estimate: ${money(ctx.override(j.id, ctx.next) ?? st.forecast * (j.pay_type === 'hourly' ? ctx.work(ctx.next).factor : 1))}.`);
    if (!db.job_months.some(r => r.job_id === j.id && r.month === prev)) {
      line('point', `${monthName(prev)} is not recorded for ${j.name} yet.`);
    }
  }
  if (db.jobs.some(j => j.pay_type === 'hourly')) {
    for (const [m, when] of [[ctx.month, 'This month'], [ctx.next, `In ${monthName(ctx.next)}`]]) {
      const w = ctx.work(m), names = [...new Set(w.off.map(o => o.name))];
      if (w.factor < 0.95) {
        line('point', `${when}, ${w.off.length} of ${w.normal} workdays are off (${names.join(', ')}), so hourly pay is expected at ${pct0(w.factor)} of normal.`);
      }
    }
  }
  line('idle', `The projection uses ${money(ctx.incomeTypical)} for a normal month (${ctx.incomeLabel}).`);
  return lines;
}

function expenseLines() {
  const lines = [], line = (pose, text) => lines.push({ pose, text });
  const rows = [...db.expense_months].sort(byMonth('month')), e = ctx.exp;
  if (!rows.length) {
    line('point', 'No spending recorded yet. Add one month\'s total below to start the averages.');
    return lines;
  }
  // Against the last year, not all time: two years of very different months make every month an "outlier".
  const current = rows.find(r => r.month === ctx.month);
  const last = rows.filter(r => r.month < ctx.month).at(-1) || rows.at(-1);
  const avgOf = ks => {
    const v = ks.map(k => rows.find(r => r.month === addMonths(ctx.month, -k))?.total_amount).filter(x => x != null);
    return v.length ? engine.sum(v) / v.length : null;
  };
  const year = avgOf([...Array(12)].map((_, k) => k + 1)), recent = avgOf([1, 2, 3]), yearAgo = avgOf([10, 11, 12]);
  line('idle', `${monthName(last.month)}: ${money(last.total_amount)} spent${year ? `, ${pct(last.total_amount / year - 1)} against the 12-month average` : ''}.`);
  if (recent && yearAgo) {
    line(recent > yearAgo * 1.25 ? 'point' : recent < yearAgo * 0.8 ? 'cheer' : 'idle',
      `A year ago spending was about ${money(yearAgo)} a month; the last three months average ${money(recent)}.`);
  } else {
    line('idle', `The last three finished months average ${money(e.avg3)}.`);
  }
  if (current && current !== last) line('point', `${monthName(current.month)} so far: ${money(current.total_amount)}. It stays out of the averages until the month ends.`);
  const planned = db.planned_expenses.filter(p => p.enabled);
  if (planned.length) line('idle', `Planned: ${money(engine.sum(planned.map(p => p.amount)))} for ${planned.map(p => p.name).join(', ')}.`);
  return lines;
}

function settingsLines() {
  const s = db.settings, lines = [], line = (pose, text) => lines.push({ pose, text });
  const funds = db.holdings.filter(h => h.type !== 'cash');
  line('idle', `The projection assumes ${funds.map(h => `${h.name} at ${h.annual_return_pct}% a year`).join(', ') || 'no funds yet'}, inflation at ${s.inflation_pct}% and capital-gains tax at ${s.capital_gains_tax_pct}%.`);
  const split = engine.sum(db.holdings.map(h => h.split_pct));
  if (Math.abs(split - 100) > 0.01) line('point', `The deposit split adds up to ${split}%, not 100%.`);
  line('idle', `Amounts are shown in ${fmt.currency}; workdays are ${WORKWEEKS[s.workweek] || WORKWEEKS['mon-fri']}.`);
  return lines;
}

// ---- rendering ----------------------------------------------------------------------------------------------

function render() {
  const now = new Date(), month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const stats = new Map(db.jobs.map(j => [j.id, engine.jobStats(j, db.job_months)]));
  const exp = engine.expenseStats(db.expense_months, month);
  const override = (jobId, m) => db.income_overrides.find(o => o.job_id === jobId && o.month === m)?.amount;
  const avg3 = db.settings.income_basis === 'avg3', median = db.settings.expense_basis === 'median';
  const base = j => (avg3 ? stats.get(j.id).forecast : stats.get(j.id).allAvg);
  const workCache = new Map(); // a month's workdays never change within a render, and the projection asks 360 times
  const work = m => (workCache.has(m) ? workCache.get(m) : workCache.set(m, engine.workMonth(m, db.days_off, db.settings.workweek)).get(m));
  ctx = {
    month, next: addMonths(month, 1), stats, exp, override,
    expense: median ? exp.median : exp.avg3,
    expenseLabel: median ? 'median of all months' : 'average of the last 3 months',
    incomeLabel: avg3 ? 'average of the last 3 months' : 'average of all months',
    work,
    incomeTypical: db.jobs.reduce((s, j) => s + base(j), 0), // a normal month: no time off, no manual forecast
    incomeAt: m => db.jobs.reduce((s, j) => {
      const manual = override(j.id, m);
      if (manual != null) return s + manual;
      return s + base(j) * (j.pay_type === 'hourly' ? work(m).factor : 1); // a fixed salary is paid through time off
    }, 0),
  };
  renderOverview();
  renderIncome();
  renderExpenses();
  renderSettings();
  renderProjection();
  speakScene(location.hash.slice(1) || 'overview');
}

function renderOverview() {
  const worth = engine.sum(db.holdings.map(h => h.amount));
  const income = ctx.incomeTypical, surplus = income - ctx.expense, nextIncome = ctx.incomeAt(ctx.next);
  const birth = db.settings.birth_date;
  $('#tiles').innerHTML = `
    <div class="tile"><span>Net worth today</span><b>${money(worth)}</b>${birth ? `<small>at age ${ageAt(birth, ctx.month)}</small>` : ''}</div>
    <div class="tile"><span>Income in a normal month</span><b>${money(income)}</b><small>${ctx.incomeLabel}${Math.abs(nextIncome - income) > 1 ? ` · ${monthName(ctx.next)}: ${money(nextIncome)}` : ''}</small></div>
    <div class="tile"><span>Monthly spending</span><b>${money(ctx.expense)}</b><small>${ctx.expenseLabel}</small></div>
    <div class="tile"><span>Monthly surplus</span><b class="${surplus < 0 ? 'neg' : 'pos'}">${money(surplus)}</b>
      <small>${surplus < 0 ? 'more goes out than comes in' : 'what is left each month'}</small></div>`;

  // Last three calendar months, newest first, each against the average of the last 12 months (the thin mark).
  const spendOf = m => db.expense_months.find(r => r.month === m)?.total_amount ?? null;
  const months = [1, 2, 3].map(k => addMonths(ctx.month, -k));
  const amounts = months.map(spendOf);
  const year = Array.from({ length: 12 }, (_, k) => spendOf(addMonths(ctx.month, -k - 1))).filter(v => v != null);
  const known = amounts.filter(v => v != null), avg = year.length ? engine.sum(year) / year.length : 0, max = Math.max(avg, ...known, 1);
  $('#recent-spend').innerHTML = months.map((m, k) => {
    const v = amounts[k];
    return `<div class="spend-row">
      <span>${monthName(m)}</span>
      <div class="bar">${v != null ? `<i style="width:${(v / max) * 100}%"></i>` : ''}${avg ? `<em style="inset-inline-start:${(avg / max) * 100}%"></em>` : ''}</div>
      <b>${v != null ? money(v) : '—'}</b>
      <small class="${v == null || !avg || Math.round((v / avg - 1) * 100) === 0 ? '' : v > avg ? 'neg' : 'pos'}">${v == null ? 'not entered' : avg ? `${pct(v / avg - 1)} against the average` : ''}</small>
    </div>`;
  }).join('') + (known.length
    ? `<p class="hint">Total: <b>${money(engine.sum(known))}</b> · per month: ${money(engine.sum(known) / known.length)} · the thin mark on each bar: the ${year.length}-month average (${money(avg)})</p>`
    : '');

  const lastChange = id => db.holding_history.filter(h => h.holding_id === id).at(-1);
  $('#holdings-now').innerHTML = db.holdings.map(h => `
    <form data-table="holdings" class="grid">
      ${hidden('id', h.id)}
      ${num(esc(h.name), 'amount', h.amount, 'required')}
      <button>Update</button>
      <small>${lastChange(h.id) ? 'updated ' + fmtTime(lastChange(h.id).recorded_at) : 'not updated yet'}</small>
    </form>`).join('') + (db.holdings.length ? `<p>Total: <b>${money(worth)}</b></p>` : '<p class="hint">No holdings yet. Add them on Settings.</p>');

  $('#planned-toggles').innerHTML = db.planned_expenses.length
    ? [...db.planned_expenses].sort(byMonth('target_month')).map(p => `
        <label class="check"><input type="checkbox" data-toggle="${p.id}"${p.enabled ? ' checked' : ''}>
          ${esc(p.name)} · ${fmtMonth(p.target_month)} · ${money(p.amount)} · ${FUNDING[p.funding]}</label>`).join('')
    : '<p class="hint">No planned expenses. Add them on Expenses.</p>';
}

function renderProjection() {
  const s = db.settings, years = Number(s.horizon_years), real = s.value_mode === 'real', spread = Number(s.scenario_spread_pct);
  const fixed = s.deposit_mode === 'fixed', depositAmount = Number(s.deposit_amount) || 0, birth = s.birth_date;
  const infl = Number(s.inflation_pct), tax = Number(s.capital_gains_tax_pct) || 0;
  const incomeNow = ctx.incomeTypical, surplusNow = incomeNow - ctx.expense, leftover = surplusNow - depositAmount;
  const horizonMonths = years * 12, stopMonths = Math.min(stop.months, horizonMonths);

  $('#horizon').value = years;
  $('#value-mode').value = s.value_mode;
  $('#income-basis').value = s.income_basis;
  $('#deposit-mode').value = fixed ? 'fixed' : 'auto';
  $('#deposit-amount').max = Math.max(5000, Math.ceil(incomeNow / 500) * 500);
  $('#deposit-amount').value = depositAmount;
  $('#deposit-fixed').hidden = !fixed;
  $('#deposit-label').textContent = money(depositAmount);
  $('#stop-months').max = horizonMonths;

  const transfers = db.holdings.map((h, i) => (moves[h.id]?.on ? { index: i, month: moves[h.id].month || ctx.next } : null)).filter(Boolean);
  const enabled = db.planned_expenses.filter(p => p.enabled);
  const run = (shiftPct, planned = enabled, tr = transfers, stopAfter = stop.on ? stopMonths : null) => engine.project({
    holdings: db.holdings, start: ctx.month, months: horizonMonths, income: ctx.incomeAt, expense: ctx.expense, planned,
    inflationPct: infl, shiftPct, real, deposit: fixed ? depositAmount : null, transfers: tr, taxPct: tax, stopAfter,
  });
  const [pes, base, opt] = [-spread, 0, spread].map(x => run(x));
  const bare = [-spread, 0, spread].map(x => run(x, []));
  const ageOf = m => (birth ? ageAt(birth, m) : null);
  const endAge = ageOf(base.labels.at(-1));
  const when = endAge != null ? `at age ${endAge}` : `in ${fmtMonth(base.labels.at(-1))}`;
  $('#horizon-label').textContent = `${years === 1 ? '1 year' : `${years} years`}${endAge != null ? `, to age ${endAge}` : ''}`;

  // "What if deposits stop": always computed, drawn only when ticked.
  const stopped = run(0, enabled, transfers, stopMonths), going = run(0, enabled, transfers, null);
  const atStop = stopped.total[stopMonths], stopAge = ageOf(stopped.labels[stopMonths]);
  const stopDate = fmtMonth(stopped.labels[stopMonths]);
  const stopWhen = stopAge != null ? `At age ${stopAge} (${stopDate})` : `In ${stopDate}`;
  $('#stop-result').innerHTML = stop.months >= horizonMonths
    ? 'The horizon is shorter than that, so deposits continue to the end.'
    : `${stopWhen} you would have <b>${money(atStop)}</b>. With no further deposits that grows to <b>${money(stopped.end)}</b> ${when}
       (${money(stopped.netEnd)} after tax), <b>${money(stopped.end - atStop)}</b> of it from returns alone. Keep depositing: ${money(going.end)}.
       ${stop.on ? 'The chart shows the stop.' : 'Tick the box to see it on the chart.'}`;

  // "What if I move it": every cash holding except the first one (the everyday account), compared both ways.
  // An empty one has nothing to move, so it gets no card.
  const everyday = db.holdings.findIndex(h => h.type === 'cash');
  $('#moves').innerHTML = db.holdings.map((h, i) => {
    if (h.type !== 'cash' || i === everyday || !(h.amount > 0)) return '';
    const month = moves[h.id]?.month || ctx.next, on = !!moves[h.id]?.on;
    const others = transfers.filter(t => t.index !== i), mine = [...others, { index: i, month }];
    const [a, b, ap, bp] = [run(0, enabled, mine), run(0, enabled, others), run(-spread, enabled, mine), run(-spread, enabled, others)];
    return `<div class="move">
      <label class="check"><input type="checkbox" data-move="${h.id}"${on ? ' checked' : ''}>What if I move ${esc(h.name)} (${money(h.amount)}) into the funds in</label>
      <input type="month" data-move-month="${h.id}" value="${month}">
      <p class="hint">${when}: <b>${signedMoney(a.end - b.end)}</b> before tax and <b>${signedMoney(a.netEnd - b.netEnd)}</b> after tax, compared with leaving it.
        Pessimistic case: ${signedMoney(ap.end - bp.end)} before tax. ${on ? 'The chart includes the move.' : 'Tick the box to see it on the chart.'}</p>
    </div>`;
  }).join('');

  $('#figures').innerHTML = `
    <div><span>Total ${when} (${real ? "today's prices" : 'nominal'})</span><b>${money(base.end)}</b><small>pessimistic ${money(pes.end)} · optimistic ${money(opt.end)}</small></div>
    <div><span>After tax, selling everything ${when}</span><b>${money(base.netEnd)}</b><small>after ${tax}% tax on fund gains</small></div>
    <div><span>Of which deposits</span><b>${money(base.contributions)}</b>
      <small>${stop.on ? `until ${fmtMonth(stopped.labels[stopMonths])}, then stopped` : fixed ? `${money(depositAmount)} a month into funds, ${leftover >= 0 ? `${money(leftover)} stays in cash` : `${money(-leftover)} short, taken from cash`}` : `the whole surplus, ${money(surplusNow)} a month`}</small></div>
    <div><span>Of which returns</span><b class="${base.returns < 0 ? 'neg' : ''}">${money(base.returns)}</b></div>
    ${base.paid ? `<div><span>Planned expenses</span><b class="neg">${money(-base.paid)}</b></div>` : ''}`;

  const warnings = [];
  const dips = db.holdings.map((h, i) => (h.type === 'cash' ? base.byHolding[i].findIndex(v => v < -0.5) : -1)).filter(i => i >= 0);
  if (dips.length) warnings.push(`Cash drops below zero in ${fmtMonth(base.labels[Math.min(...dips)])} (base case).`);
  const split = engine.sum(db.holdings.map(h => h.split_pct));
  if (db.holdings.length && Math.abs(split - 100) > 0.01) warnings.push(`The deposit split adds up to ${split}%, not 100%. Fix it on Settings.`);
  $('#cash-warning').hidden = !warnings.length;
  $('#cash-warning').textContent = warnings.join(' ');

  $('#compare').innerHTML = db.planned_expenses.length ? `<h3>Effect on the end total (before tax)</h3><div class="table-wrap"><table>
      <tr><th>Case</th><th>With the ticked ones</th><th>Without</th><th>Difference</th></tr>
      ${[`Pessimistic (−${spread}%)`, 'Base', `Optimistic (+${spread}%)`].map((name, i) => {
        const withP = [pes, base, opt][i].end, without = bare[i].end;
        return `<tr><td>${name}</td><td>${money(withP)}</td><td>${money(without)}</td><td class="neg">${money(withP - without)}</td></tr>`;
      }).join('')}
    </table></div>` : '';

  const funds = db.holdings.filter(h => h.type !== 'cash'), cashes = db.holdings.filter(h => h.type === 'cash');
  const workweek = WORKWEEKS[s.workweek] || WORKWEEKS['mon-fri'];
  $('#assumptions-list').innerHTML = `<ul>
    <li><b>Income:</b> ${money(incomeNow)} in a normal month (${ctx.incomeLabel}), every month to the end${stop.on ? ', or until the stop if ticked' : ''}.</li>
    <li><b>Time off:</b> for hourly jobs, each month's income is scaled by the share of workdays (${workweek}) that are not time off. Time off and public holidays are entered on Income. A fixed monthly salary does not change, and a manual forecast for a month overrides everything.</li>
    <li><b>Spending:</b> ${money(ctx.expense)} a month (${ctx.expenseLabel}).</li>
    <li><b>Inflation ${infl}% a year:</b> income, spending and planned expenses rise with it, so in today's prices they stay flat.</li>
    <li><b>Deposits:</b> ${fixed
      ? `each month ${money(depositAmount)} goes into the funds, and the rest of the surplus ${leftover >= 0 ? 'stays in cash' : 'is short and comes out of cash'}.`
      : `each month the whole surplus (income minus spending, now ${money(surplusNow)}) goes in.`}
      Split: ${db.holdings.filter(h => h.split_pct).map(h => `${h.split_pct}% ${esc(h.name)}`).join(', ') || 'none set'}. A month in deficit comes out of cash first, then the funds.
      After a stop nothing goes in or out; the money only earns returns.</li>
    <li><b>Annual return:</b> ${funds.map(h => `${esc(h.name)} ${h.annual_return_pct}% minus ${h.annual_fee_pct}% fees`).join('; ') || 'no funds'}.
      ${cashes.map(h => `${esc(h.name)} ${h.annual_return_pct}%`).join('; ')}. Compounded monthly.</li>
    <li><b>Cases:</b> pessimistic and optimistic move the funds' return ${spread}% down or up every year, with no crashes or unusual years.</li>
    <li><b>Before and after tax:</b> the total is the value of everything after fees. After tax is what is left if you sell everything that month, after ${tax}% capital-gains tax on the real gain in the funds. Cash is not taxed here.</li>
    <li><b>Not included:</b> raises, changes in hours, new jobs, tax on interest, trading fees.</li>
  </ul>
  <p><b>Nominal vs. real:</b> nominal is the amount you would have in that year's money. Real is the same amount in today's buying power, after inflation.
    At ${infl}% inflation, ${money(100000)} in 20 years buys about what ${money(100000 / (1 + infl / 100) ** 20)} buys today.</p>
  <p class="hint">This is arithmetic on the assumptions above, not a forecast and not investment advice.</p>`;

  if (typeof Chart === 'undefined') return; // the chart script failed to load: the numbers still work

  // Past months come from the change history; the projection starts at the current month.
  const actual = engine.actualSeries(db.holding_history, ctx.month);
  const past = Object.keys(actual).filter(m => m < ctx.month);
  const labels = [...past, ...base.labels];
  const pad = arr => [...past.map(() => null), ...arr];
  const gross = pad(base.total);
  const events = {};
  for (const ev of base.planned) (events[ev.index + past.length] ??= []).push(ev);
  const line = (label, data, color, extra) => ({ label, data, borderColor: color, backgroundColor: color, pointRadius: 0, borderWidth: 2, fill: false, ...extra });
  const birthMonth = birth ? Number(birth.slice(5, 7)) : 0;
  const ageStep = Math.max(1, Math.ceil(labels.length / 12 / 6)); // about six age ticks whatever the horizon

  Chart.defaults.color = css('--muted');
  Chart.defaults.borderColor = css('--grid');
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  chart?.destroy();
  chart = new Chart($('#chart'), {
    type: 'line',
    data: {
      labels,
      datasets: [
        line('Optimistic', pad(opt.total), 'transparent', { tip: `Optimistic (+${spread}%)`, band: true }),
        line(`Pessimistic–optimistic range (±${spread}%)`, pad(pes.total), 'transparent', { tip: `Pessimistic (−${spread}%)`, fill: '-1', backgroundColor: css('--band') }),
        line('Total', gross, css('--series-1')),
        line(`After tax (${tax}%)`, pad(base.net), css('--series-2')),
        line('No returns (deposits only)', pad(base.invested), css('--muted'), { borderWidth: 1.5, borderDash: [5, 4] }),
        line('Actual', labels.map(m => (m in actual ? actual[m] * (real ? (1 + infl / 100) ** (monthsBetween(m, ctx.month) / 12) : 1) : null)),
          css('--series-3'), { pointRadius: 2 }),
        line('Planned expense', labels.map((_, i) => (events[i] ? gross[i] : null)), css('--series-4'),
          { showLine: false, pointRadius: 8, pointHoverRadius: 9, pointStyle: 'triangle', borderColor: css('--card'), borderWidth: 2, plannedAt: events }),
      ],
    },
    options: {
      animation: false,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: {
          grid: { display: false },
          title: { display: !!birth, text: 'Age' },
          ticks: {
            autoSkip: !birth, maxRotation: 0, maxTicksLimit: birth ? undefined : 6,
            callback: v => {
              const m = labels[v];
              if (!birth) return fmtMonth(m);
              if (Number(m.slice(5, 7)) !== birthMonth) return null;
              const age = ageAt(birth, m);
              return age % ageStep ? null : age;
            },
          },
        },
        y: { beginAtZero: true, ticks: { callback: v => fmt.axis.format(v) } },
      },
      plugins: {
        legend: { labels: { boxWidth: 12, filter: (item, data) => !data.datasets[item.datasetIndex].band } },
        tooltip: {
          filter: c => c.parsed.y != null,
          callbacks: {
            title: items => { const m = labels[items[0].dataIndex]; return birth ? `${fmtMonth(m)} · age ${ageAt(birth, m)}` : fmtMonth(m); },
            label: c => (c.dataset.plannedAt
              ? c.dataset.plannedAt[c.dataIndex].map(ev => `${ev.name}: ${money(-ev.amount)}`)
              : `${c.dataset.tip || c.dataset.label}: ${money(c.parsed.y)}`),
          },
        },
      },
    },
  });
}

// ---- the other tabs' forms and tables -----------------------------------------------------------------------

function renderIncome() {
  $('#income-total').innerHTML = `<b>${money(ctx.incomeTypical)}</b><small>in a normal month, ${ctx.incomeLabel}, all jobs together. ${monthName(ctx.next)}: ${money(ctx.incomeAt(ctx.next))}, after time off and manual forecasts. Choose the basis in the calculator on Overview.</small>`;
  $('#workweek-label').textContent = WORKWEEKS[db.settings.workweek] || WORKWEEKS['mon-fri'];

  $('#days-off').innerHTML = [...db.days_off].sort((a, b) => (a.start_date < b.start_date ? -1 : 1))
    .map(r => `<p><b>${esc(r.name)}</b> · ${fmtDate(r.start_date)} – ${fmtDate(r.end_date)} ${delBtn('days_off', r.id)}</p>`).join('')
    || '<p class="hint">No time off yet.</p>';
  $('#workday-months').innerHTML = `<div class="table-wrap"><table>
    <tr><th>Month</th><th>Workdays</th><th>Off</th><th>Of normal income</th></tr>
    ${[0, 1, 2, 3, 4, 5].map(k => addMonths(ctx.month, k)).map(m => {
      const w = ctx.work(m), names = [...new Set(w.off.map(o => o.name))];
      return `<tr><td>${monthName(m)} ${m.slice(0, 4)}</td><td>${w.normal - w.off.length} of ${w.normal}</td>
        <td style="white-space: normal">${w.off.length ? `${w.off.length} day${w.off.length === 1 ? '' : 's'}: ${names.map(esc).join(', ')}` : '—'}</td>
        <td class="${w.factor < 1 ? 'neg' : ''}">${pct0(w.factor)}</td></tr>`;
    }).join('')}
  </table></div>`;
  const prev = addMonths(ctx.month, -1);
  $('#jobs').innerHTML = db.jobs.map(j => {
    const st = ctx.stats.get(j.id), hourly = j.pay_type === 'hourly', manual = ctx.override(j.id, ctx.next);
    const factor = hourly ? ctx.work(ctx.next).factor : 1;
    const basis = manual != null ? 'manual forecast'
      : !st.count ? 'no data yet'
      : `average of the last ${Math.min(st.count, 3)} months` + (hourly ? ` × ${money(j.hourly_rate)}/hour` + (Math.round(st.ratio * 100) !== 100 ? ` × ${Math.round(st.ratio * 100)}% actually received` : '') : '')
        + (factor < 1 ? ` × ${pct0(factor)} of workdays (time off)` : '');
    const rows = db.job_months.filter(r => r.job_id === j.id).sort(byMonth('month')).reverse();
    const overrides = db.income_overrides.filter(o => o.job_id === j.id).sort(byMonth('month'));
    return `<div class="card">
      <form data-table="jobs" class="grid">
        ${hidden('id', j.id)}
        ${field('Name', 'name', j.name, 'required')}
        <label>Pay type<select name="pay_type">${options(PAY, j.pay_type)}</select></label>
        ${hourly ? num('Hourly rate', 'hourly_rate', j.hourly_rate, 'min="0" required') : ''}
        ${field('Notes', 'notes', j.notes)}
        <button>Save</button>${delBtn('jobs', j.id, 'Delete')}
      </form>
      <div class="figures">
        <div><span>Next paycheck (${fmtMonth(ctx.next)})</span><b>${money(manual ?? st.forecast * factor)}</b><small>${basis}</small></div>
        <div><span>All-time average</span><b>${money(st.allAvg)}</b><small>${st.count} months</small></div>
        <div><span>Last month</span><b>${money(st.recent)}</b></div>
        <div><span>Trend</span><b class="${st.delta < 0 ? 'neg' : 'pos'}">${st.delta < 0 ? '▼' : '▲'} ${pct(st.allAvg ? st.delta / st.allAvg : 0)}</b>
          <small>last month against the average (${money(st.delta)})</small></div>
      </div>
      <h3>Monthly data</h3>
      <form data-table="job_months" data-unique="job_id,month" class="grid">
        ${hidden('job_id', j.id)}
        ${field('Month', 'month', prev, 'type="month" required')}
        ${hourly ? num('Hours', 'hours_worked', '', 'min="0" required') : ''}
        ${num(hourly ? 'Actually received (optional)' : 'Amount received', 'amount_received', '', hourly ? 'min="0"' : 'min="0" required')}
        <button>Save</button>
      </form>
      ${hourly ? '<p class="hint">"Actually received" is what reached your account. When it is entered, the forecast learns the gap between hours × rate and what really arrives (tax, deductions).</p>' : ''}
      ${rows.length ? `<div class="table-wrap"><table>
        <tr><th>Month</th>${hourly ? '<th>Hours</th>' : ''}<th>Received</th>${hourly ? '<th>Counted in forecast</th>' : ''}<th></th></tr>
        ${rows.map(r => `<tr><td>${fmtMonth(r.month)}</td>${hourly ? `<td>${r.hours_worked ?? '—'}</td>` : ''}
          <td>${r.amount_received == null ? '—' : money(r.amount_received)}</td>
          ${hourly ? `<td>${r.month in st.byMonth ? money(st.byMonth[r.month]) : '—'}</td>` : ''}
          <td>${delBtn('job_months', r.id)}</td></tr>`).join('')}
      </table></div>` : ''}
      <h3>Manual forecast for a month</h3>
      <form data-table="income_overrides" data-unique="job_id,month" class="grid">
        ${hidden('job_id', j.id)}
        ${field('Month', 'month', ctx.next, 'type="month" required')}
        ${num('Expected amount', 'amount', '', 'min="0" required')}
        <button>Save</button>
      </form>
      ${overrides.map(o => `<p>${fmtMonth(o.month)}: <b>${money(o.amount)}</b> ${delBtn('income_overrides', o.id)}</p>`).join('')}
    </div>`;
  }).join('');
}

function renderExpenses() {
  const { exp } = ctx, median = db.settings.expense_basis === 'median';
  $('#expense-stats').innerHTML = `
    <label class="check"><input type="radio" name="expense_basis" value="avg3" data-setting="expense_basis"${median ? '' : ' checked'}>
      Average of the last 3 finished months: <b>${money(exp.avg3)}</b></label>
    <label class="check"><input type="radio" name="expense_basis" value="median" data-setting="expense_basis"${median ? ' checked' : ''}>
      Median of all months: <b>${money(exp.median)}</b></label>
    <p class="hint">The selected value feeds the projection. The median is less sensitive to one unusual month. Average of all months: ${money(exp.avgAll)}.</p>`;

  const rows = [...db.expense_months].sort(byMonth('month')).reverse();
  $('#expense-table').innerHTML = rows.length ? `<div class="table-wrap"><table>
      <tr><th>Month</th><th>Amount</th><th>Against the average</th><th>Note</th><th></th></tr>
      ${rows.map(r => { const running = r.month >= ctx.month, partial = engine.isPartial(r), odd = !running && !partial && exp.isOutlier(r.total_amount); return `<tr${odd ? ' class="flag"' : ''}>
        <td>${fmtMonth(r.month)}</td><td>${money(r.total_amount)}</td>
        <td>${running ? 'month not over yet' : partial ? 'partial, not averaged' : `${pct(exp.avgAll ? r.total_amount / exp.avgAll - 1 : 0)}${odd ? ' ⚠' : ''}`}</td>
        <td>${esc(r.note)}</td><td>${delBtn('expense_months', r.id)}</td></tr>`; }).join('')}
    </table></div>` : '<p class="hint">No months yet.</p>';

  $('#planned-list').innerHTML = [...db.planned_expenses].sort(byMonth('target_month')).map(p => `
    <form data-table="planned_expenses" class="grid">
      ${hidden('id', p.id)}
      ${field('Name', 'name', p.name, 'required')}
      ${field('Target month', 'target_month', p.target_month, 'type="month" required')}
      ${num('Amount', 'amount', p.amount, 'min="0" required')}
      <label>Paid from<select name="funding">${options(FUNDING, p.funding)}</select></label>
      <button>Save</button>${delBtn('planned_expenses', p.id, 'Delete')}
    </form>`).join('');
}

function renderSettings() {
  const s = db.settings;
  $('#holdings-settings').innerHTML = db.holdings.map(h => `
    <form data-table="holdings" class="grid">
      ${hidden('id', h.id)}
      ${field('Name', 'name', h.name, 'required')}
      <label>Type<select name="type">${options(TYPES, h.type)}</select></label>
      ${num('Annual return %', 'annual_return_pct', h.annual_return_pct, 'required')}
      ${num('Annual fee %', 'annual_fee_pct', h.annual_fee_pct, 'min="0" required')}
      ${num('% of deposits', 'split_pct', h.split_pct, 'min="0" max="100" required')}
      ${field('Ticker / fund no.', 'security_no', h.security_no)}
      <button>Save</button>${delBtn('holdings', h.id, 'Delete')}
    </form>`).join('');
  const split = engine.sum(db.holdings.map(h => h.split_pct));
  $('#split-sum').innerHTML = !db.holdings.length ? ''
    : Math.abs(split - 100) > 0.01
      ? `<span class="warn">The deposit split adds up to ${split}%. Until it reaches 100%, the projection splits by the ratio between the values.</span>`
      : '<span class="hint">Deposit split: 100% ✓</span>';
  $('#assumptions').innerHTML = `
    ${field('Currency (ISO code)', 'currency', s.currency, 'required pattern="[A-Za-z]{3}" maxlength="3" style="width: 90px; text-transform: uppercase"')}
    ${field('Number format (locale)', 'locale', s.locale, 'required placeholder="en-US" style="width: 110px"')}
    <label>Workweek<select name="workweek">${options(WORKWEEKS, s.workweek)}</select></label>
    ${num('Inflation % a year', 'inflation_pct', s.inflation_pct, 'required')}
    ${num('Case spread ±%', 'scenario_spread_pct', s.scenario_spread_pct, 'min="0" required')}
    ${num('Capital-gains tax %', 'capital_gains_tax_pct', s.capital_gains_tax_pct, 'min="0" max="100" required')}
    ${field('Birth date (optional)', 'birth_date', s.birth_date, 'type="date"')}
    <button>Save</button>`;
}

mountPips();
addEventListener('hashchange', showTab);
showTab();
load();
