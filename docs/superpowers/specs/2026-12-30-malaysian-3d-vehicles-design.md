# Project B Design Spec: Real 1:1 Malaysian 3D Vehicle Fleet

## Goal

Replace the low-fidelity extruded procedural vehicle blocks in `src/actors/fleet.ts` and `src/actors/kapcai.ts` with self-generated 1:1 textured Malaysian 3D vehicle `.glb` models (zero Sketchfab, zero external account tokens) while staying within the desktop (`<= 450` draw calls, `<= 2.5M` triangles) and mobile (`<= 180` draw calls, `<= 600K` triangles) budgets and `< 20 MB` `dist/` size cap.

## Pipeline & Assets (`public/models/vehicles/`)

1. Studio reference generation via Nano Banana (pearl-white neutral studio renders for selective paint tinting, plus unbranded KL transit bus livery).
2. 3D shape reconstruction (`hunyuan3d-dit-v2-0`, `octree_resolution=384`) and multi-view UV PBR texture painting (`hunyuan3d-paint-v2-0-turbo`) on Google Colab Pro+ NVIDIA L4 GPU, followed by immediate runtime teardown.
3. Canonical orientation alignment (`+Z` forward, `+Y` up, grounded `y = 0`), millimeter-accurate KL proportions, smooth vertex normals, and dual LOD exports (desktop HI + UV-preserving PyMeshLab mobile LO):
   - `y15zr.glb` (`12,000` faces, `597 KB`) / `y15zr-lo.glb` (`4,200` faces, `325 KB`): Player hero Yamaha Y15ZR ("Ysuku").
   - `myvi.glb` (`3,600` faces, `190 KB`) / `myvi-lo.glb` (`1,300` faces, `106 KB`): Perodua Myvi Gen 3 facelift.
   - `saga.glb` (`3,600` faces, `180 KB`) / `saga-lo.glb` (`1,300` faces, `98 KB`): Proton Saga MC2 (civilian, KL Teksi, and POLIS patrol sedan).
   - `vellfire.glb` (`3,800` faces, `184 KB`) / `vellfire-lo.glb` (`1,300` faces, `95 KB`): Toyota Vellfire AH30 executive MPV.
   - `kl_bus.glb` (`4,200` faces, `252 KB`) / `kl_bus-lo.glb` (`1,500` faces, `125 KB`): KL low-floor city transit bus.
   - `ex5.glb` (`3,400` faces, `223 KB`) / `ex5-lo.glb` (`1,200` faces, `126 KB`): Honda EX5 Dream commuter and TapauNow delivery kapcai.

## Runtime Architecture

- `src/actors/vehicle_models.ts`: Cached browser-only `GLTFLoader` asset registry (returns `null` cleanly in Node/Vitest) plus a custom `onBeforeCompile` selective paint-mask PBR material that isolates neutral pearl-white body panels via linear luminance and chroma while shielding dark tinted windows, tires, chrome grilles, wheel-arch alloys, and colored tail lights from paint tinting.
- `src/actors/fleet.ts`: Swaps all 6 instanced traffic slots seamlessly to real GLB meshes once fetched, skipping redundant procedural wheel/window/trim boxes while retaining grounded contact shadows, HDR bloom headlights/brake lights/sirens, Malaysian rear plates, taxi lamps, POLIS decals, Tapau boxes, and seated traffic riders.
- `src/actors/kapcai.ts`: Swaps the procedural bike chassis seamlessly to the 1:1 Yamaha Y15ZR GLB inside `chassis` with live Bengkel paint and rim tinting, keeping rider two-bone IK, wheelie/superman poses, exhaust smoke, and shared-asset-safe disposal across repeated Bengkel opens.
