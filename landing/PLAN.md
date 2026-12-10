# StorePro landing page

**Goal:** a visitor understands StorePro in 5 seconds, trusts it, and downloads the 15-day free trial.
**One main action:** _Download free trial_. The second is WhatsApp or a phone call.
**Style:** the product's own colours (navy `#0f1e3d`, blue `#1d4ed8`), the Segoe UI font stack, real photos and
real screens only. Modelled on PetPooja's structure: a dark hero with the real product, product tabs, then
alternating photo and screen rows. No icon cards, no emoji, no made-up numbers, ratings or reviews.

## Page order

1. Top bar: logo, links, phone, one button.
2. Hero: one promise, one button, the real billing screen on a laptop.
3. Product tabs: Billing, Stock, Phones and warranty, Sales, Reports. Each shows a real screenshot.
4. Four true facts: 15 days, 58 and 80 mm, 0 internet to bill, 1 computer holds the data.
5. Rows: the counter, electronics (IMEI and warranty), a photo band, printing (58, 80 mm, A4), your data.
6. Shop types (two available, two coming soon), three steps, pricing line, FAQ, final button, footer.
   A sticky Free trial / Call bar shows on phones.

## Where things come from

- `assets/screens/*.png`: real StorePro screens and real printed bills, with made-up data. Taken by
  `e2e/demo/landingScreens.seed.ts` (run it with `npx playwright test --config e2e/demo/playwright.demo.config.ts landingScreens`).
- `assets/source/*.png`: the original generated photos (blank laptop screens and blank paper).
- `python3 tools/build_assets.py` puts the real screens on the photos (`tools/place_screen.py`), removes the
  generator's star mark, and makes the web-sized images in `assets/`.
- To change a screen or the sample data, edit the seed file, retake the screens, and run the build script.

## Before going live

1. Set `DOWNLOAD_URL`, `APP_VERSION` and `DOWNLOAD_SIZE_MB` on the licence server. The buttons read them.
2. Check the phone and WhatsApp number, and the page address (`canonical`, `og:` tags) in `index.html`.
3. Replace the blank-paper photos with real ones of your own if you can, and add real customer quotes
   only when you have them.
4. Host the `landing` folder (not `assets/source`, `tools`, `PLAN.md`) on any static host or the VPS.
