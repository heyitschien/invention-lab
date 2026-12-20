# LW-M2 Optical Benchmark Preparation (`lw-daylight-benchmark`)

Minimal, standard-library-only analytical benchmark fixture and verification harness preparing Milestone 2 (Living Room Daylight Laboratory) under Roadmap **PR #32** and Issues **#37–#38**.

> **Scope boundary:** Benchmark fixture preparation only. This directory does **not** install Radiance or Ladybug/Honeybee, does **not** run M2 production room simulations or M3 airflow/CFD, does **not** alter `package.json`, OCTO Studio, or Invention Lab v1.0 baselines, and does **not** fabricate Radiance or Honeybee results. Blocked M2 preflight documentation recovery is tracked separately via **Issue #53** (local UI).

## Host Probe Snapshot (`HEAD b1a2d6c`)

Non-invasive read-only probe results at fixture preparation time:

- **Architecture / Python:** `arm64`, Python `3.12.12` available (`LAB_PYTHON`)
- **Radiance binaries (`oconv`, `rtrace`, `gensky`, `gendaylit`, `rpict`, `rcalc`, `rfluxmtx`):** **NOT FOUND** on `PATH` or standard directories (`/usr/local/radiance/bin`, `/opt/radiance/bin`, `/opt/homebrew/bin`, `/Applications/radiance/bin`)
- **Ladybug / Honeybee CLIs & Python packages (`ladybug`, `honeybee`, `honeybee_radiance`, `lbt_recipes`):** **NOT INSTALLED**
- **Radiance / Honeybee Smoke Execution:** **`NOT_RUN`** (fail-closed; no synthetic measurements)

## Analytical & Coordinate Contract

1. **Coordinate Frame & Units (`m`, right-handed):**
   - Matches `LW-SHADE-002` CAD orientation scaled `mm → m` (`× 0.001`):
     - `+X` = East (width / slat pivot axis when `north_deg = 0°`)
     - `+Y` = North (indoors when facade faces South)
     - `-Y` = South (outdoors / exterior glazing normal)
     - `+Z` = Up (vertical)
2. **Solar Vector, North Rotation & Timezone Mapping:**
   - Solar azimuth is clockwise from true North (`0°=N, 90°=E, 180°=S, 270°=W`), matching Ladybug `Sun.azimuth`.
   - `north_deg` follows Ladybug/Honeybee `north_angle`: counter-clockwise degrees from model `+Y` to true North (`N_model = (-sin(n), cos(n), 0)`).
   - **Critical sign difference:** ISO/Ladybug longitude and UTC offset are **East-positive** (e.g., San Francisco `lon = -122.4194`, `UTC-8`, meridian `-120°`), whereas Radiance `gensky -o` and `-m` are **West-positive** (`-o 122.4194 -m 120.0000`). `to_gensky_geo_args()` performs and unit-tests this conversion.
   - `solar_position_spencer()` provides an auditable stdlib solar-time/meridian check for sign verification; M2 room runs will cross-check directly against Ladybug `Sunpath` and `gensky`.
3. **Analytically Checkable Direct-Irradiance Scene:**
   - Distant solar disk (`0.533°` angular diameter, solid angle `Ω = 2π(1 - cos(0.533°/2)) ≈ 6.796733×10⁻⁵ sr`), equal-energy `DNI = 800.0 W/m²` (`L = DNI / Ω`), due South (`az = 180°`, `alt = 45°`, `north_deg = 0°`).
   - Five deterministic sensors (`sensors.pts`): horizontal unobstructed, South-facade unobstructed (`565.6854 W/m²`, `101,257.69 lux`), North back-facing anti-solar control (`0.0`), plus horizontal and South-facade sensors at `X = 5.0 m` lit in the unobstructed scene (`sky_sun.rad`) and fully occluded (`>= 0.5 m` interior umbra margin) by zero-reflectance `opaque_black` panels in `obstruction.rad`.
   - Fixed Radiance direct-only command contract: `rtrace -I+ -h -ab 0 -dc 1 -dt 0 -dj 0`.
