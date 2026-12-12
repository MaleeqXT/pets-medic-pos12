# SETUP — install Claude Code and start the build

Follow this top to bottom on the Windows PC. Copy-paste each command.
If a step says "paste this to Claude Code", that means type it at the `claude` prompt.

---

## 0. Before you start

- You need a **Claude Pro, Max, Team, or Enterprise** plan to use Claude Code. (The free
  plan does not include it.) You will log in through the browser the first time.
- This PC should be **online** while you build. Once the app is built and installed, it
  runs fully offline.

---

## 1. Install Node.js 22+ (needed to build the app)

1. Open **https://nodejs.org** in a browser.
2. Download the **LTS** installer for Windows and run it (accept defaults).
3. Open a new **PowerShell** window and confirm:

```powershell
node --version
npm --version
```

`node --version` should print **v22** or higher.

---

## 2. Install Git for Windows (recommended)

Download and install from **https://git-scm.com/downloads/win** (accept defaults).
This lets Claude Code use the Bash tool and track changes to your code.

Confirm in a new PowerShell window:

```powershell
git --version
```

---

## 3. Install Claude Code

In **PowerShell**, run:

```powershell
irm https://claude.ai/install.ps1 | iex
```

The command shows no progress while it downloads. When it finishes, **open a new
PowerShell window** and check:

```powershell
claude --version
```

It should print a version number (e.g. `2.1.x (Claude Code)`). If PowerShell says
`claude` is not recognized, close and reopen PowerShell; if it still fails, see
https://code.claude.com/docs/en/troubleshoot-install .

---

## 4. Open the project folder and start Claude Code

The handover files (`CLAUDE.md`, `HANDOVER.md`, `SETUP.md`) are in:

```
C:\Users\X\Documents\Pets Medic and Khosa Traders\app-build
```

In PowerShell, go there and launch Claude Code:

```powershell
cd "C:\Users\X\Documents\Pets Medic and Khosa Traders\app-build"
claude
```

The first time, it opens a browser to log in. After that you get an interactive
`claude` prompt in the terminal. It automatically reads `CLAUDE.md`.

---

## 5. First prompts to give Claude Code

Paste these one at a time. Wait for each to finish before the next.

**Prompt 1 — orient and scaffold:**
```
Read CLAUDE.md, HANDOVER.md, and SETUP.md in this folder. Then scaffold an Electron +
better-sqlite3 desktop app in this folder: package.json, electron main process with a
contextBridge/IPC data API exposed as window.db, an empty renderer window, and
electron-builder configured for a Windows NSIS installer. Use Node 22. Install the
dependencies and get `npm start` to open a blank window. Do not build any features yet —
just the working shell. Explain what you created when done.
```

**Prompt 2 — database schema:**
```
Create the SQLite schema exactly as described in CLAUDE.md ("Data model"), with a
migrations file that creates all tables on first run, stored in the Electron userData
folder. Add a single money-mutation helper that writes the business row(s) and the
balanced double-entry ledger rows in ONE sqlite transaction. Then write a headless
reconciliation test that seeds a few sales/purchases/expenses and asserts
Assets = Liabilities + Capital + Retained Earnings to within 1 PKR. Run the test and
show me it passes.
```

**Prompt 3 — bring in the existing UI:**
```
I will give you the existing single-file HTML/JS prototype of this app. Port its UI into
the renderer and replace its localStorage "Store" layer with calls to window.db (SQLite),
preserving every screen, the keyboard sale flow, the saved-entry list, the red
append-only reversals, credit-requires-a-named-customer, and the recovery list. Keep
Counter mode free of any cost/markup/profit. Ask me before changing any accounting logic.
```
*(Then paste the prototype HTML, or save it into the folder as `prototype.html` and tell
Claude Code to read it.)* The port is done; the prototype was removed on 2026-12-10 (it is in the git history,
first commits, as `old/prototype.html`).

**Prompt 4 — products + opening balances:**
```
Build the product import from the Excel template (columns listed in HANDOVER.md), and an
opening-balance setup screen that sets opening cash, inventory, and party balances at a
cut-off date. I will provide product names.xls and the latest monthly report figures.
```

Continue with reports, exception checks, backup, and packaging — in the build order at
the end of HANDOVER.md.

---

## 6. Everyday commands (inside the project folder)

```powershell
npm install        # install/refresh dependencies
npm start          # run the app in development
npm run build:win  # build the Windows installer into dist\
```

