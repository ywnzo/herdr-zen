#!/usr/bin/env python3
"""Render Loading UI's animations for Herdr. Requires Pillow with WebP support."""

from pathlib import Path

from PIL import Image, ImageColor, ImageDraw


# Geometry and timing from turbostarter/loading-ui, under the bundled MIT license.
CIRCLE_TOP = (12, 8, 14.21, 8, 16, 9.79, 16, 12, 16, 14.21, 14.21, 16, 12, 16,
              9.79, 16, 8, 14.21, 8, 12, 8, 9.79, 9.79, 8, 12, 8)
INFINITY = (12, 12, 14, 8.5, 19, 8.5, 19, 12, 19, 15.5, 14, 15.5, 12, 12,
            10, 8.5, 5, 8.5, 5, 12, 5, 15.5, 10, 15.5, 12, 12)
CIRCLE_BOTTOM = (12, 16, 14.21, 16, 16, 14.21, 16, 12, 16, 9.79, 14.21, 8, 12, 8,
                 9.79, 8, 8, 9.79, 8, 12, 8, 14.21, 9.79, 16, 12, 16)
MORPH = (CIRCLE_TOP, INFINITY, CIRCLE_BOTTOM, INFINITY, CIRCLE_TOP)
PALETTES = {
    "kiln": ("#ecc79b", "#90b99f"),
    "paper": ("#9a6700", "#2f6fe4"),
    "graphite": ("#e5c07b", "#76a8ff"),
}
FPS = 60
PLAYBACK_STRETCH = 1.5
SIZE = 72
SAMPLE_SIZE = SIZE * 3


def cubic(a, b, c, d, t):
    s = 1 - t
    return s**3 * a + 3 * s**2 * t * b + 3 * s * t**2 * c + t**3 * d


def ease(progress, x1, y1, x2, y2):
    """Evaluate a CSS/SMIL cubic-bezier curve at normalized time."""
    lo, hi = 0.0, 1.0
    for _ in range(20):
        t = (lo + hi) / 2
        if cubic(0, x1, x2, 1, t) < progress:
            lo = t
        else:
            hi = t
    return cubic(0, y1, y2, 1, (lo + hi) / 2)


def working_frame(seconds, color, compact=False):
    step = seconds / 1.25
    segment = int(step)
    t = ease(step - segment, .42, 0, .58, 1)
    path = [a + (b - a) * t for a, b in zip(MORPH[segment], MORPH[segment + 1])]
    scale = SAMPLE_SIZE / 24
    points = []
    for i in range(0, len(path) - 2, 6):
        x0, y0, x1, y1, x2, y2, x3, y3 = path[i:i + 8]
        for sample in range(33):
            u = sample / 32
            points.append((scale * cubic(x0, x1, x2, x3, u), scale * cubic(y0, y1, y2, y3, u)))
    frame = Image.new("RGBA", (SAMPLE_SIZE, SAMPLE_SIZE))
    stroke = 2.9 if compact else 1.5
    ImageDraw.Draw(frame).line(points, fill=(*color, 255), width=round(stroke * scale), joint="curve")
    return frame


def ready_frame(seconds, color, compact=False):
    scale = SAMPLE_SIZE / 44
    stroke = 4.2 if compact else 2
    middle = SAMPLE_SIZE / 2
    frame = Image.new("RGBA", (SAMPLE_SIZE, SAMPLE_SIZE))
    for offset in (0, .9):
        progress = ((seconds + offset) % 1.8) / 1.8
        radius = (1 + 19 * ease(progress, .165, .84, .44, 1)) * scale
        opacity = 1 - ease(progress, .3, .61, .355, 1)
        if compact:
            # Keep the trailing ring visible when the native image is only 16 px.
            opacity **= .55
        # Pillow's stroke sits inside its bounding box. Offset by half the stroke.
        edge = radius + stroke * scale / 2
        ring = Image.new("RGBA", frame.size)
        ImageDraw.Draw(ring).ellipse((middle - edge, middle - edge, middle + edge, middle + edge),
                                    outline=(*color, round(opacity * 255)), width=round(stroke * scale))
        frame.alpha_composite(ring)
    return frame


def render(destination, frame, color, seconds, compact=False):
    rgb = ImageColor.getrgb(color)
    duration_ms = round(seconds * PLAYBACK_STRETCH * 1000)
    count = round(duration_ms * FPS / 1000)
    size = 48 if compact else SIZE
    frames = [frame(i * seconds / count, rgb, compact).resize((size, size), Image.Resampling.LANCZOS) for i in range(count)]
    durations = [round((i + 1) * duration_ms / count) - round(i * duration_ms / count) for i in range(count)]
    frames[0].save(destination, save_all=True, append_images=frames[1:], duration=durations, loop=0, lossless=True)


if __name__ == "__main__":
    output = Path(__file__).resolve().parents[1] / "mods/herdr-zen-mode/icons"
    for compact in (False, True):
        directory = output / "compact" if compact else output
        directory.mkdir(exist_ok=True)
        for palette, (working, ready) in PALETTES.items():
            render(directory / f"working-{palette}.webp", working_frame, working, 5, compact)
            render(directory / f"ready-{palette}.webp", ready_frame, ready, 1.8, compact)
