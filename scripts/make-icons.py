"""Draw the Qiming app icon: 东方既白 with the morning star.

    python scripts/make-icons.py     # rewrites apps/desktop/src-tauri/icons/*.png and icon.ico

Needs Pillow. One 256-unit design, drawn at 6x and downsampled. The SVG next to the icons
(icon.svg) is the same drawing in vector form, kept for reference and for web use.

东有启明 (Shi Jing): a dawn sky in a rounded tile, ink blue at the top thinning into warm amber at
the eastern horizon, and the morning star above a ridge in which a 门 (gate) stands open — 启 is
户 (door) plus 口, "open the door and the light comes in", so the first light pours through the
gap. That gap is the one piece of semantics the drawing carries: it needs no glow or motion to
read as 启 / start, because the two posts and the light between them are a door, not a torn edge.
"""

from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

ICONS = Path(__file__).resolve().parent.parent / "apps" / "desktop" / "src-tauri" / "icons"
BASE = 256
SS = 6
S = BASE * SS

# Design units on the 256 grid.
TILE = (6, 6, 250, 250, 56)  # rounded tile: the icon fills a squircle, not a bare silhouette
STAR = (168, 74, 29)  # cx, cy, radius of the morning star, in the east (right)
HORIZON = ((4, 166), (126, 218), (252, 194))  # quadratic bezier: left high (west), falling east
GATE = (158, 30)  # the 门 in the ridge: centre x, half-width of the opening

# The sky: ink blue at the top, warm amber where the day breaks in the east.
SKY = [
    (0.0, "#0a1a30"),
    (0.24, "#122f4e"),
    (0.44, "#1e4569"),
    (0.58, "#3d6484"),
    (0.68, "#a8785f"),
    (0.76, "#e2a86a"),
    (0.86, "#f6cd8f"),
    (1.0, "#fde9c6"),
]

INK = "#13253c"  # the ridge: deep indigo, reads on dark backgrounds
WARM = "#ffe9bd"  # the first light behind the star

# The flat cut for 16–48px: one dark field and one warm field, both stronger than the gradients.
SKY_FLAT = [
    (0.0, "#102544"),
    (0.5, "#1c3c5e"),
    (0.62, "#3c5f7d"),
    (0.66, "#e5a55f"),
    (0.78, "#f8d79c"),
    (1.0, "#fde9c6"),
]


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


def bezier(p0, p1, p2, steps: int) -> list[tuple[float, float]]:
    points = []
    for i in range(steps + 1):
        t = i / steps
        x = (1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0]
        y = (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1]
        points.append((x, y))
    return points


def radial_glow(size: int, cx: float, cy: float, radius: float, peak: float, color: str) -> Image.Image:
    """Soft glow computed at design resolution and scaled up; alpha falls off quadratically."""
    img = Image.new("RGBA", (BASE, BASE), (0, 0, 0, 0))
    pixels = img.load()
    for y in range(BASE):
        for x in range(BASE):
            d = math.hypot(x - cx, y - cy) / radius
            if d < 1.0:
                alpha = peak * (1.0 - d) ** 2
                pixels[x, y] = rgba(color, alpha)
    return img.resize((size, size), Image.BICUBIC)


def star_polygon(cx: float, cy: float, radius: float) -> list[tuple[float, float]]:
    """A clean four-point star: four tips, the sides pulled in towards the centre."""
    points: list[tuple[float, float]] = []
    tips = [(cx, cy - radius), (cx + radius, cy), (cx, cy + radius), (cx - radius, cy)]
    for i in range(4):
        a, b = tips[i], tips[(i + 1) % 4]
        pull = ((a[0] + b[0]) / 2 * 0.36 + cx * 0.64, (a[1] + b[1]) / 2 * 0.36 + cy * 0.64)
        points += bezier(a, pull, b, 24)
    return points


def horizon_y(curve) -> list[float]:
    """A ridge line as y(x) for every design column: y is the height of the horizon."""
    points = bezier(*curve, 512)
    ys = [0.0] * (BASE + 1)
    for i in range(len(points) - 1):
        (x0, y0), (x1, y1) = points[i], points[i + 1]
        for x in range(int(x0), min(BASE, int(x1)) + 1):
            k = 0.0 if x1 == x0 else (x - x0) / (x1 - x0)
            ys[x] = y0 + (y1 - y0) * k
    ys[BASE] = points[-1][1]
    # A curve that starts after column 0 or stops short of the right edge continues flat.
    first = next(i for i, y in enumerate(ys) if y > 0.0)
    for x in range(0, first):
        ys[x] = ys[first]
    last = max(i for i, y in enumerate(ys) if y > 0.0)
    for x in range(last + 1, BASE + 1):
        ys[x] = ys[last]
    return ys


