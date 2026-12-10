import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { hostname } from 'node:os'

/** The computer's own id, as the system keeps it, or null when it cannot be read. */
function systemId(): string | null {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync(
        'reg',
        ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'],
        { encoding: 'utf8', timeout: 4000, windowsHide: true }
      )
      return /MachineGuid\s+REG_SZ\s+(\S+)/i.exec(out)?.[1] ?? null
    }
    if (process.platform === 'darwin') {
      const out = execFileSync('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], {
        encoding: 'utf8',
        timeout: 4000
      })
      return /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(out)?.[1] ?? null
    }
    if (process.platform === 'linux') {
      const out = execFileSync('cat', ['/etc/machine-id'], { encoding: 'utf8', timeout: 4000 })
      return out.trim() || null
    }
  } catch {
    // Falls back to a code made when StorePro first ran.
  }
  return null
}

/**
 * A short code for this computer, like `A1B2-C3D4-E5F6-7890`. It is a hash, so the computer's real
 * id is never sent anywhere. `fallback` is a random id saved on first run, used only when the
 * system's own id cannot be read.
 */
export function machineCodeFor(fallback: string, read: () => string | null = systemId): string {
  const id = read() ?? `${fallback}|${hostname()}`
  const hash = createHash('sha256').update(`storepro-machine:${id}`).digest('hex').slice(0, 16)
  return (hash.toUpperCase().match(/.{4}/g) ?? []).join('-')
}
