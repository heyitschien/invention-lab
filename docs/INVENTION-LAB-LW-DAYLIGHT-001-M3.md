# LW-DAYLIGHT-001 — Living Room Daylight Laboratory (M3.1–M3.4 Report)

Date: 2026-12-01 (reconciled to committed atomic dataset bundle `lw-daylight-001-0d6c7a24871a1269`)  
Scope: Issues **#40** (M3.1 scene contract), **#41** (M3.2 numerical experiment), **#42** (M3.3 Three.js interactive viewer), and **#53** (M3.4 visual sunlight correction, analytical panel, dual units & seven-lesson science guide)  
Base revision: verified PR #50 (`e221454f2c85be6a2022b11acd9d77fe23329d74`), preserving frozen `invention-lab-v1.0` (`b1a2d6c79b5a74db34a0f0212d9888db55037448`)  
Direct-beam reference: pinned PR #49 (`48cbffd2ccf4bb0334643ac872d817f9c63eb152`, `results.csv` SHA-256 `110b15ba7203d65de43a769f9cac17bde847d9bdd30421a775d4b5870529fc91`)  
Owner plain-English guide: [docs/INVENTION-LAB-LW-DAYLIGHT-001-GUIDE.md](./INVENTION-LAB-LW-DAYLIGHT-001-GUIDE.md)

---

## 1. Scene Contract & Explicit Modeling Assumptions

| Parameter | Frozen M3 Reference Value | Basis / Status |
|---|---|---|
| Room interior volume | `4.0 m` width (`X ∈ [-2.0, +2.0]`) × `5.0 m` depth (`Y ∈ [0.0, +5.0]`, `+Y` indoors) × `2.7 m` height (`Z ∈ [0.0, +2.7]`) | Honeybee `Room.from_box`, bare room (no furnishings in physics) |
| Window assembly | Actual frozen 51-solid CAD `LW-SHADE-002` (`pose_000.step`, `nominal_025.step`, `pose_060.step`, `shade_full.glb`) | Authoritative 13 slats (`60 × 4 mm`, `80 mm` pitch, `-theta` about `+X`); all 6 SHA-256 hashes verified |
| Window mounting | Centered on south wall (`Y = 0`), frame bottom `Z = 0.60 m`, frame top `Z = 2.10 m`, glazing opening `1.08 × 1.06 m` (`X ∈ [-0.54, +0.54], Z ∈ [0.82, 1.88]`) | Transform `[X_cad*0.001 - 0.60, Y_cad*0.001, Z_cad*0.001 + 0.60]`; Three.js mapping `[X, Z, -Y]` |
| Glazing optics | Single Honeybee `Aperture` with `Glass.from_single_transmittance(..., 0.70)` (Radiance transmissivity `0.762842`) | **Modeling assumption** (not measured BSDF); 3 CAD glazing solids excluded to prevent double-counting |
| Surface reflectances | Ceiling `0.80`, Walls `0.50`, Floor `0.20`, Frame/vents/hardware `0.20`, Slats `0.50`, Exterior ground `0.20` (neutral matte `Plastic`, `spec=0, rough=0`) | **Preliminary modeling assumptions**, not measured product finishes |
| Workplane sensor grid | `Z = 0.80 m`, `0.25 m` wall inset, `0.25 m` square pitch → `15 × 19 = 285` upward (`+Z`) sensors | Exported in both optical `[X, Y, Z]` and Three.js `[X, Z, -Y]` coordinates |
| Solar reference & sky | **Los Angeles, CA** (`34.0522° N, 118.2437° W`, explicit `UTC-8 PST`, `north_angle = 0°`), Ladybug `Sunpath` → Honeybee `CIE(altitude, azimuth, sky_type=0)` | Verified **single `source sun` primitive** (`0.000021°–0.000031°` match to Ladybug; zero double-counting) |
| Solver runtime | Native arm64 `RADIANCE 6.1a 2026-11-20 LBNL (6.1.84f888ec65)` | Recorded verbatim in `manifest.json` & `illuminance_results.json` |

---

## 2. Gate 1 — M1 Direct-Beam Cross-Check on Exact CAD Aperture

