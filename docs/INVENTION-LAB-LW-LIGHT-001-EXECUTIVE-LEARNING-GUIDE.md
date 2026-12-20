# LW-LIGHT-001 — Learning to See Light

**Executive learning guide · Invention Lab · Session of November 29–30, 2026 (Pacific time)**

> The inventions become our curriculum. The pipeline becomes our laboratory. Curiosity becomes our teacher.

## 1. The big idea

Tonight we turned a mechanical window into an interactive scientific experiment. Instead of only admiring its design, we can ask what happens when sunlight encounters it, change the angle of its thirteen linked slats, and see how the answer changes.

The achievement is not that we can draw beautiful light rays. It is that we can connect a precisely defined object, a mathematical model, a numerical experiment and a human-friendly 3D experience. This is a reusable way of learning science through inventions of our own.

**Question:** How much direct sunlight is geometrically blocked by the window, and how does the answer depend on the sun and the slats?

**Answer:** There is no universally best slat angle. The relative direction of the sun matters, and the finite window has edges that an ideal mathematical model does not.

## 2. What we built — two experiences, one design

| Experiment | What you can do |
| --- | --- |
| LW-SHADE-002 | Explore a clean 3D engineering model, inspect the 51 components, move the linked slats, and explode/reassemble the mechanism. |
| LW-LIGHT-001 | Explore the same CAD-derived window with light rays, a side-section diagram, charts, an aperture footprint and scientific measurements. |

Neither replaces the other. The original 1200 × 1500 × 100 mm window has 13 slats, 60 mm chord (front-to-back depth), 4 mm thickness, 80 mm center spacing and 0–60° synchronized motion. Both experiences reuse the same authoritative design rather than creating separate, drifting models.

