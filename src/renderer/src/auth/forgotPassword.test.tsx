import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { AppError } from '@shared/ipc/errors'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const KEY = '7KQM-2XWD-ABCD-EFGH-JKMN-PQRS'

async function openForgotPassword(): Promise<void> {
  fakeBackend.authState = { status: 'signed-out' }
  renderApp('/billing')
  await userEvent.click(await screen.findByRole('button', { name: 'Forgot your password?' }))
  await screen.findByRole('heading', { level: 1, name: 'Forgot your password?' })
}

async function fillForm(key: string, password = 'fresh-shop-pass-7'): Promise<void> {
  await userEvent.type(screen.getByLabelText('Username'), 'owner')
  await userEvent.type(screen.getByLabelText('Recovery key'), key)
  await userEvent.type(screen.getByLabelText('New password'), password)
  await userEvent.type(screen.getByLabelText('Confirm new password'), password)
}

describe('forgot password', () => {
  it('is one click from the sign-in screen, and tells staff to ask an administrator', async () => {
    await openForgotPassword()
    expect(screen.getByText(/Ask an administrator to open Users/)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Back to sign in' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeTruthy()
  })

  it('checks the key and the new password before asking the main process', async () => {
    await openForgotPassword()
    await userEvent.type(screen.getByLabelText('Username'), 'owner')
    await userEvent.type(screen.getByLabelText('Recovery key'), '7KQM-2XWD')
    await userEvent.type(screen.getByLabelText('New password'), 'owner-is-me')
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'something-else-1')
    await userEvent.click(screen.getByRole('button', { name: 'Set new password' }))
    expect(await screen.findByText('A recovery key has 24 letters and numbers')).toBeTruthy()
    expect(screen.getByText("Don't include your username in the password")).toBeTruthy()
    expect(fakeBackend.callsTo('auth:reset-with-recovery-key')).toEqual([])
  })

  it('sets the new password, then returns to sign-in with the username filled in', async () => {
    fakeBackend.on('auth:reset-with-recovery-key', () => undefined)
    await openForgotPassword()
    await fillForm(KEY.toLowerCase().replaceAll('-', ' '))
    // What is typed is tidied into groups as it goes.
    expect((screen.getByLabelText('Recovery key') as HTMLInputElement).value).toBe(KEY)
    await userEvent.click(screen.getByRole('button', { name: 'Set new password' }))

    expect(await screen.findByText(/Your password was changed/)).toBeTruthy()
    expect(fakeBackend.callsTo('auth:reset-with-recovery-key')).toEqual([
      { username: 'owner', recoveryKey: KEY.replaceAll('-', ''), newPassword: 'fresh-shop-pass-7' }
    ])
    expect((screen.getByLabelText('Username') as HTMLInputElement).value).toBe('owner')
    // Nobody was signed in by it.
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in' })).toBeTruthy()
  })

  it('shows the wrong-key answer and a wait when blocked', async () => {
    fakeBackend.on('auth:reset-with-recovery-key', () => {
      throw new AppError('UNAUTHENTICATED', 'The username or recovery key is incorrect.', {
        retryAfterMs: 30_000
      })
    })
    await openForgotPassword()
    await fillForm(KEY)
    await userEvent.click(screen.getByRole('button', { name: 'Set new password' }))
    expect(await screen.findByText(/username or recovery key is incorrect/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Try again in/ })).toHaveProperty('disabled', true)
  })
})

describe('recovery key for administrators', () => {
  it('reminds an administrator with no key, and makes one after asking for the password', async () => {
    fakeBackend.on('auth:get-recovery-key-status', () => ({
      available: true,
      hasKey: false,
      createdAt: null
    }))
    fakeBackend.on('auth:create-recovery-key', ({ currentPassword }) => {
      if (currentPassword !== 'counter-top-42') {
        throw new AppError('UNAUTHENTICATED', 'Your current password is incorrect.')
      }
      fakeBackend.on('auth:get-recovery-key-status', () => ({
        available: true,
        hasKey: true,
        createdAt: 1
      }))
      return { recoveryKey: KEY }
    })
    renderApp('/billing')
    await screen.findByRole('heading', { level: 1, name: 'Billing' })
    await userEvent.click(await screen.findByRole('button', { name: 'Make recovery key' }))
    const dialog = await screen.findByRole('dialog', { name: 'Make a recovery key' })

    await userEvent.type(within(dialog).getByLabelText(/Your password/), 'wrong-pass-123')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Make recovery key' }))
    expect(await within(dialog).findByText('Your current password is incorrect.')).toBeTruthy()

    await userEvent.type(within(dialog).getByLabelText(/Your password/), 'counter-top-42')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Make recovery key' }))
    const shown = await screen.findByRole('dialog', { name: 'Your recovery key' })
    expect(within(shown).getByLabelText('Recovery key').textContent).toBe(KEY)
    await userEvent.click(within(shown).getByRole('button', { name: 'I have saved it' }))

    // With a key made, the reminder is gone.
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Make recovery key' })).toBeNull()
    )
  })

  it('shows no reminder when the administrator already has a key', async () => {
    fakeBackend.on('auth:get-recovery-key-status', () => ({
      available: true,
      hasKey: true,
      createdAt: 1
    }))
    renderApp('/billing')
    await screen.findByRole('heading', { level: 1, name: 'Billing' })
    expect(screen.queryByRole('button', { name: 'Make recovery key' })).toBeNull()
  })

  it('offers the recovery key in the account menu to administrators only', async () => {
    fakeBackend.on('auth:get-recovery-key-status', () => ({
      available: true,
      hasKey: true,
      createdAt: 1
    }))
    renderApp('/billing')
    await screen.findByRole('heading', { level: 1, name: 'Billing' })
    await userEvent.click(screen.getByRole('button', { name: /Ravi Kumar/ }))
    const menu = within(screen.getByRole('list', { name: 'Account' }))
    expect(menu.getByRole('button', { name: 'Recovery key' })).toBeTruthy()
  })
})
