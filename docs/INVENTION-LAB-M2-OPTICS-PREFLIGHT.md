# Invention Lab M2.1 — optics runtime preflight

Date: 2026-11-30  
Status: **planning only; provisioning and scientific execution are not authorized**  
Repository base: `b1a2d6c79b5a74db34a0f0212d9888db55037448` (`origin/main` when this worktree was created)  
Scope: [Issue #37](https://github.com/heyitschien/threejs-experiment-animations/issues/37), informed by the reuse-first roadmap at [`7243e4356a8e4a5591217050559c53c05a4ddbeb`](https://github.com/heyitschien/threejs-experiment-animations/blob/7243e4356a8e4a5591217050559c53c05a4ddbeb/docs/INVENTION-LAB-LIVING-WINDOW-ENVIRONMENTAL-ROADMAP.md) and the room brief in [Issue #40](https://github.com/heyitschien/threejs-experiment-animations/issues/40).

This document prepares one bounded local M2.1 adoption decision. It does not install a solver, authenticate to a service, alter infrastructure, change the Invention Lab v1.0 baseline, or establish that the proposed scientific runtime works. M3 implementation, annual/weather studies, design optimization, and performance claims remain out of scope.

## Recommendation and stop gate

Evaluate an isolated Python 3.12 environment containing Ladybug Core plus Honeybee Core/Radiance, backed by a separately isolated native arm64 LBNL Radiance 6.0.3 candidate. Use direct Radiance CLI on the exact same generated scene as the reference path. Honeybee is preferred only if it agrees with the analytical reference and direct CLI within the declared tolerances while reducing authoring and maintenance work.

Do **not** provision yet. The published `honeybee-radiance` metadata verifies exact direct requirements, but the complete transitive wheel closure has not been resolved together for Python 3.12/arm64. The exact Radiance 6.0.3 macOS arm64 release asset, byte size, SHA-256, signature/provenance, and installed architecture are also unresolved. These are approval blockers, not reasons to substitute versions silently. Radiance 6.1a is a prerelease and is not the default candidate.

Pyradiance, recipes, Grasshopper/Rhino, EnergyPlus, cloud services, alternate renderers, and a custom orchestration framework are excluded unless the benchmark demonstrates a specific unmet need and the owner authorizes a separate review.

## Evidence gathered without installation

The managed remote worktree allowed read-only host checks and project tests. No Python package or Radiance archive was downloaded or installed.

| Item | Observed 2026-11-30 | Meaning |
| --- | --- | --- |
| Worktree | branch `dispatch/lw-m2-preflight-plan-20261130`, clean except control-plane `.dispatch-context/` before this document | Isolated documentation lane; `.dispatch-context/` is not project evidence and remains untracked |
| Host architecture | `arm64` | A native arm64 Radiance asset is required; Rosetta is not an acceptable silent fallback |
| Free space | 22,399,624 KiB (about 21.36 GiB) | Consistent with the prior approximately 20 GiB report; enough for the proposed envelope if the local stop floor is respected |
| Existing runtimes | Node 26.13.0, npm 11.20.0, Python 3.12.12, uv 0.6.9 | Reuse the existing Python/uv tooling; do not replace the CAD environment |
| CAD Python | Python 3.12.12 | Version only was checked; no CAD or candidate scientific imports were executed |
| Radiance on `PATH` | not found (`rtrace`) | No reusable command-line install was identified by this bounded check; this is not a full host inventory |
| Project baseline | `npm run check`: 20/20 tests passed; production build passed with the existing chunk-size warning | Existing application remains healthy |
| Browser lane | `npm run qa:browser` and `npm run qa:perf` stopped before tests | Managed sandbox rejected loopback bind at `127.0.0.1:5199` with `EPERM`; no screenshots or goldens changed |

The pinned roadmap commit was not present in this checkout (`git show` reported an unknown object), and the public fetch was unavailable in this environment. The supplied Issue #37 brief was therefore used as the bounded planning input, as authorized by the task. Issue #40 dimensions used below are preliminary inputs to confirm in the local UI before execution.

## Candidate compatibility and provenance matrix

All hashes below identify individual published wheels only. They are **not** a resolved lock, a security audit, or proof that the combined environment imports or runs. PyPI marks the reviewed files as pure-Python `py3-none-any` where noted, but native Radiance remains a separate platform-specific runtime.

| Candidate | Verified upstream metadata | Exact compatibility evidence | Wheel SHA-256 | Status before provisioning |
| --- | --- | --- | --- | --- |
| [ladybug-core 0.45.5](https://pypi.org/project/ladybug-core/0.45.5/) | AGPL-3.0; `py3-none-any`; Python 3.12 classifier | Requires `ladybug-geometry==1.35.11` and, on Python >=3.8, `click==8.3.3` | `8f30c9a8a39fed0a12e5b608991d1ba2e7a9be71afb9bd7b662570c9678e5ea6` | Candidate only; both dependency wheels/hashes and combined resolution are TBD |
| [honeybee-radiance 1.66.311](https://pypi.org/project/honeybee-radiance/1.66.311/) | AGPL-3.0; `py3-none-any`; Python 3.12 classifier | Requires exactly `honeybee-core==1.64.90`, `honeybee-radiance-folder==2.11.17`, `honeybee-radiance-command==1.23.0`, and `honeybee-standards==2.0.7` | `ffd31686065d775177c50db0c66644956cb47bba16549d7dcc73a28a35091a01` | Direct pins verified; transitive closure and runtime compatibility are TBD |
| [honeybee-core 1.64.90](https://pypi.org/project/honeybee-core/1.64.90/) | AGPL-3.0; `py3-none-any`; Python 3.12 classifier | Exact version required by the selected Honeybee-Radiance release | `0786e157d54196f6a9c3bcb45ccbeb029bb95e7763d2150dfc7a24739e881974` | Candidate pin verified; direct/transitive requirements still need lock resolution |
| [honeybee-radiance-folder 2.11.17](https://pypi.org/project/honeybee-radiance-folder/2.11.17/) | Published pure-Python wheel | Exact version required by Honeybee-Radiance | `4e3583247f12059f3914d3dc36506d21188c7d0feb4046b2a4c40a6df8538454` | Individual wheel verified; closure TBD |
| [honeybee-radiance-command 1.23.0](https://pypi.org/project/honeybee-radiance-command/1.23.0/) | Published pure-Python wheel | Exact version required by Honeybee-Radiance | `aaa268741636dd809c1fc146bd5771fa12528a0bac2560e8a8323ac40eb0db75` | Individual wheel verified; closure TBD |
| [honeybee-standards 2.0.7](https://pypi.org/project/honeybee-standards/2.0.7/) | GPL-3.0; published `py2.py3-none-any` wheel | Exact version required by Honeybee-Radiance | `194245b5bfa8f571c09b3ed8f40ee38b1a71c2c6a03b49701a19ffc3efe54679` | Individual wheel verified; data/notices and closure TBD |
| [LBNL Radiance releases](https://github.com/LBNL-ETA/Radiance/releases) | Repository documents macOS arm64 build/test support; Radiance Software License 1.0 | Select stable 6.0.3 candidate; do not select 6.1a prerelease by default | **TBD — exact 6.0.3 arm64 asset must be selected and hashed locally** | Blocked pending asset inspection, native-architecture proof, license/notices, and CLI smoke |

The release metadata does not establish that separately selected `ladybug-core 0.45.5` and the Honeybee closure agree on every shared dependency. The local owner must resolve all candidates in one fresh lock, inspect the resolver result, and reject backtracking or substitutions that change the versions above without a new review. Every artifact in the final lock needs a SHA-256. Source distributions and build-from-source fallbacks are disallowed for the first trial unless separately reviewed.

## License and public-distribution boundary

- Ladybug Core, Honeybee Core, and Honeybee Radiance identify as AGPL-3.0. Honeybee Standards identifies as GPL-3.0. Preserve their license texts, copyright notices, dependency notices, and exact source links in the local intake record.
- Private local execution of unmodified packages is the proposed first use. Do not vendor their wheels or source into this repository, copy library code into project source, or ship the Python environment in a public preview.
- Distribution of covered or modified AGPL software, and remote network interaction with a modified AGPL program, can trigger source-access and notice duties. A future hosted API, combined distributable, modified package, or public service therefore requires an explicit licensing review and a Corresponding Source plan before deployment. Do not assume that a subprocess boundary either creates or avoids obligations.
- Radiance uses the permissive Radiance Software License 1.0, which requires retention of notices and specified acknowledgment for redistribution and restricts endorsement/naming. Keep its license beside the isolated binary. Do not republish the binary from this repository.
- Simulation inputs and numerical outputs should be stored separately from third-party runtime files. Their distribution status still needs review if they embed upstream examples, standards data, or other licensed content.

This is engineering planning, not legal advice. Public distribution remains a human approval gate.

## Proposed isolated provisioning plan — owner approval required

Use two new machine-local directories outside the repository and outside the existing CAD Python: one Python environment/cache for the optics lane and one versioned Radiance 6.0.3 directory. Give them explicit names recorded in a local receipt; do not expose their absolute paths in Git.

1. **Reconfirm the immutable inputs.** Record repository HEAD/dirty state, macOS/arm64, Python and uv versions, free space, and whether any Radiance command already resolves. Stop if the worktree has unrelated changes or free space is below 5 GiB.
2. **Approve bounded network intake.** Owner explicitly authorizes access only to PyPI files named by the proposed lock and the selected official LBNL-ETA release asset. No credentials, package indexes, telemetry, cloud accounts, global installers, Homebrew, or `sudo`.
3. **Resolve without installing.** In a disposable resolution directory, request the three top-level candidates `ladybug-core==0.45.5`, `honeybee-core==1.64.90`, and `honeybee-radiance==1.66.311` for CPython 3.12.12. Generate a fully pinned, hash-complete lock. Fail closed on an sdist, VCS dependency, unpinned requirement, unexpected platform wheel, dependency conflict, or resolver substitution.
4. **Review the closure.** Record every package/version/file/hash, Python requirement, license, wheel tag, compressed size, installed-size estimate, entry point, update/network behavior, and known vulnerability/advisory result. Confirm that the verified direct pins above are unchanged. This review is the provisioning approval checkpoint.
5. **Select Radiance.** On the official 6.0.3 release page, record the exact macOS arm64 asset name, release/tag/commit, byte size, SHA-256, any signature/provenance, license, and required auxiliary data. Reject a universal/x86-only or mutable workflow artifact unless separately approved. Confirm native `arm64` with the operating-system binary inspection tool after extraction.
6. **Install locally and offline from the reviewed intake.** Create a fresh Python virtual environment using the existing Python 3.12.12 and synchronize only from the hash-verified local wheel set. Extract Radiance only into its versioned local directory. Do not modify global `PATH`, `PYTHONPATH`, `RAYPATH`, shell profiles, the CAD environment, repository lockfiles, or agent configuration.
7. **Use a per-process launcher.** Set the Radiance binary/library/data paths only for the optics command process. The launcher must record versions and fail if commands resolve outside the approved directories.
8. **Smoke before science.** Verify package imports and CLI help/version, native Radiance architecture, dynamic library references, `oconv`, `rtrace`, `rpict`, and the expected Radiance data lookup. Confirm an offline run with network disabled. These checks establish operability only, not numerical validity.
9. **Run the benchmarks below.** Use a fresh output directory, one process at a time, immutable inputs, captured stdout/stderr, wall time, peak resource observation where available, and hashes for generated scene/sensor/result files.
10. **Stop for review.** Adopt, revise, or remove the candidate only after owner review. Do not begin M3 or publish results based on this preflight.

## Resource, time, cost, and rollback envelope

The exact footprint remains TBD until lock and asset selection. For the first local trial, use conservative ceilings rather than treating current small wheel files as the installed total.

| Resource | Planning ceiling / stop rule |
| --- | --- |
| Network intake | At most 500 MiB for reviewed Python artifacts plus 250 MiB for one official Radiance asset; stop on any unlisted download |
| Installed runtime | At most 500 MiB Python environment plus 500 MiB Radiance/runtime data |
| Benchmark evidence | At most 1 GiB for scenes, octrees, grids, logs, and results; no rendered image sequence |
| Free-space reserve | Keep at least 5 GiB free throughout; current bounded check found about 21.36 GiB |
| CPU/concurrency | Native arm64, one benchmark process at a time; no background service |
| Memory | Expected working ceiling 4 GiB RSS for these small fixtures; stop and record if exceeded rather than increasing scope |
| Time | 30 minutes intake/review, 30 minutes install/smoke, 60 minutes benchmark and comparison; stop after 2 hours total or 15 minutes for one route |
| Cost | USD 0; no paid API, hosted runner, deployment, or subscription |

Rollback is deletion of only the two explicitly recorded candidate directories and their dedicated intake cache, preferably by moving those exact paths to Trash after preserving the manifest and authorized evidence. Unset the process-local environment and confirm the CAD Python, repository, shell profiles, and global command resolution are unchanged. Never remove a shared uv cache, shared Python, existing Radiance install, or prior evidence. If results are under review, retain the lock, manifest, logs, and hashes but not third-party binaries in Git.

## Benchmark ladder and acceptance tolerances

Freeze all geometry, materials, sky/sun, sensor coordinates, Radiance parameters, units, and conversion factors before the first run. Both routes must consume the same canonical scene and invoke the same approved Radiance 6.0.3 binaries. A Honeybee/direct match is wrapper/export parity, **not** independent validation of Radiance physics.

### A. Analytical uniform-sky check

Use an unobstructed upward horizontal sensor under a spatially uniform diffuse sky of declared luminance `L`, with ground and sun disabled. The analytical photometric reference is `E_h = pi * L`. Use the documented Radiance photometric conversion consistently and record it in the fixture.

Pass all of the following:

- direct CLI result differs from `pi * L` by at most 1%;
- Honeybee route differs from the direct CLI by at most 0.5%;
- three clean repeats per route differ by at most 0.1%;
- changing `L` by a declared scalar changes every result by that scalar within 0.1%; and
- a deliberately inverted sensor normal or missing sky is rejected or produces the predeclared failing result.

No absolute illuminance value is predicted in this document; `L` is selected and frozen with the fixture.

### B. Analytical direct-sun/shadow check

Use a planar aperture and opaque occluder with a declared parallel sun vector, zero ambient bounces, and a sensor grid whose points are at least 10 mm from the analytical shadow boundary. Compute line-of-sight and cosine projection analytically before solver execution.

Pass all of the following:

- 100% agreement on lit/shaded classification for non-boundary sensors;
- normalized direct-component magnitude within 1% of the analytic cosine projection at lit sensors;
- Honeybee/direct CLI per-sensor difference at most 0.5% of the imposed exterior direct normal illuminance; and
- negative controls for a flipped sun vector, removed occluder, and millimetre/metre scale error fail the frozen oracle.

### C. Preliminary Living Window room comparison

This scene is a controlled translation/comparison fixture, not a validated building model.

- **Room:** 4.0 m east-west (`X`) × 5.0 m inward depth (`Y`) × 2.7 m up (`Z`). The window is centered on the `Y=0` wall. Interior is `+Y`; `+Z` is up; `+X` is east. The wall outward normal is south (`-Y`).
- **Actual CAD window:** consume the authoritative 1.2 × 1.5 m, Z-up window assembly from `experiments/invention-lab/lw-shade-002/public/assets/nominal_025.step`, not a redrawn shade. Its current manifest SHA-256 is `3edc70ff428277844b7dafda050af087f9732d8bfc0e8e0657d389f6470dc499`. Mount the frame bottom at `Z=0.6 m` (preliminary interpretation of “0.6 m sill”), so the overall top is `Z=2.1 m`. Confirm this interpretation with the owner before execution. The CAD glazing envelope is 1.08 × 1.06 m and lies 0.22–1.28 m above the frame bottom. Preserve named components and the 25-degree nominal slat pose; 0/60-degree poses are later comparison variants, not geometry rewrites.
- **Workplane:** upward sensors at `Z=0.8 m`, 0.5 m square spacing, at least 0.25 m from every wall. Freeze the exact ordered point list and normals in the scene manifest.
- **Assumed optical materials:** neutral diffuse ceiling reflectance 0.80, walls 0.50, floor 0.20, opaque frame 0.20, slats 0.50, and neutral glazing visible transmittance 0.70. These are test assumptions, not measured product properties. Record exact Radiance modifier parameters and run a declared sensitivity case before any design conclusion.
- **Sky/solar frame:** first use the uniform/known sky from A without sun. The direct-sun case assumes a true-south wall, solar azimuth 180 degrees clockwise from north, altitude 45 degrees, and scene direction from origin toward sun `(0, -cos(45 degrees), sin(45 degrees))`. This is a synthetic coordinate check, not a weather/location claim. An EPW, climate, date/time, spectral glazing, BSDF, exterior context, and annual metrics are deferred.

Before numerical comparison, require exact component/material/sensor ID sets, matching polygon topology, bounds within 0.5 mm of the canonical export, and total surface areas within 0.1%. Then require:

- Honeybee/direct CLI mean absolute per-sensor difference no greater than 0.5% of imposed exterior horizontal illuminance;
- maximum per-sensor difference no greater than 1% of imposed exterior horizontal illuminance;
- three-run repeatability within 0.1% per sensor;
- identical pass/fail classification for all analytical shadow-control sensors; and
- recorded wall time, peak observed memory, command versions, scene/result hashes, and every warning for each route.

These normalized tolerances avoid inventing lux predictions. If either route misses them, preserve both outputs and stop; do not tune parameters independently or average away the discrepancy.

## One scene, two execution routes

Keep CAD as the geometry authority and define one versioned, solver-neutral scene manifest as the only translation boundary. It contains units, coordinate transform, source STEP/hash, ordered named surfaces, apertures and shades, material IDs/parameters, sensor points/normals, sky/sun frame, solver parameters, and expected analytical values. Generate this manifest once from the approved CAD snapshot.

Two thin exporters consume that same manifest:

1. The **Honeybee adapter** maps canonical room faces, aperture, CAD-derived shade polygons, modifiers, grid, and sky to Honeybee objects and emits its Radiance inputs.
2. The **direct adapter** writes Radiance materials, polygons, sky, and ordered sensor points from the identical canonical arrays and calls `oconv`/`rtrace` directly.

Hash the canonical vertex/material/sensor arrays and compare them at both exporter boundaries. Adapters may translate syntax, never regenerate dimensions, slat poses, sensor grids, or materials. Honeybee output may be retained for inspection, but it does not become a second geometry authority. The direct route is a compact reference/fallback, not a duplicated application architecture.

## Exact local Antigravity UI handoff checklist

The owner should perform this sequence locally at home and record a private receipt. Checkboxes are intentionally left open.

- [ ] Open Issue #37, Issue #40, and the roadmap pinned at `7243e4356a8e4a5591217050559c53c05a4ddbeb`; confirm this document matches the current authorized gate.
- [ ] Confirm repository HEAD, branch, dirty state, and that the v1.0 baseline/CAD evidence hashes are unchanged. Do not merge or regenerate evidence.
- [ ] Confirm arm64, Python 3.12.12, uv version, free space >=5 GiB, and whether `rtrace` already exists. Record paths privately, not in Git.
- [ ] Review the six Python release pages above, their license files, exact direct requirements, release dates/provenance, and wheel hashes.
- [ ] Grant a one-time bounded network/install approval, or stop. Do not sign in, use credentials, alter firewall/network policy, or enable a package source beyond official PyPI and LBNL-ETA GitHub.
- [ ] Resolve the full CPython 3.12 lock without installation. Confirm every dependency is pinned to one wheel with SHA-256; reject sdists, VCS sources, conflicts, backtracking substitutions, or missing license metadata.
- [ ] Record the resolved lock and dependency/license report as local review evidence. Mark unresolved hashes/versions as blockers; never fill them from assumption.
- [ ] On the official Radiance release page, choose the stable 6.0.3 macOS arm64 asset and record exact asset name, tag/commit, URL, bytes, SHA-256, signature/provenance, license, and auxiliary data. Confirm 6.1a is not selected accidentally.
- [ ] Recheck disk/resource ceilings and approve the exact artifacts. Create new optics-only runtime directories outside the repo/CAD environment; make no global or shell-profile changes.
- [ ] Install offline from the reviewed, hash-verified intake. Confirm the Python environment contains only the lock and the Radiance binaries are native arm64 with expected dynamic libraries.
- [ ] With network disabled, record `python --version`, uv version, package versions, Honeybee/Ladybug CLI help/version, `rtrace`/`oconv`/`rpict` versions, binary architecture, and data lookup. Stop on warnings that affect provenance or execution.
- [ ] Freeze the analytical fixtures, scene manifest, solver parameters, conversions, negative controls, and tolerances before running them.
- [ ] Run A, then B, then the Honeybee/direct room comparison sequentially into fresh output directories. Record exact commands, start/end/wall time, resources, hashes, stdout/stderr, and failures. Never overwrite Session 0 or v1.0 evidence.
- [ ] Review semantic geometry/material/solar-frame correctness separately from numerical parity. A matching wrong scene is a failure.
- [ ] Obtain a genuinely separate reviewer before claiming validation. This preflight author is not an independent reviewer.
- [ ] Decide: adopt the pinned local route, revise and rerun under new approval, use direct CLI only, or roll back. Any M3 integration/public service/distribution is a new authorization.

## Open blockers and next decision

1. Fetch and review the pinned roadmap and current Issue #40 locally; they were not fully available in this remote worktree.
2. Resolve and hash the complete Python 3.12 wheel closure, including `ladybug-geometry==1.35.11`, `click==8.3.3`, and every Honeybee transitive dependency.
3. Identify and hash the official Radiance 6.0.3 macOS arm64 asset and verify its installed native architecture/data layout.
4. Confirm the 0.6 m sill interpretation, frozen material assumptions, and exact sensor grid with the owner.
5. Rerun the browser QA/performance commands in a lane allowed to bind `127.0.0.1:5199`; the remote sandbox produced no browser-test counts.

The next authorized action is the owner’s local UI review of this checklist and, only if accepted, a separate approval for bounded dependency resolution/provisioning. Until then, runtime adoption remains **TBD / not tested**.