### Web version (any browser: Chrome, Edge, Firefox, Safari; PC, tablet, phone)

```powershell
npm run web        # the real books on this PC, opens http://localhost:5180 in Chrome
npm run web:dev    # practice books (thrown away on stop), http://localhost:5190, restarts on code changes
npm run web:lan    # also for phones / tablets on the same Wi-Fi: open the link with ?key=… it prints
```

Or double-click `Open in browser.cmd`. Stop with Ctrl+C in that window (the books are backed up
and closed properly). Opening `src\renderer\index.html` straight from the folder does NOT work:
the screens get their data from this server (or, in the desktop app, from Electron).
There is no separate build step: the web version runs the same source files.

(The exact script names depend on what Claude Code sets up in `package.json`; ask it to
confirm them after Prompt 1.)

### Laravel and branches in phpMyAdmin

Laravel 13 requires PHP 8.3 or later, Composer, and the `pdo_mysql` and `pdo_sqlite` PHP
extensions. From the project root, initialize the Laravel app on a fresh checkout.

```powershell
composer install
if (!(Test-Path .env)) {
  Copy-Item .env.example .env
  php artisan key:generate
}
if (!(Test-Path database/database.sqlite)) { New-Item database/database.sqlite -ItemType File }
php artisan migrate --database=sqlite
```

Import `scripts/branch-mysql.sql` on MySQL to create `pets_medic_pos.branches`. Give the Laravel
MySQL account `SELECT`, `INSERT`, `UPDATE`, and `DELETE` permissions on that table. In
`.env`, set the MySQL connection values, a random `POS_BRANCH_TOKEN`, and the absolute
`POS_SQLITE_PATH` for the POS database. The default Windows POS database is
`%APPDATA%\Pets Medic POS\petsmedic.sqlite`. Write the path with forward slashes and enclose it
in quotes because the folder name contains spaces.

If the MySQL account requires TLS, set `MYSQL_ATTR_SSL_CA` to the server's CA certificate.
Wamp's bundled MySQL certificate may lack the loopback hostname. For that local connection,
`MYSQL_ATTR_SSL_VERIFY_SERVER_CERT=false` allows TLS with the bundled certificate.

For `npm run web`, create `branch-mysql.json` in the project root with these fields.

```json
{
  "laravelUrl": "http://127.0.0.1:8000",
  "laravelToken": "the same value as POS_BRANCH_TOKEN"
}
```

From the project root, run `php artisan serve` or `npm run laravel`. Open
<http://127.0.0.1:8000> to enter practice mode. Laravel starts the POS practice server on port
5190 when it is needed. Run `npm run web` in a separate terminal when you want to use the real
books at <http://127.0.0.1:5180>. Check Laravel at <http://127.0.0.1:8000/up> and open the
`branches` table in phpMyAdmin to see branch additions,
edits, and deletions. The POS saves locally and retries sync if Laravel or MySQL is unavailable.
Practice mode uses a temporary SQLite database and skips branch synchronization.

The browser uses Laravel Fortify with a username and password. After migrations, create the
first web account with `php artisan pos:user admin`. The command prompts for a password and
links the login to the existing seeded POS owner (ID 2). For a different staff account, pass its
POS `users.id` with `--pos-user`. Use `--reset` to set a new web password. The first account is an
Admin; add everyone else in the app under Admin, **User management**. After an update, run
`php artisan migrate` and restart both servers. Keep Laravel running
while using `npm run web`. The Admin home opens on Day book and the green **POS** button opens
Sale. The Electron desktop app uses the existing locally stored PIN.

For the desktop app or `--data`, place `branch-mysql.json` next to the matching SQLite database
and point Laravel's `POS_SQLITE_PATH` at that database. A config next to the database takes
precedence over the project-root file. Existing direct MySQL configs using `host`, `port`, `user`,
`password`, and `database` still work. A direct MySQL config may include the server's trusted RSA
public key in PEM format as `serverPublicKey`.

---

## 7. Tips while working with Claude Code

- Keep sessions in this folder so `CLAUDE.md` is always loaded.
- After any change to money/accounting code, tell it: **"run the reconciliation test."**
- If something breaks, paste the error back to Claude Code — don't fix blind.
- Commit often once Git is set up: ask Claude Code to "commit this with a clear message."
- Back up the SQLite data file before any import. Never edit money records by hand.
