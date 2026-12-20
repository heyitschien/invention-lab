# Invention Lab M2 — Scientific Optical Integration, Calibration & Operating Guide

Date: 2026-11-30  
Scope: Issues **#37**, **#38**, and **#39** (prep), Roadmap **PR #32**, Benchmark **PR #50**  
Baseline preserved: `invention-lab-v1.0` (`b1a2d6c79b5a74db34a0f0212d9888db55037448`)  
Companion preflight document: [INVENTION-LAB-M2-OPTICS-PREFLIGHT.md](INVENTION-LAB-M2-OPTICS-PREFLIGHT.md)

---

## Plain-English Operating Guide

### What We Installed (and Where It Lives)
- We installed a small, self-contained **optical physics toolkit** on this Mac without touching your existing CAD (`CadQuery`), `Blender`, `Node.js`, or global Python setup:
  - **Radiance 6.0.3 (Apple Silicon native):** the industry-standard daylight ray-tracing engine (`22 MB` installed under `$HOME/.local/share/invention-lab/radiance-6.0.3-arm64/`).
  - **Ladybug + Honeybee Python 3.12 environment:** 16 locked Python packages for sun angles, building geometry, and Radiance orchestration (`14 MB` initial install, `19 MB` post-import with `.pyc` caches under `$HOME/.local/share/invention-lab/optics-venv-py312/`).
- Total footprint is **`36 MB` initial / `41 MB` post-import** (vs **19 GiB** free space).
- Your private machine-local lab env file (`$HOME/.config/invention-lab/env`, mode `0600`, backed up before editing) now exports exact absolute paths for `LAB_OPTICS_PYTHON`, `LAB_RADIANCE_BIN`, `LAB_RADIANCE_LIB`, and `RAYPATH` so tools never depend on shell `~` expansion.

### How to Run the Scientific Tools Anytime
```bash
# 1. Load your private machine-local lab environment
set -a
source "$HOME/.config/invention-lab/env"
set +a

# 2. Check optical toolchain health
"$LAB_OPTICS_PYTHON" experiments/invention-lab/lw-daylight-benchmark/benchmark.py probe

# 3. Run the full scientific calibration suite (takes ~0.2 seconds)
"$LAB_OPTICS_PYTHON" experiments/invention-lab/lw-daylight-benchmark/calibrate.py \
  --out /tmp/lw-m2-calibration

# 4. Run the reusable slat-aperture daylight demo (0, 25, 60 deg poses)
"$LAB_OPTICS_PYTHON" experiments/invention-lab/lw-daylight-benchmark/slat_aperture_demo.py \
  --out /tmp/lw-m2-slat-demo --angles 0,25,60

# 5. Run all 16 unit + live calibration tests
"$LAB_OPTICS_PYTHON" -m unittest discover \
  -s experiments/invention-lab/lw-daylight-benchmark -p "test_*.py" -v
```

### How to Roll Back Cleanly (Zero Side Effects)
```bash
rm -rf "$HOME/.local/share/invention-lab/optics-venv-py312" \
       "$HOME/.local/share/invention-lab/radiance-6.0.3-arm64"
# Restore your pre-edit env backup:
cp "$HOME/.config/invention-lab/env.bak-<timestamp>" "$HOME/.config/invention-lab/env"
chmod 600 "$HOME/.config/invention-lab/env"
```

---

## Verified Runtime Provenance & Footprint

Full SHA-256 lock and package metadata are recorded in:
- [requirements-optics-macos-arm64.lock](../experiments/invention-lab/lw-daylight-benchmark/requirements-optics-macos-arm64.lock)
- [runtime-provenance.json](../experiments/invention-lab/lw-daylight-benchmark/runtime-provenance.json)

