# In-app updates: plan

**Goal:** a shop owner clicks "Check for updates" (or sees a notice), StorePro downloads the new
version inside the app, shows progress, and installs it after one click. A developer releases a new
version by running one command; the shop's data is never lost.

This replaces the first "Check for updates" button (commit `62cb4c7`), which only shows a link.

## 1. How other apps do it

Every desktop app that updates itself has the same four parts:

1. **A feed.** A small file on a server that says "the latest version is X, here is the installer, and
   here is its checksum". The app asks for this file.
2. **A check.** The app compares its own version with the feed.
3. **A download.** The app downloads the installer in the background, checks the checksum, and keeps it.
4. **An install.** The app closes, the installer runs without questions, and the new version opens.

For Electron apps the standard tool is **`electron-updater`**. It works with the `electron-builder` we
already use. Slack, VS Code (its own variant) and many other apps follow this pattern.

### What `electron-builder` and `electron-updater` give us

- At build time, with a `publish` setting, `electron-builder` writes **`latest.yml`** (version, file name,
  SHA-512 checksum, size, release date, notes) and a **`.blockmap`** file next to the installer. It also
  puts `app-update.yml` (the feed address) inside the app.
- At run time, `electron-updater` reads `latest.yml`, downloads the installer, checks the SHA-512, and
  installs with `quitAndInstall()`.
- **Smaller updates.** With the `.blockmap`, only the changed parts of the installer are downloaded
  (often a few MB instead of the whole file). This needs the server to support HTTP `Range` requests.
- The **`generic` provider** works with any web server that serves those files. We do not need GitHub or
  S3. Our own server is enough.

## 2. What we already have

| Piece                                                     | State                                                       |
| --------------------------------------------------------- | ----------------------------------------------------------- |
| Our own server (`licence-server`) on a public https name  | Yes. Serves the site, `/api/config` and `/download/*.exe`.   |
| Windows installer (NSIS, per-user, not one-click)         | Yes. Works with `electron-updater`.                         |
| `publish: null` in `electron-builder.yml`                 | Must change: no feed is made today.                         |
| `electron-updater` package                                | Not installed.                                              |
| Installer signing script                                  | Written, but no certificate yet (`docs/windows-signing.md`). |
| Server `/download` handler                                | No `Range` support, no `latest.yml`.                        |
| Events from the main process to the screen (`publish`)    | Yes. Used for connectivity. We can reuse it for progress.   |
| Automatic backup (`BackupService`)                        | Yes. We use it before every install.                        |

## 3. Design

### 3.1 The feed (server)

Files live in a folder on the server, for example `releases/stable/`:

```
latest.yml
StorePro-Setup-1.3.0-x64.exe
StorePro-Setup-1.3.0-x64.exe.blockmap
```

The server serves them at `https://<server>/updates/stable/...`, with `Range` support and a short
cache for `latest.yml` (so a new release shows up within minutes).

**Releasing (developer side):** one command, `npm run release`:

1. Build and sign the installer (`npm run dist:win`).
2. Upload the three files to the server: `POST /admin/releases` with the existing admin token (a
   multipart upload), or a plain `scp` into the folder as a first version.
3. The server checks the files (names match, checksum in `latest.yml` matches the installer), stores
   them, and only then switches `latest.yml` to the new version. So a half-finished upload never
   becomes the latest.

**Admin page:** a "Releases" list with the version, date, release notes, and two buttons: **Pause**
(stop offering this version) and **Make latest** (to go back to an older version if a release is bad).

**Extra release fields kept by the server** (a small table, `releases`):

- `version`, `notes` (plain words shown to the shop), `released_at`
- `minimum_version`: shops older than this must update before they can use StorePro (for a change that
  cannot wait). Optional.
- `rollout_percent`: offer the update to 10% of shops first, then 100%. Optional; start at 100.
- `paused`.

`/api/config` keeps returning the latest version for the website's download button.

### 3.2 The app (main process)

