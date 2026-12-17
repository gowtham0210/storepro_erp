import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { AppError } from '@shared/ipc/errors'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const KEY = '7KQM-2XWD-ABCD-EFGH-JKMN-PQRS'
const REQUEST_CODE = 'ABCD-2345-EFGH-6789-JKMN'
const HELP_CODE = 'H1.2f5a0.c2lnbmF0dXJl'

async function openForgotPassword(): Promise<void> {
  fakeBackend.authState = { status: 'signed-out' }
  renderApp('/billing')
  await userEvent.click(await screen.findByRole('button', { name: 'Forgot your password?' }))
  await screen.findByRole('heading', { level: 1, name: 'Forgot your password?' })
}

async function openHelpCodeForm(username = 'owner'): Promise<void> {
  await openForgotPassword()
  await userEvent.click(screen.getByRole('button', { name: "I don't have my recovery key" }))
  await screen.findByRole('heading', { level: 1, name: 'Get a help code' })
  expect(screen.getByText(/Ask an administrator to open Users/)).toBeTruthy()
  expect(screen.queryByLabelText('Help code')).toBeNull()
  await userEvent.type(screen.getByLabelText('Username'), username)
  await userEvent.click(screen.getByRole('button', { name: 'Show request code' }))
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

describe('forgot password with a help code', () => {
  it('shows the code, sends the help code, and returns to sign-in with the username', async () => {
    fakeBackend.on('auth:get-help-request', () => ({ requestCode: REQUEST_CODE }))
    fakeBackend.on('auth:reset-with-help-code', () => undefined)
    await openHelpCodeForm()

    expect((await screen.findByTestId('help-request-code')).textContent).toBe(REQUEST_CODE)
    expect(fakeBackend.callsTo('auth:get-help-request')).toEqual([{ username: 'owner' }])
    expect(screen.getByText(/Deep Web Studio \(8883666063\)/)).toBeTruthy()

    await userEvent.type(screen.getByLabelText('Help code'), HELP_CODE)
    await userEvent.type(screen.getByLabelText('New password'), 'fresh-shop-pass-7')
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'fresh-shop-pass-7')
    await userEvent.click(screen.getByRole('button', { name: 'Set new password' }))

    expect(await screen.findByText(/Your password was changed/)).toBeTruthy()
    expect(fakeBackend.callsTo('auth:reset-with-help-code')).toEqual([
      { username: 'owner', helpCode: HELP_CODE, newPassword: 'fresh-shop-pass-7' }
    ])
    expect((screen.getByLabelText('Username') as HTMLInputElement).value).toBe('owner')
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in' })).toBeTruthy()
  })

  it('catches mismatched passwords before the call, and switches back', async () => {
    fakeBackend.on('auth:get-help-request', () => ({ requestCode: REQUEST_CODE }))
    await openHelpCodeForm()
    await screen.findByTestId('help-request-code')

    await userEvent.type(screen.getByLabelText('Help code'), HELP_CODE)
    await userEvent.type(screen.getByLabelText('New password'), 'fresh-shop-pass-7')
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'something-else-1')
    await userEvent.click(screen.getByRole('button', { name: 'Set new password' }))

    expect(await screen.findByText("The passwords don't match")).toBeTruthy()
    expect(fakeBackend.callsTo('auth:reset-with-help-code')).toEqual([])

    await userEvent.click(screen.getByRole('button', { name: 'Use my recovery key instead' }))
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Forgot your password?' })
    ).toBeTruthy()
  })

  it('shows a refusal and the wait countdown when blocked', async () => {
    fakeBackend.on('auth:get-help-request', () => ({ requestCode: REQUEST_CODE }))
    fakeBackend.on('auth:reset-with-help-code', () => {
      throw new AppError(
        'UNAUTHENTICATED',
        'The username or help code is incorrect, or the code has expired.',
        { retryAfterMs: 30_000 }
      )
    })
    await openHelpCodeForm()
    await screen.findByTestId('help-request-code')

    await userEvent.type(screen.getByLabelText('Help code'), HELP_CODE)
    await userEvent.type(screen.getByLabelText('New password'), 'fresh-shop-pass-7')
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'fresh-shop-pass-7')
    await userEvent.click(screen.getByRole('button', { name: 'Set new password' }))

    expect(await screen.findByText(/help code is incorrect, or the code has expired/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Try again in/ })).toHaveProperty('disabled', true)
  })

  it('hides the request code when the username changes', async () => {
    fakeBackend.on('auth:get-help-request', () => ({ requestCode: REQUEST_CODE }))
    await openHelpCodeForm()
    await screen.findByTestId('help-request-code')
    expect(screen.getByLabelText('Help code')).toBeTruthy()

    await userEvent.type(screen.getByLabelText('Username'), '2')
    expect(screen.queryByTestId('help-request-code')).toBeNull()
    expect(screen.queryByLabelText('Help code')).toBeNull()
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