| Component | Source / Version | Native Architecture & Linking | Installed Size |
|---|---|---|---:|
| LBNL Radiance | Stable tag `rad6R0P3` (`Radiance 6.0.3`, `2026-11-20`, asset `Radiance_84f888ec_OSX_arm64.zip`, SHA-256 verified; internal banner `RADIANCE 6.1a 2026-11-20 LBNL (6.1.84f888ec65)`) | `Mach-O 64-bit executable arm64`, links only `/usr/lib/libSystem.B.dylib`; includes `lib/rayinit.cal`, `skybright.cal`, `perezlum.cal`, `tregsamp.dat` | `22 MB` |
| Python Optics Venv | CPython `3.12.12`, 16 hash-verified wheels (`ladybug-core==0.45.5`, `honeybee-core==1.64.90`, `honeybee-radiance==1.66.311` + 13 transitive deps) | Pure `none-any` wheels + native `pydantic_core-2.50.5-cp312-macosx_11_0_arm64.whl` | `14 MB` initial / `19 MB` post-import |
| Existing Tools Verified Untouched | `CADQUERY_PYTHON` (`CadQuery 2.8.0`, `NumPy 2.5.5`), `BLENDER_BIN` (`Blender 4.4.0`), `invention-lab-v1.0` | Verified intact post-install | Unchanged |

---

## Actual Scientific Calibration Results (2026-11-30)

All measurements below are **actual offline solver outputs** from native arm64 Radiance 6.0.3, Ladybug Core `0.45.5`, and Honeybee Radiance `1.66.311` (`0.201 s` total wall time; distinct from analytical references and mocked unit tests).

### 1. Ladybug `Sunpath` Solar Position Calibration
- **Same-algorithm NOAA/Meeus (2017 + atmospheric refraction) software cross-check** (tolerance `<= 0.05°`; note: this confirms exact software implementation of timezone, longitude, north-angle, and sign conventions rather than independent astronomical ground truth such as JPL Horizons / USNO):
  - `sf_vernal_equinox_noon` (`37.7749, -122.4194, UTC-8`): **`0.000000°`**
  - `sf_summer_solstice_noon`: **`0.000000°`**
  - `sf_summer_0900`: **`0.000249°`**
  - `sf_summer_1500`: **`0.000250°`**
  - `equator_vernal_equinox_noon`: **`0.000000°`**
- **North rotation (`0°, 15°, 90°, -90°`):** Ladybug `Sun.sun_vector_reversed` matches `benchmark.solar_vector_model` to **`0.00000000°`** across all 4 angles.
  - *Convention verified:* `Sun.sun_vector` points **from sun toward origin** (`z < 0`), while `Sun.sun_vector_reversed` points **from origin toward sun** (`z > 0`), matching Radiance `source sun`.
- **Cross-check with Spencer (1971) & live Radiance `gensky` (West-positive `-o/-m`):**
  - Summer solstice (`Jun 21`, `09:00 / 12:00 / 15:00`): `0.099°–0.146°` agreement across all three models.
  - Vernal equinox (`Mar 21`): `0.52°–0.67°` vs yearless Spencer and `0.98°–1.57°` vs 1-harmonic `gensky` due to calendar-epoch declination slope near the equinox (confirming East/West sign and timezone conventions are exact, and confirming that M3 simulations should pass explicit solar vectors or use Ladybug NOAA ephemeris consistently rather than mixing `gensky` date/time approximations with Ladybug).

### 2. Direct Radiance 5-Sensor Benchmark & `rcalc` RGB-to-Lux Verification
- **Command contract:** `oconv` + `rtrace -I+ -h -ab 0 -dc 1 -dt 0 -dj 0` (`DNI = 800 W/m²`, South `az = 180°`, `alt = 45°`).
- **Lit unobstructed sensors (`horiz_unobstructed`, `facade_south_unobstructed`):**
  - Analytical expectation: `565.685425 W/m²` (`101,257.6911 lux`)
  - Actual Radiance output: **`565.6854 W/m²` (`101,257.6866 lux`)** — relative error **`4.41 × 10⁻⁸`** (`0.0000044%`, tolerance `<= 0.5%`).
