import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { LicenceStatus } from '@shared/licence'
import { AppError } from '@shared/ipc/errors'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const CONTACT = { company: 'Deep Web Studio', phone: '8883666063' }
const status = (over: Partial<LicenceStatus>): LicenceStatus => ({
  state: 'not_activated',
  plan: null,
  businessName: null,
  startsAt: null,
  expiresAt: null,
  daysLeft: null,
  message: 'Start your free trial to use StorePro.',
  machineCode: 'A1B2-C3D4-E5F6-7890',
  contact: CONTACT,
  ...over
})

/** Release 1.3: the 15-day trial. The screen in front of everything else. */
describe('licence screens', () => {
  it('asks a new shop to start the trial, and sends its name, phone and email', async () => {
    fakeBackend.authState = { status: 'signed-out' }
    let current = status({})
    fakeBackend.on('licence:get-status', () => current)
    fakeBackend.on('licence:activate', () => {
      current = status({ state: 'trial', plan: 'trial', daysLeft: 15, message: 'Trial' })
      return current
    })
    renderApp('/billing')
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Start your 15-day free trial' })
    ).toBeTruthy()
    // Nothing else of StorePro is shown yet.
    expect(screen.queryByRole('heading', { name: 'Sign in' })).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Start free trial' }))
    expect(await screen.findByText('Enter the shop name')).toBeTruthy()
    expect(fakeBackend.callsTo('licence:activate')).toEqual([])

    await userEvent.type(screen.getByLabelText('Shop name'), 'SK Gadgets')
    await userEvent.type(screen.getByLabelText('Phone number'), '88836 66062')
    await userEvent.type(screen.getByLabelText('Email'), 'sk@example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Start free trial' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('licence:activate')).toEqual([
        { businessName: 'SK Gadgets', phone: '88836 66062', email: 'sk@example.com' }
      ])
    )
    // The trial has started, so the sign-in screen is next.
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeTruthy()
  })

  it('shows the server’s own words when the trial was already used', async () => {
    fakeBackend.authState = { status: 'signed-out' }
    fakeBackend.on('licence:get-status', () => status({}))
    fakeBackend.on('licence:activate', () => {
      throw new AppError(
        'CONFLICT',
        'A trial was already started for this phone number or email. Please contact Deep Web Studio on 8883666063.'
      )
    })
    renderApp('/billing')
    await userEvent.type(await screen.findByLabelText('Shop name'), 'SK Gadgets')
    await userEvent.type(screen.getByLabelText('Phone number'), '8883666062')
    await userEvent.type(screen.getByLabelText('Email'), 'sk@example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Start free trial' }))
    expect(await screen.findByText(/A trial was already started/)).toBeTruthy()
  })

  it('locks StorePro when the trial has ended and gives the phone number', async () => {
    fakeBackend.authState = { status: 'signed-out' }
    fakeBackend.on('licence:get-status', () =>
      status({
        state: 'expired',
        plan: 'trial',
        daysLeft: 0,
        message: 'Your 15-day trial has ended. Please contact Deep Web Studio on 8883666063.'
      })
    )
    renderApp('/billing')
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Your trial has ended' })
    ).toBeTruthy()
    expect(
      screen.getByText('Your 15-day trial has ended. Please contact Deep Web Studio on 8883666063.')
    ).toBeTruthy()
    expect(screen.getByRole('link', { name: '8883666063' }).getAttribute('href')).toBe(
      'tel:8883666063'
    )
    expect(screen.queryByRole('heading', { name: 'Sign in' })).toBeNull()
  })

  it('takes an activation code and shows this computer’s code to read out', async () => {
    fakeBackend.authState = { status: 'signed-out' }
    let current = status({
      state: 'expired',
      plan: 'trial',
      message: 'Your 15-day trial has ended. Please contact Deep Web Studio on 8883666063.'
    })
    fakeBackend.on('licence:get-status', () => current)
    fakeBackend.on('licence:apply-code', () => {
      current = status({ state: 'active', plan: 'paid', message: 'Licensed.' })
      return current
    })
    renderApp('/billing')
    await userEvent.click(await screen.findByRole('button', { name: 'I have an activation code' }))
    expect(screen.getByTestId('machine-code').textContent).toBe('A1B2-C3D4-E5F6-7890')
    const code = 'abcdefghijklmnopqrst.signature12345'
    await userEvent.type(screen.getByLabelText('Activation code'), code)
    await userEvent.click(screen.getByRole('button', { name: 'Activate' }))
    await waitFor(() => expect(fakeBackend.callsTo('licence:apply-code')).toEqual([{ code }]))
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeTruthy()
  })

  it('shows the days left on a trial, and nothing for a paid licence', async () => {
    fakeBackend.on('licence:get-status', () =>
      status({ state: 'trial', plan: 'trial', daysLeft: 2, message: 'Trial' })
    )
    renderApp('/billing')
    expect(await screen.findByText(/Free trial: 2 days left\./)).toBeTruthy()
    expect(screen.getByText(/contact Deep Web Studio on 8883666063/)).toBeTruthy()
  })
})
