#!/usr/bin/env python3
"""M2 Optical Benchmark Preparation — Living Room Daylight Laboratory.

Standard-library-only analytical reference, Radiance direct-irradiance fixture
generator, RGB-to-photopic-lux converter, read-only toolchain probe, and
optional bounded Radiance smoke runner.

References:
- Roadmap PR #32 (Living Window environmental science roadmap)
- Issues #37 and #38 (M2 daylight benchmark & provisioning track)
- Issue #53 (separate recovery of M2 preflight plan via local UI)

This module prepares deterministic benchmark fixtures and analytical controls
for future identical Radiance vs. Honeybee comparison. It does NOT install
packages, alter global state, or fabricate simulation results.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import math
import os
import platform
import shutil
import subprocess
import sys
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

BENCHMARK_ID = "LW-M2-OPTICAL-BENCHMARK-001"
SCHEMA_VERSION = 1

# Radiance white-light luminous efficacy and CIE-based RGB photopic weights
# (Radiance color.h: bright(col) = 0.265*R + 0.670*G + 0.065*B; 179 lm/W).
RADIANCE_WHITE_EFFICACY_LM_PER_W = 179.0
RADIANCE_RGB_PHOTOPIC_WEIGHTS = (0.265, 0.670, 0.065)

# Analytical direct-irradiance default fixture parameters
DEFAULT_DNI_W_M2 = 800.0
DEFAULT_SOLAR_ANGULAR_DIAMETER_DEG = 0.533
DEFAULT_SUN_ALTITUDE_DEG = 45.0
DEFAULT_SUN_AZIMUTH_DEG = 180.0  # Due South (0=N, 90=E, 180=S, 270=W)
DEFAULT_NORTH_DEG = 0.0  # Ladybug/Honeybee CCW angle from model +Y to true North

# Predeclared verification tolerances (declared before execution; do not silently relax)
TOLERANCES: dict[str, float] = {
    "unit_vector_norm_abs": 1e-9,
    "known_direction_angle_deg": 1e-6,
    "solar_ephemeris_angle_deg": 0.5,
    "lit_irradiance_rel": 0.005,  # 0.5% relative error on lit direct sensors
    "lit_illuminance_rel": 0.005,  # 0.5% relative error on photopic lux
    "dark_irradiance_abs_w_m2": 1e-3,  # absolute ceiling on occluded/backfacing W/m^2
    "dark_illuminance_abs_lux": 0.2,  # absolute ceiling on occluded/backfacing lux
    "future_honeybee_parity_lit_rel": 0.01,  # 1.0% predeclared M2 Radiance-vs-Honeybee gate
    "future_honeybee_parity_dark_abs_lux": 1.0,
}

RADIANCE_REQUIRED_BINARIES = ("oconv", "rtrace")
RADIANCE_OPTIONAL_BINARIES = ("gensky", "gendaylit", "rpict", "rcalc", "rfluxmtx")
LBT_REQUIRED_PYTHON_PACKAGES = ("ladybug", "honeybee", "honeybee_radiance", "honeybee_radiance_command")
LBT_OPTIONAL_PYTHON_PACKAGES = ("lbt_recipes",)
LBT_PYTHON_PACKAGES = LBT_REQUIRED_PYTHON_PACKAGES + LBT_OPTIONAL_PYTHON_PACKAGES
RADIANCE_COMMON_DIRS = (
    "/usr/local/radiance/bin",
    "/opt/radiance/bin",
    "/opt/homebrew/bin",
    "/Applications/radiance/bin",
)

RTRACE_DIRECT_ARGS = ("-I+", "-h", "-ab", "0", "-dc", "1", "-dt", "0", "-dj", "0")


@dataclass(frozen=True)
class SensorSpec:
    sensor_id: str
    position_m: tuple[float, float, float]
    normal: tuple[float, float, float]
    expected_occluded_in_obstructed_scene: bool
    role: str


@dataclass(frozen=True)
class BlockerSpec:
    blocker_id: str
    vertices_m: tuple[
        tuple[float, float, float],
        tuple[float, float, float],
        tuple[float, float, float],
        tuple[float, float, float],
    ]
    plane_axis: str  # "z" or "y"
    plane_value_m: float
    u_bounds_m: tuple[float, float]
    v_bounds_m: tuple[float, float]
    description: str


def _validate_finite(name: str, value: float) -> float:
    if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value):
        raise ValueError(f"{name} must be a finite number, got {value!r}")
    return float(value)


def normalize_vector(vec: tuple[float, float, float]) -> tuple[float, float, float]:
    x, y, z = (_validate_finite("x", vec[0]), _validate_finite("y", vec[1]), _validate_finite("z", vec[2]))
    mag = math.sqrt(x * x + y * y + z * z)
    if mag <= 0.0:
        raise ValueError("Cannot normalize zero-length vector")
    return (x / mag, y / mag, z / mag)


def dot(a: tuple[float, float, float], b: tuple[float, float, float]) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def angle_between_deg(a: tuple[float, float, float], b: tuple[float, float, float]) -> float:
    ua = normalize_vector(a)
    ub = normalize_vector(b)
    cos_val = max(-1.0, min(1.0, dot(ua, ub)))
    return math.degrees(math.acos(cos_val))


def solar_vector_enu(altitude_deg: float, azimuth_deg: float) -> tuple[float, float, float]:
    """Return unit vector toward the sun in world ENU (+X=East, +Y=North, +Z=Up).

    Conventions:
    - altitude_deg in [-90, 90]: elevation above horizon.
    - azimuth_deg: clockwise from true North (0=N, 90=E, 180=S, 270=W),
      matching Ladybug Sun.azimuth and ISO/NREL solar azimuth.
    """
    alt_deg = _validate_finite("altitude_deg", altitude_deg)
    az_deg = _validate_finite("azimuth_deg", azimuth_deg)
    if not (-90.0 <= alt_deg <= 90.0):
        raise ValueError(f"altitude_deg must be in [-90, 90], got {alt_deg}")
    alt = math.radians(alt_deg)
    az = math.radians(az_deg % 360.0)
    cos_alt = math.cos(alt)
    return (cos_alt * math.sin(az), cos_alt * math.cos(az), math.sin(alt))


def enu_to_model_vector(
    enu_vec: tuple[float, float, float], north_deg: float = 0.0
) -> tuple[float, float, float]:
    """Map a world ENU vector into model coordinates using Ladybug/Honeybee north_deg.

    Convention:
    - Model frame is right-handed (+X width/East at north=0, +Y indoors/North at
      north=0, +Z Up), matching LW-SHADE-002 (scaled from mm to m) and Radiance.
    - north_deg is the counter-clockwise angle from model +Y to true North
      (Ladybug/Honeybee north_angle):
        true North in model = (-sin(north_deg), cos(north_deg), 0)
        true East  in model = ( cos(north_deg), sin(north_deg), 0)
      Example: north_deg = +90 puts true North at -X and true South at +X.
    """
    e, n, u = (_validate_finite("e", enu_vec[0]), _validate_finite("n", enu_vec[1]), _validate_finite("u", enu_vec[2]))
    th = math.radians(_validate_finite("north_deg", north_deg))
    cos_th = math.cos(th)
    sin_th = math.sin(th)
    return (e * cos_th - n * sin_th, e * sin_th + n * cos_th, u)


def solar_vector_model(
    altitude_deg: float, azimuth_deg: float, north_deg: float = 0.0
) -> tuple[float, float, float]:
    """Return unit vector toward the sun in model coordinates."""
    return enu_to_model_vector(solar_vector_enu(altitude_deg, azimuth_deg), north_deg=north_deg)


def to_gensky_geo_args(
    latitude_deg: float, longitude_deg: float, utc_offset_hours: float
) -> dict[str, Any]:
    """Convert ISO/Ladybug East-positive geo coordinates to Radiance gensky flags.

    CRITICAL SIGN DIFFERENCE:
    - ISO 6709 / Ladybug Location: East longitude and UTC offset are POSITIVE,
      West longitude and UTC offset are NEGATIVE (e.g., San Francisco:
      lat=+37.7749, lon=-122.4194, utc_offset=-8 -> standard meridian -120).
    - Radiance gensky (-a lat -o lon -m mer): West longitude and West standard
      meridian are POSITIVE (San Francisco: -a 37.7749 -o 122.4194 -m 120).
    """
    lat = _validate_finite("latitude_deg", latitude_deg)
    lon = _validate_finite("longitude_deg", longitude_deg)
    tz = _validate_finite("utc_offset_hours", utc_offset_hours)
    if not (-90.0 <= lat <= 90.0):
        raise ValueError(f"latitude_deg must be in [-90, 90], got {lat}")
    if not (-180.0 <= lon <= 180.0):
        raise ValueError(f"longitude_deg must be in [-180, 180], got {lon}")
    if not (-12.0 <= tz <= 14.0):
        raise ValueError(f"utc_offset_hours must be in [-12, 14], got {tz}")

    standard_meridian_east_deg = 15.0 * tz
    gensky_o_west = -lon
    gensky_m_west = -standard_meridian_east_deg
    return {
        "iso_ladybug": {
            "latitude_deg": lat,
            "longitude_east_deg": lon,
            "utc_offset_hours": tz,
            "standard_meridian_east_deg": standard_meridian_east_deg,
        },
        "radiance_gensky": {
            "a_lat_north_deg": lat,
            "o_lon_west_deg": gensky_o_west,
            "m_meridian_west_deg": gensky_m_west,
            "cli_flags": ["-a", f"{lat:.4f}", "-o", f"{gensky_o_west:.4f}", "-m", f"{gensky_m_west:.4f}"],
        },
    }


def solar_position_spencer(
    latitude_deg: float,
    longitude_deg: float,
    utc_offset_hours: float,
    day_of_year: int,
    local_clock_hour: float,
    north_deg: float = 0.0,
) -> dict[str, Any]:
    """Analytical Spencer (1971) solar position reference for timezone/north checks.

    Intended as a transparent stdlib reference to verify sign conventions
    (timezone meridian, East/West longitude, north rotation). M2 production
    simulations will compare against Ladybug Sunpath / Radiance gensky directly.
    """
    lat = _validate_finite("latitude_deg", latitude_deg)
    lon = _validate_finite("longitude_deg", longitude_deg)
    tz = _validate_finite("utc_offset_hours", utc_offset_hours)
    hour = _validate_finite("local_clock_hour", local_clock_hour)
    north = _validate_finite("north_deg", north_deg)
    if not isinstance(day_of_year, int) or isinstance(day_of_year, bool) or not (1 <= day_of_year <= 366):
        raise ValueError(f"day_of_year must be an int in [1, 366], got {day_of_year!r}")
    if not (0.0 <= hour <= 24.0):
        raise ValueError(f"local_clock_hour must be in [0, 24], got {hour}")
    if not (-90.0 <= lat <= 90.0) or not (-180.0 <= lon <= 180.0) or not (-12.0 <= tz <= 14.0):
        raise ValueError("Geographic coordinates or UTC offset out of range")

    gamma = 2.0 * math.pi * (day_of_year - 1 + (hour - 12.0) / 24.0) / 365.0
    eot_min = 229.18 * (
        0.000075
        + 0.001868 * math.cos(gamma)
        - 0.032077 * math.sin(gamma)
        - 0.014615 * math.cos(2.0 * gamma)
        - 0.040849 * math.sin(2.0 * gamma)
    )
    decl_rad = (
        0.006918
        - 0.399912 * math.cos(gamma)
        + 0.070257 * math.sin(gamma)
        - 0.006758 * math.cos(2.0 * gamma)
        + 0.000907 * math.sin(2.0 * gamma)
        - 0.002697 * math.cos(3.0 * gamma)
        + 0.001480 * math.sin(3.0 * gamma)
    )

    std_meridian_east_deg = 15.0 * tz
    time_offset_min = eot_min + 4.0 * (lon - std_meridian_east_deg)
    true_solar_time_hours = hour + time_offset_min / 60.0
    hour_angle_deg = 15.0 * (true_solar_time_hours - 12.0)

    lat_rad = math.radians(lat)
    ha_rad = math.radians(hour_angle_deg)

    e = -math.cos(decl_rad) * math.sin(ha_rad)
    n = math.sin(decl_rad) * math.cos(lat_rad) - math.cos(decl_rad) * math.sin(lat_rad) * math.cos(ha_rad)
    u = max(-1.0, min(1.0, math.sin(lat_rad) * math.sin(decl_rad) + math.cos(lat_rad) * math.cos(decl_rad) * math.cos(ha_rad)))

    altitude_deg = math.degrees(math.asin(u))
    azimuth_deg = math.degrees(math.atan2(e, n)) % 360.0
    enu_vec = (e, n, u)
    model_vec = enu_to_model_vector(enu_vec, north_deg=north)
    return {
        "inputs": {
            "latitude_deg": lat,
            "longitude_east_deg": lon,
            "utc_offset_hours": tz,
            "day_of_year": day_of_year,
            "local_clock_hour": hour,
            "north_deg": north,
        },
        "equation_of_time_min": eot_min,
        "declination_deg": math.degrees(decl_rad),
        "true_solar_time_hours": true_solar_time_hours,
        "hour_angle_deg": hour_angle_deg,
        "altitude_deg": altitude_deg,
        "azimuth_deg": azimuth_deg,
        "sun_vector_enu": list(enu_vec),
        "sun_vector_model": list(model_vec),
        "gensky_geo": to_gensky_geo_args(lat, lon, tz),
    }


def solar_disk_solid_angle_sr(angular_diameter_deg: float = DEFAULT_SOLAR_ANGULAR_DIAMETER_DEG) -> float:
    """Exact spherical-cap solid angle Omega = 2*pi*(1 - cos(diameter/2)) in sr."""
    diam = _validate_finite("angular_diameter_deg", angular_diameter_deg)
    if not (0.0 < diam < 180.0):
        raise ValueError(f"angular_diameter_deg must be in (0, 180), got {diam}")
    half_angle_rad = math.radians(diam / 2.0)
    return 2.0 * math.pi * (1.0 - math.cos(half_angle_rad))


def solar_radiance_from_dni(
    dni_w_m2: float = DEFAULT_DNI_W_M2,
    angular_diameter_deg: float = DEFAULT_SOLAR_ANGULAR_DIAMETER_DEG,
) -> float:
    """Convert Direct Normal Irradiance (W/m^2) to uniform disk radiance (W/(sr*m^2))."""
    dni = _validate_finite("dni_w_m2", dni_w_m2)
    if dni < 0.0:
        raise ValueError(f"dni_w_m2 must be >= 0, got {dni}")
    return dni / solar_disk_solid_angle_sr(angular_diameter_deg)


def radiance_rgb_to_photopic_lux(r_w_m2: float, g_w_m2: float, b_w_m2: float) -> float:
    """Convert Radiance RGB irradiance (W/m^2) to photopic illuminance (lux).

    Formula: E_lux = 179.0 * (0.265 * R + 0.670 * G + 0.065 * B)
    """
    r = _validate_finite("r_w_m2", r_w_m2)
    g = _validate_finite("g_w_m2", g_w_m2)
    b = _validate_finite("b_w_m2", b_w_m2)
    if r < 0.0 or g < 0.0 or b < 0.0:
        raise ValueError(f"Radiance RGB irradiance channels must be >= 0, got ({r}, {g}, {b})")
    wr, wg, wb = RADIANCE_RGB_PHOTOPIC_WEIGHTS
    return RADIANCE_WHITE_EFFICACY_LM_PER_W * (wr * r + wg * g + wb * b)


def default_sensors() -> tuple[SensorSpec, ...]:
    """Deterministic 5-sensor benchmark grid covering lit, occluded, and back-facing controls."""
    return (
        SensorSpec(
            sensor_id="horiz_unobstructed",
            position_m=(0.0, 0.0, 0.0),
            normal=(0.0, 0.0, 1.0),
            expected_occluded_in_obstructed_scene=False,
            role="Horizontal upward sensor, always unobstructed (analytical cosine control)",
        ),
        SensorSpec(
            sensor_id="facade_south_unobstructed",
            position_m=(0.0, 0.0, 0.5),
            normal=(0.0, -1.0, 0.0),
            expected_occluded_in_obstructed_scene=False,
            role="Vertical South-facing (-Y exterior) facade sensor, always unobstructed",
        ),
        SensorSpec(
            sensor_id="facade_north_backfacing",
            position_m=(0.0, 0.0, 0.5),
            normal=(0.0, 1.0, 0.0),
            expected_occluded_in_obstructed_scene=False,
            role="Vertical North-facing (+Y) sensor, anti-solar hemisphere control (always 0)",
        ),
        SensorSpec(
            sensor_id="horiz_occluded_control",
            position_m=(5.0, 0.0, 0.0),
            normal=(0.0, 0.0, 1.0),
            expected_occluded_in_obstructed_scene=True,
            role="Horizontal sensor lit in unobstructed scene, fully shadowed by canopy_blocker",
        ),
        SensorSpec(
            sensor_id="facade_south_occluded_control",
            position_m=(5.0, 0.0, 0.5),
            normal=(0.0, -1.0, 0.0),
            expected_occluded_in_obstructed_scene=True,
            role="South facade sensor lit in unobstructed scene, fully shadowed by facade_baffle_blocker",
        ),
    )


def default_blockers() -> tuple[BlockerSpec, ...]:
    """Zero-reflectance opaque rectangular blockers at X in [4.0, 6.0] m."""
    return (
        BlockerSpec(
            blocker_id="canopy_blocker",
            vertices_m=(
                (4.0, -2.0, 1.0),
                (6.0, -2.0, 1.0),
                (6.0, 0.0, 1.0),
                (4.0, 0.0, 1.0),
            ),
            plane_axis="z",
            plane_value_m=1.0,
            u_bounds_m=(4.0, 6.0),  # X
            v_bounds_m=(-2.0, 0.0),  # Y
            description="Horizontal opaque black canopy at Z=1.0 m blocking ray from (5, 0, 0) at (5, -1, 1)",
        ),
        BlockerSpec(
            blocker_id="facade_baffle_blocker",
            vertices_m=(
                (4.0, -1.0, 0.5),
                (6.0, -1.0, 0.5),
                (6.0, -1.0, 2.5),
                (4.0, -1.0, 2.5),
            ),
            plane_axis="y",
            plane_value_m=-1.0,
            u_bounds_m=(4.0, 6.0),  # X
            v_bounds_m=(0.5, 2.5),  # Z
            description="Vertical opaque black baffle at Y=-1.0 m blocking ray from (5, 0, 0.5) at (5, -1, 1.5)",
        ),
    )


def ray_hits_blocker(
    origin: tuple[float, float, float],
    direction: tuple[float, float, float],
    blocker: BlockerSpec,
) -> tuple[bool, float | None, float]:
    """Analytical ray-rectangle intersection; returns (hit, t, min_edge_margin_m)."""
    ox, oy, oz = origin
    dx, dy, dz = direction
    if blocker.plane_axis == "z":
        if abs(dz) < 1e-12:
            return (False, None, float("-inf"))
        t = (blocker.plane_value_m - oz) / dz
        if t <= 0.0:
            return (False, None, float("-inf"))
        u_hit = ox + t * dx
        v_hit = oy + t * dy
    elif blocker.plane_axis == "y":
        if abs(dy) < 1e-12:
            return (False, None, float("-inf"))
        t = (blocker.plane_value_m - oy) / dy
        if t <= 0.0:
            return (False, None, float("-inf"))
        u_hit = ox + t * dx
        v_hit = oz + t * dz
    else:
        raise ValueError(f"Unsupported plane_axis: {blocker.plane_axis}")

    u_min, u_max = blocker.u_bounds_m
    v_min, v_max = blocker.v_bounds_m
    margin = min(u_hit - u_min, u_max - u_hit, v_hit - v_min, v_max - v_hit)
    return (margin >= 0.0, t, margin)


def analytical_direct_expectation(
    sensor: SensorSpec,
    sun_vec_model: tuple[float, float, float],
    dni_w_m2: float = DEFAULT_DNI_W_M2,
    blockers: tuple[BlockerSpec, ...] = (),
) -> dict[str, Any]:
    """Compute exact analytical direct irradiance (W/m^2) and illuminance (lux)."""
    sun_u = normalize_vector(sun_vec_model)
    norm_u = normalize_vector(sensor.normal)
    cos_inc = dot(sun_u, norm_u)
    occluded_by: list[str] = []
    for blk in blockers:
        hit, _, _ = ray_hits_blocker(sensor.position_m, sun_u, blk)
        if hit:
            occluded_by.append(blk.blocker_id)
    if cos_inc <= 0.0 or occluded_by:
        irrad = 0.0
    else:
        irrad = dni_w_m2 * cos_inc
    lux = radiance_rgb_to_photopic_lux(irrad, irrad, irrad)
    return {
        "sensor_id": sensor.sensor_id,
        "cosine_incidence": cos_inc,
        "occluded_by": occluded_by,
        "expected_irradiance_rgb_w_m2": [irrad, irrad, irrad],
        "expected_irradiance_w_m2": irrad,
        "expected_illuminance_lux": lux,
    }


def render_sky_sun_rad(
    sun_vec_model: tuple[float, float, float],
    dni_w_m2: float = DEFAULT_DNI_W_M2,
    angular_diameter_deg: float = DEFAULT_SOLAR_ANGULAR_DIAMETER_DEG,
) -> str:
    """Emit minimal deterministic Radiance .rad file for a known-direction sun."""
    sx, sy, sz = normalize_vector(sun_vec_model)
    omega = solar_disk_solid_angle_sr(angular_diameter_deg)
    rad_val = solar_radiance_from_dni(dni_w_m2, angular_diameter_deg)
    return (
        f"# {BENCHMARK_ID} — Analytical direct-only solar source\n"
        f"# Units: meters | Right-handed (+X East, +Y North/Indoors, +Z Up at north_deg=0)\n"
        f"# DNI = {dni_w_m2:.6f} W/m^2 | angular_diameter = {angular_diameter_deg:.6f} deg\n"
        f"# Omega = {omega:.10e} sr | Radiance L = {rad_val:.6f} W/(sr*m^2)\n\n"
        "void light solar_light\n"
        "0\n"
        "0\n"
        f"3 {rad_val:.6f} {rad_val:.6f} {rad_val:.6f}\n\n"
        "solar_light source sun\n"
        "0\n"
        "0\n"
        f"4 {sx:.8f} {sy:.8f} {sz:.8f} {angular_diameter_deg:.6f}\n"
    )


def render_obstruction_rad(blockers: tuple[BlockerSpec, ...]) -> str:
    """Emit minimal opaque black Radiance .rad geometry for obstruction controls."""
    lines = [
        f"# {BENCHMARK_ID} — Opaque zero-reflectance obstruction control geometry",
        "# Units: meters | Right-handed model frame",
        "",
        "void plastic opaque_black",
        "0",
        "0",
        "5 0.0 0.0 0.0 0.0 0.0",
        "",
    ]
    for blk in blockers:
        lines.append(f"# {blk.description}")
        lines.append(f"opaque_black polygon {blk.blocker_id}")
        lines.append("0")
        lines.append("0")
        lines.append(str(len(blk.vertices_m) * 3))
        for vx, vy, vz in blk.vertices_m:
            lines.append(f"    {vx:.6f} {vy:.6f} {vz:.6f}")
        lines.append("")
    return "\n".join(lines)


def render_sensors_pts(sensors: tuple[SensorSpec, ...]) -> str:
    """Emit Radiance rtrace -I .pts file (px py pz nx ny nz per line)."""
    lines = []
    for s in sensors:
        px, py, pz = s.position_m
        nx, ny, nz = normalize_vector(s.normal)
        lines.append(f"{px:.6f} {py:.6f} {pz:.6f} {nx:.6f} {ny:.6f} {nz:.6f}")
    return "\n".join(lines) + "\n"


def parse_rtrace_irradiance_output(stdout_text: str, expected_count: int) -> list[tuple[float, float, float]]:
    """Parse ASCII RGB rows from `rtrace -I+ -h` and fail closed on anomalies."""
    rows: list[tuple[float, float, float]] = []
    for line_no, raw in enumerate(stdout_text.splitlines(), start=1):
        stripped = raw.strip()
        if not stripped:
            continue
        parts = stripped.split()
        if len(parts) != 3:
            raise ValueError(f"rtrace line {line_no} expected 3 RGB floats, got {len(parts)}: {raw!r}")
        rgb = tuple(_validate_finite(f"rtrace[{line_no}][{i}]", float(tok)) for i, tok in enumerate(parts))
        if any(v < 0.0 for v in rgb):
            raise ValueError(f"rtrace line {line_no} contains negative irradiance: {rgb}")
        rows.append(rgb)  # type: ignore[arg-type]
    if len(rows) != expected_count:
        raise ValueError(f"Expected {expected_count} rtrace sensor rows, got {len(rows)}")
    return rows


def evaluate_rtrace_results(
    measured_rgb: list[tuple[float, float, float]],
    expectations: list[dict[str, Any]],
    tolerances: dict[str, float] | None = None,
) -> dict[str, Any]:
    """Compare measured rtrace RGB irradiance against analytical expectations."""
    tols = tolerances or TOLERANCES
    if len(measured_rgb) != len(expectations):
        raise ValueError(f"Row count mismatch: {len(measured_rgb)} measured vs {len(expectations)} expected")

    sensor_checks: list[dict[str, Any]] = []
    all_passed = True
    for rgb, exp in zip(measured_rgb, expectations):
        meas_lux = radiance_rgb_to_photopic_lux(*rgb)
        exp_irrad = float(exp["expected_irradiance_w_m2"])
        exp_lux = float(exp["expected_illuminance_lux"])
        meas_irrad_mean = sum(rgb) / 3.0
        max_channel_diff = max(abs(c - exp_irrad) for c in rgb)

        if exp_irrad > 0.0:
            irrad_rel_err = max_channel_diff / exp_irrad
            lux_rel_err = abs(meas_lux - exp_lux) / exp_lux
            passed = (irrad_rel_err <= tols["lit_irradiance_rel"]) and (
                lux_rel_err <= tols["lit_illuminance_rel"]
            )
            error_metric = {
                "mode": "relative",
                "irradiance_max_channel_rel_err": irrad_rel_err,
                "illuminance_rel_err": lux_rel_err,
            }
        else:
            lux_abs_err = abs(meas_lux - exp_lux)
            passed = (max_channel_diff <= tols["dark_irradiance_abs_w_m2"]) and (
                lux_abs_err <= tols["dark_illuminance_abs_lux"]
            )
            error_metric = {
                "mode": "absolute",
                "irradiance_max_channel_abs_err_w_m2": max_channel_diff,
                "illuminance_abs_err_lux": lux_abs_err,
            }

        if not passed:
            all_passed = False
        sensor_checks.append(
            {
                "sensor_id": exp["sensor_id"],
                "passed": passed,
                "measured_irradiance_rgb_w_m2": list(rgb),
                "measured_irradiance_mean_w_m2": meas_irrad_mean,
                "expected_irradiance_w_m2": exp_irrad,
                "measured_illuminance_lux": meas_lux,
                "expected_illuminance_lux": exp_lux,
                "error": error_metric,
            }
        )

    return {"passed": all_passed, "sensor_checks": sensor_checks}


def build_benchmark_spec() -> dict[str, Any]:
    """Assemble the complete canonical benchmark specification for Radiance & Honeybee."""
    sun_vec = solar_vector_model(DEFAULT_SUN_ALTITUDE_DEG, DEFAULT_SUN_AZIMUTH_DEG, DEFAULT_NORTH_DEG)
    sensors = default_sensors()
    blockers = default_blockers()

    unobstructed_exp = [
        analytical_direct_expectation(s, sun_vec, DEFAULT_DNI_W_M2, blockers=()) for s in sensors
    ]
    obstructed_exp = [
        analytical_direct_expectation(s, sun_vec, DEFAULT_DNI_W_M2, blockers=blockers) for s in sensors
    ]

    known_direction_cases = [
        {
            "case_id": "south_45_north0",
            "altitude_deg": 45.0,
            "azimuth_deg": 180.0,
            "north_deg": 0.0,
            "sun_vector_model": list(solar_vector_model(45.0, 180.0, 0.0)),
        },
        {
            "case_id": "east_30_north0",
            "altitude_deg": 30.0,
            "azimuth_deg": 90.0,
            "north_deg": 0.0,
            "sun_vector_model": list(solar_vector_model(30.0, 90.0, 0.0)),
        },
        {
            "case_id": "south_45_north_ccw90",
            "altitude_deg": 45.0,
            "azimuth_deg": 180.0,
            "north_deg": 90.0,
            "sun_vector_model": list(solar_vector_model(45.0, 180.0, 90.0)),
        },
        {
            "case_id": "zenith_90_north0",
            "altitude_deg": 90.0,
            "azimuth_deg": 180.0,
            "north_deg": 0.0,
            "sun_vector_model": list(solar_vector_model(90.0, 180.0, 0.0)),
        },
    ]

    timezone_reference_cases = [
        solar_position_spencer(
            latitude_deg=37.7749,
            longitude_deg=-122.4194,
            utc_offset_hours=-8.0,
            day_of_year=80,  # March 21 (near vernal equinox)
            local_clock_hour=12.0,
            north_deg=0.0,
        ),
        solar_position_spencer(
            latitude_deg=37.7749,
            longitude_deg=-122.4194,
            utc_offset_hours=-8.0,
            day_of_year=172,  # June 21 (summer solstice)
            local_clock_hour=12.0,
            north_deg=15.0,
        ),
        solar_position_spencer(
            latitude_deg=0.0,
            longitude_deg=0.0,
            utc_offset_hours=0.0,
            day_of_year=80,
            local_clock_hour=12.0,
            north_deg=0.0,
        ),
    ]

    return {
        "schema_version": SCHEMA_VERSION,
        "benchmark_id": BENCHMARK_ID,
        "status": "FIXTURE_PREPARED_ONLY",
        "references": {
            "roadmap_pr": 32,
            "issues": [37, 38],
            "separate_preflight_recovery_issue": 53,
        },
        "coordinate_contract": {
            "units": "m",
            "cad_to_optical_scale": 0.001,
            "handedness": "right-handed",
            "axes_at_north_0": {
                "+X": "East (LW-SHADE-002 width / slat pivot axis)",
                "+Y": "North (LW-SHADE-002 +Y indoors)",
                "-Y": "South (LW-SHADE-002 -Y outdoors / exterior glazing normal)",
                "+Z": "Up (vertical)",
            },
            "north_angle_convention": (
                "Ladybug/Honeybee counter-clockwise angle in degrees from model +Y to true North; "
                "true_north_model = (-sin(north_deg), cos(north_deg), 0)"
            ),
            "azimuth_convention": "Degrees clockwise from true North (0=N, 90=E, 180=S, 270=W)",
            "gensky_sign_note": (
                "ISO/Ladybug longitude and UTC offset are East-positive; Radiance gensky -o and -m "
                "are West-positive (negate longitude and standard meridian)."
            ),
        },
        "photopic_conversion": {
            "radiance_white_efficacy_lm_per_w": RADIANCE_WHITE_EFFICACY_LM_PER_W,
            "rgb_weights": list(RADIANCE_RGB_PHOTOPIC_WEIGHTS),
            "formula": "E_lux = 179.0 * (0.265 * R + 0.670 * G + 0.065 * B)",
            "rcalc_expression": "179*(0.265*$1+0.670*$2+0.065*$3)",
            "scope_note": (
                "Uses Radiance internal 179 lm/W white-light efficacy convention for direct irradiance "
                "benchmarking; full-sky Perez/CIE models in M2 will validate luminous efficacy separately."
            ),
        },
        "tolerances": dict(TOLERANCES),
        "solar_reference_cases": {
            "known_directions": known_direction_cases,
            "timezone_and_north_mappings": timezone_reference_cases,
        },
        "scene": {
            "solar_source": {
                "altitude_deg": DEFAULT_SUN_ALTITUDE_DEG,
                "azimuth_deg": DEFAULT_SUN_AZIMUTH_DEG,
                "north_deg": DEFAULT_NORTH_DEG,
                "sun_vector_model": list(sun_vec),
                "dni_w_m2": DEFAULT_DNI_W_M2,
                "angular_diameter_deg": DEFAULT_SOLAR_ANGULAR_DIAMETER_DEG,
                "solid_angle_sr": solar_disk_solid_angle_sr(DEFAULT_SOLAR_ANGULAR_DIAMETER_DEG),
                "radiance_w_sr_m2": solar_radiance_from_dni(DEFAULT_DNI_W_M2, DEFAULT_SOLAR_ANGULAR_DIAMETER_DEG),
            },
            "material": {
                "modifier_id": "opaque_black",
                "radiance_type": "plastic",
                "rgb_reflectance": [0.0, 0.0, 0.0],
                "specularity": 0.0,
                "roughness": 0.0,
            },
            "blockers": [asdict(b) for b in blockers],
            "sensors": [asdict(s) for s in sensors],
            "analytical_expectations": {
                "unobstructed": unobstructed_exp,
                "obstructed": obstructed_exp,
            },
        },
        "radiance_command_contract": {
            "unobstructed_oconv": ["oconv", "sky_sun.rad"],
            "obstructed_oconv": ["oconv", "sky_sun.rad", "obstruction.rad"],
            "rtrace_args": list(RTRACE_DIRECT_ARGS),
        },
        "honeybee_comparison_contract": {
            "purpose": (
                "Identical input specification for future Honeybee-Radiance parity check once "
                "owner approves local provisioning. Do not fabricate Honeybee results."
            ),
            "model_units": "Meters",
            "north_angle_deg": DEFAULT_NORTH_DEG,
            "shade_modifier": "honeybee_radiance.modifier.material.Plastic('opaque_black', 0.0, 0.0, 0.0, 0.0, 0.0)",
            "shade_geometry_source": "scene.blockers[].vertices_m",
            "sensor_grid_source": "scene.sensors[] (position_m, normal)",
            "rtrace_parity_parameters": "-I+ -h -ab 0 -dc 1 -dt 0 -dj 0",
            "parity_gate_tolerances": {
                "lit_rel": TOLERANCES["future_honeybee_parity_lit_rel"],
                "dark_abs_lux": TOLERANCES["future_honeybee_parity_dark_abs_lux"],
            },
        },
    }


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def prepare_fixture(out_dir: Path) -> dict[str, Any]:
    """Write deterministic benchmark fixture files and manifest into out_dir."""
    out_dir.mkdir(parents=True, exist_ok=True)
    spec = build_benchmark_spec()
    sun_vec = tuple(spec["scene"]["solar_source"]["sun_vector_model"])
    sensors = default_sensors()
    blockers = default_blockers()

    files: dict[str, bytes] = {
        "benchmark_spec.json": (json.dumps(spec, indent=2, sort_keys=True) + "\n").encode("utf-8"),
        "sky_sun.rad": render_sky_sun_rad(sun_vec, DEFAULT_DNI_W_M2, DEFAULT_SOLAR_ANGULAR_DIAMETER_DEG).encode("utf-8"),
        "obstruction.rad": render_obstruction_rad(blockers).encode("utf-8"),
        "sensors.pts": render_sensors_pts(sensors).encode("utf-8"),
    }

    manifest_entries: dict[str, dict[str, Any]] = {}
    for rel_name, payload in sorted(files.items()):
        target = out_dir / rel_name
        target.write_bytes(payload)
        manifest_entries[rel_name] = {
            "bytes": len(payload),
            "sha256": _sha256_bytes(payload),
        }

    manifest = {
        "schema_version": SCHEMA_VERSION,
        "benchmark_id": BENCHMARK_ID,
        "files": manifest_entries,
    }
    (out_dir / "fixture_manifest.json").write_text(
        json.dumps(manifest, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    return manifest


def _resolve_lab_radiance_bin() -> Path | None:
    raw = os.environ.get("LAB_RADIANCE_BIN", "").strip()
    if not raw:
        return None
    if raw.startswith("~"):
        raise ValueError("LAB_RADIANCE_BIN must be an absolute path without tilde expansion")
    p = Path(raw).resolve()
    return p if p.is_dir() else None


def _resolve_raypath(rad_bin_dir: Path | None = None) -> str | None:
    raw = os.environ.get("RAYPATH", "").strip()
    if raw:
        if any(seg.startswith("~") for seg in raw.split(":")):
            raise ValueError("RAYPATH segments must be absolute paths (or '.') without tilde expansion")
        return raw
    rad_lib_raw = os.environ.get("LAB_RADIANCE_LIB", "").strip()
    if rad_lib_raw:
        if rad_lib_raw.startswith("~"):
            raise ValueError("LAB_RADIANCE_LIB must be an absolute path without tilde expansion")
        lib_dir = Path(rad_lib_raw).resolve()
        if lib_dir.is_dir():
            return f".:{lib_dir}"
    if rad_bin_dir is not None:
        sibling_lib = (rad_bin_dir.parent / "lib").resolve()
        if sibling_lib.is_dir():
            return f".:{sibling_lib}"
    return None


def build_radiance_env(oconv_bin: str | None = None) -> dict[str, str]:
    """Construct explicit per-process environment for Radiance subprocesses (no shell expansion)."""
    env = dict(os.environ)
    rad_bin_dir = _resolve_lab_radiance_bin()
    if rad_bin_dir is None and oconv_bin:
        cand = Path(oconv_bin).resolve().parent
        if cand.is_dir():
            rad_bin_dir = cand
    if rad_bin_dir is not None:
        existing_path = env.get("PATH", "")
        path_parts = [p for p in existing_path.split(":") if p]
        if str(rad_bin_dir) not in path_parts:
            env["PATH"] = f"{rad_bin_dir}:{existing_path}" if existing_path else str(rad_bin_dir)
    raypath = _resolve_raypath(rad_bin_dir)
    if raypath:
        env["RAYPATH"] = raypath
    return env


def _find_binary(name: str) -> str | None:
    rad_bin_dir = _resolve_lab_radiance_bin()
    if rad_bin_dir is not None:
        candidate = rad_bin_dir / name
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
    hit = shutil.which(name)
    if hit:
        return hit
    for d in RADIANCE_COMMON_DIRS:
        candidate = Path(d) / name
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
    return None


def _find_lbt_cli(name: str) -> bool:
    venv_bin = Path(sys.executable).resolve().parent / name
    if venv_bin.is_file() and os.access(venv_bin, os.X_OK):
        return True
    return shutil.which(name) is not None


def probe_environment() -> dict[str, Any]:
    """Non-invasive read-only probe for arm64, Python 3.12, Radiance, and LBT."""
    rad_bin_dir = _resolve_lab_radiance_bin()
    raypath = _resolve_raypath(rad_bin_dir)

    radiance_bins: dict[str, bool] = {
        name: (_find_binary(name) is not None)
        for name in (RADIANCE_REQUIRED_BINARIES + RADIANCE_OPTIONAL_BINARIES)
    }

    lbt_clis = {name: _find_lbt_cli(name) for name in ("ladybug", "honeybee")}
    lbt_pkgs = {pkg: (importlib.util.find_spec(pkg) is not None) for pkg in LBT_PYTHON_PACKAGES}

    missing_required_bins = [b for b in RADIANCE_REQUIRED_BINARIES if not radiance_bins[b]]
    missing_optional_bins = [b for b in RADIANCE_OPTIONAL_BINARIES if not radiance_bins[b]]
    missing_required_pkgs = [p for p in LBT_REQUIRED_PYTHON_PACKAGES if not lbt_pkgs[p]]
    missing_optional_pkgs = [p for p in LBT_OPTIONAL_PYTHON_PACKAGES if not lbt_pkgs[p]]

    rayinit_present = False
    if raypath:
        for seg in raypath.split(":"):
            if seg and seg != "." and (Path(seg) / "rayinit.cal").is_file():
                rayinit_present = True
                break

    return {
        "benchmark_id": BENCHMARK_ID,
        "platform": {
            "system": platform.system(),
            "machine": platform.machine(),
            "is_arm64": platform.machine().lower() in ("arm64", "aarch64"),
            "python_version": platform.python_version(),
            "is_python_312": sys.version_info[:2] == (3, 12),
        },
        "runtime_config": {
            "lab_radiance_bin_set": rad_bin_dir is not None,
            "raypath_configured": raypath is not None,
            "rayinit_cal_present": rayinit_present,
        },
        "radiance_binaries_present": radiance_bins,
        "lbt_cli_present": lbt_clis,
        "lbt_python_packages_present": lbt_pkgs,
        "radiance_ready_for_direct_smoke": len(missing_required_bins) == 0,
        "honeybee_ready": len(missing_required_bins) == 0 and len(missing_required_pkgs) == 0,
        "missing_required_binaries": missing_required_bins,
        "missing_optional_binaries": missing_optional_bins,
        "missing_python_packages": missing_required_pkgs,
        "missing_optional_python_packages": missing_optional_pkgs,
    }


def _run_radiance_case(
    out_dir: Path,
    case_name: str,
    rad_files: list[str],
    oconv_bin: str,
    rtrace_bin: str,
    expectations: list[dict[str, Any]],
) -> dict[str, Any]:
    oct_path = out_dir / f"{case_name}.oct"
    pts_bytes = (out_dir / "sensors.pts").read_bytes()
    rad_env = build_radiance_env(oconv_bin)

    oconv_proc = subprocess.run(
        [oconv_bin, *rad_files],
        cwd=out_dir,
        env=rad_env,
        capture_output=True,
        check=False,
        timeout=30,
    )
    if oconv_proc.returncode != 0:
        raise RuntimeError(f"oconv failed for {case_name}: {oconv_proc.stderr.decode('utf-8', 'replace')}")
    oct_path.write_bytes(oconv_proc.stdout)

    rtrace_proc = subprocess.run(
        [rtrace_bin, *RTRACE_DIRECT_ARGS, str(oct_path.name)],
        cwd=out_dir,
        env=rad_env,
        input=pts_bytes,
        capture_output=True,
        check=False,
        timeout=30,
    )
    if rtrace_proc.returncode != 0:
        raise RuntimeError(f"rtrace failed for {case_name}: {rtrace_proc.stderr.decode('utf-8', 'replace')}")

    measured = parse_rtrace_irradiance_output(
        rtrace_proc.stdout.decode("utf-8", "replace"), expected_count=len(expectations)
    )
    evaluation = evaluate_rtrace_results(measured, expectations)
    return {
        "case_name": case_name,
        "rad_files": rad_files,
        "octree_sha256": _sha256_bytes(oconv_proc.stdout),
        "rtrace_args": list(RTRACE_DIRECT_ARGS),
        "evaluation": evaluation,
    }


def run_smoke(out_dir: Path) -> dict[str, Any]:
    """Prepare fixture and run bounded Radiance smoke if binaries exist; else NOT_RUN."""
    probe = probe_environment()
    manifest = prepare_fixture(out_dir)

    oconv_bin = _find_binary("oconv")
    rtrace_bin = _find_binary("rtrace")
    if not oconv_bin or not rtrace_bin:
        report = {
            "benchmark_id": BENCHMARK_ID,
            "status": "NOT_RUN",
            "reason": "Required Radiance binaries (oconv, rtrace) are not installed on this host.",
            "probe": probe,
            "fixture_manifest": manifest,
            "honeybee_comparison": "NOT_RUN",
        }
        (out_dir / "smoke_report.json").write_text(
            json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8"
        )
        return report

    rad_env = build_radiance_env(oconv_bin)
    rtrace_ver_proc = subprocess.run(
        [rtrace_bin, "-version"], env=rad_env, capture_output=True, text=True, check=False, timeout=10
    )
    radiance_version = (rtrace_ver_proc.stdout or rtrace_ver_proc.stderr).strip()

    spec = build_benchmark_spec()
    unobstructed = _run_radiance_case(
        out_dir,
        "unobstructed",
        ["sky_sun.rad"],
        oconv_bin,
        rtrace_bin,
        spec["scene"]["analytical_expectations"]["unobstructed"],
    )
    obstructed = _run_radiance_case(
        out_dir,
        "obstructed",
        ["sky_sun.rad", "obstruction.rad"],
        oconv_bin,
        rtrace_bin,
        spec["scene"]["analytical_expectations"]["obstructed"],
    )
    passed = unobstructed["evaluation"]["passed"] and obstructed["evaluation"]["passed"]
    report = {
        "benchmark_id": BENCHMARK_ID,
        "status": "PASS" if passed else "FAIL",
        "radiance_version": radiance_version,
        "probe": probe,
        "fixture_manifest": manifest,
        "cases": {
            "unobstructed": unobstructed,
            "obstructed": obstructed,
        },
        "honeybee_comparison": "NOT_RUN (Honeybee parity runner is M2 post-provisioning)",
    }
    (out_dir / "smoke_report.json").write_text(
        json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="M2 Living Room daylight optical benchmark fixture tool.")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("probe", help="Read-only check of arm64, Python 3.12, Radiance, and LBT availability.")

    p_prep = sub.add_parser("prepare", help="Emit deterministic Radiance/Honeybee benchmark fixture files.")
    p_prep.add_argument("--out", type=Path, required=True, help="Output scratch directory.")

    p_smoke = sub.add_parser("smoke", help="Prepare fixture and run Radiance smoke if available (else NOT_RUN).")
    p_smoke.add_argument("--out", type=Path, required=True, help="Output scratch directory.")
    p_smoke.add_argument(
        "--require-radiance",
        action="store_true",
        help="Exit non-zero if Radiance binaries are absent (default exits 0 with NOT_RUN report).",
    )

    args = parser.parse_args(argv)
    if args.command == "probe":
        print(json.dumps(probe_environment(), indent=2, sort_keys=True))
        return 0
    if args.command == "prepare":
        print(json.dumps(prepare_fixture(args.out), indent=2, sort_keys=True))
        return 0
    if args.command == "smoke":
        report = run_smoke(args.out)
        print(json.dumps(report, indent=2, sort_keys=True))
        if report["status"] == "FAIL":
            return 1
        if report["status"] == "NOT_RUN" and args.require_radiance:
            return 2
        return 0
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
