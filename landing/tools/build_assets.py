"""Builds the web images in landing/assets from the originals in assets/source and the real
screenshots in assets/screens. Run from the landing folder: python3 tools/build_assets.py
(first take the screenshots: see e2e/demo/landingScreens.seed.ts)."""
import glob
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

SRC = Path("assets/source")
OUT = Path("assets")
SHOTS = Path("assets/screens")


def remove_star(im):
    """The image generator leaves a small star at the bottom right; paint it out."""
    box = (1180, 570, 1320, 710)
    r = im.crop(box)
    m = r.filter(ImageFilter.MedianFilter(25)).filter(ImageFilter.GaussianBlur(2))
    mask = Image.new("L", r.size, 0)
    ImageDraw.Draw(mask).ellipse((8, 8, r.width - 8, r.height - 8), fill=255)
    im.paste(m, box[:2], mask.filter(ImageFilter.GaussianBlur(10)))
    return im


for name in ["receipt-hand", "barcode-scan",
             "printer-80mm", "printer-58mm", "data-safe"]:
    remove_star(Image.open(SRC / f"{name}.png").convert("RGB")).save(
        OUT / f"{name}.jpg", quality=84, optimize=True)

# Real screenshots go onto the blank laptop screens (corners found by eye, see place_screen.py).
tmp = Path(tempfile.mkdtemp())
jobs = {
    "hero": ("hero-devices", "244,154,703,121,755,451,300,520", False),
    "electronics": ("counter-electronics", "314,366,503,378,478,519,286,498", True),
    "grocery": ("counter-grocery", "342,420,497,398,540,548,374,566", True),
}
for key, (photo, quad, white) in jobs.items():
    cmd = [sys.executable, "tools/place_screen.py", str(SRC / f"{photo}.png"),
           str(SHOTS / "billing.png"), str(tmp / f"{key}.jpg"), quad]
    if white:
        cmd.append("--only-white")
    subprocess.run(cmd, check=True)
Image.open(tmp / "hero.jpg").crop((110, 50, 950, 700)).save(
    OUT / "hero-laptop.jpg", quality=88, optimize=True)
remove_star(Image.open(tmp / "electronics.jpg")).save(
    OUT / "counter-electronics-app.jpg", quality=86, optimize=True)
remove_star(Image.open(tmp / "grocery.jpg")).save(
    OUT / "counter-grocery-app.jpg", quality=86, optimize=True)

# Receipts: cut the empty space under the printed part.
for name in ["receipt-80mm", "receipt-58mm", "invoice-a4"]:
    im = Image.open(SHOTS / f"{name}.png").convert("RGB")
    bbox = ImageChops.difference(im, Image.new("RGB", im.size, (255, 255, 255))).getbbox()
    im.crop((0, 0, im.width, min(im.height, bbox[3] + 16))).save(SHOTS / f"{name}.png", optimize=True)
for f in glob.glob(str(SHOTS / "*.png")):
    Image.open(f).convert("RGB").save(f, optimize=True)
print("done")
