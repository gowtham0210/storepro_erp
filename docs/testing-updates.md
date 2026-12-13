# Testing in-app updates

Updates have two kinds of test. The first runs on any computer and is already part of the project.
The second needs a **Windows** computer, because running the installer is Windows only.

## 1. The rehearsal (any computer, about 20 seconds)

```bash
npm run update:rehearse
```

It starts the real licence server, releases signed versions to it the way `npm run release` does, and
runs StorePro's real update service with the real `electron-updater` downloader over real HTTP. It
prints PASS or FAIL for each of these:

| Step                                                                   | What must happen                                          |
| ---------------------------------------------------------------------- | --------------------------------------------------------- |
| No release yet                                                         | "No update is available yet"; no crash                    |
| Server has the same version                                            | "Up to date"                                              |
| New version released                                                   | Found, release notes shown, download with rising progress |
| Downloaded installer                                                   | Its SHA-512 equals the one in `latest.yml`                |
| Install                                                                | Safety copy first, then the installer starts              |
| Installer damaged on the server after release                          | Download refused, nothing left in the cache               |
| Connection cut half way                                                | A plain error; a retry then works                         |
| `latest.yml` changed after it was signed                               | "Could not be trusted"; nothing downloaded                |
| App holds a different key                                              | "Could not be trusted"                                    |
| Server given a release signed with another key, or a wrong admin token | Refused                                                   |
| `--minimum` release                                                    | Older shops are marked "required"                         |
| Bad release paused                                                     | Shops are offered the version before it                   |

Add `REHEARSE_VERBOSE=1` to see what the updater says, and `REHEARSE_KEEP=1` to keep its folder.
Run it before every release. If a step fails, do not release.

## 2. What only Windows can check

The rehearsal cannot run the installer or the **differential download** (only the changed parts of an
installer are downloaded; it needs the installed copy of the previous installer). Do this once on a
Windows computer or virtual machine, and again after any change to the updater, the installer settings
or the licence server. A Windows 11 virtual machine is enough.

### Set up

1. Install Node.js 24 and clone the project. Run `npm ci`.
2. **Smart App Control and SmartScreen:** an unsigned installer can be blocked (see
   `docs/windows-signing.md`). Use a test virtual machine where Smart App Control is off, or sign the
   test builds. Without a certificate you may need "More info, Run anyway" on the first install.
3. Make test keys: `npm run update-keys`. Keep the public key it prints.
4. Make the test server's own licence key once: `node licence-server\scripts\generate-keys.ts`. Then start a
   **test licence server** on the same computer (a real one is not needed):

   ```powershell
   $env:ADMIN_TOKEN = "test-token"
   $env:UPDATE_PUBLIC_KEY = "<the public key from step 3>"
   $env:PORT = "8080"
   node licence-server\src\server.ts
   ```

5. Make a **baseline** installer of the current version (for example 1.2.2): `npm run dist:win`. Copy
   `dist\StorePro-Setup-1.2.2-x64.exe` somewhere safe, and install it.
6. Tell the installed StorePro to use the test server and key (these work in a packaged copy, and are
   the only way to test without changing the production key). Then close and reopen StorePro:

   ```powershell
   setx STOREPRO_UPDATE_URL "http://127.0.0.1:8080/updates/stable"
   setx STOREPRO_UPDATE_PUBLIC_KEY "<the public key from step 3, on one line with \n between lines>"
   ```

   The licence still goes to the real licence server, so start the free trial on this computer as
   usual (it needs the internet once).

7. In StorePro make some data you can recognise afterwards: a product, a customer, one bill.

### Release a new version to the test server

1. Raise `"version"` in `package.json` to `1.2.3`. Do not commit.
2. `npm run release -- --dry-run --notes "Test update"` builds, signs `latest.yml` with your key and
   leaves the four files in `dist\`. (`--dry-run` is used because a real release insists on a clean tree
   and the `main` branch; a dry run only prints a note about uncommitted changes.)
3. Open `http://127.0.0.1:8080/admin`, enter `test-token`, and under **App updates** type `1.2.3`,
   choose those four files, and press **Upload and release**.

### Check each of these, and write down PASS or FAIL

| #   | Do this                                                                                                                      | It must                                                                                                                      |
| --- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 1   | Open Settings, Updates. Press **Check for updates**                                                                          | Show "Version 1.2.3 is available" and the notes. The bar at the top says it is ready to download                             |
| 2   | Press **Download update**                                                                                                    | Show a progress bar that rises to 100%, then "ready to install"                                                              |
| 3   | Look at the log (`%APPDATA%\StorePro\logs`)                                                                                  | For the **first** update, a line about downloading block maps. Note whether it says it fell back to a full download          |
| 4   | Press **Restart and install**, confirm                                                                                       | A safety copy appears in the backups folder, StorePro closes, the installer runs **without questions**, StorePro opens again |
| 5   | Look at the footer and Settings                                                                                              | The version is now 1.2.3. The trial days are unchanged                                                                       |
| 6   | Look for the data you made in step 7                                                                                         | The product, customer and bill are all still there                                                                           |
| 7   | Release `1.2.4` the same way. On the 1.2.3 copy, check, download and read the log                                            | **Differential download**: the log shows it downloading only changed parts. Note how much was downloaded                     |
| 8   | Release `1.2.5`. Start the download, then turn off the network adapter                                                       | A plain error, no crash. Turn the network on, press **Check for updates**, then **Download update**; it finishes             |
| 9   | With an update downloaded, close StorePro from the window's close button                                                     | It closes normally and does **not** install by itself. Open it again: still the old version, bar still shown                 |
| 10  | On the test server's disk, change one byte in the 1.2.5 `.exe` (in `licence-server\data\releases\stable\1.2.5`) and download | The download is refused with "did not pass its check". The old version keeps working                                         |
| 11  | Pause 1.2.5 in the admin page                                                                                                | A shop that has not updated is now offered the version before it                                                             |
| 12  | Release `1.3.0` with `--minimum 1.2.5` (use `--dry-run`, then upload by hand)                                                | A copy running 1.2.3 shows "StorePro needs to be updated" and no bills page. After updating it works again                   |
| 13  | Sign in as a cashier                                                                                                         | Sees the bar and the Updates card, but no Download or Install buttons                                                        |
| 14  | Turn off the test server and press **Check for updates**                                                                     | A plain "could not check" message; billing still works                                                                       |
| 15  | Run the installer by hand over the top of a running StorePro                                                                 | Note what the user sees (this is what a shop sees if the silent install fails)                                               |

### When the certificate is ready

Do the whole table again with a **signed** installer, then set `verifyUpdateCodeSignature: true` and
`publisherName` in `electron-builder.yml` (plan phase 6). Check that Windows does not warn during the
silent install. The first signed release must be installed by hand, because older copies cannot check a
signature.

### Report

Put the table with PASS or FAIL, the Windows version, the StorePro versions used, and the log lines for
rows 3 and 7 in the project notes. A FAIL on rows 4 to 7 means: do not release updates to shops.
