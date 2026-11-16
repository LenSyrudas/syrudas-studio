from pathlib import Path
from PIL import Image, ImageDraw

root = Path(__file__).resolve().parents[1]
out = root / "build"
out.mkdir(exist_ok=True)
size = 512
image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
draw = ImageDraw.Draw(image)
draw.rounded_rectangle((8, 8, 504, 504), radius=112, fill="#111814")
draw.rounded_rectangle((24, 24, 488, 488), radius=96, outline="#29352c", width=3)
lime = "#d9ff63"
# Three transmission bars form an E, with the center bar becoming a live pulse.
draw.rounded_rectangle((126, 126, 166, 386), radius=20, fill=lime)
draw.rounded_rectangle((126, 126, 340, 166), radius=20, fill=lime)
draw.rounded_rectangle((126, 346, 340, 386), radius=20, fill=lime)
draw.rounded_rectangle((126, 236, 276, 276), radius=20, fill=lime)
draw.ellipse((316, 220, 388, 292), fill=lime)
draw.arc((292, 172, 428, 340), start=-62, end=62, fill=lime, width=18)
draw.arc((270, 140, 456, 372), start=-55, end=55, fill=lime, width=12)
image.save(out / "icon.png")
image.save(out / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print(out / "icon.ico")
