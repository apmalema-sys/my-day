# Finance

An installable web app for logging daily actuals into the finance workbook in Dropbox, with tabs for Dashboard, Add, Budget and Savings.

- **No financial data lives in this repo.** The app signs in to Dropbox on your device and reads and writes the workbook there. Your entries, cached figures and the Dropbox sign-in are kept only in that browser's local storage.
- **Saving** fills the next empty row of the *Actuals Log* tab: Date, Category, Budget Line, Amount, Account, Description and, optionally, Budget month override. Only those cells are edited inside the .xlsx, so formulas, formatting, charts and the other tabs are untouched. Cells that hold a formula (such as Budget month, Owner and Check) are never overwritten. The workbook is flagged so Excel recalculates everything when it is next opened.
- **Cash tab** (writes single cells, one value per month column):
  - *Account balances* fills the *Income & Cash Flow* rows that start with "Month-end balance - …". Update it any day; each update replaces that month's value, so the last one you enter is the month-end balance.
  - *Timiza Funds* fills the ACTUAL section of the *Savings* tab. The statement balance replaces the month's value. Deposits and withdrawals are added to the month's total.
  - *Income* fills *Actual new inflows received* and *Wazo Saccos interest credited (actual)*, which are added to the month's total. It also sets *Other income* and *Loan inflow* in the plan, replacing those values.
  - Tick "Replace the totals instead of adding" to overwrite a total instead of adding to it. A month whose cell is a formula in Excel can't be edited in the app.
- **Income Log** (when the workbook has the *Income Log* tab): the Cash tab logs each income as a row, with Date, Type (Salary / Loan / Other income), Source, Amount, Account, Description and Budget month override. *Actual new inflows received* on *Income & Cash Flow* is the month's total of this log, so log all income, salary included. Until a month's first entry, Excel uses the planned inflows.
- **Transfers** (when the workbook has the *Transfers* tab): the Cash tab logs money that is moved, not spent, as a row with Date, From, To, Amount and Description: to or from savings, between accounts, money lent and money paid back. Transfers are never spending or income. Lending is From a cash account, To "Loan to <name>"; a payback is the reverse. A new person is added to the tab's account list in the next free row. Still owed = opening owed + lent - paid back, shown on the Cash and Savings tabs with the month's expected paybacks. Timiza deposits and withdrawals are formulas fed by this log, so the app no longer writes them. A move from cash to an account that has a budget line is refused: log it under Add. Transfer rows are changed or deleted in Excel.
- **Cash check.** Under the account balances: the workbook's computed closing balance with transfers in or out of cash and the two timing rows (paid or received in another month), as last calculated in Excel.
- **Edit or delete.** Tap any recent entry (Add tab) or income entry (Cash tab) to change or delete it. A change rewrites that row's input cells; a delete clears them and leaves an empty row until the next rebuild. If the row changed in Excel since the app loaded it, the edit is not saved.
- **Quick add.** The Add tab shows your most-used budget lines of the last 90 days; one tap fills category, line and account.
- **Budget periods.** The Budget tab switches between a single month and the workbook's report periods (stub, Q1–Q4, H1, H2, FY).
- **Reminder.** The Dashboard shows a note when nothing has been logged since before yesterday. *Nothing spent* hides it for the day.
- **Month-end forecast.** For the current month: projected spend if every line ends at its plan (or what is already spent, if more), projected closing balance, planned items still to pay and the day-to-day budget left per day.
- **Plan or real.** Month chips with a green dot have logged spending. The Dashboard shows whether spending, income and balances are entered, or says the month is still a plan.
- **Category trends.** Open a category on the Budget tab to see plan vs actual for every month.
- **Home Construction project.** Spent vs the whole plan, by line, against what was planned by now, plus the next stage payments.
- **Search and filters.** Search entries by line, payee, account, date or amount; filter by this month, last month, spending or income. Shows the total of the matches.
- **Safe saves.** Each save uploads only if the file is unchanged since it was read. If it changed, the app re-reads it and tries again, so it never overwrites your edits.
- **Offline.** If Dropbox can't be reached, entries wait on the device and sync automatically when you're back online.
- **Live figures.** Dashboard and Budget figures are computed live from *Budget Plan* and *Actuals Log*. Funds available, closing balance and savings balances are read from the workbook as Excel last calculated them.

## One-time setup

1. Go to dropbox.com/developers/apps and choose **Create app**, then **Scoped access** and **Full Dropbox**.
2. On the **Permissions** tab, tick `files.metadata.read`, `files.content.read` and `files.content.write`, then click **Submit**.
3. On the **Settings** tab, add the app's URL (for example `https://<user>.github.io/my-day/finance/`) under **OAuth 2 Redirect URIs**.
4. Open the app and go to **Settings**. Paste the **App key**, tap **Connect Dropbox**, then find and choose the workbook.
5. In Safari, tap **Share** and then **Add to Home Screen**.

## Workbook expectations

Sheets and columns are found by their names and header text, so moving them around in Excel is fine:

- **Budget Plan** needs *Category*, *Budget Line* and *Owner* columns, plus one column per month (e.g. `Dec-26`).
- **Actuals Log** needs *Date*, *Category*, *Budget Line*, *Amount*, *Account*, *Description*, *Budget month*, *Owner* and *Budget month override*, with pre-formatted input rows below the data.
- **Setup** needs *Category* / *Class*, *Owners* and *Channels* lists.
- **Savings** is read from its *SAVINGS SUMMARY* block. **Income & Cash Flow** is read from its row labels (*Total funds available*, *Closing balance (plan)*, *Closing balance (actual)*, *Transfers in / out of cash (net)* and others), never by row number. **Transfers** needs *Date*, *From*, *To*, *Amount* and *Description*, plus the *Account / pot / person* list with *Type* and *Opening owed*. **Debt Tracker** is read for the debts list.

Libraries in `vendor/`: SheetJS 0.18.5 (Apache-2.0) and JSZip 3.10.1 (MIT).

## Update of 1-Jan-2027 (v=16)

- **Add** has three modes: Spend, Income, Transfer. The income and transfer forms moved here from the Cash tab.
- **Cash** is made of folding sections (balances, income, transfers, Timiza, income plan). Each header shows its main figure. Help text sits behind "What is this?".
- **Dashboard** shows a cash check card (bank balances against the computed closing balance) and a "Coming up" list (expected paybacks, transfers from and to savings, large project payments).
- **Money lent**: a "Paid back" button next to each person fills the transfer form.
- **Transfers rows already in Excel** can be changed or deleted from the app (tap the row). A deleted row is cleared and stays as an empty row.
