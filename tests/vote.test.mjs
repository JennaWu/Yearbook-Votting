// Run with: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const logic = require('../vote-logic.js');

/** Loads Code.gs into a sandbox with an in-memory fake spreadsheet. */
function loadBackend() {
  const rows = [];
  const sheet = {
    appendRow: (r) => rows.push(r),
    setFrozenRows: () => {},
    getLastRow: () => rows.length,
    getRange: (row, col, numRows) => ({
      getValues: () => rows.slice(row - 1, row - 1 + numRows).map((r) => [r[col - 1]]),
    }),
  };
  const context = {
    console,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({ getSheetByName: () => (rows.length ? sheet : null), insertSheet: () => sheet }),
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
  };
  vm.createContext(context);
  const src = readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8');
  vm.runInContext(src + '\nthis.api = { recordVote, validateVote, sanitizeCell, tallyVotes, getStatus, parsePayload };', context);
  return { api: context.api, rows };
}

const OPEN = new Date('2027-01-01T00:00:00Z');
const CLOSED = new Date('2027-02-01T00:00:00Z');
const goodVote = { name: 'Alex Sample', email: 'Alex@Example.com', artId: 3 };

test('client: accepts a complete ballot', () => {
  assert.equal(logic.validateBallot(goodVote, 10), null);
});

test('client: rejects missing artwork, name, or bad email', () => {
  assert.match(logic.validateBallot({ ...goodVote, artId: 0 }, 10), /artwork/);
  assert.match(logic.validateBallot({ ...goodVote, artId: 11 }, 10), /artwork/);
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

test('server: records a valid vote with normalized email', () => {
  const { api, rows } = loadBackend();
  const result = api.recordVote(goodVote, OPEN);
  assert.equal(result.ok, true);
  assert.equal(rows.length, 2); // header + vote
  assert.deepEqual([...rows[1].slice(1)], ['Alex Sample', 'alex@example.com', 3]);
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
  assert.equal(api.parsePayload('x'.repeat(5000)), null);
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
  assert.equal(ranking.length, 10);
  assert.deepEqual({ ...ranking[0] }, { artId: 4, votes: 2 });
  assert.deepEqual({ ...ranking[1] }, { artId: 2, votes: 1 });
  assert.equal(ranking.reduce((s, r) => s + r.votes, 0), 3);
});
