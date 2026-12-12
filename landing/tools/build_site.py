"""Builds the landing site into landing/site (index, download, help, privacy, terms).
Run from the landing folder: python3 tools/build_site.py"""
import shutil
from pathlib import Path

OUT = Path("site")
A = "assets/v2/"
PHONE = "88836 66063"
TEL = "+918883666063"
WA = "https://wa.me/918883666063?text=" + "Hello%2C%20I%20want%20to%20know%20more%20about%20StorePro."

DL_BTN = ('<a class="btn {cls}" href="download.html" data-dl="page" '
          'data-phone-text="Send me the link on WhatsApp">Download free trial</a>')


def dl(cls="btn-primary", extra=""):
    return DL_BTN.format(cls=cls)


def head(title, desc, page, canonical):
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<meta name="description" content="{desc}">
<link rel="canonical" href="https://licence.deepwebstudio.dev/{canonical}">
<meta property="og:type" content="website">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{desc}">
<meta property="og:image" content="https://licence.deepwebstudio.dev/{A}og-image.webp">
<meta name="theme-color" content="#0f1e3d">
<link rel="icon" href="{A}logo-mark.png">
<link rel="stylesheet" href="site.css">
</head>
<body>
<a class="skip" href="#main">Skip to the content</a>
<header class="bar">
  <div class="wrap">
    <a class="brand" href="index.html"><img src="{A}logo-mark.png" alt="" width="30" height="36">StorePro</a>
    <nav aria-label="Main">
      <a href="index.html#product">Product</a>
      <a href="index.html#electronics">Electronics</a>
      <a href="index.html#gst">GST</a>
      <a href="index.html#pricing">Pricing</a>
      <a href="help.html">Help</a>
    </nav>
    <div class="push">
      <a class="tel" href="tel:{TEL}">{PHONE}</a>
      {dl("btn-primary btn-small")}
    </div>
  </div>
</header>
<main id="main">
"""


def foot():
    return f"""</main>
<footer>
  <div class="wrap">
    <div>
      <b>StorePro</b>
      Billing software for grocery and electronics shops.<br>
      A product of Deep Web Studio.<br><br>
      Latest version <span data-version>1.2.2</span> for Windows 10 and 11.
    </div>
    <div><b>Product</b>
      <a href="index.html#product">What it does</a>
      <a href="index.html#electronics">Electronics</a>
      <a href="index.html#gst">GST for your accountant</a>
      <a href="index.html#faq">Questions</a>
    </div>
    <div><b>Get started</b>
      <a href="download.html">Download free trial</a>
      <a href="help.html">Install and activation help</a>
      <a href="index.html#pricing">Pricing</a>
    </div>
    <div><b>Talk to us</b>
      <a href="tel:{TEL}">{PHONE}</a>
      <a href="{WA}">WhatsApp</a>
      <a href="privacy.html">Privacy</a>
      <a href="terms.html">Terms</a>
    </div>
    <p class="legal">&copy; 2026 Deep Web Studio. StorePro keeps your sales, customers and stock on your own computer.</p>
  </div>
</footer>
<div class="sticky-cta">
  {dl("btn-primary")}
  <a class="btn btn-ghost" href="tel:{TEL}">Call</a>
