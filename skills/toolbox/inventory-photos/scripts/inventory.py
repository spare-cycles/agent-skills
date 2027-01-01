# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow>=11", "pillow-heif>=0.20"]
# ///
"""Turn photos of objects into a CSV and one cropped image per item.

  inventory.py prepare WORK PHOTO...            upright sRGB copies + previews to look at
  inventory.py zoom WORK PHOTO:X0,Y0,X1,Y1...   full-resolution close-ups, to read labels
  inventory.py build WORK OUT [--replace]       WORK/items.json -> OUT.csv, OUT/NN-name.jpg, contact sheets

PHOTO in `zoom` and in items.json is the file name without its extension. Every coordinate is in
pixels of the preview (long side 1568). The source photos are only read.
"""

import argparse
import csv
import io
import json
import re
import sys
import unicodedata
from pathlib import Path

import pillow_heif
from PIL import Image, ImageCms, ImageDraw, ImageFont, ImageOps

pillow_heif.register_heif_opener()

PREVIEW = 1568
FIELDS = ["number", "category", "name", "brand", "description", "image"]
ITEM_KEYS = {"category", "name", "brand", "description", "crops"}
CROP_KEYS = {"photo", "box", "hide", "rotate"}


def fail(*errors):
    sys.exit("\n".join(f"error: {e}" for e in errors))


def load_source(path):
    im = Image.open(path)
    icc = im.info.get("icc_profile")
    im = ImageOps.exif_transpose(im)
    if im.has_transparency_data:
        rgba = im.convert("RGBA")
        im = Image.new("RGB", im.size, "white")
        im.paste(rgba, mask=rgba.getchannel("A"))
    if icc and im.mode == "RGB":
        profile = ImageCms.ImageCmsProfile(io.BytesIO(icc))
        im = ImageCms.profileToProfile(im, profile, ImageCms.createProfile("sRGB"))
    im = im.convert("RGB")
    im.info.clear()
    return im


def prepare(work, photos):
    stems = [p.stem for p in photos]
    errors = [f"not a file: {p}" for p in photos if not p.is_file()]
    errors += [f"two photos are named {s}: rename a copy of one" for s in sorted({s for s in stems if stems.count(s) > 1})]
    if errors:
        fail(*errors)
    for sub in ("full", "preview"):
        (work / sub).mkdir(parents=True, exist_ok=True)
    for p in photos:
        im = load_source(p)
        im.save(work / "full" / f"{p.stem}.jpg", quality=95)
        im.thumbnail((PREVIEW, PREVIEW))
        preview = work / "preview" / f"{p.stem}.jpg"
        im.save(preview, quality=90)
        print(f"{p.stem}\t{im.width}x{im.height}\t{preview}")


class Photos:
    def __init__(self, work):
        self.dir = work / "full"
        self.cache = {}

    def get(self, name):
        if name not in self.cache:
            path = self.dir / f"{name}.jpg"
            if not path.is_file():
                raise ValueError(f"unknown photo {name!r}: run prepare on it first")
            self.cache[name] = Image.open(path).convert("RGB")
        im = self.cache[name]
        return im, max(1, max(im.size) / PREVIEW)

    def crop(self, name, box):
        """Return the full-resolution crop and its scale relative to the preview."""
        im, s = self.get(name)
        if box is None:
            return im.copy(), s
        x0, y0, x1, y1 = box
        w, h = im.width / s, im.height / s
        if not (0 <= x0 < x1 <= w + 1 and 0 <= y0 < y1 <= h + 1):
            raise ValueError(f"box {box} is not inside {name} ({w:.0f}x{h:.0f})")
        return im.crop((round(x0 * s), round(y0 * s), min(round(x1 * s), im.width), min(round(y1 * s), im.height))), s


def zoom(work, specs):
    photos = Photos(work)
    (work / "zoom").mkdir(exist_ok=True)
    for spec in specs:
        name, _, coords = spec.rpartition(":")
        try:
            box = [float(v) for v in coords.split(",")]
            if len(box) != 4:
                raise ValueError("expected PHOTO:X0,Y0,X1,Y1")
            crop, _ = photos.crop(name, box)
        except ValueError as e:
            fail(f"{spec}: {e}")
        k = min(3, 1400 / max(crop.size))
        crop = crop.resize((max(1, round(crop.width * k)), max(1, round(crop.height * k))), Image.Resampling.LANCZOS)
        path = work / "zoom" / f"{name}-{coords.replace(',', '-')}.jpg"
        crop.save(path, quality=92)
        print(path)


