"""Builds the PDF fonts under src/payments/documents/fonts from the web's curated variable fonts (payments design 2.13).

pdfkit embeds a static font holding every glyph a document can print, and the web's files are variable and split by
script. So each face here is pinned at one weight, and its Latin and Latin Extended parts are merged. The names are
replaced, because a changed font may not keep a reserved name under the OFL.

Run from api/, once, with fonttools and brotli installed:
    python scripts/pdf-fonts.py ../web/node_modules/@fontsource-variable
"""

import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from fontTools.merge import Merger
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

# The faces the four pairs print: a heading family at 600, a body family at 400 and 600 (src/site/look/site-look.enum.ts).
FACES = [
    ("manrope", 400),
    ("manrope", 600),
    ("outfit", 600),
    ("sora", 600),
    ("fraunces", 600),
    ("inter", 400),
    ("inter", 600),
    ("source-sans-3", 400),
    ("source-sans-3", 600),
]
OUT = Path("src/payments/documents/fonts")
# The weight-only cuts: every other axis, where a family has one, stays at its default.
DROPPED_TABLES = ["GSUB", "GPOS", "GDEF", "STAT", "DSIG", "fpgm", "prep", "cvt ", "gasp", "hdmx", "VDMX", "LTSH"]


def pinned(path: Path, weight: int, scratch: Path) -> Path:
    font = TTFont(path)
    axes = {axis.axisTag: axis.defaultValue for axis in font["fvar"].axes}
    axes["wght"] = weight
    static = instantiateVariableFont(font, axes)
    for table in DROPPED_TABLES:
        if table in static:
            del static[table]
    static.flavor = None
    target = scratch / f"{path.stem}-{weight}.ttf"
    static.save(target)
    return target


def renamed(font: TTFont, name: str) -> None:
    table = font["name"]
    for record in list(table.names):
        if record.nameID not in (0, 13, 14):
            table.removeNames(nameID=record.nameID)
    for name_id, value in ((1, name), (2, "Regular"), (3, name), (4, name), (6, name)):
        table.setName(value, name_id, 3, 1, 0x409)


def build(source: Path, family: str, weight: int) -> None:
    with TemporaryDirectory() as scratch:
        parts = [
            pinned(source / family / "files" / f"{family}-{script}-wght-normal.woff2", weight, Path(scratch))
            for script in ("latin", "latin-ext")
        ]
        merged = Merger().merge([str(part) for part in parts])
        name = f"bts-{family}-{weight}"
        renamed(merged, name)
        merged.save(OUT / f"{family}-{weight}.ttf")


def main() -> None:
    source = Path(sys.argv[1])
    OUT.mkdir(parents=True, exist_ok=True)
    for family, weight in FACES:
        build(source, family, weight)
    licences = [
        f"{family}\n\n{(source / family / 'LICENSE').read_text(encoding='utf-8')}"
        for family in sorted({family for family, _ in FACES})
    ]
    (OUT / "OFL.txt").write_text("\n\n".join(licences), encoding="utf-8")


main()
