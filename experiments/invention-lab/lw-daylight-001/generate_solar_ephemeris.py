#!/usr/bin/env python3
"""LW-DAYLIGHT-001 Solar Ephemeris Generator ($LAB_OPTICS_PYTHON).

Generates a compact, versioned, reproducible Los Angeles solar ephemeris dataset
using the already-installed Ladybug Sunpath engine (`ladybug-core`), strictly from
`scenario.json` coordinates (34.0522 N, -118.2437 E, fixed UTC-8 PST, north=0).

Produces:
  - public/data/solar_ephemeris.json
  - public/data/solar_ephemeris_manifest.json

Does NOT modify `manifest.json`, `room_geometry.json`, `illuminance_results.json`,
or `illuminance_grid.csv`, and performs ZERO Radiance solver runs.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.metadata
import json
import math
import sys
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
SCENARIO_PATH = HERE / "scenario.json"
DEFAULT_DATA_DIR = HERE / "public" / "data"

EPHEMERIS_DATES = (
    {
        "date_id": "mar21",
        "label": "Vernal Equinox (Mar 21)",
        "short_label": "Equinox · Mar 21",
        "month": 3,
        "day": 21,
        "verified_noon_sky_id": "la_equinox_noon_pst",
    },
    {
        "date_id": "jun21",
        "label": "Summer Solstice (Jun 21)",
        "short_label": "Summer · Jun 21",
        "month": 6,
        "day": 21,
        "verified_noon_sky_id": None,
    },
    {
        "date_id": "dec21",
        "label": "Winter Solstice (Dec 21)",
        "short_label": "Winter · Dec 21",
        "month": 12,
        "day": 21,
        "verified_noon_sky_id": "la_winter_noon_pst",
    },
)

CADENCE_MINUTES = 5
NOON_MINUTE_PST = 12 * 60


def require(cond: bool, msg: str) -> None:
    if not cond:
        raise ValueError(msg)


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    return sha256_bytes(path.read_bytes())


def angle_between_deg(a: list[float], b: list[float]) -> float:
    dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
    na = math.sqrt(a[0] ** 2 + a[1] ** 2 + a[2] ** 2)
    nb = math.sqrt(b[0] ** 2 + b[1] ** 2 + b[2] ** 2)
    require(na > 1e-12 and nb > 1e-12, "Zero-length vector in angle comparison")
    cos_t = max(-1.0, min(1.0, dot / (na * nb)))
    return math.degrees(math.acos(cos_t))


def fmt_hhmm(dt_obj: Any) -> str:
    return f"{int(dt_obj.hour):02d}:{int(dt_obj.minute):02d}"


def build_ephemeris(
    scenario_path: Path = SCENARIO_PATH,
    results_path: Path = DEFAULT_DATA_DIR / "illuminance_results.json",
    cadence_minutes: int = CADENCE_MINUTES,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Compute Ladybug solar ephemeris and verify exact noon match against committed results."""
    from ladybug.location import Location
    from ladybug.sunpath import Sunpath

    require(cadence_minutes > 0 and (24 * 60) % cadence_minutes == 0, f"Invalid cadence: {cadence_minutes}")
    require(NOON_MINUTE_PST % cadence_minutes == 0, "Cadence must include exact 12:00 PST noon sample")

    scenario = json.loads(scenario_path.read_text(encoding="utf-8"))
    scenario_sha = sha256_file(scenario_path)
    results = json.loads(results_path.read_text(encoding="utf-8"))
    results_sha = sha256_file(results_path)

    loc_cfg = scenario["location"]
    lat = float(loc_cfg["latitude_deg"])
    lon = float(loc_cfg["longitude_east_deg"])
    tz = float(loc_cfg["utc_offset_hours"])
    north_angle = float(loc_cfg["north_angle_deg"])

    ladybug_version = importlib.metadata.version("ladybug-core")
    loc = Location(city=loc_cfg["city"], latitude=lat, longitude=lon, time_zone=tz)
    sp = Sunpath.from_location(loc, north_angle=north_angle)

    dates_payload: dict[str, Any] = {}
    noon_crosscheck: dict[str, Any] = {}

    for d_cfg in EPHEMERIS_DATES:
        month = int(d_cfg["month"])
        day = int(d_cfg["day"])
        date_id = d_cfg["date_id"]
        verified_noon_sky_id = d_cfg["verified_noon_sky_id"]

        ss = sp.calculate_sunrise_sunset(month=month, day=day)
        samples: list[dict[str, Any]] = []
        above_minutes: list[int] = []
        south_incident_minutes: list[int] = []
        north_above_minutes: list[int] = []
        max_alt_deg = -90.0

        for minute_pst in range(0, 24 * 60, cadence_minutes):
            hour_pst = minute_pst / 60.0
            sun = sp.calculate_sun(month=month, day=day, hour=hour_pst)
            alt_deg = float(sun.altitude)
            az_deg = float(sun.azimuth)
            vec = [
                float(sun.sun_vector_reversed.x),
                float(sun.sun_vector_reversed.y),
                float(sun.sun_vector_reversed.z),
            ]
            # Validate unit-length and exact trigonometric consistency with Ladybug alt/az
            norm = math.sqrt(vec[0] ** 2 + vec[1] ** 2 + vec[2] ** 2)
            require(abs(norm - 1.0) < 1e-6, f"{date_id} {minute_pst}: non-unit sun vector norm={norm}")
            expected_z = math.sin(math.radians(alt_deg))
            require(abs(vec[2] - expected_z) < 1e-6, f"{date_id} {minute_pst}: sz != sin(alt)")

            above = alt_deg > 0.0
            south_incident = above and vec[1] < -1e-6
            if above:
                above_minutes.append(minute_pst)
                if vec[1] > 1e-6:
                    north_above_minutes.append(minute_pst)
            if south_incident:
                south_incident_minutes.append(minute_pst)
            if alt_deg > max_alt_deg:
                max_alt_deg = alt_deg

            hh = minute_pst // 60
            mm = minute_pst % 60
            verified_sky = verified_noon_sky_id if (minute_pst == NOON_MINUTE_PST and verified_noon_sky_id) else None

            samples.append(
                {
                    "minute_pst": minute_pst,
                    "time_pst": f"{hh:02d}:{mm:02d}",
                    "hour_pst": round(hour_pst, 6),
                    "altitude_deg": round(alt_deg, 6),
                    "azimuth_deg": round(az_deg, 6),
                    "sun_vector_toward_sun": [round(vec[0], 9), round(vec[1], 9), round(vec[2], 9)],
                    "above_horizon": above,
                    "south_incident": south_incident,
                    "verified_radiance_sky_id": verified_sky,
                }
            )

        # Cross-check exact 12:00 PST noon sample against committed illuminance_results.json
        noon_sample = samples[NOON_MINUTE_PST // cadence_minutes]
        require(noon_sample["minute_pst"] == NOON_MINUTE_PST, "Noon index mismatch")
        if verified_noon_sky_id is not None:
            committed_sun = results["sky_cases"][verified_noon_sky_id]["sun"]
            ang_err = angle_between_deg(
                noon_sample["sun_vector_toward_sun"],
                committed_sun["sun_vector_toward_sun"],
            )
            alt_err = abs(noon_sample["altitude_deg"] - float(committed_sun["altitude_deg"]))
            az_err = abs(noon_sample["azimuth_deg"] - float(committed_sun["azimuth_deg"]))
            require(ang_err <= 1e-4, f"{date_id} noon vector drifted {ang_err:.8f} deg from committed Radiance dataset")
            require(alt_err <= 1e-4 and az_err <= 1e-4, f"{date_id} noon alt/az drifted: {alt_err}, {az_err}")
            noon_crosscheck[verified_noon_sky_id] = {
                "date_id": date_id,
                "minute_pst": NOON_MINUTE_PST,
                "angular_error_deg": round(ang_err, 9),
                "altitude_error_deg": round(alt_err, 9),
                "azimuth_error_deg": round(az_err, 9),
                "passed": True,
            }

        dates_payload[date_id] = {
            "date_id": date_id,
            "label": d_cfg["label"],
            "short_label": d_cfg["short_label"],
            "month": month,
            "day": day,
            "has_verified_radiance_noon": verified_noon_sky_id is not None,
            "verified_noon_sky_id": verified_noon_sky_id,
            "sunrise_pst": fmt_hhmm(ss["sunrise"]),
            "solar_noon_pst": fmt_hhmm(ss["noon"]),
            "sunset_pst": fmt_hhmm(ss["sunset"]),
            "first_above_horizon_minute_pst": above_minutes[0] if above_minutes else None,
            "last_above_horizon_minute_pst": above_minutes[-1] if above_minutes else None,
            "above_horizon_sample_count": len(above_minutes),
            "south_incident_sample_count": len(south_incident_minutes),
            "north_above_horizon_sample_count": len(north_above_minutes),
            "max_altitude_deg": round(max_alt_deg, 6),
            "samples": samples,
        }

    ephemeris_core = {
        "schema_version": 1,
        "id": "LW-DAYLIGHT-001-EPHEMERIS",
        "scenario_id": scenario["id"],
        "scenario_sha256": scenario_sha,
        "reference_results_bundle_id": results["bundle_id"],
        "reference_results_sha256": results_sha,
        "astronomy_engine": {
            "library": "ladybug-core",
            "version": ladybug_version,
            "python_version": f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}",
            "calendar_convention": "Standard non-leap solar calendar (is_leap_year=False), matching daylight.py Ladybug Sunpath",
            "time_convention": loc_cfg["time_convention"],
        },
        "location": loc_cfg,
        "coordinate_contract": {
            "optical_frame": "+X East, +Y North/Indoors, -Y South/Outdoors, +Z Up",
            "optical_to_threejs": "[sx, sz, -sy]",
            "sun_vector_meaning": "Unit vector pointing FROM room TOWARD sun (Ladybug sun_vector_reversed)",
        },
        "sampling": {
            "cadence_minutes": cadence_minutes,
            "samples_per_day": (24 * 60) // cadence_minutes,
            "minute_range_pst": [0, 24 * 60 - cadence_minutes],
            "includes_exact_noon_1200_pst": True,
            "below_horizon_policy": "Retained for astronomy/clock continuity only; never passed to Radiance or direct-sun shading.",
        },
        "noon_crosscheck_vs_committed_radiance": noon_crosscheck,
        "date_order": [d["date_id"] for d in EPHEMERIS_DATES],
        "dates": dates_payload,
        "limitations": [
            "Astronomy positions only — no Radiance illuminance runs are performed for new dates or times.",
            "Only Mar 21 12:00 PST (la_equinox_noon_pst) and Dec 21 12:00 PST (la_winter_noon_pst) match precomputed Radiance datasets.",
            "Fixed Pacific Standard Time (UTC-8, no daylight saving shift); never uses browser device local time.",
        ],
    }

    ephemeris_bytes = (json.dumps(ephemeris_core, indent=2, sort_keys=True) + "\n").encode("utf-8")
    ephemeris_sha = sha256_bytes(ephemeris_bytes)
    ephemeris_bundle_id = f"lw-daylight-001-ephemeris-{ephemeris_sha[:16]}"

    ephemeris_payload = {"ephemeris_bundle_id": ephemeris_bundle_id, **ephemeris_core}
    final_ephemeris_bytes = (json.dumps(ephemeris_payload, indent=2, sort_keys=True) + "\n").encode("utf-8")
    final_ephemeris_sha = sha256_bytes(final_ephemeris_bytes)

    manifest = {
        "schema_version": 1,
        "id": "LW-DAYLIGHT-001-EPHEMERIS",
        "status": "PASS",
        "ephemeris_bundle_id": ephemeris_bundle_id,
        "scenario_sha256": scenario_sha,
        "reference_results_bundle_id": results["bundle_id"],
        "reference_results_sha256": results_sha,
        "ladybug_core_version": ladybug_version,
        "cadence_minutes": cadence_minutes,
        "date_ids": [d["date_id"] for d in EPHEMERIS_DATES],
        "noon_crosscheck_passed": all(v["passed"] for v in noon_crosscheck.values()) and len(noon_crosscheck) == 2,
        "outputs": {
            "solar_ephemeris.json": {
                "sha256": final_ephemeris_sha,
                "bytes": len(final_ephemeris_bytes),
            }
        },
    }
    return ephemeris_payload, manifest


