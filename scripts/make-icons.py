"""Draw the Qiming app icon: a celadon robot head with the morning star on its antenna.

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

# Design units (256 grid): the tile, the head, its ears, the face and the antenna.
TILE = (6, 6, 250, 250, 58)
HEAD = (48, 78, 208, 200, 46)
HEAD_SIDES = ((28, 118, 50, 156, 11), (206, 118, 228, 156, 11))
EYES = ((100, 140), (156, 140))
EYE_R = 15
BLUSH = ((74, 162), (182, 162))
MOUTH = ((112, 163), (128, 178), (144, 163))
STEM = ((128, 60), (128, 90))
STAR = (128, 40, 20)  # cx, cy, radius

INK = "#10332E"  # eyes and mouth
CELADON = [(0.0, "#C4E3DA"), (0.55, "#7FB8B0"), (1.0, "#3F7F79")]
CHIP = [(0.0, "#17362F"), (1.0, "#0A1B19")]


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


def rounded_mask(box: tuple[int, int, int, int, int]) -> Image.Image:
    """A 255 alpha mask for a rounded rectangle given in design units."""
    x0, y0, x1, y1, radius = box
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [x0 * SS, y0 * SS, x1 * SS, y1 * SS], radius=radius * SS, fill=255
    )
    return mask


def four_point_star(cx: float, cy: float, radius: float, pinch: float = 0.16, steps: int = 40) -> list[tuple[float, float]]:
    """A warm, slightly plump star: four tips joined by curves pulled towards the centre."""
    tips = [(cx, cy - radius), (cx + radius, cy), (cx, cy + radius), (cx - radius, cy)]
    points = []
    for i in range(4):
        p0 = tips[i]
        p2 = tips[(i + 1) % 4]
        ctrl = (cx + (p0[0] + p2[0] - 2 * cx) * pinch, cy + (p0[1] + p2[1] - 2 * cy) * pinch)
        points += bezier(p0, ctrl, p2, steps)
    return points


def draw_icon() -> Image.Image:
    # Deep teal chip: reads on a light taskbar and on a dark one.
    canvas = vertical_gradient(CHIP, S)
    canvas.putalpha(rounded_mask(TILE))

    # Ears first, then the stem, so the head sits on top of both.
    for side in HEAD_SIDES:
        ear_mask = Image.new("L", (S, S), 0)
        ImageDraw.Draw(ear_mask).rounded_rectangle(
            [side[0] * SS, side[1] * SS, side[2] * SS, side[3] * SS], radius=side[4] * SS, fill=255
        )
        ear = vertical_gradient(CELADON, S)
        ear.putalpha(ear_mask)
        canvas = Image.alpha_composite(canvas, ear)

    # Antenna: the morning star on a short stem above the head.
    stem = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    stem_draw = ImageDraw.Draw(stem)
    (sx0, sy0), (sx1, sy1) = STEM
    stem_draw.line([(sx0 * SS, sy0 * SS), (sx1 * SS, sy1 * SS)], fill=rgba("#A8D5CB"), width=8 * SS)
    for _, y in STEM:
        rad = 4 * SS
        stem_draw.ellipse([sx0 * SS - rad, y * SS - rad, sx0 * SS + rad, y * SS + rad], fill=rgba("#A8D5CB"))
    canvas = Image.alpha_composite(canvas, stem)
    canvas = Image.alpha_composite(canvas, radial_glow(S, STAR[0], STAR[1], 42, 0.34))
    star = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    star_draw = ImageDraw.Draw(star)
    star_draw.polygon(four_point_star(STAR[0] * SS, STAR[1] * SS, STAR[2] * SS), fill=rgba("#FFF6E0"))
    star_draw.ellipse(
        [
            (STAR[0] - 4) * SS,
            (STAR[1] - 4) * SS,
            (STAR[0] + 4) * SS,
            (STAR[1] + 4) * SS,
        ],
        fill=rgba("#FFFFFF"),
    )
    canvas = Image.alpha_composite(canvas, star)

    # The head: a celadon squircle with a soft sheen along the top edge.
    head_mask = rounded_mask(HEAD)
    head = vertical_gradient(CELADON, S)
    head.putalpha(head_mask)
    sheen = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    sheen_draw = ImageDraw.Draw(sheen)
    top = HEAD[1]
    bottom = (HEAD[1] + HEAD[3]) / 2
    for y in range(int(top * SS), int(bottom * SS)):
        t = (y - top * SS) / (bottom * SS - top * SS)
        sheen_draw.line([(0, y), (S, y)], fill=rgba("#FFFFFF", 0.18 * (1 - t) ** 1.6))
    sheen.putalpha(ImageChops.multiply(sheen.getchannel("A"), head_mask))
    head = Image.alpha_composite(head, sheen)
    canvas = Image.alpha_composite(canvas, head)

    # Face: two wide eyes with glints, warm cheeks and a small smile.
    face = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    face_draw = ImageDraw.Draw(face)
    for cx, cy in EYES:
        face_draw.ellipse(
            [(cx - EYE_R) * SS, (cy - EYE_R) * SS, (cx + EYE_R) * SS, (cy + EYE_R) * SS], fill=rgba(INK)
        )
        face_draw.ellipse(
            [(cx - 10) * SS, (cy - 11) * SS, (cx - 1) * SS, (cy - 2) * SS], fill=rgba("#FFFFFF")
        )
        face_draw.ellipse(
            [(cx + 4) * SS, (cy + 5) * SS, (cx + 9) * SS, (cy + 10) * SS], fill=rgba("#FFFFFF", 0.75)
        )
    cheeks = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    cheeks_draw = ImageDraw.Draw(cheeks)
    for cx, cy in BLUSH:
        cheeks_draw.ellipse(
            [(cx - 11) * SS, (cy - 7) * SS, (cx + 11) * SS, (cy + 7) * SS], fill=rgba("#FFA48F", 0.55)
        )
    face = Image.alpha_composite(face, cheeks)

    mouth = bezier(
        (MOUTH[0][0] * SS, MOUTH[0][1] * SS), (MOUTH[1][0] * SS, MOUTH[1][1] * SS), (MOUTH[2][0] * SS, MOUTH[2][1] * SS), 40
    )
    face_draw = ImageDraw.Draw(face)
    face_draw.line(mouth, fill=rgba(INK), width=7 * SS, joint="curve")
    for x, y in (mouth[0], mouth[-1]):
        rad = 3.5 * SS
        face_draw.ellipse([x - rad, y - rad, x + rad, y + rad], fill=rgba(INK))
    face.putalpha(ImageChops.multiply(face.getchannel("A"), head_mask))
    canvas = Image.alpha_composite(canvas, face)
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
