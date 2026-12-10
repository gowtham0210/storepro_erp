# Landing page assets: what to generate, and what I will make

## What PetPooja does that we should copy (and what makes ours look "AI")

| PetPooja                                                                         | Our page now (the problem)                           | What we do                                                                     |
| -------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------ |
| The **real product** is the hero: a laptop and a phone showing the actual screen | A drawn, fake billing screen                         | Use **real screenshots** of StorePro on a real device photo                    |
| One colour for the one action (red button), nothing else competes                | Gradients, glow, floating badges, many blues         | One blue button, calm dark hero, no floating badges                            |
| No icons-in-boxes for features; each product gets a tab with its **real screen** | 8 identical icon cards (the most "AI template" look) | Alternating rows: a real screenshot + 3 short lines                            |
| Numbers and **named** customers (name, business)                                 | None yet                                             | Only true numbers; real customer quotes later. **Never** fake people or quotes |
| Plain, short promise                                                             | Many "…" claims                                      | One promise, then proof                                                        |
| A short demo form (name, phone, city, business)                                  | Only a download button                               | Add "Book a 10-minute demo" later (the server can store the requests)          |
| No emoji                                                                         | 📞 💬 in text                                        | Remove all emoji; use plain text or simple line icons                          |

## Rule: screens come from the app, not from an AI generator

An AI picture of software always has wrong, garbled text and numbers, and it looks fake. So:

- **I will capture real StorePro screenshots** with sample data (billing, products and stock, customers and
  credit, reports, device with serial and warranty, warranty claim, A4 invoice, 58 mm and 80 mm receipts).
- **You generate only photos of devices, counters and hands**, with **blank screens** and blank paper. I put the
  real screens and receipts into them. This keeps every word on the page true.

## Shared style (add to every prompt)

Natural, soft daylight. Real Indian small shop, slightly lived-in, not a stock-photo studio. Shot on a
35 mm lens, shallow depth of field, true colours, no oversharpening. Colour accents only from our palette:
navy #0f1e3d and blue #1d4ed8, otherwise neutral. **No text, no logos, no brand names anywhere in the picture.**
**Negative prompt:** text, letters, numbers, watermark, logo, extra fingers, distorted hands, plastic skin,
neon glow, sci-fi hologram, floating UI, cartoon, 3D render look, over-saturated, stock-photo smile.

## Prompts

**1. `hero-devices.png` (1800 x 1100, transparent or soft grey background)**

> Product shot of a modern Windows laptop, open, three-quarter angle, on a clean light-grey surface, next to a
> smartphone standing upright. Both screens are **completely blank white**, no interface, no text. Soft studio
> shadow underneath. Photorealistic, premium, calm. Style like a PetPooja hero device mock-up.

**2. `counter-grocery.jpg` (1600 x 1000)**

> A busy but tidy Indian kirana / supermarket billing counter, evening light. A shopkeeper in his 30s, seen from
> the side, scans a packet with a barcode scanner. A laptop with a **blank white screen** and a small thermal
> receipt printer on the counter. Shelves of packed goods softly blurred behind. Warm, honest, documentary feel.

**3. `counter-electronics.jpg` (1600 x 1000)**

> Inside a small Indian mobile and electronics shop. A staff member hands a boxed smartphone to a customer across
> a glass counter. Rows of phones and chargers in the display, softly blurred. A laptop with a **blank white
> screen** and a receipt printer on the counter. Natural light, documentary feel, no readable text on boxes.

**4. `receipt-hand.jpg` (1200 x 1500)**

> Close-up of a hand pulling a freshly printed thermal receipt out of a small black receipt printer on a shop
> counter. The paper is **blank white** (no print). Shallow depth of field, soft daylight, calm.

**5. `barcode-scan.jpg` (1600 x 1000)**

> Macro shot of a barcode scanner's red line over a barcode on a product box. The barcode is simple and
> generic, with no digits and no text. Shallow depth of field, dark blurred background, subtle blue tint.

**6. `printer-80mm.png` and `printer-58mm.png` (1000 x 1000 each, light-grey background)**

> Product photo of a small black thermal receipt printer, front three-quarter view, a short blank white paper roll
> coming out of the top. Clean studio light, soft shadow. (Make one wider, 80 mm, and one narrower, 58 mm.)

**7. `data-safe.jpg` (1600 x 1000)**

> A laptop with a **blank screen** on a shop desk beside a USB pen drive and a small notebook. Calm, tidy, soft
> daylight, shallow depth of field. Feeling: safe, organised, your own data.

**8. `support-team.jpg` (1600 x 1000)** _(better: a real photo of the Deep Web Studio team)_

> If you do not have a real photo: a friendly young support person with a headset at a desk, smiling
> naturally, side light. Use a real team photo as soon as you have one.

**9. `logo-mark.svg` and `favicon.png` (512 x 512)**

> A simple logo mark for "StorePro": a rounded square in blue #1d4ed8 with a clean white letter "S" formed so that
> it also looks like a shopping bag handle. Flat, vector, no gradient, no shadow, readable at 16 px.

**10. `og-image.png` (1200 x 630)** is made by me from picture 1 and a real screenshot.

## What I need back

Save the files with the exact names above in `landing/assets/`. Tell me, and I will:

1. Capture the real screenshots and place them on the blank screens and blank paper.
2. Rebuild the page the PetPooja way: dark hero with the real devices, product tabs, alternating
   screenshot rows, no icon cards, no emoji, and no floating badges.
3. Remove every number or claim we cannot prove.

## Not to generate

People with fake testimonials, fake customer logos, fake star ratings, fake "1 lakh shops" numbers. They are
untrue, and they are the quickest way to look like a scam.
