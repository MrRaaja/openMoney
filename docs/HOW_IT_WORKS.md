# How the projection is calculated

Everything below is in [`app/static/engine.js`](../app/static/engine.js), mostly in `project()`. The page passes in your
numbers and draws the result. The same functions are tested in [`app/engine.test.js`](../app/engine.test.js).

> [!NOTE]
> This is arithmetic on the assumptions you enter. It is not a forecast and not financial or investment advice.
> Returns are constant every year. There are no market swings, no crashes and no lucky years.

## What goes in

**Holdings** (Settings). Each holding has a balance (you update it on Overview), a type (cash or fund / ETF), an
annual return %, an annual fee % and a "% of deposits" share. The first cash holding in the list is treated as your
everyday account.

**Monthly income** (Income). This is the sum over your jobs. For each job:
- A month's value is the amount received for a fixed salary. For an hourly job it is
  `hours × hourly rate × net ratio`. The net ratio is everything "actually received" divided by `hours × rate` over
  the months where you entered both, so it learns what tax and deductions take. It is 1 if you never entered an
  amount received. (`jobStats`)
- The job's normal month is the average of all its months with data, or of the last 3 such months. You choose this
  under "Income basis" on Overview.
- For each future month, a manual forecast for that month replaces everything. Otherwise an hourly job's normal
  month is multiplied by the share of that month's workdays that are not inside a time-off range; public holidays are
  entered as time off. A fixed salary is not reduced. (`workMonth`)

**Monthly spending** (Expenses). This is the average of the last 3 finished months, or the median of all finished
months. The running month is left out, and so is any month whose note starts with "partial". (`expenseStats`)

**Settings**: inflation % a year, the case spread ±%, the capital-gains tax %, and the horizon (1 to 30 years, on
Overview).

## Month by month

Point 0 is today's balances in the current month. Then, for every month `t = 1 … horizon × 12`:

1. **Returns.** Every holding grows by its monthly rate, `(1 + (return + shift − fee) / 100)^(1/12) − 1`, so the
   annual figure compounds monthly. `shift` is the case spread, and it applies to funds only. Cash keeps its rate.
   A fee entered on cash is subtracted as well.
2. **Inflation.** The factor is `g = (1 + inflation / 100)^(t / 12)`. Everything you type is in today's money, so
   income, spending and planned expenses are multiplied by `g`.
3. **Surplus.** `surplus = (income for that month − spending) × g`. Where it goes depends on "Monthly deposit into funds":
   - **The whole monthly surplus.** A positive surplus is shared among the holdings with a "% of deposits" above 0,
     in proportion to their shares, so the shares are rescaled if they don't add up to 100. Cash holdings can have a
     share too. With no shares set, it all goes to the first cash holding (or to the first holding, if there is no
     cash).
     A negative surplus is taken out like this: from the cash holdings, in list order, down to zero; then from the
     funds, in proportion to their balances; anything still missing comes out of the first cash holding, which can
     then go below zero (the page warns when that happens).
   - **An amount I choose.** `amount × g` goes into the funds by their shares; cash shares are ignored, and with no
     fund shares it goes to the first fund. The rest of the surplus, `surplus − amount × g`, is added to the first
     cash holding, or taken from it if negative.
4. **Moves.** For "What if I move …": in the chosen month, that holding's whole balance goes into the funds by their
   shares.
5. **Planned expenses** (the ones ticked on Overview) that fall in this month: `amount × g` is paid by the rule you chose:
   - **Cash**: from the first cash holding.
   - **Sell from funds**: from the funds in proportion to their balances; anything missing comes from the first cash
     holding.
   - **Cash first, then funds**: the same order as a negative surplus.
6. **Recorded.** The month's total is the sum of all balances. In **Real (today's prices)** mode every value is
   divided by `g`. **Nominal** shows that year's money.

**Cases.** Pessimistic and optimistic run the same months with the funds' return lowered or raised by the spread
every year.

**What if deposits stop in N months.** From month N + 1 there is no surplus in or out. The money only earns returns,
and moves and planned expenses still happen.

## After tax

The after-tax line is what would be left if you sold everything in that month.

- Each fund keeps a cost basis in today's money. Today's balance counts as cost, so gains you already have are not
  taxed in the projection. Every deposit adds `amount / g`. Selling part of a fund lowers its basis by the same share.
- The taxable gain is `balance − basis × g`, summed over the funds. Only the gain above inflation is taxed, and a
  loss in one fund offsets a gain in another. Tax is `tax % × max(0, gain)`.
- Cash is not taxed, and neither is interest.

## The figures under the calculator

- **Total**: the last month's total, for the base, pessimistic and optimistic cases.
- **After tax**: as above, for the base case.
- **Of which deposits**: every month's surplus added up, whether it went into funds or stayed in cash; a month in
  deficit counts as negative.
- **Planned expenses**: the planned amounts paid.
- **Of which returns**: `end − start − deposits + planned expenses`.
- The dashed **No returns (deposits only)** line is `start + deposits so far − planned expenses so far`.
- The green **Actual** dots come from the balance history. For each month, every holding's last recorded balance is
  carried forward and summed (`actualSeries`). There is one dot per month, and only a changed amount is recorded.

## Not included

Raises, changes in hours, new jobs, income tax beyond what your "actually received" amounts show, tax on interest,
trading fees, pensions and benefits, and any year that differs from the assumptions.