</div>
<script src="site.js" defer></script>
</body>
</html>
"""


def img(name, alt, w, h, cls="", lazy=True, ext="webp"):
    c = f' class="{cls}"' if cls else ""
    l = ' loading="lazy" decoding="async"' if lazy else ""
    return f'<img{c} src="{A}{name}.{ext}" alt="{alt}" width="{w}" height="{h}"{l}>'


def shot(name, alt):
    return f'<div class="frame"><img src="{A}screens/{name}.webp" alt="{alt}" width="1440" height="900" loading="lazy" decoding="async"></div>'


TABS = [
    ("billing", "Billing", "Scan a barcode or type a code. The item is on the bill.",
     ["Hold a bill, serve the next customer, come back.", "Cash, UPI, card or credit, even split on one bill.",
      "GST is worked out on every bill, line by line."], "billing",
     "The StorePro billing screen with several items on a bill"),
    ("stock", "Stock", "Know what is on the shelf, kg by kg or piece by piece.",
     ["A warning when an item runs low, before it runs out.", "Purchases and returns update stock for you.",
      "Count stock and fix mistakes with a reason on record."], "stock",
     "The StorePro stock screen listing items and quantities"),
    ("devices", "Phones and warranty", "Scan the IMEI when you sell. Find it again in seconds.",
     ["Type any IMEI later and see who bought it and when.", "Warranty end date is printed on the invoice.",
      "Open a warranty claim from the same screen."], "devices",
     "The StorePro device screen showing a phone found by IMEI"),
    ("sales", "Sales", "Every bill of the day in one list.",
     ["Reprint a bill, or cancel it with a reason.", "Every change is recorded and cannot be hidden.",
      "Find a bill by number, customer or date."], "sales",
     "The StorePro sales list for a day"),
    ("reports", "Reports", "See how the shop is doing, and compare with the last period.",
     ["Charts for sales by day and hour, how customers paid and best sellers.",
      "Profit, expenses, stock, returns and who owes you money.", "Every figure is explained on the page."], "reports",
     "The StorePro reports overview with sales charts"),
    ("gst", "GST", "One Excel file of GST data for your accountant.",
     ["Pick the dates and press Export to Excel.", "Sales, credit notes, HSN summary, documents issued and purchases.",
      "It prepares the data. Your accountant files the return."], "gst",
     "The StorePro GST report with the Export to Excel button"),
]


def tabs_html():
    btns, panels = [], []
    for i, (key, label, h, pts, scr, alt) in enumerate(TABS):
        sel = "true" if i == 0 else "false"
        btns.append(f'<button role="tab" id="tab-{key}" aria-selected="{sel}" aria-controls="panel-{key}" tabindex="{0 if i == 0 else -1}">{label}</button>')
        lis = "".join(f"<li>{p}</li>" for p in pts)
        hid = "" if i == 0 else " hidden"
        panels.append(f'<div class="tab-panel" role="tabpanel" id="panel-{key}" aria-labelledby="tab-{key}"{hid}>'
                      f'<div><h3>{h}</h3><ul>{lis}</ul></div>{shot(scr, alt)}</div>')
    return ('<div class="tabs"><div class="tab-list" role="tablist" aria-label="What StorePro does">'
            + "".join(btns) + "</div>" + "".join(panels) + "</div>")


FAQ = [
    ("Does StorePro need internet?", "No. You need it once, to start your free trial. After that, billing and everything else work without it. When the internet is on, StorePro checks your licence quietly now and then."),
    ("What happens after 15 days?", f"StorePro asks you to contact Deep Web Studio on {PHONE}. Your data is not deleted. It stays on your computer, and billing starts again as soon as you have a licence."),
    ("Is my data safe?", "Your sales, customers and stock stay on your own computer. We never receive them. You can back them up to a pen drive with one click, and every change is recorded."),
    ("Which computer do I need?", "Any Windows 10 or Windows 11 computer. It does not need to be new. StorePro does not run on Mac, phones or tablets yet."),
    ("Which printers and scanners work?", "58 mm and 80 mm thermal receipt printers, and any normal A4 printer for a full GST tax invoice. Barcode scanners that act like a keyboard work without setup."),
    ("Is the GST right?", "GST is worked out on every bill and shown as CGST and SGST. The GST report gives your accountant an Excel file of the data. StorePro does not file your return for you."),
    ("Can my staff use it?", "Yes. You give each person their own login and decide what they can see. A cashier sees only what a cashier needs, and most staff learn it in a day."),
    ("I use another billing program. Can I move?", "You can import your items from a file. Tell us what you use and we will help you move."),
    ("Windows says it protected my PC. Is StorePro safe?", "Windows shows this for new programs that are not yet widely used. Choose More info, then Run anyway. The help page shows the steps with pictures."),
    ("How do I get a licence after the trial?", f"Call or WhatsApp us on {PHONE}. We will set up your licence. If your computer has no internet, we give you an activation code to type in."),
]


def faq_html():
    return '<div class="faq">' + "".join(f"<details><summary>{q}</summary><p>{a}</p></details>" for q, a in FAQ) + "</div>"


def index():
    p = head("StorePro: GST billing software for grocery and electronics shops",
             "Make GST bills in seconds, keep stock right, and track every phone by IMEI and warranty. Works without internet. Free for 15 days.",
             "index", "")
    p += f"""
