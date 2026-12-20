#!/usr/bin/env python3
"""Focused stdlib unit tests for M2 optical daylight benchmark preparation."""

from __future__ import annotations

import json
import math
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import benchmark  # noqa: E402


class SolarVectorAndMappingTests(unittest.TestCase):
    def test_known_direction_vectors_and_unit_norm(self) -> None:
        s45 = benchmark.solar_vector_model(45.0, 180.0, north_deg=0.0)
        expected = (0.0, -math.sqrt(0.5), math.sqrt(0.5))
        self.assertLessEqual(benchmark.angle_between_deg(s45, expected), benchmark.TOLERANCES["known_direction_angle_deg"])
        self.assertAlmostEqual(math.sqrt(benchmark.dot(s45, s45)), 1.0, delta=benchmark.TOLERANCES["unit_vector_norm_abs"])

        e30 = benchmark.solar_vector_model(30.0, 90.0, north_deg=0.0)
        self.assertAlmostEqual(e30[0], math.cos(math.radians(30.0)), places=12)
        self.assertAlmostEqual(e30[1], 0.0, places=12)
        self.assertAlmostEqual(e30[2], 0.5, places=12)

        zen = benchmark.solar_vector_model(90.0, 213.0, north_deg=37.0)
        self.assertAlmostEqual(zen[0], 0.0, places=12)
        self.assertAlmostEqual(zen[1], 0.0, places=12)
        self.assertAlmostEqual(zen[2], 1.0, places=12)

    def test_north_rotation_ccw_convention(self) -> None:
        # north_deg = +90 CCW from +Y puts true North at -X and true South at +X
        south_rot90 = benchmark.solar_vector_model(45.0, 180.0, north_deg=90.0)
        self.assertAlmostEqual(south_rot90[0], math.sqrt(0.5), places=12)
        self.assertAlmostEqual(south_rot90[1], 0.0, places=12)
        self.assertAlmostEqual(south_rot90[2], math.sqrt(0.5), places=12)

        # north_deg = -90 puts true South at -X
        south_rot_m90 = benchmark.solar_vector_model(45.0, 180.0, north_deg=-90.0)
        self.assertAlmostEqual(south_rot_m90[0], -math.sqrt(0.5), places=12)
        self.assertAlmostEqual(south_rot_m90[1], 0.0, places=12)

        # north_deg = 180 flips true South to +Y
        south_rot180 = benchmark.solar_vector_model(45.0, 180.0, north_deg=180.0)
        self.assertAlmostEqual(south_rot180[0], 0.0, places=12)
        self.assertAlmostEqual(south_rot180[1], math.sqrt(0.5), places=12)

        # Orthogonality preserved under arbitrary north rotation
        v_n = benchmark.solar_vector_model(0.0, 0.0, north_deg=33.0)
        v_e = benchmark.solar_vector_model(0.0, 90.0, north_deg=33.0)
        self.assertAlmostEqual(benchmark.dot(v_n, v_e), 0.0, places=12)

    def test_gensky_west_positive_sign_mapping(self) -> None:
        sf = benchmark.to_gensky_geo_args(37.7749, -122.4194, -8.0)
        self.assertEqual(sf["iso_ladybug"]["standard_meridian_east_deg"], -120.0)
        self.assertAlmostEqual(sf["radiance_gensky"]["o_lon_west_deg"], 122.4194, places=6)
        self.assertAlmostEqual(sf["radiance_gensky"]["m_meridian_west_deg"], 120.0, places=6)
        self.assertEqual(sf["radiance_gensky"]["cli_flags"], ["-a", "37.7749", "-o", "122.4194", "-m", "120.0000"])

        tokyo = benchmark.to_gensky_geo_args(35.6762, 139.6503, 9.0)
        self.assertAlmostEqual(tokyo["radiance_gensky"]["o_lon_west_deg"], -139.6503, places=6)
        self.assertAlmostEqual(tokyo["radiance_gensky"]["m_meridian_west_deg"], -135.0, places=6)

        with self.assertRaises(ValueError):
            benchmark.to_gensky_geo_args(95.0, 0.0, 0.0)
        with self.assertRaises(ValueError):
            benchmark.solar_vector_enu(91.0, 180.0)

    def test_spencer_solar_position_sanity(self) -> None:
        # Vernal equinox at equator, UTC0, 12:00 clock time -> near zenith (alt > 87 deg)
        eq = benchmark.solar_position_spencer(0.0, 0.0, 0.0, day_of_year=80, local_clock_hour=12.0)
        self.assertGreater(eq["altitude_deg"], 87.0)
        self.assertAlmostEqual(math.sqrt(sum(c * c for c in eq["sun_vector_enu"])), 1.0, delta=1e-9)

        # San Francisco at 12:00 PST is west of -120 deg meridian -> solar time before noon (East of South)
        sf_noon = benchmark.solar_position_spencer(37.7749, -122.4194, -8.0, day_of_year=172, local_clock_hour=12.0)
        self.assertLess(sf_noon["true_solar_time_hours"], 12.0)
        self.assertGreater(sf_noon["altitude_deg"], 70.0)
        self.assertLess(sf_noon["azimuth_deg"], 180.0)

        # Morning East vs afternoon West sign check
        am = benchmark.solar_position_spencer(37.7749, -120.0, -8.0, day_of_year=172, local_clock_hour=9.0)
        pm = benchmark.solar_position_spencer(37.7749, -120.0, -8.0, day_of_year=172, local_clock_hour=15.0)
        self.assertGreater(am["sun_vector_enu"][0], 0.0)  # +East
        self.assertLess(pm["sun_vector_enu"][0], 0.0)  # -East (West)


