# Living Window Optical Chapter — Seven-Lesson Plain-English Science Walkthrough

**Scope:** Issue [#53](https://github.com/heyitschien/threejs-experiment-animations/issues/53) (M3.4 Owner Science Guide)  
**Authoritative Experiment:** [`LW-DAYLIGHT-001`](../experiments/invention-lab/lw-daylight-001/README.md) (`bundle_id`: `lw-daylight-001-0d6c7a24871a1269`)  
**Frozen CAD Baseline:** `LW-SHADE-002` at tag `invention-lab-v1.0` (`b1a2d6c79b5a74db34a0f0212d9888db55037448`)  
**Direct-Beam Reference:** PR #49 (`48cbffd2ccf4bb0334643ac872d817f9c63eb152`)  
**Primary Committed Data:**
- Scenario contract: [`experiments/invention-lab/lw-daylight-001/scenario.json`](../experiments/invention-lab/lw-daylight-001/scenario.json) (`SHA-256: 47f42189f7a713…`)
- Room geometry & 285 sensors: [`experiments/invention-lab/lw-daylight-001/public/data/room_geometry.json`](../experiments/invention-lab/lw-daylight-001/public/data/room_geometry.json) (`SHA-256: 94bb3c03fe17f9…`)
- Radiance results & audit gates: [`experiments/invention-lab/lw-daylight-001/public/data/illuminance_results.json`](../experiments/invention-lab/lw-daylight-001/public/data/illuminance_results.json) (`SHA-256: 5ec7304a9b2c04…`)
- Integrity manifest: [`experiments/invention-lab/lw-daylight-001/public/data/manifest.json`](../experiments/invention-lab/lw-daylight-001/public/data/manifest.json)
- Engineering report: [`docs/INVENTION-LAB-LW-DAYLIGHT-001-M3.md`](./INVENTION-LAB-LW-DAYLIGHT-001-M3.md)

> **Core Principle — Three Distinct Layers of Truth**
> 1. **Analytical Geometry (Idealized Model):** Closed-form ray projection through the clear glazing opening (`d = (z − z_p) / tan(α)` for due South; full 3D ray projection for general azimuth). Predicts where unobstructed sunlight lands — ignores slats, glass absorption, and room bounces.
> 2. **Radiance Physics (Calculated Data):** Physically based Monte Carlo ray tracing (`RADIANCE 6.1a 2026-11-20 LBNL`) on the exact bare `4 × 5 × 2.7 m` room + 51-part CAD window. Produces verified lux readings strictly for the 2 Los Angeles skies × 4 window states (`8` verified cases). Never interpolated.
> 3. **Three.js Architectural Preview (Illustrative Graphics):** Real-time WebGL visualization using the exact same CAD geometry, room dimensions, and Ladybug solar vector — plus visual-only Japandi oak, plaster, and furnishings. A beautiful render illustrates ray geometry, **not** photometric lux.

---

## Lesson 1: Geometry — One Authoritative Room, Window & Coordinate System

Every simulation, equation, and 3D view in this lab derives from one canonical SI specification (`scenario.json` & `room_geometry.json`):

| Element | Metric (SI — Canonical) | US Customary (Display Only, `1 ft = 0.3048 m`) | Source |
|---|---:|---:|---|
| Room interior volume | `4.0 m` W × `5.0 m` D × `2.7 m` H | `13.1 ft` × `16.4 ft` × `8.9 ft` (`13' 1" × 16' 5" × 8' 10"`) | `room_geometry.json` |
| Window frame mounting | Centered on South wall (`Y = 0`), bottom `Z = 0.60 m`, top `Z = 2.10 m` | Bottom `1.97 ft` (`2' 0"`), top `6.89 ft` (`6' 11"`) | `extract_cad_window.py` |
| Clear glazing aperture | `1.08 m` W × `1.06 m` H (`X ∈ [-0.54, +0.54]`, `Z ∈ [0.82, 1.88]`), area `1.14 m²` | `3.54 ft` × `3.48 ft` (`Z 2' 8"–6' 2"`), area `12.32 ft²` | `scenario.json` |
| Living Window CAD slats | `13` slats, `60 × 4 mm`, `80 mm` pitch, rotating **`−θ` about `+X`** | `2.36 × 0.16 in`, `3.15 in` pitch | Frozen `LW-SHADE-002` (51 solids) |
| Workplane sensor grid | `Z = 0.80 m`, `0.25 m` inset & pitch (`15 × 19 = 285` sensors) | `Z = 2.62 ft` (`2' 7"`), `9.84 in` pitch | `room_geometry.json` |

**Why coordinates matter:** Optical physics uses right-handed meters `[+X East, +Y North/Indoors, +Z Up]`. Three.js uses Y-up `[+X East, +Y Up, -Z North/Indoors]`, so every room point maps strictly via `[X, Y, Z] → [X, Z, −Y]`. The `shade_full.glb` CAD asset mounts at `[-0.60, +0.60, 0.0]` in Three.js so its 51 solids match the Radiance octree millimeter-for-millimeter.

**Hands-on experiment:** Open **Engineering** mode → click **Window Detail** → toggle **Exploded CAD Assembly** and **Slats Removed**. Notice that `Slats Removed` hides *only* the 13 slat rotors (`shade.slat_rotor_01..13`), keeping all 35 opaque frame, vent, support, and linkage solids just like Radiance.

---

## Lesson 2: Astronomy — How Solar Altitude, Azimuth & PST Shape Sunlight Reach

In **Los Angeles, CA** (`34.0522° N, 118.2437° W`), our study fixes clock time to explicit **Pacific Standard Time (`UTC-8`, no daylight saving)** so solar positions are unambiguous and repeatable (`daylight.py:compute_ladybug_sun`):

- **Vernal Equinox Noon (`Mar 21, 12:00 PST`):** Solar altitude `α = 56.51°`, azimuth `ψ = 180.02°` (essentially due South).
- **Winter Solstice Noon (`Dec 21, 12:00 PST`):** Solar altitude `α = 32.50°`, azimuth `ψ = 182.36°` (`2.36°` West of South, because `12:00 PST` is slightly past true solar noon in Los Angeles).

Because light travels in straight lines from the sun, the distance `y` a ray travels into the room before hitting a horizontal plane at height `z_p` (either the floor `z_p = 0.00 m` or the sensor plane `z_p = 0.80 m`) is pure right-triangle trigonometry:

- **Due South (`ψ = 180°`):**  
  `y = (z − z_p) / tan(α)`
- **General 3D Azimuth (`ψ`):**  
  `y = (z − z_p) · (−cos ψ) / tan(α)` and lateral shift `Δx = −(z − z_p) · (sin ψ) / tan(α)`

Plugging in our exact glazing sill (`z = 0.82 m`) and head (`z = 1.88 m`):

| Scenario | Floor Reach (`Z = 0.00 m`) | Sensor Plane Reach (`Z = 0.80 m`) | Lateral Shift at Far Edge (Floor) |
|---|---:|---:|---:|
| **Equinox Noon (`56.51°`)** | `0.54 → 1.24 m` (`1.78 → 4.08 ft`) | `0.01 → 0.71 m` (`0.04 → 2.34 ft`) | `+0.0004 m` (negligible) |
| **Winter Noon (`32.50°`)** | `1.29 → 2.95 m` (`4.22 → 9.67 ft`) | `0.03 → 1.69 m` (`0.10 → 5.56 ft`) | `+0.12 m` (`+4.8 in` Eastward) |

Notice how physically revealing this is: at Equinox Noon (`56.5°`), real sunlight stops **`1.24 m` (`4.08 ft`)** from the window — it never reaches the coffee table (`Y = 2.55 m`)! In Winter (`32.5°`), the lower sun drives sunlight **`2.95 m` (`9.67 ft`)** deep, warming the rug and coffee table.

**Hands-on experiment:** Switch to **Architectural** mode → **Overhead Plan** → enable **Direct Sun Only (Isolate Fill)** and **3D Analytical Footprint & Rays** → select **Slats Removed**. Toggle between **Equinox Noon** and **Winter Noon** and watch the real-time Three.js sunlit floor patch match the exact amber analytical outline. Then open **Explore Custom Sun Angle** and drag altitude down to `20°` to see sunlight climb the North back wall (`Y = 5.0 m`) — and notice Radiance metrics immediately switch to **Unavailable** (never interpolated).

---

## Lesson 3: Optics — Direct Beam, Diffuse Sky, Multi-Bounce Reflections & Slat Selectivity

Total indoor illuminance is the sum of three distinct physical light paths:

1. **Direct Sun (`-ab 0`):** Unobstructed rays straight from the solar disc through the window onto surfaces. Tiny footprint, enormous intensity (`24,794–38,938 lux` where struck).
2. **Diffuse Sky Dome:** Scattered daylight arriving from the entire blue sky hemisphere, even when the sun itself is blocked by slats.
3. **Indoor Multi-Bounce Reflections (`-ab 7`):** Light bouncing off the floor, slats, walls, and bright ceiling to illuminate the deeper room (`3–5 m` from the window).

Because Living Window slats rotate **`−θ` about `+X`** (meaning as `θ` increases, the **indoor edge tilts downward** while the outdoor edge rises to face higher sky angles), the window acts as an **angle-selective optical filter**:

- **`0°` Horizontal Slats:** Block **100%** of direct noon sunlight in *both* Equinox (`56.5°`) and Winter (`32.5°`) (`0.0 lux` direct), while letting diffuse sky light bounce across the room (`205–274 lux` median).
- **`25°` Nominal Tilt:** Aligns almost parallel to the low `32.5°` Winter sun (`2,348.9 lux` direct mean — matching unshaded!), while intercepting half of the steeper `56.5°` Equinox direct beam (`683.1` vs `1,366.2 lux`).
- **`60°` Steep Tilt:** Aligns closely with the high `56.5°` Equinox sun (`1,366.2 lux` direct mean — `90.3%` of unshaded total), yet completely blocks the low `32.5°` Winter direct beam (`0.0 lux` direct, `9.6%` of unshaded total).

**Crucial distinction:** In the viewer, Three.js direct shadows verify **geometric ray blockage** (where sunlight hits or is blocked). They do **not** compute physical multi-bounce radiosity or lux — only the Radiance dataset in **Scientific** mode provides photometric lux.

**Hands-on experiment:** Open **Scientific** mode → select **Winter Noon** → click **Direct (`-ab 0`)** vs **Diffuse (`Total − Dir`)** vs **Total (`-ab 7`)** across `0°`, `25°`, and `60°`. Watch the bright 27-sensor direct patch appear at `25°` and vanish completely at `0°` and `60°`.

---

## Lesson 4: Materials — Reflectances & Glazing Transmittance (`T_vis`)

In Radiance (`daylight.py`), every surface has a defined optical reflectance or transmittance:

| Surface | Radiance Material | Assumed Optical Value | Status |
|---|---|---:|---|
| Ceiling | Neutral matte `Plastic` (`spec=0, rough=0`) | `0.80` reflectance | Preliminary modeling assumption |
| Walls & 13 Slats | Neutral matte `Plastic` | `0.50` reflectance | Preliminary modeling assumption |
| Floor, Frame & Hardware | Neutral matte `Plastic` | `0.20` reflectance | Preliminary modeling assumption |
| Exterior Ground | Neutral matte `Plastic` | `0.20` reflectance | Preliminary modeling assumption |
| Window Glazing | `Glass.from_single_transmittance` | `T_vis = 0.70` (transmissivity `0.762842`) | Preliminary modeling assumption (not measured BSDF) |

Why did our M3.2 convergence audit catch a `+28–31%` error when testing only `-ab 2` bounces? Because a `0.80`-reflectance ceiling and `0.50`-reflectance walls carry multiple indoor bounces deep into a `5 m` room — requiring `-ab 7` unbiased Monte Carlo bounces to converge accurately.

**What this does *not* include:** The warm oak planks, linen sofa, rug, olive tree, and glowing washi lamp in **Architectural** mode are visual-only. They are intentionally excluded from Radiance so the physics baseline stays clean and reproducible; real dark furniture or low-E glazing coatings would alter actual room illuminance.

**Hands-on experiment:** Switch between **Architectural** and **Scientific** modes using the **Living View** camera. Toggle **Metric (SI)** ↔ **US (ft·fc)** in the top bar and confirm that room dimensions and illuminance readouts convert cleanly without altering any scientific data.

---

## Lesson 5: Data — Lux, Sensor Coverage & Why Mean and Median Differ Dramatically

**Illuminance** measures visible light falling on a surface per unit area:
- **Metric (SI canonical):** `1 lux = 1 lumen / m²`
- **US Customary (display conversion):** `1 foot-candle (fc) = 1 lumen / ft² = 10.7639104167 lux` (so `300 lux ≈ 27.9 fc`)

Our room has **285 upward-facing sensors** on a `0.25 m` (`9.84 in`) grid at `Z = 0.80 m` (`2.62 ft`), inset `0.25 m` from all four walls (`±0.125 m` half-cell spatial quantization).

**Why do Mean and Median disagree by 4× to 10×?** Look at **Equinox Noon, `25° Nominal`** (`illuminance_results.json`):
- **Mean:** **`1,022 lux`** (`94.9 fc`)
- **Median:** **`234 lux`** (`21.7 fc`)
- **Max:** **`40,719 lux`** (`3,783 fc`)
- **Sensors `>= 300 lux`:** **`90 / 285`** (`31.6%` of workplane)

Why is the average (`1,022 lux`) more than **4× higher** than the typical mid-room spot (`234 lux`)? Because just **5 sensors** near the window sit directly inside the unshaded solar beam (`~38,938 lux` direct + sky/bounce = `~40,719 lux`!), while the other **280 sensors** across the rest of the room receive only diffuse + bounced light (`~150–400 lux`). Those 5 extreme outliers pull the arithmetic **Mean** way up, whereas the **Median** (the 143rd-brightest sensor) reflects what most of the room actually feels like!

Similarly, at **Winter Noon, `25° Nominal`**, `27` sensors catch direct sun (`27,035 lux` max), lifting the **Mean** to **`2,775 lux`** (`258 fc`) while the **Median** is **`296 lux`** (`27.5 fc`).

**Hands-on experiment:** Open **Scientific** mode → **Equinox Noon** → **25° Nominal** → hover over a bright yellow sensor near the south window (`wp_022`, `Y = 0.50 m`) and compare its reading (`~40,719 lux`) against a mid-room sensor (`Y = 2.50 m`, `~230 lux`) and a back-wall sensor (`Y = 4.75 m`).

---

## Lesson 6: Engineering — Tradeoffs & Why There Is No Universal "Best" Slat Angle

Compare all four verified window states across our two committed skies (`bundle_id: lw-daylight-001-0d6c7a24871a1269`):

| Window State | Equinox Mean / Median / `>=300 lx` | Equinox Direct Mean | Winter Mean / Median / `>=300 lx` | Winter Direct Mean | Optical Tradeoff |
|---|---:|---:|---:|---:|---|
| **`slats_removed`** | `1,763 / 276 lx` (`122/285`) | `1,366 lx` (10 lit) | `2,867 / 360 lx` (`199/285`) | `2,349 lx` (27 lit) | Maximum daylight & deep direct beam; zero glare/beam control |
| **`pose_000` (`0°`)** | `291 / 205 lx` (`71/285`) | `0 lx` (0 lit) | `384 / 274 lx` (`119/285`) | `0 lx` (0 lit) | Eliminates direct sunbeam in both seasons while preserving soft diffuse median |
| **`nominal_025` (`25°`)** | `1,022 / 234 lx` (`90/285`) | `683 lx` (5 lit) | `2,775 / 296 lx` (`139/285`) | `2,349 lx` (27 lit) | Admits low Winter sun (`96.8%` mean) while halving Equinox direct beam |
| **`pose_060` (`60°`)** | `1,592 / 145 lx` (`39/285`) | `1,366 lx` (10 lit) | `276 / 177 lx` (`59/285`) | `0 lx` (0 lit) | Admits steep Equinox sun (`90.3%` mean) but blocks low Winter beam (`9.6%`) and reduces diffuse sky view |

**Engineering conclusion:** There is **no single static slat angle** that is best everywhere:
- Want **zero harsh direct beam** while keeping calm ambient light? Choose **`0°` horizontal**.
- Want **maximum passive winter sunlight** while tempering spring noon? Choose **`25°` nominal**.
- Want to **block low winter glare** while letting steep spring/summer noon rays pass? **`60°`** blocks low angles — at the cost of cutting diffuse sky illumination (`145–177 lux` median).

This seasonal tradeoff is the exact physical justification for an adjustable Living Window rather than a fixed louver.

**Hands-on experiment:** In **Scientific** mode, compare the 4-state summary table in the sidebar under **Equinox Noon** vs **Winter Noon**, watching `25°` and `60°` swap roles between seasons.

---

## Lesson 7: Validation — How We Verify Results & What Remains Unknown

A scientific viewer is only as trustworthy as its verification gates. Every committed number in `LW-DAYLIGHT-001` passed five independent audits:

1. **M1 Cross-Solver Parity (`<= 1.0 pp` gate — PASS):** Direct-only Radiance on `5,041` glazing sensors (`α = 45°, γ = 0°`) agreed with the independent OCCT/VTK ray tracer (PR #49) to **`0.06–0.80 pp`** across all 4 CAD states — proving CAD scaling, triangulation, and `−θ` rotation match.
2. **Bounce & Sampling Convergence (`< 5%` gate — PASS):** Unbiased Monte Carlo (`-ab 7 -ad 8192 -aa 0 -lw 5e-6`) vs refined (`-ab 8 -ad 16384 -lw 2e-6`) agreed to **`0.08%–0.58%`** mean delta, **`1.31%–4.39%`** median delta, and **`0.0141%`** repeatability.
3. **Analytical Footprint Parity (285/285 sensors — PASS):** Our closed-form 3D ray projection matches `slats_removed` Radiance `-ab 0` direct sensors on **all 285/285 sensors** for both Equinox (`10/10` lit) and Winter (`27/27` lit), with **zero** direct-sun leaks outside the aperture.
4. **Negative Controls (All PASS):**
   - **Radiance opaque shutter:** closing the glazing aperture drops max room illuminance to **`0.001665 lux`** (`<= 0.2 lux` threshold).
   - **Three.js visual shutter + direct-light isolation:** turning on **Opaque Window Shutter** and **Direct Sun Only** produces a dark interior with zero light entering through opaque ceiling, walls, or cutaway views.
   - **Fail-closed rejections:** below-horizon night (`00:00 PST`), invalid slat state (`pose_090`), missing assets (`404`), and tampered SHA-256 manifests are all rejected fail-closed.
5. **Cryptographic Provenance:** The browser computes SHA-256 digests on every load for `manifest.json`, `room_geometry.json`, `illuminance_results.json`, `frozen/manifest.json`, `spec.json`, and `shade_full.glb` (`35ade8f9665819…`) before showing any data.

### What Remains Unknown (Explicit Limitations)
Do **not** extrapolate this study beyond what was actually calculated:
- **Only 2 point-in-time CIE clear skies** (Los Angeles Equinox & Winter Noon) — no morning/afternoon sweep, no Summer Solstice Radiance run, no EPW weather files, and no annual `sDA` / `ASE` daylight metrics (planned optional follow-up: Issue [#45](https://github.com/heyitschien/threejs-experiment-animations/issues/45)).
- **No glare (`DGP`) evaluation** — workplane lux is horizontal illuminance, not vertical eye-level luminance contrast.
- **No thermal / solar heat gain (`SHGC`) modeling** — optical lux does not measure infrared solar heating or cooling load.
- **Assumed diffuse materials & bare room** — real furnishings, wood specularity, slat finish reflections, and measured glazing BSDFs are not yet measured.
- **No ventilation / airflow (`CFD`)** — natural ventilation through the upper/lower window vents belongs to the next chapter (Issues [#46](https://github.com/heyitschien/threejs-experiment-animations/issues/46) and [#47](https://github.com/heyitschien/threejs-experiment-animations/issues/47)).

**Hands-on experiment:** Click **Lesson 7 → Run Opaque-Window Negative Control** in the viewer (or turn on **Direct Sun Only** + **Opaque Window Shutter** in **Overhead Plan** cutaway view) to verify visually that opaque boundaries hold even when the ceiling is cut away for inspection.

---

## Observatory Companion Mini-Lesson (Lesson 8): Daily Solar Path, Time of Day & Moving Shadows

Following our enduring [Scientific Visualization Principle](./INVENTION-LAB-ENGINEERING-ARCHITECTURE.md#2-one-authoritative-design-multiple-scientific-representations-traceable-evidence) (*"the visualization is an expression of the mathematical model, not an independent interpretation of it"*), the **Interactive Solar Observatory** (`M3.5`) renders a precomputed **Ladybug** solar ephemeris (`public/data/solar_ephemeris.json`, `ladybug-core 0.45.5`, 5-minute fixed `UTC-8 PST` samples across **Mar 21**, **Jun 21**, and **Dec 21**) directly around our `4 × 5 × 2.7 m` room:

- **East → South → West daily sweep:** Because Earth rotates `15°` per hour, the morning sun rises in the **East (`+X`)**, driving indoor window shadows and floor patches **Westward**; at midday it passes near **South (`−Y` optical / `+Z` Three.js)**; in the afternoon it moves **West (`−X`)**, sweeping sunlight **Eastward** across the room.
- **Why three seasonal paths stack vertically:**
  - **Summer Solstice (`Jun 21`):** Rises in the **North-East** (`04:44 PST`, `az 61°`), climbs steeply to `79.3°` at noon (`12:00 PST`), and sets in the **North-West** (`19:06 PST`, `az 299°`). For `92` five-minute morning/evening samples, the sun is above the horizon yet **North of the south wall** — visible on the celestial path while sending **zero** direct rays through the south window.
  - **Vernal Equinox (`Mar 21`):** Rises nearly due East (`05:56 PST`), peaks at `56.5°` (`12:00 PST`, verified Radiance case), and sets due West (`18:04 PST`).
  - **Winter Solstice (`Dec 21`):** Rises South-East (`06:57 PST`, `az 119°`), stays low at `32.5°` (`12:00 PST`, verified Radiance case), and sets South-West (`16:46 PST`, `az 242°`) — driving the deepest floor sunlight penetration all day.
- **Night & non-incident guardrails:** When solar altitude `α ≤ 0°`, the visible sun marker hides, direct sunlight switches off (`intensity = 0`), and the analytical footprint clears. The `5.6 m` celestial sphere and sun marker diameter are illustrative instrument scales (non-occluding, zero extra light sources), while their directional vector matches the Three.js directional sun and Ladybug vector to `< 0.0001°`.
- **Calculated data boundary:** Only **Mar 21 `12:00 PST`** and **Dec 21 `12:00 PST`** match committed Radiance datasets. Every other time of day and all of **Jun 21** show Ladybug astronomy + analytical footprint + illustrative shadows only, with Radiance lux explicitly marked **`Unavailable`**.

**Hands-on experiment:** Click the **Observatory** camera button → toggle **3D Analytical Footprint & Rays** → pick **Summer (Jun 21)** and scrub from **`06:00 PST`** (North-side sun: visible on arc, `0` direct entry) through **`12:00 PST`** (`79.3°` steep beam) to **`22:00 PST`** (Night: sun hidden, direct sun off), then click **Equinox Noon** to snap back to verified Radiance lux.

