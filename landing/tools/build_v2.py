"""Builds the web images for landing page v2 into assets/v2.

Run from the landing folder with Pillow, NumPy and OpenCV installed:
  python3 tools/build_v2.py
Inputs: assets/v2-source/NN-name.png (the generated photos) and assets/screens/*.png (real screens).
"""
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
from find_screen import find  # noqa: E402
from place_screen import place  # noqa: E402

SRC = Path("assets/v2-source")
SCREENS = Path("assets/screens")
OUT = Path("assets/v2")
TMP = Path("assets/v2-source/_work")
OUT.mkdir(exist_ok=True)
TMP.mkdir(exist_ok=True)


def clean(path):
    """The generator leaves a small star near the bottom right corner; paint it out."""
    im = cv2.imread(str(path))
    h, w = im.shape[:2]
    mask = np.zeros((h, w), np.uint8)
    cv2.circle(mask, (w - 130, h - 129), 36, 255, -1)
    out = (TMP / path.name).with_suffix(".jpg")
    cv2.imwrite(str(out), cv2.inpaint(im, mask, 5, cv2.INPAINT_TELEA), [cv2.IMWRITE_JPEG_QUALITY, 97])
    return out


def save(im, name, width=1600, quality=78):
    im = im.convert("RGB")
    if im.width > width:
        im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
    im.save(OUT / f"{name}.webp", quality=quality, method=6)
    print(name, im.size, (OUT / f"{name}.webp").stat().st_size // 1024, "KB")


def crop_to(im, ratio, cx=0.5, cy=0.5):
    """Crops to width/height ratio, around the point (cx, cy) given as fractions."""
    w, h = im.size
    if w / h > ratio:
        nw = round(h * ratio)
        x = min(max(round(cx * w - nw / 2), 0), w - nw)
        return im.crop((x, 0, x + nw, h))
    nh = round(w / ratio)
    y = min(max(round(cy * h - nh / 2), 0), h - nh)
    return im.crop((0, y, w, y + nh))


photos = sorted(SRC.glob("[0-9][0-9]-*.png"))
cleaned = {p.stem[3:]: clean(p) for p in photos}

plain = {
    "hero-counter": (16 / 9, 0.5, 0.5, 1600),
    "scan-closeup": (4 / 3, 0.55, 0.5, 1200),
    "printer-58mm": (4 / 3, 0.55, 0.5, 1000),
    "printer-80mm": (4 / 3, 0.4, 0.5, 1000),
    "a4-invoice-desk": (4 / 3, 0.4, 0.5, 1000),
    "receipt-hand": (4 / 5, 0.5, 0.5, 900),
    "shop-owner-portrait": (4 / 5, 0.52, 0.5, 900),
    "shop-owner-electronics": (4 / 5, 0.55, 0.5, 900),
    "data-safe": (4 / 3, 0.55, 0.5, 1100),
    "support-team": (4 / 3, 0.5, 0.5, 1100),
    "shelf-stock": (4 / 3, 0.6, 0.5, 1000),
    "shop-front": (21 / 9, 0.6, 0.5, 1800),
    "warranty-counter": (4 / 3, 0.35, 0.5, 1100),
    "phone-imei-box": (4 / 3, 0.5, 0.5, 1000),
}
for name, (ratio, cx, cy, width) in plain.items():
    save(crop_to(Image.open(cleaned[name]), ratio, cx, cy), name, width)

dash = Image.open(SCREENS / "dash-top.png").convert("RGB")
dash.crop((0, 0, 1600, 1000)).save(TMP / "dash-crop.png")
jobs = {
    "hero-laptop": ("laptop-blank-front", SCREENS / "billing.png", (16 / 10, 0.5, 0.55, 1500)),
    "reports-laptop": ("laptop-blank-angle", TMP / "dash-crop.png", (16 / 10, 0.6, 0.5, 1400)),
    "gst-monitor": ("monitor-blank", SCREENS / "reports-gst.png", (16 / 10, 0.5, 0.5, 1400)),
    "electronics-counter": ("hero-counter-electronics", SCREENS / "devices.png", (16 / 9, 0.5, 0.5, 1600)),
    "og-image": ("og-image", SCREENS / "billing.png", (1200 / 630, 0.5, 0.5, 1200)),
}
for out_name, (photo, shot, (ratio, cx, cy, width)) in jobs.items():
    quad = find(str(cleaned[photo]))
    if quad is None:
        print("no screen found in", photo)
        continue
    tmp = TMP / f"{out_name}.jpg"
    place(str(cleaned[photo]), str(shot), quad, str(tmp))
    save(crop_to(Image.open(tmp), ratio, cx, cy), out_name, width, 82)

logo = Image.open(SRC / "21-logo-mark.png").convert("RGB")
w, h = logo.size
third = logo.crop((int(w * 0.66), int(h * 0.12), int(w * 0.98), int(h * 0.88)))
bbox = Image.eval(third.convert("L"), lambda v: 255 if v < 240 else 0).getbbox()
third = third.crop(bbox)
third.save(OUT / "logo-mark.png")
print("logo", third.size)
