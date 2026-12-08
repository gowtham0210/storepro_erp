import { join } from 'node:path'
import { vi } from 'vitest'
import { createTestbed } from '../../auth/test/testbed'
import { Database } from '../../db/database'
import { migrate } from '../../db/migrator'
import { migrations } from '../../db/migrations'
import { fixedClock } from '../../db/test/testDb'
import { createTestLogger } from '../../test/helpers'
import { BackupRepository } from '../backupRepository'
import { BackupService } from '../backupService'

export const migrateOpts = (appVersion = '1.1.0') => ({
  appVersion,
  backupDir: null,
  clock: fixedClock,
  logger: createTestLogger()
})

/**
 * A store on a real database file, with a backup service that swaps in the restored database the
 * way the app does. Used by the backup, restore and upgrade tests.
 */
export function openFileBackedStore(dir: string, filename: string, appVersion = '1.1.0') {
  const dbPath = join(dir, filename)
  let activeDb = Database.open(dbPath)
  migrate(activeDb, migrations, migrateOpts(appVersion))
  let bed = createTestbed(activeDb)
  const relaunchApp = vi.fn()
  const service = () =>
    new BackupService({
      db: () => activeDb,
      onDatabaseReplaced: (newDb) => {
        activeDb = newDb
        bed = createTestbed(activeDb)
      },
      backups: new BackupRepository(activeDb, bed.clock),
      store: bed.stores,
      audit: bed.auditLog,
      clock: bed.clock,
      logger: createTestLogger(),
      defaultBackupDir: join(dir, 'backups'),
      appVersion,
      adapter: {
        pickFolder: async (path: string) => path,
        pickBackupFile: async () => null,
        relaunchApp
      }
    })
  return {
    get db() {
      return activeDb
    },
    get bed() {
      return bed
    },
    get backups() {
      return service()
    },
    close: () => activeDb.close()
  }
}

export type FileBackedStore = ReturnType<typeof openFileBackedStore>
