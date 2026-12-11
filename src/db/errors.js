// Turns errors into plain sentences for the screen. Our own messages (PostingError,
// PeriodError, "Owner PIN required" …) are already written for people and pass through.
// Database and programming errors are replaced, and the raw error goes into a log file.

const fs = require('node:fs');
const path = require('node:path');

const PLAIN = [
  [/append-only/i, 'Saved entries cannot be changed or deleted. Correct it with a reversal.'],
  [
    /UNIQUE constraint failed: payments\.bank_ref|bank_ref/i,
    'This bank reference was already entered once.',
  ],
  [/UNIQUE constraint failed: \w+\.reversed_of/i, 'This entry has already been reversed.'],
  [/UNIQUE constraint failed: products\.code/i, 'Another product already has this code.'],
  [/UNIQUE constraint failed/i, 'This is already saved: it cannot be entered twice.'],
  [
    /CHECK constraint failed/i,
    'The books do not allow this entry as it is (for example an amount of 0, or a reversal without a reason). Check the amounts and try again.',
  ],
  [/NOT NULL constraint failed/i, 'A required box is empty. Fill it in and try again.'],
  [
    /FOREIGN KEY constraint failed/i,
    'Something this entry points to (customer, product or branch) is missing.',
  ],
  [/database is locked|SQLITE_BUSY/i, 'The books are busy for a moment. Try again.'],
  [/readonly|SQLITE_READONLY/i, 'The books could not be written (the file is read-only).'],
  [/disk is full|SQLITE_FULL/i, 'The disk is full. Free some space, then try again.'],
  [
    /disk I\/O|SQLITE_IOERR|SQLITE_CORRUPT|malformed/i,
    'The books file could not be read or written. Close the app, restore the latest backup if it keeps happening, and call for help.',
  ],
];
const GENERIC =
  'Something went wrong and nothing was saved. The details were written to the error log.';

// Errors that come from SQLite itself or from a bug, not from a check we wrote.
function isRaw(err) {
  if (!err) return false;
  if (err.name === 'SqliteError' || /^SQLITE_/.test(String(err.code || ''))) return true;
  return ['TypeError', 'ReferenceError', 'RangeError', 'SyntaxError'].includes(err.name);
}

function plainMessage(err) {
  if (!isRaw(err)) return String((err && err.message) || err || GENERIC);
  const text = `${err.code || ''} ${err.message || ''}`;
  const hit = PLAIN.find(([re]) => re.test(text));
  return hit ? hit[1] : GENERIC;
}

function logError(dir, where, err) {
  if (!dir) return null;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'errors.log');
    const d = new Date();
    const stamp = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
      .toISOString()
      .replace('T', ' ')
      .slice(0, 19);
    fs.appendFileSync(
      file,
      `[${stamp}] ${where}: ${err && err.code ? err.code + ' ' : ''}${(err && err.stack) || err}\n`,
    );
    return file;
  } catch {
    return null;
  }
}

/** The message for the screen; raw errors are logged first. */
function friendly(err, { logDir, where = '' } = {}) {
  if (isRaw(err)) logError(logDir, where, err);
  return plainMessage(err);
}

module.exports = { friendly, plainMessage, isRaw, logError, GENERIC };
