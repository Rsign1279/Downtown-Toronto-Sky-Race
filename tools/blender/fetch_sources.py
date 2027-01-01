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


def extract_tire_albedo() -> Path:
    """Pull the CarConcept tire sidewall image out of the cached glb."""
    import json
    import struct

    glb = CACHE / "CarConcept.glb"
    dest = CACHE / "tire_sidewall_src.png"
    if dest.exists() and dest.stat().st_size > 1000:
        return dest
    data = glb.read_bytes()
    json_len = struct.unpack_from("<I", data, 12)[0]
    doc = json.loads(data[20 : 20 + json_len])
    bin_start = 20 + json_len + 8
    blob = data[bin_start:]
    images = doc.get("images", [])
    textures = doc.get("textures", [])
    materials = {mat.get("name"): mat for mat in doc.get("materials", [])}
    tire = materials.get("Tireside") or materials.get("tire")
    if not tire:
        raise RuntimeError("CarConcept tire material missing")
    tex_index = tire["pbrMetallicRoughness"]["baseColorTexture"]["index"]
    image_index = textures[tex_index]["source"]
    image = images[image_index]
    view = doc["bufferViews"][image["bufferView"]]
    start = view.get("byteOffset", 0)
    payload = blob[start : start + view["byteLength"]]
    dest.write_bytes(payload)
    print(f"wrote {dest} ({dest.stat().st_size} bytes)")
    return dest


def main() -> None:
    for name, url in SOURCES.items():
        fetch(name, url)
    extract_tire_albedo()


if __name__ == "__main__":
    main()
