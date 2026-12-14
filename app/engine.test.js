// Run: node app/engine.test.js   Plain asserts on the money math; prints "engine ok" when everything holds.
const assert = require('node:assert/strict');
const e = require('./static/engine.js');

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const etf = (id, amount, ret, fee = 0, split = 0) => ({ id, type: 'etf', amount: amount, annual_return_pct: ret, annual_fee_pct: fee, split_pct: split });
const cash = (id, amount, split = 0) => ({ id, type: 'cash', amount: amount, annual_return_pct: 0, annual_fee_pct: 0, split_pct: split });
const base = { start: '2026-09', income: () => 0, expense: 0 };
const at = (p, t) => p.byHolding.map(h => h[t]);

assert.equal(e.addMonths('2026-11', 3), '2027-02');
assert.equal(e.addMonths('2026-01', -1), '2025-12');
assert.equal(e.monthsBetween('2025-11', '2026-09'), 10);

// The fee comes off the annual return, compounded monthly: 8.21% gross − 0.21% fee is exactly 8% a year.
let p = e.project({ ...base, months: 12, holdings: [etf(1, 12000, 8.21, 0.21)] });
near(p.end, 12960);

// Growth first, then the contribution: money does not earn in the month it arrives.
p = e.project({ ...base, months: 2, income: () => 1000, holdings: [etf(1, 0, 12, 0, 100)] });
near(p.end, 1000 * Math.pow(1.12, 1 / 12) + 1000);
near(p.contributions, 2000);

// Surplus split 70/30.
p = e.project({ ...base, months: 1, income: () => 1000, holdings: [etf(1, 0, 0, 0, 70), etf(2, 0, 0, 0, 30)] });
assert.deepEqual(at(p, 1), [700, 300]);

// Mixed: cash down to zero first, the rest from the funds pro-rata by size.
const three = () => [cash(1, 5000), etf(2, 30000, 0), etf(3, 10000, 0)];
p = e.project({ ...base, months: 1, holdings: three(), planned: [{ name: 'car', target_month: '2026-10', amount: 13000, funding: 'mixed' }] });
assert.deepEqual(at(p, 1), [0, 24000, 8000]);
assert.equal(p.planned.length, 1);
near(p.paid, 13000);
near(p.returns, 0);

// Portfolio leaves cash alone; cash-funded can push cash negative.
p = e.project({ ...base, months: 1, holdings: three(), planned: [
  { name: 'trip', target_month: '2026-10', amount: 8000, funding: 'portfolio' },
  { name: 'tv', target_month: '2026-10', amount: 6000, funding: 'cash' },
] });
assert.deepEqual(at(p, 1), [-1000, 24000, 8000]);

// A negative surplus is withdrawn like a mixed expense.
p = e.project({ ...base, months: 1, expense: 7000, holdings: three() });
assert.deepEqual(at(p, 1), [0, 28500, 9500]);
near(p.contributions, -7000);

// Inflation: flows grow nominally, so in real terms the surplus stays constant.
p = e.project({ ...base, months: 12, income: () => 1000, inflationPct: 2.5, holdings: [cash(1, 0, 100)] });
near(p.end, [...Array(12)].reduce((s, _, t) => s + 1000 * 1.025 ** ((t + 1) / 12), 0));
p = e.project({ ...base, months: 12, income: () => 1000, inflationPct: 2.5, real: true, holdings: [cash(1, 0, 100)] });
near(p.contributions, 12000);

// Planned expenses are entered in today's prices and inflated to their month.
p = e.project({ ...base, months: 12, inflationPct: 2.5, holdings: [cash(1, 0)], planned: [{ name: 'x', target_month: '2027-09', amount: 1000, funding: 'cash' }] });
near(p.byHolding[0][12], -1025);

// Scenario shift moves ETFs only.
p = e.project({ ...base, months: 12, shiftPct: 3, holdings: [etf(1, 100, 5), cash(2, 100)] });
assert.deepEqual(at(p, 12).map(Math.round), [108, 100]);

