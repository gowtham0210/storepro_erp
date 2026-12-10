# Signing the Windows installer

**Why:** Windows 11 _Smart App Control_ blocks any program whose publisher it cannot check ("blocked
an app that may be unsafe", with no _Run anyway_ button). The older _SmartScreen_ shows a blue
"Windows protected your PC" screen. A **signed** installer fixes the first and, over time, the second.
The trial and licence (Release 1.3) do not affect this: an unsigned installer is blocked either way.

## 1. Get a code-signing certificate (once, about 1 to 5 working days)

Buy an **OV (organisation validated) code-signing certificate** in the company's name. Since 2023 the
key must be held on hardware or by a cloud service, so a plain `.pfx` file is no longer sold.

| Choice                                    | Good for                             | Notes                                                                                                                                                                            |
| ----------------------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **SSL.com eSigner** (cloud)               | Building on a Mac or on any computer | No USB token. Works with the script here. **Recommended.**                                                                                                                       |
| USB token (Sectigo, DigiCert, GlobalSign) | Building on one Windows computer     | Someone must plug it in at each build.                                                                                                                                           |
| Azure Trusted Signing                     | Cheapest (about US$10 a month)       | Was open only to companies in a few countries (US, Canada, EU, UK). Check whether an Indian company can use it before choosing it. Needs a different setup from the script here. |

The company checks (registration documents, a phone call) are what take time. Start now.

**Smart App Control** trusts a certificate chain once Microsoft knows it. A new certificate may
still warn for a few weeks until enough people have installed the app. This is normal.

## 2. Settings for the build

`scripts/sign-windows.cjs` reads these environment variables when you build. Set **one** provider.
Never put the values in git.

**A) SSL.com eSigner (works on a Mac):** download _CodeSignTool_ from SSL.com (their eSigner guide),
unzip it, and set:

```bash
export ESIGNER_USERNAME="your SSL.com login"
export ESIGNER_PASSWORD="your SSL.com password"
export ESIGNER_CREDENTIAL_ID="the credential id shown in your SSL.com account"
export ESIGNER_TOTP_SECRET="the secret from enabling OAuth/TOTP for eSigner"
export CODESIGNTOOL_PATH="/path/to/CodeSignTool"      # the folder that holds CodeSignTool.sh
```

CodeSignTool needs Java 11 or newer on the computer.

**B) A certificate on a Windows computer:** `WIN_CERT_SHA1` (the thumbprint of the installed or USB
certificate), or `WIN_CERT_PFX` and `WIN_CERT_PASSWORD` for a file. `signtool.exe` (from the Windows
SDK) must be on the PATH, or set `SIGNTOOL_PATH`.

## 3. Build a signed installer

```bash
npm run dist:win
```

The log shows `[sign] eSigner: StorePro.exe`, then the uninstaller and `StorePro-Setup-<version>-x64.exe`.
A line `[sign] NOT SIGNED` means the settings were not found.
To see what would run without signing, set `SIGN_DRY_RUN=1`.

## 4. Check it

On a Windows computer, right-click the installer, choose **Properties → Digital Signatures**: your
company name and a timestamp should be listed. Or run `signtool verify /pa /v StorePro-Setup-*.exe`.
Then install it on a computer with Smart App Control on.

## 5. Each release

1. Set `LICENCE_SERVER_URL` in `src/main/licence/licenceConfig.ts` (see `licence-server/README.md`).
2. Build a signed installer (step 3) and check it (step 4).
3. Upload it where `DOWNLOAD_URL` points. Never sign a build you have not checked.
4. Renew the certificate before it ends (usually 1 to 3 years). Files signed earlier stay valid because
   they are timestamped.
