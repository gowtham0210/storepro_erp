import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { AppError } from '@shared/ipc/errors'
import { UPDATE_BACKUP_FAILED, type UpdateStatus } from '@shared/updates'
import { fakeBackend, userWithRole } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const status = (over: Partial<UpdateStatus>): UpdateStatus => ({
  phase: 'idle',
  currentVersion: '1.2.2',
  latestVersion: null,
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