Before interpreting room results, direct-only Radiance (`-ab 0`, glass omitted, `71 × 71 = 5,041` sensors on outer glazing plane `Y = -0.012 m`, due South `alpha = 45.0°, gamma = 0.0°`) was compared directly against pinned PR #49 (`48cbffd2`) VTK ray-tracing results (tolerance `<= 1.0 pp`):

| Window State | Radiance Passing | M1 Pinned Passing | Radiance Blocked | M1 Pinned Blocked | Abs Diff | Gate (`<= 1.0 pp`) |
|---|---:|---:|---:|---:|---:|---|
| `slats_removed` | `95.77%` | `96.37%` | `4.23%` | `3.63%` | `0.59 pp` | **PASS** |
| `pose_000` (`0°`) | `23.94%` | `24.59%` | `76.06%` | `75.41%` | `0.64 pp` | **PASS** |
| `nominal_025` (`25°`) | `57.75%` | `57.80%` | `42.25%` | `42.20%` | `0.06 pp` | **PASS** |
| `pose_060` (`60°`) | `64.79%` | `65.58%` | `35.21%` | `34.42%` | `0.80 pp` | **PASS** |

*Result:* Two completely independent ray-tracing solvers (OCCT/VTK vs. LBNL Radiance 6.1a) agree to `0.06–0.80 pp` across all four CAD window states, confirming exact geometry fidelity, unit scaling, and `-theta` slat orientation.

---

## 3. Sampling, Bounce & Convergence Engineering Audit

Initial testing with a low-bounce ambient-cache profile (`-ab 2 -ad 1024 -as 256 -ar 128 -aa 0.15 -lw 1e-3`) **failed** our predeclared `< 5%` convergence gate against `-ab 4 -ad 4096 -as 1024 -aa 0.08 -lw 2e-4`:
- Median workplane illuminance jumped by **`+28.3%` to `+31.3%`** (`157.2 → 228.8 lux` at `nominal_025`), proving that `-ab 2` truncates real room inter-reflections off the `0.80` ceiling and `0.50` walls in a `5 m`-deep room.
- Additionally, tight ambient caching (`-aa 0.08 -ar 256`) created excessive cache records on the `26,944` CAD triangles (`105–150 s` per pose at `-ab 4`, timing out at `-ab 6`).

Switching to **unbiased multi-core Radiance Monte Carlo path tracing (`-aa 0 -n 8`)** with proper Russian-roulette weight cutoff (`-lw <= 1/(ad*10)`) resolved both issues cleanly:
- **Production `standard` profile:** `-I+ -h -n 8 -ab 7 -ad 8192 -aa 0 -lw 5e-6 -dc 1 -dt 0 -dj 0` (~`5.3 s` per pose)
- **Verification `refined` profile:** `-I+ -h -n 8 -ab 8 -ad 16384 -aa 0 -lw 2e-6 -dc 1 -dt 0 -dj 0` (~`9.9–10.8 s` per pose)
- **Standard repeatability (2 clean runs, `la_equinox_noon_pst` / `nominal_025`):** **`0.0141%`** mean delta (`0.000141`).

| Convergence Case | `standard` Mean | `refined` Mean | Mean Delta | `standard` Median | `refined` Median | Median Delta | Per-Sensor Median Delta (`>= 10 lux`) | Gate (`< 5%`) |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| Equinox / `slats_removed` | `1,762.70 lux` | `1,767.56 lux` | `0.27%` | `275.63 lux` | `279.28 lux` | `1.31%` | `1.94%` | **PASS** |
| Equinox / `nominal_025` | `1,021.66 lux` | `1,027.62 lux` | `0.58%` | `233.99 lux` | `244.74 lux` | `4.39%` | `2.76%` | **PASS** |
| Winter / `nominal_025` | `2,775.08 lux` | `2,777.17 lux` | `0.08%` | `296.38 lux` | `301.23 lux` | `1.61%` | `1.50%` | **PASS** |

---

## 4. Actual Los Angeles Living Room Daylight Results (`285` Sensors, `Z = 0.80 m`)

All values below match the committed atomic bundle `lw-daylight-001-0d6c7a24871a1269` (`illuminance_results.json`, SHA-256 `5ec7304a9b2c04c94e655990fbf22606dfa352a3a251e1203acb9054d5644d3b`).

