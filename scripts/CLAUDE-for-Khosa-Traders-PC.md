# Briefing for Claude on the Khosa Traders PC

The owner (Adil) is replacing the old "Retail Plus" program with a new app,
"Pets Medic POS", built on his own PC. This PC runs Retail Plus for Khosa
Traders. Its data is in SQL Server: database `Retail_Plus`, server usually
`RPSERVER` (the script also reads the server name from Retail Plus's settings).

## The task here

Take out EVERYTHING Retail Plus holds, with all dates, read-only, so the new
app can carry the full history. Nothing in Retail Plus may change.

1. Run the export. First try it yourself (Windows login, no questions asked):
   `powershell -NoProfile -ExecutionPolicy Bypass -File .\export-retailplus.ps1 -NoPrompt`
   in this folder. Exit code 3 / a line `NEEDS_SQL_LOGIN` means SQL Server wants
   the SQL login: then ask the OWNER to double-click `Export Retail Plus data.cmd`
   himself, type the login in the box that opens, and tell you when the window
   says Done (it ends with "Press any key"). With `-NoPrompt` no zip is made;
   make it with `Compress-Archive` from the folder's files (leave out the .bak).
   The script:
    - takes a COPY_ONLY backup (`.bak`) that does not disturb Retail Plus's own backups;
    - writes EVERY table and view to CSV (all rows, all columns, dates as
      `yyyy-MM-dd HH:mm:ss`) in `Desktop\RetailPlus_Export_<stamp>`;
    - writes `manifest.json` (per table: rows, columns, first/last date of each
      date column, totals of money columns, SHA-256 of the CSV) and
      `export-summary.txt` (the same in plain words);
    - makes `Desktop\RetailPlus_Export_<stamp>.zip` (everything except the .bak).
2. If SQL Server refuses the Windows login, a box asks for the SQL login.
   The OWNER types it. You never type, read out or store it.
3. Check the export and report to the owner:
    - number of tables, how many have rows, any line that says SKIPPED;
    - the biggest tables with their row counts and first/last dates
      (sales, purchases, customer ledger, supplier ledger, stock, expenses);
    - from `export-summary.txt`, the money totals of the sales and ledger tables;
    - the zip's size.
      Ask the owner to compare 2–3 figures with Retail Plus's own reports
      (for example total sales of one month, one customer's balance).
4. Help the owner copy the zip (and the .bak if it fits) to the USB stick.
   The CSV files and manifest.json are what the new app needs.

## Rules (the owner's, not negotiable)

- Read-only. Never write to, repair, shrink or restructure the Retail Plus
  database. Only the script's SELECT queries and its COPY_ONLY backup run.
- Never type the SQL Server password. If a login is needed, the owner types it
  himself in the box the script opens; it is used for that run only and never
  saved, logged or repeated.
- Never read out or repeat passwords or licence keys found in config files
  (for example `Retail Plus.exe.config`), and do not open the Retail Plus user
  or login tables to look at them.
- Never run or extract Retail Plus executables or DLLs. Only read data files.
- Ask before downloading or installing anything on this PC.
- Do not start or stop the SQL Server service or Retail Plus without asking;
  the shop may be using it. Best time to export: after the shop closes.
- Do not edit the script. If it fails, report the exact message to the owner.

The full project (source code, decisions, notes) is on the owner's own PC, not
here. Anything about money rules or the new app's design: ask the owner.
