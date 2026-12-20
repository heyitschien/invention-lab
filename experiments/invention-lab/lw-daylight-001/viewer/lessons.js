/**
 * Seven-Lesson Plain-English Owner Science Walkthrough for LW-DAYLIGHT-001.
 *
 * Mirrors docs/INVENTION-LAB-LW-DAYLIGHT-001-GUIDE.md with interactive
 * "Try in Viewer" actions tied strictly to verified scenarios and controls.
 */

export const SEVEN_LESSONS = [
  {
    id: 'lesson-1-geometry',
    number: 1,
    title: 'Geometry — One Authoritative Room & Window',
    summary:
      'Every visualization and Radiance simulation shares one exact SI room: 4.0 m wide × 5.0 m deep × 2.7 m tall (13.1 × 16.4 × 8.9 ft) with a 1.08 × 1.06 m south glazing opening (Z = 0.82–1.88 m) and the frozen 51-solid CAD Living Window (13 slats, 60 × 4 mm, 80 mm pitch, rotating −θ about +X).',
    takeaway:
      'Three.js maps optical [X, Y, Z] to [X, Z, −Y]. Warm Japandi oak and furniture exist only in Architectural Preview; Scientific mode shows the exact bare Honeybee room.',
    actionLabel: 'Inspect 51-Part CAD Window',
    action: { mode: 'engineering', windowState: 'nominal_025', camera: 'window', opaqueWindow: false, directOnly: false },
  },
  {
    id: 'lesson-2-astronomy',
    number: 2,
    title: 'Astronomy — Sun Angle Controls Sunlight Reach',
    summary:
      'In Los Angeles (34.05° N, 118.24° W, explicit UTC-8 PST), noon sun altitude drops from 56.5° at Vernal Equinox (Mar 21) to 32.5° at Winter Solstice (Dec 21). Because depth = height / tan(altitude), Equinox floor sunlight stops at 1.24 m (4.08 ft), while low Winter sun stretches 2.95 m (9.67 ft) across the room.',
    takeaway:
      '12:00 PST is slightly off exact solar noon, giving azimuth 180.02° (Equinox) and 182.36° (Winter) — shifting winter beams ~12 cm eastward.',
    actionLabel: 'Compare Winter Floor Reach',
    action: { mode: 'architectural', sky: 'la_winter_noon_pst', windowState: 'slats_removed', camera: 'plan', analyticalOverlay: true, planeZ: 0.0, opaqueWindow: false, directOnly: true },
  },
  {
    id: 'lesson-3-optics',
    number: 3,
    title: 'Optics — Direct Beam, Diffuse Sky & Slat Selectivity',
    summary:
      'Indoor daylight has three parts: direct sun (−ab 0), diffuse sky dome, and multi-bounce indoor reflections (−ab 7). Because Living Window slats tilt −θ (indoor edge drops), 0° horizontal slats block direct noon sun in both seasons, 25° aligns with 32.5° winter sun (96.8% of unshaded mean), and 60° opens to 56.5° equinox sun (90.3%) while blocking winter direct beam (0 lux direct).',
    takeaway:
      'Real-time Three.js shadows illustrate ray geometry only — never read screen pixel brightness as photometric lux.',
    actionLabel: 'View Direct-Only Radiance (-ab 0)',
    action: { mode: 'scientific', sky: 'la_winter_noon_pst', windowState: 'nominal_025', layer: 'direct_only', camera: 'plan', opaqueWindow: false, directOnly: false },
  },
  {
    id: 'lesson-4-materials',
    number: 4,
    title: 'Materials — Assumed Reflectances & Glazing Tvis',
    summary:
      'Radiance uses neutral matte Plastic reflectances (ceiling 0.80, walls 0.50, floor 0.20, frame 0.20, slats 0.50) and single-value glazing visible transmittance Tvis = 0.70 (Radiance transmissivity 0.7628). High ceiling reflectance (0.80) bounces light deep into the 5 m room.',
    takeaway:
      'These are explicit preliminary modeling assumptions — not lab-measured paint, wood, or glass BSDF data. Furnishings are excluded from Radiance.',
    actionLabel: 'Inspect Bare Scientific Room',
    action: { mode: 'scientific', sky: 'la_equinox_noon_pst', windowState: 'pose_000', layer: 'diffuse_reflected', camera: 'living', opaqueWindow: false, directOnly: false },
  },
  {
    id: 'lesson-5-data',
    number: 5,
    title: 'Data — Why Mean and Median Differ So Much',
    summary:
      'Lux measures light per square meter (1 fc = 10.764 lux) across 285 sensors at Z = 0.80 m (0.25 m grid, ±0.125 m half-cell tolerance). At Equinox 25°, Mean is 1,022 lux while Median is just 234 lux — because 5 sunlit sensors spike to 40,719 lux while 280 shaded sensors sit around 150–400 lux.',
    takeaway:
      'Always read Mean, Median, Max, and ≥300 lux coverage together; a tiny sunbeam dramatically inflates the room average without brightening the back wall.',
    actionLabel: 'Compare Mean vs Median (Equinox 25°)',
    action: { mode: 'scientific', sky: 'la_equinox_noon_pst', windowState: 'nominal_025', layer: 'standard_total', camera: 'plan', opaqueWindow: false, directOnly: false },
  },
  {
    id: 'lesson-6-engineering',
    number: 6,
    title: 'Engineering — Tradeoffs & No Universal Best Angle',
    summary:
      'No single slat angle wins every goal: 0° horizontal eliminates direct sun glare while preserving 205–274 lux diffuse median; 25° maximizes winter solar admission (139/285 sensors ≥300 lux) and cuts equinox direct beam in half; 60° blocks low winter beam (9.6% mean) while admitting high equinox sun (90.3%).',
    takeaway:
      'This motivates controllable slats — seasonal and time-of-day objectives trade direct admission against visual comfort and diffuse sky view.',
    actionLabel: 'Test 60° Winter Blocking',
    action: { mode: 'scientific', sky: 'la_winter_noon_pst', windowState: 'pose_060', layer: 'standard_total', camera: 'plan', opaqueWindow: false, directOnly: false },
  },
  {
    id: 'lesson-7-validation',
    number: 7,
    title: 'Validation — Verification Gates & What Remains Unknown',
    summary:
      'Trust comes from explicit gates: M1 VTK vs Radiance parity (0.06–0.80 pp ≤ 1.0 pp), unbiased Monte Carlo convergence (−ab 7 vs −ab 8, max 4.39% < 5%, repeatability 0.014%), opaque shutter negative control (0.0017 lux ≤ 0.2 lux), fail-closed night/invalid-state rejection, and SHA-256 hashes.',
    takeaway:
      'Still unknown: annual weather (sDA/ASE), DGP glare, thermal/SHGC heat gain, measured material/BSDF spectra, furnished-room bounces, and airflow/CFD (tracked in Issues #45–#47).',
    actionLabel: 'Run Opaque-Window Negative Control',
    action: { mode: 'architectural', sky: 'la_equinox_noon_pst', windowState: 'slats_removed', camera: 'plan', opaqueWindow: true, directOnly: true },
  },
  {
    id: 'lesson-8-observatory',
    number: 8,
    title: 'Observatory — Daily Arc, Time of Day & Moving Shadows',
    summary:
      'Earth rotates 15° per hour, swinging the sun from East in the morning (+X, pushing indoor shadows West) through South at noon to West in the afternoon (−X, pushing shadows East). On Jun 21 in Los Angeles, sunrise (04:44 PST, az 61°) and sunset (19:06 PST, az 299°) actually sit North of the building — visible in the sky yet casting zero direct light through our south window.',
    takeaway:
      'Scrub fixed-PST time across Mar 21, Jun 21, and Dec 21 to watch Ladybug vectors drive the visible sun, shadows, and idealized footprint together — while Radiance lux remains strictly restricted to the two verified noon datasets.',
    actionLabel: 'Open Solar Observatory (Morning Sweep)',
    action: {
      mode: 'architectural',
      dateId: 'mar21',
      minutePst: 9 * 60,
      windowState: 'slats_removed',
      camera: 'observatory',
      solarPathOn: true,
      analyticalOverlay: true,
      planeZ: 0.0,
      opaqueWindow: false,
      directOnly: false,
    },
  },
];
