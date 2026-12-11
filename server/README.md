# Pets Medic online sync server

The three clinics and the Khosa Traders PC keep working on their own PC with no internet.
When the internet is there, each PC sends what it saved to this server within seconds, and the
owner's PC (Admin) reads every branch from it. The server only stores copies; it never changes
anyone's books.

You need: a small Linux server on the internet (any VPS with 1 GB RAM, Ubuntu 24.04), and a web
address pointing at it (for example `sync.yourname.com`). Renting these is done by you.

## 1. Install (once)

On the server, as a normal user with sudo:

```bash
sudo apt update && sudo apt install -y curl build-essential
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
sudo mkdir -p /opt/pm-sync && sudo chown $USER /opt/pm-sync
# copy this "server" folder into /opt/pm-sync (e.g. with scp or WinSCP), then:
cd /opt/pm-sync && npm ci --omit=dev || npm install --omit=dev
```

## 2. Make the keys (once)

```bash
cd /opt/pm-sync && node sync-server.js init ST QR BH KT
```

It prints one Admin key and one key per branch, **once**. Write them down privately. Each key
goes into one PC: Admin → Settings → This PC → **Online sync**.

| PC | Tick | Key to type |
|---|---|---|
| Satellite Town, Queens Road, Bhalwal | "This PC sends its books" | that branch's key |
| Khosa Traders / owner's PC | "This PC sends" (KT key) **and** "Receive the other branches" | KT key + Admin key |

Lost or leaked a key? Delete `data/config.json`, run `init` again, and type the new keys into every PC.

## 3. Keep it running (systemd)

```bash
sudo tee /etc/systemd/system/pm-sync.service >/dev/null <<EOF
[Unit]
Description=Pets Medic sync server
After=network.target
[Service]
WorkingDirectory=/opt/pm-sync
ExecStart=/usr/bin/node sync-server.js
Restart=always
User=$USER
[Install]
WantedBy=multi-user.target
EOF
sudo systemctl enable --now pm-sync
```

It listens on 127.0.0.1:8787 only. The internet reaches it through HTTPS (next step).

## 4. HTTPS with Caddy (free certificate, renews itself)

```bash
sudo apt install -y caddy
echo 'sync.yourname.com {
  reverse_proxy 127.0.0.1:8787
}' | sudo tee /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

Check from any browser: `https://sync.yourname.com/v1/health` shows `{"ok":true,…}`.
The app refuses an address that is not `https://` (books must travel encrypted).

## 5. Back up the server

Everything is in `/opt/pm-sync/data` (`sync.sqlite` + `config.json`). Even if it is lost, nothing
is lost from the books: each PC sends everything again on its own.
