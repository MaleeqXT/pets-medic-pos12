# Pets Medic POS on Hostinger shared hosting (online sync + Claude)

Shared hosting runs PHP and MySQL only, no Node. So the POS screens keep running on each shop PC
(offline-first). The hosted site does two things:

1. **Receives the books** from every shop PC whenever it has internet (`/v1/push`, the same
   protocol as `server/sync-server.js`). Each branch is kept as one SQLite copy in
   `storage/app/pos-branches/<CODE>.sqlite` (`App\Support\BranchStore`).
2. **The Claude connector** at `/mcp` (`routes/ai.php`, `app/Mcp`): Claude signs in with a web
   login of this site (OAuth via Passport) and can only **read**: ledgers, balances, sales and
   profit, day entries, stock. It sees both businesses and every branch, each kept apart, so only
   the **Admin** login can connect it.

3. **A page for the phone** at `/pos/open` (sign in first): today / this week / this month for each
   business, each branch apart with an "All branches" total: sale, profit, returns, expenses, online
   and cash received, what customers owe, and when each branch last sent (`App\Support\HostedDashboard`).
   Each login sees only its own business and branches; a cashier sees no money figures.

Nothing is posted on the site; entries are made at the shops.

## 1. Put the site up (once)

Needs SSH access (hPanel → Advanced → SSH Access; check your plan has it) and PHP 8.4 (hPanel → Advanced → PHP Configuration).

```bash
# hPanel → Advanced → SSH Access, then on the server:
cd ~/domains/<your-domain>
git clone <the repository> pos          # or upload the project folder by File Manager
cd pos
composer install --no-dev --optimize-autoloader
cp .env.example .env
```

Edit `.env` (File Manager or `nano .env`):

```
APP_ENV=production
APP_DEBUG=false
APP_URL=https://<your-domain>
APP_TIMEZONE=Asia/Karachi
DB_CONNECTION=mysql
DB_HOST=localhost
DB_DATABASE=<database made in hPanel → Databases → MySQL>
DB_USERNAME=<its user>
DB_PASSWORD=<its password>
SESSION_DRIVER=file
CACHE_STORE=file
POS_HOSTED=true
POS_PRACTICE=false
```

```bash
php artisan key:generate
php artisan migrate --force
php artisan passport:keys
php artisan config:cache
chmod -R 775 storage bootstrap/cache
# point the domain at Laravel's public folder:
cd ~/domains/<your-domain> && mv public_html public_html_old && ln -s pos/public public_html
```

hPanel → Security → SSL: turn on the free certificate and **Force HTTPS** (the shops refuse plain http).

Do not run `php artisan route:cache` (some routes are closures).

## 2. The owner's login

```bash
php artisan pos:user admin          # asks for a password (at least 12 characters), typed by the owner
```

Only this Admin login can connect Claude. Other people (manager, cashier) keep their own logins for
the POS, where they see only the branches given to them.

## 3. A key for each shop PC

```bash
php artisan pos:sync-key ST     # Satellite Town
php artisan pos:sync-key QR     # Queens Road
php artisan pos:sync-key BH     # Bhalwal
php artisan pos:sync-key KT     # Khosa Traders
php artisan pos:sync-key --list # who sent last, and when
```

Each key is shown once. On that shop PC: **Settings → This PC → Online sync** → address
`https://<your-domain>`, tick **This PC sends**, paste the key, Save, then **Send and fetch now**.
Leave "Receive the other branches" off (the site does not hand books out).

A PC with no internet keeps working and sends everything when the internet is back. Signing in at
`https://<your-domain>` shows each branch and when it last sent.

## 4. Connect Claude

claude.ai → **Settings → Connectors → Add custom connector**:

- Name: `Pets Medic POS`
- URL: `https://<your-domain>/mcp`

Click **Connect**, sign in with the login from step 2 and press **Allow**. Then ask, for example:
"Hamza Farm ka ledger dikhao", "who owes us more than 50,000", "December sale and profit of
Satellite Town", "aaj Bhalwal ki entries".

The sign-in lasts 8 hours and Claude renews it by itself; after 30 days without use it asks
again. To cut Claude off: switch the login off in Users & roles (refused at once).

## What is not on the site

- The old Retail Plus history (it stays on the PC that read it).
- Entries made at a shop after its last send.
- Anything for other logins: Claude refuses every login except Admin.
