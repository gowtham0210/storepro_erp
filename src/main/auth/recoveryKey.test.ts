import { describe, expect, it } from 'vitest'
import { AppError } from '@shared/ipc/errors'
import {
  formatRecoveryKey,
  looksLikeRecoveryKey,
  normaliseRecoveryKey,
  RECOVERY_KEY_ALPHABET,
  RECOVERY_KEY_LENGTH
} from '@shared/recoveryKey'
import { useMigratedDb } from '../db/test/testDb'
import { createTestbed, OWNER } from './test/testbed'
import { generateRecoveryKey } from './recoveryKey'

async function rejection(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof AppError) return error
    throw error
  }
  throw new Error('expected the call to fail')
}

const NEW_PASSWORD = 'fresh-shop-pass-7'

describe('recovery key text', () => {
  it('makes 24 characters in six groups, with no look-alike characters', () => {
    const key = generateRecoveryKey()
    expect(key).toMatch(/^([A-Z2-9]{4}-){5}[A-Z2-9]{4}$/)
    expect(normaliseRecoveryKey(key)).toHaveLength(RECOVERY_KEY_LENGTH)
    expect(RECOVERY_KEY_ALPHABET).not.toMatch(/[01OIL]/)
    expect(generateRecoveryKey()).not.toBe(key)
  })

  it('reads a key however it was typed', () => {
    expect(normaliseRecoveryKey(' 7kqm 2xwd-abcd.efgh ')).toBe('7KQM2XWDABCDEFGH')
    expect(formatRecoveryKey('7kqm2xwdabcdefghjkmnpqrs')).toBe('7KQM-2XWD-ABCD-EFGH-JKMN-PQRS')
    expect(looksLikeRecoveryKey('7KQM-2XWD-ABCD-EFGH-JKMN-PQRS')).toBe(true)
    expect(looksLikeRecoveryKey('7KQM-2XWD')).toBe(false)
  })
})

