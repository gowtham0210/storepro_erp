import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { UpdateCheck } from '@shared/updates'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const reply = (over: Partial<UpdateCheck>): UpdateCheck => ({
  state: 'up_to_date',
  currentVersion: '1.2.2',
  latestVersion: '1.2.2',
  downloadUrl: null,
  message: 'StorePro 1.2.2 is the latest version.',
  ...over
})

describe('Check for updates in Settings', () => {
  it('says when StorePro is the latest version', async () => {
    fakeBackend.on('app:check-for-updates', () => reply({}))
    renderApp('/settings')
    await userEvent.click(await screen.findByRole('button', { name: 'Check for updates' }))
    expect(await screen.findByText('StorePro 1.2.2 is the latest version.')).toBeTruthy()
  })

  it('shows a download link when a newer version is ready', async () => {
    fakeBackend.on('app:check-for-updates', () =>
      reply({
        state: 'update_available',
        latestVersion: '1.3.0',
        downloadUrl: 'https://example.com/StorePro-Setup-1.3.0-x64.exe',
        message: 'StorePro 1.3.0 is ready. You have 1.2.2.'
      })
    )
    renderApp('/settings')
    await userEvent.click(await screen.findByRole('button', { name: 'Check for updates' }))
    const link = await screen.findByRole('link', { name: /Download/ })
    expect(link.getAttribute('href')).toBe('https://example.com/StorePro-Setup-1.3.0-x64.exe')
    expect(screen.getByText('Version 1.3.0 is available')).toBeTruthy()
  })

  it('tells the shop when the check could not be done', async () => {
    fakeBackend.on('app:check-for-updates', () =>
      reply({ state: 'unavailable', latestVersion: null, message: 'Could not check for updates.' })
    )
    renderApp('/settings')
    await userEvent.click(await screen.findByRole('button', { name: 'Check for updates' }))
    expect(await screen.findByText('Could not check for updates.')).toBeTruthy()
  })
})
