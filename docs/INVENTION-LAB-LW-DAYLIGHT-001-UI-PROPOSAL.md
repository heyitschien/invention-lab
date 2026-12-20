# LW-DAYLIGHT-001 Viewer — UI Analysis & Improvement Proposal

**Status:** Proposal for owner review. Nothing here has been built yet.
**Date:** 2026-12-19
**Scope:** The M3.5 Living Room Daylight Laboratory viewer (`experiments/invention-lab/lw-daylight-001/viewer/`, served locally at `http://127.0.0.1:4183/`).
**Basis:** I walked through every mode, camera view and control in the running viewer on merged `main` (`3d7f527`), read the viewer source, and read the shipped data bundle (`public/data/`).

---

## 1. Summary

The viewer already has strong pieces: a verified CAD window inside a real room, Radiance-calculated light levels, a sun-path observatory, a plain-English walkthrough, and honest labels about what is and isn't verified. Three problems hold it back.

1. **The three modes barely differ.** Architectural, Engineering and Scientific share about 80% of the side panel. Each mode only swaps one card and the label over the 3D view. The panel is three screens tall, so a mode's own controls end up below the fold.
2. **Time and science are disconnected.** You can drag the sun to any time of day, but the calculated light data only exists for **two moments** (Mar 21 and Dec 21 at 12:00). Move the slider one hour and every number turns into "Unavailable", with no path back except finding the 12:00 button.
3. **The actual experiment question isn't front and center.** The question is *"which slat angle gives the best light, and how much of it is direct sun versus light bouncing off surfaces?"* That answer exists in the data, but the UI shows it as a small tab-separated text table. The bounced light ("reflections") is only a toggle.

The biggest wins come from **restructuring around the question**: a pinned scenario bar, side-by-side slat comparison, and a dedicated direct-vs-reflected light view. Most of it can be built with the data we already have.

---

## 2. What exists today

### 2.1 Layout
- **Header:** title, the 3 mode tabs, an SI/US units switch, and status badges.
- **3D viewport (left, about 60% wide):** an info card in the top-left, a heatmap legend in the bottom-left (Scientific only), and a camera bar along the bottom (Living View, Window Detail, Exterior Terrace, Overhead Plan, Observatory).
- **Side panel (right):** about 2,570 px of content in an 850 px window, so **about 3 screens of scrolling**, with 48 controls.

### 2.2 Side panel, card by card

| Card | Architectural | Engineering | Scientific |
|---|---|---|---|
| Verified Solar Scenario (Equinox / Winter noon) | ✓ | ✓ | ✓ |
| Interactive Solar Observatory (date presets, time slider, play) | ✓ | ✓ | ✓ |
| Verified CAD Window State (removed / 0° / 25° / 60°) | ✓ | ✓ | ✓ |
| **Mode-specific card** | Architectural & Shadow Controls (lamp, shadows, direct-sun-only, shutter, rays, grid) | CAD Mechanism Inspection (continuous slat angle, exploded view, axes, dimensions) | Radiance Illuminance Layer + Workplane Metrics + 4-state table |
| Analytical Sunlight Reach (section diagram + formula) | ✓ | ✓ | ✓ |
| Science Walkthrough (8 steps) | ✓ | ✓ | ✓ |
| Provenance & Verification | ✓ | ✓ | ✓ |

### 2.3 Data the viewer ships with
- **2 sky cases × 4 window states × 285 sensors = 2,280 rows** (`illuminance_grid.csv`). Each row has `direct_only_lux`, `standard_total_lux` and `diffuse_plus_reflected_lux`.
- **Material assumptions:** ceiling 0.80, walls 0.50, floor 0.20, slats 0.50, glazing Tvis 0.70. Everything is matte (`specularity: 0`).
- **Solar ephemeris:** Ladybug sun positions every 5 minutes for 3 dates. These drive visuals only.
- **Not modeled (by design, per `claims`):** glare (DGP), heat gain, annual metrics, furniture in the physics.

---

## 3. Findings

### F1. Modes are mostly cosmetic, and the important controls are buried
The panel repeats the same six cards in all three modes. The one card that makes a mode different sits in the middle of the scroll. In Scientific mode, the headline numbers (mean 1,022 lux, median 234 lux, 90/285 sensors ≥ 300 lux) start about one full screen down. Users can't tell what switching modes did unless they scroll.