<div class="hero">
  <div class="wrap">
    <div>
      <p class="eyebrow">Billing software for shops in India</p>
      <h1>Bill in seconds. Know your stock. Keep your GST right.</h1>
      <p class="sub">StorePro is billing software for grocery and electronics shops. It works without internet, and your data stays on your own computer.</p>
      <div class="actions">
        {dl("btn-light")}
        <a class="btn btn-ghost" href="{WA}">Talk on WhatsApp</a>
      </div>
      <p class="fine">Free for 15 days &middot; Windows 10 and 11 &middot; No card needed</p>
    </div>
    <figure>{img("hero-laptop", "StorePro billing screen on a laptop at a shop counter", 1229, 768, lazy=False)}</figure>
  </div>
</div>

<div class="facts">
  <div class="wrap">
    <div class="fact"><b>15</b><span>days free, with everything included</span></div>
    <div class="fact"><b>58 / 80 / A4</b><span>mm receipts and full tax invoices</span></div>
    <div class="fact"><b>0</b><span>internet needed to make a bill</span></div>
    <div class="fact"><b>1</b><span>computer holds all your data</span></div>
  </div>
</div>

<section class="counter" aria-label="At the counter">
  <div class="wrap">
    {img("scan-closeup", "A hand scanning a packet of tea at a shop counter", 1024, 768)}
    <div class="text">
      <p class="eyebrow">At the counter</p>
      <h2>Scan. Bill. Next customer.</h2>
      <p>Your staff learn it in a day. The screen shows only what a cashier needs. Barcode scanners work like a keyboard, so they just work. Every step has a keyboard shortcut, so the mouse is optional.</p>
      <div class="actions" style="margin-top:28px">{dl("btn-light")}</div>
    </div>
  </div>
</section>

<section id="product">
  <div class="wrap">
    <h2>Everything you do in a day, in one program.</h2>
    <p class="lead">From the first bill in the morning to the sales report at night. These are the real screens, with sample shop data.</p>
    {tabs_html()}
  </div>
</section>

<section class="dark electronics" id="electronics">
  <div class="wrap split">
    <div>
      <p class="eyebrow">For phone and electronics shops</p>
      <h2>Every phone, every IMEI, every warranty.</h2>
      <p class="lead">A customer comes back with a faulty phone. You know in seconds what you sold, when, and whether it is still in warranty.</p>
      <ul class="list">
        <li>IMEI or serial number is saved on every sale.</li>
        <li>Warranty dates are printed on the invoice.</li>
        <li>Track a claim until it is repaired, replaced or rejected.</li>
        <li>Send faulty stock back to the supplier and keep the record.</li>
      </ul>
      <div class="actions" style="margin-top:32px">{dl("btn-light")}</div>
    </div>
    <div class="stack">
      {img("electronics-counter", "A phone shop counter with a laptop running StorePro", 1365, 768)}
      {shot("devices", "StorePro device search by IMEI")}
    </div>
  </div>
</section>

