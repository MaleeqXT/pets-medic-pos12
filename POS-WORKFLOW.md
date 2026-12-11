# Pets Medic POS ka current workflow

## Pura flow ek nazar mein

```mermaid
flowchart TD
    Setup[Admin sets up business, branch, products and accounts] --> Counter[Counter works in the business assigned to this PC]
    Counter --> Clinic[Pets Medic sale, OPD or recovery]
    Counter --> Distribution[Khosa Traders customer order, invoice or payment]
    Counter --> Delivery[Counter logs an arriving delivery]
    Delivery --> Approval[Admin adds costs and approves the purchase]
    Clinic --> Books[Local branch books record stock, cash and balances]
    Distribution --> Books
    Approval --> Books
    Books --> Close[Today, save count and close day]
    Close --> Reports[Admin reviews day book, stock and financial reports]
    Close --> Group[Branch files feed group reports]
```

## 1. Pehli baar Admin kya karta hai

1. **Branches & group → Add branch.** Business, branch name aur unique code select karein. Existing branch card se edit hota hai. Branch active PC ya purane records mein use ho rahi ho to deletion protected hai.
2. **Settings → This PC.** Is computer ki branch aur counter ka business set karein. Admin header ka business switch reports aur Admin view badalta hai. Counter ka business **This PC** se control hota hai. Agar PC par entries aa chuki hain to branch change ke liye Admin PIN aur reason chahiye. Purane bills apni original branch mein rehte hain.
3. **Settings → Books → Opening balances (cut-off).** Opening cash, counted stock aur existing customer/supplier balances ke liye cut-off date set karein.
4. **Stock management → Products & prices.** Product code, name, unit, business aur selling price add karein. Excel import available hai. Preview mein business aur warnings dekh kar confirm karein. Import se pehle app backup banati hai.
5. **Settings → Customers & suppliers.** Account ka type aur business select karein. Contact details, credit limit aur opening balance jahan applicable hon enter karein. **Settings → Shop** mein doctors, services, expense categories aur receipt preferences set hoti hain. Named cashier logins **Settings → Staff & salaries** se enable kiye ja sakte hain.

## 2. Roz ka counter workflow

| Kaam | Screen aur steps | Save ke baad |
| --- | --- | --- |
| **Pets Medic sale** | **Sale** → product name/code search ya scan → item add → quantity → customer agar zaroori ho → payment method → **Save sale** (`F9`). Cash ke liye received amount se change calculate hota hai. | Bill save hota hai aur stock kam hota hai. Paid amount cash ya selected method mein jata hai. Credit ya unpaid amount ke liye named customer chahiye aur uske account mein balance add hota hai. Saved list se receipt reprint kar sakte hain. |
| **Pets Medic OPD** | **OPD** → doctor → consultation fee ya service → medicine agar use hui → customer aur pet agar applicable hon → payment → save. Weight, vaccines, treatment aur next due visit par add kar sakte hain. | Visit history mein record hota hai, medicine stock se deduct hoti hai, aur payment ya credit books mein post hota hai. Linked pet se history, vaccination card aur next-due reminders milte hain. |
| **Khosa Traders order** | **Orders** → customer pehle select karein → items add karein → **Save as order** agar delivery baad mein hogi. Open list se **Make invoice** jab dispatch ho. Seedha **Save invoice** bhi available hai. | Saved order open list mein aata hai. Invoice save hone par stock aur cash/receivable post hote hain. Linked invoice save hone ke baad app order ko complete mark karne ki request bhejti hai. |
| **Customer recovery** | Pets Medic mein **Recovery**. Khosa Traders mein **Accounts → Customers → customer**. Amount, method aur zaroori note enter karein. Bank recovery ke liye reference/TID chahiye. | Customer ka due balance kam hota hai aur selected method mein money-in record hota hai. Statement se purane bills aur payments dekh sakte hain. |
| **Supplier payment** | **Accounts → Suppliers → Pay** → amount, method aur zaroori reference ya note → save. | Supplier ko dene wala balance aur selected payment method ka balance kam hota hai. Supplier statement mein payment show hoti hai. |
| **Expense** | **Expense** → category, amount, payment method aur remark enter karein → save. | Expense day book aur reports mein post hota hai. Staff advance aur salary ke apne flows hain. Admin salary sheet se advance cut aur salary payment record karta hai. |
| **Reminders** | Pets Medic mein due visit ya vaccine ke liye **Reminders**. Khosa Traders mein **Reminders** aur account follow-ups se unpaid accounts, promise date aur next call review karein. | Reminder ka message WhatsApp mein open kiya ja sakta hai. Staff Send khud karta hai. Account follow-up ki history record mein rehti hai. |

## 3. Purchase, stock aur branch transfer