The scientific experiment lives in [PR #49](https://github.com/heyitschien/threejs-experiment-animations/pull/49). The preview portal lives in [PR #30](https://github.com/heyitschien/threejs-experiment-animations/pull/30). The original mechanical baseline remains frozen at `invention-lab-v1.0`, commit `b1a2d6c79b5a74db34a0f0212d9888db55037448`.

## 3. Why the interface was designed this way

The experiment brief specified that we should observe, manipulate, measure, compare and discover. ChatGPT coordinated the scientific question, data provenance, validation and interaction requirements; Antigravity implemented the Python study and browser experience, including the visual arrangement. The exact visual design was the agent's implementation decision, not a pre-drawn blueprint.

The dashboard combines different representations because no single view tells the whole story. The 3D scene gives intuition; the section reveals geometry; the graph exposes patterns; the numbers allow comparison; the footprint shows spatial distribution. Live controls make those ideas tangible.

## 4. How the scientific machine works

```mermaid
flowchart TD
  A[Authoritative CAD geometry and STEP poses] --> B[OCP reads precise surfaces and creates mesh]
  B --> C[Python and VTK test rays against mesh]
  D[NumPy sampling and mathematical reference] --> C
  C --> E[JSON and CSV results and provenance]
  A --> F[Existing CAD-derived GLB visual asset]
  E --> G[Three.js interactive optics viewer]
  F --> G
  G --> H[Human exploration and new questions]
```

Think of the tools as a laboratory team:

| Tool | In everyday language | Its actual job here |
| --- | --- | --- |
| CadQuery / CAD | The precise object | Defines the window dimensions, surfaces and part positions. |
| STEP | A transferable engineering drawing in 3D | Carries the authoritative geometry and the three frozen poses (0°, 25°, 60°). |
| OCP (Open CASCADE bindings) | The geometry translator | Reads STEP assemblies and tessellates curved and flat surfaces into small mesh faces for intersection testing. |
| Python | The experiment coordinator | Loads geometry, defines scenarios, runs calculations and saves results. |
| NumPy | The mathematical calculator | Works efficiently with arrays of sample points and vectors, computes directions and reference calculations, and summarizes outcomes. |
| VTK (Visualization Toolkit) | The collision-measuring instrument | Uses a spatial search structure, vtkStaticCellLocator, to efficiently test whether a ray intersects a triangulated opaque CAD surface. |
| JSON / CSV | The scientific notebook | Stores scenarios, numerical results and maps; manifests bind results to their source inputs. |
| Blender / GLB | The visual representation | The earlier CAD-to-GLB workflow supplies the existing browser-ready model; the optics study reuses it unchanged. |
| Three.js | The interactive laboratory | Displays the window, responsive controls, ray graphics, graphs and precomputed scientific evidence. |

### A ray experiment, step by step

Imagine a sheet of glass covered with tiny sampling points. For each point, trace a line back toward the sun and ask whether it encounters an opaque slat, frame or other modeled obstruction before reaching the exterior. A blocked sample represents a small portion of the aperture where direct sunlight cannot arrive unobstructed. Count the blocked samples and divide by the total.

The production grid contains 271 × 523 = **141,733 sample rays** per finite scenario across the same 1080 × 1060 mm glazing aperture. The finer comparison uses 574,001 rays. This is geometric sampling, not a photon-by-photon simulation. The glass transmission, scattered light and indoor reflections are not modeled.

A second, simple mathematical reference treats the slats as an infinite repeating pattern. It is useful because it gives us an independently understandable answer to compare with finite CAD geometry.

### Is Python running while I move the slider?

No. Python/VTK runs offline and saves results. The browser loads those results and updates the scene interactively. The periodic mathematical model and schematic section can respond continuously in JavaScript; finite CAD measurements only appear for computed scenarios. At intermediate slat angles the finite values are marked stale, and a footprint is shown only when a matching precomputed map exists. The visual lighting is illustrative. A smooth animation is not proof that a new scientific solve occurred.

## 5. Tour the dashboard

| Panel | How to read it |
| --- | --- |
| 3D window | Orbit and inspect the CAD-derived model; toggle sample beam rays. See the relationship between the sun and the slats. |
| Y–Z cross-section | Side view that simplifies the geometry. Outdoors is −Y, indoors +Y, up +Z. Orange indicates slat interception, turquoise passing rays, gray other obstructions in the section legend. |
| Blocked % vs sun elevation | Read the horizontal axis as sun height and the vertical axis as direct-beam blockage. Solid curves represent sampled finite CAD cases; dashed curves the ideal periodic model. The chart is for normal horizontal incidence. |
| Glazing aperture footprint | Shows *where* sampled light is blocked or passes at the glass plane. Select a supported pose and sun preset to see it. Unavailable is an honest missing-data state. |
| Direct beam readout | Compare ideal repeating slats, finite slats only, full opaque window, and the same window with slats removed. Incremental blockage isolates the contribution of the slats. |
| Controls | Slat angle θ changes the mechanism; elevation α changes the sun height; relative azimuth γ changes the horizontal direction from the outward window normal. Night, behind-window and grazing cases check the model's boundaries. |

## 6. Three experiments to play with

Use normal azimuth (0°) and select the exact STEP presets.

| Sun elevation | Slat angle | Finite slats only: blocked | What to notice |
| --- | --- | --- | --- |
| 60° | 0° | 85.64% | Flat slats intercept steep sun. |
| 60° | 60° | 8.21% | Light travels almost parallel to the slats, so much more passes. |
| 0° | 60° | 65.51% | Steep slats intercept much more low-angle light. |

These are reported geometric blockage percentages from the pinned experiment, not measured daylight, heat or glare performance.

**Discovery A — the textbook model is not the whole story.** At 60° sun and 0° slats, the infinite pattern predicts 100% blockage. Finite slats block 85.64%; the full opaque window blocks 91.76%. Some rays pass above the highest slat, producing an approximately 146 mm upper bypass band in the model. This suggests a design question: could a modest upper shade or a different slat position reduce bypass without sacrificing other benefits?

**Discovery B — more tilt does not mean more shading.** When the sun's profile angle aligns with the slat angle, the slats present a narrow profile to incoming light. Adaptive shading must consider sun direction, not simply a more closed-looking window.

**Discovery C — numerical sampling can fool us.** A regular ray grid aligned with the 80 mm slat pitch missed thin slats in one case. Changing to grids that avoid repeated alignment and checking resolution convergence exposed and corrected that numerical artifact. A result can be beautifully rendered and still be wrong; this is why the experiment has controls.

## 7. What evidence do we have?

The original Antigravity build and subsequent local review report:

- 78 sweep cases, with all 78 periodic formula values recomputed in a fresh local review (maximum rounding difference 0.0000005 as a fraction).
- Periodic ray vs analytical maximum difference 0.0968 percentage points; finite production vs finer-grid convergence difference 0.2346 percentage points.
- Python tests 8/8, optics unit tests 3/3, baseline checks 20/20 and shade unit tests 3/3 passing.
- Five of five scientific data hashes matched; wrong rotation sign, no-slat, boundary and tampered-file controls were exercised.
- Desktop and mobile-emulation browser checks reported zero errors. The owner directly explored the working local viewer.

The local review reported no critical defects. This is useful computational verification, not physical validation. The remote job still used `project-native-none` (no registered independent control-plane validator); the fresh agent review is not equivalent to a trusted standalone verifier. The coordinator inspected the committed case study, PR state and reports, but did not independently rerun the Mac's finite-ray solver.

The study does **not** establish lux, diffuse daylight, reflection, glass transmission, glare, thermal comfort, energy savings, airflow, structural safety or manufacturability. Finite simulations are limited to supported CAD poses and scenarios; mobile checks are emulation, not a physical phone test.

For exact equations, inputs, tolerances and commands, see the [technical case study](INVENTION-LAB-LW-LIGHT-001-CASE-STUDY.md) and [experiment README](../experiments/invention-lab/lw-light-001/README.md). Numerical evidence is pinned to implementation commit [48cbffd2](https://github.com/heyitschien/threejs-experiment-animations/tree/48cbffd2ccf4bb0334643ac872d817f9c63eb152).

## 8. Why this matters beyond the window

We have demonstrated the four-layer Invention Lab method for a bounded scientific question:

1. **Imagination:** invent and ask a meaningful question.
2. **CAD / geometry:** establish precise, shared geometry.
3. **Simulation:** use an appropriate mathematical or numerical instrument.
4. **Interaction and validation:** explore the output, compare with references, test failure cases and learn.

One authoritative design. Multiple scientific representations. Traceable evidence.

The approach can transfer to aircraft wings (airflow), bicycle frames (stress), shelters (light and heat), or articulated mechanisms (motion). But VTK is not a universal physics solver. Airflow, structural stress, heat and mechanics require appropriate domain solvers, physical assumptions, boundary conditions and validation. The reusable capability is the geometry-to-evidence-to-interaction workflow, not a claim that today's solver handles every science.

## 9. Session close — preserve the laboratory

Antigravity's final portal report confirms separate local routes for four experiments. GitHub PR heads were verified by the coordinator; actual local QA and server availability are worker-reported.

| Experience | Local link |
| --- | --- |
| Unified portal | [4180 home](http://127.0.0.1:4180/) |
| OCTO | [Open](http://127.0.0.1:4180/octo/) |
| LW-SHADE-001 | [Open](http://127.0.0.1:4180/lw-shade-001/) |
| LW-SHADE-002 | [Open](http://127.0.0.1:4180/lw-shade-002/) |
| LW-LIGHT-001 | [Open](http://127.0.0.1:4180/lw-light-001/) |
| Standalone optics | [4182](http://127.0.0.1:4182/) |

Local URLs require the relevant server to be running on the Mac. They are not permanent public URLs. The existing [private Cloudflare preview](https://invention-lab-preview.heyitschien.workers.dev) remains unchanged; the integrated four-route portal has not been deployed. PR #30 at `6be883e2c240a87945bf0543fab21dfa8898b613` and PR #49 remain separate drafts. The integrated local package (both branches) reportedly contains 56 files, 22.79 MB, passes desktop/mobile QA with zero errors, and preserves the frozen GLB and data hashes. The portal-only branch contains three experiment routes; the fourth requires the optics source. No merge or deployment was requested tonight.

To relaunch standalone optics from a checkout containing PR #49 with approved dependencies:

```sh
npm run lw-light-001:build && npm run lw-light-001:serve
```

To relaunch the portal from an integrated checkout containing both PRs, with the approved lab environment:

```sh
"$LAB_NODE" scripts/package-private-preview.mjs --verify --serve --port 4180
```

## 10. Resume here next time

Read [tracker #33](https://github.com/heyitschien/threejs-experiment-animations/issues/33), [roadmap PR #32](https://github.com/heyitschien/threejs-experiment-animations/pull/32) and [M2.1 issue #37](https://github.com/heyitschien/threejs-experiment-animations/issues/37).

Next question: **What happens to sunlight after it enters a room?** Ladybug will help establish solar position, Honeybee will describe the room and optical scene, and Radiance will solve light transport and calculate illuminance under stated assumptions. We will reuse our CAD and Three.js capabilities.

The local inventory reports these instruments are not yet installed and about 20 GiB disk space remains. Resume with exact version/license/compatibility pinning, a small isolated runtime and a known-scene benchmark proposal. No provisioning or remote dispatch is authorized by this guide. No need to perfect tonight's viewer before learning the next thing.

There is no obligation to finish every invention. Tonight's meaningful stopping point is a working, playable geometric optics laboratory and a deeper understanding of light.

*To remain a student without feeling confined to a classroom. To become an inventor without needing to manufacture anything. To practice science without losing your artistic imagination. To grow older without growing less curious.*