def draw_icon(simplified: bool = False) -> Image.Image:
    """The full icon, or the flat simplified cut for the 16–48px slots.

    The simplified cut drops the glow, the doorway and the gradient wash: two flat fields (deep
    sky, warm star) plus the plain ridge arc read at tiny sizes where a glow only turns to haze
    and a door frame turns into a smudge.
    """
    x0, y0, x1, y1, radius = TILE
    tile_mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(tile_mask).rounded_rectangle(
        [x0 * SS, y0 * SS, x1 * SS, y1 * SS], radius=radius * SS, fill=255
    )

    ys = horizon_y(HORIZON)
    if simplified:
        # Two flat fields: the night ink above, the first light below it, both stronger.
        sky = vertical_gradient(SKY_FLAT, S)
    else:
        sky = vertical_gradient(SKY, S)
        # First light: a warm wash hugging the ridge line, falling off upward. The east end (the
        # right) is the brightest, where the day breaks; the west keeps more ink.
        light = Image.new("RGBA", (BASE, BASE), (0, 0, 0, 0))
        pixels = light.load()
        for x in range(BASE):
            horizon = ys[x]
            depth = (x / BASE) * 0.45 + 0.55  # 0.55 west .. 1.0 east
            for y in range(0, min(BASE, int(horizon) + 1)):
                d = horizon - y
                alpha = 0.66 * depth * math.exp(-d / 34.0)
                if alpha > 0.004:
                    pixels[x, y] = rgba(WARM, alpha)
        light = light.resize((S, S), Image.BICUBIC)
        sky = Image.alpha_composite(sky, light)

    # The morning star: a plain four-point star, no shape tricks and no marks that only mean
    # something to the eye of someone who already knows the product. The glow is kept weak so the
    # star reads as a solid shape rather than a soft blob on dark backgrounds.
    if not simplified:
        sky = Image.alpha_composite(sky, radial_glow(S, STAR[0], STAR[1], 40, 0.26, WARM))
    star_layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    star_draw = ImageDraw.Draw(star_layer)
    star_draw.polygon(star_polygon(STAR[0] * SS, STAR[1] * SS, STAR[2] * SS), fill=rgba("#fffaf0"))
    core = 7.5 * SS
    star_draw.ellipse(
        [STAR[0] * SS - core, STAR[1] * SS - core, STAR[0] * SS + core, STAR[1] * SS + core],
        fill=rgba("#ffffff"),
    )
    sky = Image.alpha_composite(sky, star_layer)

    # The 门: a door frame standing in the ridge — two equal posts and a lintel, with the opening
    # between them showing the light. 启 is 户 (door) plus 口: an open door is the character's own
    # picture, and it reads at any size as "opening / start" without needing motion or a caption.
    gate_cx, half = GATE
    gate_left, gate_right = gate_cx - half, gate_cx + half
    post = 7  # both posts and the lintel are the same thickness
    gate_top = ys[gate_cx] - 10  # the lintel stands a little above the ridge line
    gate_bottom = ys[gate_cx] + 32  # the opening ends inside the ridge, with ink below it
    opening_left, opening_right = gate_left + post, gate_right - post

    # The light in the doorway: the sky behind is already warm there; lift it so the opening glows
    # from within, brightest at its top edge.
    if not simplified:
        doorway = Image.new("RGBA", (BASE, BASE), (0, 0, 0, 0))
        for y in range(int(gate_top), int(gate_bottom) + 1):
            k = (y - gate_top) / max(1.0, gate_bottom - gate_top)  # 0 top .. 1 sill
            alpha = 0.5 * (1.0 - k) ** 1.4
            for x in range(int(opening_left), int(opening_right) + 1):
                doorway.putpixel((x, y), rgba(WARM, alpha))
        sky = Image.alpha_composite(sky, doorway.resize((S, S), Image.BICUBIC))

    # The ridge: a deep indigo wash; the door frame is cut from it so its edges stay crisp.
    arc = [(x * SS, ys[x] * SS) for x in range(0, BASE + 1)]
    ridge = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ridge_draw = ImageDraw.Draw(ridge)
    ridge_draw.polygon([(0, S)] + arc + [(S, S)], fill=rgba(INK))
    ridge_draw.line(arc, fill=rgba(INK), width=2 * SS, joint="curve")
    if not simplified:
        # The opening: a straight-sided gap, one post's width inside each frame edge.
        ridge_draw.rectangle(
            [opening_left * SS, gate_top * SS, opening_right * SS, gate_bottom * SS],
            fill=(0, 0, 0, 0),
        )
        # While the ridge is cut, the lintel would vanish with the opening; the posts below it and
        # the lintel itself are drawn back as solid bars.
        ridge_draw.rectangle(
            [gate_left * SS, gate_top * SS, (gate_left + post) * SS, gate_bottom * SS], fill=rgba(INK)
        )
        ridge_draw.rectangle(
            [(gate_right - post) * SS, gate_top * SS, gate_right * SS, gate_bottom * SS], fill=rgba(INK)
        )
        ridge_draw.rectangle(
            [gate_left * SS, gate_top * SS, gate_right * SS, (gate_top + post) * SS], fill=rgba(INK)
        )
    sky = Image.alpha_composite(sky, ridge)

    sky.putalpha(ImageChops.multiply(sky.getchannel("A"), tile_mask))
    # A faint rim just inside the tile edge keeps the dark ridge from sinking into a dark taskbar.
    if not simplified:
        rim = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        ImageDraw.Draw(rim).rounded_rectangle(
            [x0 * SS + 1.5 * SS, y0 * SS + 1.5 * SS, x1 * SS - 1.5 * SS, y1 * SS - 1.5 * SS],
            radius=radius * SS - 1.5 * SS,
            outline=rgba("#ffffff", 0.14),
            width=2 * SS,
        )
        rim.putalpha(ImageChops.multiply(rim.getchannel("A"), tile_mask))
        sky = Image.alpha_composite(sky, rim)
    return sky.resize((BASE, BASE), Image.LANCZOS)


def main() -> None:
    icon = draw_icon()
    small = draw_icon(simplified=True)
    for size, name in [
        (32, "32x32.png"),
        (48, "48x48.png"),
        (64, "64x64.png"),
        (128, "128x128.png"),
        (256, "128x128@2x.png"),
        (256, "icon.png"),
    ]:
        source = small if size <= 48 else icon
        source.resize((size, size), Image.LANCZOS).save(ICONS / name)
    # The tiny sizes use the flat cut; 48 and up the full drawing.
    icon.save(
        ICONS / "icon.ico",
        sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
        append_images=[small.resize((s, s), Image.LANCZOS) for s in (16, 32, 48)],
    )
    print(f"wrote {ICONS}")


if __name__ == "__main__":
    main()
