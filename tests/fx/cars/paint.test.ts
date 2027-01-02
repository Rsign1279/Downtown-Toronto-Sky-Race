import { afterEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { createLayeredPaint, type LayeredPaint, type LayeredPaintOptions } from "../../../src/fx/cars";
import { evenGaps } from "../../../src/fx/cars/materials";
import { CLEAN, FINISHES, type LayerUniforms } from "../../../src/fx/cars/layers";

const made: LayeredPaint[] = [];
function paintOf(color: THREE.ColorRepresentation = 0xc01020, options?: LayeredPaintOptions): LayeredPaint {
  const paint = createLayeredPaint(color, options);
  made.push(paint);
  return paint;
}
afterEach(() => made.splice(0).forEach((paint) => paint.dispose()));

interface Program { uniforms: LayerUniforms & Record<string, { value: unknown }>; vertexShader: string; fragmentShader: string }
function compile(material: THREE.Material): Program {
  const lib = THREE.ShaderLib.physical;
  const shader = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader } as unknown as Program;
  material.onBeforeCompile(shader as never, null as never);
  return shader;
}

describe("standalone layered paint", () => {
  it("returns a clear coat material in the asked colour with every layer in its shader", () => {
    const paint = paintOf(0xc01020);
    expect(paint).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(paint.color.getHex()).toBe(0xc01020);
    expect((paint as unknown as THREE.MeshPhysicalMaterial).clearcoat).toBe(1);
    const { fragmentShader, uniforms } = compile(paint);
    for (const piece of ["carFlake = ", "carHair = ", "carSoil, carDirt)", "float beads", "carSnow = smoothstep", "clearcoatNormal = carTilt("]) {
      expect(fragmentShader, piece).toContain(piece);
    }
    expect(uniforms.uCarWear.value.toArray()).toEqual([CLEAN, 0, 0, 0]);
  });

  it("takes finish, frame, wear and scratches", () => {
    const frame = { ground: 0.4, front: 1.5, rear: -1.2 };
    const { uniforms } = compile(paintOf(0xffffff, { finish: "pearl", frame, wear: { dirt: 0.7, snow: 2, rain: Number.NaN }, scratches: 0.5 }));
    expect(uniforms.uCarFinish.value.toArray()).toEqual([FINISHES.pearl.flake, FINISHES.pearl.pearl, FINISHES.pearl.flop, 0.5]);
    expect(uniforms.uCarFrame.value.toArray()).toEqual([0.4, 1.5, -1.2]);
    expect(uniforms.uCarWear.value.toArray()).toEqual([0.7, 0, 1, 0]);
    const own = compile(paintOf(0xffffff, { finish: { flake: 0.9, pearl: 0.1, flop: 0.2 } }));
    expect(own.uniforms.uCarFinish.value.x).toBe(0.9);
  });

  it("keeps two paints apart but shares one pattern texture, freed with the last of them", () => {
    const a = createLayeredPaint(0xff0000);
    const b = createLayeredPaint(0x0000ff);
    const [pa, pb] = [compile(a), compile(b)];
    const texture = pa.uniforms.uCarMaps.value!;
    const freed = vi.fn();
    texture.addEventListener("dispose", freed);
    expect(pb.uniforms.uCarMaps.value).toBe(texture);
    a.coat.setWear({ dirt: 0.9 });
    a.coat.setEnabled(false);
    expect(pb.uniforms.uCarWear.value.x).toBe(CLEAN);
    expect([pa.uniforms.uCarOn.value, pb.uniforms.uCarOn.value]).toEqual([0, 1]);
    a.dispose();
    a.dispose();
    expect(freed).not.toHaveBeenCalled();
    b.dispose();
    expect(freed).toHaveBeenCalledTimes(1);
  });

  it("moves water with time and speed and ignores broken frames", () => {
    const paint = paintOf();
    const { uniforms } = compile(paint);
    paint.coat.update(0.5, 100);
    expect(uniforms.uCarTime.value).toBeCloseTo(0.5);
    expect(uniforms.uCarFlow.value).toBeCloseTo(0.2);
    expect(uniforms.uCarWear.value.w).toBeCloseTo(0.5);
    paint.coat.update(Number.NaN, 100);
    paint.coat.update(0.1, Number.NaN);
    expect(uniforms.uCarFlow.value).toBeCloseTo(0.2);
  });

  it("swaps reflection maps without a recompile, except for the first and the last", () => {
    const paint = paintOf();
    const [one, two] = [new THREE.Texture(), new THREE.Texture()];
    const step = (map: THREE.Texture | null): number => {
      const before = paint.version;
      paint.coat.setReflection({ map, fill: 0.08, base: 0.4 });
      return paint.version - before;
    };
    expect([step(one), step(one), step(two), step(null), step(null)]).toEqual([1, 0, 0, 1, 0]);
    const { uniforms } = compile(paint);
    expect([uniforms.uCarFill!.value, uniforms.uCarBase!.value]).toEqual([0.08, 0.4]);
  });

  it("maps meshes with their own transform into car space, under a program of their own", () => {
    const plain = paintOf();
    const moved = paintOf(0xc01020, { space: new THREE.Matrix4().makeScale(0.01, 0.01, 0.01) });
    expect(compile(plain).vertexShader).not.toContain("uCarSpace");
    const { vertexShader, uniforms } = compile(moved);
    expect(vertexShader).toContain("uniform mat4 uCarSpace;");
    expect(vertexShader).toContain("vCarPos = (uCarSpace * vec4(position, 1.0)).xyz;");
    expect(uniforms.uCarSpace!.value.elements[0]).toBe(0.01);
    expect(moved.customProgramCacheKey()).not.toBe(plain.customProgramCacheKey());
  });

  it("extends the same wear to glass", () => {
    const paint = paintOf();
    const glass = new THREE.MeshStandardMaterial({ transparent: true });
    paint.coat.extend(glass, "glass");
    paint.coat.setWear({ rain: 1 });
    const { uniforms, fragmentShader } = compile(glass);
    expect(uniforms.uCarWear.value.y).toBe(1);
    expect(fragmentShader).toContain("carWiped");
  });

  it("drops the fine layers on the low preset and keeps dirt and snow", () => {
    const { fragmentShader } = compile(paintOf(0xffffff, { quality: "low" }));
    expect(fragmentShader).not.toContain("#define CAR_FINE");
    expect(fragmentShader).toContain("carSoil, carDirt)");
  });
});

describe("panel gaps", () => {
  it("are measured per pixel in the decal shader instead of looked up", () => {
    const material = new THREE.MeshStandardMaterial();
    const plain = material.customProgramCacheKey();
    evenGaps(material);
    const { fragmentShader } = compile(material);
    expect(fragmentShader).toContain("float gapCover(");
    expect(fragmentShader.indexOf("gapDark = ")).toBeGreaterThan(fragmentShader.indexOf("#include <map_fragment>"));
    expect(material.customProgramCacheKey()).not.toBe(plain);
  });
});