### Case A — Los Angeles Vernal Equinox Noon (`Mar 21, 12:00 PST`)
- **Ladybug Sun:** `alt = 56.5119°`, `az = 180.0165°` (`gensky` single-sun agreement `0.000021°`)
- **Exterior reference:** Horizontal global `71,121 lux` (direct `62,512 lux`); South vertical global `55,244 lux` (direct `41,357 lux`)
- **Analytical no-slat reach:** Floor (`Z = 0.00 m`) `0.54 → 1.24 m` (`1.78 → 4.08 ft`); Sensor plane (`Z = 0.80 m`) `0.01 → 0.71 m` (`10 / 285` sensors — exact 285/285 match with `slats_removed` `-ab 0`).

| Window State | Direct-Only Mean (`-ab 0`) | Total Converged Mean (`-ab 7`) | Diffuse + Reflected Mean | Total Median | Total Max | Sensors `>= 300 lux` | Total Mean vs. Baseline |
|---|---:|---:|---:|---:|---:|---:|---:|
| `slats_removed` | `1,366.23 lux` | `1,762.70 lux` | `396.48 lux` | `275.63 lux` | `41,900.34 lux` | `122 / 285` | `100.00%` |
| `pose_000` (`0°`) | `0.00 lux` | `291.05 lux` | `291.05 lux` | `204.69 lux` | `1,865.27 lux` | `71 / 285` | `16.51%` |
| `nominal_025` (`25°`) | `683.11 lux` | `1,021.66 lux` | `338.55 lux` | `233.99 lux` | `40,719.46 lux` | `90 / 285` | `57.96%` |
| `pose_060` (`60°`) | `1,366.23 lux` | `1,591.72 lux` | `225.50 lux` | `144.60 lux` | `40,990.50 lux` | `39 / 285` | `90.30%` |

### Case B — Los Angeles Winter Solstice Noon (`Dec 21, 12:00 PST`)
- **Ladybug Sun:** `alt = 32.5011°`, `az = 182.3580°` (`gensky` single-sun agreement `0.000031°`)
- **Exterior reference:** Horizontal global `43,670 lux` (direct `36,236 lux`); South vertical global `70,057 lux` (direct `56,828 lux`)
- **Analytical no-slat reach:** Floor (`Z = 0.00 m`) `1.29 → 2.95 m` (`4.22 → 9.67 ft`, `+0.05 → +0.12 m` East shift); Sensor plane (`Z = 0.80 m`) `0.03 → 1.69 m` (`27 / 285` sensors — exact 285/285 match with `slats_removed` `-ab 0`).

| Window State | Direct-Only Mean (`-ab 0`) | Total Converged Mean (`-ab 7`) | Diffuse + Reflected Mean | Total Median | Total Max | Sensors `>= 300 lux` | Total Mean vs. Baseline |
|---|---:|---:|---:|---:|---:|---:|---:|
| `slats_removed` | `2,348.90 lux` | `2,866.58 lux` | `517.68 lux` | `360.46 lux` | `27,781.23 lux` | `199 / 285` | `100.00%` |
| `pose_000` (`0°`) | `0.00 lux` | `383.53 lux` | `383.53 lux` | `273.56 lux` | `1,937.88 lux` | `119 / 285` | `13.38%` |
| `nominal_025` (`25°`) | `2,348.90 lux` | `2,775.08 lux` | `426.18 lux` | `296.38 lux` | `27,035.12 lux` | `139 / 285` | `96.81%` |
| `pose_060` (`60°`) | `0.00 lux` | `275.83 lux` | `275.83 lux` | `177.37 lux` | `1,950.18 lux` | `59 / 285` | `9.62%` |

