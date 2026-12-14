"""The database schema. server.py applies it on every start, so everything is IF NOT EXISTS / idempotent."""

SCHEMA = """\
-- openMoney tables.
-- Amounts are in the currency chosen in settings (USD by default). Months are 'YYYY-MM' text, which sorts correctly.

CREATE TABLE IF NOT EXISTS holdings (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('etf', 'cash')),
  security_no TEXT,                           -- optional ticker or fund number, for your own reference
  amount REAL NOT NULL DEFAULT 0,
  annual_fee_pct REAL NOT NULL DEFAULT 0,
  annual_return_pct REAL NOT NULL DEFAULT 0,  -- gross nominal; for cash this is its interest rate
  split_pct REAL NOT NULL DEFAULT 0,          -- share of the monthly surplus
  note TEXT
);

-- Every change to a holding's amount. Written by the triggers, so no code path can skip it.
CREATE TABLE IF NOT EXISTS holding_history (
  id INTEGER PRIMARY KEY,
  holding_id INTEGER NOT NULL REFERENCES holdings(id) ON DELETE CASCADE,
  amount REAL NOT NULL,
  recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE TRIGGER IF NOT EXISTS holding_insert AFTER INSERT ON holdings
WHEN NEW.amount != 0 BEGIN
  INSERT INTO holding_history (holding_id, amount) VALUES (NEW.id, NEW.amount);
END;
CREATE TRIGGER IF NOT EXISTS holding_update AFTER UPDATE OF amount ON holdings
WHEN NEW.amount IS NOT OLD.amount BEGIN
  INSERT INTO holding_history (holding_id, amount) VALUES (NEW.id, NEW.amount);
END;

CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  pay_type TEXT NOT NULL CHECK (pay_type IN ('hourly', 'global')),
  hourly_rate REAL,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS job_months (
  id INTEGER PRIMARY KEY,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  month TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]'),
  hours_worked REAL,
  amount_received REAL,
  UNIQUE (job_id, month)
);

-- A known-in-advance amount for one job in one month; replaces the forecast for that month.
CREATE TABLE IF NOT EXISTS income_overrides (
  id INTEGER PRIMARY KEY,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  month TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]'),
  amount REAL NOT NULL,
  UNIQUE (job_id, month)
);

-- Time off: vacations and public holidays alike. Hourly income is scaled by the workdays left in each month.
CREATE TABLE IF NOT EXISTS days_off (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  start_date TEXT NOT NULL CHECK (start_date GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  end_date TEXT NOT NULL CHECK (end_date GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  CHECK (end_date >= start_date)
);

CREATE TABLE IF NOT EXISTS expense_months (
  id INTEGER PRIMARY KEY,
  month TEXT NOT NULL UNIQUE CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]'),
  total_amount REAL NOT NULL,
  note TEXT                                   -- a note starting with "partial" keeps the month out of the averages
);

CREATE TABLE IF NOT EXISTS planned_expenses (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  target_month TEXT NOT NULL CHECK (target_month GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]'),
  amount REAL NOT NULL,                       -- in today's money
  funding TEXT NOT NULL CHECK (funding IN ('cash', 'portfolio', 'mixed')),
  enabled INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

INSERT OR IGNORE INTO settings (key, value) VALUES
  ('currency', 'USD'),
  ('locale', 'en-US'),
  ('workweek', 'mon-fri'),
  ('inflation_pct', '2.5'),
  ('scenario_spread_pct', '3'),
  ('expense_basis', 'avg3'),
  ('horizon_years', '10'),
  ('value_mode', 'nominal'),
  ('income_basis', 'all'),
  ('deposit_mode', 'auto'),
  ('deposit_amount', '500'),
  ('capital_gains_tax_pct', '15'),
  ('birth_date', '');
"""
