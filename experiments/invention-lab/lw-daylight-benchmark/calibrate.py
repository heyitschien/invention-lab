#!/usr/bin/env python3
"""M2 Scientific Optical Calibration Suite — Living Room Daylight Laboratory.

Executes real, offline calibration of the isolated native arm64 optical stack:
1. Ladybug Sunpath vs independent NOAA (Meeus) analytical reference, north
   rotation, timezone conventions, Spencer (1971), and Radiance gensky.
2. Direct Radiance 5-sensor irradiance/illuminance benchmark (unobstructed +
   opaque obstruction controls), Radiance rcalc photopic lux cross-check, and
   negative controls (inverted normal, malformed .rad nonzero exit).
3. Uniform diffuse sky analytical control (E_h = pi * L, Preflight Check A):
   direct Radiance vs pi*L, Honeybee UniformSky parity, 3-run repeatability,
   scalar linearity, and inverted-normal dark control.
4. Honeybee-Radiance vs Direct Radiance 5-sensor parity gate using identical
   benchmark_spec.json geometry, Plastic('opaque_black'), SensorGrid, and
   honeybee_radiance_command Oconv/Rtrace wrappers.

Never fabricates results and never mutates global host configuration.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import math
import os
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
import benchmark  # noqa: E402

CALIBRATION_ID = "LW-M2-OPTICAL-CALIBRATION-001"

CALIBRATION_TOLERANCES: dict[str, float] = {
    "ladybug_vs_noaa_angle_deg": 0.05,
    "north_rotation_angle_deg": 1e-6,
    "rcalc_lux_rel_err": 1e-5,
    "uniform_sky_vs_analytic_rel": 0.01,       # Preflight Check A: <= 1.0%
    "uniform_sky_hb_vs_direct_rel": 0.005,     # Preflight Check A: <= 0.5%
    "uniform_sky_repeatability_rel": 0.001,    # Preflight Check A: <= 0.1%
    "uniform_sky_scaling_rel": 0.001,          # Preflight Check A: <= 0.1%
    "honeybee_parity_lit_rel": benchmark.TOLERANCES["future_honeybee_parity_lit_rel"],
    "honeybee_parity_dark_abs_lux": benchmark.TOLERANCES["future_honeybee_parity_dark_abs_lux"],
}


def _sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def noaa_solar_position(
    latitude_deg: float,
    longitude_deg: float,
    utc_offset_hours: float,
    year: int,
    month: int,
    day: int,
    local_clock_hour: float,
    include_refraction: bool = True,
) -> dict[str, Any]:
    """Independent analytical NOAA / Meeus solar position reference.

    Follows NOAA Global Monitoring Laboratory solar calculation equations
    (Jean Meeus, Astronomical Algorithms) for exact calendar year/date/time.
    East longitude and UTC offset are positive (ISO 6709 / Ladybug convention).
    """
    # Compute Julian Day (UTC)
    utc_hour = local_clock_hour - utc_offset_hours
    base_date = dt.datetime(year, month, day, tzinfo=dt.timezone.utc) + dt.timedelta(hours=utc_hour)
    y = base_date.year
    m = base_date.month
    d_frac = (
        base_date.day
        + (base_date.hour + base_date.minute / 60.0 + base_date.second / 3600.0 + base_date.microsecond / 3.6e9) / 24.0
    )
    if m <= 2:
        y -= 1
        m += 12
    a = y // 100
    b = 2 - a + (a // 4)
    jd = int(365.25 * (y + 4716)) + int(30.6001 * (m + 1)) + d_frac + b - 1524.5
    t = (jd - 2451545.0) / 36525.0  # Julian century from J2000.0

    # Geometric mean longitude & anomaly of Sun (deg)
    l0 = (280.46646 + t * (36000.76983 + 0.0003032 * t)) % 360.0
    m_anom = 357.52911 + t * (35999.05029 - 0.0001537 * t)
    m_rad = math.radians(m_anom)
    ecc = 0.016708634 - t * (0.000042037 + 0.0000001267 * t)

    # Sun's equation of center & true longitude
    c = (
        math.sin(m_rad) * (1.914602 - t * (0.004817 + 0.000014 * t))
        + math.sin(2.0 * m_rad) * (0.019993 - 0.000101 * t)
        + math.sin(3.0 * m_rad) * 0.000289
    )
    true_long = l0 + c
    omega = 125.04 - 1934.136 * t
    app_long = true_long - 0.00569 - 0.00478 * math.sin(math.radians(omega))

    # Mean and corrected obliquity of ecliptic (deg)
    mean_obliq = 23.0 + (26.0 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60.0) / 60.0
    obliq_corr = mean_obliq + 0.00256 * math.cos(math.radians(omega))

    decl_rad = math.asin(math.sin(math.radians(obliq_corr)) * math.sin(math.radians(app_long)))
    y_var = math.tan(math.radians(obliq_corr / 2.0)) ** 2
    l0_rad = math.radians(l0)
    eot_min = 4.0 * math.degrees(
        y_var * math.sin(2.0 * l0_rad)
        - 2.0 * ecc * math.sin(m_rad)
        + 4.0 * ecc * y_var * math.sin(m_rad) * math.cos(2.0 * l0_rad)
        - 0.5 * y_var * y_var * math.sin(4.0 * l0_rad)
        - 1.25 * ecc * ecc * math.sin(2.0 * m_rad)
    )

    true_solar_time_min = (local_clock_hour * 60.0 + eot_min + 4.0 * longitude_deg - 60.0 * utc_offset_hours) % 1440.0
    hour_angle_deg = true_solar_time_min / 4.0 - 180.0

    lat_rad = math.radians(latitude_deg)
    ha_rad = math.radians(hour_angle_deg)
    cos_zen = max(
        -1.0,
        min(1.0, math.sin(lat_rad) * math.sin(decl_rad) + math.cos(lat_rad) * math.cos(decl_rad) * math.cos(ha_rad)),
    )
    zenith_deg = math.degrees(math.acos(cos_zen))
    alt_deg = 90.0 - zenith_deg

    refraction_deg = 0.0
    if include_refraction:
        if alt_deg > 85.0:
            refraction_deg = 0.0
        elif alt_deg > 5.0:
            ta = math.tan(math.radians(alt_deg))
            refraction_deg = (58.1 / ta - 0.07 / (ta**3) + 0.000086 / (ta**5)) / 3600.0
        elif alt_deg > -0.575:
            refraction_deg = (
                1735.0 + alt_deg * (-518.2 + alt_deg * (103.4 + alt_deg * (-12.79 + alt_deg * 0.711)))
            ) / 3600.0
        else:
            refraction_deg = (-20.772 / math.tan(math.radians(alt_deg))) / 3600.0
    alt_apparent = alt_deg + refraction_deg

    # Azimuth clockwise from North
    e = -math.cos(decl_rad) * math.sin(ha_rad)
    n = math.sin(decl_rad) * math.cos(lat_rad) - math.cos(decl_rad) * math.sin(lat_rad) * math.cos(ha_rad)
    az_deg = math.degrees(math.atan2(e, n)) % 360.0
    vec_enu = benchmark.solar_vector_enu(alt_apparent, az_deg)
    return {
        "julian_day_utc": jd,
        "declination_deg": math.degrees(decl_rad),
        "equation_of_time_min": eot_min,
        "altitude_deg": alt_apparent,
        "azimuth_deg": az_deg,
        "sun_vector_enu": list(vec_enu),
    }


def calibrate_ladybug_solar() -> dict[str, Any]:
    """Check 1: Ladybug Sunpath vs NOAA analytical reference, north angle, Spencer, and gensky."""
    from ladybug.location import Location
    from ladybug.sunpath import Sunpath

    gensky_bin = benchmark._find_binary("gensky")
    if not gensky_bin:
        raise RuntimeError("gensky binary not found; ensure LAB_RADIANCE_BIN is configured")
    rad_env = benchmark.build_radiance_env(gensky_bin)

    # Ladybug's default non-leap calendar year in Sunpath is 2017
    cases = [
        ("sf_vernal_equinox_noon", 37.7749, -122.4194, -8.0, 2017, 3, 21, 80, 12.0),
        ("sf_summer_solstice_noon", 37.7749, -122.4194, -8.0, 2017, 6, 21, 172, 12.0),
        ("sf_summer_0900", 37.7749, -122.4194, -8.0, 2017, 6, 21, 172, 9.0),
        ("sf_summer_1500", 37.7749, -122.4194, -8.0, 2017, 6, 21, 172, 15.0),
        ("equator_vernal_equinox_noon", 0.0, 0.0, 0.0, 2017, 3, 21, 80, 12.0),
    ]

    solar_results: list[dict[str, Any]] = []
    all_passed = True
    for case_id, lat, lon, tz, yr, mo, dy, doy, hr in cases:
        loc = Location(city=case_id, latitude=lat, longitude=lon, time_zone=tz)
        sun = Sunpath.from_location(loc, north_angle=0.0).calculate_sun(month=mo, day=dy, hour=hr)
        lb_vec = (sun.sun_vector_reversed.x, sun.sun_vector_reversed.y, sun.sun_vector_reversed.z)
        lb_incident = (sun.sun_vector.x, sun.sun_vector.y, sun.sun_vector.z)
        # Confirm Ladybug's sun_vector is exact negation of sun_vector_reversed
        sign_check_err = max(abs(a + b) for a, b in zip(lb_vec, lb_incident))

        noaa = noaa_solar_position(lat, lon, tz, yr, mo, dy, hr, include_refraction=True)
        noaa_vec = tuple(noaa["sun_vector_enu"])
        ang_lb_noaa = benchmark.angle_between_deg(lb_vec, noaa_vec)

        spencer = benchmark.solar_position_spencer(lat, lon, tz, doy, hr, north_deg=0.0)
        spencer_vec = tuple(spencer["sun_vector_enu"])
        ang_lb_spencer = benchmark.angle_between_deg(lb_vec, spencer_vec)

        geo_flags = benchmark.to_gensky_geo_args(lat, lon, tz)["radiance_gensky"]["cli_flags"]
        gs = subprocess.run(
            [gensky_bin, str(mo), str(dy), f"{hr:.2f}", "+s", *geo_flags],
            env=rad_env,
            capture_output=True,
            text=True,
            check=False,
            timeout=15,
        )
        if gs.returncode != 0:
            raise RuntimeError(f"gensky failed for {case_id}: {gs.stderr}")
        gvec: tuple[float, float, float] | None = None
        gs_lines = gs.stdout.splitlines()
        for idx, line in enumerate(gs_lines):
            if "source sun" in line and idx + 3 < len(gs_lines):
                parts = gs_lines[idx + 3].split()
                gvec = (float(parts[1]), float(parts[2]), float(parts[3]))
                break
        if gvec is None:
            raise RuntimeError(f"Could not parse source sun vector from gensky output for {case_id}")
        ang_lb_gensky = benchmark.angle_between_deg(lb_vec, gvec)
        ang_spencer_gensky = benchmark.angle_between_deg(spencer_vec, gvec)

        case_pass = (
            ang_lb_noaa <= CALIBRATION_TOLERANCES["ladybug_vs_noaa_angle_deg"]
            and sign_check_err <= 1e-12
        )
        if not case_pass:
            all_passed = False

        solar_results.append(
            {
                "case_id": case_id,
                "passed": case_pass,
                "ladybug": {
                    "altitude_deg": sun.altitude,
                    "azimuth_deg": sun.azimuth,
                    "sun_vector_toward_sun": list(lb_vec),
                },
                "noaa_2017_analytical": {
                    "altitude_deg": noaa["altitude_deg"],
                    "azimuth_deg": noaa["azimuth_deg"],
                    "sun_vector_enu": list(noaa_vec),
                },
                "spencer_1971_yearless": {
                    "altitude_deg": spencer["altitude_deg"],
                    "azimuth_deg": spencer["azimuth_deg"],
                    "sun_vector_enu": list(spencer_vec),
                },
                "radiance_gensky": {
                    "cli_flags": geo_flags,
                    "sun_vector_enu": list(gvec),
                },
                "angular_differences_deg": {
                    "ladybug_vs_noaa": ang_lb_noaa,
                    "ladybug_vs_spencer": ang_lb_spencer,
                    "ladybug_vs_gensky": ang_lb_gensky,
                    "spencer_vs_gensky": ang_spencer_gensky,
                },
            }
        )

    # North-angle rotation verification (CCW from model +Y to true North)
    loc_sf = Location(city="SF", latitude=37.7749, longitude=-122.4194, time_zone=-8.0)
    north_checks: list[dict[str, Any]] = []
    for north_deg in (0.0, 15.0, 90.0, -90.0):
        sun = Sunpath.from_location(loc_sf, north_angle=north_deg).calculate_sun(month=6, day=21, hour=12.0)
        lb_model = (sun.sun_vector_reversed.x, sun.sun_vector_reversed.y, sun.sun_vector_reversed.z)
        bm_model = benchmark.solar_vector_model(sun.altitude, sun.azimuth, north_deg=north_deg)
        ang_err = benchmark.angle_between_deg(lb_model, bm_model)
        ok = ang_err <= CALIBRATION_TOLERANCES["north_rotation_angle_deg"]
        if not ok:
            all_passed = False
        north_checks.append(
            {
                "north_deg": north_deg,
                "passed": ok,
                "ladybug_vector_model": list(lb_model),
                "benchmark_vector_model": list(bm_model),
                "angle_err_deg": ang_err,
            }
        )

    return {
        "check_id": "ladybug_solar_calibration",
        "passed": all_passed,
        "solar_cases": solar_results,
        "north_rotation_cases": north_checks,
        "ephemeris_note": (
            "Ladybug Sunpath implements NOAA/Meeus equations (default year 2017 + atmospheric refraction); "
            "the < 0.05 deg match against noaa_solar_position() verifies same-algorithm software consistency "
            "(timezone, longitude, north-angle, and sign conventions), not independent astronomical ground "
            "truth such as JPL Horizons or USNO. Yearless Spencer (1971) and 1-harmonic Radiance gensky "
            "agree tightly near solstice (~0.01-0.15 deg) and diverge by ~0.5-1.6 deg near vernal equinox "
            "due to calendar-epoch declination slope."
        ),
    }


def calibrate_rcalc_and_negative_controls(work_dir: Path) -> dict[str, Any]:
    """Check 2b: Radiance rcalc RGB-to-lux parity and live negative controls."""
    rcalc_bin = benchmark._find_binary("rcalc")
    oconv_bin = benchmark._find_binary("oconv")
    rtrace_bin = benchmark._find_binary("rtrace")
    if not rcalc_bin or not oconv_bin or not rtrace_bin:
        raise RuntimeError("Missing required Radiance binaries (rcalc, oconv, rtrace)")
    rad_env = benchmark.build_radiance_env(oconv_bin)

    # 1. Verify rcalc 179*(0.265*R + 0.670*G + 0.065*B) against Python converter
    rgb_samples = [
        ("equal_energy_unit", (1.0, 1.0, 1.0)),
        ("benchmark_south_45", (565.685425, 565.685425, 565.685425)),
        ("chromatic_rgb_weights", (10.0, 20.0, 30.0)),
    ]
    stdin_text = "".join(f"{r:.9f} {g:.9f} {b:.9f}\n" for _, (r, g, b) in rgb_samples)
    rc = subprocess.run(
        [rcalc_bin, "-e", "$1=179*(0.265*$1+0.670*$2+0.065*$3)"],
        env=rad_env,
        input=stdin_text,
        capture_output=True,
        text=True,
        check=False,
        timeout=15,
    )
    if rc.returncode != 0:
        raise RuntimeError(f"rcalc failed: {rc.stderr}")
    rcalc_vals = [float(line.strip()) for line in rc.stdout.splitlines() if line.strip()]
    if len(rcalc_vals) != len(rgb_samples):
        raise RuntimeError(f"Unexpected rcalc line count: {len(rcalc_vals)}")

    rcalc_checks: list[dict[str, Any]] = []
    all_passed = True
    for (label, rgb), rcalc_lux in zip(rgb_samples, rcalc_vals):
        py_lux = benchmark.radiance_rgb_to_photopic_lux(*rgb)
        rel_err = abs(rcalc_lux - py_lux) / py_lux
        ok = rel_err <= CALIBRATION_TOLERANCES["rcalc_lux_rel_err"]
        if not ok:
            all_passed = False
        rcalc_checks.append(
            {
                "sample": label,
                "rgb_w_m2": list(rgb),
                "python_lux": py_lux,
                "rcalc_lux": rcalc_lux,
                "rel_err": rel_err,
                "passed": ok,
            }
        )

    # 2. Live negative control A: deliberately inverted sensor normal must read 0 and fail oracle
    neg_dir = work_dir / "negative_controls"
    neg_dir.mkdir(parents=True, exist_ok=True)
    benchmark.prepare_fixture(neg_dir)
    oct_proc = subprocess.run(
        [oconv_bin, "sky_sun.rad"], cwd=neg_dir, env=rad_env, capture_output=True, check=True, timeout=15
    )
    (neg_dir / "unob.oct").write_bytes(oct_proc.stdout)
    # Flip sensor 0 normal from (0, 0, +1) to (0, 0, -1)
    flipped_pts = "0.000000 0.000000 0.000000 0.000000 0.000000 -1.000000\n"
    rt_flip = subprocess.run(
        [rtrace_bin, *benchmark.RTRACE_DIRECT_ARGS, "unob.oct"],
        cwd=neg_dir,
        env=rad_env,
        input=flipped_pts.encode("utf-8"),
        capture_output=True,
        check=True,
        timeout=15,
    )
    flip_rgb = benchmark.parse_rtrace_irradiance_output(rt_flip.stdout.decode("utf-8"), expected_count=1)
    spec = benchmark.build_benchmark_spec()
    flip_eval = benchmark.evaluate_rtrace_results(flip_rgb, [spec["scene"]["analytical_expectations"]["unobstructed"][0]])
    inverted_normal_caught = (not flip_eval["passed"]) and flip_rgb[0] == (0.0, 0.0, 0.0)
    if not inverted_normal_caught:
        all_passed = False

    # 3. Live negative control B: malformed .rad triggers nonzero oconv exit (fail-closed)
    bad_rad = neg_dir / "malformed.rad"
    bad_rad.write_text("void bogus_modifier broken\n0\n0\n99\n", encoding="utf-8")
    bad_oconv = subprocess.run(
        [oconv_bin, "malformed.rad"], cwd=neg_dir, env=rad_env, capture_output=True, check=False, timeout=15
    )
    malformed_caught = bad_oconv.returncode != 0
    if not malformed_caught:
        all_passed = False

    return {
        "check_id": "rcalc_and_negative_controls",
        "passed": all_passed,
        "rcalc_rgb_to_lux": rcalc_checks,
        "negative_controls": {
            "inverted_sensor_normal_rejected": {
                "passed": inverted_normal_caught,
                "measured_rgb_w_m2": list(flip_rgb[0]),
                "evaluator_passed": flip_eval["passed"],
            },
            "malformed_rad_nonzero_exit": {
                "passed": malformed_caught,
                "oconv_returncode": bad_oconv.returncode,
            },
        },
    }


def calibrate_uniform_diffuse_sky(work_dir: Path) -> dict[str, Any]:
    """Check 3 (Preflight Check A): Analytical uniform diffuse sky E_h = pi * L."""
    from honeybee_radiance.lightsource.sky import UniformSky

    oconv_bin = benchmark._find_binary("oconv")
    rtrace_bin = benchmark._find_binary("rtrace")
    if not oconv_bin or not rtrace_bin:
        raise RuntimeError("Missing required Radiance binaries (oconv, rtrace)")
    rad_env = benchmark.build_radiance_env(oconv_bin)

    u_dir = work_dir / "uniform_sky"
    u_dir.mkdir(parents=True, exist_ok=True)
    # Deterministic ambient sampling parameters for diffuse hemispherical integral
    rtrace_diffuse_args = ("-I+", "-h", "-ab", "1", "-ad", "4096", "-as", "0", "-lw", "1e-5", "-aa", "0")
    up_sensor_pts = b"0.000000 0.000000 0.000000 0.000000 0.000000 1.000000\n"
    down_sensor_pts = b"0.000000 0.000000 0.000000 0.000000 0.000000 -1.000000\n"

    def run_sky_irrad(tag: str, rad_text: str, pts_bytes: bytes) -> float:
        rad_file = u_dir / f"{tag}.rad"
        oct_file = u_dir / f"{tag}.oct"
        rad_file.write_text(rad_text, encoding="utf-8")
        oc = subprocess.run([oconv_bin, rad_file.name], cwd=u_dir, env=rad_env, capture_output=True, check=True, timeout=20)
        oct_file.write_bytes(oc.stdout)
        rt = subprocess.run(
            [rtrace_bin, *rtrace_diffuse_args, oct_file.name],
            cwd=u_dir,
            env=rad_env,
            input=pts_bytes,
            capture_output=True,
            check=True,
            timeout=20,
        )
        rgb = benchmark.parse_rtrace_irradiance_output(rt.stdout.decode("utf-8"), expected_count=1)[0]
        return sum(rgb) / 3.0

    def direct_uniform_rad(radiance_l: float) -> str:
        return (
            f"void glow sky_glow\n0\n0\n4 {radiance_l:.6f} {radiance_l:.6f} {radiance_l:.6f} 0\n"
            "sky_glow source sky\n0\n0\n4 0 0 1 180\n\n"
            "void glow ground_glow\n0\n0\n4 0.000000 0.000000 0.000000 0\n"
            "ground_glow source ground\n0\n0\n4 0 0 -1 180\n"
        )

    l_base = 1.0
    l_scale = 2.5
    analytic_base = math.pi * l_base
    analytic_scaled = math.pi * l_scale

    # 3 clean repeats for direct Radiance L=1.0
    direct_repeats = [run_sky_irrad(f"direct_l1_r{i}", direct_uniform_rad(l_base), up_sensor_pts) for i in range(3)]
    direct_scaled = run_sky_irrad("direct_l25", direct_uniform_rad(l_scale), up_sensor_pts)
    direct_inverted = run_sky_irrad("direct_l1_down", direct_uniform_rad(l_base), down_sensor_pts)

    # 3 clean repeats for Honeybee UniformSky(ground_emittance=0.0)
    hb_rad_text = UniformSky(ground_emittance=0.0).to_radiance()
    hb_repeats = [run_sky_irrad(f"hb_l1_r{i}", hb_rad_text, up_sensor_pts) for i in range(3)]

    direct_mean = sum(direct_repeats) / len(direct_repeats)
    hb_mean = sum(hb_repeats) / len(hb_repeats)
    direct_rel_err = abs(direct_mean - analytic_base) / analytic_base
    hb_vs_direct_rel = abs(hb_mean - direct_mean) / direct_mean
    direct_repeat_spread = (max(direct_repeats) - min(direct_repeats)) / direct_mean
    hb_repeat_spread = (max(hb_repeats) - min(hb_repeats)) / hb_mean
    scale_ratio = direct_scaled / direct_mean
    scale_rel_err = abs(scale_ratio - l_scale) / l_scale

    passed = (
        direct_rel_err <= CALIBRATION_TOLERANCES["uniform_sky_vs_analytic_rel"]
        and hb_vs_direct_rel <= CALIBRATION_TOLERANCES["uniform_sky_hb_vs_direct_rel"]
        and direct_repeat_spread <= CALIBRATION_TOLERANCES["uniform_sky_repeatability_rel"]
        and hb_repeat_spread <= CALIBRATION_TOLERANCES["uniform_sky_repeatability_rel"]
        and scale_rel_err <= CALIBRATION_TOLERANCES["uniform_sky_scaling_rel"]
        and direct_inverted <= benchmark.TOLERANCES["dark_irradiance_abs_w_m2"]
    )
    return {
        "check_id": "uniform_diffuse_sky_preflight_a",
        "passed": passed,
        "rtrace_args": list(rtrace_diffuse_args),
        "radiance_L_w_sr_m2": l_base,
        "analytical_Eh_w_m2": analytic_base,
        "analytical_Eh_lux": benchmark.radiance_rgb_to_photopic_lux(analytic_base, analytic_base, analytic_base),
        "direct_repeats_w_m2": direct_repeats,
        "honeybee_repeats_w_m2": hb_repeats,
        "direct_vs_analytic_rel_err": direct_rel_err,
        "honeybee_vs_direct_rel_err": hb_vs_direct_rel,
        "direct_repeatability_rel": direct_repeat_spread,
        "honeybee_repeatability_rel": hb_repeat_spread,
        "scalar_scaling": {
            "scale_factor": l_scale,
            "expected_w_m2": analytic_scaled,
            "measured_w_m2": direct_scaled,
            "measured_ratio": scale_ratio,
            "ratio_rel_err": scale_rel_err,
        },
        "inverted_normal_dark_w_m2": direct_inverted,
    }


def calibrate_honeybee_vs_direct_parity(work_dir: Path, direct_smoke_report: dict[str, Any]) -> dict[str, Any]:
    """Check 4: Equivalent Honeybee-generated 5-sensor scene vs Direct Radiance."""
    import honeybee_radiance.config as hb_rad_cfg
    from honeybee.model import Model
    from honeybee.shade import Shade
    from honeybee_radiance.modifier.material import Plastic
    from honeybee_radiance.sensorgrid import Sensor, SensorGrid
    from honeybee_radiance.writer import model_to_rad
    from honeybee_radiance_command.oconv import Oconv
    from honeybee_radiance_command.options.rtrace import RtraceOptions
    from honeybee_radiance_command.rtrace import Rtrace
    from ladybug_geometry.geometry3d import Face3D, Point3D

    oconv_bin = benchmark._find_binary("oconv")
    if not oconv_bin:
        raise RuntimeError("oconv binary not found")
    rad_bin_dir = Path(oconv_bin).resolve().parent
    rad_root = rad_bin_dir.parent
    hb_rad_cfg.folders.radiance_path = str(rad_root)
    rad_env = benchmark.build_radiance_env(oconv_bin)

    hb_dir = work_dir / "honeybee_parity"
    hb_dir.mkdir(parents=True, exist_ok=True)

    spec = benchmark.build_benchmark_spec()
    sun_vec = tuple(spec["scene"]["solar_source"]["sun_vector_model"])
    sky_path = hb_dir / "sky_sun.rad"
    sky_path.write_text(
        benchmark.render_sky_sun_rad(
            sun_vec,
            spec["scene"]["solar_source"]["dni_w_m2"],
            spec["scene"]["solar_source"]["angular_diameter_deg"],
        ),
        encoding="utf-8",
    )

    # Build Honeybee SensorGrid from canonical benchmark_spec sensors
    hb_sensors = [
        Sensor(pos=tuple(s["position_m"]), dir=tuple(s["normal"]))
        for s in spec["scene"]["sensors"]
    ]
    grid = SensorGrid("lw_m2_benchmark_grid", hb_sensors)
    pts_path = Path(grid.to_file(str(hb_dir), file_name="hb_sensors.pts"))

    # Build Honeybee Model + opaque_black Plastic + Shade blockers from canonical vertices
    mat_spec = spec["scene"]["material"]
    opaque_black = Plastic(
        mat_spec["modifier_id"],
        mat_spec["rgb_reflectance"][0],
        mat_spec["rgb_reflectance"][1],
        mat_spec["rgb_reflectance"][2],
        mat_spec["specularity"],
        mat_spec["roughness"],
    )
    shades: list[Shade] = []
    for blk in spec["scene"]["blockers"]:
        pts3d = [Point3D(*v) for v in blk["vertices_m"]]
        sh = Shade(blk["blocker_id"], Face3D(pts3d))
        sh.properties.radiance.modifier = opaque_black
        shades.append(sh)

    model = Model("lw_m2_parity_model", orphaned_shades=shades, units="Meters")
    model.properties.radiance.add_sensor_grid(grid)

    # Export Honeybee model geometry & modifiers via upstream model_to_rad()
    model_str, modifier_str = model_to_rad(model)
    hb_mod_path = hb_dir / "hb_modifiers.rad"
    hb_mod_path.write_text(modifier_str.strip() + "\n", encoding="utf-8")
    hb_geom_path = hb_dir / "hb_obstruction.rad"
    hb_geom_path.write_text(model_str.strip() + "\n", encoding="utf-8")

    # Configure honeybee_radiance_command Oconv & Rtrace with identical flags
    rtrace_opts = RtraceOptions()
    rtrace_opts.I = True
    rtrace_opts.h = True
    rtrace_opts.ab = 0
    rtrace_opts.dc = 1
    rtrace_opts.dt = 0
    rtrace_opts.dj = 0

    def run_hb_case(case_name: str, inputs: list[str], expectations: list[dict[str, Any]]) -> dict[str, Any]:
        oct_file = hb_dir / f"hb_{case_name}.oct"
        out_file = hb_dir / f"hb_{case_name}.res"

        oc_cmd = Oconv(inputs=inputs, output=str(oct_file))
        oc_tokens = oc_cmd.to_radiance().split()
        # Replace bare binary name with explicit absolute binary (no shell=True)
        oc_exe = str(rad_bin_dir / oc_tokens[0])
        oc_args = [tok for tok in oc_tokens[1:] if tok != ">"]
        # honeybee_radiance_command emits `oconv <inputs> > <output>` when output is set; handle cleanly
        if ">" in oc_tokens:
            gt_idx = oc_tokens.index(">")
            oc_in_args = oc_tokens[1:gt_idx]
        else:
            oc_in_args = oc_args
        oc_proc = subprocess.run(
            [oc_exe, *oc_in_args], cwd=hb_dir, env=rad_env, capture_output=True, check=False, timeout=30
        )
        if oc_proc.returncode != 0:
            raise RuntimeError(f"Honeybee oconv failed ({case_name}): {oc_proc.stderr.decode('utf-8', 'replace')}")
        oct_file.write_bytes(oc_proc.stdout)

        rt_cmd = Rtrace(options=rtrace_opts, octree=str(oct_file), sensors=str(pts_path), output=str(out_file))
        rt_str = rt_cmd.to_radiance()
        # Parse flags generated by honeybee_radiance_command and execute without shell expansion
        rt_tokens = rt_str.split()
        rt_exe = str(rad_bin_dir / rt_tokens[0])
        # Extract option tokens up to octree path
        rt_flags: list[str] = []
        for tok in rt_tokens[1:]:
            if tok == str(oct_file) or tok in ("<", ">"):
                break
            rt_flags.append(tok)
        rt_proc = subprocess.run(
            [rt_exe, *rt_flags, str(oct_file)],
            cwd=hb_dir,
            env=rad_env,
            input=pts_path.read_bytes(),
            capture_output=True,
            check=False,
            timeout=30,
        )
        if rt_proc.returncode != 0:
            raise RuntimeError(f"Honeybee rtrace failed ({case_name}): {rt_proc.stderr.decode('utf-8', 'replace')}")
        out_file.write_bytes(rt_proc.stdout)

        measured = benchmark.parse_rtrace_irradiance_output(
            rt_proc.stdout.decode("utf-8", "replace"), expected_count=len(expectations)
        )
        evaluation = benchmark.evaluate_rtrace_results(measured, expectations)
        return {
            "case_name": case_name,
            "honeybee_oconv_command": oc_cmd.to_radiance(),
            "honeybee_rtrace_command": rt_str,
            "octree_sha256": _sha256_file(oct_file),
            "evaluation": evaluation,
        }

    hb_unob = run_hb_case(
        "unobstructed",
        [str(sky_path)],
        spec["scene"]["analytical_expectations"]["unobstructed"],
    )
    hb_ob = run_hb_case(
        "obstructed",
        [str(sky_path), str(hb_mod_path), str(hb_geom_path)],
        spec["scene"]["analytical_expectations"]["obstructed"],
    )

    # Compare per-sensor Honeybee vs Direct Radiance
    parity_cases: dict[str, Any] = {}
    all_passed = hb_unob["evaluation"]["passed"] and hb_ob["evaluation"]["passed"]
    for cname, hb_case in (("unobstructed", hb_unob), ("obstructed", hb_ob)):
        direct_checks = direct_smoke_report["cases"][cname]["evaluation"]["sensor_checks"]
        hb_checks = hb_case["evaluation"]["sensor_checks"]
        comparisons: list[dict[str, Any]] = []
        case_ok = True
        for dc, hc in zip(direct_checks, hb_checks):
            d_lux = dc["measured_illuminance_lux"]
            h_lux = hc["measured_illuminance_lux"]
            abs_diff_lux = abs(h_lux - d_lux)
            if d_lux > 0.0:
                rel_diff = abs_diff_lux / d_lux
                ok = rel_diff <= CALIBRATION_TOLERANCES["honeybee_parity_lit_rel"]
            else:
                rel_diff = 0.0
                ok = abs_diff_lux <= CALIBRATION_TOLERANCES["honeybee_parity_dark_abs_lux"]
            if not ok:
                case_ok = False
                all_passed = False
            comparisons.append(
                {
                    "sensor_id": dc["sensor_id"],
                    "direct_radiance_lux": d_lux,
                    "honeybee_radiance_lux": h_lux,
                    "abs_diff_lux": abs_diff_lux,
                    "rel_diff": rel_diff,
                    "passed": ok,
                }
            )
        parity_cases[cname] = {
            "passed": case_ok,
            "comparisons": comparisons,
            "honeybee_octree_sha256": hb_case["octree_sha256"],
        }

    return {
        "check_id": "honeybee_vs_direct_radiance_parity",
        "passed": all_passed,
        "honeybee_detected_radiance_version": hb_rad_cfg.folders.radiance_version_str.strip()
        if hb_rad_cfg.folders.radiance_version_str
        else None,
        "exported_hashes": {
            "hb_modifiers.rad": _sha256_file(hb_mod_path),
            "hb_obstruction.rad": _sha256_file(hb_geom_path),
            "hb_sensors.pts": _sha256_file(pts_path),
        },
        "cases": parity_cases,
    }


def run_full_calibration(out_dir: Path) -> dict[str, Any]:
    """Run the entire M2 scientific calibration suite and write calibration_report.json."""
    t0 = time.monotonic()
    out_dir.mkdir(parents=True, exist_ok=True)
    probe = benchmark.probe_environment()
    if not probe["radiance_ready_for_direct_smoke"] or not probe["honeybee_ready"]:
        raise RuntimeError(
            "Optical runtime not ready. Source ~/.config/invention-lab/env and run with $LAB_OPTICS_PYTHON."
        )

    direct_smoke = benchmark.run_smoke(out_dir / "direct_radiance_smoke")
    solar_check = calibrate_ladybug_solar()
    rcalc_neg_check = calibrate_rcalc_and_negative_controls(out_dir)
    uniform_sky_check = calibrate_uniform_diffuse_sky(out_dir)
    hb_parity_check = calibrate_honeybee_vs_direct_parity(out_dir, direct_smoke)

    all_passed = (
        direct_smoke["status"] == "PASS"
        and solar_check["passed"]
        and rcalc_neg_check["passed"]
        and uniform_sky_check["passed"]
        and hb_parity_check["passed"]
    )
    elapsed_sec = round(time.monotonic() - t0, 3)

    report = {
        "calibration_id": CALIBRATION_ID,
        "status": "PASS" if all_passed else "FAIL",
        "elapsed_sec": elapsed_sec,
        "radiance_version": direct_smoke.get("radiance_version"),
        "probe": probe,
        "tolerances": dict(CALIBRATION_TOLERANCES),
        "checks": {
            "ladybug_solar": solar_check,
            "direct_radiance_5sensor": direct_smoke,
            "rcalc_and_negative_controls": rcalc_neg_check,
            "uniform_diffuse_sky": uniform_sky_check,
            "honeybee_vs_direct_parity": hb_parity_check,
        },
    }
    (out_dir / "calibration_report.json").write_text(
        json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run M2 optical calibration suite (Ladybug + Honeybee + Radiance).")
    parser.add_argument("--out", type=Path, required=True, help="Output scratch directory for calibration artifacts.")
    args = parser.parse_args(argv)
    report = run_full_calibration(args.out)
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0 if report["status"] == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
