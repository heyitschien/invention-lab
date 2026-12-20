"""LW-DAYLIGHT-001 M3.7 hourly Radiance pilot (issue #67).

Runs the same room, CAD window poses, CIE clear sky + single Ladybug sun and solver
profiles as daylight.py, at every whole hour in a window, for every ephemeris date.
Writes a separate, hashed dataset to public/data/hourly/ and leaves the frozen noon
bundle (public/data/illuminance_results.json etc.) untouched.

Gates (fail closed):
  1. Noon parity: hourly 12:00 Mar 21 / Dec 21 must match the committed verified noon
     results (mean and median within the scenario convergence tolerance).
  2. Sun agreement: each hourly sun vector must match the committed Ladybug ephemeris
     sample for that date/minute (<= 0.05 deg).
  3. Single-sun sky: exactly one gensky sun per case (from daylight.py).
  4. Convergence spot checks: standard vs refined profile at the first and last hour of
     each date for the 25 deg pose (< scenario tolerance).

Usage:
  "$LAB_OPTICS_PYTHON" hourly.py run --work-dir <fresh dir> [--start 8 --end 16]
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import math
import statistics
import sys
import time
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import daylight as dl  # noqa: E402

benchmark = dl.benchmark
DATA_DIR = HERE / "public" / "data"
OUT_DIR = DATA_DIR / "hourly"
DATE_MONTH_DAY = {"mar21": (3, 21), "jun21": (6, 21), "dec21": (12, 21)}
SUN_TOL_DEG = 0.05


def case_id(date_id: str, minute: int) -> str:
    return f"la_{date_id}_{minute // 60:02d}{minute % 60:02d}_pst"


def angle_deg(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return math.degrees(math.acos(max(-1.0, min(1.0, dot / (na * nb)))))


def rel_delta(a: float, b: float, floor: float) -> float:
    return abs(a - b) / max(abs(b), floor)


def add_comparisons(states: dict[str, Any]) -> None:
    """Same vs_slats_removed ratios as daylight.py (derived only from this case's own lux)."""
    base_std = states["slats_removed"]["standard_total"]["summary"]["mean_lux"]
    base_dir = states["slats_removed"]["direct_only"]["summary"]["mean_lux"]
    for sdata in states.values():
        sdata["vs_slats_removed"] = {
            "standard_mean_ratio": round(sdata["standard_total"]["summary"]["mean_lux"] / base_std, 4) if base_std > 0 else None,
            "direct_mean_ratio": round(sdata["direct_only"]["summary"]["mean_lux"] / base_dir, 4) if base_dir > 0 else None,
        }


def write_dataset(results: dict[str, Any], csv_bytes: bytes | None = None) -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    if csv_bytes is not None:
        (OUT_DIR / "hourly_grid.csv").write_bytes(csv_bytes)
    res_bytes = (json.dumps(results, separators=(",", ":")) + "\n").encode()
    (OUT_DIR / "hourly_results.json").write_bytes(res_bytes)
    manifest = {
        "id": "LW-DAYLIGHT-001-HOURLY",
        "case_ids": sorted(results["cases"]),
        "files": {
            "hourly_results.json": hashlib.sha256(res_bytes).hexdigest(),
            "hourly_grid.csv": hashlib.sha256((OUT_DIR / "hourly_grid.csv").read_bytes()).hexdigest(),
        },
    }
    (OUT_DIR / "hourly_manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")


def finalize_existing() -> None:
    """Re-derive vs_slats_removed ratios on an existing dataset and re-hash it (no re-simulation)."""
    results = json.loads((OUT_DIR / "hourly_results.json").read_text())
    for c in results["cases"].values():
        add_comparisons(c["states"])
    write_dataset(results)


def run(work_dir: Path, start_hour: int, end_hour: int, cad_dir: Path | None, step_min: int = 60) -> dict[str, Any]:
    import honeybee_radiance.config as hb_rad_cfg

    t0 = time.monotonic()
    scenario = dl.load_scenario()
    oconv_bin = benchmark._find_binary("oconv")
    rtrace_bin = benchmark._find_binary("rtrace")
    dl.require(bool(oconv_bin and rtrace_bin), "Radiance oconv/rtrace not found; source ~/.config/invention-lab/env")
    rad_bin_dir = Path(oconv_bin).resolve().parent
    rad_env = benchmark.build_radiance_env(oconv_bin)
    hb_rad_cfg.folders.radiance_path = str(rad_bin_dir.parent)

    dl.require(not work_dir.exists() or not any(work_dir.iterdir()), f"--work-dir must be fresh/empty: {work_dir}")
    work_dir.mkdir(parents=True, exist_ok=True)
    cad = cad_dir or (work_dir / "cad_extracted")
    cad_manifest = dl.ensure_cad_extracted(cad)

    sensors = dl.build_workplane_sensors(scenario)
    hb_dir = work_dir / "honeybee_room"
    hb_dir.mkdir(parents=True, exist_ok=True)
    room = dl.build_honeybee_room_rad(scenario, sensors, hb_dir, shuttered_opaque_control=False)

    loc = scenario["location"]
    g_refl = float(scenario["material_assumptions"]["ground_reflectance"])
    profiles = scenario["solver_profiles"]
    tol = float(profiles["convergence_max_aggregate_rel_delta"])
    floor_lux = float(profiles["near_zero_floor_lux"])
    ephem = json.loads((DATA_DIR / "solar_ephemeris.json").read_text())
    committed = json.loads((DATA_DIR / "illuminance_results.json").read_text())

    def rad_inputs(sky_path: Path, state: dict[str, Any]) -> list[Path]:
        stem = Path(state["pose_step"]).stem
        paths = [sky_path, room["modifiers_rad"], room["geometry_rad"], cad / f"{stem}_frame_hardware.rad"]
        if state["include_slats"]:
            paths.append(cad / f"{stem}_slats.rad")
        return paths

    def trace(name: str, inputs: list[Path], profile: str) -> tuple[list[float], str, float]:
        rgb, oct_sha, sec = dl._run_oconv_and_rtrace(
            hb_dir, name, inputs, room["sensors_pts"], list(profiles[profile]["args"]), len(sensors), oconv_bin, rtrace_bin, rad_env
        )
        return [round(benchmark.radiance_rgb_to_photopic_lux(*c), 3) for c in rgb], oct_sha, sec

    cases: dict[str, Any] = {}
    rows: list[list[Any]] = []
    sun_checks: list[dict[str, Any]] = []
    for date_id, (month, day) in DATE_MONTH_DAY.items():
        for minute in range(start_hour * 60, end_hour * 60 + 1, step_min):
            hour = minute // 60
            cid = case_id(date_id, minute)
            try:
                sun = dl.compute_ladybug_sun(
                    float(loc["latitude_deg"]), float(loc["longitude_east_deg"]), float(loc["utc_offset_hours"]),
                    month, day, minute / 60.0, float(loc["north_angle_deg"]),
                )
            except ValueError:
                continue  # below horizon: nothing to simulate
            sample = ephem["dates"][date_id]["samples"][minute // 5]
            sun_err = angle_deg(sun["sun_vector_toward_sun"], sample["sun_vector_toward_sun"])
            sun_checks.append({"case": cid, "angle_error_deg": round(sun_err, 6)})
            dl.require(sun_err <= SUN_TOL_DEG, f"{cid}: sun differs from committed ephemeris by {sun_err:.4f} deg")

            sky_text, sky_verify = dl.build_single_sun_cie_clear_sky(sun, g_refl, rad_bin_dir, rad_env)
            sky_path = hb_dir / f"{cid}_sky.rad"
            sky_path.write_text(sky_text, encoding="utf-8")

            states: dict[str, Any] = {}
            for state in scenario["window_states"]:
                sid = state["state_id"]
                inputs = rad_inputs(sky_path, state)
                d_lux, oct_sha, d_sec = trace(f"{cid}_{sid}.oct", inputs, "direct_only")
                s_lux, _, s_sec = trace(f"{cid}_{sid}.oct", inputs, "standard")
                dr_lux = [round(max(0.0, s - d), 3) for s, d in zip(s_lux, d_lux)]
                states[sid] = {
                    "label": state["label"],
                    "slat_angle_deg": state["slat_angle_deg"],
                    "octree_sha256": oct_sha,
                    "direct_only": {"elapsed_sec": d_sec, "summary": dl.summarize_lux(d_lux), "sensor_lux": d_lux},
                    "standard_total": {"elapsed_sec": s_sec, "summary": dl.summarize_lux(s_lux), "sensor_lux": s_lux},
                    "diffuse_plus_reflected_component": {"summary": dl.summarize_lux(dr_lux)},
                }
                for i, (d, s) in enumerate(zip(d_lux, s_lux)):
                    rows.append([cid, sid, i, d, s])
            add_comparisons(states)
            cases[cid] = {
                "date_id": date_id,
                "minute_pst": minute,
                "label": f"Los Angeles {month:02d}-{day:02d} {hour:02d}:{minute % 60:02d} PST · {step_min}-min pilot",
                "sun": sun,
                "single_sun_verification": sky_verify,
                "states": states,
            }
            print(f"[hourly] {cid}: done ({time.monotonic() - t0:.0f}s)", flush=True)

    # Gate 1: noon parity vs the committed verified dataset.
    parity = []
    for date_id, committed_id in (("mar21", "la_equinox_noon_pst"), ("dec21", "la_winter_noon_pst")):
        hid = case_id(date_id, 720)
        if hid not in cases:
            continue
        for sid, ref in committed["sky_cases"][committed_id]["states"].items():
            new = cases[hid]["states"][sid]["standard_total"]["summary"]
            old = ref["standard_total"]["summary"]
            dm = rel_delta(new["mean_lux"], old["mean_lux"], floor_lux)
            dmed = rel_delta(new["median_lux"], old["median_lux"], floor_lux)
            parity.append({"case": hid, "state": sid, "mean_rel_delta": round(dm, 5), "median_rel_delta": round(dmed, 5), "passed": dm < tol and dmed < tol})
    dl.require(parity and all(p["passed"] for p in parity), f"Noon parity gate failed: {json.dumps(parity, indent=1)}")

    # Gate 4: convergence spot checks (standard vs refined) at first/last hour of each date, 25 deg pose.
    conv = []
    nominal = next(s for s in scenario["window_states"] if s["state_id"] == "nominal_025")
    for date_id in DATE_MONTH_DAY:
        ids = sorted((c for c in cases.values() if c["date_id"] == date_id), key=lambda c: c["minute_pst"])
        for c in {ids[0]["minute_pst"]: ids[0], ids[-1]["minute_pst"]: ids[-1]}.values():
            cid = case_id(date_id, c["minute_pst"])
            ref_lux, _, _ = trace(f"{cid}_nominal_025_refined.oct", rad_inputs(hb_dir / f"{cid}_sky.rad", nominal), "refined")
            std_lux = c["states"]["nominal_025"]["standard_total"]["sensor_lux"]
            dm = rel_delta(statistics.fmean(std_lux), statistics.fmean(ref_lux), floor_lux)
            dmed = rel_delta(statistics.median(std_lux), statistics.median(ref_lux), floor_lux)
            conv.append({"case": cid, "state": "nominal_025", "mean_rel_delta": round(dm, 5), "median_rel_delta": round(dmed, 5), "passed": dm < tol and dmed < tol})
    dl.require(all(c["passed"] for c in conv), f"Convergence spot checks failed: {json.dumps(conv, indent=1)}")

    # Write dataset.
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(["case", "window_state", "sensor_index", "direct_only_lux", "standard_total_lux"])
    w.writerows(rows)
    csv_bytes = buf.getvalue().encode()
    results = {
        "schema_version": 1,
        "id": "LW-DAYLIGHT-001-HOURLY",
        "milestone": "M3.7 hourly pilot (issue #67)",
        "radiance_version": committed.get("radiance_version"),
        "window_hours_pst": [start_hour, end_hour],
        "step_minutes": step_min,
        "sensor_count": len(sensors),
        "solver_profiles_used": {k: profiles[k]["args"] for k in ("direct_only", "standard", "refined")},
        "cad_manifest_sha256": cad_manifest.get("manifest_sha256") if isinstance(cad_manifest, dict) else None,
        "gates": {
            "noon_parity_vs_committed": {"tolerance": tol, "passed": True, "checks": parity},
            "sun_vs_committed_ephemeris": {"tolerance_deg": SUN_TOL_DEG, "passed": True, "checks": sun_checks},
            "convergence_spot_checks": {"tolerance": tol, "passed": True, "checks": conv},
        },
        "claims": {
            "point_in_time_clear_sky_only": "Each hour is an independent CIE clear-sky + single-sun snapshot; no interpolation between hours.",
            "same_model_as_noon_bundle": "Same bare room, materials, sensors, CAD poses and solver profiles as LW-DAYLIGHT-001.",
            "not_evaluated": "No glare (DGP), thermal, annual or cloudy-sky metrics.",
        },
        "elapsed_sec": round(time.monotonic() - t0, 1),
        "cases": cases,
    }
    write_dataset(results, csv_bytes)
    print(json.dumps({"cases": len(cases), "elapsed_sec": results["elapsed_sec"], "parity": parity, "convergence": conv}, indent=1))
    return results


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run")
    r.add_argument("--work-dir", type=Path, required=True)
    r.add_argument("--cad-dir", type=Path, default=None)
    r.add_argument("--start", type=int, default=8)
    r.add_argument("--end", type=int, default=16)
    r.add_argument("--step-min", type=int, default=60, choices=[15, 30, 60])
    sub.add_parser("finalize", help="re-derive comparison ratios and re-hash an existing dataset")
    args = ap.parse_args(argv)
    if args.cmd == "finalize":
        finalize_existing()
        return 0
    run(args.work_dir, args.start, args.end, args.cad_dir, args.step_min)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
