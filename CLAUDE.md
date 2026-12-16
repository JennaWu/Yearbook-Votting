# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A voting page where voters pick 1 of 11 yearbook artworks. It has two halves that are deployed separately:

- **Frontend**: static files (`index.html` voter page, `styles.css`, `app.js`, `api.js`, `vote-logic.js`, `config.js`, `images/`) hosted on GitHub Pages from `main` at the root. There is no build step, no bundler and no npm dependencies.
- **Backend**: `apps-script/Code.gs`, a Google Apps Script Web App bound to a Google Sheet. It is **not** deployed automatically. Someone has to paste it into the Sheet's Apps Script editor (or run `clasp push` from `apps-script/`, which `.clasp.json` and `appsscript.json` are set up for; clasp isn't installed by default), then use Deploy → Manage deployments → Edit → New version so the `/exec` URL stays the same. If you change `Code.gs`, redeploy it (the user has clasp logged in and has asked for this to be automatic): from `apps-script/` run `npx -y @google/clasp push --force`, then `npx -y @google/clasp update-deployment AKfycbxAk1FK0RXM6ACgIr97PoyCg3Estl8N6xR6PVRxsV0Ff9QMxBr1VDewYmDZpaS31LmWgg --description "<what changed>"`. Updating that deployment keeps the `/exec` URL in `config.js`; `clasp create-deployment` would make a new URL. Verify afterwards with `GET ?action=status`. If a change needs a new OAuth scope, the owner must press Run once in the editor to approve it.
- `config.js` already points `scriptUrl` at the live `/exec` deployment, so changes to the request/response shape affect the real backend. The images in `images/` are the real covers: web-sized JPEGs made from the untracked `yearbook-cover/` originals.

## Commands

```bash
npm test                                   # node --test tests/*.test.mjs
node --test --test-name-pattern="tally" tests/vote.test.mjs   # run a single test by name
npm start                                  # python3 -m http.server 8080 → http://localhost:8080
```

## Architecture notes

- **Two places must stay in sync**:
  - `ART_COUNT` in `Code.gs` must equal the number of `artworks` in `config.js` (IDs 1..N).
  - Validation rules exist twice: client-side in `vote-logic.js` and server-side in `Code.gs` (`validateVote`), with the same email regex and the same 80-character name limit. The server version is the one that counts.
- **The deadline lives only on the server** (`DEADLINE_ISO` in `Code.gs`). The frontend reads it from `GET ?action=status` and enables or disables the form based on the reply.
- **Artwork is static**: the voter page shows exactly what `config.js` lists from `images/`. The Drive upload (`admin.html`) was dropped on 2026-12-15 because Drive authorization failed; the backend's `adminLogin`/`saveArtwork`/`?action=artworks` code and `mergeArtworks` in vote-logic.js are still there but unused by the site.
- **API**: `GET ?action=status|artworks` and `POST` with a JSON body; POST `action` is absent/`vote`, `adminLogin` or `saveArtwork` (`handlePost`). Every response uses the envelope `{ ok, data, error }`. The POST is sent as `Content-Type: text/plain` on purpose, because Apps Script cannot answer a CORS preflight. Don't change it to `application/json`.
- **One vote per email**: the server checks this under `LockService` by scanning column C of the `Votes` sheet, comparing emails lowercased. `localStorage` (`yearbook-vote:<email>`) is only a convenience check on the client.
- **Formula injection**: the server prefixes cell values that start with `=`, `+`, `-` or `@` with `'` (`sanitizeCell`). `hasVoted` strips that `'` before comparing emails.
- **Results/export**: the Sheet's `onOpen` menu runs `exportResultsToExcel`, which rebuilds the `Results` tab (`tallyVotes`) and links to the Sheet's `/export?format=xlsx` URL. `installDeadlineTrigger` sets up `onDeadline` to rebuild the results automatically when voting closes.
- **Preview mode**: if `config.scriptUrl` isn't a `https://script.google.com/` URL, the frontend runs without a backend and saves no votes.
- **CSP** is set in a `<meta>` tag in `index.html`. Scripts come only from `'self'`, and `connect-src` allows only `script.google.com` and `script.googleusercontent.com`. Adding any new external resource (fonts, CDNs, analytics) means updating that tag. The DOM is built with `textContent` and `createElement`, never `innerHTML`.

## Testing approach

`vote-logic.js` is a UMD-style module: in the browser it sets `window.VoteLogic`, and in Node it uses `module.exports`. The tests `require` it directly. `Code.gs` is loaded into a `node:vm` sandbox with fake `SpreadsheetApp`, `LockService`, `PropertiesService`, `CacheService`, `DriveApp` and `Utilities` objects (`loadBackend()` in `tests/vote.test.mjs`). The sandbox exposes the backend functions through a `this.api = {...}` line appended to the source. To test a new `Code.gs` function, add it to that line, and stub any new Apps Script service it uses in the sandbox context.
