/**
 * Yearbook Art Vote — Google Apps Script backend.
 *
 * Paste this file into a Google Sheet's Apps Script editor
 * (Extensions → Apps Script) and deploy it as a Web App.
 * See README.md for step-by-step setup.
 */

// ===== Settings you edit =====================================================

/** Voting closes at this moment. ISO 8601 with your time-zone offset. */
const DEADLINE_ISO = '2027-01-15T23:59:00-08:00';

/** Number of artworks on the ballot (IDs 1..ART_COUNT). Must match config.js. */
const ART_COUNT = 10;

// ===== Internals =============================================================

const VOTES_SHEET = 'Votes';
const RESULTS_SHEET = 'Results';
const VOTE_HEADERS = ['Timestamp', 'Name', 'Email', 'Artwork ID'];
const MAX_NAME_LENGTH = 80;
const MAX_EMAIL_LENGTH = 254;
const MAX_BODY_LENGTH = 2000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LOCK_WAIT_MS = 10000;

/** GET ?action=status → { ok, data: { deadline, isOpen, artCount }, error } */
function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || 'status';
  if (action !== 'status') {
    return jsonResponse({ ok: false, data: null, error: 'Unknown action.' });
  }
  return jsonResponse({ ok: true, data: getStatus(new Date()), error: null });
}

/** POST body (text/plain JSON): { name, email, artId } */
function doPost(e) {
  try {
    const payload = parsePayload(e && e.postData && e.postData.contents);
    return jsonResponse(recordVote(payload, new Date()));
  } catch (err) {
    console.error('doPost failed', err);
    return jsonResponse({ ok: false, data: null, error: 'Server error. Please try again.' });
  }
}

function getStatus(now) {
  return {
    deadline: DEADLINE_ISO,
    isOpen: now.getTime() < new Date(DEADLINE_ISO).getTime(),
    artCount: ART_COUNT,
  };
}

function parsePayload(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_BODY_LENGTH) return null;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}

/** Returns an error message, or null when the vote is valid. */
function validateVote(payload) {
  if (!payload || typeof payload !== 'object') return 'Invalid request.';
  const name = typeof payload.name === 'string' ? payload.name.trim() : '';
  const email = typeof payload.email === 'string' ? payload.email.trim() : '';
  const artId = Number(payload.artId);
  if (name.length === 0 || name.length > MAX_NAME_LENGTH) {
    return 'Please enter your name (up to ' + MAX_NAME_LENGTH + ' characters).';
  }
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email)) {
    return 'Please enter a valid email address.';
  }
  if (!Number.isInteger(artId) || artId < 1 || artId > ART_COUNT) {
    return 'Please choose one artwork.';
  }
  return null;
}

/** Stops spreadsheet formula injection (=, +, -, @) when opened in Excel. */
function sanitizeCell(value) {
  const text = String(value);
  return /^[=+\-@\t\r]/.test(text) ? "'" + text : text;
}

function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

function recordVote(payload, now) {
  if (!getStatus(now).isOpen) {
    return { ok: false, data: null, error: 'Voting has closed.' };
  }
  const problem = validateVote(payload);
  if (problem) return { ok: false, data: null, error: problem };

  const vote = {
    name: payload.name.trim(),
    email: normalizeEmail(payload.email),
    artId: Number(payload.artId),
  };

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) {
    return { ok: false, data: null, error: 'The server is busy. Please try again.' };
  }
  try {
    const sheet = getVotesSheet();
    if (hasVoted(sheet, vote.email)) {
      return { ok: false, data: null, error: 'This email has already voted.' };
    }
    sheet.appendRow([now, sanitizeCell(vote.name), sanitizeCell(vote.email), vote.artId]);
    return { ok: true, data: { artId: vote.artId }, error: null };
  } finally {
    lock.releaseLock();
  }
}

function getVotesSheet() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const existing = book.getSheetByName(VOTES_SHEET);
  if (existing) return existing;
  const sheet = book.insertSheet(VOTES_SHEET);
  sheet.appendRow(VOTE_HEADERS);
  sheet.setFrozenRows(1);
  return sheet;
}

function hasVoted(sheet, email) {
  const rows = sheet.getLastRow() - 1;
  if (rows < 1) return false;
  const emails = sheet.getRange(2, 3, rows, 1).getValues();
  return emails.some(function (row) {
    return String(row[0]).replace(/^'/, '').toLowerCase() === email;
  });
}

/** Counts votes per artwork from Votes-sheet rows (header excluded), ranked. */
function tallyVotes(rows) {
  const counts = [];
  for (let id = 1; id <= ART_COUNT; id++) counts.push({ artId: id, votes: 0 });
  const tallied = rows.reduce(function (acc, row) {
    const id = Number(row[3]);
    if (!Number.isInteger(id) || id < 1 || id > ART_COUNT) return acc;
    return acc.map(function (c) { return c.artId === id ? { artId: id, votes: c.votes + 1 } : c; });
  }, counts);
  return tallied.slice().sort(function (a, b) {
    return b.votes - a.votes || a.artId - b.artId;
  });
}

/** Rebuilds the "Results" tab: ranking by votes. */
function buildResults() {
  const votes = getVotesSheet();
  const rowCount = votes.getLastRow() - 1;
  const rows = rowCount > 0 ? votes.getRange(2, 1, rowCount, VOTE_HEADERS.length).getValues() : [];
  const ranking = tallyVotes(rows);

  const book = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = book.getSheetByName(RESULTS_SHEET) || book.insertSheet(RESULTS_SHEET);
  sheet.clear();
  const table = [['Rank', 'Artwork ID', 'Votes']].concat(
    ranking.map(function (r, i) { return [i + 1, r.artId, r.votes]; })
  );
  sheet.getRange(1, 1, table.length, 3).setValues(table);
  sheet.getRange(table.length + 2, 1, 1, 2).setValues([['Total votes', rows.length]]);
  sheet.setFrozenRows(1);
  return sheet;
}

/** Spreadsheet menu: rebuild results, then show the .xlsx download link. */
function exportResultsToExcel() {
  buildResults();
  const url = 'https://docs.google.com/spreadsheets/d/' +
    SpreadsheetApp.getActiveSpreadsheet().getId() + '/export?format=xlsx';
  const html = HtmlService.createHtmlOutput(
    '<p>Results tab updated.</p><p><a href="' + url + '" target="_blank">Download Excel file (.xlsx)</a></p>'
  ).setWidth(320).setHeight(120);
  SpreadsheetApp.getUi().showModalDialog(html, 'Export votes');
}

/** Runs once at the deadline (see installDeadlineTrigger). */
function onDeadline() {
  buildResults();
}

/** Run once from the editor: builds the Results tab automatically at the deadline. */
function installDeadlineTrigger() {
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'onDeadline'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('onDeadline').timeBased().at(new Date(DEADLINE_ISO)).create();
}

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Yearbook Vote')
    .addItem('Build results & export to Excel', 'exportResultsToExcel')
    .addToUi();
}

function jsonResponse(body) {
  return ContentService.createTextOutput(JSON.stringify(body))
    .setMimeType(ContentService.MimeType.JSON);
}
