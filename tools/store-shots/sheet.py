import sys, glob
from PIL import Image, ImageDraw
out, pat, cols, w = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
fs = sorted(glob.glob(pat)); ims = []
for f in fs:
    im = Image.open(f).convert('RGB'); im = im.resize((w, round(im.height * w / im.width))); ImageDraw.Draw(im).text((6, 6), f.split('/')[-1], fill=(255, 0, 255)); ims.append(im)
h = max(i.height for i in ims); rows = (len(ims) + cols - 1) // cols
sh = Image.new('RGB', (cols * w, rows * h), (40, 40, 40))
for k, im in enumerate(ims): sh.paste(im, ((k % cols) * w, (k // cols) * h))
sh.save(out, quality=82); print(out, sh.size)
