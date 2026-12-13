# Releasing a new version

One command builds the installer, signs the update list, uploads everything to the licence server
and makes the new version live. Shops with StorePro installed are then offered the update.

## Once: set up the keys

1. **Update signing key.** Run `npm run update-keys`. It makes `.update-private-key.pem` in the project
   folder (git ignores it). **Back it up somewhere safe and never share it.** It proves that an update
   list really comes from us, even if someone breaks into the server. If it is lost, every shop needs a
   new installer.
2. Put the **public key** it prints in two places:
   - on the licence server as `UPDATE_PUBLIC_KEY`. The server then refuses any release that was not
     signed with your key;
   - in `src/main/updates/updateConfig.ts` as `UPDATE_PUBLIC_KEY`, then commit it. StorePro checks every
     update list against it. **While it is empty StorePro never updates itself**, so do this before the
     first release you want shops to receive. Shops must install that release by hand once, because
     older versions have no key to check with.
3. Set `STOREPRO_ADMIN_TOKEN` on your computer to the licence server's `ADMIN_TOKEN`.
4. Installer signing (the Windows certificate) is separate: see `docs/windows-signing.md`.

## Each release

1. Raise `"version"` in `package.json` (for example `1.2.3`) and add a line to `CHANGELOG.md`.
   Commit everything. The command refuses to run if anything is not committed, and it must be run
   from `main`.
2. Run `npm run update:rehearse` (about 20 seconds). It must say every step passed. It tests the real
   update path against a real server on your computer (see `docs/testing-updates.md`).
3. Run:

   ```bash
   npm run release -- --notes "Faster billing and a fix for GST reports"
   ```

   The notes are shown to shops when an update is ready. Write them in plain words.

4. The command does these steps and stops at the first problem:
   - checks that the code is committed and the version is higher than the live one;
   - runs the tests, then `npm run dist:win` (builds and signs the installer);
   - checks that `latest.yml` matches the installer (version, size, SHA-512);
   - signs `latest.yml` with your update key;
   - uploads the four files, and the server checks them again before making the version live.

## Useful options

| Option            | What it does                                                                 |
| ----------------- | ---------------------------------------------------------------------------- |
| `--dry-run`       | Does everything except the upload. Use it to try a release safely.           |
| `--rollout 10`    | Offer it to about 10% of shops first (see below).                            |
| `--minimum 1.2.5` | Shops older than 1.2.5 must update before they can keep working. See below.  |
| `--skip-build`    | Uses the files already in `dist/`. Use it to try the upload again.           |
| `--minimum 1.2.5` | Shops older than 1.2.5 must update before they can keep working (see below). |

## Releasing to a few shops first

For a big change, offer the update to some shops first and raise it later:

```bash
npm run release -- --notes "New GST reports" --rollout 10
```

Only about 10% of shops are offered it (each shop has a fixed place from 0 to 99, worked out from its own
install; nothing about the shop is sent). The other 90% keep being offered the version before it, so
nobody is left without an update. If it looks good, open the licence server's `/admin`, **App updates**,
press **Set rollout** and enter `50`, then `100`. If it does not, press **Pause**. Raise it slowly over a
few days, and watch for calls from shops.

## Before the first release (go-live checklist)

Do these once. Until the first two are done, StorePro does not update itself at all.

1. `npm run update-keys`, and **back up `.update-private-key.pem`** (a password manager or an encrypted
   disk). If it is lost, every shop needs a new installer by hand.
2. Put the public key it prints in `src/main/updates/updateConfig.ts` (`UPDATE_PUBLIC_KEY`), commit it,
   and set the same key on the licence server as `UPDATE_PUBLIC_KEY`.
3. `npm run update:rehearse` passes.
4. The Windows checks in `docs/testing-updates.md` all pass on a Windows computer.
5. The code-signing certificate works, and the update signature check is on
   (`docs/windows-signing.md`, section 4). Without it updates still work, but shops cannot check
   that the installer is ours, and Windows may block it.
6. The first release that has updates in it is installed by hand on every shop (older copies cannot
   update themselves). Release the next version, 1.x+1, as the first real update.

## Making an update required

Most updates are optional: shops see a thin bar at the top and update when they choose. For a change
that cannot wait (for example a fix for wrong GST), add `--minimum`:

```bash
npm run release -- --notes "Fixes GST on credit notes" --minimum 1.2.5
```

Shops running a version **older than 1.2.5** then see "StorePro needs to be updated" instead of their
pages, with the download button for an administrator. Their data is kept. The sidebar and sign out
still work. The minimum is written into `latest.yml` before it is signed, so nobody can add one
without the update key. It can never be higher than the version being released.

**Use it rarely.** A shop with no administrator nearby, or no internet, cannot use StorePro until
it is updated. Call Deep Web Studio (shown on the screen) is the only help they have.

## If something goes wrong

- **Upload stopped half way:** nothing went live. Run again with `--skip-build`.
- **A bad version went live:** open the licence server's `/admin`, **App updates**, and press **Pause**
  on it, or **Make latest** on the older good version. Then fix the problem and release a **higher**
  version number. Shops that already installed the bad version get the fix as a normal update.
- **"not higher than the live version":** versions only go up. Raise `"version"` in `package.json`.