// Hourly job: last 3 months of hours × rate × net ratio from the months that have the actual amount.
const hourly = { id: 1, pay_type: 'hourly', hourly_rate: 50 };
const rows = [
  { job_id: 1, month: '2026-05', hours_worked: 140, amount_received: null },
  { job_id: 1, month: '2026-08', hours_worked: 80, amount_received: 3200 }, // 80 × 50 = 4000 gross, 80% arrived
  { job_id: 1, month: '2026-06', hours_worked: 120, amount_received: null },
  { job_id: 1, month: '2026-07', hours_worked: 100, amount_received: null },
  { job_id: 2, month: '2026-08', hours_worked: 999, amount_received: 1 },
];
let s = e.jobStats(hourly, rows);
near(s.ratio, 0.8);
near(s.forecast, 100 * 40); // (120 + 100 + 80) / 3 hours × 50 × 0.8
near(s.allAvg, 110 * 40);
near(s.recent, 80 * 40);
near(s.delta, -30 * 40);

// Global job with fewer than 3 months averages what exists; no history forecasts 0.
s = e.jobStats({ id: 3, pay_type: 'global' }, [
  { job_id: 3, month: '2026-07', amount_received: 9000 },
  { job_id: 3, month: '2026-08', amount_received: 11000 },
]);
near(s.forecast, 10000);
assert.equal(e.jobStats({ id: 4, pay_type: 'global' }, []).forecast, 0);

// Expenses: last-3 average, median of all months, 25% outlier flag against the all-time average (10000).
const ex = e.expenseStats([8000, 9000, 14000, 9000].map((v, i) => ({ month: `2026-0${i + 1}`, total_amount: v })));
near(ex.avg3, 32000 / 3);
near(ex.median, 9000);
assert.ok(ex.isOutlier(14000) && !ex.isOutlier(8000) && !ex.isOutlier(9000));

// Workdays: Monday to Friday by default, Sunday to Thursday as an option. Time-off ranges (public holidays
// included) take days out. September 2026 has 22 weekdays; a trip from the 24th to 15 October takes 5 of them.
const trip = [{ name: 'Trip', start_date: '2026-09-24', end_date: '2026-10-15' }];
let w = e.workMonth('2026-09', trip);
assert.equal(w.normal, 22);
assert.deepEqual(w.off.map(o => o.date), ['2026-09-24', '2026-09-25', '2026-09-28', '2026-09-29', '2026-09-30']);
near(w.factor, 17 / 22);
w = e.workMonth('2026-10', trip);
assert.equal(w.normal, 22);
assert.equal(w.off.length, 11);
near(w.factor, 11 / 22);
assert.equal(e.workMonth('2026-11', trip).factor, 1);
// Sunday to Thursday: September 2026 also has 22 such days; the 24th (Thu) and 27th-30th are off.
w = e.workMonth('2026-09', trip, 'sun-thu');
assert.equal(w.normal, 22);
assert.deepEqual(w.off.map(o => o.date), ['2026-09-24', '2026-09-27', '2026-09-28', '2026-09-29', '2026-09-30']);
const holiday = [{ name: 'Public holiday', start_date: '2026-12-25', end_date: '2026-12-25' }];
assert.deepEqual(e.workMonth('2026-12', holiday).off, [{ date: '2026-12-25', name: 'Public holiday' }]);

// The running month never feeds the averages: September so far is not a September.
const ex2 = e.expenseStats([['2026-07', 1000], ['2026-08', 2000], ['2026-09', 300]].map(([month, total_amount]) => ({ month, total_amount })), '2026-09');
near(ex2.avg3, 1500);
near(ex2.median, 1500);
assert.ok(!ex2.isOutlier(1500));
assert.ok(e.isPartial({ note: 'partial: card bill not in yet' }) && !e.isPartial({ note: 'impartial' }) && !e.isPartial({}));

