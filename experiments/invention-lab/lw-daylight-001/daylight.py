#!/usr/bin/env python3
"""LW-DAYLIGHT-001: Living Room Daylight Laboratory Runner ($LAB_OPTICS_PYTHON).

Consumes the frozen 51-component CAD Living Window meshes extracted by
`extract_cad_window.py` ($CADQUERY_PYTHON), builds the 4.0 x 5.0 x 2.7 m Living
Room via native Honeybee APIs (Room, Aperture, Plastic, Glass, SensorGrid),
computes Los Angeles solar positions via Ladybug Sunpath, builds a single
consistent CIE clear sky via Honeybee CIE(altitude, azimuth) (verified single
sun definition, zero double-counting), and executes calibrated native arm64
Radiance 6.0.3 (`oconv`, `rtrace`).

Subcommands:
  doctor         Verify isolated optics/CAD runtimes and pinned source hashes.
  m1-crosscheck  Validate direct-only Radiance on exact CAD glazing aperture
                 against pinned PR #49 (M1) passing & blocked fractions.
  run            Execute full M1 cross-check + Los Angeles clear-sky room study
                 (direct-only + multi-bounce + convergence + negative controls)
                 and emit viewer-ready JSON/CSV/manifest datasets.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import os
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parents[2]
BENCH_DIR = REPO_ROOT / "experiments" / "invention-lab" / "lw-daylight-benchmark"
SCENARIO_PATH = HERE / "scenario.json"

sys.path.insert(0, str(BENCH_DIR))
import benchmark  # noqa: E402


def require(cond: bool, msg: str) -> None:
    if not cond:
        raise ValueError(msg)


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def load_scenario(path: Path = SCENARIO_PATH) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def validate_slat_state_id(state_id: str, scenario: dict[str, Any]) -> dict[str, Any]:
    by_id = {s["state_id"]: s for s in scenario["window_states"]}
    if state_id not in by_id:
        raise ValueError(f"Unsupported window state_id {state_id!r}; expected one of {sorted(by_id)}")
    return by_id[state_id]


def compute_ladybug_sun(
    latitude_deg: float,
    longitude_east_deg: float,
    utc_offset_hours: float,
    month: int,
    day: int,
    hour_standard: float,
    north_angle_deg: float = 0.0,
) -> dict[str, Any]:
    """Compute solar position via Ladybug Sunpath; fail closed when sun is below horizon."""
    from ladybug.location import Location
    from ladybug.sunpath import Sunpath

    loc = Location(
        city="Reference",
        latitude=latitude_deg,
        longitude=longitude_east_deg,
        time_zone=utc_offset_hours,
    )
    sp = Sunpath.from_location(loc, north_angle=north_angle_deg)
    sun = sp.calculate_sun(month=month, day=day, hour=hour_standard)
    if sun.altitude <= 0.0:
        raise ValueError(
            f"Sun below horizon (altitude={sun.altitude:.4f} deg) for {month:02d}-{day:02d} {hour_standard:.2f}h"
        )
    vec = (
        float(sun.sun_vector_reversed.x),
        float(sun.sun_vector_reversed.y),
        float(sun.sun_vector_reversed.z),
    )
    return {
        "altitude_deg": float(sun.altitude),
        "azimuth_deg": float(sun.azimuth),
        "sun_vector_toward_sun": list(vec),
        "north_angle_deg": float(north_angle_deg),
    }


def build_single_sun_cie_clear_sky(
    sun_info: dict[str, Any],
    ground_reflectance: float,
    rad_bin_dir: Path,
    rad_env: dict[str, str],
) -> tuple[str, dict[str, Any]]:
    """Build ONE consistent CIE clear sky via Honeybee CIE(altitude, azimuth) and verify single sun."""
    from honeybee_radiance.lightsource.sky import CIE

    alt = float(sun_info["altitude_deg"])
    az = float(sun_info["azimuth_deg"])
    cie = CIE(altitude=alt, azimuth=az, sky_type=0, ground_reflectance=ground_reflectance)
    sky_rad = cie.to_radiance().strip() + "\n"

    # Verify the !gensky command inside sky_rad emits exactly ONE source sun matching Ladybug vector
    gensky_lines = [ln.strip() for ln in sky_rad.splitlines() if ln.strip().startswith("!gensky")]
    require(len(gensky_lines) == 1, f"Expected exactly 1 !gensky directive in sky_rad, found {len(gensky_lines)}")
    tokens = gensky_lines[0][1:].split()
    gensky_exe = str(rad_bin_dir / tokens[0])
    gs = subprocess.run(
        [gensky_exe, *tokens[1:]],
        env=rad_env,
        capture_output=True,
        text=True,
        check=False,
        timeout=15,
    )
    if gs.returncode != 0:
        raise RuntimeError(f"gensky verification failed: {gs.stderr}")

    sun_sources: list[tuple[float, float, float]] = []
    out_lines = gs.stdout.splitlines()
    for idx, line in enumerate(out_lines):
        if "source sun" in line and idx + 3 < len(out_lines):
            parts = out_lines[idx + 3].split()
            sun_sources.append((float(parts[1]), float(parts[2]), float(parts[3])))
    require(
        len(sun_sources) == 1,
        f"Single-sun invariant violated: expected 1 'source sun' primitive, found {len(sun_sources)}",
    )
    ang_err = benchmark.angle_between_deg(tuple(sun_info["sun_vector_toward_sun"]), sun_sources[0])
    require(
        ang_err <= 0.01,
        f"Sky sun vector drifted {ang_err:.6f} deg from Ladybug Sunpath (expected <= 0.01 deg)",
    )
    return sky_rad, {
        "gensky_directive": gensky_lines[0],
        "source_sun_count": len(sun_sources),
        "gensky_sun_vector": list(sun_sources[0]),
        "ladybug_vs_gensky_sun_angle_deg": ang_err,
    }


def build_workplane_sensors(scenario: dict[str, Any]) -> list[dict[str, Any]]:
    """Build deterministic 15 x 19 = 285 upward workplane sensor grid at Z = 0.80 m."""
    rm = scenario["room"]
    grid_cfg = scenario["workplane_sensor_grid"]
    inset = float(grid_cfg["wall_inset_m"])
    step = float(grid_cfg["spacing_m"])
    z_m = float(grid_cfg["z_m"])

    x_min = float(rm["x_range_m"][0]) + inset
    x_max = float(rm["x_range_m"][1]) - inset
    y_min = float(rm["y_range_m"][0]) + inset
    y_max = float(rm["y_range_m"][1]) - inset

    nx = int(round((x_max - x_min) / step)) + 1
    ny = int(round((y_max - y_min) / step)) + 1
    require(nx == grid_cfg["x_count"] and ny == grid_cfg["y_count"], f"Grid count mismatch: {nx}x{ny}")

    sensors: list[dict[str, Any]] = []
    idx = 0
    for iy in range(ny):
        y = round(y_min + iy * step, 6)
        for ix in range(nx):
            x = round(x_min + ix * step, 6)
            idx += 1
            sensors.append(
                {
                    "sensor_id": f"wp_{idx:03d}",
                    "ix": ix,
                    "iy": iy,
                    "position_room_m": [x, y, z_m],
                    "position_threejs_m": [x, z_m, -y],
                    "normal_room": [0.0, 0.0, 1.0],
                }
            )
    require(len(sensors) == grid_cfg["total_sensors"], f"Expected {grid_cfg['total_sensors']} sensors")
    return sensors


def build_honeybee_room_rad(
    scenario: dict[str, Any],
    sensors: list[dict[str, Any]],
    out_dir: Path,
    shuttered_opaque_control: bool = False,
) -> dict[str, Any]:
    """Build native Honeybee 4x5x2.7 m Room + Aperture + Modifiers + SensorGrid."""
    from honeybee.aperture import Aperture
    from honeybee.model import Model
    from honeybee.room import Room
    from honeybee_radiance.modifier.material import Glass, Plastic
    from honeybee_radiance.sensorgrid import Sensor, SensorGrid
    from honeybee_radiance.writer import model_to_rad
    from ladybug_geometry.geometry3d import Face3D, Point3D

    rm = scenario["room"]
    mats = scenario["material_assumptions"]
    ap_cfg = rm["glazing_aperture_m"]

    room = Room.from_box(
        "living_room",
        width=float(rm["width_x_m"]),
        depth=float(rm["depth_y_m"]),
        height=float(rm["height_z_m"]),
        origin=Point3D(float(rm["x_range_m"][0]), float(rm["y_range_m"][0]), float(rm["z_range_m"][0])),
    )

    c_r = float(mats["ceiling_reflectance"])
    w_r = float(mats["wall_reflectance"])
    f_r = float(mats["floor_reflectance"])
    spec_v = float(mats["specularity"])
    rough_v = float(mats["roughness"])

    ceil_mod = Plastic("room_ceiling_80", c_r, c_r, c_r, spec_v, rough_v)
    wall_mod = Plastic("room_wall_50", w_r, w_r, w_r, spec_v, rough_v)
    floor_mod = Plastic("room_floor_20", f_r, f_r, f_r, spec_v, rough_v)

    if shuttered_opaque_control:
        ap_mod = Plastic("opaque_shutter_control", 0.0, 0.0, 0.0, 0.0, 0.0)
    else:
        ap_mod = Glass.from_single_transmittance("glazing_tvis_70", float(mats["glazing_visible_transmittance"]))

    south_face = None
    for face in room.faces:
        n = face.normal
        if n.z > 0.9:
            face.properties.radiance.modifier = ceil_mod
        elif n.z < -0.9:
            face.properties.radiance.modifier = floor_mod
        else:
            face.properties.radiance.modifier = wall_mod
            if n.y < -0.9:
                south_face = face
    require(south_face is not None, "Could not locate south-facing wall (-Y normal) on Honeybee Room")

    x0, x1 = float(ap_cfg["x_range_m"][0]), float(ap_cfg["x_range_m"][1])
    z0, z1 = float(ap_cfg["z_range_m"][0]), float(ap_cfg["z_range_m"][1])
    y0 = float(ap_cfg["y_m"])
    ap_face = Face3D([Point3D(x0, y0, z0), Point3D(x1, y0, z0), Point3D(x1, y0, z1), Point3D(x0, y0, z1)])
    require(ap_face.normal.y < -0.99, f"Aperture normal must face South (-Y), got {ap_face.normal}")
    aperture = Aperture("living_window_glazing", ap_face)
    aperture.properties.radiance.modifier = ap_mod
    south_face.add_aperture(aperture)

    grid = SensorGrid(
        "living_room_workplane",
        [Sensor(pos=tuple(s["position_room_m"]), dir=tuple(s["normal_room"])) for s in sensors],
    )
    model = Model("lw_daylight_001_room", rooms=[room], units="Meters")
    model.properties.radiance.add_sensor_grid(grid)

    model_str, mod_str = model_to_rad(model)
    # Add CAD opaque modifiers (cad_frame_20 = 0.20, cad_slat_50 = 0.50) via Honeybee Plastic
    fr_r = float(mats["frame_hardware_reflectance"])
    sl_r = float(mats["slat_reflectance"])
    cad_frame_mod = Plastic("cad_frame_20", fr_r, fr_r, fr_r, spec_v, rough_v)
    cad_slat_mod = Plastic("cad_slat_50", sl_r, sl_r, sl_r, spec_v, rough_v)

    tag = "shuttered" if shuttered_opaque_control else "room"
    mod_path = out_dir / f"{tag}_modifiers.rad"
    geom_path = out_dir / f"{tag}_geometry.rad"
    pts_path = Path(grid.to_file(str(out_dir), file_name="workplane.pts"))

    full_mods = "\n\n".join([mod_str.strip(), cad_frame_mod.to_radiance().strip(), cad_slat_mod.to_radiance().strip()]) + "\n"
    mod_path.write_text(full_mods, encoding="utf-8")
    geom_path.write_text(model_str.strip() + "\n", encoding="utf-8")

    return {
        "modifiers_rad": mod_path,
        "geometry_rad": geom_path,
        "sensors_pts": pts_path,
        "glazing_modifier_rad": ap_mod.to_radiance().strip(),
        "room_faces_count": len(room.faces),
        "aperture_area_m2": round(float(ap_face.area), 6),
    }


def _run_oconv_and_rtrace(
    work_dir: Path,
    oct_name: str,
    rad_paths: list[Path],
    pts_path: Path,
    rtrace_args: list[str],
    expected_count: int,
    oconv_bin: str,
    rtrace_bin: str,
    rad_env: dict[str, str],
) -> tuple[list[tuple[float, float, float]], str, float]:
    t0 = time.monotonic()
    oct_path = work_dir / oct_name
    oc = subprocess.run(
        [oconv_bin, *[str(p) for p in rad_paths]],
        cwd=work_dir,
        env=rad_env,
        capture_output=True,
        check=False,
        timeout=60,
    )
    if oc.returncode != 0:
        raise RuntimeError(f"oconv failed ({oct_name}): {oc.stderr.decode('utf-8', 'replace')}")
    oct_path.write_bytes(oc.stdout)
    oct_sha = sha256_bytes(oc.stdout)

    rt = subprocess.run(
        [rtrace_bin, *rtrace_args, str(oct_path)],
        cwd=work_dir,
        env=rad_env,
        input=pts_path.read_bytes(),
        capture_output=True,
        check=False,
        timeout=180,
    )
    if rt.returncode != 0:
        raise RuntimeError(f"rtrace failed ({oct_name}): {rt.stderr.decode('utf-8', 'replace')}")
    rgb_rows = benchmark.parse_rtrace_irradiance_output(
        rt.stdout.decode("utf-8", "replace"), expected_count=expected_count
    )
    return rgb_rows, oct_sha, round(time.monotonic() - t0, 3)


def summarize_lux(lux_vals: list[float], direct_lit_threshold_lux: float = 100.0) -> dict[str, Any]:
    ordered = sorted(lux_vals)
    n = len(ordered)
    p90_idx = min(n - 1, int(round(0.90 * (n - 1))))
    p10_idx = min(n - 1, int(round(0.10 * (n - 1))))
    return {
        "sensor_count": n,
        "mean_lux": round(sum(ordered) / n, 2),
        "median_lux": round(statistics.median(ordered), 2),
        "min_lux": round(ordered[0], 2),
        "p10_lux": round(ordered[p10_idx], 2),
        "p90_lux": round(ordered[p90_idx], 2),
        "max_lux": round(ordered[-1], 2),
        "sensors_gt_100lux": sum(1 for v in ordered if v > direct_lit_threshold_lux),
        "sensors_gt_300lux": sum(1 for v in ordered if v >= 300.0),
        "sensors_gt_1000lux": sum(1 for v in ordered if v >= 1000.0),
    }


def run_m1_direct_crosscheck(
    scenario: dict[str, Any],
    cad_dir: Path,
    work_dir: Path,
    oconv_bin: str,
    rtrace_bin: str,
    rad_env: dict[str, str],
) -> dict[str, Any]:
    """Validate direct-only Radiance on exact CAD glazing aperture against pinned PR #49 M1 data."""
    m1 = scenario["m1_direct_crosscheck"]
    ap = scenario["room"]["glazing_aperture_m"]
    nx, nz = int(m1["grid_nx"]), int(m1["grid_nz"])
    y_ap = float(m1["aperture_plane_y_m"])
    x0, x1 = float(ap["x_range_m"][0]), float(ap["x_range_m"][1])
    z0, z1 = float(ap["z_range_m"][0]), float(ap["z_range_m"][1])

    m1_dir = work_dir / "m1_crosscheck"
    m1_dir.mkdir(parents=True, exist_ok=True)

    # Cell-centered points on outer glazing plane facing outward South (0, -1, 0)
    dx = (x1 - x0) / nx
    dz = (z1 - z0) / nz
    pts_lines: list[str] = []
    for iz in range(nz):
        z = z0 + (iz + 0.5) * dz
        for ix in range(nx):
            x = x0 + (ix + 0.5) * dx
            pts_lines.append(f"{x:.6f} {y_ap:.6f} {z:.6f} 0.000000 -1.000000 0.000000")
    pts_path = m1_dir / "m1_aperture.pts"
    pts_path.write_text("\n".join(pts_lines) + "\n", encoding="utf-8")
    n_pts = nx * nz

    # Direct-only sun at alpha=45 deg, az=180 deg South, DNI=800 W/m^2
    sun_vec = benchmark.solar_vector_model(float(m1["alpha_deg"]), float(m1["azimuth_deg"]), north_deg=0.0)
    sky_path = m1_dir / "m1_sun.rad"
    sky_path.write_text(benchmark.render_sky_sun_rad(sun_vec, dni_w_m2=800.0), encoding="utf-8")

    # Zero-reflectance modifiers so -ab 0 measures pure geometric direct transmission
    mods_path = m1_dir / "m1_mods.rad"
    mods_path.write_text(
        "void plastic cad_frame_20\n0\n0\n5 0.0 0.0 0.0 0.0 0.0\n\n"
        "void plastic cad_slat_50\n0\n0\n5 0.0 0.0 0.0 0.0 0.0\n",
        encoding="utf-8",
    )

    unob_irrad = 800.0 * math.cos(math.radians(float(m1["alpha_deg"])))
    tol_pp = float(m1["tolerance_pp"])
    results: dict[str, Any] = {}
    all_passed = True

    for state in scenario["window_states"]:
        sid = state["state_id"]
        pose_stem = Path(state["pose_step"]).stem
        rad_files = [sky_path, mods_path, cad_dir / f"{pose_stem}_frame_hardware.rad"]
        if state["include_slats"]:
            rad_files.append(cad_dir / f"{pose_stem}_slats.rad")

        rgb_rows, oct_sha, elapsed = _run_oconv_and_rtrace(
            work_dir=m1_dir,
            oct_name=f"m1_{sid}.oct",
            rad_paths=rad_files,
            pts_path=pts_path,
            rtrace_args=list(scenario["solver_profiles"]["direct_only"]["args"]),
            expected_count=n_pts,
            oconv_bin=oconv_bin,
            rtrace_bin=rtrace_bin,
            rad_env=rad_env,
        )
        # Passing fraction = mean(irrad / unobstructed_irrad), distinguishing passing vs blocked
        mean_irrad = sum((r + g + b) / 3.0 for r, g, b in rgb_rows) / n_pts
        passing_frac = mean_irrad / unob_irrad
        blocked_frac = 1.0 - passing_frac

        ref = m1["pinned_reference"][sid]
        ref_pass = float(ref["passing_fraction"])
        ref_block = float(ref["blocked_fraction"])
        diff_pp = abs(passing_frac - ref_pass) * 100.0
        ok = diff_pp <= tol_pp
        if not ok:
            all_passed = False

        results[sid] = {
            "passed": ok,
            "n_sensors": n_pts,
            "radiance_passing_fraction": round(passing_frac, 6),
            "radiance_blocked_fraction": round(blocked_frac, 6),
            "m1_pinned_passing_fraction": ref_pass,
            "m1_pinned_blocked_fraction": ref_block,
            "abs_diff_pp": round(diff_pp, 4),
            "tolerance_pp": tol_pp,
            "octree_sha256": oct_sha,
            "elapsed_sec": elapsed,
        }

    return {
        "check_id": "m1_direct_beam_cad_crosscheck",
        "passed": all_passed,
        "source_pr": m1["source_pr"],
        "source_commit": m1["source_commit"],
        "results_csv_sha256": m1["results_csv_sha256"],
        "alpha_deg": m1["alpha_deg"],
        "gamma_deg": m1["gamma_deg"],
        "aperture_grid": [nx, nz],
        "states": results,
    }


