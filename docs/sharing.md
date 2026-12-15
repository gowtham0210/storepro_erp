# Sending documents by WhatsApp and email

Phase D of the Vyapar gap plan (`docs/planning/VYAPAR_SALES_GAP_PLAN.md`, tasks `M33-01` to `M33-03`).

There is **no online service and no WhatsApp or email account in StorePro**. The message is put into WhatsApp or the
mail program of the computer, with the customer's number or address, and the person sends it. The PDF is saved first
and attached by hand, so the page is exactly the A4 page that would be printed.

## Where

**Send to customer** on:

- an invoice (Sell → Sales → View invoice),
- a quotation, sale order or delivery challan (its list, in the row's menu; not for a cancelled one),

and **Remind** next to a customer who owes money (Sell → Customers).

The window shows the message, the customer's WhatsApp number and email address (both can be changed for this send), and:

1. **Save the PDF** (needs A4 invoices switched on in Settings; a reminder has no page). It uses the usual Save as PDF.
2. **Open WhatsApp** or **Open email**. WhatsApp opens a chat with the number and the message; the mail program opens a new
   message with the address, subject and text. Attach the PDF and send.

A 10-digit Indian number gets 91 in front; a number written with its country code is kept. A number or address that cannot
be right is refused with a plain message and nothing opens. Each time a window is opened the audit log gets
`share.opened` with the document and the way (WhatsApp or email), not the message.

## The messages

**Settings → Messages sent with documents** has one message for each of: invoice, quotation, sale order, delivery
challan and payment reminder. These words in curly brackets are filled in: `{store}`, `{customer}`, `{number}`,
`{amount}`, `{balance}` (what the customer owes) and `{due}` (the valid-until or due date). A word that is not on the
list is refused when saving. Only a message that differs from the standard one is stored, so a later improvement to a
standard message reaches a shop that never changed it. Changing messages needs `settings.edit` and is audited
(`share.templates_changed`).

Channels: `share:compose`, `share:open`, `share:get-templates`, `share:set-templates`. Only `https://wa.me/…` and
`mailto:…` links are ever opened (`ShareService.open` builds them; the renderer never sends a link).

## Terms and signature on A4 pages

**Settings → Receipt printer → Terms and signature on A4 pages** (`settings.edit`) holds the terms for each kind of A4
page (invoice, quotation, sale order, delivery challan), the title under the signature line and a signature picture.
Terms print in a "Terms and conditions" block, one line for each line typed. The picture goes above the signature line.
Channels: `printers:get-a4-extras`, `printers:set-a4-extras`. A change is audited (`printer.a4_extras_changed`, without
the picture).

The same card holds the shop's **UPI id** (for example `shop@bank`). An A4 invoice with money still due (the credit part
of a sale) then shows a QR code that opens a UPI app with the amount filled in. A paid invoice, a quotation, an order
and a challan show none. The thermal receipt shows the same QR code (ESC/POS mode: the printer draws it; driver mode: a picture). Check it on a real
receipt printer before relying on it.
