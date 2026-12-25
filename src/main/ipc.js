// IPC handlers: the only path from the renderer to the database.
// Every channel is "db:<action>" and mirrored in preload.js. Office-only actions are
// checked here (main process), not just hidden in the UI.

const fs = require('node:fs');
const path = require('node:path');
const { ipcMain, dialog, shell, BrowserWindow } = require('electron');
const transactions = require('../db/transactions');
const receiving = require('../db/receiving');
const statements = require('../db/statements');
const master = require('../db/master');
const { loadState, accounts, getUi } = require('../db/state');
const { backupDatabase } = require('../db/connection');
const reports = require('../db/reports');
const {
  printReceipt,
  receiptPreview,
  statementHtml,
  printHtml,
  transferNoteHtml,
  printInvoiceA4,
  prescriptionHtml,
} = require('./receipt');
const rpFormat = require('./rpformat');
const historyModule = require('../db/history');
const custHistory = require('../db/custhistory');
const fullLedger = require('../db/fullledger');
const balances = require('../db/balances');
const accountledgers = require('./accountledgers');
const groupProducts = require('../db/groupproducts');
const { createSyncService } = require('./syncservice');
const evaluation = require('../db/evaluation');
const accountAlerts = require('../db/accountalerts');
const collectionsModule = require('../db/collections');
const staff = require('../db/staff');
const productFields = require('../db/productfields');
const periodsModule = require('../db/periods');
const autoBackup = require('../db/autobackup');
const { alerts } = require('../db/alerts');
const branches = require('../db/branches');
const workbook = require('../db/workbook');
const ownerReport = require('../db/ownerreport');
const drill = require('../db/drill');
const shifts = require('../db/shifts');
const deliveries = require('../db/deliveries');
const UNITS = require('../units');
const creditcustomers = require('../db/creditcustomers');
const stockbook = require('../db/stockbook');
const { round2, nowLocal } = require('../db/ledger');
const APP_VERSION = require('../../package.json').version;
const updater = require('./updater');
const { savePicture } = require('./picture');
const { savePdf } = require('./pdf');
const { friendly } = require('../db/errors');
const controls = require('../db/controls');
const access = require('./access');
const { makeAnswers } = require('./answers');
const bizscope = require('../db/bizscope');
const scopebooks = require('../db/scopebooks');
const restoreDb = require('../db/restore');
const { MIGRATIONS } = require('../db/migrations');
const screens = require('../db/screens');

const COUNTER_USER_ID = 1;

