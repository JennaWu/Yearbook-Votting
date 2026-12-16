// Run with: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const logic = require('../vote-logic.js');

/** In-memory stand-in for a Sheet tab backed by a 2-D array. */
function fakeSheet(data) {
  return {
    appendRow: (r) => data.push([...r]),
    setFrozenRows: () => {},
    getLastRow: () => data.length,
    getRange: (row, col, numRows = 1, numCols = 1) => ({
      getValues: () => Array.from({ length: numRows }, (_, i) =>
        Array.from({ length: numCols }, (_, j) => (data[row - 1 + i] || [])[col - 1 + j] ?? '')),
      setValues: (values) => values.forEach((vals, i) => {
        const r = row - 1 + i;
        while (data.length <= r) data.push([]);
        vals.forEach((v, j) => { data[r][col - 1 + j] = v; });
      }),
      setNumberFormat: () => {},
    }),
  };
}

/** Loads Code.gs into a sandbox with fake Sheets, Drive, properties and cache. */
function loadBackend({
  admin = { ADMIN_USERNAME: 'teacher', ADMIN_PASSWORD: 's3cret!' },
  firstTabRows = [],
} = {}) {
  const rows = [];
  const tabs = {};
  const order = [];
  /** A named tab. Whichever tab ends up as "Votes" is backed by `rows` so tests can inspect it. */
  const makeTab = (name, data) => {
    const tab = fakeSheet(data);
    let tabName = name;
    tab.getName = () => tabName;
    tab.setName = (next) => {
      delete tabs[tabName];
      tabName = next;
      tabs[next] = tab;
      return tab;
    };
    tabs[name] = tab;
    return tab;
  };
  // An empty first tab shares `rows`, because the backend should turn it into "Votes".
  const first = makeTab('Sheet1', firstTabRows.length ? firstTabRows.map((r) => [...r]) : rows);
  order.push(first);
  const book = {
    getSheets: () => [...order],
    getSheetByName: (name) => tabs[name] || null,
    insertSheet: (name, index) => {
      const tab = makeTab(name, name === 'Votes' ? rows : []);
      order.splice(index ?? order.length, 0, tab);
      return tab;
    },
  };

  const files = new Map();
  let nextFileId = 1;
  const folder = {
    getId: () => 'folder-1',
    isTrashed: () => false,
    createFile: (blob) => {
      const id = 'file-' + nextFileId++;
      const file = { trashed: false, getId: () => id, getBlob: () => blob };
      file.setTrashed = (value) => { file.trashed = value; };
      files.set(id, file);
      return file;
    },
  };
  const props = { ...admin };
  const cache = {};
  const stats = { sleeps: 0, driveReads: 0 };
  const lock = () => ({ tryLock: () => true, releaseLock: () => {} });

  const context = {
    console: { ...console, warn: () => {}, error: () => {} },
    SpreadsheetApp: { getActiveSpreadsheet: () => book },
    LockService: { getScriptLock: lock, getDocumentLock: lock },
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = String(v); } }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => cache[k] ?? null,
        getAll: (keys) => Object.fromEntries(keys.filter((k) => k in cache).map((k) => [k, cache[k]])),
        putAll: (entries) => { Object.assign(cache, entries); },
      }),
    },
    DriveApp: {
      createFolder: () => folder,
      getFolderById: () => folder,
      getFileById: (id) => {
        stats.driveReads++;
        if (!files.has(id)) throw new Error('No file ' + id);
        return files.get(id);
      },
    },
    Utilities: {
      base64Decode: (s) => [...Buffer.from(s, 'base64')],
      base64Encode: (bytes) => Buffer.from(bytes).toString('base64'),
      newBlob: (bytes, type, name) => ({ getBytes: () => bytes, getContentType: () => type, getName: () => name }),
      sleep: () => { stats.sleeps++; },
    },
  };
  vm.createContext(context);
  const src = readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8');
  vm.runInContext(src + '\nthis.api = { recordVote, validateVote, sanitizeCell, tallyVotes, getStatus, parsePayload,'
    + ' handlePost, adminLogin, saveArtwork, listArtworks };', context);
  return { api: context.api, rows, tabs, book, files, props, stats, context };
}

const OPEN = new Date('2027-01-01T00:00:00Z');
const CLOSED = new Date('2027-02-01T00:00:00Z');
const goodVote = { name: 'Alex Sample', email: 'Alex@Example.com', artId: 3 };
const LOGIN = { username: 'teacher', password: 's3cret!' };
const IMAGE_BASE64 = Buffer.from('fake-image-bytes').toString('base64');
const upload = (extra) => ({ action: 'saveArtwork', ...LOGIN, artId: 2, title: 'Sunrise', artist: 'A. Chen',
  image: { mimeType: 'image/jpeg', data: IMAGE_BASE64 }, ...extra });

