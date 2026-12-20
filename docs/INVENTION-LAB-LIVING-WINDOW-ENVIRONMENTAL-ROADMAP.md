# Living Window — environmental science research roadmap

**Proposed follow-on curriculum · 2026-11-28 · documentation only, not execution authorization**

## Objective and starting point

Use the existing Living Window as a reusable scientific testbed to extend the Invention Lab from geometry and kinematics into optics, architectural daylight and fluid dynamics. Preserve the joy of inquiry rather than impose a product completion obligation. The frozen `invention-lab-v1.0` baseline is a sufficient starting point for optics: 51 named CAD bodies, thirteen linked slats, 0–60° motion, 60 × 4 mm slat section, 80 mm pitch, 1200 × 1500 × 100 mm frame. The baseline is not a completed climate-responsive product. Its passive vent bodies omit the original screen and damper envelopes; no physical ventilation, filtration, thermal, structural or automation claims follow from its kinematic tests.

Read [baseline acceptance](INVENTION-LAB-V1-BASELINE-ACCEPTANCE.md), [Living Window case study](INVENTION-LAB-LW-SHADE-002-CASE-STUDY.md), [four-layer architecture](INVENTION-LAB-ENGINEERING-ARCHITECTURE.md), [technology adoption](INVENTION-LAB-TECHNOLOGY-ADOPTION.md), [tool landscape](INVENTION-LAB-TOOL-LANDSCAPE.md) and the [original engineering brief](../reference/invention-lab/living-window/v0.2/ENGINEERING_BRIEF.md). The integrated starting record is main at b1a2d6c79b5a74db34a0f0212d9888db55037448. Pin the actual approved starting revision for each future experiment; do not alter the existing baseline tag or artifacts.

## Architecture: Python-orchestrated Radiance daylight simulation

Radiance (not Radiant) is a separate specialist light-transport engine, not a Python module or a Blender lighting mode. Python prepares geometry, optical materials, solar/sky inputs and sensor positions, invokes pinned solver executables, parses numerical results and records provenance. Start with existing Python/NumPy for direct ray intersection; adopt Radiance only at the room milestone. Ladybug's Sunpath can provide solar altitude and azimuth from location/date/time; weather/sky data are separate inputs. Honeybee-Radiance is the preferred higher-leverage architectural workflow candidate for milestone 2, subject to the reuse-first comparison below; direct CLI remains the reference/fallback. No need to adopt Rhino/Grasshopper or install the entire ecosystem.

```mermaid
flowchart TD
  A[Approved CAD source and STEP poses] --> B[Blender to GLB visual asset]
  A --> C[CAD-derived analysis geometry and explicit optical surfaces]
  D[Python: parameters, time, location, sky, materials] --> E[Analytical rays or Radiance CLI]
  C --> E
  E --> F[Versioned numeric results and provenance]
  B --> G[Three.js room and interactive window]
  F --> G
  G --> H[Human exploration and independent review]
```

One source of dimensional truth, separate visual and scientific representations. Do not substitute display materials for measured optical properties: alpha is not visible transmittance, and RGB display color is not physical reflectance. Record coordinate conversion, units, component identity, orientation, pose and simplifications. The existing viewer creates directional/ambient/fill lighting and GPU shadow maps; its transparent glass is excluded from casting/receiving shadows. Blender exports meshes and materials, not its studio lights. Keep this real-time preview useful and distinguish it explicitly from solver results.

## Milestone 1 — LW-LIGHT-001: quantitative direct sunlight

**Question:** How much of a direct beam incident on the window aperture is geometrically blocked as slat angle and sun direction vary?

