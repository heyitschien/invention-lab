# LW-LIGHT-001 — Living Window Quantitative Direct-Beam Optics (Milestone 1)

Isolated digital optics study built read-only on the frozen `LW-SHADE-002` 51-component CAD window (`invention-lab-v1.0`, base commit `b1a2d6c79b5a74db34a0f0212d9888db55037448`, scoped strictly to Milestone 1 of roadmap PR #32 @ `7243e4356a8e4a5591217050559c53c05a4ddbeb`). Preserves OCTO, `hng-001`, `lw-shade-001`, and `lw-shade-002` bytes untouched.

## Quick Local Launch Commands

### 1. Frozen LW-SHADE-002 3D Window Viewer
```sh
npm run lw-shade-002:build && npm run lw-shade-002:serve
# Opens on http://127.0.0.1:4177/ (or set PORT=4178 / PORT=4181)
```

### 2. LW-LIGHT-001 Interactive Direct-Beam Optics Viewer
```sh
npm run lw-light-001:build && npm run lw-light-001:serve
# Opens on http://127.0.0.1:4182/ (or set PORT=4183)
```

### 3. Reproducible Python/VTK Calculation & Full Verification
```sh
# Using the owner-approved pinned environment (CADQUERY_PYTHON, LAB_NODE, LAB_NPM)
"$LAB_NODE" experiments/invention-lab/lw-light-001/lab.mjs doctor
"$LAB_NODE" experiments/invention-lab/lw-light-001/lab.mjs run \
  --scenario experiments/invention-lab/lw-light-001/scenarios/reference.json \
  --out /tmp/lw-light-001-check
"$LAB_NODE" experiments/invention-lab/lw-light-001/lab.mjs verify --out /tmp/lw-light-001-check

# Unit tests & Playwright browser QA
"$CADQUERY_PYTHON" -m unittest discover -s experiments/invention-lab/lw-light-001/tests -v
npm run lw-light-001:unit
npm run lw-light-001:build
npm run lw-light-001:test
```

## Method & Reuse-Before-Build Summary

- **Finite 3D CAD intersection**: Reuses locked `OCP 7.9.3.1` (`STEPCAFControl_Reader` + `BRepMesh_IncrementalMesh`) and `VTK 9.6.2` (`vtkStaticCellLocator`) directly on frozen `pose_000.step`, `nominal_025.step`, and `pose_060.step`. Zero new dependencies; no custom general ray engine.
- **Periodic 2D analytic & ray oracle**: Frozen periodic fixture (`c = 60 mm`, `t = 4 mm`, `p = 80 mm`, rotation `-theta` about `+X`, incoming beam `dz/dy = -tan(alpha_p)`) cross-checked by a narrow NumPy oriented-rectangle slab intersection oracle within `<= 0.10 pp` (predeclared tolerance `<= 1.0 pp`).
- **Exact denominator**: Gross outer glazing opening `X in [60, 1140] mm`, `Z in [220, 1280] mm` (`1080 × 1060 mm = 1.1448 m²`) at outer glazing plane `Y = -12.0 mm`, sampled on a prime non-aliasing `271 × 523` (`141,733`-ray) grid to avoid coherent `80 mm` pitch phase-locking.

## Non-Claims & Boundaries

- Geometric direct-beam blockage only on the digital CAD window model.
- **No claims** of lux/illuminance, diffuse sky or interreflections, glazing visible transmittance/SHGC, thermal/energy savings, airflow/CFD, or physical measurement validation.
- Mobile browser QA uses Playwright Chromium emulation, not a physical phone.
