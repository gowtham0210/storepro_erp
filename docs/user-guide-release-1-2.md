# StorePro 1.2: guide for electronics shops (`DOC-05`)

This guide covers what is new in Release 1.2, the **Electronics** module: keeping the serial or IMEI
number of every phone, TV or laptop, selling a device by its number, finding out whether it is still in
warranty, and taking it back. Billing, stock, credit, price lists, suppliers and reports work as
before (see the [Release 1.1 guide](user-guide-release-1-1.md)).

A shop that does not switch the module on sees nothing new. Release 1.2.1 adds printing on A4 paper (section 12). Things without a serial number (cables,
cases, chargers) are sold exactly as before, also in an electronics shop.

Names in **bold** are the words you see on the screen. A path such as **Stock → Serial numbers** means:
open the **Stock** group in the left menu, then **Serial numbers**.

## Who can do what

Each job needs a permission. The owner gives permissions by role under **Manage → Users**. If a button
is missing for you, ask the owner. The full list is in [permissions.md](permissions.md).

| Job                                                          | Who has it at the start                                        |
| ------------------------------------------------------------ | -------------------------------------------------------------- |
| Switch the Electronics module on or off                      | Administrator                                                  |
| Switch serial tracking on for a product, change its warranty | Administrator, manager, inventory operator                     |
| Receive stock with serial numbers, adjust stock, count stock | Administrator, manager, inventory operator                     |
| Import serial numbers from a file                            | Administrator                                                  |
| Sell a device                                                | Administrator, manager, cashier                                |
| Find a device and its warranty (**Stock → Serial numbers**)  | Everyone who can see stock                                     |
| Correct a serial number, or fill in a missing one            | Administrator, manager                                         |
| Sell or bring in a device that has no serial number          | Administrator, manager                                         |
| Take a device back, exchange a device                        | Administrator, manager. A cashier asks a manager to approve it |
| See the device reports                                       | Administrator, manager                                         |

## 1. Switch Electronics on

1. Go to **Manage → Settings** and find the **Modules** card.
2. Next to **Electronics** press **Switch on**.
3. **Stock → Serial numbers** now appears in the left menu, and the product, receiving, billing,
   returns and report screens gain the serial steps in this guide.

Switching it off again hides these screens. Nothing is deleted: switching it back on brings everything
back as it was.

## 2. Tell StorePro which products carry serial numbers

Do this once for each product, for example each phone model.

1. Open the product (**Stock → Products**) and find **Serial numbers and warranty**.
2. Under **Serial numbers** choose **Track each device**.
3. Set **Warranty (months)**. **0** means no warranty. A device that is already sold keeps the months it
   was sold with, even if you change this later.
4. Press **Save serial settings**.

**The product already has stock on the shelf?** StorePro cannot switch tracking on while it holds a
count it cannot match to devices. Press **Enable serial tracking** instead (see section 3).

A product that tracks serial numbers must keep tracking stock, and is counted in whole units.

## 3. Go live with the phones already on the shelf

This is the biggest job, so do it once and do it carefully. A shop with 200 phones enters 200 serial
numbers. Two ways:

**One product at a time: Enable serial tracking**

1. Open the product, find **Serial numbers and warranty**, and press **Enable serial tracking**.
2. In the box for each model type or paste one line for each device. **Paste a list**, or **scan them one
   after another** with your scanner. The screen shows "40 of 40 entered ✓" when the count matches the
   stock.
3. For a **Dual-SIM phone** put both IMEI numbers on one line, separated by a comma.
4. Press **Switch on and count in**. The stock is counted out, tracking is switched on and the devices
   are counted back in, all in one step. If anything is refused, nothing changes.

**Many products at once: Import serial numbers**

1. An administrator goes to **Stock → Inventory** and presses **Import serial numbers**.
2. Press **Download CSV template**. It has the columns `sku`, `serial_primary` and `serial_secondary`.
3. Fill it in (one row for each device), then choose the file or paste its rows.
4. StorePro checks the **whole file first**. Every problem is listed with its row. **If one row is wrong,
   nothing is imported.** Fix the file and try again.
