/**
 * Yearbook Art Vote — Google Apps Script backend.
 *
 * Paste this file into a Google Sheet's Apps Script editor
 * (Extensions → Apps Script) and deploy it as a Web App.
 * See README.md for step-by-step setup.
 *
 * Admin login for the artwork upload page (admin.html): in the Apps Script editor open
 * Project Settings (gear icon) → Script Properties and add ADMIN_USERNAME and ADMIN_PASSWORD.
 */

// ===== Settings you edit =====================================================

/** Voting closes at this moment. ISO 8601 with your time-zone offset. */
const DEADLINE_ISO = '2027-01-15T23:59:00-08:00';

/** Number of artworks on the ballot (IDs 1..ART_COUNT). Must match config.js. */
const ART_COUNT = 11;

/**
 * Default organizer login for admin.html. This file is public on GitHub, so anyone can read these.
 * To use a private password instead, set ADMIN_USERNAME / ADMIN_PASSWORD in Script Properties: they override these.
 */
const DEFAULT_ADMIN_USERNAME = 'admin';
const DEFAULT_ADMIN_PASSWORD = 'admin';

// ===== Internals =============================================================

const VOTES_SHEET = 'Votes';
const RESULTS_SHEET = 'Results';
const ARTWORKS_SHEET = 'Artworks';
const VOTE_HEADERS = ['Timestamp', 'Name', 'Email', 'Artwork ID'];
const ARTWORK_HEADERS = ['Artwork ID', 'Title', 'Artist', 'Image file ID', 'Updated'];
const MAX_NAME_LENGTH = 80;
const MAX_EMAIL_LENGTH = 254;
const MAX_TITLE_LENGTH = 80;
const MAX_IMAGE_BYTES = 750 * 1024; // keep in sync with MAX_UPLOAD_BYTES in admin.js
const MAX_BODY_LENGTH = 1100000; // room for one base64 image upload
const IMAGE_EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LOCK_WAIT_MS = 10000;
const ARTWORK_FOLDER_NAME = 'Yearbook Vote Artwork';
const ARTWORK_FOLDER_PROPERTY = 'ARTWORK_FOLDER_ID';
const LOGIN_FAILURE_DELAY_MS = 2000;
const ARTWORKS_VERSION_PROPERTY = 'ARTWORKS_VERSION';
const ARTWORKS_CACHE_SECONDS = 6 * 60 * 60; // CacheService maximum
const CACHE_CHUNK_CHARS = 90000; // CacheService values are limited to 100 KB

// ===== Web App entry points ==================================================

/**
 * GET ?action=status   → { ok, data: { deadline, isOpen, artCount }, error }
 * GET ?action=artworks → { ok, data: { artworks: [{ id, title, artist, image }] }, error }
 */
function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || 'status';
  try {
    if (action === 'status') return jsonResponse(success(getStatus(new Date())));
    if (action === 'artworks') return jsonResponse(success({ artworks: listArtworks() }));
    return jsonResponse(failure('Unknown action.'));
  } catch (err) {
    console.error('doGet failed', action, err);
    return jsonResponse(failure('Server error. Please try again.'));
  }
}

/**
 * POST body (text/plain JSON):
 *   vote:        { name, email, artId }
 *   adminLogin:  { action: 'adminLogin', username, password }
 *   saveArtwork: { action: 'saveArtwork', username, password, artId, title, artist, image?: { mimeType, data } }
 */
function doPost(e) {
  try {
    const payload = parsePayload(e && e.postData && e.postData.contents);
    return jsonResponse(handlePost(payload, new Date()));
  } catch (err) {
    console.error('doPost failed', err);
    return jsonResponse(failure('Server error. Please try again.'));
  }
}

function handlePost(payload, now) {
  const action = payload && typeof payload === 'object' ? payload.action : undefined;
  if (action === undefined || action === 'vote') return recordVote(payload, now);
  if (action === 'adminLogin') return adminLogin(payload);
  if (action === 'saveArtwork') return saveArtwork(payload, now);
  return failure('Unknown action.');
}

// ===== Voting ================================================================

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
  if (!isArtId(artId)) return 'Please choose one artwork.';
  return null;
}