<section id="gst">
  <div class="wrap split">
    <div>
      <p class="eyebrow" style="color:var(--blue)">GST and your accountant</p>
      <h2>Give your accountant one Excel file at month end.</h2>
      <p class="lead">Pick the dates and press Export. You get sales to registered buyers, other sales, credit notes, HSN summaries, documents issued and the tax on your purchases, in one workbook.</p>
      <ul class="list">
        <li>CGST, SGST and tax by rate, on every bill.</li>
        <li>GST paid on purchases is kept as tax credit data.</li>
        <li>A line-by-line sales register for checking.</li>
      </ul>
      <div class="note"><b>Please note.</b> This prepares the data for your accountant. It does not file your GST return.</div>
    </div>
    {img("gst-monitor", "The StorePro GST report on a desktop monitor", 1229, 768, "photo")}
  </div>
</section>

<section class="white" id="reports">
  <div class="wrap split flip">
    {img("reports-laptop", "StorePro sales charts on a laptop", 1229, 768, "photo")}
    <div>
      <p class="eyebrow" style="color:var(--blue)">Reports you can read</p>
      <h2>See when your shop is busy, and what sells.</h2>
      <p class="lead">Sales by day and by hour, how customers paid, your best sellers, profit and expenses. Compare with the last period. Click a bar to open that day.</p>
      <ul class="list">
        <li>Who owes you money, and for how long.</li>
        <li>Stock that is running low or out.</li>
        <li>Every figure is explained on the page, not hidden.</li>
      </ul>
    </div>
  </div>
</section>

<section id="printing">
  <div class="wrap">
    <h2>Bills that look right on any paper.</h2>
    <p class="lead">The text fits the roll, sits in the middle, and carries your shop name and logo. Use a thermal receipt printer, or a normal A4 printer for a full GST tax invoice.</p>
    <div class="prints">
      <div class="print"><div class="paper">{img("screens/receipt-58", "A 58 mm receipt printed by StorePro", 320, 447)}</div>
        <div class="cap"><h3>58 mm receipt</h3><p>For small thermal printers.</p></div></div>
      <div class="print"><div class="paper">{img("screens/receipt-80", "An 80 mm receipt printed by StorePro", 420, 423)}</div>
        <div class="cap"><h3>80 mm receipt</h3><p>With room for item names and GST.</p></div></div>
      <div class="print"><div class="paper">{img("screens/invoice-a4", "An A4 GST tax invoice printed by StorePro", 794, 646)}</div>
        <div class="cap"><h3>A4 tax invoice</h3><p>HSN, CGST, SGST and amount in words. IMEI and warranty dates for phones.</p></div></div>
    </div>
  </div>
</section>

<section class="white">
  <div class="wrap split">
    {img("data-safe", "A shop computer with a pen drive plugged in", 1024, 768, "photo")}
    <div>
      <p class="eyebrow" style="color:var(--blue)">Your shop, your data</p>
      <h2>It lives on your computer, not on someone else's server.</h2>
      <div class="four">
        <div><h3>Fast, always</h3><p>Billing never waits for the internet.</p></div>
        <div><h3>Internet once</h3><p>Only to start your free trial.</p></div>
        <div><h3>One-click backup</h3><p>Save to a pen drive and restore any time.</p></div>
        <div><h3>We never see it</h3><p>Not your sales, customers or prices.</p></div>
      </div>
    </div>
  </div>
</section>

<section>
  <div class="wrap">
    <h2>Made for your kind of shop.</h2>
    <p class="lead">One core, and a module for each kind of business.</p>
    <div class="kinds">
      <div class="kind">{img("shop-owner-portrait", "A grocery shop owner at his counter", 614, 768)}
        <div><small>Available</small><h3>Grocery and retail</h3><p>Loose and packed items, barcodes, GST, suppliers and customers who buy on credit.</p></div></div>
      <div class="kind">{img("shop-owner-electronics", "A mobile phone shop owner at her counter", 614, 768)}
        <div><small>Available</small><h3>Electronics</h3><p>IMEI and serial numbers, warranty, warranty claims and returns to the supplier.</p></div></div>
    </div>
    <p class="soon"><b>Coming later:</b> Restaurant (tables, orders, kitchen printing) and Pharmacy (batches and expiry dates).</p>
  </div>