A new `UpdateService` wraps `electron-updater` behind a small interface, so tests can use a fake:

- `autoDownload = false`: nothing downloads until the owner agrees. Large downloads on a slow shop
  connection should not surprise anyone.
- `autoInstallOnAppQuit = false`: a downloaded update installs only when the owner presses **Restart and install**, so the safety copy of the data is always made first. (Phase 5 changed this from the first plan.)
- `allowDowngrade = false`.
- **States:** `idle`, `checking`, `up_to_date`, `available`, `downloading` (percent, speed),
  `ready` (downloaded), `error`, `unsupported` (a developer's run or Linux build: "Updates work in the
  installed app").
- **Checks:** at start (after 1 minute, so it never slows opening), then every 6 hours, plus the button.
  All failures are quiet. A shop with no internet must see nothing wrong.
- **Install:** `quitAndInstall(true, true)`: silent install, then StorePro opens again. The per-user NSIS
  installer needs no admin prompt.
- **Before installing:** make an automatic backup with the existing `BackupService`. Database changes
  (migrations) only go forward, so this backup is the way back. If the backup fails, tell the owner and
  ask before going on.
- **Never in the middle of work:** the "Restart and install" button asks to confirm, and warns if a bill
  is open in the cart. The automatic install on close happens only when the owner closes the app.

New IPC channels (all `signed-in`):

| Channel                 | Does                                              |
| ----------------------- | ------------------------------------------------- |
| `update:get-status`     | Current state (for when the screen opens)         |
| `update:check`          | Check now                                         |
| `update:download`       | Start the download                                |
| `update:install`        | Backup, then quit and install                     |
| event `update:changed`  | Pushes every state change and download progress   |

### 3.3 The screen

- **Settings → Updates** (the card we already added): shows the current version, then the state:
  "You are up to date", "Version 1.3.0 is ready" with the release notes and a **Download** button, a
  progress bar while downloading, and **Restart and install** when ready.
- **A thin bar at the top** (like the trial bar) when an update is ready: "Version 1.3.0 is ready.
  Install it when you finish today's work." with **Install now** and **Later**.
- A required update (`minimum_version`) shows a full screen that explains it and offers the download.
  It never appears for a shop that is up to date.

### 3.4 Safety (important, because an update runs code on every shop's computer)

1. **https only.** The feed address is fixed inside the app. It is not read from the server's answer.
2. **Checksum.** `electron-updater` checks the SHA-512 in `latest.yml` before it installs.
3. **A checksum from the same server is not enough.** If someone breaks into the server, they could
   replace both the installer and `latest.yml`. Two protections, use both:
   - **Windows code signing.** Set `verifyUpdateCodeSignature: true` and `publisherName` in
     `electron-builder.yml`. The app then refuses any installer that is not signed by our company. This
     is the real protection and **needs the code-signing certificate**, which we do not have yet.
   - **Our own signature on the feed.** The build signs `latest.yml` with a private key kept only by the
     developers (not on the server). The app has the public key (the same pattern as the licence). The
     server cannot make a valid feed. This works even before the certificate arrives.
4. **No downgrade**, and the app never installs a version that does not parse.
5. The feed request sends only the version and platform. No shop data, no licence details.

### 3.5 Things that can go wrong, and what we do

| Risk                                            | What we do                                                                                   |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Download stops (power cut, weak internet)       | Resume from the part already downloaded; the partial file is deleted if the checksum fails.  |
| Bad release reaches shops                        | Admin page **Pause** and **Make latest**. Start with a small rollout percent for big changes. |
| Update installs but the database change fails   | The existing startup check and the backup from step "Before installing" let us restore.      |
| Antivirus or Smart App Control blocks the update | Needs the signed installer. Without a certificate, some computers will block it.            |
| Trial ended or licence blocked                  | Updates need a signed-in user, so they are not reachable while StorePro is locked. A shop locked out by a bad release installs the fix by hand from the download page. |
| Server is down                                  | The check is quiet; the shop keeps working on its current version.                           |
| A developer releases from a wrong branch        | `npm run release` refuses unless the git tree is clean, tests pass, and the version is new.  |

## 4. Work in phases

Each phase is its own commit and can be checked on its own.

**Phase 1: Feed on the server** (no app changes yet) — **done**
- Serve `/updates/stable/*` with `Range`, correct types, and short cache for `latest.yml`.
- `releases` table, `POST /admin/releases` (upload and check), pause, make latest.
- Admin page "Releases".
- Tests: upload with a wrong checksum is refused; `Range` returns the right bytes; pause hides a version.

**Phase 2: Build and release command** — **done** (steps in `docs/releasing.md`)
- `electron-builder.yml`: `publish: {provider: generic, url: https://<server>/updates/stable}`.
- `npm run release`: build, sign, sign `latest.yml` with our feed key, upload.
- Update `docs/` with the release steps. Keep `verifyUpdateCodeSignature: false` until the certificate
  exists.

**Phase 3: Update service in the app** — **done** (the public key still has to be set in `updateConfig.ts`)
- The server now also serves `latest.yml.sig`. The app must fetch `latest.yml` and the `.sig`, check the
  signature with the public key inside the app, and only then let `electron-updater` run. To stop
  a server from answering the two requests differently, the app should hand the checked text to the
  updater (a small custom provider) instead of letting it download `latest.yml` a second time.
- Add `electron-updater`. Write `UpdateService` and the five IPC pieces above. Feed signature check.
- Automatic backup before install. Quiet background checks.
- Replace the first `UpdateService` (link only). Keep the version compare helpers.
- Tests with a fake updater: every state change, failure while downloading, no downgrade, backup before
  install, checks stay quiet offline.

**Phase 4: Screens** — **done** (the required minimum is written into the signed `latest.yml`, not kept in the server's database)
- Settings card with states and progress; top bar when ready; required-update screen.
- Screen tests for each state; the accessibility test (`axe`) covers the new screens.

**Phase 5: Real test on Windows** — **rehearsal done** (`npm run update:rehearse`); **the Windows run in `docs/testing-updates.md` is still to be done by a person on a Windows computer**
- This cannot be fully proved on a Mac. On a Windows computer or virtual machine: install 1.2.2, release
  1.2.3 to a test server, update in the app, confirm the data is kept. Repeat with a cut-off network
  during the download, and with a bad checksum.
- electron-updater can be tried on a developer build with a `dev-app-update.yml` pointing at a local
  folder, for quick checks of the screens.

**Phase 6: Turn on the real protections** — **built, but not switched on**: staged rollout is done; the update key and the Windows certificate are still yours to set up (go-live checklist in `docs/releasing.md`)
- When the code-signing certificate is ready: `verifyUpdateCodeSignature: true`, `publisherName`.
  The first signed release must be installed by hand once, because older unsigned versions cannot
  check a signature.
- Optional: rollout percent and `minimum_version`.

## 5. Decisions needed from you

1. **Code-signing certificate.** Without it, some Windows computers block the installer and the update.
   Updates still work on computers that allow unsigned apps. Should we start buying it now (1 to 5 days)?
2. **Where the installers are stored.** Each installer is about 100 MB. The licence server's disk can
   hold a few versions. Is its host (Docker volume) fine for this, or do we want separate file storage
   later? Start with the server's disk.
3. **Who can release.** A single admin token today. Is that enough, or should releasing need a second key
   (the feed signing key)? The plan uses both.
4. **Asking before download.** The plan asks the owner before downloading. Do you want it to download
   quietly in the background instead, and only ask before installing? (Most apps do this; it costs the
   shop's data plan.)
5. **Required updates.** Do you want the "must update" feature in the first version, or later?

## 6. Not in this plan

- Mac or Linux updates (StorePro ships for Windows only).
- Beta or test channels. The feed folder name (`stable`) leaves room for them.
- Updating the licence server itself. That is done by the host (Docker).
