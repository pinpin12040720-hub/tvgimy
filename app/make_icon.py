# 劇迷 TV launcher icon: 512x512 (Tizen TV launcher) + 1920x1080 tile
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import sys, os
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "src")
F = "C:/Windows/Fonts/msjhbd.ttc"

def bg(w, h):
    im = Image.new("RGB", (w, h))
    d = ImageDraw.Draw(im)
    for y in range(h):  # deep red → near black, diagonal-ish
        t = y / h
        d.line([(0, y), (w, y)], fill=(int(150 * (1 - t) + 18 * t), int(12 * (1 - t) + 10 * t), int(24 * (1 - t) + 16 * t)))
    return im

def icon(S):
    im = bg(S, S).convert("RGBA")
    d = ImageDraw.Draw(im)
    # play triangle in a soft circle
    cx, cy, r = S * 0.5, S * 0.40, S * 0.24
    glow = Image.new("RGBA", (S, S), (0, 0, 0, 0)); g = ImageDraw.Draw(glow)
    g.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(255, 255, 255, 60)); glow = glow.filter(ImageFilter.GaussianBlur(S * 0.02))
    im.alpha_composite(glow)
    d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=(255, 255, 255, 235), width=max(4, S // 64))
    t = r * 0.55
    d.polygon([(cx - t * 0.6, cy - t), (cx - t * 0.6, cy + t), (cx + t * 1.0, cy)], fill=(255, 255, 255, 255))
    f = ImageFont.truetype(F, int(S * 0.20))
    txt = "劇迷"
    w = d.textlength(txt, font=f)
    d.text((cx - w / 2, S * 0.68), txt, font=f, fill=(255, 255, 255, 255))
    return im.convert("RGB")

icon(512).save(os.path.join(out, "icon.png"))
im = bg(1920, 1080); ic = icon(720); im.paste(ic, (600, 180)); im.save(os.path.join(out, "icon_16b9.png"))
print("ok")
