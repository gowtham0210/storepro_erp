# StorePro licence server

Gives each shop a **15-day free trial** and signs the licence that StorePro checks on the shop's
computer. It also lets Deep Web Studio extend a trial, switch a shop to a paid licence, or block one.
A small page at `/` lets customers download the installer; `/admin` is for Deep Web Studio only.

**What it keeps:** the shop's name, phone and email, the computer's code, and the dates. **It never
receives sales, GST, customers or any business data.** Those stay on the shop's computer.

It has no packages to install: it needs only **Node 24 or newer**.

## 1. Set it up once

```bash
cd licence-server
node scripts/generate-keys.ts      # makes .licence-private-key.pem and prints the public key
```

- The **private key** (`.licence-private-key.pem`) signs licences. **Back it up somewhere safe and never
  share or commit it.** If it is lost, every shop needs a new installer.
- The **public key** is already inside StorePro (`src/main/licence/licenceConfig.ts`) for the key that
  was made with the app. If you make a new pair, put the new public key there and rebuild.
- Copy `.env.example` to `.env` and fill it in. `ADMIN_TOKEN` is a long random text (for `/admin`).
  `DOWNLOAD_URL` is where the installer is stored (a link, https). `APP_VERSION` is the newest
  version, for example `1.2.2`. The "Check for updates" button in StorePro compares its own version
  with `APP_VERSION`, so change both every time you release a new installer.

## 2. Run it

**Docker (any host):**

```bash
docker build -t storepro-licence .
docker run -d --name storepro-licence -p 8080:8080 \
  -e ADMIN_TOKEN=... -e DOWNLOAD_URL=... \
  -e LICENCE_PRIVATE_KEY="$(cat .licence-private-key.pem)" \
  -v storepro-licences:/data storepro-licence
```

**A plain server (Ubuntu, Node 24):** copy this folder, set the variables, and run
`node --disable-warning=ExperimentalWarning src/server.ts` under systemd or pm2.

**Always put it behind HTTPS** (Caddy, Nginx, or your host's own HTTPS). Point a name such as
`licence.yourdomain.in` at it. **Back up the `/data` folder** (`licences.db`): it is the list of shops.

## 3. Tell StorePro where it is

Before building the installer, set `LICENCE_SERVER_URL` in `src/main/licence/licenceConfig.ts` to the
address above (for testing, the `STOREPRO_LICENCE_URL` environment variable overrides it). A packaged
StorePro always checks the licence; a developer run (`npm run dev`) never does. To try the lock
screens in a developer run, start it with `STOREPRO_ENFORCE_LICENCE=1`.

## 4. How it works for a shop

1. The shop installs StorePro and types its name, phone and email. The server gives a trial of 15
   days, counted from that moment, with both the retail and the Electronics features.
2. The licence is saved on the computer and checked there, so billing works with no internet. The
   days count down on the computer.
3. When the internet is there, StorePro asks the server about every 6 hours, so an extension, a paid
   licence or a block arrives by itself.
4. After 15 days StorePro shows: _"Your 15-day trial has ended. Please contact Deep Web Studio on
   8883666063."_ The shop's data stays on the computer.

## 5. Day-to-day: the `/admin` page

Open `https://your-server/admin`, enter the admin token, and you see every shop. For each one:

- **+15 days** extends the trial.
- **Make paid 1 year** switches it to a paid licence for a year (from today, or from its end date if later).
- **Block / Unblock** stops it at its next check (the shop sees the contact message).
- **Make an activation code by hand:** for a computer that cannot reach the server. The shop reads out
  the _machine code_ shown on the activation screen (**I have an activation code**), you make a code
  here and send it, and the shop pastes it in.

The same actions are plain HTTP calls with `Authorization: Bearer <ADMIN_TOKEN>`:
`GET /admin/licences`, `POST /admin/extend`, `/admin/convert`, `/admin/revoke`, `/admin/issue`.

## 6. What this does and does not stop

- **One trial for each phone number, email and computer.** A second try on the same computer gets the
  same licence, with nothing extended. A new email on a different computer with the same phone is refused.
- **A licence cannot be edited:** it is signed, and a changed one is refused. Copying it to another
  computer fails too, because it is tied to the computer's code.
- **Setting the clock back** is noticed on the computer (StorePro asks for the right date).
- **It is not unbreakable.** Someone with the program and time could remove the check, as with any
  desktop program. This is meant to keep honest shops honest and to give you control and a record of
  who has a trial, not to stop a determined expert. Reinstalling Windows changes the computer's code;
  the shop then contacts you, and you can issue a new activation code.
- **Windows "Smart App Control"** blocks installers that are not signed. The licence does not fix that:
  sign the installer with a code-signing certificate (see `electron-builder.yml`).

## Help code for a locked-out shop

If a shop administrator forgets their password and has lost their recovery key:

1. Check who is asking first: call the phone number you have on file for the shop.
2. Ask for the 20-character request code shown on StorePro's **Get a help code** screen, then run:

   ```bash
   npm run help-code -- XXXX-XXXX-XXXX-XXXX-XXXX
   ```

3. Send the line starting with `H1.` to the shop. It works once, for 24 hours, on that computer only.

**Warning:** Anyone with this code and access to the shop's computer can take over the administrator
account.

## Update feed (for in-app updates)

The server also holds the installers that StorePro downloads for its own updates. Files are kept in
`RELEASES_DIR` (default: a `releases` folder next to the database, so it is on the same disk as the
data volume). Each installer is about 100 MB, so leave room for several versions. Old versions must
stay, because an update uses the old version's `.blockmap` to download only what changed.

**To release a version:** the normal way is `npm run release` on the developer's computer (see
`docs/releasing.md`); it builds, signs and uploads in one step. The steps below are the same thing by
hand. Run `npm run dist:win`, then open `/admin`, enter the admin token, and in
**App updates** type the version and choose the three files from `dist/`: `latest.yml`, the `.exe`
installer and the `.exe.blockmap`. Press **Upload and release**. The server checks that the version,
file names, size and SHA-512 checksum match before the version goes live. Nothing goes live if a check
fails. The same steps work with `curl`: `PUT /admin/releases/<version>/files/<name>` for each file,
then `POST /admin/releases/publish` with `{"version": "1.3.0", "notes": "..."}` (use the header
`Authorization: Bearer <ADMIN_TOKEN>`).

**If a release is bad:** press **Pause** on it (shops are then offered the newest version that is not
paused), or **Make latest** on an older version. Shops that already installed the bad version stay on
it until a higher version is released. Version numbers only go up.

Set `UPDATE_PUBLIC_KEY` (the public key from `npm run update-keys`) so the server refuses any release
that is not signed with the developers' key. `/updates/stable/latest.yml.sig` is served beside
`latest.yml`.

What the app reads (no sign-in needed): `/updates/stable/latest.yml` (the live version, as built),
the installer and blockmap at `/updates/stable/<file name>` (partial downloads supported), and
`/api/updates/latest` (version and notes in plain words).
