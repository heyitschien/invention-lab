# LW-DAYLIGHT-001 — Living Room Daylight Laboratory (M3.1–M3.4)

Reproducible CAD-derived Living Room daylight experiment mounting the frozen 51-component **Living Window (`LW-SHADE-002`)** onto a **4.0 × 5.0 × 2.7 m** reference room using **Honeybee**, **Ladybug**, and calibrated native arm64 **RADIANCE 6.1a (LBNL)**.

Full scientific report, convergence analysis, and seven-lesson owner science walkthrough:
- [docs/INVENTION-LAB-LW-DAYLIGHT-001-M3.md](../../../docs/INVENTION-LAB-LW-DAYLIGHT-001-M3.md)
- [docs/INVENTION-LAB-LW-DAYLIGHT-001-GUIDE.md](../../../docs/INVENTION-LAB-LW-DAYLIGHT-001-GUIDE.md)

## Two-Process Architecture (Zero Environment Mixing)

1. **`extract_cad_window.py` (`$CADQUERY_PYTHON`):**
   - Verifies SHA-256 hashes of frozen `lw-shade-002` STEP poses (`pose_000.step`, `nominal_025.step`, `pose_060.step`), `shade_full.glb`, `spec.json`, and `cad.json`.
   - Validates all 51 STEPCAF solids, all 13 slat `-theta` rotation matrices (`60 × 4 mm`, `80 mm` pitch), and room-space mounting bounds (`frame` bottom `Z = 0.60 m`, centered on `Y = 0.0` south wall).
   - Tessellates the 35 opaque frame/vent/hardware solids and 13 slats per pose to Radiance `.rad` polygons (`17,324` + `9,620` triangles), excluding the 3 transparent glazing solids so glass is never double-counted.
2. **`daylight.py` (`$LAB_OPTICS_PYTHON`):**
   - Builds the `4.0 × 5.0 × 2.7 m` room natively via `honeybee.room.Room.from_box`, single `1.08 × 1.06 m` south `Aperture` (`Glass.from_single_transmittance(..., 0.70)`), diffuse `Plastic` modifiers (`0.80 / 0.50 / 0.20 / 0.20 / 0.50` — explicitly preliminary modeling assumptions), and `285`-sensor `SensorGrid` (`Z = 0.80 m`, `0.25 m` pitch).
   - Cross-checks direct-only Radiance on the exact CAD glazing plane against pinned **PR #49 (M1)** passing and blocked fractions (`<= 1.0 pp` gate).
   - Runs **Los Angeles** (`34.0522°, -118.2437°, UTC-8 PST`) Vernal Equinox Noon (`Mar 21, 12:00 PST`) and Winter Solstice Noon (`Dec 21, 12:00 PST`) using **one consistent CIE clear sky** from Ladybug `Sunpath` → Honeybee `CIE(altitude, azimuth, sky_type=0)` (verified single `source sun` primitive, zero double-counting).
   - Emits viewer-ready `public/data/{room_geometry.json, illuminance_results.json, illuminance_grid.csv, manifest.json}`.

## Reproducible Commands

```bash
# 1. Load machine-local lab environment (outside Git; mode 0600)
set -a
source "$HOME/.config/invention-lab/env"
set +a

# 2. Verify isolated runtimes and frozen CAD hashes
"$LAB_OPTICS_PYTHON" experiments/invention-lab/lw-daylight-001/daylight.py doctor

# 3. Run full M1 cross-check + Los Angeles Living Room simulation + convergence + negative controls
"$LAB_OPTICS_PYTHON" experiments/invention-lab/lw-daylight-001/daylight.py run \
  --data-out experiments/invention-lab/lw-daylight-001/public/data \
  --work-dir /tmp/lw-daylight-001-work

# 3b. Regenerate versioned Ladybug solar ephemeris (M3.5 Observatory, zero Radiance reruns)
"$LAB_OPTICS_PYTHON" experiments/invention-lab/lw-daylight-001/generate_solar_ephemeris.py

# 4. Run Python contract, ephemeris, manifest, and dataset integrity tests
"$LAB_OPTICS_PYTHON" -m unittest -v \
  experiments/invention-lab/lw-daylight-001/test_daylight.py \
  experiments/invention-lab/lw-daylight-001/test_solar_ephemeris.py

# 5. Run M3.5 viewer unit tests, Vite build, and Playwright desktop/mobile/negative QA
"$LAB_NODE" --test experiments/invention-lab/lw-daylight-001/spec.test.mjs
"$LAB_NODE" node_modules/vite/bin/vite.js build --config experiments/invention-lab/lw-daylight-001/vite.config.mjs
PLAYWRIGHT_BROWSERS_PATH=0 "$LAB_NODE" experiments/invention-lab/lw-daylight-001/browser.mjs

# 6. Serve built interactive Living Room viewer locally on port 4183
"$LAB_NODE" experiments/invention-lab/lw-daylight-001/serve.mjs
```

## M3.7 hourly Radiance pilot (issue #67)

`hourly.py` reruns the exact LW-DAYLIGHT-001 model (same room, CAD poses, sensors, CIE clear sky + single Ladybug sun, and `direct_only` / `standard` profiles) at every whole hour, for Mar 21, Jun 21 and Dec 21. It writes a separate hashed dataset to `public/data/hourly/` and never touches the frozen noon bundle.

```sh
set -a; . "$HOME/.config/invention-lab/env"; set +a
"$LAB_OPTICS_PYTHON" experiments/invention-lab/lw-daylight-001/hourly.py run --work-dir <fresh empty dir> --start 8 --end 16
"$LAB_OPTICS_PYTHON" experiments/invention-lab/lw-daylight-001/hourly.py finalize   # re-derive ratios + re-hash only
```

Fail-closed gates: noon parity vs the committed verified results, sun vector vs the committed ephemeris (≤ 0.05°), single-sun sky, and standard-vs-refined convergence spot checks at the first and last hour of each date. The viewer loads the dataset only when its build-pinned manifest hash, file hashes, gates and shapes all verify. Committed noon cases stay authoritative. Times between runs still show no Radiance values (never interpolated).

### Status (2026-12-20)

- Shipped data: **hourly**, 08:00–16:00 PST, Mar 21 / Jun 21 / Dec 21 (27 cases × 4 slat states). All gates pass.
- Viewer (M3.6 Phase 1 UI + M3.7): in Scientific the time bar snaps to data hours, Play steps hour by hour, and off-hour times show no values.
- 15-minute attempt (`run --step-min 15`): **rejected fail-closed** by the convergence spot check. Jun 21 08:00 at 25° had a median Δ of 5.02%, over the 5% tolerance (5 of 6 checks passed), and nothing was written. The owner chose to keep hourly. If sub-hourly is revisited, use a higher-quality solver profile; do not retry for a luckier sample or loosen the gate.
- Merge order: PR #70 (Phase 1 UI) first, then PR #71 (hourly). Remaining UI work: Phase 2 issues #61, #62, #63 and #66; Phase 3 reflectance #68.
