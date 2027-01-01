"""Rebuild the hero car glbs from the CC-BY CarConcept source.

Run:
  blender -b -P tools/blender/build_herocar.py -- --src tools/blender/cache/CarConcept.glb
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector


TARGET_LENGTH = 4.6
TARGET_WIDTH = 1.98
TARGET_HEIGHT = 1.26
# Harbor GT stance. Other cars stay close, and the runtime snaps hubs to physics.
TARGET_WHEELBASE = 2.72
TARGET_TRACK_FRONT = 1.60
TARGET_TRACK_REAR = 1.62
TARGET_WHEEL_RADIUS = 0.335
TARGET_WIDTH_MAX = 2.0
PAINT_NAMES = {"Paint 1 Carmine", "Paint 1 Pearl", "Paint 1 Graphite", "paint"}
ACCENT_NAMES = {"Paint 2 Carmine", "Paint 2 Pearl", "Paint 2 Graphite", "paint_accent"}
REMOVE_OBJECTS = {"License Plate", "InteriorSteeringEmblem"}
WHEEL_SOURCES = ("WheelFrontL", "WheelFrontR", "WheelRearL", "WheelRearR")


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    extra = argv[argv.index("--") + 1 :] if "--" in argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--src", required=True)
    parser.add_argument("--tire", default="")
    parser.add_argument("--out", default="")
    parser.add_argument("--blend", default="")
    return parser.parse_args(extra)


def repo_root() -> Path:
    return Path(__file__).resolve().parents[2]


def copy_draco(dest: Path) -> None:
    src = repo_root() / "node_modules" / "three" / "examples" / "jsm" / "libs" / "draco" / "gltf"
    dest.mkdir(parents=True, exist_ok=True)
    for name in ("draco_decoder.js", "draco_decoder.wasm", "draco_wasm_wrapper.js"):
        source = src / name
        if source.exists():
            dest.joinpath(name).write_bytes(source.read_bytes())


def reset_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def mesh_triangles(obj: bpy.types.Object) -> int:
    if obj.type != "MESH" or obj.data is None:
        return 0
    return sum(max(0, len(poly.vertices) - 2) for poly in obj.data.polygons)


def scene_triangles() -> int:
    deps = bpy.context.evaluated_depsgraph_get()
    total = 0
    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        eval_obj = obj.evaluated_get(deps)
        mesh = eval_obj.to_mesh()
        total += sum(max(0, len(poly.vertices) - 2) for poly in mesh.polygons)
        eval_obj.to_mesh_clear()
    return total


def world_bounds() -> tuple[Vector, Vector]:
    meshes = [obj for obj in bpy.data.objects if obj.type == "MESH"]
    return mesh_world_bounds(meshes)


def principled(mat: bpy.types.Material):
    if not mat.use_nodes:
        mat.use_nodes = True
    return next((node for node in mat.node_tree.nodes if node.type == "BSDF_PRINCIPLED"), None)


def set_input(node, names: tuple[str, ...], value) -> None:
    for name in names:
        socket = node.inputs.get(name)
        if socket is not None:
            socket.default_value = value
            return


def ensure_flake_image() -> bpy.types.Image:
    existing = bpy.data.images.get("paint_flake")
    if existing:
        return existing
    size = 512
    flake_path = repo_root() / "tools" / "blender" / "cache" / "paint_flake.png"
    flake_path.parent.mkdir(parents=True, exist_ok=True)
    if not flake_path.exists() or flake_path.stat().st_size < 1000:
        raise RuntimeError(f"Missing paint flake map at {flake_path}. Run tools/blender/make_flake.py first.")
    image = bpy.data.images.load(str(flake_path))
    image.name = "paint_flake"
    image.colorspace_settings.name = "Non-Color"
    image.pack()
    return image


def upgrade_materials(tire_path: str) -> None:
    flake = ensure_flake_image()
    tire_image = bpy.data.images.load(tire_path) if tire_path else None
    if tire_image:
        tire_image.name = "tire_sidewall_clean"
        tire_image.pack()

    for mat in list(bpy.data.materials):
        bsdf = principled(mat)
        if bsdf is None:
            continue
        name = mat.name
        if name in PAINT_NAMES:
            mat.name = "paint"
            set_input(bsdf, ("Metallic",), 0.72)
            set_input(bsdf, ("Roughness",), 0.28)
            set_input(bsdf, ("Coat Weight", "Clearcoat"), 1.0)
            set_input(bsdf, ("Coat Roughness", "Clearcoat Roughness"), 0.04)
            if "flake" not in mat.node_tree.nodes:
                tex = mat.node_tree.nodes.new("ShaderNodeTexImage")
                tex.name = "flake"
                tex.image = flake
                mapping = mat.node_tree.nodes.new("ShaderNodeMapping")
                mapping.inputs["Scale"].default_value = (28.0, 28.0, 28.0)
                coord = mat.node_tree.nodes.new("ShaderNodeTexCoord")
                nmap = mat.node_tree.nodes.new("ShaderNodeNormalMap")
                nmap.inputs["Strength"].default_value = 0.22
                links = mat.node_tree.links
                links.new(coord.outputs["UV"], mapping.inputs["Vector"])
                links.new(mapping.outputs["Vector"], tex.inputs["Vector"])
                links.new(tex.outputs["Color"], nmap.inputs["Color"])
                links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
        elif name in ACCENT_NAMES:
            mat.name = "paint_accent"
            set_input(bsdf, ("Metallic",), 0.35)
            set_input(bsdf, ("Roughness",), 0.32)
            set_input(bsdf, ("Coat Weight", "Clearcoat"), 0.85)
        elif name == "Glass":
            mat.name = "glass"
            set_input(bsdf, ("Transmission Weight", "Transmission"), 1.0)
            set_input(bsdf, ("Roughness",), 0.02)
            set_input(bsdf, ("IOR",), 1.45)
        elif name == "Tireside":
            mat.name = "tire"
            set_input(bsdf, ("Roughness",), 0.86)
            set_input(bsdf, ("Metallic",), 0.0)
            if tire_image is not None:
                base = bsdf.inputs.get("Base Color")
                if base and base.links and base.links[0].from_node.type == "TEX_IMAGE":
                    base.links[0].from_node.image = tire_image
        elif name == "Tiretread":
            mat.name = "tire_tread"
            set_input(bsdf, ("Roughness",), 0.9)
        elif name == "Rim1":
            mat.name = "rim"
            set_input(bsdf, ("Metallic",), 1.0)
            set_input(bsdf, ("Roughness",), 0.32)
        elif name == "Rim2":
            mat.name = "rim_lip"
            set_input(bsdf, ("Metallic",), 1.0)
            set_input(bsdf, ("Roughness",), 0.16)
        elif name == "Disc":
            mat.name = "brake_disc"
            set_input(bsdf, ("Metallic",), 0.85)
            set_input(bsdf, ("Roughness",), 0.42)
        elif name == "Brake":
            mat.name = "caliper"
            set_input(bsdf, ("Metallic",), 0.15)
            set_input(bsdf, ("Roughness",), 0.28)
        elif name == "Headlight":
            mat.name = "light_front"
            set_input(bsdf, ("Emission Color", "Emission"), (1.0, 0.96, 0.88, 1.0))
            set_input(bsdf, ("Emission Strength",), 4.0)
        elif name == "Brakelight":
            mat.name = "light_rear"
            set_input(bsdf, ("Emission Color", "Emission"), (1.0, 0.04, 0.02, 1.0))
            set_input(bsdf, ("Emission Strength",), 3.2)
        elif name == "Signallight":
            mat.name = "light_amber"
            set_input(bsdf, ("Emission Color", "Emission"), (1.0, 0.45, 0.05, 1.0))
            set_input(bsdf, ("Emission Strength",), 1.6)
        elif name == "Mirror":
            mat.name = "mirror_glass"
            set_input(bsdf, ("Metallic",), 1.0)
            set_input(bsdf, ("Roughness",), 0.02)

    # Drop unused variant materials so iridescence does not ship.
    for mat in list(bpy.data.materials):
        bsdf = principled(mat)
        if bsdf is not None:
            set_input(bsdf, ("Iridescence Weight", "Iridescence"), 0.0)
        if mat.users == 0:
            bpy.data.materials.remove(mat)


def delete_branding() -> None:
    for name in REMOVE_OBJECTS:
        obj = bpy.data.objects.get(name)
        if obj:
            bpy.data.objects.remove(obj, do_unlink=True)


def make_empty(name: str, world_loc: Vector, parent: bpy.types.Object | None = None) -> bpy.types.Object:
    empty = bpy.data.objects.new(name, None)
    empty.empty_display_size = 0.12
    bpy.context.scene.collection.objects.link(empty)
    empty.matrix_world = Matrix.Translation(world_loc)
    if parent is not None:
        mw = empty.matrix_world.copy()
        empty.parent = parent
        empty.matrix_world = mw
    return empty


def attach_keep_world(obj: bpy.types.Object, parent: bpy.types.Object) -> None:
    mw = obj.matrix_world.copy()
    obj.parent = parent
    obj.matrix_world = mw


def shade_smooth() -> None:
    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        for poly in obj.data.polygons:
            poly.use_smooth = True


def rebuild_wheel_pivots(root: bpy.types.Object) -> None:
    records = []
    for name in WHEEL_SOURCES:
        src = bpy.data.objects.get(name)
        if src is None:
            raise RuntimeError(f"Missing wheel source {name}")
        records.append((src, src.matrix_world.translation.copy()))

    front = [item for item in records if item[1].y < 0.0]
    rear = [item for item in records if item[1].y >= 0.0]
    if len(front) != 2 or len(rear) != 2:
        ordered = sorted(records, key=lambda item: item[1].y)
        front, rear = ordered[:2], ordered[2:]

    labeled = {}
    for pair, left, right in ((front, "FL", "FR"), (rear, "RL", "RR")):
        pair = sorted(pair, key=lambda item: item[1].x)
        labeled[left] = pair[0]
        labeled[right] = pair[1]

    for key, (src, world) in labeled.items():
        steer = make_empty(f"steer_{key}", world, root)
        spin = make_empty(f"wheel_{key}", world, steer)
        for child in list(src.children):
            caliper = "BrakePad" in child.name
            attach_keep_world(child, steer if caliper else spin)
        bpy.data.objects.remove(src, do_unlink=True)


def parent_roots(root: bpy.types.Object) -> None:
    for obj in list(bpy.context.scene.objects):
        if obj == root or obj.parent is not None:
            continue
        attach_keep_world(obj, root)


def recenter_and_scale(root: bpy.types.Object) -> dict:
    bpy.context.view_layer.update()
    wheels = [bpy.data.objects[f"steer_{key}"] for key in ("FL", "FR", "RL", "RR")]
    xs = [w.matrix_world.translation.x for w in wheels]
    ys = [w.matrix_world.translation.y for w in wheels]
    mins, maxs = world_bounds()
    mid = Vector(((min(xs) + max(xs)) * 0.5, (min(ys) + max(ys)) * 0.5, mins.z))

    # Move every root child so the axle midpoint sits on the ground origin.
    for obj in list(root.children):
        mw = obj.matrix_world.copy()
        mw.translation -= mid
        obj.matrix_world = mw
    bpy.context.view_layer.update()

    mins, maxs = world_bounds()
    length = maxs.y - mins.y
    scale = TARGET_LENGTH / length if length > 0.1 else 1.0
    root.scale = Vector((scale, scale, scale))
    bpy.context.view_layer.update()

    # Bake the root scale into children so the exported root is identity.
    bpy.ops.object.select_all(action="DESELECT")
    root.select_set(True)
    bpy.context.view_layer.objects.active = root
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bpy.context.view_layer.update()

    mins, maxs = world_bounds()
    fl = bpy.data.objects["steer_FL"].matrix_world.translation
    rl = bpy.data.objects["steer_RL"].matrix_world.translation
    return {
        "scale": scale,
        "size_blender": [maxs.x - mins.x, maxs.y - mins.y, maxs.z - mins.z],
        "origin_min": [mins.x, mins.y, mins.z],
        "wheelbase": abs(fl.y - rl.y),
        "wheel_FL": [fl.x, fl.y, fl.z],
    }


def stance_targets() -> dict[str, Vector]:
    half_wb = TARGET_WHEELBASE * 0.5
    return {
        "FL": Vector((-TARGET_TRACK_FRONT * 0.5, -half_wb, TARGET_WHEEL_RADIUS)),
        "FR": Vector((TARGET_TRACK_FRONT * 0.5, -half_wb, TARGET_WHEEL_RADIUS)),
        "RL": Vector((-TARGET_TRACK_REAR * 0.5, half_wb, TARGET_WHEEL_RADIUS)),
        "RR": Vector((TARGET_TRACK_REAR * 0.5, half_wb, TARGET_WHEEL_RADIUS)),
    }


def apply_object_scale(obj: bpy.types.Object) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    for child in obj.children_recursive:
        child.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)


def wheel_meshes(steer: bpy.types.Object) -> list[bpy.types.Object]:
    found = []
    if steer.type == "MESH":
        found.append(steer)
    for child in steer.children_recursive:
        if child.type == "MESH":
            found.append(child)
    return found


def evaluated_mesh(obj: bpy.types.Object) -> tuple[bpy.types.Object, bpy.types.Mesh]:
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    depsgraph.update()
    evaluated = obj.evaluated_get(depsgraph)
    return evaluated, evaluated.to_mesh()


def mesh_world_bounds(objects: list[bpy.types.Object]) -> tuple[Vector, Vector]:
    mins = Vector((1e9, 1e9, 1e9))
    maxs = Vector((-1e9, -1e9, -1e9))
    for obj in objects:
        evaluated, mesh = evaluated_mesh(obj)
        mw = evaluated.matrix_world
        for vert in mesh.vertices:
            world = mw @ vert.co
            mins.x, mins.y, mins.z = min(mins.x, world.x), min(mins.y, world.y), min(mins.z, world.z)
            maxs.x, maxs.y, maxs.z = max(maxs.x, world.x), max(maxs.y, world.y), max(maxs.z, world.z)
        evaluated.to_mesh_clear()
    return mins, maxs


def scene_vertex_bounds() -> tuple[Vector, Vector]:
    meshes = [obj for obj in bpy.data.objects if obj.type == "MESH"]
    return mesh_world_bounds(meshes)


def scale_body_axes(sx: float, sz: float) -> None:
    for obj in list(bpy.data.objects):
        if obj.type != "MESH" or under_wheel(obj):
            continue
        mw = obj.matrix_world.copy()
        imw = mw.inverted()
        for vert in obj.data.vertices:
            world = mw @ vert.co
            world.x *= sx
            world.z *= sz
            vert.co = imw @ world
        obj.data.update()
    bpy.context.view_layer.update()


def body_bounds() -> tuple[Vector, Vector]:
    meshes = [obj for obj in bpy.data.objects if obj.type == "MESH" and not under_wheel(obj)]
    return mesh_world_bounds(meshes)


def finish_proportions() -> None:
    mins, maxs = world_bounds()
    if abs(mins.z) > 0.001:
        root = bpy.data.objects["herocar"]
        for child in list(root.children):
            mw = child.matrix_world.copy()
            mw.translation.z -= mins.z
            child.matrix_world = mw
        bpy.context.view_layer.update()
    body_min, body_max = body_bounds()
    mins, maxs = world_bounds()
    width = body_max.x - body_min.x
    height = maxs.z - mins.z
    sx = TARGET_WIDTH / width if width > 0.1 else 1.0
    sz = TARGET_HEIGHT / height if height > 0.1 and (height < 1.2 or height > 1.3) else 1.0
    if abs(sx - 1.0) > 0.001 or abs(sz - 1.0) > 0.001:
        scale_body_axes(sx, sz)


def seat_wheels(targets: dict[str, Vector]) -> None:
    """Keep the rolling circle round, sit the tire on the road, and keep the outer edge inside 2.0 m."""
    for key, target in targets.items():
        steer = bpy.data.objects[f"steer_{key}"]
        meshes = wheel_meshes(steer)
        if not meshes:
            continue
        mins, maxs = mesh_world_bounds(meshes)
        radius = max(maxs.y - mins.y, maxs.z - mins.z) * 0.5
        if radius > 0.05:
            grow = TARGET_WHEEL_RADIUS / radius
            steer.scale = Vector((grow, grow, grow))
            apply_object_scale(steer)
            bpy.context.view_layer.update()
            mins, maxs = mesh_world_bounds(meshes)
        # Axle width can stay a little narrower than the source tire so the car fits the lane.
        half_width = max(abs(mins.x - target.x), abs(maxs.x - target.x))
        allowed = TARGET_WIDTH_MAX * 0.5 - abs(target.x) - 0.01
        if half_width > allowed > 0.05:
            shrink = allowed / half_width
            for mesh in meshes:
                mw = mesh.matrix_world.copy()
                imw = mw.inverted()
                for vert in mesh.data.vertices:
                    world = mw @ vert.co
                    world.x = target.x + (world.x - target.x) * shrink
                    vert.co = imw @ world
                mesh.data.update()
            bpy.context.view_layer.update()
            mins, maxs = mesh_world_bounds(meshes)
        center = Vector(((mins.x + maxs.x) * 0.5, (mins.y + maxs.y) * 0.5, mins.z + TARGET_WHEEL_RADIUS))
        delta = Vector((target.x, target.y, TARGET_WHEEL_RADIUS)) - center
        delta.z = -mins.z
        mw = steer.matrix_world.copy()
        mw.translation += delta
        steer.matrix_world = mw
        bpy.context.view_layer.update()


def fit_stance(root: bpy.types.Object) -> dict:
    """Narrow and lower the body, keep wheels round, and park hubs on the physics stance."""
    bpy.context.view_layer.update()
    mins, maxs = world_bounds()
    body_min, body_max = body_bounds()
    width = body_max.x - body_min.x
    height = maxs.z - mins.z
    sx = TARGET_WIDTH / width if width > 0.1 else 1.0
    sz = TARGET_HEIGHT / height if height > 0.1 else 1.0

    old_hubs = {
        key: bpy.data.objects[f"steer_{key}"].matrix_world.translation.copy()
        for key in ("FL", "FR", "RL", "RR")
    }
    old_radius = max(0.05, abs(old_hubs["FL"].z))

    for obj in list(bpy.data.objects):
        if obj.type != "MESH" or under_wheel(obj):
            continue
        mw = obj.matrix_world.copy()
        imw = mw.inverted()
        for vert in obj.data.vertices:
            world = mw @ vert.co
            world.x *= sx
            world.z *= sz
            vert.co = imw @ world
        obj.data.update()
    bpy.context.view_layer.update()

    scaled_hubs = {
        key: bpy.data.objects[f"steer_{key}"].matrix_world.translation.copy()
        for key in ("FL", "FR", "RL", "RR")
    }
    targets = stance_targets()
    well_radius = max(0.55, old_radius * sx * 1.35)

    for obj in list(bpy.data.objects):
        if obj.type != "MESH" or under_wheel(obj):
            continue
        mw = obj.matrix_world.copy()
        imw = mw.inverted()
        for vert in obj.data.vertices:
            world = mw @ vert.co
            nearest = None
            nearest_dist = 1e9
            for key, hub in scaled_hubs.items():
                dist = (Vector((world.x, world.y, 0.0)) - Vector((hub.x, hub.y, 0.0))).length
                if dist < nearest_dist:
                    nearest = key
                    nearest_dist = dist
            if nearest is None or nearest_dist > well_radius or world.z > old_radius * sz * 1.85:
                continue
            hub = scaled_hubs[nearest]
            target = targets[nearest]
            inner = well_radius * 0.45
            if nearest_dist <= inner:
                weight = 1.0
            else:
                t = (nearest_dist - inner) / max(1e-4, well_radius - inner)
                weight = 1.0 - t * t * (3.0 - 2.0 * t)
            world.x += (target.x - hub.x) * weight
            world.y += (target.y - hub.y) * weight
            vert.co = imw @ world
        obj.data.update()
    bpy.context.view_layer.update()

    wheel_scale = TARGET_WHEEL_RADIUS / old_radius
    for key, target in targets.items():
        steer = bpy.data.objects[f"steer_{key}"]
        steer.scale = Vector((wheel_scale, wheel_scale, wheel_scale))
        apply_object_scale(steer)
        mw = steer.matrix_world.copy()
        mw.translation = target
        steer.matrix_world = mw
    bpy.context.view_layer.update()
    seat_wheels(targets)
    finish_proportions()

    mins, maxs = world_bounds()
    fl = bpy.data.objects["steer_FL"].matrix_world.translation
    fr = bpy.data.objects["steer_FR"].matrix_world.translation
    rl = bpy.data.objects["steer_RL"].matrix_world.translation
    return {
        "body_scale": [sx, sz],
        "wheel_scale": wheel_scale,
        "size_blender": [maxs.x - mins.x, maxs.y - mins.y, maxs.z - mins.z],
        "origin_min": [mins.x, mins.y, mins.z],
        "wheelbase": abs(fl.y - rl.y),
        "track_front": abs(fr.x - fl.x),
        "wheel_FL": [fl.x, fl.y, fl.z],
    }


def under_wheel(obj: bpy.types.Object) -> bool:
    node: bpy.types.Object | None = obj
    while node is not None:
        if node.name.startswith("wheel_") or node.name.startswith("steer_"):
            return True
        node = node.parent
    return False


def merge_static_meshes(root: bpy.types.Object) -> None:
    meshes = [obj for obj in list(bpy.data.objects) if obj.type == "MESH" and not under_wheel(obj)]
    # Bake world transforms before join. Join otherwise keeps the active object's
    # origin and leaves the merged body offset from the wheels.
    for obj in meshes:
        mw = obj.matrix_world.copy()
        obj.parent = None
        obj.matrix_world = mw
    bpy.context.view_layer.update()
    if meshes:
        bpy.ops.object.select_all(action="DESELECT")
        for obj in meshes:
            obj.select_set(True)
        bpy.context.view_layer.objects.active = meshes[0]
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    groups: dict[tuple[str, ...], list[bpy.types.Object]] = {}
    for obj in meshes:
        if obj.name not in bpy.data.objects:
            continue
        key = tuple(slot.material.name if slot.material else "" for slot in obj.material_slots) or ("",)
        groups.setdefault(key, []).append(obj)

    for key, objs in groups.items():
        live = [obj for obj in objs if obj.name in bpy.data.objects]
        if not live:
            continue
        if len(live) == 1:
            attach_keep_world(live[0], root)
            continue
        bpy.ops.object.select_all(action="DESELECT")
        for obj in live:
            obj.select_set(True)
        bpy.context.view_layer.objects.active = live[0]
        bpy.ops.object.join()
        joined = bpy.context.view_layer.objects.active
        if joined is not None:
            label = key[0] if key and key[0] else "body"
            joined.name = f"BodyMerged_{label}"
            attach_keep_world(joined, root)


def apply_lod(level: str, lod0_tris: int) -> None:
    targets = {"lod1": 38000, "lod2": 7500}
    target = targets[level]
    ratio = max(0.015, min(1.0, target / max(1, lod0_tris)))
    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        tris = mesh_triangles(obj)
        if tris < 12:
            continue
        local = ratio
        name = obj.name.lower()
        if any(token in name for token in ("rim", "tire", "brake", "wheel")):
            local = min(1.0, ratio * (1.05 if level == "lod2" else 1.2))
        if any(token in name for token in ("glass", "window", "windshield")):
            local = min(1.0, max(ratio * 1.4, 0.1 if level == "lod2" else 0.2))
        mod = obj.modifiers.new("lod_decimate", "DECIMATE")
        mod.ratio = local
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        bpy.ops.object.modifier_apply(modifier=mod.name)
        obj.select_set(False)


def convert_images_to_webp(path: Path) -> None:
    from io import BytesIO
    from PIL import Image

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
            picture = picture.convert("RGBA" if "A" in picture.mode else "RGB")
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
            continue
        extensions = texture.setdefault("extensions", {})
        extensions["EXT_texture_webp"] = {"source": source}
        texture.pop("source", None)

    encoded = json.dumps(doc, separators=(",", ":")).encode("utf-8")
    json_pad = (4 - (len(encoded) % 4)) % 4
    encoded += b" " * json_pad
    total = 12 + 8 + len(encoded) + 8 + len(new_blob)
    out = bytearray()
    out += b"glTF"
    out += (2).to_bytes(4, "little")
    out += total.to_bytes(4, "little")
    out += len(encoded).to_bytes(4, "little")
    out += b"JSON"
    out += encoded
    out += len(new_blob).to_bytes(4, "little")
    out += b"BIN\x00"
    out += new_blob
    path.write_bytes(out)


def enable_occlusion(path: Path) -> None:
    data = path.read_bytes()
    json_len = int.from_bytes(data[12:16], "little")
    json_bytes = data[20 : 20 + json_len]
    doc = json.loads(json_bytes)
    changed = False
    for material in doc.get("materials", []):
        occlusion = material.get("occlusionTexture")
        if occlusion and occlusion.get("strength", 1) == 0:
            occlusion["strength"] = 1
            changed = True
        extensions = material.get("extensions") or {}
        if "KHR_materials_iridescence" in extensions:
            extensions.pop("KHR_materials_iridescence", None)
            material["extensions"] = extensions
            changed = True
    if not changed:
        return
    encoded = json.dumps(doc, separators=(",", ":")).encode("utf-8")
    pad = (4 - (len(encoded) % 4)) % 4
    encoded += b" " * pad
    rest = data[20 + json_len :]
    total = 12 + 8 + len(encoded) + len(rest)
    out = bytearray()
    out += data[:8]
    out += total.to_bytes(4, "little")
    out += len(encoded).to_bytes(4, "little")
    out += data[16:20]
    out += encoded
    out += rest
    path.write_bytes(out)


def export_glb(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    kwargs = dict(
        filepath=str(path),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_cameras=False,
        export_lights=False,
        export_extras=True,
        export_draco_mesh_compression_enable=True,
        export_image_format="AUTO",
    )
    bpy.ops.export_scene.gltf(**kwargs)


def build_hero(src: str, tire: str) -> dict:
    reset_scene()
    bpy.ops.import_scene.gltf(filepath=src)
    delete_branding()
    upgrade_materials(tire)
    shade_smooth()
    root = make_empty("herocar", Vector((0.0, 0.0, 0.0)))
    parent_roots(root)
    rebuild_wheel_pivots(root)
    stats = recenter_and_scale(root)
    stats.update(fit_stance(root))
    merge_static_meshes(root)
    stats["triangles_lod0"] = scene_triangles()
    stats["objects"] = sorted(obj.name for obj in bpy.data.objects)
    return stats


def main() -> None:
    args = parse_args()
    root = repo_root()
    out_dir = Path(args.out) if args.out else root / "public" / "models" / "herocar"
    blend_path = Path(args.blend) if args.blend else root / "tools" / "blender" / "herocar.blend"

    stats = build_hero(args.src, args.tire)
    for image in bpy.data.images:
        if image.source == "FILE" and not image.packed_file:
            try:
                image.pack()
            except Exception:
                pass
    blend_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))
    export_glb(out_dir / "lod0.glb")

    report = {"lod0": stats}
    lod0_tris = stats["triangles_lod0"]
    for level in ("lod1", "lod2"):
        bpy.ops.wm.open_mainfile(filepath=str(blend_path))
        apply_lod(level, lod0_tris)
        export_glb(out_dir / f"{level}.glb")
        report[level] = {"triangles": scene_triangles()}

    copy_draco(out_dir / "draco")
    (out_dir / "build_report.json").write_text(json.dumps(report, indent=2))
    print("HERO BUILD", json.dumps({k: ({kk: vv for kk, vv in v.items() if kk != "objects"} if isinstance(v, dict) else v) for k, v in report.items()}, indent=2))


if __name__ == "__main__":
    main()
