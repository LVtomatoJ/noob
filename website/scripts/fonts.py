# /// script
# dependencies = ["fonttools[woff]==4.69.1"]
# ///
"""Cuts the app's font (app/fonts) down to the characters the built site shows, so that the page stays light.

    bun run build && uv run scripts/fonts.py && bun run build

Run it after changing a text: a test fails when a character is missing. Latin and Chinese are separate files, so the
English page never loads the Chinese one."""
import html, re, sys
from pathlib import Path
from fontTools import subset

site = Path(__file__).resolve().parent.parent
pages = [p.read_text("utf8") for p in (site / "dist").rglob("*.html")]
if not pages: sys.exit("no pages in dist/: run `bun run build` first")
# <pre> is set in the system's monospaced font
text = "".join(html.unescape(re.sub(r"(?s)<(script|style|head|pre)\b.*?</\1>|<[^>]+>", " ", p)) for p in pages)
used = {c for c in text if ord(c) > 32} | {chr(c) for c in range(32, 127)}

have = set()
for weight in ("Regular", "Bold"):
    for part, chars in (("latin", {c for c in used if ord(c) < 0x2E80}), ("chinese", {c for c in used if ord(c) >= 0x2E80})):
        options = subset.Options(flavor="woff2", layout_features=["*"], name_IDs=["*"], hinting=False)  # the names hold the license
        font = subset.load_font(str(site.parent / f"app/fonts/NoobSans-{weight}.woff2"), options)
        missing = chars - {chr(c) for c in font.getBestCmap()}
        if missing: sys.exit(f"Noob Sans has no {' '.join(sorted(missing))}: use another character")
        cut = subset.Subsetter(options)
        cut.populate(unicodes=map(ord, chars))
        cut.subset(font)
        out = site / f"src/fonts/NoobSans-{weight}-{part}.woff2"
        subset.save_font(font, str(out), options)
        have |= chars
        print(f"{out.name}: {len(chars)} characters, {out.stat().st_size / 1024:.1f} KB")
(site / "src/fonts/characters.txt").write_text("".join(sorted(have)) + "\n", "utf8")
