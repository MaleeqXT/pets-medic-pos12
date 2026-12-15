'use strict';
// Sample books for the online demo. Every name, number and price here is invented.

const { openDatabase, closeDatabase } = require('./src/db/connection');
const transactions = require('./src/db/transactions');
const master = require('./src/db/master');

const DAYS = 45;
const PM = 'pets_medic';
const KT = 'khosa_traders';
// [code, name, category, unit, sale price, cost, business, service, opening stock]
const PRODUCTS = [
  ['1001', 'Adult cat food 1.5 kg', 'Food', 'PCS', 2400, 1900, PM, 0, 160],
  ['1002', 'Kitten food 1.5 kg', 'Food', 'PCS', 2650, 2100, PM, 0, 120],
  ['1003', 'Dog food loose', 'Food', 'KG', 750, 560, PM, 0, 220],
  ['1004', 'Cat litter 5 L', 'Accessories', 'PCS', 950, 680, PM, 0, 150],
  ['1005', 'Collar with bell', 'Accessories', 'PCS', 350, 180, PM, 0, 90],
  ['1006', 'Pet carrier medium', 'Accessories', 'PCS', 4200, 3100, PM, 0, 14],
  ['1007', 'Deworming tablet', 'Medicine', 'PCS', 180, 90, PM, 0, 260],
  ['1008', 'Pet shampoo 250 ml', 'Accessories', 'PCS', 850, 560, PM, 0, 8],
  ['1009', 'Consultation', 'Services', 'SVC', 1000, 0, PM, 1, 0],
  ['2001', 'ND vaccine 1000 doses', 'Vaccine', 'VIAL', 620, 480, KT, 0, 1400],
  ['2002', 'IB vaccine 1000 doses', 'Vaccine', 'VIAL', 780, 610, KT, 0, 1100],
  ['2003', 'Gumboro vaccine 1000 doses', 'Vaccine', 'VIAL', 890, 700, KT, 0, 900],
  ['2004', 'Vitamin supplement 1 L', 'Supplement', 'PCS', 1450, 1120, KT, 0, 40],
];
const CUSTOMERS = [
  ['Demo Customer A', PM, 0],
  ['Demo Customer B', PM, 4500],
  ['Demo Customer C', PM, 0],
  ['Demo Poultry Farm 1', KT, 85000],
  ['Demo Poultry Farm 2', KT, 42000],
  ['Demo Poultry Farm 3', KT, 0],
  ['Demo Poultry Farm 4', KT, 126000],
];

