# First run

A walk through openMoney: first with made-up demo numbers, then with your own. Every amount you type is in today's
money. [HOW_IT_WORKS.md](HOW_IT_WORKS.md) explains how the projection uses it.

## 1. Look around with demo data

```sh
python tools/make_demo_data.py      # writes data/finance.db with 18 months of made-up numbers (USD)
python app/server.py                # open http://localhost:8000
```

The demo is a fictional person with two jobs, two cash accounts and two index funds. Click through the four tabs.
Pip, the small helper at the top of each tab, sums up the numbers in plain sentences. Click Pip to skip or replay.

![Overview with demo data](screenshots/overview-light.png)

When you are done, stop the server (Ctrl+C) and delete `data/finance.db`. The next start creates an empty one.
`python tools/make_demo_data.py --force` rebuilds the demo instead.

## 2. Start with your own numbers

### Settings
1. Under **General assumptions**, set your currency (an ISO code such as USD, EUR or GBP), the number format (en-US, en-GB,
   de-DE...), your workweek, inflation, the case spread and your capital-gains tax rate. The birth date is
   optional; if you set it, the chart shows ages. Click **Save**.
2. Under **New holding**, add what you own:
   - Your everyday account first, as **Cash**. The first cash holding in the list is treated as the everyday account.
   - Savings accounts as **Cash**, with their interest rate as the annual return.
   - Funds as **Fund / ETF**, with the return you assume, the fund's annual fee, and the share of each month's
     deposit it should get. The shares should add up to 100%; the page shows the sum.

![Settings](screenshots/settings-light.png)

### Overview: balances
Under **Update balances**, enter each holding's current amount and click **Update**. Every change is kept, and the
history draws the green "Actual" dots on the chart. Update whenever you check your accounts, for example once a month.

### Income
1. Under **New job**, add each source of income: **Hourly** with its rate, or **Fixed monthly**.
2. For each finished month, enter the hours and what actually reached your account, or the amount received for a
   fixed salary. Once both are entered, hourly forecasts learn the gap between hours × rate and what you really get.
3. Under **Time off and public holidays**, add date ranges. Hourly forecasts drop for those workdays; a fixed salary
   does not. **The next six months** shows the effect.
4. If you already know a month will be different, add a **Manual forecast for a month**.

![Income](screenshots/income-light.png)

### Expenses
1. Under **Spending by month**, enter one total per month, for example from your bank or card statements. A month
   whose statement has not arrived yet can have a note starting with "partial", which keeps it out of the averages.
2. Choose what the projection uses: the **average of the last 3 finished months** or the **median of all months**.
   The median is less affected by one unusual month.
3. Under **Planned large expenses**, add known big costs (a laptop, a trip) with the month, the amount, and how they
   are paid: from cash, by selling funds, or cash first and then funds.

![Expenses](screenshots/expenses-light.png)

## 3. Read the chart

![Projection chart](screenshots/projection.png)

- **Total** (blue): everything you hold, month by month, in the base case.
- **After tax** (orange): what would be left if you sold everything that month and paid capital-gains tax on the
  fund gains.
- The shaded band runs from the **pessimistic** to the **optimistic** case: the funds' return lowered or raised by
  the case spread, every year.
- **No returns (deposits only)** (dashed): your starting balance plus what you put in. The gap above it is returns.
- **Actual** (green dots): your recorded balances.
- **Planned expense** (triangles): when a planned expense is paid.

The figures above the chart give the end total (with the two cases), the after-tax value, and how much of it is
deposits and how much is returns. **What is this based on?** under the chart lists every assumption in use.

## 4. Ask "what if"

All of these are on Overview, and the chart updates as you change them:

- **Horizon**: 1 to 30 years.
- **Values**: **Nominal** (that year's money) or **Real** (today's prices, after inflation).
- **Income basis**: the average of all months or of the last 3.
- **Monthly deposit into funds**: the whole monthly surplus, or a fixed amount, with the rest staying in cash.
- **What if deposits stop in N months**: shows what the money grows to on returns alone.
- **What if I move …**: for each cash account with a balance other than the everyday one, moves its balance into the funds in a
  month you pick, and shows the difference before and after tax.
- **Planned expenses in the projection**: tick or untick each one; the table shows its effect on the end total.

## 5. Backups

While the server runs, it saves one copy of the database per day in `data/backups/finance-YYYY-MM-DD.db` and keeps
the newest 30. To restore one, stop the server, copy the backup over `data/finance.db` and start the server again.
To keep copies somewhere else, back up the whole `data/` folder (or your `DATA_DIR`) with whatever you already use.

## 6. With Docker

`cd deploy && docker compose up -d` serves the app at http://localhost:8090. Its database is
`deploy/data/finance.db`, not `data/finance.db`, and it starts empty. For the demo, run
`python tools/make_demo_data.py --out deploy/data/finance.db` from the repository folder before the first start.

> [!NOTE]
> The projection is arithmetic on your own assumptions, not a forecast and not financial advice.
