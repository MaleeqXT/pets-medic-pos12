# Pets Medic online: shops work offline, the dashboard is online

```
 Satellite Town PC   Queens Road PC   Bhalwal PC   Khosa Traders PC
 (the web app runs ON each PC: works with no internet, books saved on the PC)
        │                 │               │               │
        └─── internet back → each PC sends what it saved, within ~10 seconds ───┘
                                     │
                                     ▼
              ONE server on the internet: https://pos.yourname.com
              ├─ sync server   keeps a copy of every branch      (127.0.0.1:8787)
              ├─ head office   the dashboard of every branch     (127.0.0.1:5180)
              ├─ Laravel       sign-in, users, roles             (php-fpm)
              └─ MySQL         every branch's tables (phpMyAdmin, a copy only)
                                     │
                                     ▼
              The owner opens https://pos.yourname.com on the phone, anywhere
```

- **Shops never depend on the internet.** Every sale, OPD visit and expense is saved on the shop PC
  first. With no internet the shop works normally; when the internet is back the PC sends everything
  it missed, once, with no duplicates (`src/db/sync.js`).
- **The dashboard updates by itself**: the head office fetches every 30 seconds; Day book and
  Branches & group redraw when new entries arrive.
- **The head office makes no entries** (`--head-office`): it has no counter and refuses postings. It
  shows Reports (all branches or one), Day book (every branch, every entry) and Branches & group.
- The server only stores copies; it never changes a shop's books. If it is lost, the shops send
  everything again.

You need: a **VPS** (not "shared hosting"/cPanel) with Ubuntu 24.04, 2 GB RAM, 20 GB disk; and a
**domain**. Renting them is done by you. Commands below are typed on the server (log in with SSH:
`ssh root@<server IP>`). Replace `pos.yourname.com` with your address everywhere.

---

## Part 1 — the address

In the domain seller's panel → DNS: add a record **A**, name `pos`, value = the server's IP address.
After 10–30 minutes `pos.yourname.com` reaches the server.

## Part 2 — install the programs (once)

```bash
apt update && apt upgrade -y
apt install -y curl git unzip build-essential mysql-server caddy \
  php8.4-fpm php8.4-cli php8.4-mysql php8.4-sqlite3 php8.4-mbstring php8.4-xml php8.4-curl php8.4-zip php8.4-bcmath
curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt install -y nodejs
curl -sS https://getcomposer.org/installer | php -- --install-dir=/usr/local/bin --filename=composer
adduser --disabled-password --gecos "" pets          # the programs run as this user, not root
```

(If `php8.4` is not found: `add-apt-repository ppa:ondrej/php -y && apt update`, then the line again.)

## Part 3 — copy the project to the server

Copy the whole project folder to `/opt/pets-medic` (WinSCP, or `git clone` of your repository),
**without** `node_modules`, `vendor` and `dist`. Then:

```bash
mkdir -p /opt/pets-medic-data && chown -R pets:pets /opt/pets-medic /opt/pets-medic-data
cd /opt/pets-medic
sudo -u pets npm install --omit=dev
sudo -u pets composer install --no-dev --optimize-autoloader
cd server && sudo -u pets npm install --omit=dev
```

## Part 4 — the sync server and its keys

```bash
cd /opt/pets-medic/server && sudo -u pets node sync-server.js init ST QR BH KT
```

It prints one **Admin key** and one key per branch, **once**. Write them in a private notebook.
(Lost or leaked a key? Delete `server/data/config.json`, run `init` again, type the new keys on every PC.)

## Part 5 — Laravel and MySQL

```bash
mysql -e "CREATE DATABASE pets_medic_pos CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
          CREATE USER 'pets'@'localhost' IDENTIFIED BY 'TYPE-A-LONG-PASSWORD';
          GRANT ALL ON pets_medic_pos.* TO 'pets'@'localhost';"
cd /opt/pets-medic && sudo -u pets cp .env.example .env && sudo -u pets php artisan key:generate
openssl rand -hex 24        # a token: use it below as POS_BRANCH_TOKEN and as laravelToken
```

Edit `/opt/pets-medic/.env` (e.g. `nano .env`) and set:

```
APP_ENV=production
APP_DEBUG=false
APP_URL=https://pos.yourname.com
DB_CONNECTION=mysql
DB_DATABASE=pets_medic_pos
DB_USERNAME=pets
DB_PASSWORD=TYPE-A-LONG-PASSWORD
SESSION_SECURE_COOKIE=true
POS_PUBLIC_URL=https://pos.yourname.com
POS_SQLITE_PATH=/opt/pets-medic-data/petsmedic.sqlite
POS_BRANCH_TOKEN=<the token>
POS_PRACTICE=false
```