def render(photos, crops):
    """Crop every part, white out `hide`, rotate, then join the parts side by side."""
    parts = []
    for c in crops:
        box = c.get("box")
        im, s = photos.crop(c["photo"], box)
        ox, oy = (box[0], box[1]) if box else (0, 0)
        draw = ImageDraw.Draw(im)
        for x0, y0, x1, y1 in c.get("hide", []):
            draw.rectangle([(x0 - ox) * s, (y0 - oy) * s, (x1 - ox) * s, (y1 - oy) * s], fill="white")
        if c.get("rotate"):
            im = im.rotate(c["rotate"], expand=True, fillcolor="white", resample=Image.Resampling.BICUBIC)
        parts.append(im)
    if len(parts) == 1:
        return parts[0]
    height = min(p.height for p in parts)
    parts = [p.resize((round(p.width * height / p.height), height), Image.Resampling.LANCZOS) for p in parts]
    joined = Image.new("RGB", (sum(p.width for p in parts), height))
    x = 0
    for p in parts:
        joined.paste(p, (x, 0))
        x += p.width
    return joined


def slug(name):
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", re.sub(r"\(.*?\)", "", plain)).strip("-")[:60].rstrip("-") or "item"


def item_errors(n, item):
    where = f"item {n} ({item.get('name', '?')})"
    if set(item) != ITEM_KEYS:
        return [f"{where}: keys must be exactly {sorted(ITEM_KEYS)}"]
    errors = [f"{where}: {k} is empty" for k in ("category", "name", "description", "crops") if not item[k]]
    return errors + [f"{where}: unknown crop keys {sorted(set(c) - CROP_KEYS)}" for c in item["crops"] if set(c) - CROP_KEYS]


def contact_sheets(work, images):
    for old in work.glob("sheet-*.jpg"):
        old.unlink()
    tw, th, cols, per_sheet = 300, 330, 5, 15
    font = ImageFont.load_default(16)
    for k in range(0, len(images), per_sheet):
        batch = images[k:k + per_sheet]
        sheet = Image.new("RGB", (cols * tw, -(-len(batch) // cols) * th), "#888")
        draw = ImageDraw.Draw(sheet)
        for i, (path, im) in enumerate(batch):
            x, y = i % cols * tw, i // cols * th
            thumb = ImageOps.contain(im, (tw - 10, th - 34))
            draw.text((x + 5, y + 5), path.stem[:32], fill="white", font=font)
            sheet.paste(thumb, (x + (tw - thumb.width) // 2, y + 28 + (th - 34 - thumb.height) // 2))
        path = work / f"sheet-{k // per_sheet + 1}.jpg"
        sheet.save(path, quality=90)
        print(path)


def build(work, out, replace):
    csv_path = out.parent / f"{out.name}.csv"
    if not replace and (csv_path.exists() or out.exists()):
        fail(f"{csv_path} or {out}/ already exists: choose another OUT, or pass --replace if this run made them")
    items = json.loads((work / "items.json").read_text(encoding="utf-8"))
    errors = [e for n, item in enumerate(items, 1) for e in item_errors(n, item)]
    if errors or not items:
        fail(*(errors or ["items.json is empty"]))

    photos, images, rows = Photos(work), [], []
    for n, item in enumerate(items, 1):
        try:
            im = render(photos, item["crops"])
        except (KeyError, ValueError) as e:
            errors.append(f"item {n} ({item['name']}): {e}")
            continue
        path = out / f"{n:02d}-{slug(item['name'])}.jpg"
        images.append((path, im))
        rows.append({"number": n, **{k: item[k] for k in FIELDS[1:5]}, "image": f"{out.name}/{path.name}"})
    if errors:
        fail(*errors)

    # Only images the previous CSV lists are removed: anything else in the folder is not ours.
    if csv_path.exists():
        with csv_path.open(newline="", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                old = out.parent / (row.get("image") or "")
                if old.parent == out:
                    old.unlink(missing_ok=True)
    out.mkdir(parents=True, exist_ok=True)
    for path, im in images:
        im.save(path, quality=92)
    with csv_path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        w.writeheader()
        w.writerows(rows)
    print(f"{len(rows)} items\n{csv_path}\n{out}/")
    contact_sheets(work, images)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("prepare")
    p.add_argument("work", type=Path)
    p.add_argument("photos", type=Path, nargs="+")
    p = sub.add_parser("zoom")
    p.add_argument("work", type=Path)
    p.add_argument("specs", nargs="+", metavar="PHOTO:X0,Y0,X1,Y1")
    p = sub.add_parser("build")
    p.add_argument("work", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("--replace", action="store_true")
    a = parser.parse_args()
    if a.command == "prepare":
        prepare(a.work, a.photos)
    elif a.command == "zoom":
        zoom(a.work, a.specs)
    else:
        build(a.work, a.out.expanduser().absolute(), a.replace)


if __name__ == "__main__":
    main()
