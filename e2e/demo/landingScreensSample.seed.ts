import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { closeStorePro, goTo, launchStorePro } from '../fixtures'

/**
 * Takes the landing page screens that need a shop with a history (the dashboard charts, GST,
 * sales, stock). The sample shop already has about 60 days of sales, so the charts have something
 * real to show. Run: npx playwright test --config e2e/demo/playwright.demo.config.ts landingScreensSample
 */
const OUT = resolve(import.meta.dirname, '../../landing/assets/screens')

test('landing screens from the sample shop', async () => {
  test.setTimeout(300_000)
  mkdirSync(OUT, { recursive: true })
  const dir = mkdtempSync(join(tmpdir(), 'storepro-sample-shots-'))
  const store = await launchStorePro(dir, { signIn: false })
  try {
    const ui = store.window
    await ui.getByRole('button', { name: 'Try with a sample shop' }).click()
    await expect(ui.getByRole('heading', { level: 1, name: 'Billing' })).toBeVisible({
      timeout: 150_000
    })
    // The yellow "Sample shop" banner is not part of a real shop's screen.
    const hideBanner = async (): Promise<void> => {
      await ui.evaluate(() => {
        for (const el of Array.from(document.querySelectorAll('div,section,aside,header'))) {
          const own = el.textContent ?? ''
          if (own.startsWith('Sample shop.') && own.length < 400)
            (el as HTMLElement).style.display = 'none'
        }
      })
    }
    const take = async (path: string, name: string, scrollTo?: string): Promise<void> => {
      await goTo(ui, path)
      await ui.waitForTimeout(2500)
      await hideBanner()
      if (scrollTo) {
        await ui.getByRole('heading', { name: scrollTo }).first().scrollIntoViewIfNeeded()
        await ui.waitForTimeout(600)
      }
      await ui.screenshot({ path: join(OUT, `${name}.png`) })
    }
    // A tall window, so the charts below the first screen are in the picture.
    await ui.setViewportSize({ width: 1600, height: 1500 })
    const range = 'from=2026-11-27&to=2026-12-12'
    await take(`/reports?${range}`, 'dash-top')
    await take(`/reports?tab=sales&${range}`, 'reports-sales')
    await take(`/reports?tab=gst&${range}`, 'reports-gst')
    await take(`/reports?tab=profit&${range}`, 'reports-profit')
    await take(`/reports?tab=products&${range}`, 'reports-top-items')
    await ui.setViewportSize({ width: 1440, height: 900 })
    await take('/billing', 'billing-sample')
    await take('/inventory', 'stock-sample')
    await take('/serials', 'devices-sample')
  } finally {
    await closeStorePro(store)
    rmSync(dir, { recursive: true, force: true })
  }
})
