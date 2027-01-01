"""Paint Khronos and 3D Commerce marks out of the CarConcept tire albedo."""

from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image


def clean(src: Path, dst: Path) -> None:
    image = Image.open(src).convert("RGB")
    pixels = image.load()
    width, height = image.size
    rubber = (18, 18, 20)
    for y in range(height):
        for x in range(width):
            r, g, b = pixels[x, y]
            luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
            chroma = max(r, g, b) - min(r, g, b)
            # Sidewall lettering is only a little lighter than the rubber.
            if luma > 24 or chroma > 10:
                pixels[x, y] = rubber
    dst.parent.mkdir(parents=True, exist_ok=True)
    image.save(dst)


if __name__ == "__main__":
    source = Path(sys.argv[1])
    target = Path(sys.argv[2])
    clean(source, target)
    print(f"wrote {target}")