- Reuse the existing CAD parameters and named slat geometry; independent Python ray/rectangle or mesh intersections, with finite aperture/edge effects explicitly handled in the full model. Compare against the same aperture with slats removed.
- Freeze a simple periodic 2D analytic fixture first, then compare the full finite window. CAD convention: +Y indoors, +Z up, slat rotation -theta about +X; for normal-horizontal solar incidence, incoming ray slope dz/dy = -tan(alpha). In an infinite array of opaque rectangular slats of chord c, thickness t and pitch p, the projected blocked fraction is min(1, [c abs(sin(alpha-theta)) + t abs(cos(alpha-theta))]/[p cos(alpha)]) for 0 <= alpha < 90 degrees. Validate signs against CAD poses; oblique azimuth requires the correct profile angle or full 3D rays. Exclude sun behind the window and night from incident-beam ratios; handle grazing singularities explicitly. The earlier conversational schematic had an unverified angle-sign convention and is not evidence.
- Sweep the permitted angles and representative sun positions; report direct blocked/passing fractions, beam footprint and convergence with ray/sample resolution. Proposed acceptance: independent formula and ray result agreement within 1 percentage point on controlled periodic fixtures after convergence; limiting cases, wrong sign and missing-slat controls; declare tolerances before running. For finite CAD, report actual comparison and edge differences instead of forcing periodic equality.
- Deliver a reproducible Python CLI, scenario JSON, result CSV/JSON and an interactive cross-section/heatmap or overlay linked to the existing viewer. No Radiance install required to learn this first lesson. No claims about lux, diffuse sky, heat gain or annual savings.

## Milestone 2 — Living Room daylight laboratory

**Question:** How do actual window geometry, sky, time, orientation and interior surfaces affect light distribution in a room?

Start with a single rectangular room (proposed reference 4 m wide × 5 m deep × 2.7 m high; sill 0.6 m; existing window, no additional openings). Explicitly configurable room dimensions, wall/floor/ceiling reflectances, independently defined glazing visible transmittance, opaque slat material, geographic location (Los Angeles default), date/time/timezone, window azimuth, and slat angle. Use a simple furnished or unfurnished Scandinavian/Japanese-inspired room for visual context; furnishings excluded from the scientific model unless explicitly represented. Display which parameters are visual-only versus physically modeled.

1. Evaluate a pinned native Radiance build in an isolated environment, after approval. First benchmark a simple known light/geometry case and check actual installed binaries. Use Python to export CAD-derived surfaces and create Radiance material/sky files. Use appropriate sky conditions (e.g. a controlled clear sky, later weather-based sky with documented data), compile via oconv, and compute workplane illuminance using rtrace irradiance mode and documented RGB-to-photometric conversion. Use rpict for matched scientific render if useful; rcontrib/daylight coefficients later for repeated scenarios. Prefer Ladybug/Honeybee-Radiance for the room study if the bounded comparison below passes; use direct CLI as the reference/fallback. Record Radiance version, solver flags, input hashes and runtime.
2. Compare identical room, glazing, sky, and sensor grid with/without shades, at representative angles and times. Report horizontal illuminance in lux, sensor coordinates, mean/min/max and distribution, direct sun footprint, and stated material/sky assumptions. Glare, annual daylight metrics and thermal gain require separate appropriately defined methods; do not infer them from lux alone.
3. Cross-check direct-only results against milestone 1 where geometry and inputs agree. Use an analytical fixture and sensitivity/convergence to sensor resolution and solver parameters (proposed target under 5% change in selected stable aggregate metrics, freeze thresholds and treatment of near-zero values before execution). Test no-sun/night, unobstructed case, opaque obstruction, stale-result rejection and coordinate/orientation mapping. No physical measurement validation claimed.
4. Provide an attractive Three.js room with the actual existing CAD-derived window, interior/exterior camera modes and controls for location, date/time, season, orientation, slat angle, glazing, surface reflectance/color and room dimensions. Visual changes can be immediate, but scientific overlays must be computed for the exact configuration or clearly marked as precomputed/interpolated within a validated domain. Initially use a small precomputed scenario library and offline solver CLI; custom scenarios require explicit new solver runs, not a public compute backend. Mark stale/unavailable overlays when parameters change. Provide lux legend, sensor grid, numeric comparison and reproducible run IDs. Scientific and visual modes must be distinguishable.

Outcome: a reusable geometry-to-optics-to-interaction workflow, applicable to Living Shelter and other solar-adaptive inventions. A beautiful result is desirable, but scientific credibility does not depend on photorealism.