def write_ephemeris_artifacts(
    out_dir: Path = DEFAULT_DATA_DIR,
    scenario_path: Path = SCENARIO_PATH,
    results_path: Path = DEFAULT_DATA_DIR / "illuminance_results.json",
) -> dict[str, Any]:
    ephemeris_payload, manifest = build_ephemeris(
        scenario_path=scenario_path,
        results_path=results_path,
    )
    out_dir.mkdir(parents=True, exist_ok=True)
    ephem_path = out_dir / "solar_ephemeris.json"
    manifest_path = out_dir / "solar_ephemeris_manifest.json"
    ephem_bytes = (json.dumps(ephemeris_payload, indent=2, sort_keys=True) + "\n").encode("utf-8")
    manifest_bytes = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode("utf-8")
    ephem_path.write_bytes(ephem_bytes)
    manifest_path.write_bytes(manifest_bytes)
    require(sha256_file(ephem_path) == manifest["outputs"]["solar_ephemeris.json"]["sha256"], "Written ephemeris SHA mismatch")
    return {
        "ephemeris_path": str(ephem_path),
        "manifest_path": str(manifest_path),
        "ephemeris_bundle_id": manifest["ephemeris_bundle_id"],
        "ephemeris_sha256": manifest["outputs"]["solar_ephemeris.json"]["sha256"],
        "ephemeris_bytes": manifest["outputs"]["solar_ephemeris.json"]["bytes"],
        "manifest_sha256": sha256_file(manifest_path),
        "noon_crosscheck": ephemeris_payload["noon_crosscheck_vs_committed_radiance"],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate versioned Ladybug solar ephemeris for LW-DAYLIGHT-001.")
    parser.add_argument("--data-out", type=Path, default=DEFAULT_DATA_DIR)
    parser.add_argument("--scenario", type=Path, default=SCENARIO_PATH)
    parser.add_argument("--results", type=Path, default=DEFAULT_DATA_DIR / "illuminance_results.json")
    args = parser.parse_args()
    summary = write_ephemeris_artifacts(
        out_dir=args.data_out,
        scenario_path=args.scenario,
        results_path=args.results,
    )
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
