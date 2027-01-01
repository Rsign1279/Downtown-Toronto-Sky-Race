# Surfaces FX Module

The surfaces module provides procedural noise functions for generating tile-free, deterministic surface effects including snow breakup, dirt masks, puddle shapes, wet patches, and ice patches.

## Noise Library API

### Core Noise Functions

All noise functions are tile-free across the city (sampled in world metres with large periods) and deterministic (same seed + coords = identical values across runs).

#### Hash Functions

```typescript
hash2(x: number, y: number): number
hash3(x: number, y: number, z: number): number
hashSeeded(x: number, y: number, seed: number): number
```

Basic pseudo-random hash functions. Returns values in [0, 1].

#### Gradient Noise

```typescript
gradientNoise(x: number, y: number): number
```

Perlin-style gradient noise with no visible grid artifacts. Uses a permutation table for high quality. Returns values in [0, 1].

#### Value Noise

```typescript
valueNoise(x: number, y: number): number
valueNoiseSeeded(x: number, y: number, seed: number): number
```

Simple value noise for patterns where smoothness is less critical. Returns values in [0, 1].

#### FBM (Fractal Brownian Motion)

```typescript
fbm(x: number, y: number, options?: FbmOptions): number

interface FbmOptions {
  octaves?: number;    // Default: 4
  lacunarity?: number; // Default: 2.0
  gain?: number;       // Default: 0.5
  seed?: number;       // Optional seed for variation
}
```

Multi-octave noise with configurable octaves and lacunarity. Returns values in [0, 1].

#### Ridged Noise

```typescript
ridgedNoise(x: number, y: number, options?: FbmOptions): number
```

Creates sharp ridges by taking absolute value of signed noise. Useful for cracks and edges.

#### Domain Warping

```typescript
domainWarp(x: number, y: number, strength?: number, options?: FbmOptions): { x: number; y: number }
warpedFbm(x: number, y: number, warpStrength?: number, options?: FbmOptions): number
```

Warps input coordinates before sampling noise for organic shapes.

#### Worley (Cellular) Noise

```typescript
worley(x: number, y: number, options?: {
  scale?: number;
  seed?: number;
  jitter?: number;
}): { f1: number; f2: number; cellId: number }

worleyPuddle(x: number, y: number, options?: { scale?: number; seed?: number }): number
worleySnow(x: number, y: number, options?: { scale?: number; seed?: number }): number
```

Cellular noise for puddle cells and snow clumps. Returns distance to closest and second-closest points.

#### Curl Noise

```typescript
curlNoise(x: number, y: number, options?: FbmOptions): { x: number; y: number }
snowStreak(x: number, y: number, windDir?: number, options?: FbmOptions): number
```

Divergence-free flow for wind-drifted snow streaks.

### Seed Generation

```typescript
seedFromPosition(x: number, y: number, z: number): number
seedFromInstanceMatrix(elements: number[]): number
```

Generate per-instance seeds from world position or instance matrix.

### Quality Presets

```typescript
const NOISE_BUDGETS = {
  low:    { octaves: 2, textureSize: 256 },
  medium: { octaves: 3, textureSize: 512 },
  high:   { octaves: 4, textureSize: 1024 },
};
```

## Mask Contracts

All masks return values in [0, 1] and are deterministic.

### Snow Mask

```typescript
snowMask(x: number, y: number, z: number, snowCover: number, options?: MaskOptions): number
```

Coverage broken up by fbm, thicker in sheltered spots and along curbs.

- Input: World coordinates (metres), snowCover (0-1)
- Output: Snow coverage at point (0-1)
- Increases monotonically with snowCover

### Dirt Mask

```typescript
dirtMask(x: number, z: number, options?: MaskOptions): number
```

Grime patterns in gutters, near walls, behind wheels.

- Input: World XZ coordinates (metres)
- Output: Dirt intensity (0-1)

### Puddle Mask

```typescript
puddleMask(x: number, z: number, wetness: number, options?: MaskOptions): number
```

Worley cells warped by fbm, filled as wetness rises.

- Input: World XZ coordinates (metres), wetness (0-1)
- Output: Puddle depth (0-1)
- Returns 0 when wetness <= 0.05
- Increases monotonically with wetness (on average)

### Wet Patch Mask

```typescript
wetPatchMask(x: number, z: number, wetness: number, options?: MaskOptions): number
```

Damp areas that are not full puddles.

