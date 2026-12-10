# StorePro landing page: plan

**Goal:** a visitor understands StorePro in 5 seconds, trusts it, and downloads the 15-day free trial.
**One main action:** _Download free trial_. The second action is _WhatsApp / call Deep Web Studio_ (for shop
owners who want to talk first, which is common for billing software in India).
**Style:** the product's own colours (navy `#0f1e3d`, blue `#1d4ed8`, soft grey-blue `#f6f8fb`, green for
"free/good"), the Segoe UI font stack, big clear type, plenty of space. Reference: PetPooja's structure.

## Page order (why each part is there)

1. **Top bar:** logo, 4 links, phone number, _Download_ button. Always visible, so the action is one click away.
2. **Hero:** promise + proof: "Billing that never stops, even without internet", the trial badge, two buttons,
   three tick-marks, and a picture of the product.
3. **Trust strip:** GST invoices, barcode, 58/80 mm and A4 printing, works offline. No made-up numbers.
4. **Features (8 cards):** each one is a daily worry of a shop owner, in plain words.
5. **Industries:** grocery and retail, electronics (live); restaurant, pharmacy (coming soon).
6. **Electronics spotlight:** serial numbers, warranty and claims. This is the strongest difference.
7. **Your data stays with you:** offline, on your computer, backups. A reason to trust and to choose.
8. **How it works:** download, start the trial, start billing. Removes the fear of effort.
9. **Pricing:** "Free for 15 days, then talk to us" (no prices are made up; add them when decided).
10. **FAQ:** the real objections (internet, after 15 days, data safety, printers, the Windows warning).
11. **Final call to action + footer.** A sticky _Download / Call_ bar on phones.

## Rules for the copy

- Short sentences, simple English, benefits before features. No claim we cannot prove: no fake customer
  numbers, ratings or testimonials. Add real ones when you have them.
- Every button says what happens: "Download free trial", not "Submit".

## Assets you will generate (put them in `landing/assets/`)

The page works now with a drawn product picture. Replace it with real screenshots for best results.

| File                             | What                                                                     | Size        |
| -------------------------------- | ------------------------------------------------------------------------ | ----------- |
| `hero-billing.png`               | StorePro billing screen with a few sample items, GST bill ready to print | 1600 x 1000 |
| `shot-stock.png`                 | Products and stock screen                                                | 1400 x 900  |
| `shot-electronics.png`           | A device with serial number and warranty dates                           | 1400 x 900  |
| `shot-reports.png`               | A sales report with a chart                                              | 1400 x 900  |
| `bill-80mm.png`, `bill-58mm.png` | Photos or renders of the printed receipts (with logo)                    | 900 x 1200  |
| `a4-invoice.png`                 | The A4 tax invoice                                                       | 900 x 1270  |
| `og-image.png`                   | Link preview picture for WhatsApp and Google                             | 1200 x 630  |
| `logo.svg`, `favicon.png`        | The logo, and a 512 x 512 icon                                           | any / 512   |
| `video-demo.mp4` (optional)      | A 60-second demo: billing, print, stock                                  | 1080p       |

Use sample shop data (not a real shop). To use a screenshot, change the `hero` block in `index.html`
to `<img src="assets/hero-billing.png" alt="...">`.

## Before going live

1. Put the real installer link in the licence server (`DOWNLOAD_URL`); the page reads it by itself.
2. Check the phone and WhatsApp number, and the page address in `index.html` (`canonical`, `og:url`).
3. Add real photos, testimonials and prices when you have them.
4. Host it: copy the `landing` folder to your site (any static host, or the VPS with nginx).