</section>

<section class="white" id="start">
  <div class="wrap">
    <h2>Start billing in three steps.</h2>
    <div class="steps">
      <div class="step"><h3>Download</h3><p>Install StorePro on a Windows computer, like any other program.</p></div>
      <div class="step"><h3>Start your free trial</h3><p>Type your shop name, phone and email. Your 15 days begin.</p></div>
      <div class="step"><h3>Add items and bill</h3><p>Add your products or import them from a file. Or open the built-in sample shop to look around first.</p></div>
    </div>
    <div class="note"><b>If Windows says it protected your PC:</b> choose <b>More info</b>, then <b>Run anyway</b>. Windows shows this for new programs. <a href="help.html#windows">See the steps with pictures.</a></div>
    <div class="actions" style="margin-top:34px">{dl("btn-primary")}</div>
  </div>
</section>

<section id="pricing">
  <div class="wrap">
    <h2>Try it free. Then talk to us.</h2>
    <div class="price-card">
      <div>
        <h3>15 days, everything included</h3>
        <p class="lead" style="margin-top:12px;font-size:18px">Use all of StorePro for 15 days. If it suits your shop, we help you choose a plan.</p>
        <div class="row">{dl("btn-primary")}<a class="btn btn-ghost" href="tel:{TEL}">Call {PHONE}</a></div>
      </div>
      <ul>
        <li>Grocery and electronics features included</li>
        <li>No card, no hidden charges</li>
        <li>Your data stays yours if you stop</li>
        <li>Help on phone and WhatsApp</li>
      </ul>
    </div>
  </div>
</section>

<section class="white">
  <div class="wrap split">
    <div>
      <p class="eyebrow" style="color:var(--blue)">Help when you need it</p>
      <h2>A real person answers the phone.</h2>
      <p class="lead">Setting up, moving your items, a printer that will not print. Call or message us and we will sort it out with you.</p>
    </div>
    <div class="contact-card">
      <p>Deep Web Studio</p>
      <a class="big" href="tel:{TEL}">{PHONE}</a>
      <div class="row" style="display:flex;flex-wrap:wrap;gap:14px;margin-top:24px">
        <a class="btn btn-primary" href="tel:{TEL}">Call us</a>
        <a class="btn btn-ghost" href="{WA}">WhatsApp</a>
      </div>
    </div>
  </div>
</section>

<section id="faq">
  <div class="wrap">
    <h2>Questions shop owners ask us.</h2>
    {faq_html()}
  </div>
</section>

<section class="final">
  <div class="wrap">
    <h2>See how fast your counter can be.</h2>
    <div class="actions">{dl("btn-light")}<a class="btn btn-ghost" href="tel:{TEL}">Call {PHONE}</a></div>
  </div>
</section>
"""
    p += foot()
    return p


def download():
    p = head("Download StorePro: free for 15 days", "Download StorePro for Windows 10 and 11. Free for 15 days, no card needed.", "download", "download.html")
    p += f"""
<div class="page-head"><div class="wrap">
  <h1>Download StorePro</h1>
  <p>Free for 15 days. Windows 10 and 11. No card needed.</p>
