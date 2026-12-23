"""Generate crisp HiDPI PNG and multi-size Windows ICO icons for LumiFetch (拾光).
Clean 2-primitive design: symmetric optical viewfinder brackets + centered luminous amber play prism.
"""
import os
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUILD_DIR = os.path.join(ROOT, "build")
os.makedirs(BUILD_DIR, exist_ok=True)


def render_icon(size: int) -> Image.Image:
    scale = 4
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))

    pad = int(s * 0.045)
    rx = int(s * 0.24)

    # Obsidian squircle background with clean vertical depth
    bg = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    bg_px = bg.load()
    for y in range(s):
        t = y / max(s - 1, 1)
        r = int(32 * (1 - t) + 12 * t)
        g = int(36 * (1 - t) + 14 * t)
        b = int(46 * (1 - t) + 20 * t)
        for x in range(s):
            bg_px[x, y] = (r, g, b, 255)

    mask = Image.new("L", (s, s), 0)
    ImageDraw.Draw(mask).rounded_rectangle([pad, pad, s - pad, s - pad], radius=rx, fill=255)
    img.paste(bg, (0, 0), mask)

    # Centered soft amber optical glow behind prism
    glow = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    ImageDraw.Draw(glow).ellipse(
        [int(s * 0.24), int(s * 0.22), int(s * 0.80), int(s * 0.78)],
        fill=(242, 162, 39, 44),
    )
    glow = glow.filter(ImageFilter.GaussianBlur(radius=s * 0.12))
    glow_clipped = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    glow_clipped.paste(glow, (0, 0), mask)
    img = Image.alpha_composite(img, glow_clipped)

    draw = ImageDraw.Draw(img)
    rim_w = max(2, int(s * 0.023))
    draw.rounded_rectangle(
        [pad, pad, s - pad, s - pad],
        radius=rx,
        outline=(255, 255, 255, 42),
        width=rim_w,
    )

    def pt(x, y):
        return (x / 64.0 * s, y / 64.0 * s)

    def draw_corner_bracket(points, width_u, color):
        w = max(2, int(width_u / 64.0 * s))
        rad = w / 2.0
        for i in range(len(points) - 1):
            draw.line([pt(*points[i]), pt(*points[i + 1])], fill=color, width=w)
        for p in points:
            cx, cy = pt(*p)
            draw.ellipse([cx - rad, cy - rad, cx + rad, cy + rad], fill=color)

    # Primitive 1: Four symmetric optical viewfinder brackets on strict 15.5..48.5 grid
    bracket_color = (238, 241, 246, 242)
    bw = 3.5 if size >= 32 else 4.2
    draw_corner_bracket([(15.5, 24.5), (15.5, 15.5), (24.5, 15.5)], bw, bracket_color)
    draw_corner_bracket([(39.5, 15.5), (48.5, 15.5), (48.5, 24.5)], bw, bracket_color)
    draw_corner_bracket([(15.5, 39.5), (15.5, 48.5), (24.5, 48.5)], bw, bracket_color)
    draw_corner_bracket([(48.5, 39.5), (48.5, 48.5), (39.5, 48.5)], bw, bracket_color)

    # Primitive 2: Centered luminous amber play prism (zero overlap with brackets)
    poly_mask = Image.new("L", (s, s), 0)
    pdraw = ImageDraw.Draw(poly_mask)
    tri = [pt(27.0, 23.0), pt(42.5, 32.0), pt(27.0, 41.0)]
    pdraw.polygon(tri, fill=255)
    cr = s * 0.028
    for vx, vy in tri:
        pdraw.ellipse([vx - cr, vy - cr, vx + cr, vy + cr], fill=255)
    pdraw.line([tri[0], tri[1], tri[2], tri[0]], fill=255, width=int(cr * 2))

    amber = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    apx = amber.load()
    for y in range(s):
        t = max(0.0, min(1.0, (y - s * 0.30) / (s * 0.40)))
        r = int(255 * (1 - t) + 217 * t)
        g = int(212 * (1 - t) + 120 * t)
        b = int(112 * (1 - t) + 8 * t)
        for x in range(s):
            apx[x, y] = (r, g, b, 255)
    amber_layer = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    amber_layer.paste(amber, (0, 0), poly_mask)
    img = Image.alpha_composite(img, amber_layer)

    return img.resize((size, size), Image.Resampling.LANCZOS)


def main():
    render_icon(512).save(os.path.join(BUILD_DIR, "icon.png"), "PNG")
    render_icon(32).save(os.path.join(BUILD_DIR, "tray-icon.png"), "PNG")
    ico_sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    ico_imgs = [render_icon(w) for w, _ in ico_sizes]
    ico_imgs[-1].save(
        os.path.join(BUILD_DIR, "icon.ico"),
        format="ICO",
        sizes=ico_sizes,
        append_images=ico_imgs[:-1],
    )
    print("Regenerated clean 2-primitive LumiFetch icons.")


if __name__ == "__main__":
    main()