4. **RGB-to-Photopic-Lux Conversion:**
   - Radiance `rtrace -I` outputs RGB irradiance `(R, G, B)` in `W/m²`.
   - Photopic illuminance uses Radiance's canonical CIE-weighted `179 lm/W` convention:
     ```text
     E_lux = 179.0 * (0.265 * R + 0.670 * G + 0.065 * B)
     ```
     (`rcalc` equivalent: `179*(0.265*$1+0.670*$2+0.065*$3)`).
5. **Predeclared Tolerances (Before Execution):**
   - Unit vector norm `<= 1e-9`; known-direction angle `<= 1e-6°`; Spencer ephemeris sanity `<= 0.5°`.
   - Lit direct sensors: irradiance relative error `<= 0.5%`, photopic lux relative error `<= 0.5%`.
   - Occluded / back-facing dark sensors: `<= 1e-3 W/m²` and `<= 0.2 lux` absolute.
   - Future Honeybee-vs-Radiance parity gate (identical `benchmark_spec.json` geometry, `opaque_black` material, sensors, and `rtrace` flags): `<= 1.0%` relative on lit sensors and `<= 1.0 lux` absolute on dark sensors.

## Commands (Stdlib Only — No Installs)

```bash
# Run focused unit tests
python3.12 -m unittest -v experiments/invention-lab/lw-daylight-benchmark/test_benchmark.py

# Read-only host capability probe
python3.12 experiments/invention-lab/lw-daylight-benchmark/benchmark.py probe

# Emit deterministic fixture files + SHA-256 manifest to scratch output
python3.12 experiments/invention-lab/lw-daylight-benchmark/benchmark.py prepare --out /tmp/lw-m2-bench-prep

# Bounded smoke check (reports NOT_RUN when Radiance is absent; runs oconv+rtrace once provisioned)
python3.12 experiments/invention-lab/lw-daylight-benchmark/benchmark.py smoke --out /tmp/lw-m2-bench-smoke
```

## Post-Provisioning Calibration & Reusable Demo (M2 Completed)

The isolated native arm64 optical stack (LBNL Radiance 6.0.3 `rad6R0P3` + 16 hash-locked Python 3.12 wheels in `requirements-optics-macos-arm64.lock`) is provisioned outside Git and calibrated. Full provenance, actual measurements, plain-English operating guide, rollback steps, and M2.3 scoped access proposal are recorded in:
- [`docs/INVENTION-LAB-M2-OPTICS-CALIBRATION.md`](../../../docs/INVENTION-LAB-M2-OPTICS-CALIBRATION.md)
- [`docs/INVENTION-LAB-M2-OPTICS-PREFLIGHT.md`](../../../docs/INVENTION-LAB-M2-OPTICS-PREFLIGHT.md)
- [`runtime-provenance.json`](runtime-provenance.json)

```bash
# Source machine-local lab environment (outside Git; mode 0600)
set -a
source "$HOME/.config/invention-lab/env"
set +a

# 1. Verify runtime readiness (uses LAB_RADIANCE_BIN + RAYPATH without PATH edits)
"$LAB_OPTICS_PYTHON" experiments/invention-lab/lw-daylight-benchmark/benchmark.py probe

# 2. Run strict direct Radiance analytical smoke
"$LAB_OPTICS_PYTHON" experiments/invention-lab/lw-daylight-benchmark/benchmark.py smoke \
  --out /tmp/lw-m2-smoke-verify --require-radiance

# 3. Run full Ladybug + Radiance + Uniform Sky + Honeybee parity calibration suite
"$LAB_OPTICS_PYTHON" experiments/invention-lab/lw-daylight-benchmark/calibrate.py \
  --out /tmp/lw-m2-calibration

# 4. Run reusable Python -> Honeybee -> Radiance slat aperture numerical demo
"$LAB_OPTICS_PYTHON" experiments/invention-lab/lw-daylight-benchmark/slat_aperture_demo.py \
  --out /tmp/lw-m2-slat-demo --angles 0,25,60

# 5. Run all 16 unit + live calibration tests
"$LAB_OPTICS_PYTHON" -m unittest discover \
  -s experiments/invention-lab/lw-daylight-benchmark -p "test_*.py" -v
```