- Input: World XZ coordinates (metres), wetness (0-1)
- Output: Wetness at point (0-1)
- Excludes areas that are full puddles

### Ice Patch Mask

```typescript
icePatchMask(x: number, z: number, snowCover: number, wetness: number, options?: MaskOptions): number
```

Ice patches where snow is thin or packed.

- Input: World XZ coordinates, snowCover and wetness (0-1)
- Output: Ice coverage (0-1)
- Returns 0 when both snowCover <= 0.05 and wetness <= 0.1

### Combined State

```typescript
surfaceStateAt(x: number, y: number, z: number, wetness: number, snowCover: number, options?: MaskOptions): SurfaceState

interface SurfaceState {
  snow: number;
  dirt: number;
  puddle: number;
  wetPatch: number;
  ice: number;
}
```

## Using Puddle Mask from Other Modules

The puddle mask is published for Codex SSR and other modules to read.

### In GLSL Shaders

Include the noise and mask GLSL chunks:

```glsl
// In your shader
#include <surfaces_noise>
#include <surfaces_masks>

uniform float uSurfaceWetness;
uniform float uSurfaceSeed;
uniform int uSurfaceOctaves;

void main() {
  vec2 worldXZ = vWorldPosition.xz;
  float puddle = surfPuddleMask(worldXZ, uSurfaceWetness, uSurfaceOctaves, uSurfaceSeed);
  
  // Use puddle value for reflections, etc.
}
```

### In TypeScript

```typescript
import { puddleMask, NOISE_BUDGETS } from '../surfaces';

const wetness = 0.5;
const quality = 'medium';
const seed = 0;

// Sample puddle mask at world coordinates
const puddle = puddleMask(worldX, worldZ, wetness, {
  quality,
  seed,
});
```

## GLSL Chunks

The module exports GLSL string chunks that match the TypeScript functions:

```typescript
import { getNoiseGlsl, NOISE_GLSL_FULL } from '../surfaces';

// Get quality-appropriate GLSL
const glsl = getNoiseGlsl('medium'); // or 'low', 'high'

// Or use the full set
const fullGlsl = NOISE_GLSL_FULL;
```

Available chunks:
- `NOISE_GLSL_COMMON` - Hash and fade functions
- `NOISE_GLSL_VALUE` - Value noise
- `NOISE_GLSL_GRADIENT` - Gradient noise
- `NOISE_GLSL_FBM` - FBM with configurable octaves
- `NOISE_GLSL_RIDGED` - Ridged noise
- `NOISE_GLSL_DOMAIN_WARP` - Domain warping
- `NOISE_GLSL_WORLEY` - Worley/cellular noise
- `NOISE_GLSL_CURL` - Curl noise
- `NOISE_GLSL_SNOW_BREAKUP` - Snow breakup pattern
- `NOISE_GLSL_PUDDLE` - Puddle shape
- `NOISE_GLSL_SEED` - Seed generation helpers

## Toggle System

The module exposes controls at `window.__fx.surfaces`:

```typescript
// Feature toggle
window.__fx.surfaces.setEnabled('noise', true);

// Get current toggles
window.__fx.surfaces.toggles(); // { noise: boolean }

// Get stats
window.__fx.surfaces.stats();
```

Feature IDs: `noise`, `normals`, `roughness`, `ao`, `layers`, `weatherPolish`
Storage key: `toronto-fx-surfaces`

## Ambient occlusion

Screen space AO is not used. Only the postfx lane owns the final render, so this module places instanced ground decals instead of a depth prepass.

- Trees get a wide, light canopy blob and a tighter trunk blob.
- Props, curbs, and building bases get smaller contact strips. Curb strips sit on the road beside the curb and clear the 0.14 m curb top.
- Water is skipped.
- Car shade stays on while `car-contact-shadows` is visible. The decal reaches past the body, and its falloff stays strong outside the silhouette so the contact ring reads in chase view.
- Darkening is capped at 34 percent per decal and tinted toward the sky colour. Canopy and curb decals use enough strength to reach that cap at the contact centre.
- Instances are chunked and faded with distance. Ground decals stay unculled because instance bounds otherwise sit at the origin, far from the race start.
- Contact shade is drawn after wet, polish, and roughness overlays so later ground layers do not cover it.

Presets: low 320 instances / 70 m, medium 720 / 110 m, high 1400 / 170 m. High uses at most 4 extra draws through chunked instancing plus the car batch when cars are near.

