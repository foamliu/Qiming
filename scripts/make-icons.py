"""Draw the Qiming app icon: a celadon disc holding the morning star over a dawn arc.

    python scripts/make-icons.py     # rewrites apps/desktop/src-tauri/icons/*.png and icon.ico

Needs Pillow. One 256-unit design, drawn at 6x and downsampled. The SVG next to the icons
(icon.svg) is the same drawing in vector form, kept for reference and for web use.
"""

from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

ICONS = Path(__file__).resolve().parent.parent / "apps" / "desktop" / "src-tauri" / "icons"
BASE = 256
SS = 6
S = BASE * SS

DISC = (128, 134, 86)  # cx, cy, r in design units
STAR = (128, 106, 44)


def rgba(hex_color: str, alpha: float = 1.0) -> tuple[int, int, int, int]:
    value = hex_color.lstrip("#")
    return (int(value[0:2], 16), int(value[2:4], 16), int(value[4:6], 16), round(alpha * 255))


def vertical_gradient(stops: list[tuple[float, str]], size: int) -> Image.Image:
    """stops: (offset 0..1, hex) sorted by offset; fills a square image."""
    img = Image.new("RGBA", (size, size))
    draw = ImageDraw.Draw(img)
    for y in range(size):
        t = y / max(1, size - 1)
        for i in range(len(stops) - 1):
            t0, c0 = stops[i]
            t1, c1 = stops[i + 1]
            if t0 <= t <= t1 or i == len(stops) - 2:
                k = 0.0 if t1 == t0 else min(1.0, max(0.0, (t - t0) / (t1 - t0)))
                a, b = rgba(c0), rgba(c1)
                color = tuple(round(a[j] + (b[j] - a[j]) * k) for j in range(4))
                break
        draw.line([(0, y), (size, y)], fill=color)
    return img


def radial_glow(size: int, cx: float, cy: float, radius: float, peak: float) -> Image.Image:
    """Soft glow computed at design resolution and scaled up; alpha falls off quadratically."""
    img = Image.new("RGBA", (BASE, BASE), (0, 0, 0, 0))
    pixels = img.load()
    for y in range(BASE):
        for x in range(BASE):
            d = math.hypot(x - cx, y - cy) / radius
            if d < 1.0:
                alpha = peak * (1.0 - d) ** 2
                pixels[x, y] = rgba("#FFF6E0", alpha)
    return img.resize((size, size), Image.BICUBIC)


def bezier(p0, p1, p2, steps: int) -> list[tuple[float, float]]:
    points = []
    for i in range(steps + 1):
        t = i / steps
        x = (1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0]
        y = (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1]
        points.append((x, y))
    return points


def draw_icon() -> Image.Image:
    # Deep teal chip: reads on a light taskbar and on a dark one.
    canvas = vertical_gradient([(0.0, "#17362F"), (1.0, "#0A1B19")], S)
    chip_mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(chip_mask).rounded_rectangle([6 * SS, 6 * SS, 250 * SS, 250 * SS], radius=58 * SS, fill=255)
    canvas.putalpha(chip_mask)

    # Celadon disc with a soft sheen towards the top.
    cx, cy, r = (v * SS for v in DISC)
    disc_mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(disc_mask).ellipse([cx - r, cy - r, cx + r, cy + r], fill=255)
    disc = vertical_gradient([(0.0, "#C4E3DA"), (0.55, "#7FB8B0"), (1.0, "#3F7F79")], S)
    disc.putalpha(disc_mask)

    sheen = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    sheen_draw = ImageDraw.Draw(sheen)
    top = cy - r
    for y in range(int(top), int(cy)):
        t = (y - top) / (cy - top)
        sheen_draw.line([(0, y), (S, y)], fill=rgba("#FFFFFF", 0.16 * (1 - t) ** 1.5))
    disc = Image.alpha_composite(disc, sheen)

    # Dawn light: a warm arc near the bottom of the disc.
    inner = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    inner_draw = ImageDraw.Draw(inner)
    arc = bezier((40 * SS, 196 * SS), (128 * SS, 174 * SS), (216 * SS, 196 * SS), 80)
    inner_draw.line(arc, fill=rgba("#F2D48A", 0.6), width=5 * SS, joint="curve")
    for x, y in (arc[0], arc[-1]):
        rad = 2.5 * SS
        inner_draw.ellipse([x - rad, y - rad, x + rad, y + rad], fill=rgba("#F2D48A", 0.6))

    # Star glow, then the morning star itself (four points, pulled towards the centre).
    inner = Image.alpha_composite(inner, radial_glow(S, STAR[0], STAR[1], 64, 0.42))
    star = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    sx, sy, sr = STAR
    top_pt = (sx * SS, (sy - sr) * SS)
    right_pt = ((sx + 42) * SS, sy * SS)
    bottom_pt = (sx * SS, (sy + sr) * SS)
    left_pt = ((sx - 42) * SS, sy * SS)
    points = []
    points += bezier(top_pt, ((sx + 3) * SS, (sy - 6) * SS), right_pt, 40)
    points += bezier(right_pt, ((sx + 3) * SS, (sy + 6) * SS), bottom_pt, 40)
    points += bezier(bottom_pt, ((sx - 3) * SS, (sy + 6) * SS), left_pt, 40)
    points += bezier(left_pt, ((sx - 3) * SS, (sy - 6) * SS), top_pt, 40)
    ImageDraw.Draw(star).polygon(points, fill=rgba("#FFF6E0"))
    ImageDraw.Draw(star).ellipse(
        [sx * SS - 5 * SS, sy * SS - 5 * SS, sx * SS + 5 * SS, sy * SS + 5 * SS], fill=rgba("#FFFFFF")
    )
    inner = Image.alpha_composite(inner, star)

    disc = Image.alpha_composite(disc, inner)
    disc.putalpha(ImageChops.multiply(disc.getchannel("A"), disc_mask))
    canvas = Image.alpha_composite(canvas, disc)
    return canvas.resize((BASE, BASE), Image.LANCZOS)


def main() -> None:
    icon = draw_icon()
    for size, name in [
        (32, "32x32.png"),
        (48, "48x48.png"),
        (64, "64x64.png"),
        (128, "128x128.png"),
        (256, "128x128@2x.png"),
        (256, "icon.png"),
    ]:
        icon.resize((size, size), Image.LANCZOS).save(ICONS / name)
    icon.save(ICONS / "icon.ico", sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    print(f"wrote {ICONS}")


if __name__ == "__main__":
    main()