Tell the head office where Laravel is, for the MySQL copy of every branch:

```bash
echo '{"laravelUrl":"http://127.0.0.1:8000","laravelToken":"<the token>"}' > /opt/pets-medic-data/branch-mysql.json
chown pets:pets /opt/pets-medic-data/branch-mysql.json && chmod 600 /opt/pets-medic-data/branch-mysql.json
cd /opt/pets-medic && sudo -u pets php artisan migrate --force && sudo -u pets php artisan config:cache
sudo -u pets php artisan pos:user admin --role=Admin    # the owner's login; you type the password
```

PHP must run as `pets`: in `/etc/php/8.4/fpm/pool.d/www.conf` set `user = pets` and `group = pets`,
then `systemctl restart php8.4-fpm`.

## Part 6 — keep everything running (systemd)

```bash
cat > /etc/systemd/system/pm-sync.service <<'EOF'
[Unit]
Description=Pets Medic sync server
After=network.target
[Service]
User=pets
WorkingDirectory=/opt/pets-medic/server
ExecStart=/usr/bin/node sync-server.js
Restart=always
[Install]
WantedBy=multi-user.target
EOF

cat > /etc/systemd/system/pm-dashboard.service <<'EOF'
[Unit]
Description=Pets Medic online dashboard (head office)
After=network.target pm-sync.service
[Service]
User=pets
WorkingDirectory=/opt/pets-medic
Environment=POS_LARAVEL_URL=http://127.0.0.1:8000
Environment=POS_PUBLIC_URL=https://pos.yourname.com
ExecStart=/usr/bin/node src/web/server.js --head-office --data /opt/pets-medic-data --port 5180
Restart=always
[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload && systemctl enable --now pm-sync pm-dashboard
```

## Part 7 — https with Caddy (free certificate, renews itself)

`/etc/caddy/Caddyfile`:

```
pos.yourname.com {
	# the branches send here
	handle /v1/* {
		reverse_proxy 127.0.0.1:8787
	}
	# the dashboard (head office)
	@dashboard path /web/* /src/* /node_modules/* /favicon.ico
	handle @dashboard {
		reverse_proxy 127.0.0.1:5180
	}
	# sign-in, users and roles (Laravel)
	handle {
		root * /opt/pets-medic/public
		php_fastcgi unix//run/php/php8.4-fpm.sock
		file_server
	}
}

# Laravel for the dashboard itself, on this server only
http://127.0.0.1:8000 {
	bind 127.0.0.1
	root * /opt/pets-medic/public
	php_fastcgi unix//run/php/php8.4-fpm.sock
	file_server
}
```

```bash
systemctl reload caddy
```

Check in any browser: `https://pos.yourname.com/v1/health` shows `{"ok":true,…}`, and
`https://pos.yourname.com` shows the sign-in page.

## Part 8 — connect the online dashboard to the sync server (once)

Open `https://pos.yourname.com`, sign in as admin → **Settings → Online server**:
- Server address: `http://127.0.0.1:8787` (on the server itself plain http is allowed)
- Tick **Receive the other branches here**, type the **Admin key** → **Save and connect**.

## Part 9 — each shop PC

1. Install WAMP (PHP 8.4 + MySQL) and Node.js 22, copy the project, set up Laravel as on this PC.
2. Double-click **`Start Pets Medic.cmd`** (project folder) every morning: it starts the sign-in and
   the **real** books together (never the practice books) and opens the browser.
3. Admin → Settings → This PC: pick the branch → **Save & lock**.
4. Same page → **Online sync**: address `https://pos.yourname.com`, tick **This PC sends its books**,
   type **that branch's key** → **Save and connect**.

## Part 10 — test it

1. At one shop, turn the internet off. Make a sale: it saves normally.
2. Turn the internet on. Within about a minute the sale is on `https://pos.yourname.com` → Day book
   (and Branches & group shows that shop green: heard from in the last 5 minutes).

## Backups

Everything on the server is in `/opt/pets-medic/server/data` (sync copies + keys),
`/opt/pets-medic-data` (dashboard) and MySQL. Even if all of it is lost, nothing is lost from the
books: each shop PC keeps its own books and sends everything again.