## Milestone 3 — breathing chamber / pressure-flow

**Question:** What airflow can the original vent geometry support, and what is the cost of screens, baffles and filtration?

- Return to the archived v0.2 vent section; the latest shade-only CAD preserves baffles/canopy but omits insect screen and damper. Build a separate parametric vent coupon, proposed 300 mm wide, preserving slot/section proportions where appropriate. Compare bare opening, baffles, screen, open/closed damper and optional filter variant; don't treat a solid screen envelope as porous material.
- Begin with pressure-flow/orifice and buoyancy estimates, identify uncertainty in effective CdA, compare original assumptions and manufacturer data if available. Study both flow directions; pressure and temperature do not guarantee an upper exhaust. Use the original 0.25–10 Pa sweep as a proposed fixture with explicit pressure boundaries and air properties. Pressure-driven CFD is a separate step from coupled buoyancy or exterior wind.
- Only after approval, evaluate OpenFOAM in isolated, pinned environment; select appropriate flow model, derive fluid volume and mesh from authoritative CAD, document inlet/outlet/wall boundaries, validate against a simple channel benchmark, assess mass conservation, mesh convergence, pressure-flow trends and model sensitivity. Model screen/filter as porous resistance using defensible input data; do not claim PM2.5 removal or airflow adequacy without suitable data.
- Deliver pressure-flow curves, velocity/pressure fields or streamlines in the room/window viewer, with exact scenario metadata and uncertainty. Extend to two vents, room airflow or thermal coupling only if warranted. No physical fabrication, real-world compliance or indoor air quality claim.

## Why this order and where to stop

Optics first because the shade is already geometrically defined and can be analyzed using existing tools; it gives an independent low-cost reference for Radiance. The room second because daylight connects the object with a meaningful environment and yields reusable visualization and optical material contracts. Ventilation third because it needs a different physical model, missing vent details, fluid domain and resistance data; it merits its own bounded study rather than a premature multiphysics installation. These are recommended learning milestones, not a mandated sequence or a product backlog.

At each milestone, stop when there is a useful interactive result, reproducible evidence, explicit non-claims and a reusable lesson. The owner may choose to switch to the Living Hand, Wing, Shelter or Bicycle at any time. Thermal analysis (EnergyPlus), structural wind loading/FEA, virtual sensing or deterministic control are optional future branches, not prerequisites. No new orchestration framework, dependency installation, cloud compute, agent dispatch, deployment, fabrication or changes to the frozen baseline are authorized by this roadmap. Scientific tool adoption requires a bounded hypothesis, pinned dependencies, isolation, explicit approval, and independent review. Avoid investing in integrations without a real scientific question.

## Implementation addendum — shared scientific workstation and agent harness (2026-11-28)

### A. Adopt capabilities, not an additional platform

Use the existing local Mac workstation, dispatcher, isolated worktrees, CAD/Blender executables, Node/Vite/Playwright and repository workflow. No new agent framework, server, paid API, global plugin or provider-specific tool installation is required. Install a scientific instrument once in an owner-approved immutable runtime location, then expose the same narrow execution contract to each authorized agent. Agents manipulate scenario files and experiment source in their worktrees, not shared tool installations. The existing Mac runtime is proven for CAD/visualization; the new optical runtime and three-provider parity are proposed and must be demonstrated.

| Instrument | Adoption plan | Why |
|---|---|---|
| Python/NumPy | Reuse approved Python and pinned NumPy, verifying available interpreter/package versions; add a separate optical venv only if needed. | First direct-ray study, data processing and portable orchestration; no new solver for milestone 1. |
| Ladybug Core | For milestone 2, evaluate the `ladybug-core` package with a pinned compatible dependency lock. Use `ladybug.sunpath.Sunpath` and Location; EPW support only when weather scenarios are needed. | Converts calendar time/location into sun vectors; supplies repeatable environmental input, not an optical solver. |
| Radiance | Evaluate a native arm64 build/release from LBNL upstream. Pin version, source/binary hashes, license, dependencies and platform provenance. Expose only approved executables and support data. | Established light-transport solver, independent of display rendering. |
| Honeybee-Radiance / related recipe packages | Preferred room-workflow candidate; compare minimal pinned upstream model/export/recipe with direct Radiance reference before adoption. Pyradiance optional only for concrete need. | Reuse mature architectural modeling and simulation interfaces rather than duplicate them. |
| Blender / Three.js | Reuse pinned existing visual tools, same CAD source, GLB and browser QA; add result overlays in an isolated study. | Preserve artistic experience while presenting measured numerical output from the solver. |

