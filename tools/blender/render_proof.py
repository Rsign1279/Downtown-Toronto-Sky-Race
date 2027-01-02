"""Studio turntable and hero stills for the rebuilt hero car."""

from __future__ import annotations

import math
import os
import sys
from pathlib import Path

import bpy
from mathutils import Vector


def parse_args():
    argv = sys.argv
    extra = argv[argv.index("--") + 1 :] if "--" in argv else []
    blend = extra[0]
    hdri = extra[1]
    out = extra[2]
    return blend, hdri, out


def look_at(cam: bpy.types.Object, target: Vector) -> None:
    direction = target - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def main() -> None:
    blend, hdri, out = parse_args()
    out_dir = Path(out)
    out_dir.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.open_mainfile(filepath=blend)

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 64
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.image_settings.file_format = "PNG"
    scene.render.film_transparent = False

    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    nodes = world.node_tree.nodes
    links = world.node_tree.links
    nodes.clear()
    env = nodes.new("ShaderNodeTexEnvironment")
    env.image = bpy.data.images.load(hdri)
    bg = nodes.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 1.15
    out_node = nodes.new("ShaderNodeOutputWorld")
    links.new(env.outputs["Color"], bg.inputs["Color"])
    links.new(bg.outputs["Background"], out_node.inputs["Surface"])

    mins = Vector((1e9, 1e9, 1e9))
    maxs = Vector((-1e9, -1e9, -1e9))
    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        for corner in obj.bound_box:
            world_pt = obj.matrix_world @ Vector(corner)
            mins.x, mins.y, mins.z = min(mins.x, world_pt.x), min(mins.y, world_pt.y), min(mins.z, world_pt.z)
            maxs.x, maxs.y, maxs.z = max(maxs.x, world_pt.x), max(maxs.y, world_pt.y), max(maxs.z, world_pt.z)

    bpy.ops.mesh.primitive_plane_add(size=24, location=(0, 0, mins.z - 0.002))
    ground = bpy.context.active_object
    gmat = bpy.data.materials.new("StudioGround")
    gmat.use_nodes = True
    bsdf = gmat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (0.04, 0.04, 0.045, 1)
    bsdf.inputs["Roughness"].default_value = 0.28
    ground.data.materials.append(gmat)

    cam_data = bpy.data.cameras.new("ProofCam")
    cam_data.lens = 50
    cam = bpy.data.objects.new("ProofCam", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam

    center = Vector((0.0, 0.0, (mins.z + maxs.z) * 0.48))
    radius = 6.4

    def place(yaw_deg: float, height: float = 1.35) -> None:
        yaw = math.radians(yaw_deg)
        cam.location = Vector((math.sin(yaw) * radius, -math.cos(yaw) * radius, height))
        look_at(cam, center)

    place(38, 1.45)
    scene.render.filepath = str(out_dir / "hero_front_three_quarter.png")
    bpy.ops.render.render(write_still=True)

    place(218, 1.4)
    scene.render.filepath = str(out_dir / "hero_rear_three_quarter.png")
    bpy.ops.render.render(write_still=True)

    frames = out_dir / "turntable_frames"
    frames.mkdir(exist_ok=True)
    scene.cycles.samples = 32
    for i in range(8):
        place(i * 45.0, 1.38)
        scene.render.filepath = str(frames / f"frame_{i:02d}.png")
        bpy.ops.render.render(write_still=True)
        print("frame", i)


if __name__ == "__main__":
    main()
