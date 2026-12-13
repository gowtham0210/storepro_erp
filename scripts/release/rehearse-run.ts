import { spawn } from 'node:child_process'
import { rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { build } from 'vite'

/**
 * `npm run update:rehearse`: bundles scripts/release/rehearse.ts (which uses the app's own source,
 * with its @shared paths) and runs it inside Electron, which the real updater needs.
 */
const root = resolve(import.meta.dirname, '..', '..')
// Inside node_modules, so the bundle finds the project's packages (electron-updater) like the app does.
const out = join(root, 'node_modules', '.cache', 'storepro-rehearse')

await build({
  root,
  configFile: false,
  logLevel: 'warn',
  resolve: { alias: { '@shared': join(root, 'src/shared') } },
  build: {
    ssr: join(root, 'scripts/release/rehearse.ts'),
    outDir: out,
    emptyOutDir: true,
    minify: false,
    rollupOptions: { output: { format: 'es', entryFileNames: 'rehearse.mjs' } }
  }
})

const electron = createRequire(import.meta.url)('electron') as string
const child = spawn(electron, [join(out, 'rehearse.mjs')], {
  stdio: 'inherit',
  cwd: root,
  env: { ...process.env, STOREPRO_ROOT: root }
})
child.on('exit', (code) => {
  rmSync(out, { recursive: true, force: true })
  process.exit(code ?? 1)
})
