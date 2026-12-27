"""Stand-in artwork for seasonal characters that are not drawn yet.

Writes public/piece-sets/animals/<id>/{light,dark}/{K,Q,R,B,N,P}.png (256x256 RGBA) and
pieces.css in the same shape as scripts/extract-animals.py, so the character works in the
app end to end. Each piece is a plain coloured medallion with the Czech piece letter and the
character's initial: obviously a placeholder. animals.json marks these characters with
"placeholder": true, which keeps them out of the public build unless a test override
(?datum= / ?sezona=) or the dev site is active (src/piece-sets.ts).

Replace with the real sheet: draw assets/source/animals/<id>.png, add it to SOURCES in
scripts/extract-animals.py, run it, and drop "placeholder" from animals.json.

    python scripts/make-placeholder-animals.py
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "public" / "piece-sets" / "animals"

# id -> (initial, accent colour). The Easter characters wait for their sheets (docs/sezona-velikonoce.md).
# A character that has a sheet in
# assets/source/animals/ is never overwritten (see main()).
PLACEHOLDERS: dict[str, tuple[str, tuple[int, int, int]]] = {
    "kraslice": ("Kr", (200, 60, 70)),
    "zajicci": ("Za", (150, 110, 80)),
    "kuratka": ("Ku", (225, 170, 30)),
    "beranci": ("Be", (170, 120, 70)),
    "pomlazky": ("Po", (120, 80, 170)),
}
ROLES = {"K": "K", "Q": "D", "R": "V", "B": "S", "N": "J", "P": "P"}  # Czech letters: král, dáma, věž, střelec, jezdec, pěšec
SIZE = 256
# Relative medallion size, king largest, pawn smallest (reads like the real busts).
SCALE = {"K": 0.92, "Q": 0.88, "R": 0.82, "B": 0.8, "N": 0.8, "P": 0.66}


def font(px: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for name in ("arialbd.ttf", "Arial Bold.ttf", "DejaVuSans-Bold.ttf"):
        try:
            return ImageFont.truetype(name, px)
        except OSError:
            continue
    return ImageFont.load_default()


def piece(initial: str, accent: tuple[int, int, int], role: str, variant: str) -> Image.Image:
    im = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    r = SIZE * SCALE[role] / 2
    c = SIZE / 2
    if variant == "light":
        fill = tuple(int(v + (255 - v) * 0.72) for v in accent) + (255,)
        ink, ring = (40, 30, 30, 255), accent + (255,)
    else:
        fill = tuple(int(v * 0.42) for v in accent) + (255,)
        ink, ring = (250, 244, 230, 255), (20, 15, 15, 255)
    d.ellipse((c - r, c - r, c + r, c + r), fill=fill, outline=ring, width=10)
    letter = ROLES[role]
    f_big = font(int(r * 0.95))
    d.text((c, c - r * 0.12), letter, font=f_big, fill=ink, anchor="mm")
    f_small = font(int(r * 0.34))
    d.text((c, c + r * 0.6), initial, font=f_small, fill=ink, anchor="mm")
    return im


def stylesheet(character: str) -> str:
    names = {"K": "king", "Q": "queen", "R": "rook", "B": "bishop", "N": "knight", "P": "pawn"}
    lines = [
        f"/* {character}: PLACEHOLDER artwork (scripts/make-placeholder-animals.py); light = white pieces, dark = black pieces. */",
        f"html.skm-white-{character} .cg-wrap piece.white, html.skm-black-{character} .cg-wrap piece.black {{ background-size: contain; background-position: center; background-repeat: no-repeat; }}",
    ]
    for role, name in names.items():
        lines.append(f"html.skm-white-{character} .cg-wrap piece.{name}.white {{ background-image: url(light/{role}.png); }}")
    for role, name in names.items():
        lines.append(f"html.skm-black-{character} .cg-wrap piece.{name}.black {{ background-image: url(dark/{role}.png); }}")
    return "\n".join(lines) + "\n"


def main() -> None:
    for character, (initial, accent) in PLACEHOLDERS.items():
        if (ROOT / "assets" / "source" / "animals" / f"{character}.png").exists():
            print(f"  skip {character}: it has a real sheet")
            continue
        base = OUT_DIR / character
        for variant in ("light", "dark"):
            (base / variant).mkdir(parents=True, exist_ok=True)
            for role in ROLES:
                piece(initial, accent, role, variant).save(base / variant / f"{role}.png", optimize=True)
        (base / "pieces.css").write_text(stylesheet(character), encoding="utf-8", newline="\n")
        print(f"  wrote placeholder {character}")


if __name__ == "__main__":
    main()
