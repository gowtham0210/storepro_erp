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
2. Run:

   ```bash
   npm run release -- --notes "Faster billing and a fix for GST reports"
   ```

   The notes are shown to shops when an update is ready. Write them in plain words.

3. The command does these steps and stops at the first problem:
   - checks that the code is committed and the version is higher than the live one;
   - runs the tests, then `npm run dist:win` (builds and signs the installer);
   - checks that `latest.yml` matches the installer (version, size, SHA-512);
   - signs `latest.yml` with your update key;
   - uploads the four files, and the server checks them again before making the version live.

## Useful options

| Option         | What it does                                                       |
| -------------- | ------------------------------------------------------------------ |
| `--dry-run`    | Does everything except the upload. Use it to try a release safely. |
| `--skip-build` | Uses the files already in `dist/`. Use it to try the upload again. |

## If something goes wrong

- **Upload stopped half way:** nothing went live. Run again with `--skip-build`.
- **A bad version went live:** open the licence server's `/admin`, **App updates**, and press **Pause**
  on it, or **Make latest** on the older good version. Then fix the problem and release a **higher**
  version number. Shops that already installed the bad version get the fix as a normal update.
- **"not higher than the live version":** versions only go up. Raise `"version"` in `package.json`.
