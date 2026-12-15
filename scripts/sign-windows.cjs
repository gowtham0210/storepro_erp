'use strict'
/**
 * Signs one Windows file for electron-builder (it calls this for StorePro.exe, the uninstaller and
 * the installer). Set the variables of ONE provider; with none set, the file is left unsigned and
 * a warning is printed (fine for a test build, not for a release).
 *
 *  A) SSL.com eSigner, cloud signing. Works from a Mac, Linux or Windows computer, no USB token:
 *       ESIGNER_USERNAME, ESIGNER_PASSWORD, ESIGNER_CREDENTIAL_ID, ESIGNER_TOTP_SECRET,
 *       CODESIGNTOOL_PATH   (the folder or the CodeSignTool script from ssl.com/guide/esigner-codesigntool)
 *  B) A certificate file (.pfx) or one in the Windows store or on a USB token. Windows only:
 *       WIN_CERT_PFX + WIN_CERT_PASSWORD        (a .pfx file)
 *       or WIN_CERT_SHA1                         (the thumbprint of a certificate already installed)
 *       Optional: SIGNTOOL_PATH (default: signtool.exe on the PATH)
 *
 * Set SIGN_DRY_RUN=1 to print what would run, without signing.
 */
const { execFileSync } = require('node:child_process')
const { copyFileSync, mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { basename, join } = require('node:path')

const TIMESTAMP = 'http://timestamp.digicert.com'
const env = process.env

function run(command, args, options = {}) {
  if (env.SIGN_DRY_RUN === '1') {
    console.log(
      '[sign] would run:',
      command,
      args.map((a) => (/password|secret/i.test(a) ? '***' : a)).join(' ')
    )
    return
  }
  execFileSync(command, args, { stdio: 'inherit', ...options })
}

function signWithESigner(file) {
  const tool = env.CODESIGNTOOL_PATH
  const folder = mkdtempSync(join(tmpdir(), 'storepro-sign-'))
  try {
    // CodeSignTool writes the signed copy into another folder; it is then moved over the original.
    run(
      process.platform === 'win32' ? join(tool, 'CodeSignTool.bat') : join(tool, 'CodeSignTool.sh'),
      [
        'sign',
        `-username=${env.ESIGNER_USERNAME}`,
        `-password=${env.ESIGNER_PASSWORD}`,
        `-credential_id=${env.ESIGNER_CREDENTIAL_ID}`,
        `-totp_secret=${env.ESIGNER_TOTP_SECRET}`,
        `-input_file_path=${file}`,
        `-output_dir_path=${folder}`
      ],
      { cwd: tool }
    )
    if (env.SIGN_DRY_RUN !== '1') copyFileSync(join(folder, basename(file)), file)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

function signWithSigntool(file) {
  const certificate = env.WIN_CERT_PFX
    ? ['/f', env.WIN_CERT_PFX, '/p', env.WIN_CERT_PASSWORD ?? '']
    : ['/sha1', env.WIN_CERT_SHA1]
  run(env.SIGNTOOL_PATH || 'signtool.exe', [
    'sign',
    '/fd',
    'sha256',
    '/tr',
    TIMESTAMP,
    '/td',
    'sha256',
    '/d',
    'StorePro',
    ...certificate,
    file
  ])
}

exports.default = async function sign(configuration) {
  const file = configuration.path
  const esigner = env.ESIGNER_USERNAME && env.ESIGNER_CREDENTIAL_ID && env.CODESIGNTOOL_PATH
  const signtool = (env.WIN_CERT_PFX || env.WIN_CERT_SHA1) && process.platform === 'win32'
  if (esigner) {
    console.log(`[sign] eSigner: ${basename(file)}`)
    signWithESigner(file)
  } else if (signtool) {
    console.log(`[sign] signtool: ${basename(file)}`)
    signWithSigntool(file)
  } else {
    console.warn(
      `[sign] NOT SIGNED: ${basename(file)} (no signing settings; see docs/windows-signing.md)`
    )
  }
}