1. **Counter → Stock → New stock arrived.** Supplier, bill reference, actual quantities aur required expiry dates enter karein. Delivery **Pending** ho jati hai. Stock aur supplier balance approval ke baad update hote hain.
2. **Admin → Stock management → Stock in & out → From the counter.** Pending delivery par **Add costs & approve** kholein. Quantities aur cost check karein, abhi kitna pay hua enter karein, phir approve karein. Purchase save hoti hai, stock barhta hai aur unpaid hissa supplier due ban jata hai. Reject karne ke liye reason chahiye.
3. **Admin → Stock management → Stock in** se Admin direct purchase bhi record kar sakta hai. **Adjust / count** se counted quantity, damage ya expiry ki correction reason ke saath record hoti hai. Stock reports se movements aur low/slow stock review hota hai.
4. **Branch transfers.** Sender transfer save karke note/file banata hai. Receiving branch us file ko khol kar actual quantity confirm karti hai. Sender aur receiver ki entries alag branch books mein save hoti hain. Group report dono taraf ki entries milne ke baad transfer reconcile karti hai aur difference dikha sakti hai.

## 4. Galat entry kaise correct hoti hai

- **Adhoora draft.** **Clear draft** se bill dobara shuru hota hai. Agar Khosa Traders order se draft load hua tha, order open rehta hai.
- **Kuch items wapas aaye.** **Return items** se original bill choose karein, quantity aur reason dein, phir cash refund ya account adjustment select karein. Stock wapas aata hai, aur refund ya customer balance adjust hota hai.
- **Puri entry galat ho.** Saved entry par available **Reverse** action aur reason use karein. App original aur correction dono history mein rakhti hai. Staff permissions, original date aur open accounting period decide karte hain ke reversal available hai ya Admin action chahiye.
- **Day close ke baad.** Nayi same-day posting ke liye day reason ke saath reopen karna hota hai. Allowed reversal ki correction open day par post ho sakti hai. Closed month ki posting ya reversal par month-close rules apply hote hain.

## 5. Day close aur owner review

1. **Today → Day-close count.** Cash drawer aur use hone wale wallets ka actual balance type karein. App count enter karte waqt expected figure chhupa kar rakhti hai. **Save count** ke baad summary difference dikhati hai.
2. Aaj ki entries complete hon to **Close day** dabayein. App day lock karke summary kholti hai. **Save day files** se branch ki Excel workbook banai ja sakti hai.
3. **Admin → Day book** mein dates, receipts/payments, cash difference, reversals aur **Exceptions** check karein. **Sales & insights** mein sales, customer history, collections, supplier dues aur bank receipts milte hain. **Financial statements** mein Profit & loss, Balance sheet, Cash flow, Trial balance aur Stock value milti hai.
4. **Admin → Branches & group → Bring in files** mein doosri branches ki workbooks import karein. Group comparison har branch ke latest file par banta hai. Purana ya missing file ho to us branch ke numbers current day se peeche ho sakte hain. Configured online sync isi branch reporting process ko automatically chala sakti hai.
5. **Settings → Books** mein month close/reopen hai. **Settings → This PC** mein manual backup aur second backup folder hai. App local SQLite backups automatically bhi banati hai. **Settings → Retail Plus history** mein imported purani history reference ke liye milti hai.

## 6. Save ke baad data kahan jata hai

| Flow | Current data path |
| --- | --- |
| Bills, OPD, expenses, payments, delivery approvals, stock aur ledger | Browser POS ya Electron → existing POS save handler → branch ki local `petsmedic.sqlite`. Reports isi books se calculate hoti hain. |
| Branch add/edit/delete | POS branch registry → local SQLite → configured Laravel sync → MySQL `pets_medic_pos.branches`. Laravel ya MySQL temporary unavailable ho to configured sync dobara try karti hai. |
| Group reports | Branch Excel snapshot ya online sync → receiving PC ki branch copies → Admin group view. |
| Practice mode | [`127.0.0.1:8000`](http://127.0.0.1:8000) se temporary practice books khulti hain. Actual branch books project root se `npm run web` par use hoti hain. |

## 7. Test day jo verify kiya

Sample mein Admin ne 10 units receive approve kiye, counter ne 2 credit par sell kiye, OPD mein 1 medicine unit use hui aur customer ne 1 unit wapas ki. Customer recovery, supplier payment aur daily expense bhi record kiye. Close se pehle software ne 8 units stock, Rs 400 cash, Rs 200 customer due aur Rs 1,500 supplier due dikhaya. Ledger difference zero tha. Day close ke baad same-day expense reject hua. Ye sample temporary in-memory database par chala. Is review mein 32 focused workflow tests bhi pass hue.

[Kaunsa kaam abhi baqi hai aur Laravel/MySQL CRUD kis order mein build karna hai](POS-ROADMAP.md)