### F2. The time slider leads into a dead zone
The observatory slider allows any 5-minute step from sunrise to sunset. Calculated light exists only at the two verified noons. At 13:00 the metrics card shows "Unavailable" in every field and the comparison says "Unmatched config". The design is honest, since it never invents data, but the UI doesn't *guide*: there are no markers on the slider showing where real data lives, and no "jump to nearest verified" action.

### F3. Two date pickers, cryptic labels
There are two separate places to pick a date: Verified Solar Scenario (Equinox Noon / Winter Noon) and the observatory presets (Equinox / Summer / Winter). Their meanings overlap. "Summer · Jun 21 · ast" and the "✓" marks aren't explained (they mean *astronomy only* and *has Radiance data*).

### F4. The core comparison is a text table
The answer to "which slat angle?" sits in a tab-separated table inside the Scientific card:

| State | Mean | Median | vs base |
|---|---|---|---|
| Slats removed | 1,763 | 276 | 100% |
| 0° | 291 | 205 | 16.5% |
| 25° | 1,022 | 234 | 58.0% |
| 60° | 1,592 | 145 | 90.3% |

The pattern is interesting, because 60° keeps 90% of the mean but has the *lowest* median. It's invisible unless you read the numbers closely. You also can't see two states' heatmaps at the same time.

### F5. Reflected light is the study topic, but it's a minor toggle
The data already separates **direct sun** from **diffuse sky + bounced light** for every sensor. The UI offers only a three-way switch (Total / Direct / Diffuse). There's no way to see:
- how much of each spot's light came from bouncing,
- which surfaces do the bouncing (ceiling at 0.80 is the big contributor),
- how the reflected share changes with slat angle.

Separately, the Architectural mode's soft fill light is a hand-placed Three.js light (`bounceFill` in `main.js`) that isn't tied to the calculated data. It looks plausible but teaches nothing.

### F6. Overlays crowd the 3D view
The info card, the legend and the camera bar take up the corners of the viewport. On the Overhead Plan, the legend covers part of the heatmap. None of them can be collapsed.

### F7. Engineering's continuous slat angle silently turns off the science
Dragging the continuous slat angle off 0°/25°/60° disables the scientific overlays. The note explaining this is small text under the slider.

### F8. Inspection is one sensor at a time
Hovering shows one sensor readout (for example "wp_274 … Total 143 lux"). You can't pin several sensors, draw a line across the room, or outline the "well-lit zone".

### F9. Nothing can be shared or deep-linked
Mode, camera, date, time and slat state all reset on reload. There's no URL state. This matters for the Cloudflare preview portal, where you'd want to send someone straight to "Scientific · 60° · winter noon".

---

## 4. Proposal (ranked by impact)

Each item lists what it is, why it helps, and what it needs. **Tier A** uses only data we already have. **Tier B** needs new pipeline runs and owner approval under the AGENTS.md / technology-adoption rules.

### P1. Scenario bar + truly distinct modes (Tier A) — *highest impact*
- **Scenario bar:** a pinned strip across the top of the viewport that always shows the current scenario: `Date ▾ · Time ▾ · Slat state [Removed | 0° | 25° | 60°] · Data: ● Radiance verified / ○ visual only`. It replaces the three repeated cards (F1, F3).
- **Modes own the panel:** each mode's panel starts with *its* content.
  - *Architectural:* how the room feels. Shadows, lamp, materials, camera tours.
  - *Engineering:* the mechanism. Slat angle, exploded view, dimensions, clear gaps.
  - *Scientific:* the numbers. Metrics, comparison, light layers.
- **Reference drawer:** move Analytical Reach, Walkthrough and Provenance into a collapsible "Learn & Verify" drawer (accordion or a fourth panel tab). It stays one click away but is no longer three screens of scroll.
- **Result:** the panel drops from about 3 screens to about 1, and switching modes visibly changes what you see.

### P2. Data-aware time slider (Tier A)
- Add markers on the slider at the verified moments, and shade the rest as "astronomy only".
- When the slider sits off a verified point, swap "Unavailable" for a card that says *"Calculated light exists at 12:00. [Jump to 12:00]"*. Keep the shadows live.
- Add a one-line legend for the ✓ and "ast" labels (F2, F3).

