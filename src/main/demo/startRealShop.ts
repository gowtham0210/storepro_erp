import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Database } from '../db/database'

/** Where the licence waits while the sample shop's data file is replaced. */
export const LICENCE_CARRY_FILE = 'licence-carry.json'

const LICENCE_KEYS = "setting_key LIKE 'licence.%'"

/**
 * Before the sample shop's data file is deleted: copy out the licence and the trial notes, so
 * starting a real shop does not give the computer a second free trial or lose a paid licence.
 */
export function saveLicenceRows(db: Database, file: string): void {
  const rows = db.all<{ setting_key: string; setting_value: string }>(
    `SELECT setting_key, setting_value FROM app_settings WHERE ${LICENCE_KEYS}`
  )
  writeFileSync(file, JSON.stringify(rows), 'utf8')
}

/** First start after the data file was replaced: put the licence back, then forget the copy. */
export function restoreLicenceRows(db: Database, file: string, now: number): void {
  if (!existsSync(file)) return
  try {
    const rows = JSON.parse(readFileSync(file, 'utf8')) as {
      setting_key: string
      setting_value: string
    }[]
    db.transaction(() => {
      for (const row of rows) {
        if (!row.setting_key.startsWith('licence.')) continue
        db.run(
          `INSERT INTO app_settings (setting_key, setting_value, updated_at) VALUES (?, ?, ?)
           ON CONFLICT (setting_key) DO UPDATE SET setting_value = excluded.setting_value,
             updated_at = excluded.updated_at`,
          [row.setting_key, row.setting_value, now]
        )
      }
    })
  } finally {
    rmSync(file, { force: true })
  }
}

/** The store's data file and the files SQLite keeps beside it. */
export function deleteStoreFiles(dataDir: string): void {
  for (const name of ['storepro.db', 'storepro.db-wal', 'storepro.db-shm']) {
    rmSync(join(dataDir, name), { force: true })
  }
}
