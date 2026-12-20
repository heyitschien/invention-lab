"""Independent unit and integration tests for LW-LIGHT-001 direct-beam optics."""

from __future__ import annotations

import json
import math
from pathlib import Path
import sys
import tempfile
import unittest

EXP_DIR = Path(__file__).resolve().parents[1]
if str(EXP_DIR) not in sys.path:
    sys.path.insert(0, str(EXP_DIR))

import optics  # noqa: E402


class TestPeriodicOptics(unittest.TestCase):
    def test_exact_limiting_cases(self) -> None:
        # theta=0, alpha=0 -> only 4 mm thickness blocks 80 mm pitch = 5.0%
        r0 = optics.periodic_analytic_blocked(0.0, 0.0)
        self.assertTrue(r0["incident"])
        self.assertAlmostEqual(r0["blocked_fraction"], 4.0 / 80.0, places=9)
        self.assertAlmostEqual(r0["passing_fraction"], 76.0 / 80.0, places=9)

        # theta=25, alpha=25 -> beam parallel to slat chord -> t / (p * cos(25))
        r25 = optics.periodic_analytic_blocked(25.0, 25.0)
        self.assertAlmostEqual(r25["blocked_fraction"], 4.0 / (80.0 * math.cos(math.radians(25.0))), places=9)

        # theta=60, alpha=60 -> t / (p * cos(60)) = 4 / 40 = 10.0%
        r60 = optics.periodic_analytic_blocked(60.0, 60.0)
        self.assertAlmostEqual(r60["blocked_fraction"], 0.10, places=9)

        # theta=0, alpha=60 -> (60*sin(60) + 4*cos(60)) / (80*cos(60)) > 1 -> clamped to 1.0
        r0_60 = optics.periodic_analytic_blocked(60.0, 0.0)
        self.assertEqual(r0_60["blocked_fraction"], 1.0)
        self.assertEqual(r0_60["passing_fraction"], 0.0)

        # theta=60, alpha=0 -> (60*sin(60) + 4*cos(60)) / 80
        r60_0 = optics.periodic_analytic_blocked(0.0, 60.0)
        want = (60.0 * math.sin(math.radians(60.0)) + 4.0 * math.cos(math.radians(60.0))) / 80.0
        self.assertAlmostEqual(r60_0["blocked_fraction"], want, places=9)

    def test_periodic_2d_ray_agrees_within_1_pp_across_sweep(self) -> None:
        for theta in (0.0, 25.0, 60.0):
            for alpha in (0.0, 15.0, 25.0, 45.0, 60.0, 75.0, 85.0):
                ana = optics.periodic_analytic_blocked(alpha, theta)
                ray = optics.periodic_ray_2d_blocked(alpha, theta, n_rays=1024)
                diff_pp = abs(ana["blocked_fraction"] - ray["blocked_fraction"]) * 100.0
                self.assertLessEqual(
                    diff_pp,
                    1.0,
                    f"Periodic formula vs 2D ray exceeded 1 pp at theta={theta}, alpha={alpha}: {diff_pp:.4f} pp",
                )

    def test_oblique_profile_angle_correspondence(self) -> None:
        # alpha=30, gamma=45 -> profile angle atan(tan(30)/cos(45)) = 39.2315 deg
        inc = optics.classify_solar_incidence(30.0, 45.0)
        expected_ap = math.degrees(math.atan(math.tan(math.radians(30.0)) / math.cos(math.radians(45.0))))
        self.assertAlmostEqual(inc["profile_angle_deg"], expected_ap, places=6)
        ana_oblique = optics.periodic_analytic_blocked(30.0, 25.0, gamma_deg=45.0)
        ana_normal_at_ap = optics.periodic_analytic_blocked(expected_ap, 25.0, gamma_deg=0.0)
        self.assertAlmostEqual(ana_oblique["blocked_fraction"], ana_normal_at_ap["blocked_fraction"], places=9)
        ray_oblique = optics.periodic_ray_2d_blocked(30.0, 25.0, n_rays=1024, gamma_deg=45.0)
        self.assertLessEqual(abs(ray_oblique["blocked_fraction"] - ana_oblique["blocked_fraction"]) * 100.0, 0.5)

    def test_night_behind_and_grazing_explicitly_excluded(self) -> None:
        cases = [
            (-10.0, 0.0, "night"),
            (-0.01, 20.0, "night"),
            (30.0, 120.0, "behind_window"),
            (45.0, -135.0, "behind_window"),
            (90.0, 0.0, "grazing"),
            (30.0, 90.0, "grazing"),
            (30.0, -90.0, "grazing"),
        ]
        for alpha, gamma, want_status in cases:
            ana = optics.periodic_analytic_blocked(alpha, 25.0, gamma)
            ray = optics.periodic_ray_2d_blocked(alpha, 25.0, 256, gamma)
            self.assertEqual(ana["status"], want_status)
            self.assertEqual(ray["status"], want_status)
            self.assertFalse(ana["incident"])
            self.assertIsNone(ana["blocked_fraction"])
            self.assertIsNone(ana["passing_fraction"])
            self.assertIsNone(ray["blocked_fraction"])

    def test_out_of_range_slat_angles_rejected(self) -> None:
        for bad in (-1.0, -0.1, 60.1, 61.0, 90.0, float("nan"), float("inf")):
            with self.assertRaises(ValueError):
                optics.periodic_analytic_blocked(30.0, bad)

    def test_wrong_sign_control_diverges_decisively(self) -> None:
        # At alpha=theta=25 and 60, +theta wrong sign differs by > 50 pp from -theta CAD convention
        for theta in (25.0, 60.0):
            good = optics.periodic_analytic_blocked(theta, theta, sign=-1)["blocked_fraction"]
            wrong = optics.periodic_analytic_blocked(theta, theta, sign=+1)["blocked_fraction"]
            self.assertGreater((wrong - good) * 100.0, 50.0)


