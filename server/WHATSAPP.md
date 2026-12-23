# WhatsApp autobot: setting it up

The panel is in Customers & suppliers → **WhatsApp autobot** (The Pets Medic and Khosa Traders each have their own).
## Free way (the start, nothing to set up)

Sign in to WhatsApp Web in the browser once (or have the WhatsApp app on the PC). In the panel → **Dates and message**
choose the day and time, write the message, tick **Remind me on the day below** and Save. On that day the dashboard shows
a bar: press Open, then Start. WhatsApp opens with the message written; press its send button, come back, and press
**Sent, open the next**. No keys, no approval, no charge.

WhatsApp does not allow robots that send from a normal account and can ban the number, so the last click stays yours.

## Paid way (fully automatic)

Choose **Paid: fully automatic through Meta** in Dates and message and Save. Meta charges for each message.
Nothing is sent until every step below is done and "Send by itself" is ticked.

## 1. Meta (once)

1. Open <https://business.facebook.com> and make a Business account for the shop.
2. Open <https://developers.facebook.com/apps>, **Create app**, choose the WhatsApp use case and connect the Business account.
3. In WhatsApp → API setup, add the phone number that will send. A number in use in the normal WhatsApp app may first have to be removed from it: read what Meta says on that screen before going on. A new SIM is the safe choice.
4. Copy the **Phone number ID** and the **WhatsApp Business Account ID** from that page.
5. In Business settings → Users → System users, make a system user, give it the app and the WhatsApp account, and generate a token that does not expire with `whatsapp_business_messaging` and `whatsapp_business_management`. (The token on the API setup page is for trying only and soon ends.)
6. Add a payment card in WhatsApp Manager → Billing. Meta charges for messages; see its current price list for Pakistan.

## 2. `.env`

```
WHATSAPP_ACCESS_TOKEN=
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_BUSINESS_ACCOUNT_ID=
WHATSAPP_API_VERSION=v27.0
```

Khosa Traders uses the same number unless `WHATSAPP_KT_ACCESS_TOKEN`, `WHATSAPP_KT_PHONE_NUMBER_ID` and
`WHATSAPP_KT_BUSINESS_ACCOUNT_ID` are filled too. Never send the token to anyone and never put it in git.
Then close and start the app again.

## 3. In the panel

1. **Connection** → Check. It shows the number and name.
2. **Dates and message**: choose the day and time, write the message, press **Save and send to Meta for approval**. Later press Check again: it must say "Approved by Meta".
3. **Connection** → Send test, to your own number.
4. **Customers**: add the real numbers, tick **Agreed** for those who said yes.
5. Tick **Send by itself on the day below** and Save. In one place only: this PC or the website.

## 4. What keeps it going

Shop PC: `Start Pets Medic.cmd` starts it. The PC and the internet must be on at the set time; if they were
off, the messages go when the app is next opened, up to 3 days later.

New tables (another PC or the website; make a backup of the database first):

```
php artisan migrate --force
```

Hosting (Hostinger: hPanel → Advanced → Cron Jobs), one line, every minute. It runs the day check **and** the queue,
so no separate queue worker is needed:

```
* * * * * php /home/USER/domains/SITE/artisan schedule:run >> /dev/null 2>&1
```

On the hosted site there is no panel (the POS screens run on the shop PC), so leave the automatic day to the shop PC.

## 5. Delivered / read reports (only on a site with https)

Meta must be able to reach the address, so a shop PC cannot receive them; there "Sent" means WhatsApp accepted the message.
Reports are matched to messages in the same database, so they work where the sending happens.
Put `WHATSAPP_APP_SECRET` (App settings → Basic) and a `WHATSAPP_VERIFY_TOKEN` of your own in `.env`. In the
Meta app → WhatsApp → Configuration: callback `https://SITE/whatsapp/webhook`, the same verify token, and
subscribe to `messages` and `message_template_status_update`.

## 6. Tests

`php artisan test --filter Whatsapp` runs every case with a pretend Meta; no message leaves the PC.