def _atomic_write_bytes(target: Path, payload: bytes) -> None:
    """Write bytes atomically via temp file + fsync + os.replace so readers never see partial files."""
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target.parent / f".{target.name}.tmp.{os.getpid()}.{time.time_ns()}"
    try:
        with tmp_path.open("wb") as fh:
            fh.write(payload)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_path, target)
    except Exception:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise


def _verify_cached_cad_manifest(cad_dir: Path, scenario: dict[str, Any]) -> dict[str, Any] | None:
    """Verify pinned frozen CAD source hashes AND all cached .rad artifact hashes before reusing cache."""
    # Always verify pinned frozen CAD source files in repo (fail-closed on tampering)
    expected_sources = scenario["cad_source"]["pinned_hashes"]
    for rel_path, expected_sha in sorted(expected_sources.items()):
        src_path = REPO_ROOT / rel_path
        require(src_path.is_file(), f"Missing frozen CAD source file: {rel_path}")
        actual_sha = sha256_file(src_path)
        require(actual_sha == expected_sha, f"Frozen CAD source hash mismatch for {rel_path}")

    manifest_path = cad_dir / "cad_extraction_manifest.json"
    if not manifest_path.is_file():
        return None
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except Exception:
        return None

    if manifest.get("verified_source_hashes") != expected_sources:
        return None
    poses = manifest.get("poses")
    if not isinstance(poses, dict):
        return None
    for pose_id in ("pose_000", "nominal_025", "pose_060"):
        pinfo = poses.get(pose_id)
        if not isinstance(pinfo, dict):
            return None
        for rad_key, sha_key in (
            ("frame_hardware_rad", "frame_hardware_sha256"),
            ("slats_rad", "slats_sha256"),
        ):
            rad_name = pinfo.get(rad_key)
            exp_sha = pinfo.get(sha_key)
            if not rad_name or not exp_sha:
                return None
            rad_path = cad_dir / rad_name
            if not rad_path.is_file() or sha256_file(rad_path) != exp_sha:
                return None
    return manifest


