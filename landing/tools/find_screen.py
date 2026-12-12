"""Finds the blank grey screen in a generated photo and prints its four corners (top-left,
top-right, bottom-right, bottom-left), or draws them on the photo when --draw is given."""
import sys
import cv2
import numpy as np


def find(path):
    im = cv2.imread(path)
    hsv = cv2.cvtColor(im, cv2.COLOR_BGR2HSV)
    grey = cv2.cvtColor(im, cv2.COLOR_BGR2GRAY).astype(np.float32)
    mean = cv2.blur(grey, (9, 9))
    var = cv2.blur(grey * grey, (9, 9)) - mean * mean
    mask = ((hsv[..., 1] < 40) & (grey > 150) & (grey < 245) & (var < 40)).astype(np.uint8) * 255
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((7, 7), np.uint8))
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((15, 15), np.uint8))
    n, lab, stats, _ = cv2.connectedComponentsWithStats(mask)
    best = None
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        if area < 6000 or w < 80 or h < 60:
            continue
        comp = (lab == i).astype(np.uint8)
        cnts, _ = cv2.findContours(comp, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        c = max(cnts, key=cv2.contourArea)
        hull = cv2.convexHull(c)
        solidity = area / max(cv2.contourArea(hull), 1)
        if solidity < 0.85:
            continue
        # the screen is the most rectangular large blob
        score = area * solidity
        if best is None or score > best[0]:
            best = (score, hull)
    if best is None:
        return None
    hull = best[1]
    peri = cv2.arcLength(hull, True)
    quad = None
    for eps in np.linspace(0.01, 0.1, 30):
        ap = cv2.approxPolyDP(hull, eps * peri, True)
        if len(ap) == 4:
            quad = ap[:, 0, :]
            break
    if quad is None:
        quad = cv2.boxPoints(cv2.minAreaRect(hull)).astype(int)
    pts = quad.astype(float)
    s = pts.sum(1)
    d = pts[:, 0] - pts[:, 1]
    tl, br = pts[s.argmin()], pts[s.argmax()]
    tr, bl = pts[d.argmax()], pts[d.argmin()]
    return [tuple(map(int, p)) for p in (tl, tr, br, bl)]


if __name__ == "__main__":
    q = find(sys.argv[1])
    print(q)
    if "--draw" in sys.argv and q:
        im = cv2.imread(sys.argv[1])
        cv2.polylines(im, [np.array(q)], True, (0, 0, 255), 3)
        cv2.imwrite(sys.argv[2], im)