// Actual path: each holding's last recorded value, carried forward month by month.
assert.deepEqual(e.actualSeries([
  { holding_id: 1, amount: 100, recorded_at: '2026-06-03T10:00:00Z' },
  { holding_id: 2, amount: 50, recorded_at: '2026-06-20T10:00:00Z' },
  { holding_id: 1, amount: 130, recorded_at: '2026-08-01T10:00:00Z' },
  { holding_id: 1, amount: 120, recorded_at: '2026-08-15T10:00:00Z' },
], '2026-09'), { '2026-06': 150, '2026-07': 150, '2026-08': 170, '2026-09': 170 });

// Fixed monthly deposit: that much goes to the funds, the rest of the surplus stays in cash (and can run negative).
p = e.project({ ...base, months: 1, income: () => 3000, expense: 1000, deposit: 500, holdings: [cash(1, 0), etf(2, 0, 0, 0, 100)] });
assert.deepEqual(at(p, 1), [1500, 500]);
near(p.contributions, 2000);
p = e.project({ ...base, months: 1, income: () => 3000, expense: 1000, deposit: 2500, holdings: [cash(1, 0), etf(2, 0, 0, 0, 100)] });
assert.deepEqual(at(p, 1), [-500, 2500]);

// Moving a deposit into the funds: its whole balance, split by the funds' shares only.
p = e.project({ ...base, months: 1, holdings: [cash(1, 1000), cash(2, 16000), etf(3, 0, 0, 0, 70), etf(4, 0, 0, 0, 30)],
  transfers: [{ index: 1, month: '2026-10' }] });
assert.deepEqual(at(p, 1).map(Math.round), [1000, 0, 11200, 4800]);

// Net = gross minus capital-gains tax on the real gain in the funds.
p = e.project({ ...base, months: 12, taxPct: 25, holdings: [etf(1, 1000, 12)] });
near(p.end, 1120);
near(p.netEnd, 1090);
p = e.project({ ...base, months: 12, taxPct: 25, inflationPct: 2.5, holdings: [etf(1, 1000, 2.5)] });
near(p.netEnd, p.end); // growth that only keeps up with inflation is not a taxable real gain

// "Invested" is the path with no returns at all.
p = e.project({ ...base, months: 12, income: () => 100, holdings: [etf(1, 1000, 10, 0, 100)] });
near(p.invested.at(-1), 2200);

// Deposits stop after month 1: from then on the money only earns returns.
p = e.project({ ...base, months: 3, income: () => 1000, stopAfter: 1, holdings: [etf(1, 0, 12, 0, 100)] });
near(p.end, 1000 * Math.pow(1.12, 2 / 12));
near(p.contributions, 1000);

// Age at the end of a month.
assert.equal(e.ageAt('1990-03-15', '2026-02'), 35);
assert.equal(e.ageAt('1990-03-15', '2026-03'), 36);
assert.equal(e.ageAt('1990-03-15', '2027-02'), 36);

// Monthly review: the month against the average of the 3 months before it.
const r = e.monthReview({
  month: '2026-08',
  jobs: [{ id: 1, pay_type: 'global' }],
  jobMonths: [['2026-05', 4000], ['2026-06', 5000], ['2026-07', 6000], ['2026-08', 6000]].map(([month, amount_received]) => ({ job_id: 1, month, amount_received })),
  expenseMonths: [['2026-06', 1000], ['2026-07', 2000], ['2026-08', 3000]].map(([month, total_amount]) => ({ month, total_amount })),
  history: [{ holding_id: 1, amount: 100, recorded_at: '2026-07-10T00:00:00Z' }, { holding_id: 1, amount: 400, recorded_at: '2026-08-10T00:00:00Z' }],
});
assert.deepEqual([r.income, r.incomeBefore, r.spend, r.spendBefore, r.surplus, r.worth, r.worthChange], [6000, 5000, 3000, 1500, 3000, 400, 300]);
near(r.rate, 0.5);

// A past month still marked partial stays out of the averages until its full total replaces it.
const ex3 = e.expenseStats([['2026-08', 800, ''], ['2026-09', 1100, 'fixed by hand: x'], ['2026-10', 210, 'Partial until the 7th']]
  .map(([month, total_amount, note]) => ({ month, total_amount, note })), '2026-11');
near(ex3.avg3, 950);

console.log('engine ok');
