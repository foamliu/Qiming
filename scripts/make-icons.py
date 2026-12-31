"""Draw the Qiming app icon: the robot head alone, on a transparent background.

    python scripts/make-icons.py     # rewrites apps/desktop/src-tauri/icons/*.png and icon.ico

Needs Pillow. One 256-unit design, drawn at 6x and downsampled. The SVG next to the icons
(icon.svg) is the same drawing in vector form, kept for reference and for web use.

No tile: the head is a filled teal silhouette with the eye pills knocked out, so whatever sits
behind it (light taskbar, dark dock, README banner) shows through the gaps.
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

ICONS = Path(__file__).resolve().parent.parent / "apps" / "desktop" / "src-tauri" / "icons"
BASE = 256
SS = 6
S = BASE * SS

# Design units (256 grid): the head, the knob on top, two round ears and two symmetric eyes.
HEAD = (54, 74, 202, 214, 46)
KNOB = (128, 74, 22)  # cx, cy, radius
EARS = ((54, 150, 26), (202, 150, 26))  # cx, cy, radius — half sunk into the head
EYES = ((86, 112, 106, 162), (150, 112, 170, 162))

INK = [(0.0, "#1f4e8c"), (1.0, "#0d2748")]  # navy, light at the top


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


def draw_icon() -> Image.Image:
    mask = Image.new("L", (S, S), 0)
    draw = ImageDraw.Draw(mask)
    x0, y0, x1, y1, radius = HEAD
    draw.rounded_rectangle([x0 * SS, y0 * SS, x1 * SS, y1 * SS], radius=radius * SS, fill=255)
    cx, cy, kr = KNOB
    draw.ellipse([(cx - kr) * SS, (cy - kr) * SS, (cx + kr) * SS, (cy + kr) * SS], fill=255)
    for ecx, ecy, er in EARS:
        draw.ellipse([(ecx - er) * SS, (ecy - er) * SS, (ecx + er) * SS, (ecy + er) * SS], fill=255)
    # The eyes are slots: knocked out, so the background shows through them.
    for ex0, ey0, ex1, ey1 in EYES:
        draw.rounded_rectangle([ex0 * SS, ey0 * SS, ex1 * SS, ey1 * SS], radius=((ey1 - ey0) / 2) * SS, fill=0)

    head = vertical_gradient(INK, S)
    head.putalpha(mask)
    return head.resize((BASE, BASE), Image.LANCZOS)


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