</div></div>
<section style="padding-top:0"><div class="wrap">
  <div class="dl-box">
    <div>
      <h2>StorePro for Windows</h2>
      <small>Version <span data-version>1.2.2</span> &middot; <span data-size>115 MB</span> &middot; 64-bit</small>
    </div>
    <a class="btn btn-primary" href="https://licence.deepwebstudio.dev/download/StorePro-Setup-1.2.2-x64.exe" data-dl="file" data-phone-text="Send me the link on WhatsApp">Download for Windows</a>
  </div>
  <div class="prose">
    <h2>Install in three steps</h2>
    <ol>
      <li>Open the file you downloaded. Choose <b>More info</b>, then <b>Run anyway</b> if Windows asks (see below).</li>
      <li>Follow the installer. It takes about a minute.</li>
      <li>Open StorePro. Type your shop name, phone and email. Your 15-day trial starts.</li>
    </ol>
    <p>You need the internet once, to start your trial. After that StorePro works without it.</p>
    <h2 id="windows">If Windows says it protected your PC</h2>
    <p>Windows shows a blue screen for programs it does not know well yet. This is normal for a new program. Choose <b>More info</b>, then <b>Run anyway</b>.</p>
    <p>Some new Windows 11 computers have <b>Smart App Control</b> switched on, which blocks programs it does not know with no way to continue. If that happens, call us on {PHONE}. We will help you install it.</p>
    <h2>What you need</h2>
    <ul>
      <li>A Windows 10 or Windows 11 computer (64-bit).</li>
      <li>Optional: a barcode scanner, and a 58 mm or 80 mm receipt printer, or a normal A4 printer.</li>
    </ul>
    <h2>On a phone?</h2>
    <p>StorePro runs on a Windows computer. Open this page on that computer, or message yourself the link and open it there.</p>
  </div>
</div></section>
"""
    p += foot()
    return p


def help_page():
    p = head("StorePro help: install, trial and activation", "How to install StorePro, start your free trial and use an activation code.", "help", "help.html")
    p += f"""
<div class="page-head"><div class="wrap">
  <h1>Help</h1>
  <p>Install, start your trial, and activate a licence. Stuck? Call or WhatsApp {PHONE}.</p>
</div></div>
<section><div class="wrap"><div class="prose">
  <h2 id="install">Install StorePro</h2>
  <ol>
    <li>Download the installer from the <a href="download.html">download page</a>.</li>
    <li>Open it. If Windows shows <b>Windows protected your PC</b>, choose <b>More info</b> and then <b>Run anyway</b>.</li>
    <li>Choose where to install, or keep the default. Finish the installer.</li>
  </ol>
  <h2 id="windows">If Windows blocks it with no button</h2>
  <p>Some new Windows 11 computers use <b>Smart App Control</b>, which blocks new programs. Call us on {PHONE} and we will help you.</p>

  <h2 id="trial">Start your 15-day trial</h2>
  <ol>
    <li>Open StorePro. On the first screen, type your shop name, your phone and your email.</li>
    <li>The computer must be online this once. StorePro asks our server and starts your 15 days.</li>
    <li>After that, StorePro works without internet. The days count down on the computer.</li>
  </ol>
  <p>You can also choose <b>Try with a sample shop</b> on the first screen to look around with ready-made items and bills.</p>

  <h2 id="activate">Activate a licence</h2>
  <h3>If the computer is online</h3>
  <p>Do nothing. After you pay, we switch your shop to a paid licence. StorePro picks it up within about 6 hours.</p>
  <h3>If the computer has no internet</h3>
  <ol>
    <li>On the lock screen choose <b>I have an activation code</b>.</li>
    <li>It shows a <b>machine code</b>. Read it to us by phone or WhatsApp.</li>
    <li>We send you an activation code. Paste it into the same screen and press Activate.</li>
  </ol>
  <p>An activation code works only on that one computer. If you reinstall Windows, the machine code changes and we make a new code for you.</p>

  <h2 id="ended">When the 15 days end</h2>
  <p>StorePro shows a message asking you to contact Deep Web Studio on {PHONE}. Your data is not deleted. It stays on your computer, and billing starts again as soon as you have a licence.</p>

  <h2 id="backup">Back up your data</h2>
  <p>Open Settings, then Backup. Choose a pen drive and press the backup button. Do this every day or week. To restore, choose the backup file in the same place.</p>

  <h2 id="contact">Talk to us</h2>
  <p>Phone or WhatsApp: <a href="tel:{TEL}">{PHONE}</a>.</p>