// ----- client helpers ---------------------------------------------------------

test('client: accepts a complete ballot', () => {
  assert.equal(logic.validateBallot(goodVote, 10), null);
});

test('client: rejects missing artwork, name, or bad email', () => {
  assert.match(logic.validateBallot({ ...goodVote, artId: 0 }, 10), /artwork/);
  assert.match(logic.validateBallot({ ...goodVote, artId: 11 }, 10), /artwork/);
  assert.equal(logic.validateBallot({ ...goodVote, artId: 11 }, 11), null);
  assert.match(logic.validateBallot({ ...goodVote, name: '   ' }, 10), /name/);
  assert.match(logic.validateBallot({ ...goodVote, email: 'not-an-email' }, 10), /email/);
});

test('client: voted key is case-insensitive', () => {
  assert.equal(logic.votedKey(' A@B.co '), logic.votedKey('a@b.co'));
});

test('client: formatDeadline returns empty string for bad dates', () => {
  assert.equal(logic.formatDeadline('nope'), '');
  assert.notEqual(logic.formatDeadline('2027-01-15T23:59:00-08:00'), '');
});

test('client: recognizes only Apps Script backend URLs', () => {
  assert.equal(logic.isBackendUrl('https://script.google.com/macros/s/abc/exec'), true);
  assert.equal(logic.isBackendUrl('PASTE_URL_HERE'), false);
  assert.equal(logic.isBackendUrl(undefined), false);
});

test('client: fitWithin shrinks the long side and never enlarges', () => {
  assert.deepEqual(logic.fitWithin(4000, 3000, 1200), { width: 1200, height: 900 });
  assert.deepEqual(logic.fitWithin(1000, 4000, 1200), { width: 300, height: 1200 });
  assert.deepEqual(logic.fitWithin(800, 600, 1200), { width: 800, height: 600 });
});

test('client: validateArtworkForm requires a title and limits lengths', () => {
  assert.equal(logic.validateArtworkForm({ title: 'Sunrise', artist: '' }), null);
  assert.match(logic.validateArtworkForm({ title: '  ', artist: '' }), /title/);
  assert.match(logic.validateArtworkForm({ title: 'x'.repeat(81), artist: '' }), /title/);
  assert.match(logic.validateArtworkForm({ title: 'Ok', artist: 'x'.repeat(81) }), /Artist/);
});

test('client: mergeArtworks overlays uploads on config defaults without mutating them', () => {
  const defaults = Object.freeze([
    Object.freeze({ id: 1, title: 'Artwork 1', artist: '', file: 'images/01.svg' }),
    Object.freeze({ id: 2, title: 'Artwork 2', artist: 'Old', file: 'images/02.svg' }),
  ]);
  const merged = logic.mergeArtworks(defaults, [
    { id: 2, title: 'Sunrise', artist: 'A. Chen', image: 'data:image/jpeg;base64,AAAA' },
    { id: 1, title: '', artist: '', image: 'javascript:alert(1)' },
  ]);
  assert.deepEqual({ ...merged[0] }, { ...defaults[0] });
  assert.deepEqual({ ...merged[1] }, { id: 2, title: 'Sunrise', artist: 'A. Chen', file: 'data:image/jpeg;base64,AAAA' });
  assert.equal(defaults[1].title, 'Artwork 2');
  assert.deepEqual(logic.mergeArtworks(defaults, null).map((a) => a.file), ['images/01.svg', 'images/02.svg']);
});

// ----- server: voting -----------------------------------------------------------

test('server: the first vote fills the empty first tab, which the Sheet link opens', () => {
  const { api, rows, book } = loadBackend();
  assert.equal(api.recordVote(goodVote, OPEN).ok, true);
  assert.equal(book.getSheets().length, 1);
  assert.equal(book.getSheets()[0].getName(), 'Votes');
  assert.deepEqual(rows[0], ['Timestamp', 'Name', 'Email', 'Artwork ID']);
  assert.equal(rows.length, 2);
});

test('server: if the first tab already has data, votes go to a new first tab', () => {
  const { api, rows, book, tabs } = loadBackend({ firstTabRows: [['notes']] });
  assert.equal(api.recordVote(goodVote, OPEN).ok, true);
  assert.deepEqual(book.getSheets().map((t) => t.getName()), ['Votes', 'Sheet1']);
  assert.equal(rows.length, 2);
  assert.equal(tabs.Sheet1.getLastRow(), 1);
});

