# Particles FX Module

GPU instanced weather and wheel particles for rain spray, snow powder, and tire smoke.

## Toggles

Storage key: `toronto-fx-particles`
Exposed at `window.__fx.particles`.

- `wheelSpray`: spray, powder, and smoke from each wheel
- `weatherParticles`: rain streaks and drifting snow

Off restores the base `RaceEffects` points.

## Preset caps

| Preset | Total particles |
| --- | ---: |
| low | 1000 |
| medium | 4000 |
| high | 10000 |

The system uses three draws: weather, spray, and smoke. Simulation of position, life, and size runs in the vertex shader. The CPU only spawns into a ring buffer. Rain streaks stay thin, and wheel spray uses larger, softer quads so the plume reads as mist or powder.

Menu rain and snow keep the base particle counts so the preview still reports more than 20 particles. While this module is on, the base weather and spray points are hidden.