class PhotopicAndAnalyticalSceneTests(unittest.TestCase):
    def test_rgb_to_photopic_lux_formula_and_validation(self) -> None:
        self.assertAlmostEqual(sum(benchmark.RADIANCE_RGB_PHOTOPIC_WEIGHTS), 1.0, places=12)
        # Equal-energy white 1 W/m^2 -> 179.0 lux exactly
        self.assertAlmostEqual(benchmark.radiance_rgb_to_photopic_lux(1.0, 1.0, 1.0), 179.0, places=12)
        # Colored channels verify exact Radiance CIE weights
        expected = 179.0 * (0.265 * 10.0 + 0.670 * 20.0 + 0.065 * 30.0)
        self.assertAlmostEqual(benchmark.radiance_rgb_to_photopic_lux(10.0, 20.0, 30.0), expected, places=12)

        with self.assertRaises(ValueError):
            benchmark.radiance_rgb_to_photopic_lux(-0.1, 1.0, 1.0)
        with self.assertRaises(ValueError):
            benchmark.radiance_rgb_to_photopic_lux(float("nan"), 1.0, 1.0)

    def test_solar_solid_angle_and_radiance_consistency(self) -> None:
        omega = benchmark.solar_disk_solid_angle_sr(0.533)
        half_rad = math.radians(0.533 / 2.0)
        projected_approx = math.pi * (math.sin(half_rad) ** 2)
        self.assertLess(abs(omega - projected_approx) / omega, 1e-5)

        rad = benchmark.solar_radiance_from_dni(800.0, 0.533)
        self.assertAlmostEqual(rad * omega, 800.0, places=9)

    def test_unobstructed_and_obstructed_analytical_controls(self) -> None:
        sun_vec = benchmark.solar_vector_model(
            benchmark.DEFAULT_SUN_ALTITUDE_DEG,
            benchmark.DEFAULT_SUN_AZIMUTH_DEG,
            benchmark.DEFAULT_NORTH_DEG,
        )
        sensors = benchmark.default_sensors()
        blockers = benchmark.default_blockers()
        expected_lit_w = 800.0 * math.sqrt(0.5)
        expected_lit_lux = 179.0 * expected_lit_w

        # Verify ray-blocker clearance and umbra interior margins
        for s in sensors:
            hits = [benchmark.ray_hits_blocker(s.position_m, sun_vec, b) for b in blockers]
            if s.expected_occluded_in_obstructed_scene:
                self.assertTrue(any(h[0] and h[2] >= 0.5 for h in hits), f"{s.sensor_id} missing >=0.5m umbra margin")
            else:
                self.assertTrue(all((not h[0]) and h[2] <= -3.9 for h in hits), f"{s.sensor_id} too close to blocker")

        unob = {
            s.sensor_id: benchmark.analytical_direct_expectation(s, sun_vec, 800.0, blockers=())
            for s in sensors
        }
        ob = {
            s.sensor_id: benchmark.analytical_direct_expectation(s, sun_vec, 800.0, blockers=blockers)
            for s in sensors
        }

        for sid in ("horiz_unobstructed", "facade_south_unobstructed"):
            self.assertAlmostEqual(unob[sid]["expected_irradiance_w_m2"], expected_lit_w, places=9)
            self.assertAlmostEqual(ob[sid]["expected_irradiance_w_m2"], expected_lit_w, places=9)
            self.assertAlmostEqual(ob[sid]["expected_illuminance_lux"], expected_lit_lux, places=6)

        # Back-facing sensor is dark in both scenes
        self.assertEqual(unob["facade_north_backfacing"]["expected_irradiance_w_m2"], 0.0)
        self.assertEqual(ob["facade_north_backfacing"]["expected_irradiance_w_m2"], 0.0)

        # Occluded controls are lit without blockers and dark with blockers
        for sid in ("horiz_occluded_control", "facade_south_occluded_control"):
            self.assertAlmostEqual(unob[sid]["expected_irradiance_w_m2"], expected_lit_w, places=9)
            self.assertEqual(ob[sid]["expected_irradiance_w_m2"], 0.0)
            self.assertEqual(ob[sid]["expected_illuminance_lux"], 0.0)


