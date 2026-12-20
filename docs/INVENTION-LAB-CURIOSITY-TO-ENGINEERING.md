# Invention Lab v1.0 — From curiosity to engineering

**Companion retrospective · November 28, 2026 · Draft for owner review**

## Executive summary

Invention Lab began with an open-ended experiment in procedural Three.js modeling: how far could we push a browser-based octopus sculpture? Through iteration, the work expanded to Blender, dimensionally authoritative CAD, mechanical motion, reproducible scientific checks, and remote agent collaboration. The Living Window became the first full-window kinematic study produced through this evolved workflow. The principal result is not a commercial window or proof of physical performance. It is a traceable digital learning method that turns an idea into an explorable artifact and makes assumptions available for challenge.

The owner supplies curiosity, design priorities, feedback, and authorization. Conversational ChatGPT develops and coordinates intent, translating it into design artifacts and bounded work orders. Specialized coding agents operate actual engineering tools, and reviewers challenge the results. Scientific instruments and explicit tests—not agreement among language models—provide engineering evidence. The owner closes the loop by interacting with the result.

## 1. The journey, in order

| Stage | Question / decision | Output and evidence |
|---|---|---|
| 1. Initial play | How far can Three.js model an octopus? | Procedural OCTO baseline, [initial commit 20283f48](https://github.com/heyitschien/threejs-experiment-animations/commit/20283f48f), original [visual target](https://github.com/heyitschien/threejs-experiment-animations/blob/main/docs/VISUAL-TARGET.md). The owner recalls a ChatGPT-generated concept render followed by agent implementation, and believes Codex was the first implementation agent. The initial commit is dated November 22, 2026 UTC and attributed to the owner, with no agent attribution in its message; Codex remains a plausible but unconfirmed attribution. |
| 2. Visual refinement | Can the model better express the original artistic intent? | Eight tentacles, mantle, reactor, glass/chrome, lighting, framing and studio setting. Iterative PRs, screenshots and Playwright visual/functional checks. |
| 3. Specialized modeling | Can an agent use Blender rather than force every asset through procedural web geometry? | [OCTO studies A and B](https://github.com/heyitschien/threejs-experiment-animations/blob/main/docs/AGENT-OPERATED-3D-CASE-STUDY.md): a reproducible optional Blender arm, controlled materials study, GLB interchange, browser tests. |
| 4. A new scientific direction | What happens when we move from aesthetics to invention? | [Art of Curiosity](https://github.com/heyitschien/threejs-experiment-animations/blob/main/docs/INVENTION-LAB-ART-OF-CURIOSITY.md) and [proposal](https://github.com/heyitschien/threejs-experiment-animations/blob/main/docs/INVENTION-LAB-PROPOSAL.md): nature-inspired design, prior-art research, digital-only scope. Leonardo da Vinci (observation), Nikola Tesla (energy), Buckminster Fuller (simplicity), Dieter Rams (design restraint) and a Janine Benyus-inspired biomimicry lens are creative heuristics, not simulated historical personalities. |
| 5. Authoritative geometry | Can one design survive CAD, render and browser transformations? | CadQuery/OCP calibration, STEP, Blender GLB, Three.js and QA. [Four-layer architecture](https://github.com/heyitschien/threejs-experiment-animations/blob/main/docs/INVENTION-LAB-ENGINEERING-ARCHITECTURE.md). |
| 6. Living Window concept | Can a window borrow principles of shading and ventilation from nature? | v0.2 engineering brief, 59-component nominal envelope, design art, STEP/GLB, blueprint, cutaway, exploded and operating-mode visuals. [Original archive PR #29](https://github.com/heyitschien/threejs-experiment-animations/pull/29). These are design inputs, not performance certification. |
| 7. Mechanical vocabulary | Can we model and test a simple moving joint? | [HNG-001 runbook](https://github.com/heyitschien/threejs-experiment-animations/blob/main/docs/INVENTION-LAB-HNG-001-RUNBOOK.md), [correction PR #23](https://github.com/heyitschien/threejs-experiment-animations/pull/23). Signed hinge motion, defined interfaces, clearances and positive/negative checks. |
| 8. Compound motion | Can one linkage coordinate two shading slats? | [Issue #24](https://github.com/heyitschien/threejs-experiment-animations/issues/24), corrected six-part [Codex candidate PR #25](https://github.com/heyitschien/threejs-experiment-animations/pull/25), OpenCode comparison [PR #26](https://github.com/heyitschien/threejs-experiment-animations/pull/26) archived, not equivalent acceptance evidence. |
| 9. Full-window engineering | Can the same mechanical idea scale to thirteen slats with usable interaction? | [Issue #27](https://github.com/heyitschien/threejs-experiment-animations/issues/27) and [dispatch work order](https://github.com/heyitschien/agent-orchestration/issues/38#issuecomment-7247245427). Antigravity built 39 named CAD solids, a one-DOF linkage and a Three.js viewer at [d889028c](https://github.com/heyitschien/threejs-experiment-animations/commit/d889028c6fa19816a445eabeadcf04c91510f42e). |
| 10. Independent challenge and correction | Is the beautiful, collision-free model actually complete? | Codex reproduced the initial model on the same workstation, then identified missing frame mounting interfaces, weak verification-badge checks, literal clearance values and exploded-view cropping. Corrections added twelve screw envelopes and mating bores, derived checks and auto-fit. [Corrected revision aea32848](https://github.com/heyitschien/threejs-experiment-animations/commit/aea328483bbf27650eb98884f4e1e483520fd55e); [case study](https://github.com/heyitschien/threejs-experiment-animations/blob/main/docs/INVENTION-LAB-LW-SHADE-002-CASE-STUDY.md). |
| 11. Integration and closure | Can the resulting system be preserved and explored without further expansion? | Original assets archived, accepted PR lineage merged and tagged. [Canonical baseline acceptance](https://github.com/heyitschien/threejs-experiment-animations/blob/b1a2d6c79b5a74db34a0f0212d9888db55037448/docs/INVENTION-LAB-V1-BASELINE-ACCEPTANCE.md). Final 51-solid model, interactive explode/reassemble, slider, autoplay, camera views, part inspector and illustrative shadow control. |

## 2. The revealing incomplete handoff

At Antigravity's pinned starting commit `19d34b236501c0b1c54730a0ab90df3524f63bbb`, the original Living Window reference directory contained five files: `README.md`, `ENGINEERING_BRIEF.md`, `build_model.py`, `geometry.json`, and `preview.py`. Four were substantive source/design artifacts plus the index. The original STEP, GLB, concept-board PNG and A–D visual assets were absent from that Git snapshot. The precise reason for the initial omission is not independently established; do not infer that all image transfers are impossible. The full archive was restored later via PR #29 and its 20-file inventory verified in the baseline acceptance record.

The agent still received a compact but rich design contract: frame 1200 × 1500 × 100 mm, double-glazing envelope 1080 × 1060 × 24 mm, 13 slats at 80 mm pitch, original 25° pose, upper/lower vent bands and the existing two-slat experiment. It reconstructed the geometry rather than importing the missing original model. It changed slat length from 1030 to 1076 mm and moved the slat array up 10 mm to reconcile mounting and clearances; the new design records these deviations. The original ventilation screens and damper envelopes were not carried into the initial full-window CAD, so the result is a shading study, not a complete implementation of the original climate-responsive concept.

**Interpretation:** Structured design intent can survive a partial artifact handoff when the governing dimensions, rationale, source and prior experiment remain available. This is evidence of one successful reconstruction, not proof that visuals are unnecessary or that every agent will faithfully preserve intent. In future, archive and pin the full source/visual package before dispatch; list which inputs were actually consumed, and record intentional deviations and omitted features.

## 3. The working division of responsibility

- **Human / owner:** ask questions, choose goals, judge what is meaningful and beautiful, authorize scope, interact with outputs and decide when to stop.
- **Conversational ChatGPT / coordinator:** clarify the question, research and develop design intent, create/reference assets, preserve constraints, select tools and agents, dispatch bounded assignments, compare evidence and present findings. It does not replace scientific authority.
- **Execution agents (Codex, Antigravity, OpenCode):** run tools in authorized worktrees, implement and report on exact revisions. Provider selection is task-dependent, not a permanent capability ranking.
- **Engineering instruments:** CadQuery/OCP define precise geometry; STEP preserves solid representations; Blender renders and exports; GLB carries derived meshes; Three.js exposes interaction; Playwright and geometric checks test behavior. Git stores source, review history and evidence.
- **Independent review:** reproduce the candidate, challenge assumptions, test failure cases, and correct omissions. If a reviewer becomes a contributor, seek separate review for the new revision where required. A completion receipt is not independent validation.

The central mailbox and dispatcher are reusable execution infrastructure, not the subject of the invention. The four-layer architecture (imagination, CAD, simulation, interaction/validation) is a feedback loop, not a rigid waterfall. For this study, simulation means analytic kinematics and sampled geometric analysis, not thermal, CFD or structural simulation.

## 4. Why the screw discovery matters

The original full-window candidate looked plausible and reported zero unintended overlap across sampled poses. Codex nevertheless identified incomplete attachment: flange holes without corresponding frame bores and fasteners. Twelve simplified screws and matched mounting features were added. This is a key distinction: absence of collision does not prove the presence of a valid connection. Other corrections bound the runtime verification badge to artifact integrity, replaced literal clearance claims with geometry-derived measurements, and improved exploded-view framing.

| Metric | Antigravity candidate | Corrected window |
|---|---:|---:|
| Named CAD solids | 39 | 51 |
| Mounting screw envelopes | 0 | 12 |
| Main-configuration sampled angles | 13 | 13 |
| Enumerated component pairs | 9,633 | 13,539 |
| Actual B-rep evaluations | 939 | 963 |
| Reported maximum unintended overlap | 0 mm³ | 0 mm³ |

Sources: Living Window case study and baseline acceptance. Pair counts are not the same as actual B-rep evaluations. The initial independent review applies to the original revision; final integration records separate post-merge STEP/GLB/manifest and browser checks. A dedicated independent dispatcher validator for the full window remains absent. No tests here establish continuous clearance, physical strength, weatherproofing, thermal or airflow performance, manufacturability or safety certification. The 60° endpoint still leaves an approximately 26 mm clear gap. Mobile QA was emulated.

## 5. A reusable study protocol

For every future invention, preserve a short chain: question → human-approved intent → complete reference package and exact revision → delegated work order → agent and tools → authoritative CAD and derived representations → fresh tests and evidence → independent findings → justified correction → human exploration → next question or stopping decision. Each stage should identify the inputs actually available, what changed, what was omitted, which evidence is builder-reported versus independently checked, and what remains unknown.

The meaningful learning is not the accumulation of tools. It is the expansion of questions we can responsibly ask and explore. OCTO taught visual geometry and tool interoperability. The hinge taught joint interfaces and constraints. The two-slat coupon taught synchronized motion and validation. The full window taught scaling, assembly completeness, and the difference between an attractive model and a checked engineering artifact.

## 6. Scope of this retrospective

This is a companion narrative, not a replacement for the existing technical case studies or an instruction to perform further work. Existing sources already preserve substantial details, including the original dispatch, engineering revisions, findings, and acceptance records. The new contribution is the end-to-end chronology, role separation, incomplete-handoff analysis and transferable learning method. The earliest conversational prompt/render attribution and the four large original render images were not independently verified in this review. No engineering tests were rerun; the only repository change proposed is this documentation file. No dispatches, deployments, or frozen-baseline modifications were made in preparing this retrospective.

**The inventions become our curriculum. The pipeline becomes our laboratory. Curiosity becomes our teacher.**
