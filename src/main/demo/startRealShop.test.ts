import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { useMigratedDb } from '../db/test/testDb'
import { LicenceRepository } from '../licence/licenceRepository'
import { deleteStoreFiles, restoreLicenceRows, saveLicenceRows } from './startRealShop'

describe('starting a real shop', () => {
  const getDb = useMigratedDb()
  const clock = { now: () => 1_000 }

  it('keeps the licence and the trial notes across the wipe, and nothing else', () => {
    const before = getDb()
    const licence = new LicenceRepository(before, clock)
    licence.setToken('signed.token.value')
    licence.setLastSeen(123_456)
    const installId = licence.installId()
    before.run(
      "INSERT INTO app_settings (setting_key, setting_value, updated_at) VALUES ('sample.shop', '1', 1)"
    )

    const file = join(mkdtempSync(join(tmpdir(), 'storepro-carry-')), 'licence-carry.json')
    saveLicenceRows(before, file)
    expect(readFileSync(file, 'utf8')).not.toContain('sample.shop')

    // A new, empty data file: the licence is put back, the sample marker is not.
    const after = getDb()
    after.run("DELETE FROM app_settings WHERE setting_key LIKE 'licence.%'")
    after.run("DELETE FROM app_settings WHERE setting_key = 'sample.shop'")
    restoreLicenceRows(after, file, 2_000)
    const restored = new LicenceRepository(after, clock)
    expect(restored.getToken()).toBe('signed.token.value')
    expect(restored.getLastSeen()).toBe(123_456)
    expect(restored.installId()).toBe(installId)
    expect(
      after.get('SELECT 1 FROM app_settings WHERE setting_key = ?', ['sample.shop'])
    ).toBeUndefined()
    // The copy is used once.
    expect(existsSync(file)).toBe(false)
  })

  it('does nothing when there is no copy of the licence', () => {
    expect(() => restoreLicenceRows(getDb(), join(tmpdir(), 'no-such-carry.json'), 1)).not.toThrow()
  })

  it('does not put back anything that is not a licence note', () => {
    const db = getDb()
    const file = join(mkdtempSync(join(tmpdir(), 'storepro-carry-')), 'licence-carry.json')
    writeFileSync(
      file,
      JSON.stringify([{ setting_key: 'sample.shop', setting_value: '1' }]),
      'utf8'
    )
    restoreLicenceRows(db, file, 1)
    expect(
      db.get('SELECT 1 FROM app_settings WHERE setting_key = ?', ['sample.shop'])
    ).toBeUndefined()
  })

  it('deletes the data file and the files beside it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'storepro-data-'))
    for (const name of ['storepro.db', 'storepro.db-wal', 'storepro.db-shm', 'other.txt']) {
      writeFileSync(join(dir, name), 'x')
    }
    deleteStoreFiles(dir)
    expect(existsSync(join(dir, 'storepro.db'))).toBe(false)
    expect(existsSync(join(dir, 'storepro.db-wal'))).toBe(false)
    expect(existsSync(join(dir, 'storepro.db-shm'))).toBe(false)
    expect(existsSync(join(dir, 'other.txt'))).toBe(true)
  })
})
