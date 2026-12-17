import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { HELP_CODE_VALID_HOURS, HELP_REQUEST_LENGTH } from '@shared/helpCode'
import { AppError } from '@shared/ipc/errors'
import { RECOVERY_KEY_ALPHABET } from '@shared/recoveryKey'
import { signHelpCode } from '../../../licence-server/src/helpCode.ts'
import { useMigratedDb } from '../db/test/testDb'
import { signLicence } from '../licence/licenceToken'
import { createTestbed, OWNER } from './test/testbed'

const keys = generateKeyPairSync('ed25519')
const PRIVATE = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
const PUBLIC = keys.publicKey.export({ type: 'spki', format: 'pem' }) as string
const MACHINE_CODE = 'ABCD-1234-EFGH-5678'
const NEW_PASSWORD = 'fresh-shop-pass-7'
const EXPECTED_REFUSAL = 'The username or help code is incorrect, or the code has expired.'

async function rejection(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof AppError) return error
    throw error
  }
  throw new Error('expected the call to fail')
}

describe('forgot password with a help code', () => {
  const getDb = useMigratedDb()

  async function setup(machineCode = MACHINE_CODE) {
    const bed = createTestbed(getDb(), undefined, { helpCodePublicKey: PUBLIC, machineCode })
    await bed.auth.createInitialAdmin(OWNER)
    bed.auth.signOut()
    return bed
  }

  function issueFor(
    bed: ReturnType<typeof createTestbed>,
    username = OWNER.username,
    hours = HELP_CODE_VALID_HOURS,
    privateKey = PRIVATE
  ): string {
    const { requestCode } = bed.auth.getHelpRequest({ username })
    return signHelpCode(requestCode, bed.clock.now() + hours * 3_600_000, privateKey)
  }

  it('works for an administrator with no recovery key, signs nobody in, and audits help_code', async () => {
    const bed = await setup()
    const helpCode = issueFor(bed)
    await bed.auth.resetWithHelpCode({
      username: OWNER.username,
      helpCode,
      newPassword: NEW_PASSWORD
    })

    expect(bed.auth.getState()).toEqual({ status: 'signed-out' })
    await expect(bed.auth.signIn(OWNER)).rejects.toThrow()
    const user = await bed.auth.signIn({ username: OWNER.username, password: NEW_PASSWORD })
    expect(user.mustChangePassword).toBe(false)
    expect(bed.auth.getRecoveryKeyStatus()).toEqual({
      available: true,
      hasKey: false,
      createdAt: null
    })

    const recovered = bed.audit().find((a) => a.action === 'user.password_recovered')
    expect(recovered).toBeTruthy()
    expect(JSON.parse(recovered!.details ?? 'null')).toEqual({ method: 'help_code' })
    const allAudit = JSON.stringify(bed.audit())
    expect(allAudit).not.toContain(helpCode)
    expect(allAudit).not.toContain(NEW_PASSWORD)
  })

  it('also works when the pasted code has line breaks and spaces in it', async () => {
    const bed = await setup()
    const helpCode = issueFor(bed)
    const messy = `  ${helpCode.slice(0, 12)}\n  ${helpCode.slice(12, 28)}\r\n${helpCode.slice(28)}  `
    await bed.auth.resetWithHelpCode({
      username: OWNER.username,
      helpCode: messy,
      newPassword: NEW_PASSWORD
    })
    await expect(
      bed.auth.signIn({ username: OWNER.username, password: NEW_PASSWORD })
    ).resolves.toBeTruthy()
  })

  it('refuses a second use, and refuses a code made before an ordinary password change', async () => {
    const bed = await setup()
    const firstCode = issueFor(bed)
    await bed.auth.resetWithHelpCode({
      username: OWNER.username,
      helpCode: firstCode,
      newPassword: NEW_PASSWORD
    })
    const secondUse = await rejection(
      bed.auth.resetWithHelpCode({
        username: OWNER.username,
        helpCode: firstCode,
        newPassword: 'another-pass-123'
      })
    )
    expect(secondUse.code).toBe('UNAUTHENTICATED')
    expect(secondUse.message).toBe(EXPECTED_REFUSAL)

    await bed.auth.signIn({ username: OWNER.username, password: NEW_PASSWORD })
    bed.auth.signOut()
    const beforeChange = issueFor(bed)
    await bed.auth.signIn({ username: OWNER.username, password: NEW_PASSWORD })
    await bed.auth.changePassword({
      currentPassword: NEW_PASSWORD,
      newPassword: 'ordinary-change-1'
    })
    bed.auth.signOut()

    const afterChange = await rejection(
      bed.auth.resetWithHelpCode({
        username: OWNER.username,
        helpCode: beforeChange,
        newPassword: 'yet-another-pass-1'
      })
    )
    expect(afterChange.code).toBe('UNAUTHENTICATED')
    expect(afterChange.message).toBe(EXPECTED_REFUSAL)
    await expect(
      bed.auth.signIn({ username: OWNER.username, password: 'ordinary-change-1' })
    ).resolves.toBeTruthy()
  })

  it('stops an existing recovery key from working afterwards', async () => {
    const bed = await setup()
    await bed.auth.signIn(OWNER)
    const { recoveryKey } = await bed.auth.createRecoveryKey(OWNER.password)
    bed.auth.signOut()

    const helpCode = issueFor(bed)
    await bed.auth.resetWithHelpCode({
      username: OWNER.username,
      helpCode,
      newPassword: NEW_PASSWORD
    })

    const refused = await rejection(
      bed.auth.resetWithRecoveryKey({
        username: OWNER.username,
        recoveryKey,
        newPassword: 'another-pass-123'
      })
    )
    expect(refused.code).toBe('UNAUTHENTICATED')
    await bed.auth.signIn({ username: OWNER.username, password: NEW_PASSWORD })
    expect(bed.auth.getRecoveryKeyStatus()).toEqual({
      available: true,
      hasKey: false,
      createdAt: null
    })
  })

  describe('refusals', () => {
    it('refuses after 24 hours and keeps the password unchanged', async () => {
      const bed = await setup()
      const helpCode = issueFor(bed)
      bed.clock.time += HELP_CODE_VALID_HOURS * 3_600_000 + 1
      const err = await rejection(
        bed.auth.resetWithHelpCode({
          username: OWNER.username,
          helpCode,
          newPassword: NEW_PASSWORD
        })
      )
      expect(err.code).toBe('UNAUTHENTICATED')
      expect(err.message).toBe(EXPECTED_REFUSAL)
      await expect(bed.auth.signIn(OWNER)).resolves.toBeTruthy()
    })

    it('refuses an expiry 3 days ahead and keeps the password unchanged', async () => {
      const bed = await setup()
      const helpCode = issueFor(bed, OWNER.username, 72)
      const err = await rejection(
        bed.auth.resetWithHelpCode({
          username: OWNER.username,
          helpCode,
          newPassword: NEW_PASSWORD
        })
      )
      expect(err.code).toBe('UNAUTHENTICATED')
      expect(err.message).toBe(EXPECTED_REFUSAL)
      await expect(bed.auth.signIn(OWNER)).resolves.toBeTruthy()
    })

    it('refuses a code issued for another administrator', async () => {
      const bed = await setup()
      await bed.auth.signIn(OWNER)
      await bed.userService.create(bed.actor(), {
        username: 'admin2',
        displayName: 'Second Admin',
        roleCode: 'administrator',
        password: 'second-admin-pass'
      })
      bed.auth.signOut()

      const ownerCode = issueFor(bed, OWNER.username)
      const err = await rejection(
        bed.auth.resetWithHelpCode({
          username: 'admin2',
          helpCode: ownerCode,
          newPassword: NEW_PASSWORD
        })
      )
      expect(err.code).toBe('UNAUTHENTICATED')
      expect(err.message).toBe(EXPECTED_REFUSAL)
      await expect(
        bed.auth.signIn({ username: 'admin2', password: 'second-admin-pass' })
      ).resolves.toBeTruthy()
    })

    it('refuses a code issued for another computer (different machineCode)', async () => {
      const bed = await setup(MACHINE_CODE)
      const { requestCode } = bed.auth.getHelpRequest({ username: OWNER.username })
      const helpCode = signHelpCode(requestCode, bed.clock.now() + 3_600_000, PRIVATE)

      // Same database user, different machine code on this computer.
      const otherMachineBed = createTestbed(getDb(), undefined, {
        helpCodePublicKey: PUBLIC,
        machineCode: 'ZYXW-9876-VUTS-5432'
      })
      const err = await rejection(
        otherMachineBed.auth.resetWithHelpCode({
          username: OWNER.username,
          helpCode,
          newPassword: NEW_PASSWORD
        })
      )
      expect(err.code).toBe('UNAUTHENTICATED')
      expect(err.message).toBe(EXPECTED_REFUSAL)
      await expect(otherMachineBed.auth.signIn(OWNER)).resolves.toBeTruthy()
    })

    it('refuses a code signed by another key', async () => {
      const bed = await setup()
      const otherPrivate = generateKeyPairSync('ed25519').privateKey.export({
        type: 'pkcs8',
        format: 'pem'
      }) as string
      const helpCode = issueFor(bed, OWNER.username, HELP_CODE_VALID_HOURS, otherPrivate)
      const err = await rejection(
        bed.auth.resetWithHelpCode({
          username: OWNER.username,
          helpCode,
          newPassword: NEW_PASSWORD
        })
      )
      expect(err.code).toBe('UNAUTHENTICATED')
      expect(err.message).toBe(EXPECTED_REFUSAL)
      await expect(bed.auth.signIn(OWNER)).resolves.toBeTruthy()
    })

    it('refuses a licence token from signLicence', async () => {
      const bed = await setup()
      const licenceToken = signLicence(
        {
          v: 1,
          licenceId: 'lic-1',
          machineId: MACHINE_CODE,
          businessName: 'SK Gadgets',
          plan: 'paid',
          modules: ['retail', 'electronics'],
          startsAt: bed.clock.now(),
          expiresAt: bed.clock.now() + 30 * 86_400_000
        },
        PRIVATE
      )
      const err = await rejection(
        bed.auth.resetWithHelpCode({
          username: OWNER.username,
          helpCode: licenceToken,
          newPassword: NEW_PASSWORD
        })
      )
      expect(err.code).toBe('UNAUTHENTICATED')
      expect(err.message).toBe(EXPECTED_REFUSAL)
      await expect(bed.auth.signIn(OWNER)).resolves.toBeTruthy()
    })

    it('refuses a cashier', async () => {
      const bed = await setup()
      await bed.auth.signIn(OWNER)
      await bed.userService.create(bed.actor(), {
        username: 'till',
        displayName: 'Till Staff',
        roleCode: 'cashier',
        password: 'till-pass-1234'
      })
      bed.auth.signOut()

      const helpCode = issueFor(bed, 'till')
      const err = await rejection(
        bed.auth.resetWithHelpCode({ username: 'till', helpCode, newPassword: NEW_PASSWORD })
      )
      expect(err.code).toBe('UNAUTHENTICATED')
      expect(err.message).toBe(EXPECTED_REFUSAL)
      await expect(
        bed.auth.signIn({ username: 'till', password: 'till-pass-1234' })
      ).resolves.toBeTruthy()
    })

    it('refuses a deactivated administrator and leaves the password hash unchanged', async () => {
      const bed = await setup()
      const helpCode = issueFor(bed, OWNER.username)
      const ownerBefore = bed.users.findByUsername(OWNER.username)!
      getDb().run('UPDATE users SET archived_at = 1 WHERE user_id = ?', [ownerBefore.userId])

      const err = await rejection(
        bed.auth.resetWithHelpCode({
          username: OWNER.username,
          helpCode,
          newPassword: NEW_PASSWORD
        })
      )
      expect(err.code).toBe('UNAUTHENTICATED')
      expect(err.message).toBe(EXPECTED_REFUSAL)
      expect(bed.users.findByUsername(OWNER.username)?.passwordHash).toBe(ownerBefore.passwordHash)
    })

    it("refuses broken texts ('', 'H1', 'H1.x.y') with the same message", async () => {
      const bed = await setup()
      for (const broken of ['', 'H1', 'H1.x.y']) {
        const err = await rejection(
          bed.auth.resetWithHelpCode({
            username: OWNER.username,
            helpCode: broken,
            newPassword: NEW_PASSWORD
          })
        )
        expect(err.code).toBe('UNAUTHENTICATED')
        expect(err.message).toBe(EXPECTED_REFUSAL)
      }
      await expect(bed.auth.signIn(OWNER)).resolves.toBeTruthy()
    })
  })

  it('returns the same request code twice, differs by user, and matches shape for unknown', async () => {
    const bed = await setup()
    await bed.auth.signIn(OWNER)
    await bed.userService.create(bed.actor(), {
      username: 'admin2',
      displayName: 'Second Admin',
      roleCode: 'administrator',
      password: 'second-admin-pass'
    })
    bed.auth.signOut()

    const first = bed.auth.getHelpRequest({ username: OWNER.username }).requestCode
    const second = bed.auth.getHelpRequest({
      username: ` ${OWNER.username.toUpperCase()} `
    }).requestCode
    const otherAdmin = bed.auth.getHelpRequest({ username: 'admin2' }).requestCode
    const nobody = bed.auth.getHelpRequest({ username: 'nobody' }).requestCode

    expect(first).toBe(second)
    expect(otherAdmin).not.toBe(first)
    for (const code of [first, otherAdmin, nobody]) {
      expect(code).toMatch(/^([A-Z2-9]{4}-){4}[A-Z2-9]{4}$/)
      const raw = code.replaceAll('-', '')
      expect(raw).toHaveLength(HELP_REQUEST_LENGTH)
      for (const ch of raw) expect(RECOVERY_KEY_ALPHABET).toContain(ch)
    }
  })

  it('slows down wrong tries in the same counter as the recovery key', async () => {
    const bed = await setup()
    await bed.auth.signIn(OWNER)
    const { recoveryKey } = await bed.auth.createRecoveryKey(OWNER.password)
    bed.auth.signOut()

    const validHelpCode = issueFor(bed)
    for (let i = 0; i < 3; i++) {
      await rejection(
        bed.auth.resetWithHelpCode({
          username: OWNER.username,
          helpCode: `H1.bad${i}.sig`,
          newPassword: NEW_PASSWORD
        })
      )
    }
    await rejection(
      bed.auth.resetWithRecoveryKey({
        username: OWNER.username,
        recoveryKey: 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA',
        newPassword: NEW_PASSWORD
      })
    )
    const fifth = await rejection(
      bed.auth.resetWithRecoveryKey({
        username: OWNER.username,
        recoveryKey: 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA',
        newPassword: NEW_PASSWORD
      })
    )
    expect(fifth.details).toEqual({ retryAfterMs: 30_000 })

    // Even valid codes and keys are blocked until the wait is over.
    const blockedHelp = await rejection(
      bed.auth.resetWithHelpCode({
        username: OWNER.username,
        helpCode: validHelpCode,
        newPassword: NEW_PASSWORD
      })
    )
    expect(blockedHelp.code).toBe('RATE_LIMITED')
    const blockedRecovery = await rejection(
      bed.auth.resetWithRecoveryKey({
        username: OWNER.username,
        recoveryKey,
        newPassword: NEW_PASSWORD
      })
    )
    expect(blockedRecovery.code).toBe('RATE_LIMITED')

    // Normal sign-in uses its own counter.
    await expect(bed.auth.signIn(OWNER)).resolves.toBeTruthy()
    bed.auth.signOut()

    bed.clock.time += 30_001
    await bed.auth.resetWithHelpCode({
      username: OWNER.username,
      helpCode: validHelpCode,
      newPassword: NEW_PASSWORD
    })
    await expect(
      bed.auth.signIn({ username: OWNER.username, password: NEW_PASSWORD })
    ).resolves.toBeTruthy()
  })
})