function recordVote(payload, now) {
  if (!getStatus(now).isOpen) return failure('Voting has closed.');
  const problem = validateVote(payload);
  if (problem) return failure(problem);

  const vote = {
    name: payload.name.trim(),
    email: normalizeEmail(payload.email),
    artId: Number(payload.artId),
  };

  return withScriptLock(function () {
    const sheet = getVotesSheet();
    if (hasVoted(sheet, vote.email)) return failure('This email has already voted.');
    sheet.appendRow([now, sanitizeCell(vote.name), sanitizeCell(vote.email), vote.artId]);
    return success({ artId: vote.artId });
  });
}

/**
 * Votes live in the first tab, the one the Sheet's link opens: an empty first tab
 * (a new Sheet's "Sheet1") becomes "Votes"; otherwise "Votes" is inserted in front of it.
 */
function getVotesSheet() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const existing = book.getSheetByName(VOTES_SHEET);
  if (existing) return existing;
  const first = book.getSheets()[0];
  const sheet = first && first.getLastRow() === 0
    ? first.setName(VOTES_SHEET)
    : book.insertSheet(VOTES_SHEET, 0);
  sheet.appendRow(VOTE_HEADERS);
  sheet.setFrozenRows(1);
  return sheet;
}

function hasVoted(sheet, email) {
  const rows = sheet.getLastRow() - 1;
  if (rows < 1) return false;
  const emails = sheet.getRange(2, 3, rows, 1).getValues();
  return emails.some(function (row) {
    return unsanitizeCell(row[0]).toLowerCase() === email;
  });
}

// ===== Admin: login and artwork uploads ======================================

function adminLogin(payload) {
  const problem = checkAdmin(payload);
  return problem ? failure(problem) : success({ artCount: ART_COUNT });
}

/** Returns an error message, or null when the username and password match Script Properties. */
function checkAdmin(payload) {
  const props = PropertiesService.getScriptProperties();
  const expectedUser = (props.getProperty('ADMIN_USERNAME') || DEFAULT_ADMIN_USERNAME).trim();
  const expectedPassword = props.getProperty('ADMIN_PASSWORD') || DEFAULT_ADMIN_PASSWORD;
  if (!expectedUser || !expectedPassword) {
    return 'Admin login is not set up yet. Add ADMIN_USERNAME and ADMIN_PASSWORD in Apps Script → Project Settings → Script Properties.';
  }

  // One login check at a time, and every wrong guess costs LOGIN_FAILURE_DELAY_MS. That slows password
  // guessing without a lockout that a stranger could trigger to keep the real admin out. The document
  // lock is separate from the script lock that votes use, so logins never delay voting.
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) return 'The server is busy. Please try again.';
  try {
    const given = payload && typeof payload === 'object' ? payload : {};
    const userMatches = safeEquals(textField(given.username).trim(), expectedUser);
    const passwordMatches = safeEquals(textField(given.password), expectedPassword);
    if (userMatches && passwordMatches) return null;
    Utilities.sleep(LOGIN_FAILURE_DELAY_MS);
    return 'Wrong username or password.';
  } finally {
    lock.releaseLock();
  }
}

