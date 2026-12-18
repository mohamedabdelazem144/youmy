#!/usr/bin/env python3
"""Generates Youmy launcher icons (adaptive foreground + legacy) with PIL.
Motif: neon crescent (teal->violet) with the two dots of «ي» beneath it and
a small amber sun, on deep navy. Icons are committed under res/, so the
build does not need PIL; re-run this only to change the artwork."""
import os
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
RES = os.path.join(HERE, "res")
S = 1024  # supersample canvas

NAVY_TOP = (13, 18, 48)
NAVY_BOTTOM = (5, 8, 24)
TEAL = (34, 230, 200)
VIOLET = (124, 92, 255)
AMBER = (255, 193, 7)


def gradient(size, c1, c2, diagonal=True):
    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        for x in range(0, size, 4):
            t = ((x + y) / (2 * size)) if diagonal else (y / size)
            col = tuple(int(c1[i] + (c2[i] - c1[i]) * t) for i in range(3))
            for dx in range(4):
                if x + dx < size:
                    px[x + dx, y] = col
    return img


def motif(scale):
    """Transparent RGBA layer with the crescent + ي dots + sun, centered."""
    layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    cx, cy = S // 2, int(S * 0.46)
    r = int(S * 0.30 * scale)

    # Crescent mask: big circle minus an offset circle.
    mask = Image.new("L", (S, S), 0)
    d = ImageDraw.Draw(mask)
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=255)
    off = int(r * 0.52)
    r2 = int(r * 0.86)
    d.ellipse([cx - r2 + off, cy - r2 - int(r * 0.18),
               cx + r2 + off, cy + r2 - int(r * 0.18)], fill=0)
    grad = gradient(S, TEAL, VIOLET).convert("RGBA")
    layer.paste(grad, (0, 0), mask)

    d = ImageDraw.Draw(layer)
    # The two dots of «ي» under the crescent bowl.
    dot_r = int(S * 0.038 * scale)
    dy = cy + r + int(S * 0.085 * scale)
    gap = int(S * 0.075 * scale)
    for dx in (-gap, gap):
        d.ellipse([cx + dx - dot_r, dy - dot_r, cx + dx + dot_r, dy + dot_r],
                  fill=TEAL + (255,))
    # Small amber sun, top right.
    sx, sy, sr = cx + int(r * 0.95), cy - int(r * 0.95), int(S * 0.045 * scale)
    glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(glow).ellipse([sx - sr * 2, sy - sr * 2, sx + sr * 2, sy + sr * 2],
                                 fill=AMBER + (90,))
    layer.alpha_composite(glow.filter(ImageFilter.GaussianBlur(S // 64)))
    ImageDraw.Draw(layer).ellipse([sx - sr, sy - sr, sx + sr, sy + sr],
                                  fill=AMBER + (255,))
    return layer


def legacy_icon(round_icon=False):
    bg = gradient(S, NAVY_TOP, NAVY_BOTTOM, diagonal=False).convert("RGBA")
    # Subtle neon ring.
    ring = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    m = int(S * 0.045)
    ImageDraw.Draw(ring).ellipse([m, m, S - m, S - m],
                                 outline=TEAL + (70,), width=max(2, S // 170))
    bg.alpha_composite(ring)
    bg.alpha_composite(motif(0.92))
    if round_icon:
        mask = Image.new("L", (S, S), 0)
        ImageDraw.Draw(mask).ellipse([0, 0, S, S], fill=255)
        out = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        out.paste(bg, (0, 0), mask)
        return out
    # Rounded corners for the square legacy icon.
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, S, S], radius=int(S * 0.22), fill=255)
    out = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    out.paste(bg, (0, 0), mask)
    return out


DENSITIES = {  # density: (legacy px, adaptive foreground px)
    "mdpi": (48, 108), "hdpi": (72, 162), "xhdpi": (96, 216),
    "xxhdpi": (144, 324), "xxxhdpi": (192, 432),
}

if __name__ == "__main__":
    square, rnd, fg = legacy_icon(False), legacy_icon(True), motif(0.78)
    for density, (legacy_px, fg_px) in DENSITIES.items():
        folder = os.path.join(RES, "mipmap-" + density)
        os.makedirs(folder, exist_ok=True)
        square.resize((legacy_px, legacy_px), Image.LANCZOS).save(
            os.path.join(folder, "ic_launcher.png"))
        rnd.resize((legacy_px, legacy_px), Image.LANCZOS).save(
            os.path.join(folder, "ic_launcher_round.png"))
        fg.resize((fg_px, fg_px), Image.LANCZOS).save(
            os.path.join(folder, "ic_launcher_foreground.png"))
        print("icons:", density, legacy_px, fg_px)
