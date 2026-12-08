import { join } from 'node:path'
import { TEST_STORE } from '@shared/test/stores'
import { describe, expect, it } from 'vitest'
import { OWNER } from '../auth/test/testbed'
import { useTempDir } from '../test/helpers'
import { openFileBackedStore } from './test/fileBackedStore'

/** A4-11: the invoice printer setting survives a backup and a restore, and nothing else about printing moves. */
describe('Backup and restore with the A4 invoice printer setting (A4-11)', () => {
  const getTempDir = useTempDir()

  it('brings the invoice printer setting back, and leaves the receipt printer setting alone', async () => {
    const source = openFileBackedStore(getTempDir(), 'source.db', '1.2.1')
    const fresh = openFileBackedStore(getTempDir(), 'fresh.db', '1.2.1')
    try {
      await source.bed.storeService.completeSetup({ store: TEST_STORE, administrator: OWNER })
      source.bed.moduleService.setEnabled(source.bed.actor(), {
        code: 'electronics',
        enabled: true
      })
      const config = {
        enabled: true,
        printerName: 'HP LaserJet',
        paperSize: 'A4',
        onlyPrinter: true,
        autoPrintAfterCheckout: 'invoice'
      } as const
      source.bed.printingService.setInvoicePrinterConfig(source.bed.actor(), config)
      const receiptBefore = source.bed.printingService.getPrinterConfig(source.bed.actor())

      const backup = source.backups.createBackup(source.bed.actor(), {
        destinationDir: join(getTempDir(), 'exported')
      })
      expect(backup.status).toBe('succeeded')

      await fresh.bed.storeService.completeSetup({
        store: { ...TEST_STORE, name: 'Temporary Blank Store' },
        administrator: OWNER
      })
      expect(
        fresh.db.all("SELECT * FROM app_settings WHERE setting_key = 'invoiceprinterconfig'")
      ).toEqual([])
      fresh.backups.restoreBackup(fresh.bed.actor(), {
        filePath: backup.filePath!,
        relaunchAfterRestore: false
      })

      // The app restarts after a restore, so the owner signs in again.
      await fresh.bed.auth.signIn({ username: OWNER.username, password: OWNER.password })
      expect(fresh.bed.printingService.getInvoicePrinterConfig(fresh.bed.actor())).toEqual(config)
      expect(fresh.bed.printingService.getPrinterConfig(fresh.bed.actor())).toEqual(receiptBefore)
    } finally {
      source.close()
      fresh.close()
    }
  })
})
