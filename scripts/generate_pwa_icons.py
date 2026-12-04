#!/usr/bin/env python3
"""Generate crisp neon Yegenetics OS PWA icons using Pillow."""

from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

OUT_DIR = Path(__file__).resolve().parent.parent / "static" / "icons"


def draw_icon(size: int, maskable: bool = False) -> Image.Image:
    # Supersample 2x for clean anti-aliased lines
    ss = size * 2
    img = Image.new("RGBA", (ss, ss), (0, 0, 0, 255))
    glow = Image.new("RGBA", (ss, ss), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(glow)
    draw = ImageDraw.Draw(img)

    pad = int(ss * (0.20 if maskable else 0.10))
    cx, cy = ss // 2, ss // 2
    r = ss // 2 - pad

    # Octagonal neon circuit border
    oct_pts = []
    chamfer = int(r * 0.32)
    x0, y0 = cx - r, cy - r
    x1, y1 = cx + r, cy + r
    oct_pts = [
        (x0 + chamfer, y0),
        (x1 - chamfer, y0),
        (x1, y0 + chamfer),
        (x1, y1 - chamfer),
        (x1 - chamfer, y1),
        (x0 + chamfer, y1),
        (x0, y1 - chamfer),
        (x0, y0 + chamfer),
    ]

    cyan = (0, 240, 255, 255)
    amber = (255, 158, 0, 255)
    ice = (224, 251, 255, 255)

    # Background subtle dark radial circuit grid
    stroke_w = max(4, int(ss * 0.022))
    gdraw.polygon(oct_pts, outline=cyan, width=stroke_w * 2)
    draw.polygon(oct_pts, fill=(3, 12, 22, 255), outline=cyan, width=stroke_w)

    # Inner amber accent ring
    ir = int(r * 0.80)
    ic = int(ir * 0.30)
    ix0, iy0 = cx - ir, cy - ir
    ix1, iy1 = cx + ir, cy + ir
    inner_pts = [
        (ix0 + ic, iy0),
        (ix1 - ic, iy0),
        (ix1, iy0 + ic),
        (ix1, iy1 - ic),
        (ix1 - ic, iy1),
        (ix0 + ic, iy1),
        (ix0, iy1 - ic),
        (ix0, iy0 + ic),
    ]
    draw.polygon(inner_pts, outline=(0, 240, 255, 95), width=max(2, stroke_w // 2))

    # Stylized geometric "Y" monogram in the center
    y_w = max(8, int(ss * 0.055))
    top_y = cy - int(r * 0.45)
    mid_y = cy + int(r * 0.03)
    bot_y = cy + int(r * 0.50)
    arm_dx = int(r * 0.38)

    y_segments = [
        ((cx - arm_dx, top_y), (cx, mid_y)),
        ((cx + arm_dx, top_y), (cx, mid_y)),
        ((cx, mid_y), (cx, bot_y)),
    ]
    for p1, p2 in y_segments:
        gdraw.line([p1, p2], fill=cyan, width=int(y_w * 1.8))
        draw.line([p1, p2], fill=ice, width=y_w)

    # Terminal node dots on Y tips
    dot_r = max(5, int(y_w * 0.72))
    for px, py in [(cx - arm_dx, top_y), (cx + arm_dx, top_y), (cx, bot_y)]:
        gdraw.ellipse((px - dot_r * 2, py - dot_r * 2, px + dot_r * 2, py + dot_r * 2), fill=amber)
        draw.ellipse((px - dot_r, py - dot_r, px + dot_r, py + dot_r), fill=amber)

    glow_blurred = glow.filter(ImageFilter.GaussianBlur(radius=max(4, ss * 0.025)))
    combined = Image.alpha_composite(img, glow_blurred)
    combined = Image.alpha_composite(combined, img.convert("RGBA") if False else Image.new("RGBA", (ss, ss), (0, 0, 0, 0)))

    # Re-draw crisp monogram lines on top of glow so edges stay razor sharp
    top_draw = ImageDraw.Draw(combined)
    top_draw.polygon(oct_pts, outline=cyan, width=stroke_w)
    for p1, p2 in y_segments:
        top_draw.line([p1, p2], fill=ice, width=y_w)
    for px, py in [(cx - arm_dx, top_y), (cx + arm_dx, top_y), (cx, bot_y)]:
        top_draw.ellipse((px - dot_r, py - dot_r, px + dot_r, py + dot_r), fill=amber)

    return combined.resize((size, size), Image.Resampling.LANCZOS).convert("RGB")


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    specs = [
        ("icon-192.png", 192, False),
        ("icon-512.png", 512, False),
        ("icon-maskable-512.png", 512, True),
        ("apple-touch-icon.png", 180, False),
    ]
    for filename, sz, maskable in specs:
        dest = OUT_DIR / filename
        draw_icon(sz, maskable=maskable).save(dest, format="PNG", optimize=True)
        print(f"[icons] Wrote {dest} ({dest.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
