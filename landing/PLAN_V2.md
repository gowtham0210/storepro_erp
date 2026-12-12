# StorePro landing page, version 2: plan

**One job:** a shop owner in India lands from WhatsApp, Google or a phone call, understands in five
seconds what StorePro does, trusts it, and presses **Download free trial**.
**Where it lives:** `https://licence.deepwebstudio.dev/` today shows the licence server's small page, not
the designed `landing/` page. Version 2 replaces it. Plan: serve `landing/` from the VPS at the main
address (or at `storepro.deepwebstudio.dev`) and keep `/admin`, `/api` and `/download` on the licence server.
**Rules:** follow `.claude/skills/anti-slop-design`. No invented numbers, ratings, reviews or logos.

## Who it is for, and what they fear

| Visitor | Wants | Fears |
| --- | --- | --- |
| Grocery or general shop owner | Faster billing, no stock mistakes, GST right | A hard program, staff cannot learn it, data lost |
| Phone and electronics shop owner | IMEI and warranty in seconds, claims tracked | Losing warranty proof, fake or old stock |
| Owner who talks to an accountant | A clean GST file at month end | Mistakes at filing time |

Fears the page must answer: "Does it need internet?", "Can my staff learn it?", "Is my data safe?",
"What does it cost?", "Will Windows block it?", "Who helps me?".

## Pages

1. **Home** (`/`): everything above, one long page.
2. **Download** (`/download`): short page: the button, version, size, three install steps, the Windows
   "protected your PC" help, the 15-day trial explained, phone and WhatsApp. Linked from every button.
3. **Pricing** (`/pricing`): needs your real prices. Showing a real price converts better than "talk to us".
   Until prices are set, Home keeps the short "Try it free, then talk to us" block.
4. **Electronics** (`/electronics`): IMEI, warranty, claims, supplier returns. Used for phone-shop ads.
5. **GST and reports** (`/gst-reports`): GST export for the accountant, charts, who owes you. Used for ads
   aimed at owners who deal with an accountant.
6. **Help** (`/help`): install guide, activation code steps, backup, contact. Cuts support calls.
7. **Privacy and Terms**: short and plain. Needed before ads and the licence server.

Build order: Home and Download first (they carry the money), then Electronics and GST pages, then Help.

## Home: sections in order

1. **Top bar.** Logo, Product, Electronics, GST, Pricing, Help, the phone number, one blue button
   *Download free trial*. Sticky. On phones: logo and the button only.
2. **Hero.** Headline (plain, one line of benefit): *"Bill in seconds. Know your stock. Keep your GST right."*
   Sub line: *Billing software for grocery and electronics shops. Works without internet.* One button,
   one quiet link (*Talk on WhatsApp*). Under them a small line: *Free for 15 days · Windows 10 and 11 · No
   card.* Right side: the real billing screen on a laptop at a real counter (photo plus real screen).
3. **Proof strip.** Four true facts in a row, large numbers: **15** days free · **58 / 80 mm / A4**
   printing · **0** internet needed to bill · **1** computer holds your data. No logos, no ratings.
4. **The counter, in motion.** A short silent loop (8 to 10 s, under 1 MB) of a barcode scan filling the bill,
   then a printed receipt. Poster image first. Caption: *"Scan. Bill. Next customer."*
5. **Product tabs.** Billing, Stock, Phones and warranty, Sales, Reports, GST. Each: one real screen, three
   short lines, no more. Switching a tab changes the screen. The new dashboard and charts appear under Reports.
6. **Electronics block** (full-width, dark band). *"Every phone, every IMEI, every warranty."* Left: a short
   story (a customer returns a faulty phone; you answer in seconds). Right: the real device screen and a
   printed invoice with IMEI and warranty date.
7. **GST and your accountant** (light). *"Give your accountant one Excel file at month end."* Show the GST
   export sheet. Honest note: *it prepares the data for your accountant; it does not file the return.*
8. **Printing.** The 58 mm roll, the 80 mm roll and the A4 tax invoice, side by side, real prints.
9. **Your data stays with you.** Photo of the shop computer and a pen drive. Four lines: lives on your
   computer, works offline, one-click backup to a pen drive, we never see your sales.
10. **Try it with a sample shop.** Explain the built-in sample shop so a visitor can try without typing their
    own items. A short three-step strip: Download, Start trial, Open the sample shop.
11. **Shop types.** Grocery and retail (available), Electronics (available), Restaurant and Pharmacy
    (coming soon, shown plainly as such).
12. **How it starts.** Three steps with a small screen for each: Download, type shop name, phone and
    email, then bill. Add the note about the Windows "protected your PC" screen with a small screenshot
    and the exact clicks (*More info, then Run anyway*). Remove this note when the installer is signed.
13. **Pricing block.** Real plan and price if you have them. If not: *Try it free for 15 days. Then talk to
    us.* with the phone number. Repeat the download button.
14. **Support.** A real photo of your team or you, the phone number, the WhatsApp button, the hours you
    answer. Say where you are. This builds more trust than any badge.
15. **Questions.** Eight to ten answers: internet, after 15 days, data safety, which Windows, printers,
    scanners, GST, moving from another program, staff training, how to get a licence.
16. **Final call to action.** One line, one button, the phone number.
17. **Footer.** Company name (Deep Web Studio), address, phone, email, links, version number and date
    of the latest installer (read from the licence server).

## Conversion rules

- The main button text is always **Download free trial**, and it goes to `/download` or starts the file.
- The button appears in the top bar, the hero, after the product tabs, in pricing, and at the end.
- On phones a sticky bottom bar shows **Free trial** and **Call**. A Windows program cannot be downloaded
  on a phone, so on a phone the button reads *Send me the link on WhatsApp* and opens WhatsApp with a ready
  message containing the download link.
- Real WhatsApp link: `https://wa.me/918883666063?text=...` with the message pre-filled.
- Track clicks on Download, WhatsApp and Call (a small privacy-friendly counter on the licence server or a
  free analytics tool). Without numbers we cannot improve the page.
- Speed: hero under 150 KB, total first load under 600 KB, no layout shift, fonts limited to one family.
- Trust, only with true facts: company name and address, a real support number, a clear data promise, the
  signed installer once you have the certificate.

## What the page must not say until it is true

- Prices, ratings, customer counts, customer quotes, "GST filing" (say "GST data for your accountant").
- Restaurant and Pharmacy as available.

## Work to do (after you send the assets)

1. Retake the real screens (new dashboard and chart tabs, GST export, sample shop) with the seed script.
2. Build `landing/` v2 pages with plain HTML, CSS and a little JavaScript (no framework needed).
3. Add Download, Help, Privacy and Terms pages.
4. Serve the folder from the VPS, keeping `/admin`, `/api` and `/download` working.
5. Test on a phone and a laptop, then check speed.
