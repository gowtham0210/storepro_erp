import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { AppError } from '@shared/ipc/errors'
import { ADMIN, fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

describe('the sample shop', () => {
  it('offers a sample shop on the first set-up screen and signs the demo owner in', async () => {
    fakeBackend.authState = { status: 'setup-required' }
    fakeBackend.on('sample:load', () => {
      fakeBackend.authState = { status: 'signed-in', user: ADMIN }
      return ADMIN
    })
    renderApp('/')
    expect(await screen.findByRole('heading', { level: 1, name: 'Set up StorePro' })).toBeTruthy()
    await userEvent.click(await screen.findByRole('button', { name: 'Try with a sample shop' }))
    await waitFor(() => expect(fakeBackend.callsTo('sample:load')).toHaveLength(1))
    // The shop opens by itself: nobody has to type a name or a password.
    expect(await screen.findByRole('heading', { level: 1, name: 'Billing' })).toBeTruthy()
  })

  it('says so and lets the person try again when the sample shop cannot load', async () => {
    fakeBackend.authState = { status: 'setup-required' }
    fakeBackend.on('sample:load', () => {
      throw new AppError('INTERNAL', 'An unexpected error occurred. Please try again.')
    })
    renderApp('/')
    await userEvent.click(await screen.findByRole('button', { name: 'Try with a sample shop' }))
    expect(await screen.findByText("Setup isn't finished")).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Try with a sample shop' })).toBeTruthy()
  })

  it('shows a banner in a sample shop, with the demo sign-in and a way to start the real shop', async () => {
    fakeBackend.authState = { status: 'signed-in', user: ADMIN }
    fakeBackend.on('sample:get-status', () => ({
      isSample: true,
      username: 'demo',
      password: 'sample-shop-2026'
    }))
    fakeBackend.on('sample:start-real-shop', () => undefined)
    renderApp('/billing')
    expect(await screen.findByText('Sample shop.')).toBeTruthy()
    expect(screen.getByText('demo')).toBeTruthy()
    expect(screen.getByText('sample-shop-2026')).toBeTruthy()

    // Asks first, and nothing is deleted if the person cancels.
    await userEvent.click(screen.getByRole('button', { name: 'Start my real shop' }))
    expect(await screen.findByText('Start your real shop?')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(fakeBackend.callsTo('sample:start-real-shop')).toHaveLength(0)

    await userEvent.click(screen.getByRole('button', { name: 'Start my real shop' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Delete sample and start' }))
    await waitFor(() => expect(fakeBackend.callsTo('sample:start-real-shop')).toHaveLength(1))
  })

  it('shows no banner in a real shop', async () => {
    fakeBackend.authState = { status: 'signed-in', user: ADMIN }
    renderApp('/billing')
    expect(await screen.findByRole('heading', { level: 1, name: 'Billing' })).toBeTruthy()
    expect(screen.queryByText('Sample shop.')).toBeNull()
  })
})
