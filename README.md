# openMoney

A small, self-hosted personal finance planner. Record what you earn, what you spend and what you hold, and see where
it leads: a month-by-month projection of your net worth with inflation, fees, taxes, planned purchases and
"what if" scenarios.

![openMoney's Overview tab with made-up demo numbers](docs/screenshots/overview-light.png)

New here? [docs/TUTORIAL.md](docs/TUTORIAL.md) walks through a first run (with more screenshots), and
[docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md) explains how the projection is calculated.

It runs on your own machine. One Python file serves the page and a small JSON API over a single SQLite file. It uses
no accounts and no cloud service, and the server makes no network calls.

> [!NOTE]
> The projections are arithmetic on the assumptions you enter. They are not a forecast and not investment advice.

## What it does

- **Overview**: net worth, typical income, spending and monthly surplus. A projection chart over 1–30 years with
  pessimistic and optimistic cases, before and after capital-gains tax, nominal or in today's prices, and your actual
  history drawn on top of the projection.
- **Calculator**: deposit the whole surplus or a fixed amount, see what happens if deposits stop in N months, or move
  a savings balance into your funds and compare the results.
- **Income**: hourly and fixed-salary jobs. The next paycheck is estimated from recent months. Hourly pay learns the
  gap between hours × rate and what actually arrives, and drops for time off and public holidays. Manual overrides
  are available for known months.
- **Expenses**: monthly totals, an average or median as the basis, outlier highlighting, and planned large expenses
  paid from cash, funds or both.
- **Settings**: holdings with return, fee and deposit split. Also inflation, the spread between cases, tax rate,
  currency (any ISO 4217 code, USD by default), number format, and a Monday–Friday or Sunday–Thursday workweek.
- **Pip**, a small helper at the top of each tab, sums up your own numbers in plain sentences ("Spending was $2,410,
  in line with recent months."). Pip observes and does not give advice.
- Light and dark mode. Daily SQLite backups (the newest 30 are kept).

## Quick start

Requirements: Python 3.10 or newer. Nothing to install.

```sh
python tools/make_demo_data.py      # optional: a database full of made-up demo numbers (USD)
python app/server.py                # then open http://localhost:8000
```

Your data lives in `data/finance.db`. Set `DATA_DIR` to keep it elsewhere, and `HOST` / `PORT` to change where the
server listens, and `ALLOWED_HOSTS` if you open it under a name other than localhost (see SECURITY.md). Start without the demo script to begin with an empty planner, and enter your holdings on
**Settings** first.

### Docker

`deploy/` has a Compose file (the Python server plus Caddy as a reverse proxy) bound to this machine only:

```sh
cd deploy && docker compose up -d   # then open http://localhost:8090
```

With Compose the database is `deploy/data/finance.db` (not `data/finance.db`), and it starts empty. To try it with
the demo numbers, run `python tools/make_demo_data.py --out deploy/data/finance.db` from the repository folder
before the first start.

## Security

There is no login. Anyone who can reach the port can read and change your data. Keep it on your own machine, or
read [SECURITY.md](SECURITY.md) before exposing it to a network.

## Tests

```sh
python -m unittest discover -s app -p "*_test.py"   # API and demo-data tests
node app/engine.test.js                            # the projection maths
```

## How it is built

- `app/server.py`: standard-library HTTP server and JSON API.
- `app/schema.py`: the tables (SQL), applied on every start. Balance changes are logged by triggers.
- `app/static/engine.js`: all the money maths as pure functions, shared by the page and the tests.
- `app/static/app.js` and `index.html`: the page, with no build step.
- `tools/make_demo_data.py`: the seeded demo-data generator.

## Third-party code

`app/static/vendor/chart.umd.min.js` is [Chart.js](https://www.chartjs.org) 4.5.0, MIT licence, copied unchanged
from the npm package (licence text in `app/static/vendor/chart.js-LICENSE.md`). It is served locally, so the page
loads nothing from other sites.

## Licence

MIT. See [LICENSE](LICENSE).
