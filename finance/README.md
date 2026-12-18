# Finance

An installable web app for logging daily actuals into the finance workbook in Dropbox, with tabs for Dashboard, Add, Budget and Savings.

- **No financial data lives in this repo.** The app signs in to Dropbox on your device and reads and writes the workbook there. Your entries, cached figures and the Dropbox sign-in are kept only in that browser's local storage.
- **Saving** fills the next empty row of the *Actuals Log* tab: Date, Category, Budget Line, Amount, Account, Description and, optionally, Budget month override. Only those cells are edited inside the .xlsx, so formulas, formatting, charts and the other tabs are untouched. Cells that hold a formula (such as Budget month, Owner and Check) are never overwritten. The workbook is flagged so Excel recalculates everything when it is next opened.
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
- **Savings** is read from its *SAVINGS SUMMARY* block. **Income & Cash Flow** is read from its *Total funds available* and *Closing balance (plan)* rows. **Debt Tracker** is read for the debts list.

Libraries in `vendor/`: SheetJS 0.18.5 (Apache-2.0) and JSZip 3.10.1 (MIT).