function seed(file) {
  const db = openDatabase(file);
  const now = new Date();
  const day = (back) => {
    const d = new Date(now.getTime() - back * 86400000);
    return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };
  // the same "random" figures every time
  let n = 7;
  const pick = (from, to) => {
    n = (n * 1103515245 + 12345) % 2147483648;
    return from + (Math.floor(n / 65536) % (to - from + 1));
  };
  const at = (back, hour) => ({
    branch_id: 1,
    user_id: 1,
    datetime: `${day(back)} ${String(hour).padStart(2, '0')}:${String(pick(0, 59)).padStart(2, '0')}:00`,
  });
  const id = (r) => Number(r.lastInsertRowid);

  db.transaction(() => {
    const open = { branch_id: 1, user_id: 1, datetime: `${day(DAYS + 1)} 23:59:59` };
    master.setCutoff(db, day(DAYS + 1));
    const products = {};
    for (const [code, name, category, unit, price, cost, business, service, stock] of PRODUCTS) {
      products[code] = id(
        db
          .prepare(
            `INSERT INTO products (code, name, category, unit, sell_by_weight, sale_price, low_alert, is_service, business)
             VALUES (?, ?, ?, ?, ?, ?, 10, ?, ?)`,
          )
          .run(code, name, category, unit, unit === 'KG' ? 1 : 0, price, service, business),
      );
      if (stock)
        transactions.recordOpening(db, open, {
          kind: 'stock',
          product_id: products[code],
          qty: stock,
          unit_cost: cost,
        });
    }
    const party = (name, type, business, opening) => {
      const pid = id(
        db
          .prepare(
            `INSERT INTO parties (name, type, business, phone, address, farm_name, whatsapp)
             VALUES (?, ?, ?, '0300 0000000', 'Sample address', ?, '0300 0000000')`,
          )
          .run(name, type, business, business === KT && type === 'customer' ? name : null),
      );
      if (opening)
        transactions.recordOpening(db, open, { kind: 'party', party_id: pid, amount: opening });
      return pid;
    };
    const customers = CUSTOMERS.map(([name, business, opening]) => ({
      business,
      id: party(name, 'customer', business, opening),
    }));
    const suppliers = {
      [PM]: party('Demo Pet Supplies', 'supplier', PM, 60000),
      [KT]: party('Demo Vaccine Company', 'supplier', KT, 240000),
    };
    for (const [business, amount] of [
      [PM, 60000],
      [KT, 90000],
    ])
      transactions.recordOpening(db, open, {
        kind: 'cash',
        business,
        payment_method: 'Cash',
        amount,
      });

    for (let back = DAYS; back >= 0; back--) {
      if (back === 0 && now.getHours() < 9) break; // nothing sold yet today
      const lastHour = back ? 19 : now.getHours() - 1;
      const hour = () => pick(8, Math.max(8, lastHour));
      const shopCodes = ['1001', '1002', '1003', '1004', '1005', '1007'];
      for (let i = pick(2, 4); i > 0; i--)
        transactions.recordSale(db, at(back, hour()), {
          business: PM,
          payment_method: ['Cash', 'Cash', 'JazzCash', 'EasyPaisa'][pick(0, 3)],
          lines: [{ product_id: products[shopCodes[pick(0, 5)]], qty: pick(1, 2) }],
        });
      for (let i = pick(1, 2); i > 0; i--)
        transactions.recordOpd(db, at(back, hour()), {
          doctor: ['Dr. Demo One', 'Dr. Demo Two'][pick(0, 1)],
          patient: ['Simba', 'Bella', 'Tiger', 'Coco'][pick(0, 3)],
          service_name: 'Consultation',
          amount: [1000, 1500, 2000][pick(0, 2)],
          payment_method: 'Cash',
        });
      const farm = customers.filter((c) => c.business === KT)[pick(0, 3)];
      transactions.recordSale(db, at(back, hour()), {
        business: KT,
        payment_method: 'Credit',
        customer_id: farm.id,
        lines: [{ product_id: products[['2001', '2002', '2003'][pick(0, 2)]], qty: pick(8, 25) }],
      });
      if (back % 3 === 0)
        transactions.recordPayment(db, at(back, hour()), {
          party_id: farm.id,
          direction: 'in',
          amount: pick(8, 22) * 1000,
          payment_method: 'Cash',
        });
      if (back % 2 === 0)
        transactions.recordExpense(db, at(back, hour()), {
          business: back % 4 ? KT : PM,
          category: ['Transport', 'Electricity', 'Rent'][pick(0, 2)],
          amount: pick(5, 40) * 100,
          payment_method: 'Cash',
          note: 'Sample expense',
        });
      if (back % 15 === 10) {
        transactions.recordPurchase(db, at(back, hour()), {
          business: PM,
          supplier_id: suppliers[PM],
          paid: 10000,
          payment_method: 'Cash',
          lines: [{ product_id: products['1001'], qty: 20, unit_cost: 1920 }],
        });
        transactions.recordPurchase(db, at(back, hour()), {
          business: KT,
          supplier_id: suppliers[KT],
          paid: 30000,
          payment_method: 'Cash',
          lines: [{ product_id: products['2001'], qty: 200, unit_cost: 485 }],
        });
      }
    }
  })();
  const off = db.prepare('SELECT ROUND(SUM(debit) - SUM(credit), 2) AS d FROM ledger').get().d;
  closeDatabase(db);
  if (off) throw new Error(`The sample books do not balance (${off})`);
}

module.exports = { seed };