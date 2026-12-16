# Yearbook Art Vote

A public voting page for picking the favorite of 11 yearbook artworks.

- **Website:** static files hosted free on GitHub Pages.
- **Votes:** saved to a Google Sheet that only you can see, through a small Google Apps Script.
- **Rules:** each voter enters name + email and picks one artwork. One vote per email
  (checked on the server, and remembered in the browser). Voting closes automatically at the deadline.
- **Results:** one click in the Sheet builds a ranked *Results* tab and downloads everything as an Excel (`.xlsx`) file.

```
index.html  styles.css  app.js  vote-logic.js   ← the website
config.js                                        ← your settings: backend URL, titles, image files
images/01.svg … 11.svg                           ← placeholders; replace with the real artwork
apps-script/Code.gs                              ← the Google Sheet backend (deadline lives here)
tests/                                           ← npm test
```

## Setup (about 15 minutes)

### 1. Create the Google Sheet backend

1. Create a new Google Sheet (e.g. "Yearbook Art Votes").
2. **Extensions → Apps Script**. Delete the sample code and paste all of `apps-script/Code.gs`.
3. At the top of the script, set the deadline:
   ```js
   const DEADLINE_ISO = '2027-01-15T23:59:00-08:00'; // -08:00 = Pacific time
   ```
4. Save. **Deploy → New deployment → Select type: Web app**
   - Execute as: **Me**
   - Who has access: **Anyone**
5. Click **Deploy**, approve the permissions, and copy the **Web app URL** (ends in `/exec`).
6. Optional: in the editor choose the `installDeadlineTrigger` function and press **Run** once.
   The *Results* tab will then build itself automatically when voting closes.
7. Organizer login: the default is username **admin**, password **admin** (set in `Code.gs`, which is public).
   To use a private password, go to **Project Settings** (gear icon) → **Script Properties** and add
   `ADMIN_USERNAME` and `ADMIN_PASSWORD`. They replace the default immediately, with no redeploy needed.

> If you later change `Code.gs` (e.g. move the deadline), use **Deploy → Manage deployments → Edit → Version: New version**
> so the URL stays the same. The artwork upload uses Google Drive, so the first time you deploy a version with it,
> pick any function (e.g. `onOpen`) in the editor and press **Run** once to approve the new Drive permission.

### 2. Configure the website

Edit `config.js`:

- `scriptUrl` → paste the Web app URL.
- `artworks` → default titles and placeholder images. Keep exactly 11 entries (ids 1–11).

### Upload the artwork (organizers)

**First time only:** the script owner opens the Apps Script editor, picks **authorizeDrive** in the function
menu, presses **Run** and clicks **Allow**. Until then uploads fail with *Could not save the image to Google Drive*.

Open the site, click **Organizer login** at the bottom (or go to `…/admin.html`), and log in with the
login from step 7 (default **admin** / **admin**). For each of the 11 slots: choose an image (JPG, PNG or WebP),
check the preview, type the title and artist, and press **Save**. Images are resized to 1200 px in the browser,
stored in a Drive folder called **Yearbook Vote Artwork**, and titles go to the Sheet's **Artworks** tab.
Voters see the new artwork when they reload the page. Slots you don't fill keep their placeholder from `config.js`.
Each wrong password makes the server wait 2 seconds, which slows down anyone guessing.

### 3. Publish on GitHub Pages

1. Commit and push to `main`.
2. On GitHub: **Settings → Pages → Build and deployment → Source: Deploy from a branch**,
   Branch: `main`, folder: `/ (root)` → **Save**.
3. After about a minute the site is live at `https://<your-username>.github.io/<repo-name>/`. Share that link.

## After the deadline: export to Excel

Open the Google Sheet → menu **Yearbook Vote → Build results & export to Excel** → click **Download Excel file**.
The `.xlsx` contains:

- **Votes**: timestamp, name, email, and artwork ID for every vote
- **Results**: artworks ranked by number of votes, plus the total

(The menu appears after you reload the Sheet once the script is saved. You can also use
**File → Download → Microsoft Excel (.xlsx)** at any time.)

## Local preview and tests

```bash
npm start        # http://localhost:8080 (shows "Preview mode" until scriptUrl is set)
npm test         # validation, one-vote-per-email, deadline, tally, formula-injection tests
```

## Privacy and limits

- The page never shows other people's names, emails, or running totals. Only the Sheet owner sees them.
- Votes after the deadline, repeat emails (case-insensitive), and invalid artwork IDs are rejected by the server.
- Emails are not verified: someone could vote with another person's email address. For a class or club vote that is
  usually acceptable. Check the *Votes* tab for anything odd before announcing the winner.
