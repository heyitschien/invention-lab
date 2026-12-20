# The Invention Lab — Four-layer engineering architecture
*Version 1.0 · November 28, 2026 · enduring methodology and proposed research roadmap*

**Imagine freely. Learn deeply. Build thoughtfully. Share responsibly.**

The inventions become our curriculum. The pipeline becomes our laboratory. Curiosity becomes our teacher. This document preserves the method, not a mandate to build infrastructure or finish every invention. See the [manifesto](INVENTION-LAB-MANIFESTO.md), [Art of Curiosity](INVENTION-LAB-ART-OF-CURIOSITY.md) and [technology landscape](INVENTION-LAB-TOOL-LANDSCAPE.md).

## 1. Four layers of invention

| Layer | Question | Work and durable outputs | Evidence gate |
| --- | --- | --- | --- |
| 1 — Imagination | What could exist, and why? | Observe nature, research prior art, identify human needs, sketch alternatives, hero/multi-angle concepts, define intended function and baseline | Distinguish inspiration from claims; choose a useful bounded question |
| 2 — CAD / geometry | What precisely is it? | Versioned parametric source, explicit dimensions and constraints, assemblies, parts, materials assumptions, STEP interchange, CAD-derived drawings/cutaways | Valid solids, named components, dimensions, units, tolerances, sampled fit and motion |
| 3 — Simulation | How might it behave? | Select the simplest appropriate scientific model; derived analysis geometry, boundary conditions, material data, loads, numerical solver, results and uncertainty | Analytical benchmark, conservation where relevant, mesh/time-step sensitivity, baseline comparison; declare validity domain |
| 4 — Interaction & validation | What did we learn, and can we trust it? | Blender/Three.js visual inspection, interactive controls, charts, comparisons, independent tests, documented failures and revision | Link artifacts to source and assumptions; independently inspect results; reject stale evidence and false success; no physical certification |

Validation is cross-cutting, not just layer 4. The layers are a loop, not a waterfall. Revise the design when science contradicts the concept. An interactive visualization can precede detailed simulation to aid understanding; it must be labeled accordingly. Artistic renders, exact geometry, numerical predictions, and physical measurements are different kinds of evidence. Digital-only scope: no fabrication, procurement, installation, certification or commercial obligation. Physical validation would require separate authorization and qualified review.

## 2. One authoritative design, multiple scientific representations, traceable evidence

```mermaid
flowchart TD
  Q[Human curiosity and design intent] --> S[Reviewed specification and baseline]
  S --> C[Parametric CAD source and STEP]
  C --> V[Visual mesh / GLB]
  C --> M[Mechanical bodies, joints and contact model]
  C --> F[Fluid domain and CFD mesh]
  C --> A[Airfoil / wing parameterization]
  C --> T[Structural mesh or building surfaces]
  V --> I[Blender and Three.js]
  M --> R[Solver results and uncertainty]
  F --> R
  A --> R
  T --> R
  R --> I
  I --> E[Independent checks and discovery]
  E --> Q
```

CAD defines dimensions; it does not automatically supply physics. A solver may need a reconstructed wing, simplified collision shapes, a negative fluid volume, or room/zone surfaces rather than the original solid. The approved design parameters remain the common authority. Record each transformation and its accuracy; do not assume all solvers directly consume STEP or GLB. For parametric solver-native geometry, record the shared inputs and compare key dimensions to the master, rather than pretending conversion is lossless.

- **Design contract:** versioned spec, units, coordinate frames, stable part IDs, material assumptions, constraints, intended contacts and limits. CadQuery Python + STEP is the current geometry authority; alternatives require a concrete reason.
- **Interchange:** STEP B-rep for solid exchange; STL/OBJ for controlled tessellation (explicit units); GLB for visual delivery; MJCF/URDF/SDF for articulated bodies (not complete physics by themselves); IFC for architectural semantics when justified; solver-native mesh and case files for physics.
- **Simulation contract:** source commit/hash, geometry mapping, solver and dependency versions, mesh resolution, loads/initial and boundary conditions, material properties, convergence/accuracy criteria, baseline, outputs (CSV/JSON/VTK or other documented native format), units, limitations.
- **Evidence contract:** independent validator checks actual artifacts against frozen requirements where possible; run IDs and hashes bind results to inputs. Negative controls must actually fail the checker. Keep builder-generated receipts distinct from independently reproduced measurements. Bounds alone do not prove mesh equivalence; sampled collision checks do not prove continuous clearance.
- **Presentation:** use CAD-derived meshes for geometry; visualize measured or simulated outputs as overlays, fields, plots, animations and parameter comparisons. Separate conceptual effects from calculated results. No silent geometry edits in Blender.
- **Scientific visualization principle:** **The visualization is an expression of the mathematical model, not an independent interpretation of it.** CAD defines geometry, astronomy engines (e.g., Ladybug) define solar vectors, and numerical solvers (e.g., Radiance) define calculated physical quantities strictly within their sampled domain; Three.js expresses those verified quantities alongside clearly labeled illustrative graphics and never fabricates or interpolates uncomputed solver results.

## 3. Human, agents and scientific instruments

