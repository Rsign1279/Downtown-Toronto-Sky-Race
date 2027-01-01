"""Convert hero-car glb images to WebP and enable authored occlusion maps."""

from __future__ import annotations

import json
import sys
from io import BytesIO
from pathlib import Path

from PIL import Image


def convert_images_to_webp(path: Path) -> None:
    data = path.read_bytes()
    json_len = int.from_bytes(data[12:16], "little")
    doc = json.loads(data[20 : 20 + json_len])
    bin_start = 20 + json_len
    bin_len = int.from_bytes(data[bin_start : bin_start + 4], "little")
    blob = bytearray(data[bin_start + 8 : bin_start + 8 + bin_len])

    replacements: dict[int, bytes] = {}
    for image in doc.get("images", []):
        view_index = image.get("bufferView")
        if view_index is None:
            continue
        view = doc["bufferViews"][view_index]
        start = view.get("byteOffset", 0)
        payload = bytes(blob[start : start + view["byteLength"]])
        picture = Image.open(BytesIO(payload))
        if picture.mode not in ("RGB", "RGBA"):
            picture = picture.convert("RGBA" if "A" in picture.getbands() else "RGB")
        encoded = BytesIO()
        picture.save(encoded, format="WEBP", quality=90, method=4)
        replacements[view_index] = encoded.getvalue()
        image["mimeType"] = "image/webp"

    if not replacements:
        return

    new_blob = bytearray()
    for index, view in enumerate(doc["bufferViews"]):
        start = view.get("byteOffset", 0)
        chunk = replacements.get(index, bytes(blob[start : start + view["byteLength"]]))
        pad = (4 - (len(new_blob) % 4)) % 4
        new_blob.extend(b"\x00" * pad)
        view["byteOffset"] = len(new_blob)
        view["byteLength"] = len(chunk)
        new_blob.extend(chunk)
    pad = (4 - (len(new_blob) % 4)) % 4
    new_blob.extend(b"\x00" * pad)
    doc["buffers"][0]["byteLength"] = len(new_blob)

    used = set(doc.get("extensionsUsed") or [])
    required = set(doc.get("extensionsRequired") or [])
    used.add("EXT_texture_webp")
    required.add("EXT_texture_webp")
    doc["extensionsUsed"] = sorted(used)
    doc["extensionsRequired"] = sorted(required)
    for texture in doc.get("textures", []):
        source = texture.get("source")
        if source is None:
            webp = (texture.get("extensions") or {}).get("EXT_texture_webp")
            if webp:
                continue
            continue
        extensions = texture.setdefault("extensions", {})
        extensions["EXT_texture_webp"] = {"source": source}
        texture.pop("source", None)

    write_glb(path, doc, new_blob)


def enable_occlusion(path: Path) -> None:
    data = path.read_bytes()
    json_len = int.from_bytes(data[12:16], "little")
    doc = json.loads(data[20 : 20 + json_len])
    bin_start = 20 + json_len
    bin_len = int.from_bytes(data[bin_start : bin_start + 4], "little")
    blob = data[bin_start + 8 : bin_start + 8 + bin_len]
    changed = False
    for material in doc.get("materials", []):
        occlusion = material.get("occlusionTexture")
        if occlusion and occlusion.get("strength", 1) == 0:
            occlusion["strength"] = 1
            changed = True
        extensions = material.get("extensions") or {}
        if "KHR_materials_iridescence" in extensions:
            extensions.pop("KHR_materials_iridescence", None)
            if extensions:
                material["extensions"] = extensions
            else:
                material.pop("extensions", None)
            changed = True
    if changed:
        write_glb(path, doc, blob)


def write_glb(path: Path, doc: dict, blob: bytes | bytearray) -> None:
    encoded = json.dumps(doc, separators=(",", ":")).encode("utf-8")
    json_pad = (4 - (len(encoded) % 4)) % 4
    encoded += b" " * json_pad
    raw = bytes(blob)
    bin_pad = (4 - (len(raw) % 4)) % 4
    raw += b"\x00" * bin_pad
    total = 12 + 8 + len(encoded) + 8 + len(raw)
    out = bytearray()
    out += b"glTF"
    out += (2).to_bytes(4, "little")
    out += total.to_bytes(4, "little")
    out += len(encoded).to_bytes(4, "little")
    out += b"JSON"
    out += encoded
    out += len(raw).to_bytes(4, "little")
    out += b"BIN\x00"
    out += raw
    path.write_bytes(out)


def main() -> None:
    for arg in sys.argv[1:]:
        path = Path(arg)
        convert_images_to_webp(path)
        enable_occlusion(path)
        print(f"packed {path} ({path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