5. When it shows **The file is good**, import it. The devices come in as opening stock.

**A device with no serial number** (the box is lost, the label is torn): type **-** on its line. A
manager's permission is needed, and you give a reason. The device gets a temporary number starting with
`PENDING-SERIAL-`. Fill in the real one later (section 7).

## 4. Receive devices from a supplier

1. Go to **Stock → Purchases**, open the order and press **Receive goods**, or use **Receive goods without an order**.
2. For each item that carries serial numbers there is a box under **Serial numbers**, with the line "2 of
   2 entered". Type, paste or scan one line for each device. The number of serial numbers must equal the
   number of units.
3. For a Dual-SIM phone put both IMEI numbers on one line, separated by a comma. For a device with no
   serial number type **-** (a manager's permission, with a reason).
4. Press **Post and add to stock**, then **Add to stock**. The devices come into stock with their serial
   numbers. A goods receipt that is only saved as a **draft** keeps no serial numbers: you enter them when
   you post it (the button then says **Enter serial numbers and post**).

**A number StorePro refuses:**

- The same number twice in your list: it names the rows.
- A number that is already in StorePro: it names the existing device and where it is. A normal serial
  number can repeat across different products, but an **IMEI is unique across the whole store**, in
  either slot.
- An IMEI whose check digit is wrong is only a **warning**. You are asked to confirm and can keep it.

If anything is refused, the whole receipt is refused and nothing is saved.

**Stock taken out or put in some other way** (damage, loss, a count that does not match): **Stock →
Inventory → Adjust stock** and **Count stock** also ask you to name the devices. Name the devices that
are lost, or enter the serial numbers of devices you found.

## 5. Sell a device

1. On **Sell → Billing** scan the device's serial or IMEI number (or type it) in the **Find items** bar
   (press **F4**) and press **Enter**. The product is found and the device goes on the bill. Scan the next device of the same
   model to add another unit. This is as quick as scanning any item.
2. Or add the product first. It shows **Serial numbers needed before payment** until each unit has a
   device. Type or scan the number in **Scan or type the serial number** under the line.
3. Press **Take payment** (**F12**) and complete the sale as usual.

What StorePro refuses, with its reason:

- A device that is **not in stock** (it is sold, faulty or written off): the message gives its status.
- A serial number that belongs to a **different item**.
- The **same device twice** on one bill.

**Held bills** keep their devices. When you resume a held bill StorePro checks them again, because
another bill may have sold one in the meantime.

**A device with no serial number** can be sold only with a manager's permission and a reason, which is
saved with the sale.

**The bill, receipt and invoice** show each device's **S/N** (or **IMEI**) and the warranty end date, for
example "Warranty: 12 months, till 7 Dec 2027". A sale with no warranty says "No warranty".

**Voiding a sale** puts each device back in stock in the same step. A sale cannot be voided once a device
from it has been taken back.

## 6. Find a device and see its warranty

1. Go to **Stock → Serial numbers**.
2. Type or scan the **serial number**, the **IMEI**, an **invoice number**, or the **customer's phone
   number** (at least 4 digits).
3. Each match is a card with the device, its **status** (**In stock**, **Sold**, **Faulty**, **Written
   off**) and, if it was sold, the buyer, the invoice and the date.
4. The warranty shows as **In warranty** or **Expired** with its end date. **The last day counts as
   covered.** A voided sale, a device that was taken back, or a sale with 0 months shows **No active
   warranty** and says why.
5. Press **Show history** to read what happened to it, in plain words: received from the supplier, sold,
   returned, corrected, and so on, with the document numbers.

At most 25 devices are shown. If there are more, the screen says so: type more of the number.

**A customer's devices.** Press **Account** on the customer's row (**Sell → Customers**) and find **Devices bought**.
It lists each device with its invoice and warranty end date, newest first. The printed account statement
ends with the same list under **DEVICES BOUGHT**.

## 7. Correct a serial number, or fill in a missing one

1. Find the device (section 6).
2. Press **Correct serial number**. For a device with a temporary number it says **Fill in serial number**.
3. Type the right **Serial number or IMEI** (and the **Second IMEI (Dual-SIM phones)** if there is one).
4. Give a **Reason**. For a missing number the reason is optional and is saved as a backfill.
5. Press **Save**.

The old number is not erased. It stays in the device's history, and the device can be found by its new
number. This needs the permission to correct serial numbers, which a cashier does not have.

## 8. Take a device back

1. Go to **Sell → Sales**, press **Returns**, then **Take a return**. Type the **Invoice number** and press
   **Find invoice**. (Or open the invoice and press **Return items**.)
2. Under **Choose the devices coming back** each device of the invoice has a choice **What happens to it**:

   | Choice                      | What it does                                                       |
   | --------------------------- | ------------------------------------------------------------------ |
   | **Not coming back**         | The device stays with the customer                                 |
   | **Sealed: back into stock** | The device goes back on the shelf, ready to sell                   |
   | **Opened: back into stock** | The same, for a device that was opened                             |
   | **Faulty: set aside**       | The device is set aside. It is **not in stock and cannot be sold** |
   | **Beyond use: write off**   | The device is written off                                          |

3. Choose a reason, check the refund and press **Record return and refund**.

There is no quantity box: you choose devices, not numbers. StorePro refuses a device that was not sold
on this invoice, one that already came back, and one that was sold again to someone else. A **faulty
device is never put back into stock**.

The return window (7 days at the start), the refund rules and the manager approval are the same as for
other goods. A cashier asks a manager to approve a return.

**Exchange a device for another.** In **Returns** press **Exchange goods** and choose the devices coming back as above. Then
add the replacement and give its serial number (type or scan it in **Add a device by serial number**). The
return and the new bill are saved together, and only the difference is paid or refunded. If anything is
refused, nothing is saved. A device you hand back in the same exchange cannot be picked again as the
replacement.

Returning goods **without an invoice**, or returning a device **to the supplier**, is not possible for a
product that carries serial numbers in this release. StorePro says so. Use the invoice.

## 9. Reports

Open **Manage → Reports**. Three tabs appear while Electronics is on. Each has an export button that
saves a CSV file, with the same permission as the other exports.

- **Devices in stock.** Every device with its serial number, the date it came in and the supplier.
  **Show** filters by **In stock**, **Faulty (returned and set aside)**, **Written off**, **Sold** or
  **Every device**. The tick **Only devices with no real serial number** lists devices still on a
  temporary number: fill these in. The totals at the top show devices by status.
- **Warranty.** Warranties that end **today or in the next 30, 60 or 90 days**, soonest first, with the
  customer and phone number so you can call them.
- **Devices sold.** Devices sold in a period with the buyer, the invoice and the warranty end, and counts
  by day and by product. A voided sale is left out. A device that came back is marked.

## 10. Check the shelf against StorePro

**Stock always equals the devices in stock.** StorePro is built so that the stock count for a tracked
product is the number of its devices that are **In stock**. Once a week, count the shelf and compare it
with **Devices in stock** (**Show: In stock**). If they differ, find the device: **Stock → Serial numbers**
shows its history. A difference usually means a device was moved, given away or sold without being
scanned.

## 11. Backup and going back to 1.1

Backups work as before and now include every device and its history. See
[backup-and-recovery.md](backup-and-recovery.md). When 1.2 first opens a 1.1 store it makes a **safety
backup first**. If you must go back to 1.1, restore that safety backup. Anything sold or received in 1.2
after the upgrade is not in it.

## 12. Print bills on A4 paper (Release 1.2.1)

An electronics shop can print its bills on a normal A4 sheet from an office laser or inkjet printer,
beside the thermal receipt printer or instead of it. This is off until you switch it on.

**Set it up.** An administrator opens **Manage → Settings → Invoice printer (A4)**:

1. Under **Invoice printer**, choose the printer that holds the A4 paper.
2. Tick **Print A4 invoices**.
3. Tick **This is my only printer** if you have no thermal printer. Every bill then prints on A4, the
   thermal receipt buttons are hidden, and the cash drawer does not open (it belongs to the receipt
   printer).
4. Tick **Automatically print the invoice after checkout** if you want the invoice to print by itself.
5. Choose the **Paper size**: **A4**, or **A5 sideways** (half a sheet, 210 × 148 mm) if your bill pad is
   that size. A long bill runs onto more half sheets.
6. Choose **Copies of a new invoice** if you keep more than one. With 2 copies, StorePro prints
   **ORIGINAL FOR RECIPIENT** and **DUPLICATE FOR SUPPLIER**; with 3 it prints **ORIGINAL FOR
   RECIPIENT**, **DUPLICATE FOR TRANSPORTER** and **TRIPLICATE FOR SUPPLIER**. Only a new invoice
   prints several copies. A reprint and a PDF are always one page.
7. Press **Test print** to check the paper and margins, then **Save**.
8. To print your logo on every A4 page, use **Store logo** under the form: choose a PNG or JPEG picture
   smaller than 150 KB. It prints above the shop name, up to 55 × 20 mm (smaller on A5). **Remove logo**
   takes it off. The picture shows on paper and in PDFs; the preview on the screen does not draw it.

**What prints on A4.** Every bill the shop makes:

| Bill                                            | Where the button is                                                   |
| ----------------------------------------------- | --------------------------------------------------------------------- |
| Sale invoice (TAX INVOICE)                      | **Print A4 invoice** when a sale is done, and on **Sell → Sales**     |
| Return credit note                              | **Print A4 credit note** on the return screens                        |
| Customer account statement, with devices bought | **Print A4 statement** in the customer's account                      |
| Repayment receipt ("Payment received")          | **A4 receipt** on the repayment in the customer's account             |
| Supplier payment voucher and supplier statement | **A4 voucher** and **Print A4 statement** in the supplier's statement |

With **This is my only printer** ticked there is just one button for each, named **Print** or **Print
statement**, and it prints on A4.

**What is on the sale invoice.** The shop's name, address and GSTIN; the customer's name, address, phone
and GSTIN; the place of supply; each item with its HSN, quantity, rate and tax; the serial or IMEI
number and the warranty end date under each device; a tax summary by HSN; the total in words; the
payments; and a line for the signature. Long bills run over several pages with the headings repeated and
page numbers.

**Save as PDF.** Beside each A4 button there is **Save as PDF** (on the customer's statement and receipt,
and the supplier's voucher it is a small **PDF** button). StorePro asks where to save the file, then writes
the same A4 page as a PDF, so you can email it to the customer or the supplier. If you close the window
without saving, nothing happens. A PDF of an invoice or credit note counts as a copy: the same reprint
rules apply and it is written in the audit log.

**Reprints.** A second print of an invoice looks like the original (before release
1.3.0 it said **DUPLICATE / REPRINT**). A credit note still says it. Within 15 minutes of the sale
the first print can be repeated; after that a reprint needs the reprint permission, or a manager's
approval. Every reprint is written in the audit log. A voided invoice says **VOIDED INVOICE**.

**Good to know.**

- The invoice keeps the customer's name, address, phone and GSTIN as they were when the sale was
  made, so a reprint matches the first print even if you change the customer later. Invoices made
  before Release 1.2.1 show the customer's current details. Statements and receipts always show the
  current details.
- A failed print never loses a sale or a return: the screen says what went wrong and you can print
  again.
- Check the first pages on your own printer. Printers differ in their margins and page breaks.
- A GST practitioner should confirm the invoice wording, the copy names and the tax lines before you
  rely on them.

## 13. If you forget your password (Release 1.2.1)

StorePro runs on your own computer, often without internet, so it cannot email you a link. It uses a
**recovery key** instead.

**Make your recovery key now (administrators).** In a new store, setup shows your first key right
after **Finish setup**: write it down before you click **I have saved it, open StorePro**. For an
existing store, do this while you still remember your password.

1. Click your name at the top right, then **Recovery key**. (If you have no key yet, a yellow
   reminder at the top of the screen has the same button.)
2. Type your password.
3. StorePro shows a key of 24 letters and numbers, like `7KQM-2XWD-…`. **Write it on paper** and keep
   it somewhere private, away from the computer. Click **I have saved it**.

StorePro cannot show the key again, because it keeps only a scrambled copy. If you lose the paper,
make a new key the same way. A new key stops the old one from working.

**If you forgot your password.**

- _You are an administrator:_ on the sign-in screen click **Forgot your password?**. Type your
  username, your recovery key and a new password (twice). Dashes and spaces in the key do not
  matter. Then sign in with the new password.
- _You are a cashier, manager or inventory operator:_ ask an administrator. They open **Users**,
  choose **Reset password** for you, and give you a temporary password that you change when you
  sign in.

Good to know:

- A recovery key works **once**. After you use it, make a new one (the reminder will ask you to).
- After a few wrong tries StorePro makes you wait. It says the same thing whether the username or
  the key was wrong.
- Anyone who has your recovery key and your username can choose a new password for your account.
  Keep the paper private.
- If you lose the key **and** forget the password, restore a backup made while you still knew the
  password (see the backup guide), or contact support. This is why every administrator should make
  a key.

## Common questions

**A scanner types the number but nothing happens.** Check that the scan ends with **Enter**. The box
works the same as for barcodes.

**StorePro says a serial number is already in StorePro.** The message names the device and where it is
(in stock, sold, faulty, or written off). A device that was written off keeps its number reserved. If the
number was mistyped when it came in, correct it (section 7).

**The warranty looks wrong.** The end date is worked out from the sale date and the months saved on that
sale. Changing the product's warranty later does not change devices already sold. If the months on the sale
were wrong, ask the owner.

**I switched Electronics off.** Billing goes back to the way it was. The devices and their history are
kept, and come back when you switch it on again.

**Warranty claims** (writing down a claim and how it ended) are in Release 1.2.2: see the last section of this guide. In 1.2 the lookup shows the history and warranty only.

## Release 1.2.2: claims, devices back to the supplier, and A4 for every store

**Warranty claims.** Open a claim from a device's page in **Stock → Serial numbers**. Write what the
problem is. Any user who can sell may open a claim. A manager sends the device to the service centre,
records it repaired, replaced or rejected, and hands it back. When the service centre gives a new device,
type its serial number: the new device keeps the old end date of the warranty, and your stock does not
change. A claim on a device whose warranty has ended needs a manager and a reason. A claim slip can be
printed on a receipt printer or on A4. The open-claims report shows the claims still open, by age and by
product.

**Sending devices back to the supplier.** In **Buy → Suppliers**, choose **Returns and credit notes**, then
**Send goods back**. For an item that has serial numbers you tick the devices that are going back, from the
bill they came in on. A device that is in stock lowers your stock by one. A **faulty** device (one a
customer brought back) goes back too, and your stock does not change, because it was never counted. A device
that came in as opening stock or a stock adjustment has no supplier bill: record a **supplier credit note**
for it instead. The return's **Details** list the devices, and **Reverse** puts each one back as it was.
**Reports → Devices in stock** has a new choice, **With supplier (sent back)**.

**A4 bills for every store.** The **Invoice printer (A4)** card in **Settings** is now shown to every store,
not only electronics stores. A store that does not switch it on sees nothing new.
