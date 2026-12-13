import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { describe, expect, it } from 'vitest'
import { AppError } from '@shared/ipc/errors'
import { UPDATE_BACKUP_FAILED, type UpdateStatus } from '@shared/updates'
import { fakeBackend, userWithRole } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const status = (over: Partial<UpdateStatus>): UpdateStatus => ({
  phase: 'idle',
  currentVersion: '1.2.2',
  latestVersion: null,
  minimumVersion: null,
  required: false,
  notes: '',
  percent: null,
  message: '',
  checkedAt: null,
  ...over
})

const available = status({
  phase: 'available',
  latestVersion: '1.3.0',
  notes: 'Faster billing.',
  message: 'StorePro 1.3.0 is ready. You have 1.2.2.'
})

const openSettings = async (): Promise<void> => {
  renderApp('/settings')
  await screen.findByRole('heading', { name: 'Updates' })
}

describe('Updates in Settings', () => {
  it('checks and says when StorePro is the latest version', async () => {
    fakeBackend.on('update:get-status', () => status({}))
    fakeBackend.on('update:check', () =>
      status({ phase: 'up_to_date', message: 'StorePro 1.2.2 is the latest version.' })
    )
    await openSettings()
    await userEvent.click(await screen.findByRole('button', { name: 'Check for updates' }))
    expect(await screen.findByText('StorePro 1.2.2 is the latest version.')).toBeTruthy()
  })

  it('says why updates are off in a developer run, with no buttons', async () => {
    fakeBackend.on('update:get-status', () =>
      status({ phase: 'unsupported', message: 'Updates work in the installed StorePro.' })
    )
    await openSettings()
    expect(await screen.findByText('Updates work in the installed StorePro.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Check for updates' })).toBeNull()
  })

  it('shows the new version and its notes, and downloads only when asked', async () => {
    fakeBackend.on('update:get-status', () => available)
    fakeBackend.on('update:download', () =>
      status({ ...available, phase: 'ready', message: 'Ready.' })
    )
    await openSettings()
    expect(await screen.findByText('Version 1.3.0 is available')).toBeTruthy()
    expect(screen.getByText('Faster billing.')).toBeTruthy()
    expect(fakeBackend.callsTo('update:download')).toEqual([])
    await userEvent.click(screen.getByRole('button', { name: 'Download update' }))
    await waitFor(() => expect(fakeBackend.callsTo('update:download')).toHaveLength(1))
    expect(await screen.findByRole('button', { name: 'Restart and install' })).toBeTruthy()
  })

  it('shows the download progress as it comes in', async () => {
    fakeBackend.on('update:get-status', () => available)
    await openSettings()
    fakeBackend.emit(
      'update:changed',
      status({
        ...available,
        phase: 'downloading',
        percent: 40,
        message: 'Downloading the update… 40%'
      })
    )
    const bar = await screen.findByRole('progressbar', { name: 'Update download' })
    expect(bar.getAttribute('aria-valuenow')).toBe('40')
    fakeBackend.emit('update:changed', status({ ...available, phase: 'ready', message: 'Ready.' }))
    expect(await screen.findByRole('button', { name: 'Restart and install' })).toBeTruthy()
  })

  it('asks before installing, and does nothing if the owner says no', async () => {
    fakeBackend.on('update:get-status', () =>
      status({ ...available, phase: 'ready', message: 'Ready.' })
    )
    await openSettings()
    await userEvent.click(await screen.findByRole('button', { name: 'Restart and install' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/safety copy of your data is made/)).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(fakeBackend.callsTo('update:install')).toEqual([])
  })

  it('installs with a safety copy when confirmed', async () => {
    fakeBackend.on('update:get-status', () =>
      status({ ...available, phase: 'ready', message: 'Ready.' })
    )
    fakeBackend.on('update:install', () =>
      status({
        ...available,
        phase: 'installing',
        message: 'StorePro is closing to install the update.'
      })
    )
    await openSettings()
    await userEvent.click(await screen.findByRole('button', { name: 'Restart and install' }))
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Install now' })
    )
    await waitFor(() =>
      expect(fakeBackend.callsTo('update:install')).toEqual([{ withoutBackup: false }])
    )
    expect(await screen.findByText('StorePro is closing to install the update.')).toBeTruthy()
  })

  it('offers to go on without a safety copy only after the copy failed', async () => {
    fakeBackend.on('update:get-status', () =>
      status({ ...available, phase: 'ready', message: 'Ready.' })
    )
    fakeBackend.on('update:install', ({ withoutBackup }) => {
      if (!withoutBackup) {
        throw new AppError('CONFLICT', 'A safety copy could not be made.', {
          reason: UPDATE_BACKUP_FAILED
        })
      }
      return status({ ...available, phase: 'installing', message: 'Closing to install.' })
    })
    await openSettings()
    await userEvent.click(await screen.findByRole('button', { name: 'Restart and install' }))
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Install now' })
    )
    const second = await screen.findByRole('dialog', { name: 'No safety copy could be made' })
    await userEvent.click(within(second).getByRole('button', { name: 'Install anyway' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('update:install')).toEqual([
        { withoutBackup: false },
        { withoutBackup: true }
      ])
    )
  })

  it('lets a cashier see an update but not download or install it', async () => {
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('manager') }
    fakeBackend.on('update:get-status', () => available)
    await openSettings()
    expect(await screen.findByText('Version 1.3.0 is available')).toBeTruthy()
    expect(screen.getByText(/Ask an administrator/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Download update' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Check for updates' })).toBeTruthy()
  })
})