// shared: the web version (src/web/server.js) calls this once per browser session and passes one
// object, so every session uses the same sync service.
function registerIpc(
  db,
  {
    dbPath,
    backupDir,
    shared = null,
    branchMySql = null,
    productMySql = null,
    requireLogin = true,
    useLaravelLogin = false,
    accessApi = null, // web version: (method, path, body) → Laravel, as the person signed in
    screenId = () => 'desktop', // web version: the browser that asks
    restartApp = null, // web version: restart the server (desktop: relaunch the app)
  },
) {
  // Branch files brought in from the other branches live next to the database.
  const branchDir = path.join(path.dirname(dbPath), 'branches');
  const historyPath = path.join(path.dirname(dbPath), 'retailplus_history.sqlite');
  // The branches the person signed in may see: null = all (Admin, and the desktop app's PINs), else
  // the codes ticked for the account. This PC's own branch always shows (src/db/branches.js).
  const branchCodes = () => {
    if (!signedInUser?.web || onlyBusiness() === 'khosa_traders') return null; // it has no branches
    const { branches: codes } = signedInUser.web;
    return codes.includes('*') ? null : codes;
  };
  // business = the one being looked at, so its pages never name the other one.
  const visibleDir = (business) => {
    const view = ['pets_medic', 'khosa_traders'].includes(business) ? business : null;
    return branches.limitTo(branchDir, branchCodes(), onlyBusiness(), onlyBusiness() || view);
  };
  // The everyday pages: only the clinic The Pets Medic is locked to on this PC (Settings, owner
  // 2026-12-23). The Owner report and Branches & group use visibleDir: every branch.
  const pageDir = (business) => {
    const dir = visibleDir(business);
    const clinic = dir.view === 'pets_medic' && branches.clinicSetting(books());
    if (clinic && clinic !== '*' && !branches.isHeadOffice(db))
      dir.codes = new Set(!dir.codes || dir.codes.has(clinic) ? [clinic] : []);
    return dir;
  };
  // The owner's drop-down (owner, 2026-12-24): a report asked with `scope` follows it instead of the
  // clinic this PC is locked to. scope.branch = one branch's code, or '' for all of them.
  const scopeDir = (o) => {
    if (!o?.scope) return pageDir(o?.business);
    const dir = visibleDir(o.business);
    if (o.scope.branch) dir.only = String(o.scope.branch);
    return dir;
  };
  // ... and the books behind it: this PC's own, or the chosen branches' put together (read only).
  const scopes = shared ? (shared.scopes ??= scopebooks.makeScopes()) : scopebooks.makeScopes();
  const scopeBooks = (o) => {
    if (!o?.scope) return books();
    const { business, scope } = o;
    const pick = { business, branch: scope.branch || null };
    return scopes.open(books(), visibleDir(business), pick, answers.stamp()).db || books();
  };
  // Does the business have entries in another branch's books here? If not, the screens need no more
  // than this PC's own copy. '' = both businesses.
  const widerThanHere = (business) =>
    branches.withSources(books(), visibleDir(business), (all) => all.some((s) => !s.self));
  // The one business the account works for (its role decides; null = both: Admin and the desktop
  // app's PINs). Whatever is shown must be read from books(), never from db: for such an account it
  // holds that business only. What is changed is checked in handle() (src/db/bizscope.js).
  const onlyBusiness = () => signedInUser?.web?.business || null;
  const limited = shared ? (shared.limitedBooks ??= {}) : {};
  // The place this screen works as (Settings → This PC; src/db/screens.js): kept beside the books, never
  // in them. An account of the other business keeps working as this PC itself.
  const screenPlaces = shared
    ? (shared.screens ??= screens.makeScreens(path.join(path.dirname(dbPath), 'screens.json')))
    : screens.makeScreens(path.join(path.dirname(dbPath), 'screens.json'));
  const place = () => {
    const at = screens.placeOf(db, branches.isHeadOffice(db) ? null : screenPlaces.get(screenId()));
    return at.code && onlyBusiness() && at.counter !== onlyBusiness()
      ? screens.placeOf(db, null)
      : at;
  };
  // The place this screen is locked to, or null (Settings → This PC → Lock).
  const lockedTo = () => {
    const id = screenId();
    if (branches.isHeadOffice(db) || !screenPlaces.locked(id)) return null;
    return (
      db
        .prepare('SELECT code, name, business FROM branches WHERE code = ?')
        .get(screenPlaces.get(id)) || null
    );
  };
  const checkLock = (name, args) => {
    const lock = screens.LOCKED_ACTIONS.has(name) && lockedTo();
    if (!lock) return;
    const refuse = () => {
      throw new Error(
        `This screen is locked to ${lock.name}. It cannot change anything of another company or branch. The owner can unlock it in Settings → This PC.`,
      );
    };
    if (onlyBusiness() && onlyBusiness() !== lock.business) refuse();
    try {
      const own = () => openAt(screens.placeOf(db, lock.code), lock.business);
      bizscope.check(lock.business, { name, args, read: own, db });
    } catch {
      refuse();
    }
  };
  const clinicList = shared ? (shared.clinicList ??= {}) : {};
  const clinicIds = () => {
    const stamp = answers.stamp();
    if (clinicList.stamp !== stamp)
      Object.assign(clinicList, { stamp, ids: screens.clinicIds(db) });
    return clinicList.ids;
  };
  const openAt = (at, business) =>
    (limited[JSON.stringify([business, at])] ??= screens.openPlace(dbPath, business, at, {
      db,
      ids: clinicIds,
      open: openAt,
    }));
  const books = () => {
    const business = onlyBusiness();
    const at = place();
    if (screens.needsView(db, at, clinicIds())) return openAt(at, business);
    return business ? (limited[business] ??= bizscope.openBooks(dbPath, business)) : db;
  };
  // The old Retail Plus books are Khosa Traders'.
  const oldBooks = () => (onlyBusiness() === 'pets_medic' ? `${historyPath}.none` : historyPath);
  const seesBranch = (code) => branches.maySee(visibleDir(), books(), code);
  const requireBranch = (id) => {
    const b = db.prepare('SELECT code FROM branches WHERE id = ?').get(Number(id));
    if (b && !seesBranch(b.code)) throw new Error('You do not have access to that branch.');
  };
  const branchFileStatus = () => branches.fileStatus(visibleDir(), db);
  let officeUser = null; // set by a correct PIN, cleared when going back to counter mode
  // The person working at the counter when staff logins are on (src/db/staff.js). Off: "Counter".
  let counterUser = null;
  let signedInUser = null;
  // Web accounts carry their permissions (.web); PIN logins go by their staff role.
  const adminRole = (user) =>
    user?.web ? user.web.canOffice : ['owner', 'manager'].includes(user?.staffRole);
  const clearSession = () => {
    signedInUser = officeUser = counterUser = null;
  };
  const isSignedIn = () => {
    if (!signedInUser) return false;
    const current = db
      .prepare('SELECT * FROM users WHERE id = ? AND active = 1')
      .get(signedInUser.id);
    if (current && signedInUser.web) return true; // Laravel answers for the rest on every request
    if (
      !current ||
      current.pin_hash !== signedInUser.pin_hash ||
      staff.roleOf(db, current) !== signedInUser.staffRole ||
      (signedInUser.staffRole !== 'owner' && !staff.loginsOn(db))
    ) {
      clearSession();
      return false;
    }
    return true;
  };
  const startSession = (user) => {
    signedInUser = counterUser = user;
    officeUser = adminRole(user) ? user : null;
  };
  // Called on every web request with what Laravel says about the account right now, so a changed
  // role, a deleted account or one that is switched off takes effect at once.
  const bindLaravelUser = (identity) => {
    const viewOnly = identity.viewOnly === true;
    const permissions = access
      .clean(identity.permissions)
      .filter((p) => !viewOnly || access.VIEW_PAGES.includes(p));
    const user = permissions.length ? staff.webUser(db, identity) : null;
    if (!user) {
      clearSession();
      return false;
    }
    const same = isSignedIn() && signedInUser.id === user.id;
    const before = same && signedInUser.web;
    const wasOffice = !!officeUser;
    const profile = access.profile(permissions);
    const web = {
      ...profile,
      permissions,
      viewOnly, // sees both businesses, changes nothing (access.js LOOK)
      branches: Array.isArray(identity.branches) ? identity.branches : [], // not told = own branch only
      // not told = the business of this PC; only an explicit null is both
      business:
        identity.business === null
          ? null
          : bizscope.BUSINESSES.includes(identity.business)
            ? identity.business
            : place().counter,
      role: identity.role || '',
      name: identity.name || user.name,
      username: identity.username || '',
      posKey: identity.posKey || null, // a delivery boy's deliveries are found by it
    };
    startSession({ ...user, staffRole: profile.staffRole, staffName: user.name, web });
    if (before) {
      // keep the side (counter or admin) the person is on while the account may still use it
      if (!wasOffice && web.canCounter) officeUser = null;
    } else {
      // Signing in always opens the POS; the Dashboard button is there for those who may use it
      // (owner, 2026-12-19). The online head office has no counter, so it opens its dashboard.
      if (web.canCounter && !branches.isHeadOffice(db)) officeUser = null;
      staff.logActivity(db, user.id, 'Web login', web.role);
    }
    return true;
  };
  const authInfo = () => ({
    required: requireLogin,
    signedIn: isSignedIn(),
    workspace: officeUser ? 'office' : 'counter',
    canManage: adminRole(signedInUser),
    branch: branches.placeName(books(), place().counter),
    people: !useLaravelLogin && staff.loginsOn(db) ? staff.counterPeople(db) : [],
    // web accounts: what the screens may show (null = a PIN login, which goes by its role)
    permissions: signedInUser?.web?.permissions ?? null,
    canCounter: signedInUser?.web ? signedInUser.web.canCounter : true,
    viewOnly: !!signedInUser?.web?.viewOnly, // the screens hide what changes something
    rider: !!signedInUser?.web?.rider, // a delivery boy: opens his own page (rider.js)
    business: onlyBusiness(), // the only business this account sees (null = both)
    account: signedInUser?.web
      ? {
          name: signedInUser.web.name,
          username: signedInUser.web.username,
          role: signedInUser.web.role,
        }
      : null,
  });
  const publicChannels = new Set(['db:authStatus', 'db:signIn']);
  const loginAttempts = shared
    ? (shared.loginAttempts ??= { count: 0, until: 0 })
    : { count: 0, until: 0 };
  const actor = () => officeUser || counterUser;
  // Writes that need a person once the owner has switched staff logins on.
  const NEED_PERSON = new Set([
    'db:post',
    'db:reverse',
    'db:saveParty',
    'db:saveStockReceipt',
    'db:saveOrder',
    'db:orderStatus',
    'db:closeDay',
    'db:savePet',
    'db:logMessage',
    'db:cashCount',
    'db:addFollowUp',
    'db:recordAdvance',
    'db:receiveTransfer',
    'db:saveTransferNote',
  ]);

  // Which branch an entry belongs to: the bill it is about, else the place this screen works as for the
  // entry's business, else that place's cash drawer.
  const OF_BUSINESS = {
    customer_id: 'parties',
    supplier_id: 'parties',
    party_id: 'parties',
    staff_id: 'staff',
    product_id: 'products',
  };
  const branchOf = (p) => {
    const at = place();
    const read = (column, table, id) =>
      db.prepare(`SELECT ${column} FROM ${table} WHERE id = ?`).pluck().get(Number(id));
    for (const [key, table] of Object.entries({ sale_id: 'sales', purchase_id: 'purchases' }))
      if (p?.[key]) return read('branch_id', table, p[key]) ?? at.drawer;
    let business = p?.business;
    for (const x of [p, p?.lines?.[0]])
      for (const [key, table] of Object.entries(OF_BUSINESS))
        if (!business && x?.[key]) business = read('business', table, x[key]);
    return business === 'pets_medic'
      ? at.clinicId
      : business === 'khosa_traders'
        ? at.homeId
        : at.drawer;
  };
  const ctx = (payload = {}) => {
    const c = {
      branch_id: branchOf(payload),
      user_id: actor() ? actor().id : COUNTER_USER_ID,
    };
    // Only the office may back-date (e.g. a purchase invoice date).
    if (officeUser && /^\d{4}-\d{2}-\d{2}$/.test(payload.date || '')) {
      c.datetime = `${payload.date} ${new Date().toTimeString().slice(0, 8)}`;
    }
    return c;
  };
  const requireOffice = () => {
    if (!officeUser)
      throw new Error(useLaravelLogin ? 'Admin access required.' : 'Owner PIN required');
  };
  // Staff and salaries: the owner only (a manager may open the other admin pages).
  const requireOwner = () => {
    requireOffice();
    if (officeUser.staffRole && officeUser.staffRole !== 'owner')
      throw new Error('Only the owner can do this');
  };
  // Opening balances are dated at the end of the cut-off day once one is set.
  const openingCtx = (payload) => {
    const cutoff = master.getCutoff(db);
    if (!cutoff) throw new Error('Set the cut-off date first (Settings → Opening balances)');
    return { ...ctx(payload), datetime: `${cutoff} 23:59:59` };
  };

  // Everything about the person that can change an answer: nobody gets an answer kept for another.
  const answers = shared
    ? (shared.answers ??= makeAnswers(db, { branchDir, historyPath }))
    : makeAnswers(db, { branchDir, historyPath });
  const askedBy = () => [
    signedInUser?.id,
    signedInUser?.staffRole,
    signedInUser?.web,
    officeUser?.id,
    officeUser?.staffRole,
    counterUser?.id,
    place().code,
    lockedTo()?.code,
  ];

  // Wrap so the renderer gets { ok, data } / { ok:false, error } instead of a thrown IPC error.
  // Database and programming errors are shown as a plain sentence; the raw error goes to
  // userData/logs/errors.log.
  const logDir = path.join(path.dirname(dbPath), 'logs');
  const handle = (channel, fn) =>
    ipcMain.handle(channel, async (_e, ...args) => {
      try {
        if (requireLogin && !publicChannels.has(channel) && !isSignedIn()) {
          return { ok: false, code: 'AUTH_REQUIRED', error: 'Sign in to Pets Medic POS first.' };
        }
        if (
          signedInUser?.web &&
          !access.allowed(channel, args, {
            permissions: signedInUser.web.permissions,
            office: !!officeUser,
          })
        )
          return { ok: false, code: 'FORBIDDEN', error: 'Your role does not allow this.' };
        if (signedInUser?.web?.viewOnly && !access.looksOnly(channel, args))
          return {
            ok: false,
            code: 'FORBIDDEN',
            error: 'This login is for looking only: it cannot change anything.',
          };
        if (onlyBusiness())
          bizscope.check(onlyBusiness(), {
            name: access.actionOf(channel),
            args,
            read: books,
            db,
          });
        checkLock(access.actionOf(channel), args);
        if (NEED_PERSON.has(channel) && !actor() && staff.loginsOn(db))
          throw new Error('Choose your name and type your PIN first');
        const work = () => fn(...args);
        return {
          ok: true,
          data: await (answers.keeps(channel)
            ? answers.answer(channel, args, askedBy(), work)
            : work()),
        };
      } catch (err) {
        return { ok: false, error: friendly(err, { logDir, where: channel }) };
      }
    });

  handle('db:authStatus', authInfo);
  handle('db:signIn', (staffId, pin) => {
    if (useLaravelLogin) throw new Error('Use the Laravel username and password screen.');
    if (isSignedIn()) throw new Error('Sign out before switching accounts.');
    const now = Date.now();
    if (now >= loginAttempts.until) {
      loginAttempts.count = 0;
      loginAttempts.until = now + 60_000;
    }
    if (loginAttempts.count >= 5)
      throw new Error('Too many attempts. Wait a minute and try again.');
    let user = null;
    if (typeof pin === 'string' && /^\d{4,8}$/.test(pin)) {
      if (staffId == null) user = staff.verifyAdminPin(db, pin);
      else if (Number.isSafeInteger(staffId) && staff.loginsOn(db))
        user = staff.verifyCounterPin(db, staffId, pin);
    }
    if (!user) {
      loginAttempts.count++;
      if (loginAttempts.count >= 5) loginAttempts.until = now + 60_000;
      throw new Error('The account or PIN is incorrect.');
    }
    startSession(user);
    return authInfo();
  });
  handle('db:signOut', () => {
    if (signedInUser) staff.logActivity(db, signedInUser.id, 'Sign out');
    clearSession();
    return true;
  });
  handle('db:setWorkspace', (workspace) => {
    if (!['office', 'counter'].includes(workspace)) throw new Error('Unknown workspace.');
    if (workspace === 'office' && !adminRole(signedInUser))
      throw new Error('Admin access required.');
    if (workspace === 'counter' && signedInUser?.web && !signedInUser.web.canCounter)
      throw new Error('Your role has no counter screens.');
    officeUser = workspace === 'office' ? signedInUser : null;
    return authInfo();
  });

  handle('db:info', () => ({
    sqliteVersion: db.prepare('select sqlite_version() as v').get().v,
    schemaVersion: db.pragma('user_version', { simple: true }),
    dbPath,
  }));

  // When the date changes the app closes the earlier days itself (src/db/periods.js autoCloseDays)
  // and the next day starts fresh: the counter person chooses their name again.
  let workDay = null;
  const newDayCheck = () => {
    const t = controls.localDay();
    if (t === workDay) return;
    if (workDay && !requireLogin) counterUser = null;
    workDay = t;
    try {
      const home = Number(master.getSetting(db, 'current_branch_id', '1'));
      for (const id of new Set([home, ...screens.clinicIds(db)]))
        periodsModule.autoCloseDays(db, id, t);
    } catch (e) {
      console.error('auto close', e);
    }
    try {
      if (!branches.isHeadOffice(db))
        receiving.stockWaiting(db, Number(master.getSetting(db, 'current_branch_id', '1')));
    } catch (e) {
      console.error('stock received', e); // e.g. today is closed: tried again tomorrow
    }
  };
  newDayCheck();
  // have = the stamp of the state the screen already holds: nothing saved since = nothing to send
  handle('db:state', (have) => {
    newDayCheck();
    const stamp = JSON.stringify([answers.stamp(), askedBy()]);
    if (have && have === stamp) return { same: true };
    const state = loadState(books(), {
      // an account that only manages users gets no cost figures
      office: !!officeUser && (!officeUser.web || officeUser.web.seesBooks),
      role: actor() ? actor().staffRole || (officeUser ? 'owner' : null) : null,
      person: actor() ? { name: actor().staffName || actor().name, role: actor().staffRole } : null,
    });
    // the screens compare these with what they were drawn for (core.js refresh)
    if (signedInUser?.web) {
      state.meta.workspace = officeUser ? 'office' : 'counter';
      state.meta.permissions = signedInUser.web.permissions;
      if (onlyBusiness()) {
        // its counter and pages always work for its own business, whatever this PC is set to
        const mine = onlyBusiness();
        // one cash drawer per PC: counted by the business its counter works for
        state.meta.otherDrawer = state.meta.counterBusiness !== mine;
        state.meta.onlyBusiness = state.meta.counterBusiness = mine;
        state.meta.businessNames = { [mine]: state.meta.businessNames[mine] };
        if (onlyBusiness() === 'pets_medic') state.meta.history = null;
      }
      state.meta.seesBranches =
        branchCodes() && state.meta.branches.map((b) => b.code).filter(seesBranch);
    }
    state.meta.lock = lockedTo();
    state.meta.places = Object.fromEntries(
      Object.keys(state.meta.businessNames).map((b) => [
        b,
        branches.placeName(books(), b, state.meta.businessNames[b]),
      ]),
    );
    if (officeUser && state.meta.office) {
      const names = Object.keys(state.meta.businessNames);
      state.meta.wider = Object.fromEntries(names.map((b) => [b, widerThanHere(b)]));
      state.meta.wider[''] = names.some((b) => state.meta.wider[b]);
      state.meta.clinic = branches.clinicSetting(books()) || '';
      state.meta.slots = scopebooks.slotCodes(db);
      // a clinic entered on this PC that also sends books of its own: its copy has another code
      branches.withSources(books(), visibleDir(), (all) => {
        for (const s of all)
          if (s.info.code.endsWith('.pc'))
            for (const n of Object.keys(state.meta.slots))
              if (+n < 100 && state.meta.slots[n] === s.info.clinic)
                state.meta.slots[n] = s.info.code;
      });
      // the clinic whose entries go by this PC's own branch, while the screen works as another one
      const at = place();
      const home = branches.thisBranch(db).code;
      state.meta.aliases =
        at.drawer !== at.homeId && at.own !== '*' && at.own !== home ? { [home]: at.own } : {};
    }
    state.meta.stamp = stamp;
    return state;
  });
  // The same copy for the pages that follow the owner's drop-down, from the books chosen there.
  handle('db:scopeState', (o) => {
    requireOffice();
    if (!o?.scope) throw new Error('Pick the businesses first');
    return loadState(scopeBooks(o), { office: true });
  });

  // ---- web accounts, roles and permissions (kept in Laravel, which checks every action) ----
  const USER_ACTIONS = {
    list: ['GET', '/pos/access'],
    createUser: ['POST', '/pos/users', 'User added'],
    updateUser: ['PUT', '/pos/users/:id', 'User changed'],
    deleteUser: ['DELETE', '/pos/users/:id', 'User deleted'],
    createRole: ['POST', '/pos/roles', 'Role added'],
    updateRole: ['PUT', '/pos/roles/:id', 'Role changed'],
    deleteRole: ['DELETE', '/pos/roles/:id', 'Role deleted'],
    changePassword: ['PUT', '/pos/password', 'Own password changed'],
  };
  // WhatsApp autobot: settings, messages and history live in Laravel (WhatsappController), which
  // reads the balances from the books itself. One business at a time.
  const WHATSAPP_ACTIONS = {
    show: ['GET', ''],
    due: ['GET', '/due'],
    byHand: ['POST', '/by-hand', 'WhatsApp reminder sent from own WhatsApp'],
    saveSettings: ['PUT', '/settings', 'WhatsApp settings changed'],
    consent: ['POST', '/consent', 'WhatsApp permission changed'],
    send: ['POST', '/send', 'WhatsApp reminder sent by hand'],
    retry: ['POST', '/retry', 'WhatsApp reminder sent again'],
    history: ['POST', '/history'],
    check: ['POST', '/check'],
    submit: ['POST', '/template', 'WhatsApp message sent to Meta for approval'],
    test: ['POST', '/test', 'WhatsApp test message'],
  };
  handle('db:whatsapp', async (action, { business } = {}, body) => {
    requireOffice();
    if (!accessApi) throw new Error('The WhatsApp autobot is in the web version of the app.');
    const spec = Object.hasOwn(WHATSAPP_ACTIONS, action) ? WHATSAPP_ACTIONS[action] : null;
    if (!spec || !['pets_medic', 'khosa_traders'].includes(business))
      throw new Error('Unknown action');
    const [method, route, logged] = spec;
    const by = signedInUser.id;
    const data = await accessApi(method, `/pos/whatsapp/${business}${route}`, body || undefined);
    if (logged)
      staff.logActivity(
        db,
        by,
        logged,
        [
          business === 'khosa_traders' ? 'Khosa Traders' : 'The Pets Medic',
          (data.changed || data.queued) && `${data.changed || data.queued} customer(s)`,
          action === 'saveSettings' && `automatic ${body?.enabled ? 'on' : 'off'}`,
        ]
          .filter(Boolean)
          .join(' · '),
      );
    return data;
  });
  // ---- deliveries (Khosa Traders, web version: the delivery boys are web accounts) ----
  const riders = async () => {
    if (!accessApi) throw new Error('Deliveries are in the web version of the app.');
    return (await accessApi('GET', '/pos/riders')).riders;
  };
  // Asked from Laravel each time, so an account that was switched off gets nothing.
  const riderOf = async (key) => {
    const rider = (await riders()).find((r) => r.key === key);
    if (!rider) throw new Error('Choose the delivery boy again: that account is not in use.');
    return rider;
  };
  // Notifications on phones (src/web/push.js), web version only. Sent after the entry is saved and never
  // waited for: without internet nothing is held up.
  const push = shared?.push;
  const tellRider = (d, status) => {
    if (!push || !d) return;
    const goods = d.items.map((x) => `${x.name}: ${UNITS.say(x.qty, x.unit)}`).join(', ');
    push.send(
      { posKey: d.rider_key },
      status === 'sent'
        ? {
            title: `New delivery: ${d.customer}`,
            body: [d.address, goods, d.message].filter(Boolean).join('\n').slice(0, 800),
            tag: `r${d.id}`,
          }
        : {
            title: `Cancelled: ${d.no}`,
            body: `${d.customer}. Do not deliver it.`,
            tag: `r${d.id}`,
          },
    );
  };
  // The person who sent it hears what happened, unless they did it themselves.
  const tellSender = (id, before) => {
    const e = push && deliveries.lastEvent(db, id);
    if (!e || e.id === before?.id || e.sender === signedInUser?.id) return;
    const what = { packed: 'is packed', delivered: 'is delivered', cancelled: 'was cancelled' };
    push.send(
      { user: e.sender },
      {
        title: `${e.no} ${what[e.status]}`,
        body: `${e.customer} · ${e.status === 'cancelled' ? e.note : e.rider} · ${e.datetime.slice(11, 16)}`,
        tag: `d${e.id}`,
      },
    );
  };
  handle('db:pushKey', () => push?.publicKey || null);
  handle('db:pushSave', (phone) => {
    if (!push || !signedInUser?.web) return false;
    push.add({ user: signedInUser.id, posKey: signedInUser.web.posKey }, phone);
    return true;
  });
  handle('db:pushRemove', (endpoint) => {
    if (signedInUser) push?.remove(signedInUser.id, String(endpoint || ''));
    return true;
  });
  handle('db:deliveryRiders', async () => {
    const list = await riders();
    const busy = deliveries.busy(books());
    return {
      riders: list.map((r) => ({ ...r, open: busy[r.key] || 0 })),
    };
  });
  handle('db:sendDelivery', async (saleId, input) => {
    const by = ctx();
    const rider = await riderOf(input?.rider);
    const before = deliveries.openFor(db, saleId);
    const id = deliveries.send(db, by, saleId, rider, input, { replace: true });
    if (before && before.rider_key !== rider.key) tellRider(before, 'cancelled');
    tellRider(deliveries.one(db, id), 'sent');
    return id;
  });
  handle('db:deliveries', ({ from, to } = {}) => {
    requireOffice();
    if (!controls.isDay(from) || !controls.isDay(to)) throw new Error('Choose the dates');
    return { now: nowLocal(), rows: deliveries.list(books(), { from, to }) };
  });
  handle('db:cancelDelivery', (id, reason) => {
    requireOffice();
    const done = deliveries.cancel(db, ctx(), id, reason);
    tellRider(done, 'cancelled');
    tellSender(id);
    return done;
  });
  // The owner's side hears of every delivery, a cashier of the ones they sent.
  handle('db:deliveryNews', (since) =>
    deliveries.news(
      books(),
      since,
      signedInUser?.web?.permissions.includes('admin.ownerreport') ? null : (signedInUser?.id ?? 0),
    ),
  );
  handle('db:myDeliveries', () => ({
    now: nowLocal(),
    rows: deliveries.mine(books(), signedInUser.web?.posKey),
  }));
  handle('db:deliveryStep', (id, status, reason) => {
    const before = deliveries.lastEvent(db, id);
    const done = deliveries.step(
      db,
      { ...ctx(), user_id: signedInUser.id },
      id,
      status,
      signedInUser.web?.posKey,
      reason,
    );
    tellSender(id, before);
    return done;
  });
  handle('db:userAccess', async (action, id, body) => {
    if (!accessApi) throw new Error('User accounts are managed in the web version of the app.');
    const spec = Object.hasOwn(USER_ACTIONS, action) ? USER_ACTIONS[action] : null;
    if (!spec) throw new Error('Unknown action');
    const [method, route, logged] = spec;
    if (route.includes(':id') && !(Number.isSafeInteger(id) && id > 0))
      throw new Error('Choose the user or role again');
    const by = signedInUser.id;
    // a changed or deleted account: its phones get nothing more until the app is opened on them again
    const phones =
      push?.inUse() && ['updateUser', 'deleteUser'].includes(action)
        ? (await accessApi('GET', '/pos/access').catch(() => null))?.users?.find((u) => u.id === id)
        : null;
    const data = await accessApi(method, route.replace(':id', String(id)), body || undefined);
    if (phones) push.forgetAccount(phones.posKey);
    if (logged)
      staff.logActivity(
        db,
        by,
        logged,
        [
          data.name,
          data.username && `(${data.username})`,
          data.role,
          data.branches?.length &&
            `sees ${data.branches.includes('*') ? 'all branches' : data.branches.join(', ')}`,
          body?.password && 'new password',
        ]
          .filter(Boolean)
          .join(' '),
      );
    return data;
  });
  handle('db:unlock', (pin) => {
    if (requireLogin) return false;
    officeUser = staff.verifyAdminPin(db, pin);
    return !!officeUser;
  });
  handle('db:lock', () => {
    if (officeUser) staff.logActivity(db, officeUser.id, 'Admin logout');
    officeUser = null;
    return true;
  });
  // ---- staff logins and salaries (src/db/staff.js) ----
  handle('db:counterLogin', (staffId, pin) => {
    if (requireLogin) return null;
    const u = staff.verifyCounterPin(db, staffId, pin);
    if (!u) return null;
    if (counterUser && counterUser.id !== u.id)
      staff.logActivity(db, counterUser.id, 'Counter logout', 'switched to ' + u.staffName);
    counterUser = u;
    return { name: u.staffName, role: u.staffRole };
  });
  handle('db:counterLogout', () => {
    if (requireLogin) return false;
    if (counterUser) staff.logActivity(db, counterUser.id, 'Counter logout');
    counterUser = null;
    return true;
  });
  handle('db:staffList', () => {
    requireOffice();
    return staff.listStaff(books(), { salaries: officeUser.staffRole === 'owner' });
  });
  handle('db:saveStaff', (s) => {
    requireOwner();
    return staff.saveStaff(db, ctx(), s || {});
  });
  handle('db:setStaffPin', (id, pin) => {
    requireOwner();
    return staff.setStaffPin(db, ctx(), id, pin);
  });
  handle('db:setLogins', (on) => {
    requireOwner();
    const r = staff.setLoginsOn(db, ctx(), !!on);
    if (!r) counterUser = null;
    return r;
  });
  // The counter may record an advance (the owner approves by phone beforehand): only for people
  // paid by this PC's counter business. Admin may record for anyone, also from the POS.
  handle('db:recordAdvance', (a) => {
    if (!officeUser && !(signedInUser?.web && adminRole(signedInUser))) {
      const s = db.prepare('SELECT business FROM staff WHERE id = ?').get(Number(a?.staff_id));
      const pcb = onlyBusiness() || place().counter;
      if (s && pcb && s.business !== pcb)
        throw new Error('This person is paid by the other business: record the advance there');
    }
    return staff.recordAdvance(db, ctx({ staff_id: a?.staff_id }), a || {}).ref_id;
  });
  handle('db:salarySheet', (opts) => {
    requireOwner();
    return staff.salarySheet(books(), opts || {});
  });
  handle('db:paySalary', (p) => {
    requireOwner();
    return staff.paySalary(db, ctx({ staff_id: p?.staff_id }), p || {}).ref_id;
  });
  handle('db:staffLedger', (id) => {
    requireOwner();
    return staff.staffLedger(books(), id);
  });
  handle('db:activity', (opts) => {
    requireOwner();
    return staff.activity(books(), opts || {});
  });

  // ---- money postings ----
  const COUNTER_KINDS = {
    sale: transactions.recordSale,
    opd: transactions.recordOpd,
    expense: transactions.recordExpense,
    payment: transactions.recordPayment,
    saleReturn: transactions.recordSaleReturn,
    voucher: transactions.recordVoucher,
    transferOut: transactions.recordTransferOut,
  };
  const OFFICE_KINDS = {
    purchase: transactions.recordPurchase,
    adjustment: transactions.recordAdjustment,
    purchaseReturn: transactions.recordPurchaseReturn,
    count: transactions.recordCount,
  };
  // Bank receipt photos: picked first (kept here in the main process), copied into
  // userData/receipts when the payment is saved. The renderer never names a path itself.
  const receiptDir = path.join(path.dirname(dbPath), 'receipts');
  const pickedReceipts = new Map();
  handle('db:pickReceipt', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow(), {
      title: 'Photo of the bank receipt',
      filters: [{ name: 'Picture or PDF', extensions: ['jpg', 'jpeg', 'png', 'webp', 'pdf'] }],
      properties: ['openFile'],
    });
    if (canceled || !filePaths.length) return null;
    // the browser version can be given any file, whatever its picker was told to show
    if (!/\.(jpe?g|png|webp|pdf)$/i.test(filePaths[0]))
      throw new Error('Choose a picture (JPG, PNG, WEBP) or a PDF');
    const size = fs.statSync(filePaths[0]).size;
    if (size > 15 * 1048576) throw new Error('That file is too big (over 15 MB)');
    const token = `r${Date.now()}`;
    pickedReceipts.set(token, filePaths[0]);
    return { token, name: path.basename(filePaths[0]) };
  });
  const attachReceipt = (payload) => {
    const src = payload && payload.receipt_token && pickedReceipts.get(payload.receipt_token);
    if (!src) return { payload: { ...payload, receipt_file: null }, file: null };
    fs.mkdirSync(receiptDir, { recursive: true });
    const safe = String(payload.bank_ref || 'receipt')
      .replace(/[^\w-]+/g, '_')
      .slice(0, 40);
    const name = `${new Date().toISOString().slice(0, 10)}_${safe}_${Date.now()}${path.extname(src).toLowerCase()}`;
    fs.copyFileSync(src, path.join(receiptDir, name));
    pickedReceipts.delete(payload.receipt_token);
    return { payload: { ...payload, receipt_file: name }, file: path.join(receiptDir, name) };
  };
  handle('db:openReceipt', async (paymentId) => {
    const row = db.prepare('SELECT receipt_file FROM payments WHERE id = ?').get(Number(paymentId));
    if (!row || !row.receipt_file) throw new Error('No receipt photo with this payment');
    const err = await shell.openPath(path.join(receiptDir, path.basename(row.receipt_file)));
    if (err) throw new Error(err);
    return true;
  });
  handle('db:bankReceipts', (opts) => {
    requireOffice();
    return branches.bankReceiptsAll(books(), scopeDir(opts), opts || {});
  });

  handle('db:post', async (kind, payload) => {
    // An invoice sent to a delivery boy: both are saved, or neither.
    if (kind === 'sale' && payload?.delivery) {
      const by = ctx(payload);
      const rider = await riderOf(payload.delivery.rider);
      const [id, delivery] = db.transaction(() => {
        const sale = COUNTER_KINDS.sale(db, by, payload).ref_id;
        return [sale, deliveries.send(db, by, sale, rider, payload.delivery)];
      })();
      tellRider(deliveries.one(db, delivery), 'sent');
      return id;
    }
    if (kind === 'payment') {
      const { payload: p, file } = attachReceipt(payload);
      try {
        return COUNTER_KINDS.payment(db, ctx(p), p).ref_id;
      } catch (e) {
        if (file) fs.rmSync(file, { force: true });
        throw e;
      }
    }
    if (kind === 'voucher' && payload && payload.kind === 'journal') requireOffice();
    // Salaries are paid from the salary sheet (Settings → Staff & salaries), never as a plain expense,
    // so a salary cannot be paid (and counted) twice.
    if (
      kind === 'expense' &&
      /salar|wage/i.test(String(payload?.category || '')) &&
      db.prepare('SELECT 1 FROM staff WHERE salary > 0 AND active = 1').get()
    )
      throw new Error(
        'Salaries are paid from Settings → Staff & salaries (the salary sheet), not as an expense',
      );
    if (COUNTER_KINDS[kind]) return COUNTER_KINDS[kind](db, ctx(payload), payload).ref_id;
    if (OFFICE_KINDS[kind]) {
      requireOffice();
      return OFFICE_KINDS[kind](db, ctx(payload), payload).ref_id;
    }
    if (kind === 'opening') {
      requireOffice();
      return transactions.recordOpening(db, openingCtx(payload), payload).ref_id;
    }
    throw new Error(`Unknown posting "${kind}"`);
  });

  // Reversal needs no PIN for counter entries; stock/opening corrections are office-only.
  handle('db:reverse', (table, id, comment) => {
    if (table === 'salary_payments') requireOwner();
    // What the counter may not reverse without the owner (see controls.js).
    if (!officeUser) {
      const why = controls.counterReverseRefusal(db, table, id);
      if (why) throw new Error(why);
    }
    const onItsWay = table === 'sales' ? deliveries.openFor(db, id) : null;
    const { ref_id } = transactions.reverse(db, ctx(), table, id, comment);
    tellRider(onItsWay, 'cancelled');
    return ref_id;
  });

  // ---- master data ----
  handle('db:saveParty', (p) => {
    // The counter may open a new customer or supplier account (no opening balance) and
    // correct a phone number. Names, types, businesses and balances are office-only.
    if (!officeUser) {
      if (Number(p.opening)) requireOffice();
      if (p.id) {
        const old = db.prepare('SELECT * FROM parties WHERE id = ?').get(p.id);
        if (
          !old ||
          old.name !== p.name ||
          old.type !== p.type ||
          old.business !== p.business ||
          !!old.active !== !!p.active
        )
          requireOffice();
      } else if (!['customer', 'supplier'].includes(p.type)) requireOffice();
      // Only the owner sets a credit limit: the counter's form leaves it as it is.
      p = { ...p };
      delete p.credit_limit;
    }
    return master.saveParty(db, Number(p.opening) ? openingCtx(p) : ctx(p), p);
  });
  handle('db:deleteParty', (id) => {
    requireOffice();
    const done = master.deleteParty(db, id);
    const what = done.type === 'supplier' ? 'Supplier' : 'Customer';
    staff.logActivity(
      db,
      actor()?.id,
      done.erased ? `${what} deleted` : `${what} removed from the list`,
      done.name,
    );
    return done;
  });
  handle('db:saveProduct', (p) => {
    requireOffice();
    // Opening stock is dated at the cut-off; before a cut-off is set it is dated now instead of
    // refusing the product (owner, 2026-12-12: the form must not give errors).
    const opening = Number(p.opening_qty) > 0 && master.getCutoff(db) ? openingCtx(p) : ctx(p);
    const saved =
      p && p._form
        ? master.saveProductFromForm(db, opening, p)
        : master.saveProduct(db, opening, p);
    void productMySql?.flush(); // the MySQL copy; the 15-second check catches every other change
    return saved;
  });
  // The owner's own product fields (Size, Flavour...).
  handle('db:saveProductField', (field) => {
    requireOffice();
    return productFields.saveField(db, field || {});
  });
  handle('db:deleteProductField', (key) => {
    requireOffice();
    return productFields.deleteField(db, key);
  });
  handle('db:deleteProduct', (id) => {
    requireOffice();
    const done = master.deleteProduct(db, ctx(), id);
    staff.logActivity(
      db,
      actor()?.id,
      done.erased ? 'Product deleted' : 'Product removed from the list',
      `${done.code} ${done.name}`,
    );
    void productMySql?.flush();
    return done;
  });
  // The in-app price sheet: all edited rows in one go, after a backup (like an Excel import).
  handle('db:saveProductSheet', (list) => {
    requireOffice();
    const backup = backupDatabase(db, backupDir, 'before_price_sheet');
    return { ...master.saveProductSheet(db, ctx(), list), backup };
  });
  handle('db:productChanges', (opts) => {
    requireOffice();
    return master.productChanges(books(), opts || {});
  });
  // Imports: { dryRun: true } previews without saving; a real import backs the database up first.
  const importer =
    (fn, label, atDate = openingCtx) =>
    (rows, opts = {}) => {
      requireOffice();
      const options = {
        defaultBusiness: opts.defaultBusiness || null,
        onlyBusiness: onlyBusiness(),
      };
      const dated = () => atDate({ business: options.onlyBusiness || options.defaultBusiness });
      if (opts.dryRun) return fn(db, dated(), rows, { ...options, dryRun: true });
      const backup = backupDatabase(db, backupDir, `before_${label}_import`);
      return { ...fn(db, dated(), rows, options), backup };
    };
  // Products need no cut-off date (same rule as the product form): without one, opening stock is
  // dated now and the preview says so. Party balances still wait for the cut-off.
  handle(
    'db:importProducts',
    importer(
      (...args) => {
        const result = master.importProducts(...args);
        if (result.opened && !master.getCutoff(db))
          result.warnings.unshift({
            line: '',
            name: 'Opening stock',
            msg: 'No cut-off date is set, so the opening stock is dated today. To date it earlier, cancel and set the date first (Settings → Opening balances)',
          });
        return result;
      },
      'product',
      (p) => (master.getCutoff(db) ? openingCtx(p) : ctx(p)),
    ),
  );
  handle('db:importParties', importer(master.importParties, 'party'));
  handle('db:setCutoff', (date) => {
    requireOffice();
    master.setCutoff(db, date);
    return true;
  });
  handle('db:saveUi', (patch) => {
    requireOffice();
    const p = { ...(patch || {}) };
    if (p.controls) p.controls = controls.cleanControls(p.controls);
    if ('accountRules' in p) p.accountRules = accountAlerts.cleanRules(p.accountRules);
    master.saveUi(db, p);
    return true;
  });
  // PC clock earlier than the last saved entry: dates of new entries would be wrong.
  handle('db:clockCheck', () => reports.clockCheck(db));
  // Prints a document the screen built (vaccination card). The print window runs no scripts.
  handle('db:printDoc', (html) => printHtml(rpFormat.reportPage(html || ''), { silent: false }));
  handle('db:setPin', (pin) => {
    requireOffice();
    // own PIN: must differ from everyone else's (the admin login finds the person by PIN)
    const me = db.prepare('SELECT id FROM staff WHERE user_id = ?').get(officeUser.id);
    if (me) return staff.setStaffPin(db, ctx(), me.id, pin);
    master.setPin(db, officeUser.id, pin);
    return true;
  });

  // ---- the business this PC's counter works for. The owner sets it in Settings → This PC
  // (the owner header switch only changes the owner's view); the counter cannot.
  handle('db:setCounterBusiness', (b) => {
    requireOffice();
    if (!['pets_medic', 'khosa_traders'].includes(b)) throw new Error('Unknown business');
    master.setSetting(db, 'counter_business', b);
    return true;
  });

  // ---- stock received at the counter (paperwork until the owner approves it with costs) ----
  handle('db:saveStockReceipt', (r) => {
    const { payload, file } = attachReceipt({
      ...(r || {}),
      bank_ref: 'stock_' + String((r && r.bill_no) || 'bill'),
    });
    try {
      return receiving.recordStockReceipt(db, ctx(payload), {
        ...payload,
        bill_file: payload.receipt_file,
      });
    } catch (e) {
      if (file) fs.rmSync(file, { force: true });
      throw e;
    }
  });
  const receiptBranch = (id) =>
    db.prepare('SELECT branch_id FROM stock_receipts WHERE id = ?').get(Number(id)) || {};
  handle('db:approveStockReceipt', (id, input) => {
    requireOffice();
    return receiving.approveStockReceipt(
      db,
      { ...ctx(input || {}), ...receiptBranch(id) },
      Number(id),
      input || {},
    );
  });
  handle('db:rejectStockReceipt', (id, reason) => {
    requireOffice();
    return receiving.rejectStockReceipt(db, { ...ctx(), ...receiptBranch(id) }, Number(id), reason);
  });
  handle('db:openStockBill', async (id) => {
    const row = db.prepare('SELECT bill_file FROM stock_receipts WHERE id = ?').get(Number(id));
    if (!row || !row.bill_file) throw new Error('No photo of the bill with this delivery');
    const err = await shell.openPath(path.join(receiptDir, path.basename(row.bill_file)));
    if (err) throw new Error(err);
    return true;
  });

  // ---- orders (paperwork, no money) ----
  handle('db:saveOrder', (o) => transactions.recordOrder(db, ctx(o || {}), o || {}));
  handle('db:orderStatus', (id, status, opts) =>
    transactions.setOrderStatus(db, Number(id), status, opts || {}),
  );

  // ---- Retail Plus history (a read-only copy kept beside the books, never posted into them) ----
  handle('db:historyImport', async () => {
    requireOffice();
    const win = BrowserWindow.getFocusedWindow();
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: 'Choose the Retail Plus export folder',
      properties: ['openDirectory'],
    });
    if (canceled || !filePaths.length) return null;
    const info = historyModule.importFolder(filePaths[0], historyPath);
    master.setSetting(db, 'rp_history', JSON.stringify(info));
    return info;
  });
  // Read Retail Plus directly on the PC where it runs: the export script (shipped inside the app)
  // runs in PowerShell, writes every table to CSV in userData, then the folder is brought in as
  // above. A SQL password, if needed, is passed to that one run in its environment: never saved,
  // never logged. Progress lines go to the window as 'rp:progress'.
  let rpRunning = false;
  handle('db:retailPlusRead', async (login) => {
    requireOffice();
    if (process.platform !== 'win32') throw new Error('Retail Plus runs on Windows only');
    if (rpRunning) throw new Error('Already reading Retail Plus');
    rpRunning = true;
    const { spawn } = require('node:child_process');
    const os = require('node:os');
    const stamp = new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16)
      .replace(/[-:T]/g, '');
    const outDir = path.join(path.dirname(dbPath), 'retailplus_exports', stamp);
    const script = path.join(os.tmpdir(), `petsmedic-rp-${process.pid}.ps1`);
    const win = BrowserWindow.getAllWindows()[0];
    const say = (line) => {
      try {
        win && win.webContents.send('rp:progress', line);
      } catch {
        /* window closed */
      }
    };
    try {
      // The script lives in the app (inside app.asar); PowerShell needs a real file.
      // Written with a byte-order mark so Windows PowerShell 5.1 reads it as UTF-8.
      const text = fs
        .readFileSync(path.join(__dirname, '..', '..', 'scripts', 'export-retailplus.ps1'), 'utf8')
        .replace(/^\uFEFF/, '');
      fs.writeFileSync(script, '\uFEFF' + text);
      const args = [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        script,
        '-OutDir',
        outDir,
        '-NoPrompt',
      ];
      if (login && login.user) args.push('-User', String(login.user));
      const env = { ...process.env };
      if (login && login.password) env.RP_SQL_PASSWORD = String(login.password);
      const log = [];
      const code = await new Promise((resolve, reject) => {
        const ps = spawn('powershell.exe', args, { env, windowsHide: true });
        let buf = '';
        const onData = (d) => {
          buf += d.toString();
          const lines = buf.split(/\r?\n/);
          buf = lines.pop();
          for (const l of lines)
            if (l.trim()) {
              log.push(l);
              say(l);
            }
        };
        ps.stdout.on('data', onData);
        ps.stderr.on('data', onData);
        ps.on('error', reject);
        ps.on('close', (c) => {
          if (buf.trim()) {
            log.push(buf);
            say(buf);
          }
          resolve(c);
        });
      });
      const needs = log.find((l) => l.startsWith('NEEDS_SQL_LOGIN:'));
      if (code === 3 && needs) return { needsLogin: needs.split(':').slice(1).join(':').trim() };
      if (code === 4) return { loginRefused: true };
      if (code !== 0 || !fs.existsSync(path.join(outDir, 'manifest.json'))) {
        const stop = log.find((l) => /STOPPED|Could not find/.test(l));
        throw new Error(
          stop
            ? stop.replace(/^STOPPED:\s*/, '')
            : 'Retail Plus could not be read (see the lines above)',
        );
      }
      say('Bringing the tables into the app…');
      const info = historyModule.importFolder(outDir, historyPath);
      master.setSetting(db, 'rp_history', JSON.stringify(info));
      return { info, folder: outDir };
    } finally {
      rpRunning = false;
      fs.rmSync(script, { force: true });
    }
  });
  handle('db:customerPurchases', (o = {}) => {
    requireOffice();
    const day = (d) => (isDay(d) ? d : undefined);
    const opts = {
      party_id: Number(o.party_id),
      from: day(o.from),
      to: day(o.to),
      rp_id: o.rp_id,
    };
    if (!o.src) return custHistory.purchases(books(), oldBooks(), opts);
    // a customer kept in another branch's books (src = its code): read from that branch's copy
    return branches.withSources(books(), visibleDir(), (sources) => {
      const s = sources.find((x) => !x.self && x.info.code === o.src);
      if (!s) throw new Error('The books of that branch are not here');
      return custHistory.purchases(s.db, null, opts);
    });
  });
  handle('db:historyQuery', (what, opts) => {
    requireOffice();
    return historyModule.query(oldBooks(), what, opts || {});
  });

  // ---- closing days and months ----
  // A day's summary is kept with the close, so the closed figures can always be shown again.
  const daySummary = (day) =>
    Object.fromEntries(
      ['pets_medic', 'khosa_traders'].map((b) => [
        b,
        reports.periodSummary(books(), { from: day, to: day, business: b }),
      ]),
    );
  handle('db:closeDay', (day) => {
    const c = ctx();
    const counted = db
      .prepare(
        'SELECT count(*) n FROM cash_counts WHERE branch_id = ? AND substr(datetime, 1, 10) = ?',
      )
      .get(c.branch_id, day).n;
    if (!counted) throw new Error('Count the cash first (the count is saved with the close)');
    return periodsModule.closeDay(db, c, day, { summary: daySummary(day) });
  });
  handle('db:reopenDay', (day, note) => periodsModule.reopenDay(db, ctx(), day, note));
  handle('db:closeMonth', (month, note) => {
    requireOffice();
    const from = `${month}-01`,
      to = `${month}-31`;
    const summary = Object.fromEntries(
      ['pets_medic', 'khosa_traders'].map((b) => [
        b,
        reports.periodSummary(books(), { from, to, business: b }),
      ]),
    );
    return periodsModule.closeMonth(db, ctx(), month, { note: note || null, summary });
  });
  handle('db:reopenMonth', (month, note) => {
    requireOffice();
    return periodsModule.reopenMonth(db, ctx(), month, note);
  });
  handle('db:periods', () => {
    const h = periodsModule.history(books(), ctx().branch_id);
    // The counter sees when days were closed, never the figures stored with them.
    if (!officeUser) for (const list of [h.days, h.months]) for (const r of list) delete r.summary;
    return h;
  });

  // ---- pets and reminder messages (no money, no cost: the counter may use them) ----
  handle('db:savePet', (p) => master.savePet(db, p || {}));
  handle('db:logMessage', (m) => master.logMessage(db, ctx(), m || {}));
  // Opens WhatsApp (desktop app or web) with the message typed in; the person presses Send.
  handle('db:openWhatsApp', async (phone, text) => {
    const digits = String(phone || '').replace(/\D/g, '');
    const intl = digits.startsWith('92')
      ? digits
      : digits.startsWith('0')
        ? '92' + digits.slice(1)
        : digits.length === 10
          ? '92' + digits
          : digits;
    if (intl.length < 11) throw new Error('No usable WhatsApp number on this account');
    await shell.openExternal(`https://wa.me/${intl}?text=${encodeURIComponent(text || '')}`);
    return intl;
  });

  // ---- branch files: each branch PC sends its books, any other PC can read them all ----
  const syncBranchChange = async (branch) => {
    if (branchMySql && !(await branchMySql.flush(true))) return { ...branch, mysqlPending: true };
    return branch;
  };
  handle('db:createBranch', (branch) => {
    requireOffice();
    return syncBranchChange(branches.createBranch(db, branch || {}));
  });
  handle('db:updateBranch', (id, branch) => {
    requireOffice();
    requireBranch(id);
    return syncBranchChange(branches.updateBranch(db, id, branch || {}, branchDir));
  });
  handle('db:deleteBranch', (id) => {
    requireOffice();
    requireBranch(id);
    return syncBranchChange(branches.deleteBranch(db, id, branchDir));
  });
  // The branch is locked once chosen: with entries on the PC, a change needs the Admin PIN typed
  // again and a reason, and the database is backed up first.
  handle('db:setThisBranch', (id, opts = {}) => {
    requireOffice();
    requireBranch(id);
    const locked = branches.branchLocked(db);
    const changing = Number(id) !== branches.thisBranch(db).id;
    const pinOk = opts.pin != null && !!master.verifyPin(db, String(opts.pin));
    if (locked && changing && pinOk && String(opts.reason || '').trim())
      backupDatabase(db, backupDir, 'before_branch_change');
    return branches.setThisBranch(db, id, {
      pinOk,
      reason: opts.reason,
      user_id: officeUser?.id ?? null,
    });
  });
  // What this screen works as, and whether it is locked to it. Only screens.json changes: no row of
  // the books does.
  handle('db:setScreenPlace', (code, pin, locked) => {
    requireOffice();
    if (branches.isHeadOffice(db)) throw new Error('The online dashboard makes no entries.');
    const to = db
      .prepare('SELECT id, code, name, business FROM branches WHERE code = ?')
      .get(String(code || ''));
    if (!to) throw new Error('Choose a place from the list');
    if ((onlyBusiness() && to.business !== onlyBusiness()) || !seesBranch(to.code))
      throw new Error('You do not have access to that place.');
    const now = Date.now();
    if (now >= loginAttempts.until) loginAttempts.count = 0;
    if (loginAttempts.count >= 5)
      throw new Error('Too many wrong codes. Wait a minute and try again.');
    if (pin == null || !master.verifyPin(db, String(pin))) {
      loginAttempts.count++;
      loginAttempts.until = now + 60_000;
      throw new Error('Wrong owner code. Nothing was changed.');
    }
    loginAttempts.count = 0;
    const id = screenId(true);
    const was = place();
    screenPlaces.set(
      id,
      to.code,
      signedInUser?.web?.name || officeUser?.name || 'Admin',
      was.code || (was.counter === 'khosa_traders' ? 'KT' : was.clinic),
      locked === true,
    );
    return { code: to.code, name: to.name, business: to.business, locked: locked === true };
  });
  // The Pets Medic's branch on this PC: a clinic, or '*' for all of them.
  handle('db:setClinic', (code, opts = {}) => {
    requireOffice();
    if (code !== '*' && !seesBranch(String(code)))
      throw new Error('You do not have access to that branch.');
    const pinOk = opts.pin != null && !!master.verifyPin(db, String(opts.pin));
    if (pinOk && String(opts.reason || '').trim())
      backupDatabase(db, backupDir, 'before_branch_change');
    return branches.setClinic(db, code, {
      pinOk,
      reason: opts.reason,
      user_id: officeUser?.id ?? null,
    });
  });
  // Any PC (the counter too, at day end) can write its branch file, e.g. to a USB stick.
  // With { day } it also writes that day's Excel workbook next to it, under the same name.
  const exportDir = () =>
    master.getSetting(db, 'branch_export_dir', null) ||
    require('electron').app.getPath('documents');
  const excelBiz = (business) =>
    onlyBusiness() ||
    (['pets_medic', 'khosa_traders'].includes(business) ? business : place().counter);
  const excelFor = (from, to, business) =>
    workbook.branchSheets(books(), {
      from,
      to,
      business: excelBiz(business),
      branch: branches.thisBranch(books()),
    });
  // Title line for the formatted workbook: business, branch and the dates
  const excelOpts = (from, to, business) => {
    const biz = excelBiz(business);
    const dmy = (d) => d.split('-').reverse().join('/');
    return {
      business: biz,
      title: biz === 'khosa_traders' ? 'Khosa Traders' : 'The Pets Medic',
      subtitle: `${branches.placeName(books(), biz)} · ${from === to ? dmy(from) : dmy(from) + ' to ' + dmy(to)}`,
    };
  };
  // Shared, tested check (the old copy here had lost its backslashes, so "This branch in
  // Excel" always failed and the day-end Excel was never written).
  const isDay = controls.isDay;
  handle('db:exportBranchFile', async (opts) => {
    // One Excel workbook (owner, 2026-12-07): the day's sheets for people, the whole books
    // packed in a hidden sheet for the app on any other PC.
    const day = opts && isDay(opts.day) ? opts.day : null;
    const shown =
      day ||
      new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const { canceled, filePath } = await dialog.showSaveDialog(BrowserWindow.getFocusedWindow(), {
      title: day ? 'Save the day file (Excel)' : 'Save the branch file (Excel)',
      defaultPath: path.join(
        exportDir(),
        `${branches.thisBranch(db).code}_${shown}${branches.XLSX_EXT}`,
      ),
      filters: [{ name: 'Excel branch file', extensions: ['xlsx'] }],
    });
    if (canceled || !filePath) return null;
    const file = /\.xlsx$/i.test(filePath) ? filePath : `${filePath}.xlsx`;
    const b = branches.thisBranch(db);
    const readMe = [
      ['Read me'],
      [],
      ['Branch', b.name],
      ['Made', new Date().toLocaleString('en-GB')],
      ['Sheets show', shown.split('-').reverse().join('/')],
      [],
      ['How to use this file'],
      ['People', 'Open it in Excel and read the sheets.'],
      ['The app', 'Any other PC: Admin → All branches → Bring in branch files, pick this file.'],
      [
        'Note',
        'The app reads the full books packed inside this file; editing the sheets does not change them.',
      ],
    ];
    const info = branches.exportBranchFile(db, file, {
      appVersion: APP_VERSION,
      sheets: { 'Read me': readMe, ...excelFor(shown, shown) },
      ...excelOpts(shown, shown),
    });
    master.setSetting(db, 'branch_export_dir', path.dirname(file));
    return { file, name: path.basename(file), info };
  });
  // This branch's sales, OPD, expenses, recoveries and stock in Excel (selling figures only).
  handle('db:exportBranchExcel', async (opts) => {
    const from = isDay(opts && opts.from) ? opts.from : null;
    const to = isDay(opts && opts.to) ? opts.to : from;
    if (!from) throw new Error('Pick the dates');
    const code = branches.thisBranch(db).code;
    const { canceled, filePath } = await dialog.showSaveDialog(BrowserWindow.getFocusedWindow(), {
      title: 'Save the Excel file',
      defaultPath: path.join(
        exportDir(),
        `${code}_${from === to ? from : from + '_to_' + to}.xlsx`,
      ),
      filters: [{ name: 'Excel', extensions: ['xlsx'] }],
    });
    if (canceled || !filePath) return null;
    workbook.writeWorkbook(
      filePath,
      excelFor(from, to, opts && opts.business),
      excelOpts(from, to, opts && opts.business),
    );
    master.setSetting(db, 'branch_export_dir', path.dirname(filePath));
    return path.basename(filePath);
  });
  // Only files picked in the dialog may be brought in (the renderer never names a path itself).
  const pickedBranchFiles = new Set();
  handle('db:pickBranchFiles', async () => {
    requireOffice();
    const { canceled, filePaths } = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow(), {
      title: 'Bring in branch files',
      filters: [
        { name: 'Branch file (Excel, or older .pmbranch)', extensions: ['xlsx', 'pmbranch'] },
      ],
      properties: ['openFile', 'multiSelections'],
    });
    if (canceled) return [];
    return filePaths.map((f) => {
      pickedBranchFiles.add(f);
      return f;
    });
  });
  handle('db:importBranchFile', (file, opts) => {
    requireOffice();
    if (!pickedBranchFiles.has(file)) throw new Error('Pick the file again');
    const r = branches.importBranchFile(db, ctx(), file, branchDir, {
      allowOlder: !!(opts && opts.allowOlder),
      maySee: seesBranch,
    });
    pickedBranchFiles.delete(file);
    return r;
  });
  handle('db:branchFiles', () => {
    requireOffice();
    const recent = books()
      .prepare(
        `SELECT i.created_at, i.file_name, i.exported_at, i.last_entry, b.name, b.code FROM branch_imports i JOIN branches b ON b.id = i.branch_id ORDER BY i.id DESC LIMIT 20`,
      )
      .all()
      .filter((r) => seesBranch(r.code));
    return {
      files: branchFileStatus(),
      recent,
      thisBranch: branches.thisBranch(db),
      entries: books().prepare('SELECT count(*) n FROM ledger').get().n,
      locked: branches.branchLocked(db),
      clinic: branches.clinicSetting(db),
      branchChanges: branches.branchChanges(db),
      screen: place(),
      lock: lockedTo(),
      screenLog: screenPlaces.log().slice(0, 5),
    };
  });
  // The owner's monthly report (all branches, both businesses, with red flags).
  handle('db:ownerReport', (opts) => {
    requireOffice();
    return ownerReportFor(opts);
  });
  const ownerReportFor = (opts) => {
    const rep = ownerReport.ownerReport(books(), visibleDir(opts?.business), opts || {});
    // Periods before these books began: the Retail Plus totals, shown beside the report, never posted.
    // the Returns tile: the report's period, the one it is compared with, and today
    const sums = (range) => {
      const sum = {};
      for (const b of ['pets_medic', 'khosa_traders']) {
        const rows = drill
          .returnsList(books(), visibleDir(b), {
            from: range.from,
            to: range.to,
            business: b,
            branch: opts && opts.branch,
          })
          .filter((x) => !x.reversed);
        sum[b] = { count: rows.length, total: round2(rows.reduce((a, x) => a + x.total, 0)) };
      }
      return sum;
    };
    const now = nowLocal().slice(0, 10);
    rep.returns = { cur: sums(rep.cur), prev: sums(rep.prev), today: sums({ from: now, to: now }) };
    rep.old = historyModule.forPeriods(oldBooks(), master.getCutoff(db), rep.cur, rep.prev);
    return rep;
  };
  // While an admin is still at the POS the dashboard's first page is worked out, so it opens at
  // once. The figures stay here: nothing is sent to the counter.
  handle('db:warm', async (opts) => {
    const may = signedInUser?.web?.permissions.includes('admin.ownerreport');
    if (!may || officeUser) return true;
    const web = askedBy();
    web[3] = signedInUser.id;
    web[4] = signedInUser.staffRole;
    await answers.answer('db:ownerReport', [opts], web, () => ownerReportFor(opts));
    return true;
  });
  // The audit trail behind any figure, any record in full, any party's account, any day
  // (this PC and every branch file; read only). See src/db/drill.js.
  // the entries behind a figure: the books of the drop-down the figure was read with
  const drillDir = (spec) => (spec?.scope ? scopeDir(spec) : visibleDir(spec?.business));
  handle('db:trace', (spec) => {
    requireOffice();
    return drill.trace(books(), drillDir(spec), spec || {});
  });
  handle('db:traceLines', (spec) => {
    requireOffice();
    return drill.lines(books(), drillDir(spec), { ...(spec || {}), withCost: true });
  });
  handle('db:traceParties', (spec) => {
    requireOffice();
    return drill.parties(books(), drillDir(spec), spec || {});
  });
  handle('db:statementOf', (spec) => {
    requireOffice();
    return drill.statement(books(), visibleDir(spec?.business), spec || {});
  });
  handle('db:entry', (spec) => {
    requireOffice();
    return drill.entry(books(), visibleDir(spec?.business), spec || {});
  });
  // a document by its number, in this PC's books and the branches this person may see
  handle('db:findDocument', (spec) => {
    requireOffice();
    return drill.findDocument(books(), visibleDir(), { ...(spec || {}), business: onlyBusiness() });
  });
  handle('db:latestDay', (business, o) => {
    requireOffice();
    return drill.latestDay(books(), scopeDir({ business, scope: o?.scope }));
  });
  handle('db:dayBook', (spec) => {
    requireOffice();
    if (spec?.view === 'cash') return drill.dayBook(scopeBooks(spec), scopeDir(spec), spec);
    return drill.dayBook(books(), scopeDir(spec), spec || {});
  });
  handle('db:dayEnd', (spec) => {
    requireOffice();
    return drill.dayEnd(books(), visibleDir(spec?.business), spec || {});
  });
  // the Business report's Sales summary for its own dates
  handle('db:soldBetween', (spec) => {
    requireOffice();
    return drill.soldBetween(books(), visibleDir(spec?.business), spec || {});
  });
  // The Period report pop-up in the dashboard: the entries of every branch (or one), as the counter
  // sees them (no cost). Ids are per branch, so two branches' customer 5 stay two customers.
  handle('db:periodBooks', (spec) => {
    requireOffice();
    const { business, from, to, branch } = spec || {};
    if (!['pets_medic', 'khosa_traders'].includes(business)) throw new Error('Pick the business');
    for (const d of [from, to])
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) throw new Error('Pick both dates');
    return branches.withSources(books(), visibleDir(business), (all) => {
      const places = all.map((s) => ({ code: s.info.code, name: s.info.name }));
      const picked = branch ? all.filter((s) => s.info.code === branch) : all;
      const out = {
        places,
        branch: picked.length === 1 ? picked[0].info.name : 'All branches',
        parties: [],
        products: [],
      };
      const lists = ['sales', 'opd', 'expenses', 'payments', 'vouchers', 'advances'];
      for (const k of lists) out[k] = [];
      for (const s of picked) {
        const state = branches.remember(s, `counter|${business}`, () =>
          loadState(s.db, { office: false }),
        );
        const at = (id) => (id == null ? id : `${s.info.code}:${id}`);
        const line = (l) => ({ ...l, productId: at(l.productId) });
        for (const p of state.parties) out.parties.push({ id: at(p.id), name: p.name });
        for (const p of state.products)
          out.products.push({ id: at(p.id), name: p.name, unit: p.unit, category: p.category });
        for (const k of lists)
          for (const x of state[k] || [])
            if (x.business === business && x.date >= from && x.date <= to)
              out[k].push({
                ...x,
                customerId: at(x.customerId),
                partyId: at(x.partyId),
                ...(x.lines && { lines: x.lines.map(line) }),
                ...(x.products && { products: x.products.map(line) }),
              });
      }
      return out;
    });
  });
  // What each cashier did on one day, and one person's shift in full (src/db/shifts.js).
  handle('db:cashierShifts', (spec) => {
    requireOffice();
    return {
      people: shifts.list(books(), visibleDir(spec?.business), spec || {}),
      closings: shifts.closings(books(), visibleDir(spec?.business), spec || {}),
    };
  });
  handle('db:cashierShift', (spec) => {
    requireOffice();
    return shifts.detail(books(), visibleDir(spec?.business), spec || {});
  });
  handle('db:returnsList', (spec) => {
    requireOffice();
    const s = spec || {};
    for (const d of [s.from, s.to])
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) throw new Error('Pick both dates');
    return drill.returnsList(books(), visibleDir(s.business), s);
  });
  handle('db:combined', (opts) => {
    requireOffice();
    return branches.combined(books(), visibleDir(opts?.business), opts || {});
  });

  // ---- online sync (src/main/syncservice.js, src/db/sync.js) ----
  // Branch PCs send their books when there is internet; the owner's PC keeps live copies of
  // every branch in branchDir, where the group reports already look.
  const syncService =
    (shared && shared.syncService) ||
    createSyncService({
      db,
      userData: path.dirname(dbPath),
      branchDir,
      appVersion: APP_VERSION,
      safeStorage: require('electron').safeStorage,
    });
  if (shared) shared.syncService = syncService;
  // Anyone may see whether this PC is sending (no keys, no figures in it).
  const syncLines = (s) => {
    if (s?.receive?.branches)
      s.receive.branches = s.receive.branches.filter((b) => seesBranch(b.code));
    return s;
  };
  handle('db:syncStatus', () => syncLines(syncService.status()));
  handle('db:syncSettings', () => {
    requireOffice();
    return syncService.settings();
  });
  handle('db:saveSyncSettings', (s) => {
    requireOwner();
    return Promise.resolve(syncService.save(s || {})).then(syncLines);
  });
  handle('db:syncNow', () => {
    requireOffice();
    return syncService.now().then(syncLines);
  });
  // Products across branches for a period (owner): high / low runners, not sold, stuck stock.
  handle('db:groupProducts', (opts) => {
    requireOffice();
    return groupProducts.groupProducts(
      books(),
      opts?.scope ? scopeDir(opts) : visibleDir(opts?.business || 'pets_medic'),
      opts || {},
    );
  });

  // ---- update from USB (owner only) ----
  let pendingUpdate = null;
  handle('db:pickUpdate', async () => {
    requireOffice();
    const { canceled, filePaths } = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow(), {
      title: 'Choose the update file',
      filters: [{ name: 'Pets Medic update', extensions: ['pmupdate'] }],
      properties: ['openFile'],
    });
    if (canceled || !filePaths.length) return null;
    pendingUpdate = updater.inspect(filePaths[0], APP_VERSION);
    return pendingUpdate;
  });
  handle('db:applyUpdate', async () => {
    requireOffice();
    const { app } = require('electron');
    if (!pendingUpdate) throw new Error('Choose the update file first');
    if (!app.isPackaged) throw new Error('Updates only work in the installed app');
    const backup = backupDatabase(db, backupDir, `before_update_${pendingUpdate.version}`);
    const swap = updater.stage(pendingUpdate.file, {
      resourcesDir: process.resourcesPath,
      exePath: process.execPath,
      pid: process.pid,
    });
    if (!(await swap.started))
      throw new Error('Windows did not start the update. Nothing was changed: try again.');
    // The swap script waits for the app to be gone. Closing the windows runs the normal close
    // (backup on close, database closed, quit); if something keeps the app alive, leave anyway.
    setTimeout(() => {
      for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.destroy();
      app.quit();
      setTimeout(() => app.exit(0), 3000);
    }, 800);
    return { version: pendingUpdate.version, backup: path.basename(backup) };
  });
  handle('db:appVersion', () => APP_VERSION);

  // ---- stock transfers between branches ----
  // The sender saves the transfer file (USB or WhatsApp) and prints the delivery note.
  handle('db:saveTransferNote', async (id) => {
    const note = transactions.transferNote(db, Number(id));
    const { canceled, filePath } = await dialog.showSaveDialog(BrowserWindow.getFocusedWindow(), {
      defaultPath: `Transfer ${note.transfer_no} to ${note.to_branch.name}.pmtransfer`,
      filters: [{ name: 'Transfer file', extensions: ['pmtransfer'] }],
    });
    if (canceled || !filePath) return null;
    fs.writeFileSync(filePath, JSON.stringify(note, null, 2));
    return path.basename(filePath);
  });
  handle('db:printTransferNote', (id) =>
    printHtml(transferNoteHtml(transactions.transferNote(db, Number(id))), { silent: false }),
  );
  // Receiving is two steps: read the file (preview), then confirm. The note stays here in the
  // main process between the two, so what is posted is exactly what was in the file.
  let pendingTransfer = null;
  handle('db:readTransferFile', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow(), {
      title: 'Open the transfer file',
      filters: [{ name: 'Transfer file', extensions: ['pmtransfer', 'json'] }],
      properties: ['openFile'],
    });
    if (canceled || !filePaths.length) return null;
    let note;
    try {
      note = JSON.parse(fs.readFileSync(filePaths[0], 'utf8'));
    } catch {
      throw new Error('That file could not be read as a transfer file');
    }
    if (note.format !== 'petsmedic-transfer-v1') throw new Error('That is not a transfer file');
    if (onlyBusiness() && note.business !== onlyBusiness())
      throw new Error('That transfer belongs to the other business');
    pendingTransfer = note;
    const byCode = db.prepare('SELECT id FROM products WHERE code = ? AND business = ?');
    const received = db
      .prepare(
        "SELECT 1 FROM stock_transfers WHERE transfer_no = ? AND direction = 'in' AND reversed_of IS NULL",
      )
      .get(note.transfer_no);
    return {
      transferNo: note.transfer_no,
      date: note.date,
      business: note.business,
      from: note.from_branch,
      to: note.to_branch,
      note: note.note,
      forThisBranch: note.to_branch.id === ctx({ business: note.business }).branch_id,
      alreadyReceived: !!received,
      lines: note.lines.map((l) => ({
        code: l.code,
        name: l.name,
        unit: l.unit,
        qty: l.qty,
        known: !!byCode.get(l.code, note.business),
      })),
    };
  });
  handle('db:receiveTransfer', (opts = {}) => {
    if (!pendingTransfer) throw new Error('Open the transfer file first');
    if (opts.create_missing) requireOffice();
    const r = transactions.recordTransferIn(
      db,
      ctx({ business: pendingTransfer.business }),
      pendingTransfer,
      opts,
    );
    pendingTransfer = null;
    return { id: r.ref_id, short: r.short };
  });

  // ---- backups ----
  handle('db:backupStatus', () => autoBackup.status(db, backupDir));
  handle('db:setBackupFolder', async (clear) => {
    requireOffice();
    if (clear) {
      master.setSetting(db, 'backup_copy_dir', '');
      return null;
    }
    const { canceled, filePaths } = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow(), {
      title: 'Second backup folder (another drive or a USB stick)',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (canceled || !filePaths.length) return null;
    // try the folder now: a wrong path would otherwise show only as a failed copy later
    const trial = path.join(filePaths[0], `.petsmedic-test-${process.pid}`);
    try {
      fs.mkdirSync(filePaths[0], { recursive: true });
      fs.writeFileSync(trial, 'ok');
      fs.rmSync(trial, { force: true });
    } catch {
      throw new Error(`Backups cannot be saved in ${filePaths[0]}: check the drive and the folder`);
    }
    master.setSetting(db, 'backup_copy_dir', filePaths[0]);
    autoBackup.backupNow(db, backupDir, 'manual');
    return filePaths[0];
  });

  // Restore a backup (Settings → Backups; src/db/restore.js). The books are replaced at the next
  // start, after a safety backup; only a file from the list or one just picked may be used.
  let pickedBackup = null;
  const backupFolders = () => [
    ['this PC', backupDir],
    ['second folder', master.getSetting(db, 'backup_copy_dir', '')],
  ];
  handle('db:backupList', () => {
    requireOffice();
    const here = Number(master.getSetting(db, 'current_branch_id', '1'));
    return {
      list: restoreDb
        .listBackups(backupFolders(), { maxVersion: MIGRATIONS.length })
        .map((b) => ({ ...b, otherBranch: b.ok && b.branchId !== here })),
      log: restoreDb.restoreLog(db).slice(-5).reverse(),
    };
  });
  handle('db:pickBackupFile', async () => {
    requireOffice();
    const { canceled, filePaths } = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow(), {
      title: 'Choose a backup (petsmedic_….sqlite)',
      filters: [{ name: 'Pets Medic backup', extensions: ['sqlite'] }],
      properties: ['openFile'],
    });
    if (canceled || !filePaths.length) return null;
    pickedBackup = filePaths[0];
    const here = Number(master.getSetting(db, 'current_branch_id', '1'));
    const b = restoreDb.describe(pickedBackup, { maxVersion: MIGRATIONS.length });
    return {
      ...b,
      where: 'picked',
      label: restoreDb.labelOf(b.name),
      otherBranch: b.ok && b.branchId !== here,
    };
  });
  handle('db:restoreBackup', async (file, opts = {}) => {
    requireOffice();
    const chosen = String(file || '');
    const listed = restoreDb
      .listBackups(backupFolders(), { maxVersion: MIGRATIONS.length, limit: 1000 })
      .some((b) => b.file === chosen);
    if (!listed && chosen !== pickedBackup) throw new Error('Choose the backup from the list.');
    const who = db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(ctx().user_id);
    const done = restoreDb.stageRestore(db, dbPath, chosen, {
      backupDir,
      backupDatabase,
      maxVersion: MIGRATIONS.length,
      user: who || null,
      reason: opts.reason,
    });
    const restart =
      restartApp ||
      (() => {
        const { app } = require('electron');
        app.relaunch();
        for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.destroy();
        app.quit();
        setTimeout(() => app.exit(0), 3000);
      });
    setTimeout(restart, 700); // the answer reaches the screen first
    return { name: done.name, lastEntry: done.lastEntry, safety: done.safetyName };
  });

  // Day-close count: staff enter what they counted; they never see the expected figure.
  handle('db:cashCount', (payload) => transactions.recordCashCount(db, ctx(), payload || {}));
  // Day summary: only after a count, so the count itself stays blind.
  handle('db:daySummary', (day) => {
    const { branch_id } = ctx();
    const shown = reports.daySummary(db, branch_id, String(day || ''));
    if (onlyBusiness()) shown.lateCorrections = reports.lateCorrections(books(), branch_id, day);
    return shown;
  });
  // Statement or day summary saved as a PNG picture (to send on WhatsApp).
  handle('db:savePicture', (html, opts) =>
    savePicture(rpFormat.reportPage(html || ''), opts || {}),
  );
  handle('db:savePdf', (html, opts) => savePdf(rpFormat.reportPage(html || ''), opts || {}));
  // The account ledger in the business's ledger layout (Khosa Traders: logo, QR), saved as PDF.
  // A statement = the account's old Retail Plus ledger (read-only history) + the entries here.
  // The counter sees it for customers; a supplier's old ledger (purchase totals) is for the admin.
  const ledgerOf = (id, opts) =>
    fullLedger.fullLedger(books(), Number(id), {
      from: (opts || {}).from,
      to: (opts || {}).to,
      historyPath: oldBooks(),
      suppliers: !!officeUser,
    });
  // The same account may stand in another branch's books that this person may see: one statement
  // (a supplier's only for the admin, as above).
  const statementOf = (id, opts = {}) => {
    const supplier =
      books().prepare('SELECT type FROM parties WHERE id = ?').get(Number(id))?.type === 'supplier';
    const business = books()
      .prepare('SELECT business FROM parties WHERE id = ?')
      .pluck()
      .get(Number(id));
    const whole =
      (!supplier || officeUser) &&
      accountledgers.wholeLedger(books(), pageDir(business), Number(id), {
        from: opts?.from,
        to: opts?.to,
        historyPath: oldBooks(),
        suppliers: !!officeUser,
        costs: !!officeUser,
      });
    return whole || ledgerOf(id, opts);
  };
  const ledgerPageOf = (id, opts) => {
    const L = statementOf(id, opts);
    return statementHtml(db, L, {
      from: opts.from,
      to: opts.to,
      costs: !!officeUser,
      place: L.places?.map((x) => x.name).join(' + '),
    });
  };
  const ledgerName = (id, opts) =>
    opts.name ||
    `Ledger ${books().prepare('SELECT name FROM parties WHERE id = ?').get(Number(id))?.name || ''}`;
  handle('db:ledgerPdf', (id, opts = {}) =>
    savePdf(ledgerPageOf(id, opts), { name: ledgerName(id, opts) }),
  );
  // ...and the same page as a picture (to send on WhatsApp): identical to the PDF.
  handle('db:ledgerPicture', (id, opts = {}) =>
    savePicture(ledgerPageOf(id, opts), { name: ledgerName(id, opts) }),
  );

  // Receipts: counter may print any saved bill / OPD / return (no cost on it).
  handle('db:receiptPreview', (table, id) => receiptPreview(db, table, Number(id)));
  handle('db:printReceipt', (table, id) =>
    printReceipt(db, table, Number(id), {
      silent: !!getUi(db).silentPrint,
      user_id: ctx().user_id,
    }),
  );

  // A4 copy on the business letterhead (no cost on it, so the counter may print it too).
  handle('db:printInvoiceA4', (table, id) =>
    printInvoiceA4(db, table, Number(id), { user_id: ctx().user_id }),
  );
  // An OPD visit written onto the business's own pad (no prices on it).
  handle('db:printPrescription', (id) =>
    printHtml(prescriptionHtml(db, Number(id)), { silent: false }),
  );

  // ---- reports ----
  handle('db:accounts', (opts) => {
    requireOffice();
    return accounts(scopeBooks(opts), opts || {});
  });
  handle('db:exceptions', (opts = {}) => {
    requireOffice();
    if (!opts.scope)
      return reports.exceptions(books(), {
        ...opts,
        branch_id: ctx().branch_id,
        cutoff: master.getCutoff(db),
      });
    // each branch is checked in its own books; its name stands in front of what was found
    return branches.withSources(books(), scopeDir(opts), (all) => {
      const named = all.length > 1 || all.some((s) => !s.self);
      const joined = new Map();
      for (const s of all)
        for (const x of reports.exceptions(s.db, {
          ...opts,
          branch_id: s.info.branch_id,
          cutoff: master.getCutoff(s.db),
        })) {
          const rows = named ? x.rows.map((r) => ({ in_branch: s.info.name, ...r })) : x.rows;
          if (joined.has(x.key)) joined.get(x.key).rows.push(...rows);
          else joined.set(x.key, { ...x, rows });
        }
      return [...joined.values()];
    });
  });
  // Statements carry no cost data, so the counter can look up and print any account.
  handle('db:partyLedger', (id, opts) => statementOf(id, opts));
  // How an account buys and pays, worked out from that ledger (no cost: counter and office)
  // What needs attention in one business: dead money, overdue, no payment, waiting orders
  // ... plus the collections list built on it (who to call, promises, clean-up: src/db/collections.js)
  handle('db:accountAlerts', (business) => {
    const A = accountAlerts.accountAlerts(books(), {
      business: String(business),
      historyPath: oldBooks(),
      suppliers: !!officeUser,
      rules: getUi(db).accountRules,
    });
    return { ...A, collections: collectionsModule.collections(books(), A) };
  });
  // After a call: what happened (promise, call back, dispute, ...). Counter and office.
  handle('db:addFollowUp', (f) => collectionsModule.addFollowUp(db, ctx(), f || {}));
  handle('db:followUps', (partyId) => collectionsModule.followUps(books(), partyId));
  handle('db:partyEvaluation', (id) =>
    evaluation.evaluate(books(), Number(id), {
      historyPath: oldBooks(),
      suppliers: !!officeUser,
      rules: accountAlerts.cleanRules(getUi(db).accountRules),
    }),
  );
  handle('db:printStatement', (id, opts = {}) =>
    printHtml(ledgerPageOf(id, opts), { silent: false }),
  );
  handle('db:compare', (periods, business, o) => {
    requireOffice();
    const from = scopeBooks({ business, scope: o?.scope });
    return (periods || []).map((p) => reports.periodSummary(from, { ...p, business }));
  });
  // Financial statements (owner only: they carry cost)
  const bizOpt = (b) => (['pets_medic', 'khosa_traders'].includes(b) ? b : undefined);
  handle('db:cashFlow', (o = {}) => {
    requireOffice();
    if (!isDay(o.from) || !isDay(o.to)) throw new Error('Pick the dates');
    return statements.cashFlow(scopeBooks(o), {
      business: bizOpt(o.business),
      from: o.from,
      to: o.to,
    });
  });
  handle('db:trialBalance', (o = {}) => {
    requireOffice();
    return statements.trialBalanceAt(scopeBooks(o), {
      business: bizOpt(o.business),
      to: isDay(o.to) ? o.to : controls.localDay(),
    });
  });
  handle('db:stockValueAt', (o = {}) => {
    requireOffice();
    return statements.stockValueAt(scopeBooks(o), {
      includeZero: o.includeZero === true,
      business: bizOpt(o.business),
      to: isDay(o.to) ? o.to : controls.localDay(),
    });
  });
  handle('db:expensesByMonth', (o = {}) => {
    requireOffice();
    return statements.expensesByMonth(scopeBooks(o), {
      business: bizOpt(o.business),
      to: isDay(o.to) ? o.to : controls.localDay(),
      months: o.months,
      branch_id: Number(o.branch_id) || null,
    });
  });
  handle('db:monthly', (opts = {}) => {
    requireOffice();
    const app = reports.monthlySeries(scopeBooks(opts), opts);
    const old = historyModule.monthly(oldBooks(), opts);
    return { app, history: old };
  });
  // Ageing carries no cost, so the counter may use it on the Recovery screen.
  // Everyone who owes, oldest unpaid bill first, for the foot of the reports. The counter sees
  // this PC's customers; the admin reports add every branch the person may see.
  handle('db:creditCustomers', (spec) => {
    const s = spec || {};
    const now = nowLocal().slice(0, 10);
    const day = /^\d{4}-\d{2}-\d{2}$/.test(s.asOf) && s.asOf < now ? s.asOf : now;
    const opts = { business: s.business, asOf: day };
    if (!s.everyBranch) return { asOf: day, rows: creditcustomers.creditCustomers(books(), opts) };
    requireOffice();
    return {
      asOf: day,
      rows: creditcustomers.creditCustomersAll(books(), visibleDir(s.business), opts),
    };
  });
  // the stock part of the reports: written down by the cashier, and moved without a sale
  handle('db:stockBook', (spec) => {
    const { business, from, to, everyBranch } = spec || {};
    for (const d of [from, to])
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) throw new Error('Pick both dates');
    if (!everyBranch) return stockbook.stockBook(books(), { business, from, to });
    requireOffice();
    return stockbook.stockBookAll(books(), visibleDir(business), { business, from, to });
  });
  handle('db:ageing', (opts = {}) => reports.ageing(books(), opts));
  // The same customer may owe in another branch's books: the counter says so (nothing is moved here).
  handle('db:branchAccounts', (business) => {
    const opts = { business: String(business), historyPath: null };
    // how long each balance has been unpaid, from that branch's own books
    const unpaid = new Map();
    branches.withSources(books(), pageDir(opts.business), (sources) => {
      for (const s of sources.filter((x) => !x.self))
        for (const side of ['ar', 'ap'])
          for (const a of reports.ageing(s.db, { side, business: opts.business }))
            unpaid.set(`${s.info.code}:${side}:${a.party_id}`, {
              days: a.daysOldest,
              since: a.oldest,
            });
    });
    return ['ar', 'ap'].flatMap((side) =>
      balances
        .everyBranch(books(), pageDir(opts.business), { ...opts, side })
        .rows.filter((r) => !r.self)
        .map((r) => ({
          side,
          party_id: r.party_id,
          name: r.name,
          balance: r.balance,
          phone: r.whatsapp || r.phone,
          ...unpaid.get(`${r.src}:${side}:${r.party_id}`),
          src: r.src,
          srcName: r.srcName,
        })),
    );
  });
  // Balances on any date and every statement at once (src/db/balances.js): admin only.
  handle('db:balancesAsOf', (opts = {}) => {
    requireOffice();
    // every branch copy too: a clinic's customers are in its own books
    return balances.everyBranch(books(), scopeDir(opts), {
      ...opts,
      historyPath: oldBooks(),
    });
  });
  // Customers / suppliers between two dates, with each account's ledger (src/main/accountledgers.js).
  handle('db:accountLedgers', (opts = {}) => {
    requireOffice();
    const o = { ...opts, historyPath: oldBooks() };
    return accountledgers.accountLedgers(
      books(),
      (o.src || o.credit ? visibleDir : pageDir)(o.business),
      o,
    );
  });
  handle('db:accountLedgersDoc', (opts = {}) => {
    requireOffice();
    const o = { ...opts, historyPath: oldBooks() };
    const html = accountledgers.accountLedgersHtml(
      books(),
      (o.src || o.credit ? visibleDir : pageDir)(o.business),
      o,
    );
    return opts.print
      ? printHtml(html, { silent: false })
      : savePdf(html, { name: opts.name || 'Ledgers', minutes: 5 });
  });
  handle('db:allStatements', (opts = {}) => {
    requireOffice();
    return balances.everyStatement(books(), scopeDir(opts), {
      ...opts,
      historyPath: oldBooks(),
    });
  });
  handle('db:dataHealth', () => {
    requireOffice();
    return reports.dataHealth(books(), ctx().branch_id, controls.localDay());
  });
  handle('db:alerts', (business) => {
    requireOffice();
    return alerts(books(), {
      business: ['pets_medic', 'khosa_traders'].includes(business) ? business : null,
      branch_id: ctx().branch_id,
      backup: autoBackup.status(db, backupDir),
      branchFiles: branchFileStatus(),
    });
  });
  handle('db:productLedger', (id, opts) => {
    requireOffice();
    return reports.productLedger(scopeBooks(opts), Number(id), {
      ...(opts || {}),
      branch_id: ctx().branch_id,
    });
  });

  // ---- data ----
  handle('db:backup', () => {
    requireOffice();
    const file = autoBackup.backupNow(db, backupDir, 'manual');
    shell.showItemInFolder(file);
    return file;
  });
  return {
    isSignedIn,
    bindLaravelUser,
    clearSession,
    userId: () => (isSignedIn() ? signedInUser.id : null),
  };
}

module.exports = { registerIpc };
