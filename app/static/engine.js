// Money math for openMoney. Pure functions, no DOM: loaded by the page and by engine.test.js.
// Convention: every amount the user types is in today's money (any currency). The projection grows income, expenses
// and planned expenses with inflation; "real" mode divides everything back into today's money.
const engine = (() => {
  const sum = a => a.reduce((s, x) => s + (x || 0), 0);
  const mean = a => (a.length ? sum(a) / a.length : 0);
  const median = a => {
    if (!a.length) return 0;
    const s = [...a].sort((x, y) => x - y), h = s.length >> 1;
    return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
  };
  const byMonth = (a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0);
  const index = ym => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1;
  const addMonths = (ym, n) => {
    const i = index(ym) + n;
    return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
  };
  const monthsBetween = (from, to) => index(to) - index(from);

  // Age in whole years at the end of month `ym`, from a 'YYYY-MM-DD' birth date.
  const ageAt = (birth, ym) => {
    const [by, bm, bd] = birth.split('-').map(Number), y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
    const lastDay = new Date(y, m, 0).getDate();
    return y - by - (m < bm || (m === bm && lastDay < bd) ? 1 : 0);
  };

  // The workdays of month ym, which of them are off (inside one of your time-off ranges {name, start_date, end_date},
  // public holidays included), and the share of a normal month left for hourly work.
  // workweek: 'mon-fri' (default) or 'sun-thu'.
  // Past months are not normalised for their own time off, so a month with time off in the history counts twice;
  // divide jobStats' monthly values by workMonth().factor if that ever matters.
  const WORKDAYS = { 'mon-fri': [1, 2, 3, 4, 5], 'sun-thu': [0, 1, 2, 3, 4] };
  function workMonth(ym, ranges = [], workweek = 'mon-fri') {
    const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)), last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const days = WORKDAYS[workweek] || WORKDAYS['mon-fri'];
    let normal = 0;
    const off = [];
    for (let d = 1; d <= last; d++) {
      const date = new Date(Date.UTC(y, m - 1, d));
      if (!days.includes(date.getUTCDay())) continue;
      normal++;
      const iso = date.toISOString().slice(0, 10), range = ranges.find(r => r.start_date <= iso && iso <= r.end_date);
      if (range) off.push({ date: iso, name: range.name });
    }
    return { normal, off, factor: normal ? (normal - off.length) / normal : 1 };
  }

  // Next-paycheck forecast for one job: average of the last 3 months that have data (fewer if that is all).
  // Hourly months are worth hours × rate × net ratio, where the net ratio is what actually arrived divided by
  // hours × rate over the months where both were entered (1 when none were). Global months are the amount received.
  function jobStats(job, allRows) {
    const hourly = job.pay_type === 'hourly', rate = job.hourly_rate || 0;
    const rows = allRows
      .filter(r => r.job_id === job.id && (hourly ? r.hours_worked != null : r.amount_received != null))
      .sort(byMonth);
    let ratio = 1;
    if (hourly) {
      const paid = rows.filter(r => r.amount_received != null);
      const gross = sum(paid.map(r => r.hours_worked * rate));
      if (gross > 0) ratio = sum(paid.map(r => r.amount_received)) / gross;
    }
    const values = rows.map(r => (hourly ? r.hours_worked * rate * ratio : r.amount_received));
    const allAvg = mean(values), recent = values.length ? values[values.length - 1] : 0;
    return {
      forecast: mean(values.slice(-3)), allAvg, recent, delta: recent - allAvg, ratio, count: values.length,
      byMonth: Object.fromEntries(rows.map((r, i) => [r.month, values[i]])),
    };
  }

  // The running month is shown but never averaged or flagged: half a month would drag the forecast down. So is an
  // earlier month whose note starts with "partial", e.g. a month whose card statement has not arrived yet.
  const isPartial = r => /^\s*partial/i.test(String(r.note || ''));
  function expenseStats(rows, currentMonth = '9999-99') {
    const v = rows.filter(r => r.month < currentMonth && !isPartial(r)).sort(byMonth).map(r => r.total_amount);
    const avgAll = mean(v);
    return { avg3: mean(v.slice(-3)), median: median(v), avgAll, isOutlier: x => avgAll > 0 && Math.abs(x - avgAll) / avgAll > 0.25 };
  }

  // Month-by-month projection. Point 0 is today's balances at `start`. Each following month:
  //   1. every holding grows by its monthly net return: (1 + (return − fee))^(1/12) − 1
  //   2. money in: with deposit = null the whole surplus (income − expense, grown with inflation) is added by
  //      split_pct, and a negative surplus is withdrawn like a 'mixed' expense. With a number, that much
  //      (today's money) goes to the funds and the rest of the surplus stays in (or comes out of) cash
  //   3. transfers due that month move a holding's whole balance into the funds (e.g. a deposit)
  //   4. planned expenses due that month are withdrawn by their funding rule
  // shiftPct moves the return of ETFs only (pessimistic/optimistic); cash keeps its rate.
  // stopAfter = N: from month N+1 nothing comes in or goes out any more; the money only earns returns.
  // net = what is left after selling everything that month: taxPct on the real gain in the funds.
  function project({ holdings, start, months, income, expense, planned = [], inflationPct = 0, shiftPct = 0, real = false,
                     deposit = null, transfers = [], taxPct = 0, stopAfter = null }) {
    const bal = holdings.map(h => h.amount || 0);
    const cash = holdings.map(h => h.type === 'cash');
    const basis = [...bal]; // funds: money put in, in today's money. Today's balance counts as cost.
    const monthly = holdings.map((h, i) =>
      Math.pow(1 + ((h.annual_return_pct || 0) + (cash[i] ? 0 : shiftPct) - (h.annual_fee_pct || 0)) / 100, 1 / 12) - 1);
    const firstCash = Math.max(cash.indexOf(true), 0), firstFund = Math.max(cash.indexOf(false), 0);
    let grow = 1;

    const add = (i, amount) => { bal[i] += amount; if (!cash[i]) basis[i] += amount / grow; };
    const take = (i, amount) => { if (!cash[i] && bal[i] > 0) basis[i] *= Math.max(0, 1 - amount / bal[i]); bal[i] -= amount; };
    const addBySplit = (amount, fundsOnly) => {
      const to = holdings.map((_, i) => i).filter(i => holdings[i].split_pct > 0 && !(fundsOnly && cash[i]));
      const weight = sum(to.map(i => holdings[i].split_pct));
      if (weight > 0) to.forEach(i => add(i, (amount * holdings[i].split_pct) / weight));
      else if (bal.length) add(fundsOnly ? firstFund : firstCash, amount);
    };
    // cash: all from cash. portfolio: funds pro-rata by current size. mixed: cash down to zero, then funds.
    // Whatever cannot be covered lands on cash, which may go negative (the page warns).
    const withdraw = (amount, funding) => {
      if (funding === 'mixed') {
        cash.forEach((c, i) => {
          if (!c) return;
          const t = Math.min(amount, Math.max(bal[i], 0));
          take(i, t);
          amount -= t;
        });
      }
      if (funding !== 'cash') {
        const funds = bal.map((b, i) => (!cash[i] && b > 0 ? i : -1)).filter(i => i >= 0);
        const pool = sum(funds.map(i => bal[i])), t = Math.min(amount, pool);
        funds.forEach(i => take(i, (t * bal[i]) / pool));
        amount -= t;
      }
      if (amount > 1e-9 && bal.length) take(firstCash, amount);
    };
    const afterTax = total => total - (taxPct / 100) * Math.max(0, sum(bal.map((b, i) => (cash[i] ? 0 : b - basis[i] * grow))));

    const out = { labels: [start], total: [sum(bal)], net: [sum(bal)], invested: [sum(bal)], byHolding: bal.map(b => [b]),
                  planned: [], start: sum(bal), contributions: 0, paid: 0 };
    for (let t = 1; t <= months; t++) {
      const month = addMonths(start, t);
      grow = Math.pow(1 + inflationPct / 100, t / 12);
      const shown = real ? grow : 1;
      bal.forEach((b, i) => { bal[i] = b * (1 + monthly[i]); });
      const paying = stopAfter == null || t <= stopAfter;
      const surplus = paying ? (income(month) - expense) * grow : 0;
      if (!paying) {
        // deposits stopped: only returns (and planned expenses) from here on
      } else if (deposit != null) {
        addBySplit(deposit * grow, true);
        if (bal.length) add(firstCash, surplus - deposit * grow);
      } else if (surplus < 0) withdraw(-surplus, 'mixed');
      else addBySplit(surplus, false);
      out.contributions += surplus / shown;
      for (const tr of transfers) {
        if (tr.month !== month || !(bal[tr.index] > 0)) continue;
        const amount = bal[tr.index];
        take(tr.index, amount);
        addBySplit(amount, true);
      }
      for (const p of planned) {
        if (p.target_month !== month) continue;
        const amount = p.amount * grow;
        withdraw(amount, p.funding);
        out.paid += amount / shown;
        out.planned.push({ index: t, name: p.name, amount: amount / shown });
      }
      const total = sum(bal);
      out.labels.push(month);
      out.total.push(total / shown);
      out.net.push(afterTax(total) / shown);
      out.invested.push(out.start + out.contributions - out.paid);
      bal.forEach((b, i) => out.byHolding[i].push(b / shown));
    }
    out.end = out.total[out.total.length - 1];
    out.netEnd = out.net[out.net.length - 1];
    out.returns = out.end - out.start - out.contributions + out.paid;
    return out;
  }

  // Actual net worth per month from the change history: each holding's last recorded amount, carried forward.
  function actualSeries(history, until) {
    const rows = [...history].sort((a, b) => (a.recorded_at < b.recorded_at ? -1 : 1));
    const last = {}, out = {};
    if (!rows.length) return out;
    for (let m = rows[0].recorded_at.slice(0, 7), i = 0; m <= until; m = addMonths(m, 1)) {
      for (; i < rows.length && rows[i].recorded_at.slice(0, 7) <= m; i++) last[rows[i].holding_id] = rows[i].amount;
      out[m] = sum(Object.values(last));
    }
    return out;
  }

  // Facts about one finished month for the monthly review. "Before" values average the 3 months prior
  // that have data; anything unknown is null.
  function monthReview({ month, jobs, jobMonths, expenseMonths, history }) {
    const prior = [1, 2, 3].map(k => addMonths(month, -k));
    const stats = jobs.map(j => jobStats(j, jobMonths));
    const incomeOf = m => { const v = stats.filter(s => m in s.byMonth).map(s => s.byMonth[m]); return v.length ? sum(v) : null; };
    const spendOf = m => expenseMonths.find(r => r.month === m)?.total_amount ?? null;
    const before = f => { const v = prior.map(f).filter(x => x != null); return v.length ? mean(v) : null; };
    const income = incomeOf(month), spend = spendOf(month);
    const hours = jobMonths.filter(r => r.month === month && r.hours_worked != null).map(r => r.hours_worked);
    const worth = actualSeries(history, month), w = worth[month] ?? null, wPrev = worth[addMonths(month, -1)] ?? null;
    const surplus = income != null && spend != null ? income - spend : null;
    return {
      month, income, spend, incomeBefore: before(incomeOf), spendBefore: before(spendOf), hours: hours.length ? sum(hours) : null,
      surplus, rate: surplus != null && income > 0 ? surplus / income : null,
      worth: w, worthChange: w != null && wPrev != null ? w - wPrev : null,
    };
  }

  return { sum, addMonths, monthsBetween, ageAt, workMonth, isPartial, jobStats, expenseStats, project, actualSeries, monthReview };
})();
if (typeof module === 'object') module.exports = engine;
