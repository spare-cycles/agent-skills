---
name: inventory-photos
description: >-
  Turns photos of objects (HEIC, JPEG, PNG) into an inventory: every item with a
  short name, its brand when it can be read, and a one- or two-sentence
  description, saved as a CSV next to the photos with one cropped image per item.
  Use when the user gives photos of things laid out on a table, a shelf, in a box
  or a room and asks to list, inventory, catalogue or describe the items, extract
  the brands, put the list in a CSV, or split or crop the photos into one image
  per item; also in French "fais la liste des objets sur ces photos", "inventaire
  à partir de photos", "une image par objet". Reads the photos only, never
  modifies them. Not for reading text documents or receipts.
compatibility: Needs uv (it downloads Pillow and pillow-heif on first run) and an agent that can view images.
---

# Inventory photos

From a set of photos, deliver all three in one go, without asking first:

1. the list in chat;
2. `<out>.csv` with `number,category,name,brand,description,image`;
3. `<out>/NN-name.jpg`, one image per item, linked from the `image` column.

`<out>` sits in the photos' own folder unless the user names a place. Name it after the content
(`diy-items`, `kitchen-items`).

`$SKILL_DIR` is notation for this skill's own directory, not a variable your shell has.

```sh
WORK=$(mktemp -d)
uv run "$SKILL_DIR/scripts/inventory.py" prepare "$WORK" PHOTO...
uv run "$SKILL_DIR/scripts/inventory.py" zoom "$WORK" IMG_1581:990,570,1370,740 IMG_1585:385,520,585,750
uv run "$SKILL_DIR/scripts/inventory.py" build "$WORK" ~/Downloads/diy-items
```

## Steps

1. **Prepare**, then view every preview it prints. All coordinates are preview pixels (long side
   1568). If your image viewer says it shrank a preview, scale what you read back up.
2. **Zoom** on everything you can't read or identify, all boxes in one call. Brands hide inside tape
   cores, on the side of a bottle, embossed on a handle, or in a support e-mail address on a label.
3. **Write `$WORK/items.json`**, in the order of the final list, grouped by category:

   ```json
   [
     {
       "category": "Hand tools",
       "name": "Cross-peen hammer",
       "brand": "Dexter",
       "description": "Hammer with a square face, a flat tapered peen and a blue and black grip.",
       "crops": [{"photo": "IMG_1585", "box": [1212, 395, 1470, 1060], "hide": [[1212, 482, 1300, 1060]]}]
     }
   ]
   ```

   Numbers and file names come from the order and the names. In a crop, only `photo` is required:
   - `box`: `[x0, y0, x1, y1]`, about 10 px wider than the item on each side. Omit it for the whole photo.
   - `hide`: boxes painted white, for a neighbour that would make it unclear which item is meant.
     A thin edge of a neighbour is fine as it is.
   - `rotate`: degrees counter-clockwise, to set an item or its label upright.
   - Several crops in `crops` are joined side by side: use it when a group lies in separate places.
4. **Build**, then view every contact sheet it prints. Each tile must show the whole item, upright,
   and be obviously about that item. Fix `items.json` and run again with `--replace` until all pass.
5. **Report** (below). Keep `$WORK` until the conversation ends: corrections need it.

With more than about ten photos, run steps 2 and 3 on ten at a time and append to the same
`items.json`, then build once.

## What goes in the list

- **Items:** everything laid out on purpose. Leave out the background (furniture, plants, bags on the
  floor) and say so.
- **Groups:** identical or same-family consumables are one item with a count, broken down by size or
  grade (`5x P80, 1x P100`). Count them on the photo, row by row.
- **Repeats:** an item seen in two photos is listed once, from its clearest view. If you can't tell
  whether it is the same one, list it once and say so in the description.
- **Name:** a few words, generic, without the brand unless the product name is the useful part
  (`Sikaflex-148 adhesive, 400 g`). Add the size or weight when the label gives it.
- **Brand:** only what is written on the item. Never guess it from colour or style: leave it empty.
  If it was deduced from indirect text, such as an e-mail domain, say so in the report.
- **Description:** one or two sentences: what it is, what sets it apart, visible condition, and the
  key facts from the label. Translate foreign labels, and keep the product's own name in quotes.
- **Doubt:** put "probably" in the description and mention the item in the report. If you can't
  identify it at all, describe its shape and ask at the end.

Write names and descriptions in the user's language.

## Report

One table per category with number, name, brand ("Not visible" when empty) and description. Then the
paths of the CSV and the image folder, the items to confirm, and the images that are not plain crops
(`hide`, joined, rotated). Mention that the image paths are relative, so the CSV and its folder must
stay together.

## Corrections

Edit `items.json` and run `build` with `--replace`: numbers, file names and CSV stay in step, and
images the old CSV listed are cleaned up. Check what else the correction settles: confirming that one
object is a sanding block can remove a doubt in another description. If the user edited the CSV
themselves, copy their changes into `items.json` first, or the build overwrites them. If `$WORK` is
gone, edit the CSV directly.