/** Compares two strings without stopping at the first difference. */
function safeEquals(a, b) {
  const length = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < length; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

/** Returns an error message, or null when the artwork fields (and optional image) are valid. */
function validateArtwork(payload) {
  if (!isArtId(Number(payload.artId))) return 'Unknown artwork number.';
  const title = textField(payload.title).trim();
  if (title.length === 0 || title.length > MAX_TITLE_LENGTH) {
    return 'Please enter a title (up to ' + MAX_TITLE_LENGTH + ' characters).';
  }
  if (textField(payload.artist).trim().length > MAX_TITLE_LENGTH) {
    return 'Artist name must be ' + MAX_TITLE_LENGTH + ' characters or fewer.';
  }
  const image = payload.image;
  if (image === undefined || image === null) return null;
  if (typeof image !== 'object' || !Object.prototype.hasOwnProperty.call(IMAGE_EXTENSIONS, image.mimeType)) {
    return 'Image must be a JPG, PNG or WebP file.';
  }
  if (typeof image.data !== 'string' || !BASE64_PATTERN.test(image.data)) return 'Image data is not valid.';
  if (Math.floor(image.data.length * 3 / 4) > MAX_IMAGE_BYTES) {
    return 'Image is too large (max ' + Math.round(MAX_IMAGE_BYTES / 1024) + ' KB after resizing).';
  }
  return null;
}

function saveArtwork(payload, now) {
  const authProblem = checkAdmin(payload);
  if (authProblem) return failure(authProblem);
  const problem = validateArtwork(payload);
  if (problem) return failure(problem);

  const artId = Number(payload.artId);
  const title = textField(payload.title).trim();
  const artist = textField(payload.artist).trim();

  // The slow Drive upload happens before taking the script lock, so it never makes votes wait.
  let newFileId = '';
  if (payload.image) {
    try {
      newFileId = createImageFile(artId, payload.image);
    } catch (err) {
      // Usually the script owner has not yet approved Google Drive access (press Run once in the editor).
      console.error('Saving artwork image to Drive failed', artId, err);
      return failure('Could not save the image to Google Drive: ' + (err && err.message ? err.message : String(err)));
    }
  }
  let replacedFileId = '';
  let result;
  try {
    result = withScriptLock(function () {
      const sheet = getArtworksSheet();
      const previousFileId = readArtworkRows(sheet)[artId - 1].fileId;
      sheet.getRange(artId + 1, 1, 1, ARTWORK_HEADERS.length)
        .setValues([[artId, sanitizeCell(title), sanitizeCell(artist), newFileId || previousFileId, now]]);
      bumpArtworksVersion();
      if (newFileId) replacedFileId = previousFileId;
      return success({ artId: artId });
    });
  } catch (err) {
    if (newFileId) trashFile(newFileId);
    throw err;
  }
  if (!result.ok && newFileId) trashFile(newFileId);
  if (replacedFileId) trashFile(replacedFileId);
  return result;
}

/**
 * Public list of all ART_COUNT slots; image is a data: URL, or null when none was uploaded.
 * Cached per artwork version so page loads don't read Drive each time; saveArtwork bumps the version.
 */
function listArtworks() {
  const version = PropertiesService.getScriptProperties().getProperty(ARTWORKS_VERSION_PROPERTY) || '0';
  const prefix = 'artworks-n' + ART_COUNT + '-v' + version; // new key when the slot count changes
  const cache = CacheService.getScriptCache();
  const cached = readCachedJson(cache, prefix);
  if (cached) return cached;

  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(ARTWORKS_SHEET);
  const artworks = readArtworkRows(sheet).map(function (row) {
    return { id: row.artId, title: row.title, artist: row.artist, image: row.fileId ? loadImageDataUrl(row.fileId) : null };
  });
  writeCachedJson(cache, prefix, artworks);
  return artworks;
}

function bumpArtworksVersion() {
  const props = PropertiesService.getScriptProperties();
  const version = Number(props.getProperty(ARTWORKS_VERSION_PROPERTY)) || 0;
  props.setProperty(ARTWORKS_VERSION_PROPERTY, String(version + 1));
}

/** Reads a value stored by writeCachedJson, or null when any piece is missing. */
function readCachedJson(cache, prefix) {
  const count = Number(cache.get(prefix + '-count'));
  if (!count) return null;
  const keys = [];
  for (let i = 0; i < count; i++) keys.push(prefix + '-' + i);
  const parts = cache.getAll(keys);
  const pieces = keys.map(function (key) { return parts[key]; });
  if (pieces.some(function (piece) { return typeof piece !== 'string'; })) return null;
  try {
    return JSON.parse(pieces.join(''));
  } catch (err) {
    console.warn('Ignoring unreadable artwork cache', err);
    return null;
  }
}

/** Stores JSON in pieces small enough for CacheService. Caching is best-effort. */
function writeCachedJson(cache, prefix, value) {
  const text = JSON.stringify(value);
  const entries = {};
  let count = 0;
  for (let i = 0; i < text.length; i += CACHE_CHUNK_CHARS) {
    entries[prefix + '-' + count] = text.slice(i, i + CACHE_CHUNK_CHARS);
    count++;
  }
  entries[prefix + '-count'] = String(count);
  try {
    cache.putAll(entries, ARTWORKS_CACHE_SECONDS);
  } catch (err) {
    console.warn('Could not cache artwork list', err);
  }
}

function getArtworksSheet() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const existing = book.getSheetByName(ARTWORKS_SHEET);
  if (existing) return existing;
  const sheet = book.insertSheet(ARTWORKS_SHEET);
  const blankRows = [];
  for (let id = 1; id <= ART_COUNT; id++) blankRows.push([id, '', '', '', '']);
  // Plain-text title/artist columns so titles like "1/2" are not turned into dates.
  sheet.getRange(1, 2, ART_COUNT + 1, 2).setNumberFormat('@');
  sheet.getRange(1, 1, ART_COUNT + 1, ARTWORK_HEADERS.length).setValues([ARTWORK_HEADERS].concat(blankRows));
  sheet.setFrozenRows(1);
  return sheet;
}