def ensure_cad_extracted(cad_dir: Path, scenario_path: Path = SCENARIO_PATH) -> dict[str, Any]:
    scenario = load_scenario(scenario_path)
    verified = _verify_cached_cad_manifest(cad_dir, scenario)
    if verified is not None:
        return verified
    cad_py = os.environ.get("CADQUERY_PYTHON", "").strip()
    require(bool(cad_py), "CADQUERY_PYTHON must be exported to extract frozen CAD STEP poses")
    proc = subprocess.run(
        [cad_py, str(HERE / "extract_cad_window.py"), "--out", str(cad_dir)],
        capture_output=True,
        text=True,
        check=False,
        timeout=120,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"CAD extraction failed: {proc.stderr}")
    verified_after = _verify_cached_cad_manifest(cad_dir, scenario)
    require(verified_after is not None, "Extracted CAD manifest failed post-extraction hash verification")
    return verified_after


def run_doctor(scenario_path: Path = SCENARIO_PATH) -> dict[str, Any]:
    scenario = load_scenario(scenario_path)
    probe = benchmark.probe_environment()
    cad_py = os.environ.get("CADQUERY_PYTHON", "").strip()
    cad_py_ok = bool(cad_py and not cad_py.startswith("~") and Path(cad_py).is_file())
    hashes_ok = True
    hash_status: dict[str, bool] = {}
    for rel_path, expected_sha in sorted(scenario["cad_source"]["pinned_hashes"].items()):
        p = REPO_ROOT / rel_path
        ok = p.is_file() and sha256_file(p) == expected_sha
        hash_status[rel_path] = ok
        if not ok:
            hashes_ok = False
    ready = bool(probe["radiance_ready_for_direct_smoke"] and probe["honeybee_ready"] and cad_py_ok and hashes_ok)
    return {
        "experiment_id": scenario["id"],
        "ready": ready,
        "cadquery_python_present": cad_py_ok,
        "frozen_cad_hashes_verified": hashes_ok,
        "frozen_cad_hash_checks": hash_status,
        "optics_probe": probe,
    }