Human chooses the question, reviews assumptions and authorizes scope. Agents research existing science, write parameterized source, run approved CLI/Python APIs, inspect results, repair errors and prepare reproducible artifacts. Existing shared dispatcher ([operator runbook](https://github.com/heyitschien/agent-orchestration/blob/main/docs/cao-dispatch/OPERATOR-RUNBOOK.md)) routes authorized jobs to OpenCode, Codex or Antigravity in isolated worktrees. The control plane owns acceptance and publishing; do not expose credentials or unrelated data to workers.

Execution harness supplies known tool paths, pinned versions, prepared dependencies, concise startup commands and practical scoped permissions. Validation harness uses trusted code and a reviewed spec, with solver-specific checks chosen for the task. Reuse existing runbooks, validators and PR follow-up mechanism; send concrete failures back for correction. Prefer deterministic scripts and lightweight analytical models over new frameworks. Do not conflate a successful process exit with scientific validity. Independent dispatcher validation integration is still under review in [PR #52](https://github.com/heyitschien/agent-orchestration/pull/52).

## 4. The Living Series — a flexible lifelong curriculum

| Study | First playable experiment | Scientific questions and reusable knowledge | Next expansion only if useful |
| --- | --- | --- | --- |
| Living Window / 001 | Two-slat linkage (LW-SHADE-001), then geometric sunlight/shadow sweep | Kinematics, clearances, trigonometry, optics, solar gain, airflow | Full 13-slat parameter study, Radiance daylight, vent pressure-flow, thermal model, whole-window integration |
| Living Hand | One tendon-driven finger or simple underactuated gripper | Joints, leverage, torque, springs, contact, friction, compliant grasp | MuJoCo three-finger grasp against rigid objects; vary tendon routing and stiffness; separate soft-body study later |
| Living Wing | Simple fixed-wing glider or airfoil comparison | Lift/drag, angle of attack, Reynolds number, center of mass, stability | OpenVSP/VSPAERO parametric sweep; CFD only if the simpler model is insufficient; flight dynamics and structural deflection |
| Living Shelter | Branching support versus straight-column reference under a common load; simple sun/shade study | Load paths, stiffness, buckling, material efficiency, solar orientation and passive cooling | Gmsh/CalculiX with convergence study; Radiance/EnergyPlus/Honeybee building model; vent CFD; never infer building safety |
| Living Bicycle | Gear-ratio and human-power model, then a drivetrain or suspension linkage | Torque, cadence, work, power, losses, leverage and ergonomics | MuJoCo/Chrono dynamics, beam/frame analysis, rolling/aerodynamic tradeoffs; no rideworthiness claims |

Order is suggested, not a prerequisite chain. Prefer a single small question, meaningful parameter change, baseline, visual result and reusable lesson. Compare simple conventional designs against nature-inspired variants; nature is a teacher, not proof of superiority. Failure or finding an existing solution better is a discovery. Transfer mechanisms, geometry, numerical methods and verified tooling across inventions.

## 5. Current reference and first next experiments

- OCTO release remains separate and preserved: [evidence index](EVIDENCE-INDEX.md).
- Living Window v0.2: [development brief](../reference/invention-lab/living-window/v0.2/ENGINEERING_BRIEF.md), preliminary 59-component envelope; full-window thermal/airflow/mechanical/structural performance unvalidated. Concept imagery is illustrative, not a dimensional source. Some original binary assets are outside GitHub.
- [LW-SHADE-001 pilot spec](INVENTION-LAB-LW-SHADE-001-PILOT.md) and [draft PR #25](https://github.com/heyitschien/threejs-experiment-animations/pull/25): six named solids, 13 sampled angles 0–60°, 195 reported pairwise CAD checks and 0 mm³ reported overlap; STEP/GLB/Blender and desktop/mobile-emulated viewer receipts. Not continuous collision, physical fit, durability or loads. Independent control-plane acceptance remains pending; no merge or deployment implied.
- **Proposed first optical study (LW-LIGHT-001):** reuse shade parameters and Python ray intersections; compare direct-beam blockage against unshaded reference across sun/slat angles and pitch/chord; validate against a simple projected-shadow formula and limiting cases. Show the parameter sweeps interactively. This does not measure diffuse daylight, glare, annual energy or real heat gain. Only add Radiance when those are the question.
- **Proposed first dynamics study:** MuJoCo with isolated approved environment; simple hinge/pendulum against analytical gravity/period response, then CAD-derived linkages or finger. Define inertias, joint axes and constraints; use timestep and solver sensitivity, contact/energy checks.
- **Proposed first flight study:** simple wing in native OpenVSP parameterization derived from shared design parameters; compare lift slope and drag assumptions with elementary theory and published reference within low-speed attached-flow limits. VSPAERO potential-flow analysis does not prove stall, turbulent separation, structural strength or flightworthiness.

## 6. Grow through real questions

The [expanded technology landscape](INVENTION-LAB-TOOL-LANDSCAPE.md#2026-11-28--specialist-scientific-instruments-and-apple-silicon) is the research inventory, including current Apple Silicon considerations and candidates for later evaluation. Nothing in this architecture authorizes installations, purchases, cloud jobs, automation changes, merges, publication or physical fabrication. Start with what is already working on the M3 Max (48 GB unified memory); isolate new tools, measure actual performance, pin versions and stop if setup exceeds the value of the experiment. Use existing libraries before building integrations. Preserve successful small examples, validation receipts and failed hypotheses rather than collecting tools for their own sake.

**Imagination opens possibilities. Engineering challenges them. Evidence earns confidence.**
