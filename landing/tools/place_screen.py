"""Put a real screenshot onto the blank screen of a photo.

usage: python3 place_screen.py photo.jpg screenshot.png out.jpg x1,y1,x2,y2,x3,y3,x4,y4
The four corners are the blank screen's top-left, top-right, bottom-right, bottom-left in the photo.
"""
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter


def coeffs(dst, src):
    """Perspective coefficients mapping dst points to src points."""
    a = []
    for (x, y), (u, v) in zip(dst, src):
        a.append([x, y, 1, 0, 0, 0, -u * x, -u * y])
        a.append([0, 0, 0, x, y, 1, -v * x, -v * y])
    b = [c for p in src for c in p]
    return np.linalg.solve(np.array(a, float), np.array(b, float))


def place(photo, shot, quad, out, only_white=False):
    base = Image.open(photo).convert("RGB")
    s = Image.open(shot).convert("RGB")
    xs = [p[0] for p in quad]
    ys = [p[1] for p in quad]
    w = max(xs) - min(xs)
    # work at 2x so the downscale is smooth
    scale = 2
    tw = int(w * scale)
    th = int(tw * s.height / s.width)
    s = s.resize((tw, th), Image.LANCZOS)
    src = [(0, 0), (tw, 0), (tw, th), (0, th)]
    layer = s.transform(
        base.size, Image.PERSPECTIVE, coeffs(quad, src), Image.BICUBIC
    )
    mask = Image.new("L", base.size, 0)
    ImageDraw.Draw(mask).polygon(quad, fill=255)
    if only_white:
        # Anything in front of the screen (a printer, a hand) is not white: leave it alone.
        grey = np.asarray(base.convert("L")).astype(int)
        sat = np.asarray(base).astype(int)
        sat = sat.max(axis=2) - sat.min(axis=2)
        keep = ((grey > 225) & (sat < 28)).astype(np.uint8) * 255
        keep = Image.fromarray(keep).filter(ImageFilter.MaxFilter(3))
        mask = Image.fromarray(np.minimum(np.asarray(mask), np.asarray(keep)))
    mask = mask.filter(ImageFilter.GaussianBlur(0.6))
    base.paste(layer, (0, 0), mask)
    base.save(out, quality=90)


if __name__ == "__main__":
    photo, shot, out, q = sys.argv[1:5]
    n = [float(v) for v in q.split(",")]
    place(
        photo, shot, [(n[0], n[1]), (n[2], n[3]), (n[4], n[5]), (n[6], n[7])], out,
        only_white="--only-white" in sys.argv,
    )
