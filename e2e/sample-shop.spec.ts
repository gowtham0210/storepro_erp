import {
  closeStorePro,
  createUserDataDir,
  expect,
  goTo,
  invokeIpc,
  launchStorePro,
  removeUserDataDir,
  signIn,
  test
} from './fixtures'

/** "Try with a sample shop": one click on the first set-up screen, and a full shop opens. */
test.describe('the sample shop', () => {
  test.setTimeout(180_000)

  test('opens a ready shop from the set-up screen, and keeps it for the next start', async () => {
    const userDataDir = createUserDataDir()
    try {
      const first = await launchStorePro(userDataDir, { signIn: false })
      const ui = first.window
      await expect(ui.getByRole('heading', { level: 1, name: 'Set up StorePro' })).toBeVisible()
      await ui.getByRole('button', { name: 'Try with a sample shop' }).click()
      await expect(
        ui.getByRole('heading', { level: 1, name: 'Setting up your sample shop' })
      ).toBeVisible()
      await expect(ui.getByRole('heading', { level: 1, name: 'Billing' })).toBeVisible({
        timeout: 120_000
      })
      await expect(ui.getByText('Sample shop.', { exact: true })).toBeVisible()
      await expect(ui.getByRole('button', { name: 'Start my real shop' })).toBeVisible()

      // The shop has products, people and a history.
      const products = await invokeIpc<{ total: number }>(ui, 'products:list', { limit: 1 })
      expect(products.total).toBeGreaterThan(55)
      const sales = await invokeIpc<{ total: number }>(ui, 'sales:list', { limit: 1 })
      expect(sales.total).toBeGreaterThan(40)
      await goTo(ui, '/reports')
      await expect(ui.getByRole('heading', { level: 1, name: 'Reports' })).toBeVisible()

      // Asked first: cancelling keeps everything.
      await ui.getByRole('button', { name: 'Start my real shop' }).click()
      await expect(ui.getByText('Start your real shop?')).toBeVisible()
      await ui.getByRole('button', { name: 'Cancel' }).click()
      await expect(ui.getByText('Sample shop.', { exact: true })).toBeVisible()
      await closeStorePro(first)

      // The next start asks to sign in; the demo sign-in is on the banner.
      const second = await launchStorePro(userDataDir, { signIn: false })
      await signIn(second.window, { username: 'demo', password: 'sample-shop-2026' })
      await expect(second.window.getByRole('heading', { level: 1, name: 'Billing' })).toBeVisible()
      await expect(second.window.getByText('Sample shop.', { exact: true })).toBeVisible()
      await closeStorePro(second)
    } finally {
      removeUserDataDir(userDataDir)
    }
  })
})
