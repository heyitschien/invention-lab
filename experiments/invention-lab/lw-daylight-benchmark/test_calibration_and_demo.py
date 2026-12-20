#!/usr/bin/env python3
"""Unit and live integration tests for M2 optical runtime, calibration, and demo."""

from __future__ import annotations

import csv
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import benchmark  # noqa: E402
import calibrate  # noqa: E402
import slat_aperture_demo  # noqa: E402


def _optical_runtime_available() -> bool:
    probe = benchmark.probe_environment()
    return bool(probe["radiance_ready_for_direct_smoke"] and probe["honeybee_ready"])


class RuntimeContractTests(unittest.TestCase):
    def test_tilde_paths_fail_closed(self) -> None:
        with mock.patch.dict(os.environ, {"LAB_RADIANCE_BIN": "~/radiance/bin"}, clear=False):
            with self.assertRaises(ValueError):
                benchmark._resolve_lab_radiance_bin()
        with mock.patch.dict(os.environ, {"RAYPATH": ".:~/radiance/lib"}, clear=False):
            with self.assertRaises(ValueError):
                benchmark._resolve_raypath()

    def test_noaa_equinox_and_solstice_sanity(self) -> None:
        eq = calibrate.noaa_solar_position(0.0, 0.0, 0.0, 2017, 3, 21, 12.0)
        self.assertGreater(eq["altitude_deg"], 87.5)
        sol = calibrate.noaa_solar_position(37.7749, -122.4194, -8.0, 2017, 6, 21, 12.0)
        self.assertGreater(sol["altitude_deg"], 75.0)
        self.assertLess(sol["azimuth_deg"], 180.0)

    def test_slat_geometry_generator_counts_and_bounds(self) -> None:
        geom = slat_aperture_demo.generate_aperture_and_slats(slat_angle_deg=25.0, slat_count=10)
        self.assertEqual(len(geom["wall_panels"]), 4)
        self.assertEqual(len(geom["slats"]), 10)
        sensors = slat_aperture_demo.generate_workplane_sensors()
        self.assertEqual(len(sensors), 207)


@unittest.skipUnless(_optical_runtime_available(), "Isolated M2 optical runtime not active in current shell")
class LiveOpticalCalibrationAndDemoTests(unittest.TestCase):
    def test_live_full_calibration_passes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            report = calibrate.run_full_calibration(Path(tmp))
            self.assertEqual(report["status"], "PASS")
            self.assertTrue(report["checks"]["ladybug_solar"]["passed"])
            self.assertEqual(report["checks"]["direct_radiance_5sensor"]["status"], "PASS")
            self.assertTrue(report["checks"]["rcalc_and_negative_controls"]["passed"])
            self.assertTrue(report["checks"]["uniform_diffuse_sky"]["passed"])
            self.assertTrue(report["checks"]["honeybee_vs_direct_parity"]["passed"])
            self.assertTrue((Path(tmp) / "calibration_report.json").is_file())

    def test_live_slat_aperture_demo_monotonic_shading_and_outputs(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp)
            report = slat_aperture_demo.run_sweep(out_dir=out_dir, angles_deg=[0.0, 25.0, 60.0])
            by_angle = {row["slat_angle_deg"]: row for row in report["pose_summary"]}

            # Physical sensitivity: tilting slats closed from 0 -> 25 -> 60 deg must reduce direct beam lux
            self.assertGreater(by_angle[0.0]["mean_illuminance_lux"], by_angle[25.0]["mean_illuminance_lux"])
            self.assertGreater(by_angle[25.0]["mean_illuminance_lux"], by_angle[60.0]["mean_illuminance_lux"])
            self.assertEqual(by_angle[60.0]["lit_sensor_count"], 0)

            # Verify CSV and JSON artifacts exist and parse cleanly
            self.assertTrue((out_dir / "demo_summary.json").is_file())
            csv_path = out_dir / "pose_025deg" / "sensors_results.csv"
            self.assertTrue(csv_path.is_file())
            with csv_path.open("r", encoding="utf-8") as f:
                rows = list(csv.DictReader(f))
            self.assertEqual(len(rows), 207)
            for row in rows:
                self.assertGreaterEqual(float(row["illuminance_lux"]), 0.0)


if __name__ == "__main__":
    unittest.main()