test('server: records a valid vote with normalized email', () => {
  const { api, rows } = loadBackend();
  const result = api.recordVote(goodVote, OPEN);
  assert.equal(result.ok, true);
  assert.equal(rows.length, 2); // header + vote
  assert.deepEqual([...rows[1].slice(1)], ['Alex Sample', 'alex@example.com', 3]);
});

test('server: a POST without an action is still treated as a vote', () => {
  const { api, rows } = loadBackend();
  assert.equal(api.handlePost(goodVote, OPEN).ok, true);
  assert.equal(rows.length, 2);
  assert.match(api.handlePost({ action: 'dropTables' }, OPEN).error, /Unknown/);
});

test('server: rejects a second vote from the same email (any case)', () => {
  const { api } = loadBackend();
  api.recordVote(goodVote, OPEN);
  const again = api.recordVote({ ...goodVote, email: 'ALEX@example.COM', artId: 5 }, OPEN);
  assert.equal(again.ok, false);
  assert.match(again.error, /already voted/);
});

test('server: rejects votes after the deadline', () => {
  const { api, rows } = loadBackend();
  const result = api.recordVote(goodVote, CLOSED);
  assert.equal(result.ok, false);
  assert.match(result.error, /closed/);
  assert.equal(rows.length, 0);
  assert.equal(api.getStatus(CLOSED).isOpen, false);
  assert.equal(api.getStatus(OPEN).isOpen, true);
});

test('server: rejects invalid payloads', () => {
  const { api } = loadBackend();
  assert.equal(api.recordVote(null, OPEN).ok, false);
  assert.equal(api.recordVote({ ...goodVote, artId: 99 }, OPEN).ok, false);
  assert.equal(api.recordVote({ ...goodVote, name: 'x'.repeat(81) }, OPEN).ok, false);
  assert.equal(api.parsePayload('{bad json'), null);
  assert.equal(api.parsePayload('"' + 'x'.repeat(1200000) + '"'), null);
});

test('server: neutralizes spreadsheet formulas', () => {
  const { api } = loadBackend();
  assert.equal(api.sanitizeCell('=HYPERLINK("x")'), '\'=HYPERLINK("x")');
  assert.equal(api.sanitizeCell('Alex'), 'Alex');
});

test('server: tallies and ranks votes, ignoring bad ids', () => {
  const { api } = loadBackend();
  const rows = [[0, 'a', 'a@x.co', 4], [0, 'b', 'b@x.co', 4], [0, 'c', 'c@x.co', 2], [0, 'd', 'd@x.co', 42]];
  const ranking = api.tallyVotes(rows);
  assert.equal(ranking.length, 11);
  assert.deepEqual({ ...ranking[0] }, { artId: 4, votes: 2 });
  assert.deepEqual({ ...ranking[1] }, { artId: 2, votes: 1 });
  assert.equal(ranking.reduce((s, r) => s + r.votes, 0), 3);
});

// ----- server: admin --------------------------------------------------------------

test('admin: login succeeds only with the configured username and password', () => {
  const { api } = loadBackend();
  assert.equal(api.adminLogin(LOGIN).ok, true);
  assert.match(api.adminLogin({ ...LOGIN, password: 'wrong' }).error, /Wrong username or password/);
  assert.match(api.adminLogin({ username: 'teacher' }).error, /Wrong/);
});

test('admin: without Script Properties the default admin/admin login works', () => {
  const { api } = loadBackend({ admin: {} });
  assert.equal(api.adminLogin({ username: 'admin', password: 'admin' }).ok, true);
  assert.equal(api.adminLogin(LOGIN).ok, false);
});

test('admin: Script Properties override the default login', () => {
  const { api } = loadBackend();
  assert.equal(api.adminLogin({ username: 'admin', password: 'admin' }).ok, false);
  assert.equal(api.adminLogin(LOGIN).ok, true);
});

test('admin: wrong passwords are slowed down but can never lock the real admin out', () => {
  const { api, stats } = loadBackend();
  for (let i = 0; i < 10; i++) api.adminLogin({ ...LOGIN, password: 'guess' + i });
  assert.equal(stats.sleeps, 10);
  assert.equal(api.adminLogin(LOGIN).ok, true);
  assert.equal(stats.sleeps, 10);
});