/** One entry per artwork ID; blank fields when the sheet or row is missing. */
function readArtworkRows(sheet) {
  const values = sheet ? sheet.getRange(2, 1, ART_COUNT, ARTWORK_HEADERS.length).getValues() : [];
  const rows = [];
  for (let id = 1; id <= ART_COUNT; id++) {
    const row = values[id - 1] || [];
    rows.push({ artId: id, title: unsanitizeCell(row[1]), artist: unsanitizeCell(row[2]), fileId: unsanitizeCell(row[3]) });
  }
  return rows;
}

/** Saves the image in the artwork Drive folder and returns the new file ID. */
function createImageFile(artId, image) {
  const name = 'artwork-' + (artId < 10 ? '0' : '') + artId + '.' + IMAGE_EXTENSIONS[image.mimeType];
  const blob = Utilities.newBlob(Utilities.base64Decode(image.data), image.mimeType, name);
  return getArtworkFolder().createFile(blob).getId();
}

/**
 * Run this once from the Apps Script editor (select it, press Run, then Allow) so the Web App
 * may save uploaded artwork to Google Drive. It also creates the artwork folder.
 */
function authorizeDrive() {
  const folder = getArtworkFolder();
  console.log('Drive access OK. Artwork folder: ' + folder.getUrl());
}

function getArtworkFolder() {
  const props = PropertiesService.getScriptProperties();
  const savedId = props.getProperty(ARTWORK_FOLDER_PROPERTY);
  if (savedId) {
    try {
      const saved = DriveApp.getFolderById(savedId);
      if (!saved.isTrashed()) return saved;
    } catch (err) {
      console.warn('Artwork folder missing, creating a new one', savedId, err);
    }
  }
  const folder = DriveApp.createFolder(ARTWORK_FOLDER_NAME);
  props.setProperty(ARTWORK_FOLDER_PROPERTY, folder.getId());
  return folder;
}

function trashFile(fileId) {
  try {
    DriveApp.getFileById(fileId).setTrashed(true);
  } catch (err) {
    console.warn('Could not trash old artwork file', fileId, err);
  }
}

function loadImageDataUrl(fileId) {
  try {
    const blob = DriveApp.getFileById(fileId).getBlob();
    return 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes());
  } catch (err) {
    console.warn('Could not load artwork image', fileId, err);
    return null;
  }
}

// ===== Results and export ====================================================

/** Counts votes per artwork from Votes-sheet rows (header excluded), ranked. */
function tallyVotes(rows) {
  const counts = [];
  for (let id = 1; id <= ART_COUNT; id++) counts.push({ artId: id, votes: 0 });
  const tallied = rows.reduce(function (acc, row) {
    const id = Number(row[3]);
    if (!isArtId(id)) return acc;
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

// ===== Helpers ===============================================================

function success(data) {
  return { ok: true, data: data, error: null };
}

function failure(message) {
  return { ok: false, data: null, error: message };
}

function withScriptLock(work) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) return failure('The server is busy. Please try again.');
  try {
    return work();
  } finally {
    lock.releaseLock();
  }
}

function isArtId(id) {
  return Number.isInteger(id) && id >= 1 && id <= ART_COUNT;
}

function textField(value) {
  return typeof value === 'string' ? value : '';
}

/** Stops spreadsheet formula injection (=, +, -, @) when opened in Excel. */
function sanitizeCell(value) {
  const text = String(value);
  return /^[=+\-@\t\r]/.test(text) ? "'" + text : text;
}

/** Reverses sanitizeCell when reading a cell back. */
function unsanitizeCell(value) {
  return value === undefined || value === null ? '' : String(value).replace(/^'(?=[=+\-@\t\r])/, '');
}

function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

function jsonResponse(body) {
  return ContentService.createTextOutput(JSON.stringify(body))
    .setMimeType(ContentService.MimeType.JSON);
}