</div></div></section>
"""
    p += foot()
    return p


def privacy():
    p = head("Privacy: StorePro", "What StorePro and its licence server keep, and what they never receive.", "privacy", "privacy.html")
    p += f"""
<div class="page-head"><div class="wrap"><h1>Privacy</h1><p>What we keep, and what we never see.</p></div></div>
<section><div class="wrap"><div class="prose">
  <h2>What stays on your computer</h2>
  <p>Your sales, bills, customers, stock, prices, staff and reports are stored only on your own computer. StorePro does not send them to us or to anyone else.</p>
  <h2>What our licence server keeps</h2>
  <p>To give you a free trial and a licence, we keep: your shop name, phone number, email address, a code for your computer (the machine code), your licence dates, the StorePro version, and the last time StorePro checked in.</p>
  <h2>Why we keep it</h2>
  <p>To give one trial for each shop, to switch you to a paid licence, to help you when you call us, and to send you an activation code if your computer has no internet.</p>
  <h2>What we do not do</h2>
  <ul>
    <li>We do not sell your details.</li>
    <li>We do not read your business data.</li>
    <li>We do not show advertisements in StorePro.</li>
  </ul>
  <h2>This website</h2>
  <p>This website uses no advertising trackers. If we add a simple visit counter, it will not follow you across other websites.</p>
  <h2>Your choices</h2>
  <p>To see or delete the details we keep about your shop, call or WhatsApp {PHONE}.</p>
  <p style="margin-top:24px;color:var(--muted);font-size:15px">Last updated 12 December 2026.</p>
</div></div></section>
"""
    p += foot()
    return p


def terms():
    p = head("Terms: StorePro", "The terms for using StorePro and its free trial.", "terms", "terms.html")
    p += f"""
<div class="page-head"><div class="wrap"><h1>Terms</h1><p>Plain terms for the trial and the licence.</p></div></div>
<section><div class="wrap"><div class="prose">
  <h2>The free trial</h2>
  <p>You can use all of StorePro for 15 days, counted from when you start the trial. There is one trial for each shop, phone number, email address and computer. We may extend a trial.</p>
  <h2>After the trial</h2>
  <p>StorePro asks you to contact Deep Web Studio. Your data stays on your computer and is not deleted. Billing starts again when you have a licence.</p>
  <h2>Licences</h2>
  <p>A paid licence is for one computer and one shop, for the period we agree with you. We may block a licence that is copied, shared or used against these terms.</p>
  <h2>Your data and backups</h2>
  <p>Your data is on your computer, so you are responsible for backing it up. StorePro gives you a backup tool. We cannot recover data we never receive.</p>
  <h2>GST and accounts</h2>
  <p>StorePro helps you prepare bills and data. It does not file returns or give tax advice. Please have your accountant check your figures and filings.</p>
  <h2>No guarantee</h2>
  <p>We work hard to make StorePro correct and reliable, but it is provided as it is. Our responsibility is limited to the amount you paid us for the licence.</p>
  <h2>Contact</h2>
  <p>Deep Web Studio, {PHONE}.</p>
  <p style="margin-top:24px;color:var(--muted);font-size:15px">Last updated 12 December 2026. These terms are a plain-language draft: please have them checked by your lawyer before you rely on them.</p>
</div></div></section>
"""
    p += foot()
    return p


if OUT.exists():
    shutil.rmtree(OUT)
OUT.mkdir()
for name, html in [("index", index()), ("download", download()), ("help", help_page()), ("privacy", privacy()), ("terms", terms())]:
    (OUT / f"{name}.html").write_text(html, encoding="utf-8")
shutil.copy("site.css", OUT / "site.css")
shutil.copy("site.js", OUT / "site.js")
(OUT / "assets").mkdir()
shutil.copytree("assets/v2", OUT / "assets/v2")
print("built", sorted(p.name for p in OUT.iterdir()))