- **Dark / anti-solar / occluded sensors (`facade_north_backfacing`, `horiz_occluded_control`, `facade_south_occluded_control`):**
  - Actual Radiance output: **`0.000000 W/m²` (`0.000000 lux`)** (exact zero).
- **Radiance `rcalc -e '$1=179*(0.265*$1+0.670*$2+0.065*$3)'` vs Python converter:**
  - `(1, 1, 1)` → `179.0000` vs `179.0000 lux` (`0.00` err)
  - `(565.685425, ...)` → `101257.6910` vs `101257.6911 lux` (`7.41 × 10⁻¹⁰` err)
  - `(10, 20, 30)` → `3222.0000` vs `3222.0000 lux` (`0.00` err)
- **Live negative controls:**
  - Inverted sensor normal `(0, 0, -1)` returned `[0.0, 0.0, 0.0]` from live `rtrace` and failed the analytical evaluator (`passed=False`).
  - Malformed `.rad` input triggered `oconv` exit code `1` (fail-closed).

### 3. Uniform Diffuse Sky Analytical Control (`E_h = pi * L`, Preflight Check A)
- Analytical reference (`L = 1.0 W/(sr·m²)`): **`3.141593 W/m²` (`562.35 lux`)**.
- Direct Radiance (3 repeats, `-ab 1 -ad 4096 -as 0 -lw 1e-5 -aa 0`): **`[3.141601, 3.141601, 3.141601] W/m²`** → **`0.00027%`** error (`<= 1.0%` gate), **`0.00000%`** repeatability.
- Honeybee `UniformSky(ground_emittance=0.0)` (3 repeats): **`[3.141601, 3.141601, 3.141601] W/m²`** → **`0.00000%`** difference vs direct Radiance (`<= 0.5%` gate).
- Scalar `2.5×` scaling linearity: ratio **`2.499885`** (`0.00462%` error, `<= 0.1%` gate).
- Inverted-normal dark control: **`0.000000 W/m²`**.

### 4. Honeybee-Radiance vs Direct Radiance 5-Sensor Parity Gate
- Upstream `honeybee.model.Model`, `Shade`, `Plastic('opaque_black', 0, 0, 0, 0, 0)`, `SensorGrid`, `model_to_rad()`, and `honeybee_radiance_command` (`Oconv`, `Rtrace`) executed against the exact same Radiance 6.0.3 binaries.
- **Unobstructed (5/5 sensors):** **`0.000000 lux`** difference (`0.00e+00`).
- **Obstructed (5/5 sensors):** **`0.000000 lux`** difference (`0.00e+00`).
- **Adoption Decision:** **Adopt Honeybee-Radiance backed by isolated native arm64 Radiance 6.0.3** for M3 (`LW-DAYLIGHT-001`), keeping direct CLI as a clean reference/fallback.

---

## Reusable Python-to-Radiance Integration Demo (`slat_aperture_demo.py`)

