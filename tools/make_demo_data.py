"""Build a demo database full of made-up numbers, for trying openMoney or filming it.

    python tools/make_demo_data.py                  # writes data/finance.db (refuses to overwrite)
    python tools/make_demo_data.py --force          # replace an existing data/finance.db
    python tools/make_demo_data.py --out demo.db --month 2026-12 --seed 7

Every value comes from a seeded random generator: no real person, account or figure is involved, and the script
reads nothing except the schema in app/schema.py. Amounts are USD. The history covers the 18 months before --month
(default: the current month), and the current month gets a partial spending entry.
"""
import argparse
import datetime
import pathlib
import random
import sqlite3
import sys
from contextlib import closing

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'app'))
from schema import SCHEMA  # noqa: E402
MONTHS = 18


def add_months(ym, n):
    i = int(ym[:4]) * 12 + int(ym[5:7]) - 1 + n
    return f'{i // 12}-{i % 12 + 1:02d}'


def build(con, month, rng):
    con.executescript(SCHEMA)
    past = [add_months(month, -k) for k in range(MONTHS, 0, -1)]  # oldest first, ends with last month

    con.executemany('INSERT INTO settings VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [
        ('currency', 'USD'), ('locale', 'en-US'), ('workweek', 'mon-fri'), ('birth_date', '1990-01-15'),
        ('deposit_mode', 'auto'), ('deposit_amount', '800'), ('horizon_years', '15'), ('inflation_pct', '2.5'),
        ('capital_gains_tax_pct', '15'), ('income_basis', 'all'), ('expense_basis', 'avg3'),
    ])

    # Jobs: one hourly, one fixed monthly side job that started later.
    studio = con.execute("INSERT INTO jobs (name, pay_type, hourly_rate, notes) VALUES ('Studio job', 'hourly', 32, 'Part-time')").lastrowid
    tutoring = con.execute("INSERT INTO jobs (name, pay_type, notes) VALUES ('Tutoring', 'global', 'Weekends')").lastrowid
    for i, m in enumerate(past):
        hours = rng.randint(112, 156)
        received = round(hours * 32 * rng.uniform(0.76, 0.8), 2) if i % 4 != 3 else None  # some months only have hours
        con.execute('INSERT INTO job_months (job_id, month, hours_worked, amount_received) VALUES (?, ?, ?, ?)',
                    (studio, m, hours, received))
        if i >= 6:
            con.execute('INSERT INTO job_months (job_id, month, amount_received) VALUES (?, ?, ?)',
                        (tutoring, m, rng.choice([600, 650, 700, 750, 800])))
    con.execute('INSERT INTO income_overrides (job_id, month, amount) VALUES (?, ?, ?)', (tutoring, add_months(month, 2), 400))

    # Spending: a base with a December bump and some noise; the running month is partial.
    for m in past:
        total = 2450 + rng.uniform(-260, 320) + (550 if m.endswith('-12') else 0)
        con.execute('INSERT INTO expense_months (month, total_amount) VALUES (?, ?)', (m, round(total, 2)))
    con.execute("INSERT INTO expense_months (month, total_amount, note) VALUES (?, ?, 'partial: month in progress')",
                (month, round(rng.uniform(700, 1100), 2)))

    # Holdings and their history: monthly balances that grow with deposits and a noisy market.
    holdings = [  # name, type, return %, fee %, split %, starting balance
        ('Everyday account', 'cash', 0, 0, 0, 1800),
        ('High-yield savings', 'cash', 4, 0, 0, 6000),
        ('Total market index fund', 'etf', 7, 0.04, 70, 9000),
        ('International index fund', 'etf', 6, 0.07, 30, 3500),
    ]
    balances = [h[5] for h in holdings]
    history = []
    for i, m in enumerate(past + [month]):
        for k, (_, kind, ret, fee, split, _) in enumerate(holdings):
            if kind == 'etf':
                balances[k] *= 1 + (ret - fee) / 100 / 12 + rng.gauss(0, 0.03)
                balances[k] += 750 * split / 100
            elif ret:
                balances[k] *= 1 + ret / 100 / 12
            else:
                balances[k] = max(400, balances[k] + rng.uniform(-300, 300))
            day = rng.randint(1, 26)
            history.append((k, round(balances[k], 2), f'{m}-{day:02d}T18:00:00Z'))
    ids = []
    for (name, kind, ret, fee, split, _), amount in zip(holdings, balances):
        ids.append(con.execute('INSERT INTO holdings (name, type, amount, annual_return_pct, annual_fee_pct, split_pct) '
                               'VALUES (?, ?, ?, ?, ?, ?)', (name, kind, round(amount, 2), ret, fee, split)).lastrowid)
    con.execute('DELETE FROM holding_history')  # replace the insert trigger's rows with the made-up history
    con.executemany('INSERT INTO holding_history (holding_id, amount, recorded_at) VALUES (?, ?, ?)',
                    [(ids[k], amount, at) for k, amount, at in history])

    con.executemany('INSERT INTO planned_expenses (name, target_month, amount, funding, enabled) VALUES (?, ?, ?, ?, ?)', [
        ('New laptop', add_months(month, 4), 1800, 'cash', 1),
        ('Trip abroad', add_months(month, 9), 3200, 'mixed', 1),
        ('Used car', add_months(month, 22), 14000, 'portfolio', 0),
    ])

    trip = datetime.date(int(add_months(month, 2)[:4]), int(add_months(month, 2)[5:7]), 10)
    con.executemany('INSERT INTO days_off (name, start_date, end_date) VALUES (?, ?, ?)', [
        ('Summer trip', trip.isoformat(), (trip + datetime.timedelta(days=11)).isoformat()),
        ('Public holiday', f'{add_months(month, 1)}-15', f'{add_months(month, 1)}-15'),
    ])


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('--out', default=str(ROOT / 'data' / 'finance.db'))
    ap.add_argument('--month', default=datetime.date.today().strftime('%Y-%m'), help='current month, YYYY-MM')
    ap.add_argument('--seed', type=int, default=42)
    ap.add_argument('--force', action='store_true', help='replace an existing database')
    args = ap.parse_args()
    out = pathlib.Path(args.out)
    if out.exists():
        if not args.force:
            sys.exit(f'{out} exists; pass --force to replace it')
        out.unlink()
    out.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(out)) as con, con:
        con.execute('PRAGMA foreign_keys = ON')
        build(con, args.month, random.Random(args.seed))
    print(f'demo data written to {out}')


if __name__ == '__main__':
    main()
