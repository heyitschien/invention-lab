#!/usr/bin/env python3
"""Minimal Reusable Python -> Honeybee -> Radiance Numerical Integration Demo.

Demonstrates the end-to-end scientific pipeline bridging Python-generated
parametric window/slat geometry (meters, LW-SHADE-002 coordinate frame)
through Honeybee-Radiance model export and isolated native arm64 Radiance
(`oconv` + `rtrace`) to structured numerical JSON and CSV sensor outputs.

Coordinate contract (+X East, +Y Indoors/North, -Y Outdoors/South, +Z Up):
- Aperture envelope: 1.08 m wide (X in [-0.54, +0.54]) x 1.06 m tall (Z in [0.82, 1.88]),
  matching the LW-SHADE-002 glazing opening mounted with frame bottom at Z = 0.60 m.
- Parametric opaque louver slats: 10 horizontal slats (0.095 m chord) spanning
  the aperture, tilted about +X by `slat_angle_deg` (0 deg = horizontal/open,
  positive tilts exterior edge downward to shade high South sun).
  NOTE: This simplified M2 integration demo uses 10 slats (95 mm chord) and
  tilts opposite to LW-SHADE-002's authoritative CAD rotation (-theta about +X,
  13 slats, 60 x 4 mm, 80 mm pitch). It is a solver-bridge demo ONLY and is NOT
  design authority for M3 Living Room studies.
- Workplane sensors: 207 upward (+Z) sensors at Z = 0.80 m behind the aperture
  (Y in [0.15, 1.85] m at 0.025 m spacing, X in {-0.30, 0.0, +0.30} m).

This is a compact reusable geometry-to-solver bridge demo preparing M3
(LW-DAYLIGHT-001); it is NOT the full furnished Living Room CAD simulation.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
import benchmark  # noqa: E402

DEMO_ID = "LW-M2-SLAT-APERTURE-DEMO-001"


def _sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def generate_aperture_and_slats(
    slat_angle_deg: float,
    slat_count: int = 10,
    slat_depth_m: float = 0.095,
    aperture_width_m: float = 1.08,
    aperture_z_min_m: float = 0.82,
    aperture_z_max_m: float = 1.88,
) -> dict[str, list[dict[str, Any]]]:
    """Generate canonical planar polygons (meters) for facade wall mask + tilted slats."""
    if slat_count < 1:
        raise ValueError(f"slat_count must be >= 1, got {slat_count}")
    hw = aperture_width_m / 2.0
    # Tall opaque facade mask around aperture (X in [-5, 5], Z in [0, 5], Y = 0)
    # Prevents any ray from workplane sensors leaking over the wall top or sides.
    wall_x_min, wall_x_max = -5.0, 5.0
    wall_z_min, wall_z_max = 0.0, 5.0

    wall_panels = [
        {
            "id": "facade_below_sill",
            "vertices_m": [
                (wall_x_min, 0.0, wall_z_min),
                (wall_x_max, 0.0, wall_z_min),
                (wall_x_max, 0.0, aperture_z_min_m),
                (wall_x_min, 0.0, aperture_z_min_m),
            ],
        },
        {
            "id": "facade_above_head",
            "vertices_m": [
                (wall_x_min, 0.0, aperture_z_max_m),
                (wall_x_max, 0.0, aperture_z_max_m),
                (wall_x_max, 0.0, wall_z_max),
                (wall_x_min, 0.0, wall_z_max),
            ],
        },
        {
            "id": "facade_west_jamb",
            "vertices_m": [
                (wall_x_min, 0.0, aperture_z_min_m),
                (-hw, 0.0, aperture_z_min_m),
                (-hw, 0.0, aperture_z_max_m),
                (wall_x_min, 0.0, aperture_z_max_m),
            ],
        },
        {
            "id": "facade_east_jamb",
            "vertices_m": [
                (hw, 0.0, aperture_z_min_m),
                (wall_x_max, 0.0, aperture_z_min_m),
                (wall_x_max, 0.0, aperture_z_max_m),
                (hw, 0.0, aperture_z_max_m),
            ],
        },
    ]

    # Tilted slats centered at Y = 0 across aperture height
    # angle = 0 -> horizontal in Y (y from -d/2 to +d/2, constant z)
    # angle > 0 -> exterior edge (-Y) drops (-Z), interior edge (+Y) rises (+Z) to block high South sun
    aperture_height = aperture_z_max_m - aperture_z_min_m
    pitch = aperture_height / slat_count
    theta = math.radians(slat_angle_deg)
    half_d = slat_depth_m / 2.0
    dy = half_d * math.cos(theta)
    dz = half_d * math.sin(theta)

    slats: list[dict[str, Any]] = []
    for i in range(slat_count):
        zc = aperture_z_min_m + (i + 0.5) * pitch
        y_ext, z_ext = -dy, zc - dz
        y_int, z_int = +dy, zc + dz
        slats.append(
            {
                "id": f"slat_{i + 1:02d}",
                "center_z_m": zc,
                "vertices_m": [
                    (-hw, y_ext, z_ext),
                    (+hw, y_ext, z_ext),
                    (+hw, y_int, z_int),
                    (-hw, y_int, z_int),
                ],
            }
        )

    return {"wall_panels": wall_panels, "slats": slats}


def generate_workplane_sensors(
    z_m: float = 0.80,
    x_values_m: tuple[float, ...] = (-0.30, 0.0, 0.30),
    y_start_m: float = 0.15,
    y_end_m: float = 1.85,
    y_step_m: float = 0.025,
) -> list[dict[str, Any]]:
    """Generate fine ordered upward (+Z) interior workplane sensor grid avoiding slat aliasing."""
    count_y = int(round((y_end_m - y_start_m) / y_step_m)) + 1
    y_values_m = [round(y_start_m + i * y_step_m, 6) for i in range(count_y)]
    sensors: list[dict[str, Any]] = []
    idx = 0
    for y in y_values_m:
        for x in x_values_m:
            idx += 1
            sensors.append(
                {
                    "sensor_id": f"wp_{idx:03d}",
                    "position_m": [x, y, z_m],
                    "normal": [0.0, 0.0, 1.0],
                }
            )
    return sensors


def run_slat_case(
    out_dir: Path,
    slat_angle_deg: float,
    sun_altitude_deg: float = 30.0,
    sun_azimuth_deg: float = 180.0,
    dni_w_m2: float = 800.0,
    ambient_bounces: int = 0,
) -> dict[str, Any]:
    """Run one slat pose through Honeybee Model export + isolated Radiance oconv/rtrace."""
    import honeybee_radiance.config as hb_rad_cfg
    from honeybee.model import Model
    from honeybee.shade import Shade
    from honeybee_radiance.modifier.material import Plastic
    from honeybee_radiance.sensorgrid import Sensor, SensorGrid
    from honeybee_radiance.writer import model_to_rad
    from ladybug_geometry.geometry3d import Face3D, Point3D

    t0 = time.monotonic()
    oconv_bin = benchmark._find_binary("oconv")
    rtrace_bin = benchmark._find_binary("rtrace")
    if not oconv_bin or not rtrace_bin:
        raise RuntimeError("Required Radiance binaries (oconv, rtrace) not found. Set LAB_RADIANCE_BIN.")
    rad_env = benchmark.build_radiance_env(oconv_bin)
    hb_rad_cfg.folders.radiance_path = str(Path(oconv_bin).resolve().parent.parent)

    case_dir = out_dir / f"pose_{int(round(slat_angle_deg)):03d}deg"
    case_dir.mkdir(parents=True, exist_ok=True)

    geom = generate_aperture_and_slats(slat_angle_deg=slat_angle_deg)
    sensors = generate_workplane_sensors()

    # Materials (neutral diffuse frame/mask 0.20, neutral slats 0.50 per Preflight Section C)
    wall_mat = Plastic("facade_mask_opaque", 0.20, 0.20, 0.20, 0.0, 0.0)
    slat_mat = Plastic("slat_neutral_50", 0.50, 0.50, 0.50, 0.0, 0.0)

    shades: list[Shade] = []
    for panel in geom["wall_panels"]:
        sh = Shade(panel["id"], Face3D([Point3D(*v) for v in panel["vertices_m"]]))
        sh.properties.radiance.modifier = wall_mat
        shades.append(sh)
    for slat in geom["slats"]:
        sh = Shade(slat["id"], Face3D([Point3D(*v) for v in slat["vertices_m"]]))
        sh.properties.radiance.modifier = slat_mat
        shades.append(sh)

    grid = SensorGrid(
        "workplane_grid",
        [Sensor(pos=tuple(s["position_m"]), dir=tuple(s["normal"])) for s in sensors],
    )
    model = Model(f"lw_slat_demo_{int(round(slat_angle_deg))}deg", orphaned_shades=shades, units="Meters")
    model.properties.radiance.add_sensor_grid(grid)

    model_str, mod_str = model_to_rad(model)
    mod_path = case_dir / "modifiers.rad"
    geom_path = case_dir / "geometry.rad"
    sky_path = case_dir / "sky_sun.rad"
    pts_path = Path(grid.to_file(str(case_dir), file_name="workplane.pts"))
    oct_path = case_dir / "scene.oct"

    sun_vec = benchmark.solar_vector_model(sun_altitude_deg, sun_azimuth_deg, north_deg=0.0)
    mod_path.write_text(mod_str.strip() + "\n", encoding="utf-8")
    geom_path.write_text(model_str.strip() + "\n", encoding="utf-8")
    sky_path.write_text(benchmark.render_sky_sun_rad(sun_vec, dni_w_m2=dni_w_m2), encoding="utf-8")

    oc = subprocess.run(
        [oconv_bin, sky_path.name, mod_path.name, geom_path.name],
        cwd=case_dir,
        env=rad_env,
        capture_output=True,
        check=False,
        timeout=30,
    )
    if oc.returncode != 0:
        raise RuntimeError(f"oconv failed: {oc.stderr.decode('utf-8', 'replace')}")
    oct_path.write_bytes(oc.stdout)

    rtrace_args = ("-I+", "-h", "-ab", str(ambient_bounces), "-dc", "1", "-dt", "0", "-dj", "0")
    rt = subprocess.run(
        [rtrace_bin, *rtrace_args, oct_path.name],
        cwd=case_dir,
        env=rad_env,
        input=pts_path.read_bytes(),
        capture_output=True,
        check=False,
        timeout=30,
    )
    if rt.returncode != 0:
        raise RuntimeError(f"rtrace failed: {rt.stderr.decode('utf-8', 'replace')}")

    rgb_rows = benchmark.parse_rtrace_irradiance_output(
        rt.stdout.decode("utf-8", "replace"), expected_count=len(sensors)
    )

    sensor_outputs: list[dict[str, Any]] = []
    for s, rgb in zip(sensors, rgb_rows):
        mean_w = sum(rgb) / 3.0
        lux = benchmark.radiance_rgb_to_photopic_lux(*rgb)
        sensor_outputs.append(
            {
                "sensor_id": s["sensor_id"],
                "x_m": s["position_m"][0],
                "y_m": s["position_m"][1],
                "z_m": s["position_m"][2],
                "irradiance_r_w_m2": rgb[0],
                "irradiance_g_w_m2": rgb[1],
                "irradiance_b_w_m2": rgb[2],
                "irradiance_mean_w_m2": mean_w,
                "illuminance_lux": lux,
            }
        )

    csv_path = case_dir / "sensors_results.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(sensor_outputs[0].keys()))
        writer.writeheader()
        writer.writerows(sensor_outputs)

    lux_vals = [row["illuminance_lux"] for row in sensor_outputs]
    lit_count = sum(1 for v in lux_vals if v > 1.0)
    summary = {
        "slat_angle_deg": slat_angle_deg,
        "slat_count": len(geom["slats"]),
        "sensor_count": len(sensor_outputs),
        "lit_sensor_count": lit_count,
        "lit_fraction": lit_count / len(sensor_outputs),
        "mean_illuminance_lux": sum(lux_vals) / len(lux_vals),
        "max_illuminance_lux": max(lux_vals),
        "min_illuminance_lux": min(lux_vals),
        "mean_irradiance_w_m2": sum(r["irradiance_mean_w_m2"] for r in sensor_outputs) / len(sensor_outputs),
        "elapsed_sec": round(time.monotonic() - t0, 3),
        "rtrace_args": list(rtrace_args),
        "artifact_hashes": {
            "modifiers.rad": _sha256_file(mod_path),
            "geometry.rad": _sha256_file(geom_path),
            "sky_sun.rad": _sha256_file(sky_path),
            "workplane.pts": _sha256_file(pts_path),
            "scene.oct": _sha256_file(oct_path),
            "sensors_results.csv": _sha256_file(csv_path),
        },
        "sensors": sensor_outputs,
    }
    (case_dir / "case_results.json").write_text(
        json.dumps(summary, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    return summary


def run_sweep(
    out_dir: Path,
    angles_deg: list[float],
    sun_altitude_deg: float = 30.0,
    sun_azimuth_deg: float = 180.0,
    dni_w_m2: float = 800.0,
    ambient_bounces: int = 0,
) -> dict[str, Any]:
    """Run one or more slat poses and emit a consolidated JSON + CSV summary."""
    out_dir.mkdir(parents=True, exist_ok=True)
    cases = [
        run_slat_case(
            out_dir=out_dir,
            slat_angle_deg=ang,
            sun_altitude_deg=sun_altitude_deg,
            sun_azimuth_deg=sun_azimuth_deg,
            dni_w_m2=dni_w_m2,
            ambient_bounces=ambient_bounces,
        )
        for ang in angles_deg
    ]
    report = {
        "demo_id": DEMO_ID,
        "sun": {
            "altitude_deg": sun_altitude_deg,
            "azimuth_deg": sun_azimuth_deg,
            "dni_w_m2": dni_w_m2,
        },
        "ambient_bounces": ambient_bounces,
        "pose_summary": [
            {
                "slat_angle_deg": c["slat_angle_deg"],
                "lit_sensor_count": c["lit_sensor_count"],
                "sensor_count": c["sensor_count"],
                "lit_fraction": c["lit_fraction"],
                "mean_illuminance_lux": c["mean_illuminance_lux"],
                "max_illuminance_lux": c["max_illuminance_lux"],
                "mean_irradiance_w_m2": c["mean_irradiance_w_m2"],
                "elapsed_sec": c["elapsed_sec"],
            }
            for c in cases
        ],
        "cases": cases,
    }
    (out_dir / "demo_summary.json").write_text(
        json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Reusable Python -> Honeybee -> Radiance slat aperture demo.")
    parser.add_argument("--out", type=Path, required=True, help="Output scratch directory.")
    parser.add_argument(
        "--angles",
        type=str,
        default="0,25,60",
        help="Comma-separated slat tilt angles in degrees (default: 0,25,60).",
    )
    parser.add_argument("--sun-alt", type=float, default=30.0, help="Solar altitude in degrees (default: 30).")
    parser.add_argument("--sun-az", type=float, default=180.0, help="Solar azimuth in degrees (default: 180 South).")
    parser.add_argument("--dni", type=float, default=800.0, help="Direct Normal Irradiance in W/m^2 (default: 800).")
    parser.add_argument("--ambient-bounces", type=int, default=0, help="Radiance -ab bounces (default: 0 direct-only).")
    args = parser.parse_args(argv)
    angles = [float(tok.strip()) for tok in args.angles.split(",") if tok.strip()]
    report = run_sweep(
        out_dir=args.out,
        angles_deg=angles,
        sun_altitude_deg=args.sun_alt,
        sun_azimuth_deg=args.sun_az,
        dni_w_m2=args.dni,
        ambient_bounces=args.ambient_bounces,
    )
    print(json.dumps({"demo_id": report["demo_id"], "pose_summary": report["pose_summary"]}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
