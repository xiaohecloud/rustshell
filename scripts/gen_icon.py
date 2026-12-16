from PIL import Image, ImageDraw, ImageFont, ImageFilter
import os, math

SIZE = 512
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src-tauri", "icons")
os.makedirs(OUT, exist_ok=True)

def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))

# Vertical/diagonal gradient
img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
grad = Image.new("RGBA", (SIZE, SIZE))
gd = grad.load()
c1 = (11, 18, 32)
c2 = (17, 46, 102)
c3 = (8, 47, 73)
for y in range(SIZE):
    for x in range(SIZE):
        t = (x * 0.35 + y * 0.65) / SIZE
        if t < 0.6:
            c = lerp(c1, c2, t / 0.6)
        else:
            c = lerp(c2, c3, (t - 0.6) / 0.4)
        gd[x, y] = (c[0], c[1], c[2], 255)

mask = Image.new("L", (SIZE, SIZE), 0)
md = ImageDraw.Draw(mask)
md.rounded_rectangle((28, 28, SIZE - 28, SIZE - 28), radius=112, fill=255)
img.paste(grad, (0, 0), mask)

# soft glow in the upper-left
glow = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
gl = ImageDraw.Draw(glow)
gl.ellipse((40, 20, 330, 310), fill=(56, 189, 248, 70))
glow = glow.filter(ImageFilter.GaussianBlur(70))
glow.putalpha(Image.composite(glow.getchannel("A"), Image.new("L", (SIZE, SIZE), 0), mask))
img = Image.alpha_composite(img, glow)

d = ImageDraw.Draw(img)
# subtle inner border
d.rounded_rectangle((32, 32, SIZE - 32, SIZE - 32), radius=108, outline=(125, 211, 252, 70), width=3)

font_path = r"C:\Windows\Fonts\consolab.ttf"
if not os.path.exists(font_path):
    font_path = r"C:\Windows\Fonts\arialbd.ttf"
font = ImageFont.truetype(font_path, 240)
try:
    font2 = ImageFont.truetype(r"C:\Windows\Fonts\consolab.ttf", 240)
except Exception:
    font2 = font
# draw '>'
bbox = d.textbbox((0, 0), ">", font=font)
gw = bbox[2] - bbox[0]
gh = bbox[3] - bbox[1]
gx = 112
gy = 250 - gh / 2 - bbox[1]
d.text((gx, gy), ">", font=font, fill=(125, 211, 252, 255))
# draw '_' as crisp rounded bar
bar = (gx + gw + 26, 336, gx + gw + 26 + 128, 368)
d.rounded_rectangle(bar, radius=14, fill=(248, 250, 252, 255))

# small accent dot (online indicator)
d.ellipse((396, 92, 436, 132), fill=(52, 211, 153, 255))

img.save(os.path.join(OUT, "icon.png"))
sizes = [16, 24, 32, 48, 64, 128, 256]
base = img.resize((256, 256), Image.LANCZOS)
base.save(os.path.join(OUT, "icon.ico"), format="ICO", sizes=[(s, s) for s in sizes])
for s in (32, 128):
    img.resize((s, s), Image.LANCZOS).save(os.path.join(OUT, f"{s}x{s}.png"))
img.resize((256, 256), Image.LANCZOS).save(os.path.join(OUT, "128x128@2x.png"))
img.resize((256, 256), Image.LANCZOS).save(os.path.join(OUT, "icon-256.png"))
print("icons written to", OUT)