### Key Physical Observations
1. **Directional selectivity of `-theta` CAD slats:** Because the Living Window slats rotate `-theta` about `+X` (indoor edge drops as `theta` increases), **`0°` horizontal slats** block direct solar beam incidence on the workplane at both Equinox (`56.5°`) and Winter (`32.5°`) noon (`0.00 lux` direct) while preserving `205–274 lux` median diffuse+reflected daylight. **`25°` nominal slats** align with the low `32.5°` winter sun (`96.81%` of unshaded mean, `139/285 >= 300 lux`) while cutting Equinox direct beam in half (`57.96%`). **`60°` steep slats** open toward high `56.5°` Equinox sun (`90.30%`, though reducing diffuse sky) while blocking direct solar beam incidence against low `32.5°` winter sun (`9.62%`, `0.00 lux` direct). *(Note: these are workplane illuminance metrics only; DGP glare is not evaluated.)*
2. **Negative controls (all PASS):**
   - Opaque shuttered aperture: max room illuminance `0.001665 lux` (`<= 0.2 lux` threshold — zero wall/frame leaks).
   - Night below-horizon (`00:00 PST`) and invalid slat state (`pose_090`): rejected fail-closed (`ValueError`).
   - Tampered frozen CAD SHA-256: rejected fail-closed by `doctor` and `extract_cad_window.py`.

---

## 5. Viewer-Ready Datasets & M3.4 Mathematically Grounded Visualization (`#42`, `#53`)

Committed under `experiments/invention-lab/lw-daylight-001/public/data/` with SHA-256 provenance in `manifest.json` (`bundle_id: lw-daylight-001-0d6c7a24871a1269`):
- `room_geometry.json`: `4 × 5 × 2.7 m` room bounds, glazing cutout, `shade_full.glb` mount (`[-0.60, +0.60, 0.0]` in Three.js), material assumptions, and `285` sensor coordinates in both optical `[X, Y, Z]` and Three.js `[X, Z, -Y]`.
- `illuminance_results.json`: full direct-only, converged total, diffuse+reflected summaries, per-sensor 285-element lux arrays, M1 cross-check, convergence audit, and negative controls.
- `illuminance_grid.csv`: tidy `2,280`-row table (`2 skies × 4 states × 285 sensors`).
- `manifest.json`: SHA-256 integrity manifest binding `scenario.json`, all 6 frozen CAD source files, and all output datasets.

**M3.4 + M3.5 Viewer & Solar Observatory Refinements (`#53`, `#54`):**
- **Cutaway-independent physical shadow occlusion:** Camera-invisible solid shadow barriers (`colorWrite: false, depthWrite: false, shadowSide: DoubleSide`) built strictly from `room_geometry.json` prevent sunlight from penetrating opaque ceilings or walls in all views, including Overhead Plan cutaway.
- **Exact Three.js sun vector alignment:** `sunLight.position` is derived relative to `sunLight.target.position` (`[0, 1.35, -2.5]`) along the mapped Ladybug unit vector `[sx, sz, -sy]`, achieving `< 0.0001°` directional error.
- **Direct-light isolation & opaque-window negative control:** Interactive toggles isolate direct sunlight from ambient/lamp fill and close an opaque aperture shutter to demonstrate zero interior light leaks.
- **Interactive educational sunlight panel & dual units (Metric / US):** 1:1 side-section SVG diagram, live Floor (`Z = 0.00 m`) and Sensor Plane (`Z = 0.80 m`) reach equations, 3D footprint/ray guide overlay, 3-way traceability comparison (Analytical vs. Visual CAD vs. Radiance `-ab 0`), display-only SI ↔ US (`ft`, `in`, `fc`) conversion, and collapsible walkthrough.
- **Interactive Solar Observatory (M3.5):** Reproducible Ladybug ephemeris (`public/data/solar_ephemeris.json` + separate `solar_ephemeris_manifest.json`, `ladybug-core 0.45.5`, 5-min fixed `UTC-8 PST` cadence across `mar21`, `jun21`, `dec21`, `0.0000°` noon agreement with committed Radiance data); non-occluding 3D horizon ring, N/E/S/W compass, seasonal daylight paths, clickable path nodes, visible sun marker (hidden below horizon), fixed-PST time scrubber & playback, and strict Radiance lockout (`Unavailable`) for every non-verified date/time.

**Limitations:** Point-in-time CIE clear skies only (only Mar 21 & Dec 21 at `12:00 PST` have precomputed Radiance lux; all other ephemeris times and Jun 21 are astronomy/geometry/illustrative shadows only — no EPW weather files, annual sDA/ASE, DGP glare, thermal/SHGC, or CFD); bare room with assumed neutral diffuse reflectances and single-value `T_vis = 0.70` glazing; Japandi furnishings in Architectural Preview are visual-only and excluded from Radiance physics.