### P3. Compare mode: side-by-side slat states (Tier A) — *best for the experiment question*
- **Split viewport:** pick state A and state B, then see two synchronized heatmaps (same camera) or a swipe slider between them.
- **Difference map:** a heatmap of A − B in lux, on a diverging color scale, showing *where* one angle wins.
- **Small multiples:** the 4 states as 4 mini plan heatmaps in a row.
- **Charts instead of the text table:** bar charts for mean, median and % of sensors ≥ 300 lux across the 4 states. This makes the "60° keeps the mean but loses the median" story obvious (F4).

### P4. Light Sources view: direct vs reflected (Tier A now, Tier B later) — *best for the reflections study*
- **Now (existing data):**
  - Add a fourth layer, **"Reflected share %"** = `diffuse_plus_reflected / total` per sensor. It shows where the room depends on bounced light, which is usually the back of the room.
  - Hovering a sensor gives a stacked bar (direct / sky+bounce).
  - Add a chart of reflected share vs room depth for each slat state. Steep slats should shift light from direct to reflected, and this chart makes that visible.
  - Show surface reflectance chips (ceiling 0.80, walls 0.50, floor 0.20, slats 0.50) beside the layer, clearly labeled *assumed*.
  - In Architectural mode, tie the fill-light intensity to the calculated reflected share so the visual matches the data, or label it "artistic fill" (F5).
- **Later (Tier B, new Radiance runs):**
  - Pre-compute 2–3 reflectance sets (for example dark / default / bright ceiling) so a reflectance switch shows real recalculated results.
  - Optionally add per-surface sensor grids (walls, ceiling) so reflections can be shown on surfaces and not just the desk-height plane.

### P5. Probe & section tools (Tier A)
- Click to **pin sensors**, so several readouts stay on screen.
- **Section line:** drag a line across the plan and get a lux-vs-distance chart along it (direct and reflected stacked).
- **Well-lit zone outline:** draw the ≥ 300 lux area as a contour on the floor, with its area in m² (F8).

### P6. Viewport hygiene (Tier A)
- Collapsible info card and legend, and move the legend into the panel on small screens.
- Keyboard shortcuts: `1/2/3` for modes, `←/→` for time, `C` for compare (F6).

### P7. Shareable URL state (Tier A)
- Encode mode, camera, date, time, slat state and layer in the URL, for example `?mode=sci&state=60&sky=winter&layer=reflected`.
- This makes the Cloudflare preview portal links point at exact findings (F9).

### P8. Engineering: nearest-verified ghost (Tier A)
- When the continuous slat angle sits between verified poses, show a faint ghost of the nearest verified pose plus a clear banner: *"Science shown for 25° (nearest verified)"*, or a one-click snap (F7).

### P9. More science everywhere (Tier B, owner-gated)
- Run Radiance hourly (for example 08:00–16:00) for the 3 dates × 4 states. The time slider then has real data across the day, which removes the dead zone instead of just signposting it.
- Glare (DGP) and annual metrics stay out of scope until separately approved, as the data bundle's `claims` already say.

---

## 5. Suggested phasing

| Phase | Items | New data? | Size |
|---|---|---|---|
| **1. Restructure** | P1, P2, P6, P7 | No | Medium. Mostly `index.html`, `main.js`, `style.css` |
| **2. Answer the question** | P3, P4 (now), P5, P8 | No. Uses `illuminance_grid.csv` | Medium–large |
| **3. Deeper science** | P4 (later), P9 | Yes. New Radiance runs | Needs owner approval, pinned optics env, fresh output dir, verification gates |

Phases 1–2 change only the viewer. They don't touch CAD, the Radiance pipeline, OCTO, or the frozen LW-SHADE-002 assets.

## 6. Acceptance checks for any build
- `npm run check` and `node --test experiments/invention-lab/lw-daylight-001/spec.test.mjs` still pass.
- Every number on screen still traces to `illuminance_results.json` / `illuminance_grid.csv`. Nothing is interpolated or invented, which preserves the viewer's honesty rule.
- Playwright desktop + mobile captures for each mode, before and after.
- The panel's scroll height in each mode is at most about 1.3× the window height.
- Off-verified states always say *why* data is missing and offer a jump to the nearest verified state.

## 7. Open questions for the owner
1. Should Compare (P3) be a fourth mode, or a toggle inside Scientific?
2. For reflections, is the desk-height plane enough for now, or do you want wall/ceiling grids (Tier B) soon?
3. Is hourly Radiance data (P9) worth the pipeline run time, or is signposting the two verified noons (P2) enough for this milestone?