test('admin: username in Script Properties may have stray spaces', () => {
  const { api } = loadBackend({ admin: { ADMIN_USERNAME: ' teacher ', ADMIN_PASSWORD: 's3cret!' } });
  assert.equal(api.adminLogin(LOGIN).ok, true);
});

test('admin: artwork list is cached until the next save', () => {
  const { api, stats } = loadBackend();
  api.saveArtwork(upload(), OPEN);
  assert.equal(api.listArtworks()[1].title, 'Sunrise');
  const readsAfterFirstList = stats.driveReads;
  assert.equal(api.listArtworks()[1].title, 'Sunrise');
  assert.equal(stats.driveReads, readsAfterFirstList); // served from cache, no Drive reads
  api.saveArtwork(upload({ title: 'Sunset', image: null }), OPEN);
  assert.equal(api.listArtworks()[1].title, 'Sunset');
});

test('admin: saves an artwork image to Drive and lists it publicly', () => {
  const { api, tabs } = loadBackend();
  const saved = api.saveArtwork(upload(), OPEN);
  assert.equal(saved.ok, true);
  assert.deepEqual([...tabs.Artworks.getRange(3, 1, 1, 4).getValues()[0]], [2, 'Sunrise', 'A. Chen', 'file-1']);

  const listed = api.listArtworks();
  assert.equal(listed.length, 11);
  assert.deepEqual({ ...listed[1] }, { id: 2, title: 'Sunrise', artist: 'A. Chen',
    image: 'data:image/jpeg;base64,' + IMAGE_BASE64 });
  assert.deepEqual({ ...listed[0] }, { id: 1, title: '', artist: '', image: null });
});

test('admin: the 11th artwork slot can be saved', () => {
  const { api, tabs } = loadBackend();
  assert.equal(api.saveArtwork(upload({ artId: 11 }), OPEN).ok, true);
  assert.equal(tabs.Artworks.getRange(12, 1, 1, 4).getValues()[0][3], 'file-1');
  assert.equal(api.saveArtwork(upload({ artId: 12 }), OPEN).ok, false);
});

test('admin: a Drive failure explains itself and leaves the sheet untouched', () => {
  const { api, tabs, context } = loadBackend();
  context.DriveApp.getFolderById = () => { throw new Error('You do not have permission to call DriveApp.getFolderById'); };
  context.DriveApp.createFolder = () => { throw new Error('You do not have permission to call DriveApp.createFolder'); };
  const saved = api.saveArtwork(upload(), OPEN);
  assert.equal(saved.ok, false);
  assert.match(saved.error, /Google Drive: You do not have permission/);
  assert.equal(tabs.Artworks, undefined);
});

test('admin: replacing an image trashes the old Drive file; text-only saves keep it', () => {
  const { api, files, tabs } = loadBackend();
  api.saveArtwork(upload(), OPEN);
  api.saveArtwork(upload({ title: 'Sunrise II' }), OPEN);
  assert.equal(files.get('file-1').trashed, true);
  api.saveArtwork(upload({ title: 'Sunrise III', image: null }), OPEN);
  assert.deepEqual([...tabs.Artworks.getRange(3, 2, 1, 3).getValues()[0]], ['Sunrise III', 'A. Chen', 'file-2']);
});

test('admin: rejects uploads that are not logged in or invalid', () => {
  const { api, files } = loadBackend();
  assert.match(api.saveArtwork(upload({ password: 'nope' }), OPEN).error, /Wrong/);
  assert.match(api.saveArtwork(upload({ artId: 12 }), OPEN).error, /artwork number/);
  assert.match(api.saveArtwork(upload({ title: ' ' }), OPEN).error, /title/);
  assert.match(api.saveArtwork(upload({ image: { mimeType: 'image/svg+xml', data: IMAGE_BASE64 } }), OPEN).error, /JPG/);
  assert.match(api.saveArtwork(upload({ image: { mimeType: 'constructor', data: IMAGE_BASE64 } }), OPEN).error, /JPG/);
  assert.match(api.saveArtwork(upload({ image: { mimeType: 'image/png', data: 'not base64!' } }), OPEN).error, /not valid/);
  const huge = 'A'.repeat(1100000);
  assert.match(api.saveArtwork(upload({ image: { mimeType: 'image/png', data: huge } }), OPEN).error, /too large/);
  assert.equal(files.size, 0);
});

test('admin: neutralizes formulas in titles and strips the guard when listing', () => {
  const { api } = loadBackend();
  api.saveArtwork(upload({ title: '=IMPORTXML("x")', image: null }), OPEN);
  assert.equal(api.listArtworks()[1].title, '=IMPORTXML("x")');
});