> **Scope & rotation notice:** This simplified 10-slat (`0.095 m` chord) coupon is an M2 solver-bridge demo only. Its tilt sign tilts the exterior edge downward (opposite to `LW-SHADE-002`'s authoritative CAD `-theta` rotation about `+X` with 13 slats, `60 × 4 mm`, `80 mm` pitch) and is **not** design authority for M3 (`LW-DAYLIGHT-001`).

Demonstrated end-to-end Python geometry → Honeybee `Model` (`Plastic` modifiers + `Shade` slats + `SensorGrid`) → isolated `oconv`/`rtrace` → structured JSON + CSV outputs (`207` workplane sensors at `Z = 0.80 m`, `Y ∈ [0.15, 1.85] m` @ `0.025 m`, `X ∈ {-0.30, 0.0, +0.30} m`; `1.08 × 1.06 m` aperture matching `LW-SHADE-002` glazing opening, `10` louver slats `0.095 m` chord, `30°` South sun, `DNI = 800 W/m²`, `-ab 0`):

| Slat Tilt Pose | Lit Sensors (`> 1 lux`) | Lit Fraction | Mean Illuminance | Max Illuminance | Mean Irradiance | Wall Time |
|---:|---:|---:|---:|---:|---:|---:|
| `0°` (open horizontal) | `99 / 207` | `47.83%` | `34,243.48 lux` | `71,600.00 lux` | `191.30 W/m²` | `0.012 s` |
| `25°` (nominal pose) | `33 / 207` | `15.94%` | `11,414.49 lux` | `71,600.00 lux` | `63.77 W/m²` | `0.011 s` |
| `60°` (closed cutoff) | `0 / 207` | `0.00%` | `0.00 lux` | `0.00 lux` | `0.00 W/m²` | `0.011 s` |

---

## Defects Identified & Fixed Transparently
1. **Explicit `LAB_RADIANCE_BIN` & `RAYPATH` resolution in `benchmark.py`:** PR #50 originally checked only `PATH` and fixed system directories, missing isolated lab installations. Fixed cleanly with fail-closed rejection of unexpanded `~` paths and explicit per-process `RAYPATH` propagation (no tolerances weakened).
2. **`probe_environment()` package classification:** Separated required minimal M2 packages (`ladybug`, `honeybee`, `honeybee_radiance`, `honeybee_radiance_command`) from excluded optional `lbt_recipes`, so `honeybee_ready` accurately reflects the minimal M2 stack.
3. **Ephemeris epoch awareness:** Documented that Ladybug `Sunpath` uses NOAA/Meeus (default year 2017 + refraction), while yearless Spencer (1971) and 1-harmonic `gensky` diverge near the vernal equinox (`0.5°–1.6°`).

---

## Scoped Remote Agent Access Proposal (Issue #39 Prep — NOT Activated Yet)

Per owner instruction, **no dispatcher permissions or `config.json` files were modified**. When the owner is ready to enable M2.3 scoped remote access for `threejs-experiment-animations` only (preserving `standing-policy.json` and `allow_codex_qa_network: false`), append only these 2 read-only directories and 4 explicit absolute variables to `account_scope.repo_overrides["threejs-experiment-animations"]`:

```json
{
  "extra_read_paths_to_append": [
    "<ABS_HOME>/.local/share/invention-lab/optics-venv-py312",
    "<ABS_HOME>/.local/share/invention-lab/radiance-6.0.3-arm64"
  ],
  "worker_env_to_append": {
    "LAB_OPTICS_PYTHON": "<ABS_HOME>/.local/share/invention-lab/optics-venv-py312/bin/python",
    "LAB_RADIANCE_BIN": "<ABS_HOME>/.local/share/invention-lab/radiance-6.0.3-arm64/bin",
    "LAB_RADIANCE_LIB": "<ABS_HOME>/.local/share/invention-lab/radiance-6.0.3-arm64/lib",
    "RAYPATH": ".:<ABS_HOME>/.local/share/invention-lab/radiance-6.0.3-arm64/lib"
  }
}
```

Because Radiance 6.0.3 links only `/usr/lib/libSystem.B.dylib` (zero Homebrew dylibs) and the optics venv has zero GUI/Keychain dependencies, both confined OpenCode Seatbelt (`native-dev`/`native-qa`) and Codex `workspace-write` (offline) are expected to run cleanly once owner activates M2.3.

---

## Readiness for `LW-DAYLIGHT-001` (The Living Room)

**READY to begin `LW-DAYLIGHT-001` (Milestone M3, Issues #40–#42).**
- Working, calibrated, native arm64 optical toolchain verified (`16/16` tests passing, `0.000000 lux` Honeybee-vs-Radiance parity, `0.00027%` diffuse sky error, `0.000000°` north rotation agreement).
- No genuine technical blockers remain for M3 local execution. Open non-blocking design confirmation before M3.1: confirm the preliminary `0.6 m` sill height interpretation and neutral diffuse room reflectances from [INVENTION-LAB-M2-OPTICS-PREFLIGHT.md](INVENTION-LAB-M2-OPTICS-PREFLIGHT.md).
