"""Download the CC-BY CarConcept source and a Poly Haven studio HDRI."""

from __future__ import annotations

import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / "tools" / "blender" / "cache"

SOURCES = {
    "CarConcept.glb": "https://github.com/KhronosGroup/glTF-Sample-Assets/raw/main/Models/CarConcept/glTF-Binary/CarConcept.glb",
    "studio_small_09_2k.hdr": "https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/2k/studio_small_09_2k.hdr",
}


def fetch(name: str, url: str) -> Path:
    CACHE.mkdir(parents=True, exist_ok=True)
    dest = CACHE / name
    if dest.exists() and dest.stat().st_size > 1000:
        print(f"cached {dest}")
        return dest
    print(f"download {url}")
    urllib.request.urlretrieve(url, dest)
    print(f"wrote {dest} ({dest.stat().st_size} bytes)")
    return dest


def main() -> None:
    for name, url in SOURCES.items():
        fetch(name, url)


if __name__ == "__main__":
    main()
