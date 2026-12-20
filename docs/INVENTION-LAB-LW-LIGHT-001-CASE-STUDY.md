# LW-LIGHT-001 Case Study — Quantitative Direct-Beam Geometric Optics (Milestone 1)

**Date:** 2026-11-29  
**Study ID:** `LW-LIGHT-001` (Milestone 1 of Roadmap PR #32 @ `7243e4356a8e4a5591217050559c53c05a4ddbeb`)  
**Frozen CAD Baseline:** `invention-lab-v1.0` (`main` @ `b1a2d6c79b5a74db34a0f0212d9888db55037448`, `LW-SHADE-002` `manifest.json` SHA-256 `67c5c08922d874c30acd82d5492451cd5bdbec26966eac65560195e7942503db`)  
**Scope:** Bounded geometric direct-beam blockage only. Excludes Radiance, room illuminance, diffuse sky, thermal/SHGC, and CFD.

---

## 1. Question & Reuse-Before-Build Decision

**Question:** How much of a direct solar beam incident on the `LW-SHADE-002` Living Window glazing aperture is geometrically blocked as slat angle `theta` and sun direction `(alpha, gamma)` vary, and how does the finite 3D CAD window differ from an infinite periodic slat approximation?

**Reuse decision (zero new dependencies):**
- **Finite 3D CAD intersection:** Reused the locked `CADQUERY_PYTHON` environment (`Python 3.12.12`, `OCP 7.9.3.1`, `VTK 9.6.2`, `NumPy 2.5.5`). Frozen STEPCAF pose assemblies (`pose_000.step`, `nominal_025.step`, `pose_060.step`, 51 solids each) are read directly via `STEPCAFControl_Reader`, tessellated via `BRepMesh_IncrementalMesh` (`0.25 mm` linear deflection), and queried with `vtkStaticCellLocator`. No general-purpose ray engine was written.
- **Periodic 2D analytic & ray oracle:** Frozen periodic fixture (`c = 60 mm`, `t = 4 mm`, `p = 80 mm`) cross-checked by a narrow 2D oriented-rectangle slab-intersection routine in NumPy.
- **Visual reuse:** Reused frozen `lw-shade-002/public/assets/shade_full.glb` (SHA-256 `35ade8f9...`, zero bytes modified, copied read-only at build time so no duplicate GLB is committed).

---

## 2. Sign Verification Against Actual CAD STEP Poses

In the frozen `LW-SHADE-002` right-handed CAD frame (`+X` width `0..1200 mm`, `+Y` indoors, `+Z` up):
- All 13 `shade.slat_rotor_01..13` transforms in `pose_000.step`, `nominal_025.step`, and `pose_060.step` match `R_x(-theta)` about `(Y = -98 mm, Z = z_i)` to `<= 1.90 × 10⁻¹³`.
- Actual tessellated vertices on middle slat `shade.slat_rotor_07` (`Z = 750 mm`) confirm the indoor edge drops below the outdoor edge as `theta` increases: `ΔZ = 0.000 mm` at `0°`, `-21.732 mm` at `25°`, and `-49.962 mm` at `60°` (`dz/dy = -tan(theta)`).
- Incoming solar beam at elevation `alpha` and relative azimuth `gamma` from outward normal `-Y` has propagation `d = (-cos α sin γ, cos α cos γ, -sin α)` and Y–Z slope `dz/dy = -tan(alpha_p)` where `alpha_p = atan(tan α / cos γ)`.
- **Key physical consequence:** Because slats tilt downward toward indoors (`-theta` about `+X`), the beam becomes **parallel to the slat chord** when `alpha_p = theta`, giving minimum blockage `t / (p cos α_p)`:
  `f_blocked(α_p, θ) = min(1, (c |sin(α_p − θ)| + t |cos(α_p − θ)|) / (p cos α_p))` for `0° <= α_p < 90°`.
- **Wrong-sign negative control (`+theta` about `+X`, i.e., `α + θ`):** Diverges from actual frozen CAD STEP poses by **`61.78 pp`** at `(θ = 25°, α = 25°)` (`66.94%` vs `5.16%` CAD) and **`91.79 pp`** at `(θ = 60°, α = 60°)` (`100.00%` vs `8.21%` CAD).

---

## 3. Exact Denominator, Convergence & Pitch-Aliasing Finding

- **Exact Aperture Denominator:** Outer glazing face of `window.glazing_outer` at `Y = -12.0 mm`, `X ∈ [60, 1140] mm` (`1080 mm`), `Z ∈ [220, 1280] mm` (`1060 mm`), gross area **`1,144,800 mm²` (`1.1448 m²`)**. The identical denominator is used across `finite_slats_only` (13 slats vs `0.00%` bare aperture), `finite_full_window` (all 48 opaque non-glazing CAD solids), and `finite_window_slats_removed` (35 opaque non-glazing CAD solids with all 13 slats removed).
- **Periodic agreement & convergence:** Across all 78 sweep cases (54 normal + 24 oblique), periodic analytic formula vs independent 2D ray oracle (`N = 1024`) agrees to max **`0.0968 pp`** (predeclared tolerance `<= 1.00 pp`). Periodic convergence `1024 → 4096` rays is **`0.0977 pp`** (tol `<= 0.25 pp`).
- **Interior finite CAD vs periodic:** Across 48 valid non-bypass interior band checks (`X ∈ [100, 1100]`, integer-pitch `Z` band below top-slat bypass), finite CAD matches the periodic formula within max **`0.7851 pp`** (tol `<= 1.00 pp`).
- **Pitch-aliasing diagnostic & finite grid convergence:** Uniform grids whose vertical spacing `dz` divides the `80 mm` slat pitch evenly (`dz = 5.0 mm`, `72 × 212`) coherently phase-lock with all 13 slats and report **`0.00%`** at `(θ = 25°, α = 25°)` because all thirteen `4 mm` slat profiles fall between cell centers. Using prime non-commensurate grids (`[71×131] → [137×263] → [271×523] → [541×1061]`) eliminates pitch phase-locking and converges between production (`271 × 523 = 141,733` rays) and finest (`541 × 1061 = 574,001` rays) to **`0.2346 pp`** (tol `<= 0.50 pp`). Tessellation sensitivity (`0.25 mm` vs `0.10 mm` deflection) is **`0.0000 pp`**.

---

## 4. Quantitative Results: Periodic Approximation vs Finite CAD Window

Representative normal-horizontal incidence (`γ = 0°`) results (`results.json` / `results.csv`):

| Slat θ | Sun α | Periodic Analytic | Finite CAD Slats Only | Full CAD Window | Window, Slats Removed | Incremental Slat (Gross / Cond.) | Finite − Periodic (Slats) | Top Slat Bypass |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `0°` | `0°` | `5.00%` | `4.79%` | `4.79%` | `0.00%` | `+4.79 pp / 4.79%` | `-0.21 pp` | `48.7 mm` |
| `0°` | `25°` | `40.08%` | `38.11%` | `39.83%` | `1.72%` | `+38.11 pp / 38.78%` | `-1.97 pp` | `79.0 mm` |
| `0°` | `45°` | `79.99%` | `72.71%` | `76.34%` | `3.63%` | `+72.71 pp / 75.45%` | `-7.28 pp` | `111.5 mm` |
| `0°` | `60°` | `100.00%` | `85.64%` | `91.76%` | `6.12%` | `+85.64 pp / 91.22%` | **`-14.36 pp`** | **`145.9 mm`** |
| `25°` | `0°` | `36.23%` | `35.52%` | `35.52%` | `0.00%` | `+35.52 pp / 35.52%` | `-0.71 pp` | `34.5 mm` |
| `25°` | `25°` | `5.52%` | `5.16%` | `6.88%` | `1.72%` | `+5.16 pp / 5.25%` | `-0.36 pp` | `87.2 mm` |
| `25°` | `45°` | `42.92%` | `38.56%` | `42.20%` | `3.63%` | `+38.56 pp / 40.02%` | `-4.36 pp` | `119.6 mm` |
| `25°` | `60°` | `94.23%` | `79.57%` | `85.69%` | `6.12%` | `+79.57 pp / 84.76%` | **`-14.66 pp`** | **`166.2 mm`** |
| `60°` | `0°` | `67.45%` | `65.51%` | `65.51%` | `0.00%` | `+65.51 pp / 65.51%` | `-1.94 pp` | `22.3 mm` |
| `60°` | `25°` | `52.00%` | `49.94%` | `51.66%` | `1.72%` | `+49.94 pp / 50.81%` | `-2.06 pp` | `81.1 mm` |
| `60°` | `60°` | `10.00%` | `8.21%` | `14.32%` | `6.12%` | `+8.21 pp / 8.74%` | `-1.79 pp` | `186.5 mm` |

### Key Finite-Edge Findings
1. **Upper-edge solar bypass zone:** Because the 13 slats sit `86 mm` outboard of the outer glass (`Y = -98` vs `Y = -12 mm`) and the topmost slat center is `50 mm` below the glazing top (`Z = 1230` vs `1280 mm`), steep high-elevation sunlight slips **over the top of slat 13** onto the upper glazing band (`145.9 mm` at `θ = 0°, α = 60°`). Even after accounting for the `38 mm` frame reveal (`6.12%` blocked), `8.24%` of direct beam still passes unblocked where an infinite periodic array claims `100.00%` blockage.
2. **Slat orientation vs sun angle:** With the frozen `-theta` about `+X` CAD convention, `0°` horizontal slats block high-elevation sun most effectively (`91.76%` full window at `α = 60°`), whereas tilting to `60°` blocks low-angle glare (`65.51%` at `α = 0°`) while opening a direct sightline near `α = 60°` (`14.32%` full window).
3. **Side endplay & oblique azimuth (`γ = 30°, 45°`):** At normal incidence, the two `2.0 mm` axial endplay gaps (`X ∈ [60, 62]` and `[1138, 1140]`) reduce slat coverage by `~0.37%` (partially offset by the Ø3 mm shafts). At oblique azimuth (`γ = 30°, 45°`), profile angle `α_p` rises steeply while the `38 mm` jamb reveals and exterior support rails add asymmetric horizontal side shading captured only by the 3D CAD ray trace.

---

## 5. Boundary Handling, Negative Controls & Browser QA

- **No-slat negative control:** Bare aperture (`0` slats) returns exact `0.00%` blocked (`0 / 141,733` rays).
- **Wrong-sign negative control:** Reversing to `+theta` fails CAD STEP poses by `+61.78 pp` (`25°`) and `+91.79 pp` (`60°`).
- **Non-incident boundary handling:** 7 explicit cases covering night (`α = -10°, -0.5°`), sun behind window (`γ = 120°, -135°`), and grazing singularities (`α = 90°`, `γ = ±90°`) return `incident: false`, `blocked_fraction: null`, `passing_fraction: null` with zero `NaN`/`Inf`.
- **Out-of-range slat angles (`-1°, 61°, 90°`):** Explicitly rejected by `validate_slat_angle`.
- **Interactive Viewer & Browser QA (`browser.mjs`, Chromium `159.0.8154.6`):**
  - Desktop (`1440 × 900`) and mobile emulation (`390 × 844`): `0` browser/console/network errors, 51 frozen CAD parts loaded and verified by SHA-256, `/lw-light-001/` subpath mount verified, `4.29 MB` bundle (`max file 3.39 MB < 25 MiB`).
  - Stale-overlay provenance verified: moving the slat slider to off-pose `40°` marks finite CAD metrics `stale` while keeping live periodic analytic & 2D section rays active.
  - 3/3 tamper negative controls passed (tampered `results.json`, `manifest.json`, and `shade_full.glb` all fail closed).

---

## 6. Local Loopback Check & Exact Launch Commands

- **Pre-existing local viewer check (undisturbed):** `http://127.0.0.1:4178/` responded `HTTP 200` serving frozen `LW-SHADE-002` `schema: 2, revision: 2` (`manifest.json` SHA-256 `67c5c089...` matching this worktree); `http://127.0.0.1:4177/` responded `HTTP 200` serving an older `schema: 1` manifest (`95f92998...`). Neither pre-running process was disturbed; do not assume persistent availability after session/worktree cleanup.
- **Launch frozen `LW-SHADE-002` locally:**
  ```sh
  npm run lw-shade-002:build && npm run lw-shade-002:serve
  ```
- **Launch `LW-LIGHT-001` interactive optics viewer locally (`http://127.0.0.1:4182/`):**
  ```sh
  npm run lw-light-001:build && npm run lw-light-001:serve
  ```
- **Reproduce Python/VTK calculation & all tests:**
  ```sh
  "$CADQUERY_PYTHON" -m unittest discover -s experiments/invention-lab/lw-light-001/tests -v
  "$LAB_NODE" experiments/invention-lab/lw-light-001/lab.mjs verify --out experiments/invention-lab/lw-light-001/public/data
  npm run lw-light-001:unit
  npm run lw-light-001:build && npm run lw-light-001:test
  ```

---

## 7. Remaining Limitations & Explicit Non-Claims

1. **Direct-beam geometric optics only:** Models opaque geometric intersection of a collimated direct solar ray beam; omits solar disc angular width (`~0.53°`), diffuse sky, ground/slat interreflections, glazing spectral/angular transmittance, and room illuminance (`lux`).
2. **Three discrete CAD STEP poses:** Exact 3D finite CAD sweeps are computed at the three frozen STEPCAF poses (`0°`, `25°`, `60°`); intermediate continuous slider positions show live periodic analytic and 2D cross-section preview while explicitly marking finite CAD data stale until run via CLI.
3. **Glazing envelope vs sightline:** Uses the full `1080 × 1060 mm` `window.glazing_outer` envelope at `Y = -12 mm` before real-world glazing stops/bite; glazing panes and internal spacer are excluded from exterior ray blockage.
4. **No physical, thermal, or airflow claims:** No lux, SHGC, solar heat gain, energy savings, ventilation/CFD, structural, or physical measurement validation is claimed. Mobile QA is Playwright Chromium emulation, not a physical phone.
5. **No independent control-plane validator yet:** Verified by in-experiment Python/Node/Playwright test suites (`project-native-none`), not an independent control-plane Seatbelt validator.