## Layered materials

`layers.ts` stacks snow settling, wet porous darkening, rust strips, and paint scratch maps. Snow sits on upward faces, sidewalks, and curb tops, and stays thinner on the driven road. Porous concrete and brick darken in rain. Glass stays nearly unchanged. Car paint clones stay inside this folder and add thin scratch lines on the cloned paint.

Rain haze lifts the wet chase road. After wetness settles, surfaces multiply the rain road from luma 125.4 to 82.0, a 34.6 percent cut versus the same rain frame with wet layers and polish off. With reflections off, the rain road falls from luma 72.7 to 62.5, a 13.9 percent albedo cut. The dry chase road sits at luma 18.9. Rain with reflections off still leaves the darkest road pixels near luma 55. Pulling the rain road 15 to 35 percent below the dry road, or lifting the reflections-off albedo cut to 15 percent, needs lighting and postfx tuning outside this lane. A heavier wet multiply pushed the chase cut over 35 percent and still left the albedo cut under 15 percent. The wet multiply stays mild enough that reflection toggles still change the wet road.

## Rain and snow polish

`weather.ts` maps wetness and snowCover onto puddle fill and ripple strength, and smooths weather changes so the chase view does not jump in a single frame. Rain puddles get animated ripple rings. Snow wheel paths pick up a slush tint. The surfaces panel shows the live wetness and snowCover readout.

## Draw cost

Snow breakup, normal detail, and roughness overlays draw after the snow coat so later layers do not cover them. Overlay meshes are tagged `userData.kind = "contact"` so the lighting shadow scan does not redraw them into cascade maps. Road overlays also keep only the triangles within 130 m of the camera. Dirt, snow, puddle, and wet masks are baked into a 256 px camera-local texture and sampled by the overlay shaders. Asphalt height is baked into a 768 px texture so the normal overlay can sample relief instead of recomputing noise on every road pixel. The roughness overlay draws in rain and snow, where wet and ice highlights matter, and stays off on a dry road.

## Quality Presets

| Preset | Texture Size | Octaves |
|--------|-------------|---------|
| low    | 256         | 2       |
| medium | 512         | 3       |
| high   | 1024        | 4       |

## Acceptance Criteria

1. **Snow breakup**: Luma std dev of snow-covered ground rises 25%+ over flat look, mean luma within 8%. On the live chase crop of road and sidewalks, noise only versus the flat look raises std by 39.5 percent and moves mean luma by 2.2 percent. The road crop raises std by 28.3 percent and moves mean luma by 7.1 percent. The right sidewalk crop raises std by 121 percent, but its mean luma moves by 16.5 percent, which is outside the 8 percent mean bar. That right sidewalk mean is the remaining gap.

Last chase round, HUD hidden:
- Rain road mean luma 80.4 versus dry 18.9. Settled chase cut versus wet layers off is 34.6 percent. Reflections-off albedo cut is 13.9 percent. The rain haze floor keeps the rain road brighter than dry.
- Rain puddles stay dark. Road pixels above luma 180 fall from 15.0 percent with wet layers off to 0.1 percent with surfaces on.
- Snow road crop fraction 23.4 percent. Wheel paths are 26.9 percent darker than curb tops.
- Chase snow flakes stay visible after the base sprites hide. Flake toggle mean abs delta is 6.63. Snow wheel spray is live at 112 instances at 86 km/h, with spray toggle mean abs delta 43.1.
- Ice highlight p95 rises 8.9 percent, from 205.4 to 223.7.
- Dry asphalt 64x64 tile std rises 21.5 percent, from 10.15 to 12.32. Snow track cross-section range is 143.4 with normals on and 140.4 with normals off. The snow slope cap is 0.068. The remaining range is the cleared lane against the snow banks.
- Left curb contact drops 17.9 percent on dry and 32.5 percent in snow. Car contact drops 22.5 percent on dry and 19.2 percent in snow. Dry asphalt is already near luma 19, so the dry curb drop is a few luma levels.
2. **Organic puddles**: Fewer than 5% of mask boundary pixels on the old 0.28 grid
3. **Determinism**: CPU and GLSL agree within 1/255 at 64 sample points
4. **No tiling**: No visible tiling within 150m of chase camera
5. **Performance**: At most 2 draw calls added, at most 0.4ms GPU (or 4% frame)
