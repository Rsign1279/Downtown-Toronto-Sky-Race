"""Write the metallic-flake normal map used by the hero car paint."""

from __future__ import annotations

import math
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
DEST = ROOT / "tools" / "blender" / "cache" / "paint_flake.png"


def main() -> None:
    size = 512
    rgb = bytearray(size * size * 3)
    for y in range(size):
        for x in range(size):
            n = math.sin(x * 12.9898 + y * 78.233) * 43758.5453
            flake = n - math.floor(n)
            i = (y * size + x) * 3
            rgb[i] = int(max(0, min(255, (0.5 + (flake - 0.5) * 0.18) * 255)))
            rgb[i + 1] = int(max(0, min(255, (0.5 + ((flake * 1.37) % 1.0 - 0.5) * 0.18) * 255)))
            rgb[i + 2] = 255
    DEST.parent.mkdir(parents=True, exist_ok=True)
    Image.frombytes("RGB", (size, size), bytes(rgb)).save(DEST)
    print(f"wrote {DEST}")


if __name__ == "__main__":
    main()
