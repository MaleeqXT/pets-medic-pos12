// Which of the four places a screen works as: Khosa Traders, or one clinic of The Pets Medic (owner,
// 2026-12-24). The choice belongs to that screen (one browser, or the desktop app), is changed with the
// Admin PIN and is kept in screens.json beside the books. The books are never touched by it, and nobody
// else's screen changes.
//
// A LOCKED screen (owner, 2026-12-25: one PC per clinic, the data must never merge) also refuses every
// entry that is not that place's own (LOCKED_ACTIONS, checked in ipc.js handle()).
//
//   makeScreens(file)          the saved choices: get(id), locked(id), set(id, code, by, from, locked), log()
//   placeOf(db, code)          what a choice means: which branch an entry gets, whose drawer it is
//   openPlace(...)             the books as that place sees them: its own clinic's entries and all of
//                              Khosa Traders'; the other clinics' entries in the same books stand beside
//                              them as books of their own (`siblings`, read by branches.withSources)

const fs = require('node:fs');
const path = require('node:path');
const { getSetting } = require('./master');
const { openBooks } = require('./bizscope');

const PETS = 'pets_medic';

function makeScreens(file) {
  let saved = { screens: {}, log: [] };
  try {
    saved = { ...saved, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch {
    // never chosen on this computer
  }
  return {
    get: (id) => (id && Object.hasOwn(saved.screens, id) ? saved.screens[id].code : null),
    locked: (id) => !!id && Object.hasOwn(saved.screens, id) && saved.screens[id].locked === true,
    log: () => saved.log,
    set(id, code, by, from, locked = false) {
      const at = new Date().toISOString();
      const next = {
        screens: { ...saved.screens, [id]: { code, by, at, locked } },
        log: [{ at, by, from, to: code, locked }, ...saved.log].slice(0, 50),
      };
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(next, null, 1));
      fs.renameSync(`${file}.tmp`, file);
      saved = next;
    },
  };
}

// What changes the books: on a locked screen only for the place it is locked to.
const LOCKED_ACTIONS = new Set(
  `post reverse saveParty deleteParty savePet addFollowUp saveOrder orderStatus cashCount closeDay
  reopenDay saveStockReceipt approveStockReceipt rejectStockReceipt saveTransferNote saveProduct
  deleteProduct saveProductSheet importProducts importParties recordAdvance paySalary saveStaff
  sendDelivery cancelDelivery`.split(/\s+/),
);

/** code: the place chosen for the screen, or null = what this PC itself is. */
function placeOf(db, code) {
  const branch = db.prepare('SELECT id, code, name, business FROM branches WHERE code = ?');
  const home = db
    .prepare('SELECT id, code, name, business FROM branches WHERE id = ?')
    .get(Number(getSetting(db, 'current_branch_id', '1')));
  const chosen = code ? branch.get(code) : null;
  // The clinic this PC's own number stands for. On Khosa Traders' PC that is setting `pm_branch`: its
  // clinic entries were always saved, and numbered, under the PC's own branch.
  const own = home?.business === PETS ? home.code : getSetting(db, 'pm_branch', '*');
  const clinic = chosen?.business === PETS ? chosen.code : own === '*' ? null : own;
  const clinicId = !clinic || clinic === own ? home?.id : branch.get(clinic)?.id || home?.id;
  return {
    code: chosen?.code || null,
    clinic,
    clinicId, // The Pets Medic's entries made here get this branch
    homeId: home?.id, // ... and Khosa Traders' this one
    drawer: chosen?.business === PETS ? clinicId : home?.id,
    counter: chosen?.business || getSetting(db, 'counter_business', PETS),
    own,
  };
}

/** The clinics whose entries are in these books, by branch id. */
const clinicIds = (db) =>
  db
    .prepare(
      `SELECT branch_id FROM ledger WHERE business = '${PETS}'
       UNION SELECT branch_id FROM sales WHERE business = '${PETS}'
       UNION SELECT branch_id FROM opd WHERE business = '${PETS}'
       UNION SELECT branch_id FROM orders WHERE business = '${PETS}'
       UNION SELECT branch_id FROM stock_receipts WHERE business = '${PETS}'`,
    )
    .pluck()
    .all()
    .filter((id) => id != null);

/** Are these books more than what the place shows (so that they must be opened through openPlace)? */
const needsView = (db, place, ids) =>
  place.drawer !== place.homeId ||
  place.counter !== getSetting(db, 'counter_business', PETS) ||
  (place.clinic || '*') !== (place.own || '*') ||
  ids.some((id) => id !== place.clinicId);

/** open(place, business): gives the same connection again for the same place (the caller keeps them). */
function openPlace(file, business, place, { db, ids, open }) {
  const out = openBooks(file, business, place);
  out.place = place;
  out.siblings = () =>
    business === 'khosa_traders'
      ? []
      : ids()
          .filter((id) => id !== place.clinicId)
          .map((id) => {
            const b = db
              .prepare('SELECT id, code, name, business FROM branches WHERE id = ?')
              .get(id);
            const own = id === place.homeId;
            const named = own && b.business !== PETS && place.own !== '*' ? place.own : b.code;
            const name = db.prepare('SELECT name FROM branches WHERE code = ?').pluck().get(named);
            const x = open(placeOf(db, named), PETS);
            return {
              db: x,
              kept: true, // stays open
              info: {
                branch_id: id,
                code: b.code,
                clinic: named,
                name: named === b.code && b.business !== PETS ? 'This PC' : name,
                exported_at: null,
                last_entry: x.prepare('SELECT max(datetime) FROM ledger').pluck().get(),
              },
            };
          });
  return out;
}

module.exports = { LOCKED_ACTIONS, makeScreens, placeOf, clinicIds, needsView, openPlace };