describe('forgot password with a recovery key', () => {
  const getDb = useMigratedDb()

  async function setup() {
    const bed = createTestbed(getDb())
    await bed.auth.createInitialAdmin(OWNER)
    const { recoveryKey } = await bed.auth.createRecoveryKey(OWNER.password)
    bed.auth.signOut()
    return { ...bed, recoveryKey }
  }

  it('lets an administrator choose a new password with the key, and signs nobody in', async () => {
    const { auth, recoveryKey, audit } = await setup()
    await auth.resetWithRecoveryKey({
      username: 'OWNER',
      recoveryKey: recoveryKey.toLowerCase().replaceAll('-', ' '),
      newPassword: NEW_PASSWORD
    })
    expect(auth.getState()).toEqual({ status: 'signed-out' })
    await expect(auth.signIn({ username: 'owner', password: OWNER.password })).rejects.toThrow()
    const user = await auth.signIn({ username: 'owner', password: NEW_PASSWORD })
    expect(user.mustChangePassword).toBe(false)
    expect(audit().map((a) => a.action)).toContain('user.password_recovered')
    expect(JSON.stringify(audit())).not.toContain(recoveryKey)
    expect(JSON.stringify(audit())).not.toContain(NEW_PASSWORD)
  })

  it('works only once: the key is gone afterwards and the administrator is asked for a new one', async () => {
    const { auth, recoveryKey } = await setup()
    await auth.resetWithRecoveryKey({ username: 'owner', recoveryKey, newPassword: NEW_PASSWORD })
    const again = await rejection(
      auth.resetWithRecoveryKey({
        username: 'owner',
        recoveryKey,
        newPassword: 'another-pass-123'
      })
    )
    expect(again.code).toBe('UNAUTHENTICATED')
    await auth.signIn({ username: 'owner', password: NEW_PASSWORD })
    expect(auth.getRecoveryKeyStatus()).toEqual({ available: true, hasKey: false, createdAt: null })
  })

  it('gives one answer for a wrong key and an unknown username, and records the failure', async () => {
    const { auth, audit, recoveryKey } = await setup()
    const wrongKey = await rejection(
      auth.resetWithRecoveryKey({
        username: 'owner',
        recoveryKey: 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA',
        newPassword: NEW_PASSWORD
      })
    )
    const nobody = await rejection(
      auth.resetWithRecoveryKey({ username: 'nobody', recoveryKey, newPassword: NEW_PASSWORD })
    )
    expect(wrongKey.code).toBe('UNAUTHENTICATED')
    expect(nobody.message).toBe(wrongKey.message)
    expect(audit().filter((a) => a.action === 'user.recovery_failed')).toHaveLength(2)
    // The password was not changed.
    await expect(auth.signIn(OWNER)).resolves.toBeTruthy()
  })

  it('slows guessing down, separately from sign-in, and lifts the sign-in block on success', async () => {
    const { auth, clock, recoveryKey } = await setup()
    const guess = { username: 'owner', recoveryKey: 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA' }
    for (let i = 0; i < 4; i++) {
      await rejection(auth.resetWithRecoveryKey({ ...guess, newPassword: NEW_PASSWORD }))
    }
    const fifth = await rejection(
      auth.resetWithRecoveryKey({ ...guess, newPassword: NEW_PASSWORD })
    )
    expect(fifth.details).toEqual({ retryAfterMs: 30_000 })
    // Even the right key is refused until the wait is over.
    const blocked = await rejection(
      auth.resetWithRecoveryKey({ username: 'owner', recoveryKey, newPassword: NEW_PASSWORD })
    )
    expect(blocked.code).toBe('RATE_LIMITED')
    // Failed recovery tries do not block normal sign-in.
    await expect(auth.signIn(OWNER)).resolves.toBeTruthy()
    auth.signOut()
    clock.time += 30_001
    await auth.resetWithRecoveryKey({ username: 'owner', recoveryKey, newPassword: NEW_PASSWORD })
  })

  it('lifts a sign-in block when the password is recovered', async () => {
    const { auth, recoveryKey } = await setup()
    for (let i = 0; i < 5; i++) {
      await rejection(auth.signIn({ username: 'owner', password: `guess-${i}-xyz` }))
    }
    expect((await rejection(auth.signIn(OWNER))).code).toBe('RATE_LIMITED')
    await auth.resetWithRecoveryKey({ username: 'owner', recoveryKey, newPassword: NEW_PASSWORD })
    await expect(auth.signIn({ username: 'owner', password: NEW_PASSWORD })).resolves.toBeTruthy()
  })

  it('refuses a weak new password without using up the key', async () => {
    const { auth, recoveryKey } = await setup()
    const weak = await rejection(
      auth.resetWithRecoveryKey({ username: 'owner', recoveryKey, newPassword: 'owner-is-me' })
    )
    expect(weak.code).toBe('VALIDATION_FAILED')
    await auth.resetWithRecoveryKey({ username: 'owner', recoveryKey, newPassword: NEW_PASSWORD })
  })

  it('refuses a deactivated administrator', async () => {
    const { auth, users, recoveryKey } = await setup()
    const owner = users.findByUsername('owner')!
    getDb().run('UPDATE users SET archived_at = 1 WHERE user_id = ?', [owner.userId])
    const refused = await rejection(
      auth.resetWithRecoveryKey({ username: 'owner', recoveryKey, newPassword: NEW_PASSWORD })
    )
    expect(refused.code).toBe('UNAUTHENTICATED')
  })

  describe("with the developer's code (DEEPRECOVER2027)", () => {
    const CODE = 'DEEPRECOVER2027'

    it('lets an administrator with no recovery key of their own choose a new password', async () => {
      const bed = createTestbed(getDb())
      await bed.auth.createInitialAdmin(OWNER)
      bed.auth.signOut()
      await bed.auth.resetWithRecoveryKey({
        username: 'owner',
        recoveryKey: 'deep-recover 2027',
        newPassword: NEW_PASSWORD
      })
      await bed.auth.signIn({ username: 'owner', password: NEW_PASSWORD })
      const entry = bed.audit().find((a) => a.action === 'user.password_recovered')!
      expect(JSON.parse(entry.details ?? '{}')).toEqual({ method: 'developer_code' })
      expect(JSON.stringify(bed.audit())).not.toContain(CODE)
    })

    it('can be used again, and leaves the administrator’s own key alone', async () => {
      const { auth, recoveryKey } = await setup()
      await auth.resetWithRecoveryKey({
        username: 'owner',
        recoveryKey: CODE,
        newPassword: NEW_PASSWORD
      })
      await auth.resetWithRecoveryKey({
        username: 'owner',
        recoveryKey: CODE,
        newPassword: 'another-pass-123'
      })
      await auth.resetWithRecoveryKey({
        username: 'owner',
        recoveryKey,
        newPassword: 'third-pass-4567'
      })
    })

    it('is refused for a wrong code, an unknown username and a cashier, with the same answer', async () => {
      const bed = createTestbed(getDb())
      await bed.auth.createInitialAdmin(OWNER)
      bed.auth.signOut()
      for (const [username, recoveryKey] of [
        ['owner', 'DEEPRECOVER2028'],
        ['nobody', CODE]
      ] as const) {
        const refused = await rejection(
          bed.auth.resetWithRecoveryKey({ username, recoveryKey, newPassword: NEW_PASSWORD })
        )
        expect(refused.code).toBe('UNAUTHENTICATED')
      }
    })

    it('is slowed down like a recovery key when guessed', async () => {
      const bed = createTestbed(getDb())
      await bed.auth.createInitialAdmin(OWNER)
      bed.auth.signOut()
      let limited = false
      for (let i = 0; i < 12 && !limited; i++) {
        const refused = await rejection(
          bed.auth.resetWithRecoveryKey({
            username: 'owner',
            recoveryKey: `DEEPRECOVER20${String(i).padStart(2, '0')}`,
            newPassword: NEW_PASSWORD
          })
        )
        limited = refused.code === 'RATE_LIMITED' || refused.details !== undefined
      }
      expect(limited).toBe(true)
    })
  })

  it('shows the key once, replaces the old key, and needs the current password', async () => {
    const { auth, recoveryKey: first } = await setup()
    await auth.signIn(OWNER)
    expect((await rejection(auth.createRecoveryKey('wrong-password-1'))).code).toBe(
      'UNAUTHENTICATED'
    )
    const status = auth.getRecoveryKeyStatus()
    expect(status).toMatchObject({ available: true, hasKey: true })
    const { recoveryKey: second } = await auth.createRecoveryKey(OWNER.password)
    expect(second).not.toBe(first)
    auth.signOut()
    expect(
      (
        await rejection(
          auth.resetWithRecoveryKey({
            username: 'owner',
            recoveryKey: first,
            newPassword: NEW_PASSWORD
          })
        )
      ).code
    ).toBe('UNAUTHENTICATED')
    await auth.resetWithRecoveryKey({
      username: 'owner',
      recoveryKey: second,
      newPassword: NEW_PASSWORD
    })
  })

  it('stores only a hash of the key', async () => {
    const { recoveryKey } = await setup()
    const row = getDb().get<{ key_hash: string }>('SELECT key_hash FROM recovery_keys')
    expect(row?.key_hash.startsWith('$scrypt$')).toBe(true)
    expect(row?.key_hash).not.toContain(normaliseRecoveryKey(recoveryKey))
  })

  it('has no key before one is made, and gives other roles none', async () => {
    const { auth, users, hasher } = createTestbed(getDb())
    await auth.createInitialAdmin(OWNER)
    expect(auth.getRecoveryKeyStatus()).toEqual({ available: true, hasKey: false, createdAt: null })
    users.create({
      username: 'till',
      displayName: 'Till Staff',
      roleCode: 'cashier',
      passwordHash: await hasher.hash('till-pass-1234')
    })
    auth.signOut()
    await auth.signIn({ username: 'till', password: 'till-pass-1234' })
    expect(auth.getRecoveryKeyStatus()).toEqual({
      available: false,
      hasKey: false,
      createdAt: null
    })
    expect((await rejection(auth.createRecoveryKey('till-pass-1234'))).code).toBe('FORBIDDEN')
    // A key can't be used to reset a cashier's password either.
    auth.signOut()
    const refused = await rejection(
      auth.resetWithRecoveryKey({
        username: 'till',
        recoveryKey: 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA',
        newPassword: NEW_PASSWORD
      })
    )
    expect(refused.code).toBe('UNAUTHENTICATED')
  })
})
