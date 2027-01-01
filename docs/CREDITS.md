# Credits

This stage uses original work, permissively licensed libraries, and OpenStreetMap data.

## Libraries

- Three.js, MIT License. Rendering.
- Vite, MIT License. Dev server and production build.
- Vitest, MIT License. Headless simulation tests.
- Playwright, Apache License 2.0. Browser drive test.
- TypeScript, Apache License 2.0. Language and typecheck.
- tsx, MIT License. Local measurement script.

## Map data

Downtown streets, buildings, the harbour shoreline, and street names come from OpenStreetMap.

Map data (c) OpenStreetMap contributors. The data is available under the Open Database License (ODbL): https://www.openstreetmap.org/copyright

Building heights and unmatched downtown footprints also use the City of Toronto 3D Massing 2026 extract. Contains information licensed under the Open Government Licence - Toronto: https://open.toronto.ca/open-data-licence/


Facade photographs are CC0 from ambientCG: Facade006, Facade018A, Bricks097, and Concrete034. https://ambientcg.com/

Glass reflections use the CC0 HDRI Syferfontein 18d Clear (Pure Sky) from Poly Haven. https://polyhaven.com/a/syferfontein_18d_clear_puresky

The repository stores a baked local extract in `data/toronto/city.json`. The game does not call a live map service. Raw OSM tiles are not committed.

Landmark checks use independent published coordinates for the CN Tower, Rogers Centre, Union Station, Toronto City Hall, Nathan Phillips Square, and the Gooderham Building. Those checks do not reuse the baked landmark table as the reference.

## Original assets

- Four fictional cars: Harbor GT, Lakeshore RS, Queen Compact, and Don Valley V8. Meshes are built in code from each car's dimensions and paint colors.
- Hero chase car: a cleaned and re-rigged CC-BY 4.0 base model. Source: CarConcept by Eric Chadwick, (c) 2024 Darmstadt Graphics Group GmbH, Creative Commons Attribution 4.0, https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept. Based on Concept Car 004 by Unity Fan, CC0. The mesh was cleaned, re-rigged with separate steer and spin pivots, and exported as game LODs. It is not a from-scratch build. Khronos and 3D Commerce logos were removed. Studio proof lighting uses the CC0 HDRI studio_small_09 from Poly Haven.
- Proving ground surfaces, lane marks, and barriers are generated in code.
- Toronto roads, sidewalks, curbs, lane markings, streetcar tracks, facades, signs, signals, barriers, and landmark meshes are generated in code from the baked extract.
- HUD layout, menus, minimap, dashboard, and the favicon are original.
- Race rules, AI driving, ghost lap, weather, tires, fuel, drafting, and damage are original simulation code.
- Engine, wind, rain, tire squeal, shift, collision, and opponent sounds are original Web Audio synthesis. No recorded samples are used.
- Weather particles, tire smoke, spray, skid marks, street lights, and time-of-day lighting are generated in code.

No real car-brand or sponsor marks are included.