class TestFiniteCADOptics(unittest.TestCase):
    def test_frozen_cad_step_sign_and_no_slat_control(self) -> None:
        spec = json.loads((EXP_DIR / "spec.json").read_text())
        doctor = optics.run_doctor(spec)
        self.assertTrue(doctor["passed"])

        loaded = {}
        for theta_str, entry in spec["source_provenance"]["step_poses"].items():
            loaded[int(theta_str)] = optics.load_stepcaf_assembly(optics.REPO_ROOT / entry["file"])
        sign_res = optics.verify_cad_pose_signs(spec, loaded)
        self.assertTrue(sign_res["passed"])
        # Indoor edge must be lower than outdoor edge at 25 deg and 60 deg (-theta about +X)
        self.assertLess(sign_res["poses"]["25"]["indoor_minus_outdoor_z_mm"], -20.0)
        self.assertLess(sign_res["poses"]["60"]["indoor_minus_outdoor_z_mm"], -45.0)

        # No-slat control on bare aperture yields exact 0.0%
        xs, zs = optics.aperture_grid_coords(spec, 71, 131)
        inc = optics.classify_solar_incidence(45.0, 0.0)
        bare_hits = optics.trace_aperture_grid(None, xs, zs, -12.0, inc["sun_vector"])
        self.assertEqual(float(bare_hits.sum()), 0.0)

    def test_tracked_results_verify_and_tamper_fails(self) -> None:
        data_dir = EXP_DIR / "public/data"
        if not (data_dir / "manifest.json").is_file():
            self.skipTest("public/data not yet generated")
        receipt = optics.verify_run(data_dir)
        self.assertTrue(receipt["verified"])
        self.assertLessEqual(receipt["max_periodic_diff_pp"], 1.0)
        self.assertLessEqual(receipt["max_interior_diff_pp"], 1.0)

        # Negative control: tampered results.json must be rejected by verify_run
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            for p in data_dir.iterdir():
                if p.is_file():
                    (tmp_dir / p.name).write_bytes(p.read_bytes())
            res = json.loads((tmp_dir / "results.json").read_text())
            res["sweep_cases"][0]["periodic_analytic_blocked"] = 0.999
            (tmp_dir / "results.json").write_text(json.dumps(res))
            with self.assertRaises(ValueError):
                optics.verify_run(tmp_dir)


if __name__ == "__main__":
    unittest.main()