Primary upstream implementation references: [Ladybug Core installation/source](https://github.com/ladybug-tools/ladybug), [Radiance upstream](https://github.com/LBNL-ETA/Radiance), [rtrace manual](https://floyd.lbl.gov/radiance/man_html/rtrace.1.html), [optional Pyradiance API](https://lbnl-eta.github.io/pyradiance/reference/). Exact versions are intentionally not chosen until the approved Apple Silicon smoke test and compatibility check. Do not install unpinned latest releases or use a remote installer from a work order.

### B. Prepare the workstation once, then reuse it

1. **Inventory before installing:** run existing session-0.1 doctor and dispatcher doctor; check current Python/NumPy, architecture, available disk/memory, and whether Ladybug/Radiance are already present. Reuse a verified runtime if available. Record a compatibility decision before adding dependencies.
2. **Owner-approved provisioning (milestone 2 only):** create a dedicated locked optical Python environment (proposed `requirements-optics-macos-arm64.lock` including transitive hashes) and pinned Radiance runtime with its required libraries and data. Prefer existing trusted tooling/uv, a reviewed upstream native release or reproducible build; verify actual executable architecture, linked libraries, license and hashes. Installation/network is a separately authorized provisioning task, never part of ordinary agent jobs. Keep the CAD venv and Blender installation intact.
3. **Explicit paths:** extend the existing non-secret local lab environment and repository override only after approval. Proposed variable names: `LAB_OPTICS_PYTHON`, `LAB_RADIANCE_BIN`, and `LAB_RADIANCE_RAYPATH` (trusted support data directories). The runner constructs a controlled `RAYPATH` and passes it explicitly to subprocesses; no reliance on shell PATH or user startup scripts. Expose these variables only to the optical study's authorized jobs. Do not commit machine-local paths, credentials or weather-data access tokens.
4. **Read-only tool access, writable experiment space:** dependency/runtime paths, required libraries and support data read-only; repository worktree and run-specific scratch directory writable. Use explicit allowlists and job-local temp/cache files. Scientific runs should operate offline once inputs are staged. If a sandbox blocks a legitimate path, report the exact denial and propose the minimum scoped change, not broad home access, global network or bypass flags.
5. **Prove the instruments:** import NumPy/Ladybug, validate a known solar vector, check Radiance binaries and run a small known scene through sky generation, octree compilation and irradiance sampling. Record executable/lock hashes, numerical results, exit codes, duration and resource use. A version string or successful import alone is not a scientific pass.

### C. Proposed provider-neutral project interface

Follow the existing `lab.mjs doctor/run/verify` pattern rather than inventing new orchestration. Proposed isolated experiment directories `experiments/invention-lab/lw-light-001/` and `experiments/invention-lab/lw-daylight-001/` (names subject to approval); retain the 51-solid source read-only and derive analysis surfaces using stable part IDs and pose parameters. Reuse existing browser/asset manifest conventions. Candidate file structure:

```text
experiments/invention-lab/lw-light-001/
  spec.json                 # question, geometry references, units, tolerances
  scenarios/                # reviewed test cases
  optics.py                 # direct-ray calculation and CLI
  lab.mjs                   # doctor / run / verify / viewer
  tests/                    # independent formula and failure fixtures
experiments/invention-lab/lw-daylight-001/
  spec.json                 # room, optical properties, solver assumptions
  scenarios/
  daylight.py               # solar, export, solve, parse
  lab.mjs
  viewer/                   # reuse existing GLB; scientific overlay
  tests/
  requirements-optics-macos-arm64.lock
```

Illustrative future command interface (not existing commands; implement only after separate approval):

```sh
"$LAB_NODE" experiments/invention-lab/session-0.1/lab.mjs doctor
"$LAB_NODE" experiments/invention-lab/lw-light-001/lab.mjs doctor
"$LAB_NODE" experiments/invention-lab/lw-light-001/lab.mjs run --scenario scenarios/reference.json --out "$RUN_DIR"
"$LAB_NODE" experiments/invention-lab/lw-light-001/lab.mjs verify --out "$RUN_DIR"
# After Radiance provisioning/validation:
"$LAB_NODE" experiments/invention-lab/lw-daylight-001/lab.mjs doctor
"$LAB_NODE" experiments/invention-lab/lw-daylight-001/lab.mjs run --scenario scenarios/reference.json --out "$DAYLIGHT_RUN_DIR"
"$LAB_NODE" experiments/invention-lab/lw-daylight-001/lab.mjs verify --out "$DAYLIGHT_RUN_DIR"
```

The runner uses argv subprocess calls (no shell interpolation), finite numeric input validation, bounded execution time and output size, stable exit/error semantics, and a fresh output directory. Do not execute arbitrary scripts, paths or Radiance command expansions supplied through scenario data. Store scientific outputs separately from the frozen CAD/GLB and display artifacts. Maintain one small reference case before attempting a wide sweep.

### D. Exact scientific handoff: from CAD to the room

| Stage | Input → output |
|---|---|
| Scenario | Versioned JSON: CAD source commit/pose/part IDs, room width/depth/height/sill, slat angle, window azimuth, location lat/lon, date/time with explicit UTC offset or timezone, sky model/weather hash, optical reflectance/transmittance, sensor-grid definition, solver settings. |
| Geometry | Export named CAD-derived surfaces in meters; preserve transforms and normals. Document mapping CAD [X,Y,Z] mm → viewer [X,Z,-Y] m and a separate explicit world/solar frame with north/up conventions. Include room enclosure and aperture; check no duplicate panes or double-counted glass transmission. |
| Environment | Ladybug Sunpath or validated Radiance sky generator provides consistent altitude/azimuth; reconcile standard time vs daylight saving, longitude and north conventions. One authoritative sun/sky definition per run, no double sun. Weather file only when needed, with provenance and license. |
| Optical scene | Python writes geometry/material/sky descriptions and sensor points. Explicit physical visible transmittance/reflectance, not Blender alpha or color. Choose glazing model appropriate to the intended optical properties and test it. |
| Radiance | Invoke pinned `oconv` to compile scene; `rtrace -I+` for irradiance at position/direction sensor points with documented parameters; convert RGB irradiance to photopic lux using documented Radiance convention and validate on benchmark. Optional `rpict` for scientific HDR renders; no need initially. |
| Results | Per-run manifest, canonical scenario SHA, source/tool/input hashes, solver flags, solar vector, sensor positions/normals, raw results and derived lux, units, aggregate metrics, benchmark/negative-test status, runtime, limitations. Atomic success only after output checks. |
| Three.js | Read stable GLB plus compact result JSON/CSV; show sensor grid and lux legend, compare unshaded baseline and shaded cases, exact scenario/run ID. Visual controls respond immediately; scientific data remains explicitly stale/unavailable unless matching the current scenario or approved interpolation domain. |

Initial room delivery should remain static/precomputed for portability: a few reproducible reference scenarios (e.g. same sky at 0°/25°/60°, plus unshaded control) and one interactive comparative viewer. Local CLI computes additional scenarios when authorized; no new server or live compute backend initially. Keep full raw evidence for review and package only the necessary verified assets for any approved preview.

### E. Give every authorized agent the same capabilities

Update the project agent startup guide, AGENTS.md and module runbook only when the interface is accepted. Each gets the same task brief, exact CAD/source revision, paths, scenario contract, doctor/run/verify entry points, fixtures and expected artifacts. The agents use the tools via terminal/subprocesses; no custom MCP per provider is necessary. Existing dispatcher runbook: [operator runbook](https://github.com/heyitschien/agent-orchestration/blob/main/docs/cao-dispatch/OPERATOR-RUNBOOK.md). Consult the live schema and policy at dispatch time.

- **Codex / Antigravity / OpenCode:** use the existing service adapters and permission profiles. Test one small identical fixture on each intended provider using separately authorized, sequential jobs; record versions, access, run outcomes and sandbox differences, not comparative model quality claims. Do not assume provider parity just because the Mac can run the binary. A worker unable to access an approved path reports BLOCKED rather than reinstalling dependencies.
- **Profiles:** prefer native-dev for offline calculation; native-qa only for needed browser QA. Existing Codex QA network toggle enables general network, not just loopback; retain false by default. Native Codex/Antigravity read boundaries are not equivalent to enforced OpenCode Seatbelt. Never silently expand permissions to make all three appear equivalent.
- **Dispatch:** when explicitly authorized, send one DISPATCH_V1 work order to the existing central mailbox with exact base/ref, target study, objectives, allowed scope, service, limits, expiration and acceptance criteria. Use draft PR and fast-forward reviewed follow-up according to policy. No duplicate implementations, automatic fallback, merge or deployment. Do not send executable example orders in this planning document.
- **Reports:** each worker provides source commit, runtime/fixture hashes, actual commands, results, screenshots when useful, failures and non-claims. Distinguish CLAIMED/RUNNING, worker-reported completion, and independently validated acceptance. Existing `project-native-none` remains NOT_VALIDATED; do not present it as scientific certification.

### F. Extend the harness only when there is evidence to check

Reuse the established dispatcher-side independent validator design (currently `validate-lw-shade-001.mjs`, not a general physics verifier). Start with the experiment's own tests plus a fresh independent review. Once reference cases are stable, propose a small trusted optical validator in agent-orchestration, with a separate reviewed PR and repository-scoped validation profile (suggested ID `lw-light-verify-v1`, not currently registered). Add Radiance validation as a separate profile when milestone 2 earns it. The owner must approve registration and standing-policy allowlisting; install through reviewed stable-dispatch procedure, never directly from candidate branch.

Independent checks must derive facts from pinned trusted fixtures and actual artifacts instead of trusting candidate PASS booleans or executing candidate Python/Node as validator code. Recompute selected rays analytically and/or with trusted implementation; compare sensor grid, transforms, exact inputs, units and results. For Radiance, run a trusted reference case with approved binaries/settings and compare relevant outputs with predeclared tolerances; test convergence and distinguish numerical verification from physical validation. Verify negative controls: wrong slat sign, corrupted/changed geometry, mismatched scenario/overlay, missing output, forged PASS or rehashed wrong numerical results, invalid sun/time/material inputs and solver nonzero exit. Confine validation to read-only candidate artifacts and isolated writable scratch; run offline with bounded runtime/resources. Test a passing case and meaningful failing cases before promotion. A hash confirms integrity, not scientific truth.

### G. Implementation sequence and decision points

| Step | Deliverable | Decision gate |
|---|---|---|
| 1 | LW-LIGHT-001 using current Python and CAD, direct ray/analytic cross-check plus interactive result. | Review mathematical sign, aperture edge effects, fixture convergence and independent evidence. Stop here if curiosity is satisfied. |
| 2 | Ladybug/Radiance provisioning and benchmark in separate approved runtime, initial provider access checks. | Review compatibility, reproducibility, resource cost, security and installation receipts before promotion. |
| 3 | Minimal CAD-derived room with a few Radiance daylight scenarios and scientific overlay. | Review numerical/visual correspondence, material assumptions, sensor grid and stale-result rejection. |
| 4 | Reusable accepted runbook and scoped harness profile, provider parity evidence. | Only promote demonstrated capabilities; no broad orchestration rewrite. |
| 5 | Optional additional room controls, weather cases, then separate vent/CFD study. | Follow the scientific question; do not install OpenFOAM, EnergyPlus or other tools merely to prepare. |

Proposed default constraints: local-only, zero additional paid spend unless separately approved, bounded individual runs (select actual limits after benchmark), preserve v1.0, no physical or real-building claims. This is an actionable design for future implementation, not evidence that the runtime, commands, profiles or scientific results already exist.

## Architecture decision refinement — reuse first, interoperable instruments

**Owner direction, November 28, 2026:** Prefer the Ladybug/Honeybee/Radiance ecosystem for architectural daylight if a small controlled comparison establishes compatibility and leverage. This is a preferred evaluation route, not a claim of successful installation or a mandate to adopt the entire ecosystem. This refinement supersedes earlier wording that deferred Honeybee by default or prioritized building a direct custom adapter. Keep direct Radiance CLI as the small independent reference/fallback. Do not build a second production pipeline merely for comparison.

### The larger orchestration architecture

```mermaid
flowchart TD
  H[Human curiosity: questions, taste, authorization] <--> C[Conversational AI: research, intent, coordination]
  C --> D[Existing agent dispatcher: scoped work orders]
  D --> A[Authorized agents: Codex, Antigravity, OpenCode]
  A --> G[CAD instruments: CadQuery/OCP; optional isolated Text-to-CAD and AgentCAD]
  A --> S[Scientific instruments: Python, Ladybug, Honeybee, Radiance; future domain solvers]
  G --> I[Interchange: STEP, named mesh/surface data, JSON parameters and poses]
  I --> S
  I --> B[Blender visual lane]
  S --> R[Numeric results and provenance]
  B --> V[Three.js interactive laboratory]
  R --> V
  R --> Q[Independent benchmarks and review]
  I --> Q
  Q --> V
  V --> H
```

One unified operator experience; multiple independently versioned instruments. The laboratory's original contribution is connecting existing scientific capabilities to a human question, choosing meaningful experiments, preserving intent, presenting results, and checking them. Do not recreate a CAD engine, general-purpose ray tracer, architecture simulator, agent framework, or universal physics engine.

### Reuse-before-build checkpoint (every substantial capability)

Before implementing significant reusable functionality, identify the actual need, inspect existing local capabilities and relevant upstream code/skills/recipes, and record one short decision: adopt, adapt, use as a reference, defer, or build narrowly. Compare quality, effort, ongoing maintenance, compatibility, license/security, and scientific validity. Prefer proven upstream code when it meets the need; keep notices and provenance. A small original analytical fixture is useful as an independent oracle, not a replacement for mature numerical libraries. Do not turn discovery into an indefinite research phase. No new issue or dependency just for collecting tools.

For M1, inspect the already locked VTK/OCCT geometry intersection APIs (e.g. VTK static cell locator), reuse a suitable method for finite-aperture rays and independently verify signs, tessellation/convergence, tolerances and edge effects using the simple periodic formula. If existing Python/NumPy calculations for the tiny fixture suffice, keep them. Do not write a general ray-tracing engine.

For M2–M3, evaluate a minimal pinned subset of Ladybug Core, Honeybee Core, Honeybee-Radiance and the applicable existing recipe/command packages (e.g. lbt-recipes, honeybee-radiance-command); inspect actual dependency closure, licenses, Apple Silicon compatibility, offline execution, and native Radiance requirements. Prefer upstream Honeybee room/aperture/shade semantics, optical modifiers, sensor grids, sky/recipe handling, export and result processing where suitable. Compare the same simple room, sky, pose and sensors with direct Radiance reference and Honeybee-driven result; inspect geometry equivalence, units, numerical agreement, actual setup/agent effort and maintenance. Choose Honeybee route if it passes; otherwise use the smallest working direct CLI adapter, record why, revisit only when needed. No Rhino/Grasshopper, cloud account, all-in-one bundle, unrelated energy packages or extra servers required by default. Exact tool versions and available headless recipes still need demonstration. Useful upstream: [Honeybee Radiance docs](https://www.ladybug.tools/honeybee-radiance/docs/), [lbt-recipes](https://github.com/ladybug-tools/lbt-recipes), [Radiance command wrapper](https://github.com/ladybug-tools/honeybee-radiance-command), [point-in-time grid method](https://docs.ladybug.tools/hb-radiance-primer/components/3_recipes/point-in-time_grid-based), [VTK locator](https://vtk.org/doc/nightly/html/classvtkStaticCellLocator.html).

### Interoperability instead of a single environment

[ADR-001](INVENTION-LAB-ADR-001-OPEN-SOURCE-INTEGRATION.md) records the pinned research: AgentCAD candidate OCP 7.8, canonical CadQuery OCP 7.9, and Text-to-CAD candidate OCP 8.0. OCP is Python bindings to the C++ Open CASCADE Technology (OCCT) geometry kernel. Different native library versions using the same import namespace cannot safely be mixed in one interpreter/venv/native library path. This is not evidence that their STEP data is incompatible. Confirm exact current dependencies at evaluation time; candidates may change.

- Keep canonical CAD runtime unchanged. If justified by a real CAD authoring/inspection need, expose separately pinned AgentCAD or Text-to-CAD interpreter/CLI as a distinct process with sanitized environment, read-only input, isolated output, approved permissions and no automatic source mutation. No dependency upgrade merely to make all tools share one venv.
- STEP (.step/.stp, ISO 10303) transfers precise boundary-representation solid geometry and supported assembly metadata across CAD tools. It is not a full portable feature tree, editable parametric source, mechanism simulation or material/physics contract. Keep source Python, named part IDs, units, signed transforms, joint axes and pose sidecars authoritative; import/export checks must confirm geometry and identity. No assumed lossless round trip. GLB transfers visual meshes; analysis surfaces/mesh and numerical JSON/CSV/VTK/HBJSON have distinct roles.
- Prefer a minimal approved optical environment with Ladybug/Honeybee and Radiance CLI. No need to import OCP into the optics process: export CAD-derived surface/mesh geometry with stable IDs and transform metadata, construct Honeybee model from the shared scenario, then solve. Use HBJSON or upstream-supported native model formats where useful; do not invent a parallel building schema unnecessarily. The lab-owned scenario is the cross-tool experiment contract, not a replacement for Honeybee.
- The existing lab.mjs runner and dispatcher remain the common entry point. Each process gets explicit interpreter/executable, locked dependencies, scenario path and fresh output directory. No shared PYTHONPATH or arbitrary commands from JSON. Keep reviewed runtime paths read-only and tests/fixtures in Git. Use CLI/file exchange first; no custom MCP or new orchestration service until measured need.
- Future CAD-native adapters should be evaluated only when a real gap arises: AgentCAD read-only STEP inspection/diff, Text-to-CAD skills/assembly/drawing workflow, CQ Warehouse standard parts. Use same-fixture comparison and keep canonical authoring until evidence supports change. No new installations are authorized here.

Grow organically: M1 answers a light question with what exists; M2 introduces only instruments required for the chosen room study; M3 yields an actual interactive experiment; M4 promotes demonstrated capabilities; M5 branches when another question deserves a new instrument. Stop whenever learning value is exhausted. Reuse the same approach for Living Hand, Wing, Shelter and Bicycle. No migration or blanket approval implied.

## Upstream references

- [Radiance manual pages](https://www.radiance-online.org/learning/documentation/manual-pages) and [daylighting methods](https://www.radiance-online.org/learning/tutorials/matrix-based-methods).
- [Ladybug Sunpath Python API](https://www.ladybug.tools/ladybug/docs/ladybug.sunpath.html).
- [Honeybee-Radiance sunpath API](https://www.ladybug.tools/honeybee-radiance/docs/honeybee_radiance.lightsource.sunpath.html).
- [OpenFOAM](https://openfoam.org/) and [macOS installation route](https://openfoam.org/download/macOS/). Local compatibility, installation and solver validation remain to be demonstrated.

**The inventions become our curriculum. The pipeline becomes our laboratory. Curiosity becomes our teacher.**