def run_study(data_out: Path, work_dir: Path, cad_dir: Path | None = None) -> dict[str, Any]:
    import honeybee_radiance.config as hb_rad_cfg

    t0 = time.monotonic()
    scenario = load_scenario(SCENARIO_PATH)
    oconv_bin = benchmark._find_binary("oconv")
    rtrace_bin = benchmark._find_binary("rtrace")
    if not oconv_bin or not rtrace_bin:
        raise RuntimeError("Required Radiance binaries (oconv, rtrace) not found. Source ~/.config/invention-lab/env.")
    rad_bin_dir = Path(oconv_bin).resolve().parent
    rad_env = benchmark.build_radiance_env(oconv_bin)
    hb_rad_cfg.folders.radiance_path = str(rad_bin_dir.parent)
    rad_ver_proc = subprocess.run(
        [rtrace_bin, "-version"], env=rad_env, capture_output=True, text=True, check=False, timeout=10
    )
    rad_ver = (rad_ver_proc.stdout or rad_ver_proc.stderr).strip()

    work_dir.mkdir(parents=True, exist_ok=True)
    data_out.mkdir(parents=True, exist_ok=True)
    resolved_cad_dir = cad_dir if cad_dir is not None else (work_dir / "cad_extracted")
    cad_manifest = ensure_cad_extracted(resolved_cad_dir)

    # Gate 1: M1 direct-beam cross-check on exact CAD glazing aperture BEFORE room interpretation
    m1_check = run_m1_direct_crosscheck(scenario, resolved_cad_dir, work_dir, oconv_bin, rtrace_bin, rad_env)
    if not m1_check["passed"]:
        raise RuntimeError(f"M1 direct-beam cross-check FAILED: {json.dumps(m1_check, indent=2)}")

    # Build native Honeybee 4x5x2.7 m room + 285-sensor workplane grid
    sensors = build_workplane_sensors(scenario)
    hb_dir = work_dir / "honeybee_room"
    hb_dir.mkdir(parents=True, exist_ok=True)
    room_export = build_honeybee_room_rad(scenario, sensors, hb_dir, shuttered_opaque_control=False)
    shuttered_export = build_honeybee_room_rad(scenario, sensors, hb_dir, shuttered_opaque_control=True)

    loc = scenario["location"]
    g_refl = float(scenario["material_assumptions"]["ground_reflectance"])
    profiles = scenario["solver_profiles"]

    sky_results: dict[str, Any] = {}
    csv_rows: list[dict[str, Any]] = []

    for sky_cfg in scenario["sky_cases"]:
        cid = sky_cfg["case_id"]
        sun_info = compute_ladybug_sun(
            latitude_deg=float(loc["latitude_deg"]),
            longitude_east_deg=float(loc["longitude_east_deg"]),
            utc_offset_hours=float(loc["utc_offset_hours"]),
            month=int(sky_cfg["month"]),
            day=int(sky_cfg["day"]),
            hour_standard=float(sky_cfg["hour_pst"]),
            north_angle_deg=float(loc["north_angle_deg"]),
        )
        sky_rad_text, sky_verify = build_single_sun_cie_clear_sky(sun_info, g_refl, rad_bin_dir, rad_env)
        sky_path = hb_dir / f"{cid}_sky.rad"
        sky_path.write_text(sky_rad_text, encoding="utf-8")

        # Measure exterior unobstructed horizontal & south-facade illuminance for reference
        ext_pts = hb_dir / f"{cid}_ext.pts"
        ext_pts.write_text("0.0 0.0 3.0 0.0 0.0 1.0\n0.0 -2.0 1.5 0.0 -1.0 0.0\n", encoding="utf-8")
        ext_direct_rgb, _, _ = _run_oconv_and_rtrace(
            hb_dir, f"{cid}_ext_sky.oct", [sky_path], ext_pts, list(profiles["direct_only"]["args"]), 2, oconv_bin, rtrace_bin, rad_env
        )
        ext_total_rgb, _, _ = _run_oconv_and_rtrace(
            hb_dir, f"{cid}_ext_sky.oct", [sky_path], ext_pts, ["-I+", "-h", "-ab", "1", "-ad", "2048", "-as", "0", "-aa", "0", "-lw", "1e-5"], 2, oconv_bin, rtrace_bin, rad_env
        )

        state_outputs: dict[str, Any] = {}
        for state in scenario["window_states"]:
            sid = state["state_id"]
            pose_stem = Path(state["pose_step"]).stem
            rad_inputs = [
                sky_path,
                room_export["modifiers_rad"],
                room_export["geometry_rad"],
                resolved_cad_dir / f"{pose_stem}_frame_hardware.rad",
            ]
            if state["include_slats"]:
                rad_inputs.append(resolved_cad_dir / f"{pose_stem}_slats.rad")

            # Direct-only (-ab 0)
            dir_rgb, oct_sha, dir_sec = _run_oconv_and_rtrace(
                hb_dir,
                f"{cid}_{sid}.oct",
                rad_inputs,
                room_export["sensors_pts"],
                list(profiles["direct_only"]["args"]),
                len(sensors),
                oconv_bin,
                rtrace_bin,
                rad_env,
            )
            dir_lux = [round(benchmark.radiance_rgb_to_photopic_lux(*rgb), 3) for rgb in dir_rgb]

            # Standard multi-bounce diffuse + reflected (-ab 2 -ad 1024 -as 256 -ar 128 -aa 0.15 -lw 1e-3)
            std_rgb, _, std_sec = _run_oconv_and_rtrace(
                hb_dir,
                f"{cid}_{sid}.oct",
                rad_inputs,
                room_export["sensors_pts"],
                list(profiles["standard"]["args"]),
                len(sensors),
                oconv_bin,
                rtrace_bin,
                rad_env,
            )
            std_lux = [round(benchmark.radiance_rgb_to_photopic_lux(*rgb), 3) for rgb in std_rgb]
            diffuse_reflected_lux = [round(max(0.0, s - d), 3) for s, d in zip(std_lux, dir_lux)]

            for sensor_meta, d_l, s_l, dr_l in zip(sensors, dir_lux, std_lux, diffuse_reflected_lux):
                csv_rows.append(
                    {
                        "sky_case": cid,
                        "window_state": sid,
                        "slat_angle_deg": "" if state["slat_angle_deg"] is None else state["slat_angle_deg"],
                        "sensor_id": sensor_meta["sensor_id"],
                        "x_m": sensor_meta["position_room_m"][0],
                        "y_m": sensor_meta["position_room_m"][1],
                        "z_m": sensor_meta["position_room_m"][2],
                        "direct_only_lux": d_l,
                        "standard_total_lux": s_l,
                        "diffuse_plus_reflected_lux": dr_l,
                    }
                )

            state_outputs[sid] = {
                "label": state["label"],
                "slat_angle_deg": state["slat_angle_deg"],
                "include_slats": state["include_slats"],
                "octree_sha256": oct_sha,
                "direct_only": {
                    "elapsed_sec": dir_sec,
                    "summary": summarize_lux(dir_lux),
                    "sensor_lux": dir_lux,
                },
                "standard_total": {
                    "elapsed_sec": std_sec,
                    "summary": summarize_lux(std_lux),
                    "sensor_lux": std_lux,
                },
                "diffuse_plus_reflected_component": {
                    "summary": summarize_lux(diffuse_reflected_lux),
                },
            }

        # Relative reduction vs slats_removed baseline
        base_std_mean = state_outputs["slats_removed"]["standard_total"]["summary"]["mean_lux"]
        base_dir_mean = state_outputs["slats_removed"]["direct_only"]["summary"]["mean_lux"]
        for sid, sdata in state_outputs.items():
            sdata["vs_slats_removed"] = {
                "standard_mean_ratio": round(sdata["standard_total"]["summary"]["mean_lux"] / base_std_mean, 4)
                if base_std_mean > 0
                else None,
                "direct_mean_ratio": round(sdata["direct_only"]["summary"]["mean_lux"] / base_dir_mean, 4)
                if base_dir_mean > 0
                else None,
            }

        sky_results[cid] = {
            "label": sky_cfg["label"],
            "sun": sun_info,
            "single_sun_verification": sky_verify,
            "exterior_reference_lux": {
                "horizontal_direct_lux": round(benchmark.radiance_rgb_to_photopic_lux(*ext_direct_rgb[0]), 2),
                "south_facade_direct_lux": round(benchmark.radiance_rgb_to_photopic_lux(*ext_direct_rgb[1]), 2),
                "horizontal_global_lux": round(benchmark.radiance_rgb_to_photopic_lux(*ext_total_rgb[0]), 2),
                "south_facade_global_lux": round(benchmark.radiance_rgb_to_photopic_lux(*ext_total_rgb[1]), 2),
            },
            "states": state_outputs,
        }

    # Convergence audit (beyond bounce count: -ab 2->4, -ad 1024->4096, -as 256->1024, -ar 128->256, -aa 0.15->0.08, -lw 1e-3->2e-4)
    # Plus repeatability check (2 clean runs of standard on la_equinox_noon_pst nominal_025)
    conv_targets = [
        ("la_equinox_noon_pst", "slats_removed"),
        ("la_equinox_noon_pst", "nominal_025"),
        ("la_winter_noon_pst", "nominal_025"),
    ]
    conv_checks: list[dict[str, Any]] = []
    conv_passed = True
    max_agg_delta = float(profiles["convergence_max_aggregate_rel_delta"])
    floor_lux = float(profiles["near_zero_floor_lux"])

    for cid, sid in conv_targets:
        state = validate_slat_state_id(sid, scenario)
        pose_stem = Path(state["pose_step"]).stem
        sky_path = hb_dir / f"{cid}_sky.rad"
        rad_inputs = [
            sky_path,
            room_export["modifiers_rad"],
            room_export["geometry_rad"],
            resolved_cad_dir / f"{pose_stem}_frame_hardware.rad",
        ]
        if state["include_slats"]:
            rad_inputs.append(resolved_cad_dir / f"{pose_stem}_slats.rad")

        ref_rgb, _, ref_sec = _run_oconv_and_rtrace(
            hb_dir,
            f"{cid}_{sid}_refined.oct",
            rad_inputs,
            room_export["sensors_pts"],
            list(profiles["refined"]["args"]),
            len(sensors),
            oconv_bin,
            rtrace_bin,
            rad_env,
        )
        ref_lux = [round(benchmark.radiance_rgb_to_photopic_lux(*rgb), 3) for rgb in ref_rgb]
        std_lux = sky_results[cid]["states"][sid]["standard_total"]["sensor_lux"]

        std_mean = sum(std_lux) / len(std_lux)
        ref_mean = sum(ref_lux) / len(ref_lux)
        mean_rel_delta = abs(ref_mean - std_mean) / ref_mean if ref_mean > 0 else 0.0
        std_med = statistics.median(std_lux)
        ref_med = statistics.median(ref_lux)
        median_rel_delta = abs(ref_med - std_med) / ref_med if ref_med > 0 else 0.0
        per_sensor_rel = [
            abs(r - s) / r for s, r in zip(std_lux, ref_lux) if r >= floor_lux
        ]
        ok = mean_rel_delta <= max_agg_delta and median_rel_delta <= max_agg_delta
        if not ok:
            conv_passed = False
        conv_checks.append(
            {
                "sky_case": cid,
                "window_state": sid,
                "passed": ok,
                "standard_mean_lux": round(std_mean, 2),
                "refined_mean_lux": round(ref_mean, 2),
                "mean_rel_delta": round(mean_rel_delta, 5),
                "standard_median_lux": round(std_med, 2),
                "refined_median_lux": round(ref_med, 2),
                "median_rel_delta": round(median_rel_delta, 5),
                "per_sensor_median_rel_delta": round(statistics.median(per_sensor_rel), 5) if per_sensor_rel else 0.0,
                "refined_elapsed_sec": ref_sec,
            }
        )

    # Repeatability check on standard profile
    rep_rgb, _, rep_sec = _run_oconv_and_rtrace(
        hb_dir,
        "la_equinox_noon_pst_nominal_025_repeat.oct",
        [
            hb_dir / "la_equinox_noon_pst_sky.rad",
            room_export["modifiers_rad"],
            room_export["geometry_rad"],
            resolved_cad_dir / "nominal_025_frame_hardware.rad",
            resolved_cad_dir / "nominal_025_slats.rad",
        ],
        room_export["sensors_pts"],
        list(profiles["standard"]["args"]),
        len(sensors),
        oconv_bin,
        rtrace_bin,
        rad_env,
    )
    rep_lux = [round(benchmark.radiance_rgb_to_photopic_lux(*rgb), 3) for rgb in rep_rgb]
    orig_lux = sky_results["la_equinox_noon_pst"]["states"]["nominal_025"]["standard_total"]["sensor_lux"]
    rep_mean_delta = abs(sum(rep_lux) - sum(orig_lux)) / sum(orig_lux) if sum(orig_lux) > 0 else 0.0

    # Negative Control 1: Opaque shuttered aperture (must be 0.0 lux across all 285 sensors; proves zero leaks)
    shutter_rgb, _, shutter_sec = _run_oconv_and_rtrace(
        hb_dir,
        "negative_shuttered.oct",
        [
            hb_dir / "la_equinox_noon_pst_sky.rad",
            shuttered_export["modifiers_rad"],
            shuttered_export["geometry_rad"],
            resolved_cad_dir / "pose_000_frame_hardware.rad",
        ],
        shuttered_export["sensors_pts"],
        list(profiles["standard"]["args"]),
        len(sensors),
        oconv_bin,
        rtrace_bin,
        rad_env,
    )
    shutter_max_lux = max(benchmark.radiance_rgb_to_photopic_lux(*rgb) for rgb in shutter_rgb)
    shutter_ok = shutter_max_lux <= 0.2

    # Negative Control 2: Night / below-horizon rejected
    night_rejected = False
    try:
        compute_ladybug_sun(float(loc["latitude_deg"]), float(loc["longitude_east_deg"]), float(loc["utc_offset_hours"]), 3, 21, 0.0)
    except ValueError:
        night_rejected = True

    # Negative Control 3: Unsupported slat state rejected
    invalid_state_rejected = False
    try:
        validate_slat_state_id("pose_090_invalid", scenario)
    except ValueError:
        invalid_state_rejected = True

    neg_controls = {
        "passed": shutter_ok and night_rejected and invalid_state_rejected,
        "opaque_shuttered_aperture": {
            "passed": shutter_ok,
            "max_lux": round(shutter_max_lux, 6),
            "threshold_lux": 0.2,
            "elapsed_sec": shutter_sec,
        },
        "night_below_horizon_rejected": {"passed": night_rejected},
        "invalid_slat_state_rejected": {"passed": invalid_state_rejected},
    }

    # Emit viewer-ready room_geometry.json, illuminance_grid.csv, illuminance_results.json,
    # and manifest.json atomically with a shared content-addressed bundle_id + scenario_sha256
    # so incomplete or mixed-version datasets are rejected fail-closed by the viewer.
    scenario_sha = sha256_file(SCENARIO_PATH)
    bundle_seed = {
        "scenario_sha256": scenario_sha,
        "verified_cad_source_hashes": cad_manifest["verified_source_hashes"],
        "radiance_version": rad_ver,
        "octree_hashes": {
            cid: {sid: sky_results[cid]["states"][sid]["octree_sha256"] for sid in sorted(sky_results[cid]["states"])}
            for cid in sorted(sky_results)
        },
    }
    bundle_id = "lw-daylight-001-" + sha256_bytes(json.dumps(bundle_seed, sort_keys=True).encode("utf-8"))[:16]

    rm = scenario["room"]
    ap = rm["glazing_aperture_m"]
    slat_ids = [f"shade.slat_rotor_{i:02d}" for i in range(1, int(scenario["cad_source"]["expected_slat_count"]) + 1)]
    room_geometry = {
        "schema_version": 1,
        "id": scenario["id"],
        "bundle_id": bundle_id,
        "scenario_sha256": scenario_sha,
        "coordinate_contract": scenario["coordinate_contract"],
        "room_bounds_optical_m": {
            "x": rm["x_range_m"],
            "y": rm["y_range_m"],
            "z": rm["z_range_m"],
            "dimensions_xyz_m": [rm["width_x_m"], rm["depth_y_m"], rm["height_z_m"]],
        },
        "room_bounds_threejs_m": {
            "x": rm["x_range_m"],
            "y": rm["z_range_m"],
            "z": [-rm["y_range_m"][1], -rm["y_range_m"][0]],
        },
        "window_mount": {
            "glb_asset": "experiments/invention-lab/lw-shade-002/public/assets/shade_full.glb",
            "glb_sha256": scenario["cad_source"]["pinned_hashes"][
                "experiments/invention-lab/lw-shade-002/public/assets/shade_full.glb"
            ],
            "frame_bounds_optical_m": cad_manifest["poses"]["nominal_025"]["window_frame_bounds_room_m"],
            "glazing_aperture_optical_m": ap,
            "glb_position_threejs_m": scenario["coordinate_contract"]["room_to_threejs_viewer"][
                "shade_full_glb_position_threejs_m"
            ],
        },
        "simulation_component_contract": {
            "total_cad_solids": int(scenario["cad_source"]["expected_part_count"]),
            "excluded_glazing_parts": list(scenario["cad_source"]["excluded_glazing_parts"]),
            "slats_removed_hidden_part_ids": slat_ids,
            "slats_removed_retained_opaque_count": 35,
            "note": (
                "In slats_removed, ONLY the 13 shade.slat_rotor_01..13 solids are omitted from the "
                "Radiance octree; all 35 non-slat opaque CAD solids (frame, timber trim, vents, supports, "
                "mounts, stops, coupler, handle, washers) remain present alongside the single T_vis=0.70 glass aperture."
            ),
        },
        "material_assumptions": scenario["material_assumptions"],
        "sensor_grid": {
            "z_optical_m": scenario["workplane_sensor_grid"]["z_m"],
            "y_threejs_m": scenario["workplane_sensor_grid"]["z_m"],
            "x_count": scenario["workplane_sensor_grid"]["x_count"],
            "y_count": scenario["workplane_sensor_grid"]["y_count"],
            "spacing_m": scenario["workplane_sensor_grid"]["spacing_m"],
            "sensors": sensors,
        },
    }
    room_geom_bytes = (json.dumps(room_geometry, indent=2, sort_keys=True) + "\n").encode("utf-8")

    # Serialize tidy illuminance_grid.csv in memory for atomic write
    import io
    csv_buf = io.StringIO()
    writer = csv.DictWriter(csv_buf, fieldnames=list(csv_rows[0].keys()), lineterminator="\n")
    writer.writeheader()
    writer.writerows(csv_rows)
    csv_bytes = csv_buf.getvalue().encode("utf-8")

    # Emit consolidated illuminance_results.json
    overall_passed = bool(m1_check["passed"] and conv_passed and neg_controls["passed"])
    results_payload = {
        "schema_version": 1,
        "id": scenario["id"],
        "bundle_id": bundle_id,
        "scenario_sha256": scenario_sha,
        "status": "PASS" if overall_passed else "FAIL",
        "elapsed_sec": round(time.monotonic() - t0, 3),
        "radiance_version": rad_ver,
        "location": loc,
        "material_assumptions": scenario["material_assumptions"],
        "solver_profiles": profiles,
        "cad_extraction_summary": {
            "verified_source_hashes": cad_manifest["verified_source_hashes"],
            "poses": cad_manifest["poses"],
        },
        "m1_direct_crosscheck": m1_check,
        "sky_cases": sky_results,
        "convergence_audit": {
            "passed": conv_passed,
            "threshold_aggregate_rel_delta": max_agg_delta,
            "near_zero_floor_lux": floor_lux,
            "checks": conv_checks,
            "standard_repeatability": {
                "sky_case": "la_equinox_noon_pst",
                "window_state": "nominal_025",
                "mean_rel_delta": round(rep_mean_delta, 6),
                "elapsed_sec": rep_sec,
            },
        },
        "negative_controls": neg_controls,
        "claims": scenario["claims"],
    }
    results_bytes = (json.dumps(results_payload, indent=2, sort_keys=True) + "\n").encode("utf-8")

    # Publish data artifacts atomically first, then publish manifest.json LAST atomically
    room_geom_path = data_out / "room_geometry.json"
    results_path = data_out / "illuminance_results.json"
    csv_path = data_out / "illuminance_grid.csv"
    manifest_path = data_out / "manifest.json"

    _atomic_write_bytes(room_geom_path, room_geom_bytes)
    _atomic_write_bytes(results_path, results_bytes)
    _atomic_write_bytes(csv_path, csv_bytes)

    manifest_payload = {
        "schema_version": 1,
        "id": scenario["id"],
        "bundle_id": bundle_id,
        "status": results_payload["status"],
        "radiance_version": rad_ver,
        "scenario_sha256": scenario_sha,
        "verified_cad_source_hashes": cad_manifest["verified_source_hashes"],
        "outputs": {
            "room_geometry.json": {"bytes": len(room_geom_bytes), "sha256": sha256_bytes(room_geom_bytes)},
            "illuminance_results.json": {"bytes": len(results_bytes), "sha256": sha256_bytes(results_bytes)},
            "illuminance_grid.csv": {"bytes": len(csv_bytes), "sha256": sha256_bytes(csv_bytes)},
        },
    }
    manifest_bytes = (json.dumps(manifest_payload, indent=2, sort_keys=True) + "\n").encode("utf-8")
    _atomic_write_bytes(manifest_path, manifest_bytes)
    return results_payload


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="LW-DAYLIGHT-001 Living Room daylight simulation CLI.")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("doctor", help="Check isolated optical/CAD runtimes and frozen CAD hashes.")

    p_m1 = sub.add_parser("m1-crosscheck", help="Run direct-only M1 CAD aperture parity gate.")
    p_m1.add_argument("--work-dir", type=Path, required=True)
    p_m1.add_argument("--cad-dir", type=Path, default=None)

    p_run = sub.add_parser("run", help="Run full M1 cross-check + Los Angeles Living Room simulation.")
    p_run.add_argument("--data-out", type=Path, required=True)
    p_run.add_argument("--work-dir", type=Path, required=True)
    p_run.add_argument("--cad-dir", type=Path, default=None)

    args = parser.parse_args(argv)
    if args.command == "doctor":
        rep = run_doctor()
        print(json.dumps(rep, indent=2, sort_keys=True))
        return 0 if rep["ready"] else 1
    if args.command == "m1-crosscheck":
        scenario = load_scenario()
        oconv_bin = benchmark._find_binary("oconv")
        rtrace_bin = benchmark._find_binary("rtrace")
        if not oconv_bin or not rtrace_bin:
            raise RuntimeError("Missing Radiance binaries")
        rad_env = benchmark.build_radiance_env(oconv_bin)
        cad_dir = args.cad_dir if args.cad_dir else (args.work_dir / "cad_extracted")
        ensure_cad_extracted(cad_dir)
        res = run_m1_direct_crosscheck(scenario, cad_dir, args.work_dir, oconv_bin, rtrace_bin, rad_env)
        print(json.dumps(res, indent=2, sort_keys=True))
        return 0 if res["passed"] else 1
    if args.command == "run":
        res = run_study(args.data_out, args.work_dir, args.cad_dir)
        print(
            json.dumps(
                {
                    "id": res["id"],
                    "status": res["status"],
                    "elapsed_sec": res["elapsed_sec"],
                    "m1_passed": res["m1_direct_crosscheck"]["passed"],
                    "convergence_passed": res["convergence_audit"]["passed"],
                    "negative_controls_passed": res["negative_controls"]["passed"],
                },
                indent=2,
            )
        )
        return 0 if res["status"] == "PASS" else 1
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