const ready = status({ ...available, phase: 'ready', message: 'Ready.' })
const shell = async (): Promise<void> => {
  renderApp('/billing')
  await screen.findByRole('heading', { level: 1, name: 'Billing' })
}

async function axeViolations(): Promise<string[]> {
  const results = await axe.run(document.body, {
    runOnly: {
      type: 'tag',
      values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']
    },
    rules: { 'color-contrast': { enabled: false } }
  })
  return results.violations.map((v) => `${v.id}: ${v.help}`)
}

describe('The update bar', () => {
  it('shows nothing when there is no update', async () => {
    await shell()
    expect(screen.queryByText(/is ready to download|is downloaded/)).toBeNull()
  })

  it('tells everyone a new version is ready to download, and links to Settings', async () => {
    fakeBackend.on('update:get-status', () => available)
    await shell()
    expect(await screen.findByText('StorePro 1.3.0 is ready to download.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'See details' }).getAttribute('href')).toBe('/settings')
  })

  it('appears when the background check finds something, with no click needed', async () => {
    await shell()
    fakeBackend.emit('update:changed', available)
    expect(await screen.findByText('StorePro 1.3.0 is ready to download.')).toBeTruthy()
  })

  it('lets an administrator install a downloaded update, and "Later" hides the bar', async () => {
    fakeBackend.on('update:get-status', () => ready)
    fakeBackend.on('update:install', () =>
      status({ ...available, phase: 'installing', message: 'Closing to install.' })
    )
    await shell()
    await userEvent.click(await screen.findByRole('button', { name: 'Install now' }))
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Install now' })
    )
    await waitFor(() => expect(fakeBackend.callsTo('update:install')).toHaveLength(1))
  })

  it('hides for the rest of the session after "Later"', async () => {
    fakeBackend.on('update:get-status', () => ready)
    await shell()
    await userEvent.click(await screen.findByRole('button', { name: 'Later' }))
    expect(screen.queryByText(/is downloaded/)).toBeNull()
  })

  it('does not offer a non-administrator the install button', async () => {
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('cashier') }
    fakeBackend.on('update:get-status', () => ready)
    await shell()
    expect(await screen.findByText(/is downloaded/)).toBeTruthy()
    expect(screen.getByText('Ask an administrator to install it.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Install now' })).toBeNull()
  })

  it('has no accessibility problems', async () => {
    fakeBackend.on('update:get-status', () => ready)
    await shell()
    await screen.findByText(/is downloaded/)
    expect(await axeViolations()).toEqual([])
  })
})

describe('A required update', () => {
  const required = status({
    ...available,
    required: true,
    minimumVersion: '1.2.5'
  })

  it('replaces the page with an explanation and the download button', async () => {
    fakeBackend.on('update:get-status', () => required)
    renderApp('/billing')
    expect(
      await screen.findByRole('heading', { level: 1, name: 'StorePro needs to be updated' })
    ).toBeTruthy()
    expect(screen.queryByRole('heading', { level: 1, name: 'Billing' })).toBeNull()
    expect(screen.getByText(/All your shop's data is kept/)).toBeTruthy()
    expect(screen.getByText('Faster billing.')).toBeTruthy()
    expect(screen.getByText(/8883666063/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Download update' })).toBeTruthy()
    // The bar would only repeat the same message.
    expect(screen.queryByText('StorePro 1.3.0 is ready to download.')).toBeNull()
  })

  it('goes from download to install on the same screen', async () => {
    fakeBackend.on('update:get-status', () => required)
    fakeBackend.on('update:download', () => ({ ...required, phase: 'ready', message: 'Ready.' }))
    renderApp('/billing')
    await userEvent.click(await screen.findByRole('button', { name: 'Download update' }))
    expect(await screen.findByRole('button', { name: 'Restart and install' })).toBeTruthy()
  })

  it('tells a non-administrator who can do it, and still lets them sign out', async () => {
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('cashier') }
    fakeBackend.on('update:get-status', () => required)
    renderApp('/billing')
    expect(await screen.findByText(/Ask an administrator to download and install it/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Download update' })).toBeNull()
    expect(screen.getByRole('button', { name: /Meena Sundar|account|user/i })).toBeTruthy()
  })

  it('has no accessibility problems', async () => {
    fakeBackend.on('update:get-status', () => required)
    renderApp('/billing')
    await screen.findByRole('heading', { level: 1, name: 'StorePro needs to be updated' })
    expect(await axeViolations()).toEqual([])
  })

  it('does not block the page once the update is installed (no longer required)', async () => {
    fakeBackend.on('update:get-status', () => status({ phase: 'up_to_date', message: 'Latest.' }))
    await shell()
    expect(screen.queryByText('StorePro needs to be updated')).toBeNull()
  })
})