class FixtureAndEvaluationTests(unittest.TestCase):
    def test_prepare_fixture_is_deterministic_and_complete(self) -> None:
        with tempfile.TemporaryDirectory() as d1, tempfile.TemporaryDirectory() as d2:
            m1 = benchmark.prepare_fixture(Path(d1))
            m2 = benchmark.prepare_fixture(Path(d2))
            self.assertEqual(m1, m2)
            self.assertEqual(
                sorted(m1["files"].keys()),
                ["benchmark_spec.json", "obstruction.rad", "sensors.pts", "sky_sun.rad"],
            )

            spec = json.loads((Path(d1) / "benchmark_spec.json").read_text(encoding="utf-8"))
            self.assertEqual(spec["status"], "FIXTURE_PREPARED_ONLY")
            self.assertEqual(spec["references"]["roadmap_pr"], 32)
            self.assertEqual(spec["references"]["issues"], [37, 38])
            self.assertEqual(spec["honeybee_comparison_contract"]["model_units"], "Meters")

            pts_lines = (Path(d1) / "sensors.pts").read_text(encoding="utf-8").strip().splitlines()
            self.assertEqual(len(pts_lines), 5)
            for line in pts_lines:
                self.assertEqual(len(line.split()), 6)

            sky_rad = (Path(d1) / "sky_sun.rad").read_text(encoding="utf-8")
            self.assertIn("void light solar_light", sky_rad)
            self.assertIn("solar_light source sun", sky_rad)

            obs_rad = (Path(d1) / "obstruction.rad").read_text(encoding="utf-8")
            self.assertIn("void plastic opaque_black", obs_rad)
            self.assertIn("opaque_black polygon canopy_blocker", obs_rad)
            self.assertIn("opaque_black polygon facade_baffle_blocker", obs_rad)

    def test_rtrace_parser_and_evaluator_positive_and_negative_controls(self) -> None:
        spec = benchmark.build_benchmark_spec()
        ob_exp = spec["scene"]["analytical_expectations"]["obstructed"]

        # Exact analytical values pass
        exact_rows = [tuple(e["expected_irradiance_rgb_w_m2"]) for e in ob_exp]
        res_pass = benchmark.evaluate_rtrace_results(exact_rows, ob_exp)
        self.assertTrue(res_pass["passed"])

        # Small 0.2% drift within 0.5% tolerance still passes
        slight_drift = [
            tuple(c * 1.002 for c in row) if row[0] > 0 else (0.0, 0.0, 0.0) for row in exact_rows
        ]
        self.assertTrue(benchmark.evaluate_rtrace_results(slight_drift, ob_exp)["passed"])

        # Negative control 1: 1% drift exceeds 0.5% predeclared lit tolerance
        too_high = [
            tuple(c * 1.01 for c in row) if row[0] > 0 else (0.0, 0.0, 0.0) for row in exact_rows
        ]
        self.assertFalse(benchmark.evaluate_rtrace_results(too_high, ob_exp)["passed"])

        # Negative control 2: light leak on occluded sensor fails dark threshold
        leak = list(exact_rows)
        leak[3] = (0.01, 0.01, 0.01)
        self.assertFalse(benchmark.evaluate_rtrace_results(leak, ob_exp)["passed"])

        # Negative control 3: parser rejects malformed/negative/short outputs
        with self.assertRaises(ValueError):
            benchmark.parse_rtrace_irradiance_output("1.0 1.0 1.0\n", expected_count=5)
        with self.assertRaises(ValueError):
            benchmark.parse_rtrace_irradiance_output("-1.0 0.0 0.0\n", expected_count=1)
        with self.assertRaises(ValueError):
            benchmark.parse_rtrace_irradiance_output("nan 0.0 0.0\n", expected_count=1)
        with self.assertRaises(ValueError):
            benchmark.parse_rtrace_irradiance_output("1.0 2.0\n", expected_count=1)

    def test_smoke_reports_not_run_when_radiance_absent(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            with (
                mock.patch.dict(benchmark.os.environ, {"LAB_RADIANCE_BIN": ""}, clear=False),
                mock.patch.object(benchmark.shutil, "which", return_value=None),
                mock.patch.object(benchmark, "RADIANCE_COMMON_DIRS", ()),
            ):
                report = benchmark.run_smoke(Path(tmp))
                self.assertEqual(report["status"], "NOT_RUN")
                self.assertEqual(report["probe"]["missing_required_binaries"], ["oconv", "rtrace"])
                self.assertTrue((Path(tmp) / "smoke_report.json").is_file())

    def test_smoke_executes_and_passes_with_mocked_radiance(self) -> None:
        spec = benchmark.build_benchmark_spec()
        unob_stdout = "\n".join(
            f"{e['expected_irradiance_w_m2']:.6e} {e['expected_irradiance_w_m2']:.6e} {e['expected_irradiance_w_m2']:.6e}"
            for e in spec["scene"]["analytical_expectations"]["unobstructed"]
        ) + "\n"
        ob_stdout = "\n".join(
            f"{e['expected_irradiance_w_m2']:.6e} {e['expected_irradiance_w_m2']:.6e} {e['expected_irradiance_w_m2']:.6e}"
            for e in spec["scene"]["analytical_expectations"]["obstructed"]
        ) + "\n"

        def fake_run(cmd, **kwargs):
            exe = Path(cmd[0]).name
            if exe == "rtrace" and cmd[1] == "-version":
                return subprocess.CompletedProcess(cmd, 0, stdout="RADIANCE 5.4a mock\n", stderr="")
            if exe == "oconv":
                return subprocess.CompletedProcess(cmd, 0, stdout=b"MOCK_OCTREE_BYTES", stderr=b"")
            if exe == "rtrace":
                oct_name = cmd[-1]
                out = unob_stdout if "unobstructed" in oct_name else ob_stdout
                return subprocess.CompletedProcess(cmd, 0, stdout=out.encode("utf-8"), stderr=b"")
            raise AssertionError(f"Unexpected command: {cmd}")

        with tempfile.TemporaryDirectory() as tmp:
            with (
                mock.patch.object(benchmark, "_find_binary", side_effect=lambda n: f"/mock/bin/{n}"),
                mock.patch.object(benchmark.subprocess, "run", side_effect=fake_run),
            ):
                report = benchmark.run_smoke(Path(tmp))
                self.assertEqual(report["status"], "PASS")
                self.assertTrue(report["cases"]["unobstructed"]["evaluation"]["passed"])
                self.assertTrue(report["cases"]["obstructed"]["evaluation"]["passed"])


if __name__ == "__main__":
    unittest.main()
