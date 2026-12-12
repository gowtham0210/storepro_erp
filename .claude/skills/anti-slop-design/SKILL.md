---
name: anti-slop-design
description: Use before designing or editing any page, landing page, screen or chart in this repo. Keeps the design looking made by a person for a real product, not generated: it lists the habits to avoid and the checks to run on the rendered result.
---

# Anti-slop design

The test: would a shop owner in India believe a real company with real customers made this?
Generic polish is the enemy. Specific, true, plain things win.

## Avoid (these mark a page as generated)

- Purple-to-blue gradients, glowing blobs, glassy cards, neon borders, floating 3D shapes.
- A row of three identical icon cards ("Fast / Secure / Powerful"). Use a real screen or a real sentence.
- Emoji or stock icons as decoration. No icon set bullets in front of every line.
- Made-up numbers, ratings, "trusted by 10,000 shops", fake logos, fake reviews, fake faces.
- Vague headlines: "Revolutionise your business", "All-in-one solution", "Seamless", "Powerful".
- Everything centred, every section the same height, every card the same radius and shadow.
- Dark mode by default for no reason, tiny grey text on dark, low-contrast "subtle" labels.
- Stock photos of people shaking hands or pointing at laptops. Screens that show lorem ipsum or blank UI.
- Animations that move for their own sake (parallax, floating, typing effects).

## Do

- Say the thing a shop owner cares about, in their words: bills, stock, GST, IMEI, warranty, no internet.
- Show the real product (real screens with realistic Indian data: ₹ amounts, real item names, GSTIN shapes).
- One accent colour (the product blue `#1d4ed8` on navy `#0f1e3d`), plenty of white, one type family.
- Vary the layout from section to section: text left, text right, full-width band, big number, table.
- A strong size scale: one very large headline, a clear body size (17 to 18 px), generous line height.
- Real photos of counters, printers and paper. Honest crops. Consistent colour grade across all photos.
- One main action on the page (Download free trial) and one quiet second (WhatsApp or call). Repeat the
  main one after each big claim.
- Plain copy: short sentences, concrete nouns, numbers that are true (15 days, 58 and 80 mm, 1 computer).

## Check before you finish

1. Render it at phone width (375) and laptop width (1440). Look at it. Do not trust the code.
2. Squint test: can you still see the headline, the one button, and the product?
3. Read every sentence aloud. Cut any that a competitor could also say.
4. Every number, claim and screen must be true today. If it is not true yet, say "coming soon" or remove it.
5. Text contrast at least 4.5 : 1. Buttons at least 44 px tall on phones. Images have alt text and sizes.
6. Page weight: hero image under 150 KB (WebP or AVIF), other images under 100 KB, no layout shift.
