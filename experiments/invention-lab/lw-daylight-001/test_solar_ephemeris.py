#!/usr/bin/env python3
"""Focused verification tests for LW-DAYLIGHT-001 Ladybug solar ephemeris artifacts."""

from __future__ import annotations

import hashlib
import json
import math
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA_DIR = HERE / "public" / "data"
sys.path.insert(0, str(HERE))
import generate_solar_ephemeris as ephem_gen  # noqa: E402


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


class SolarEphemerisTests(unittest.TestCase):
    def test_committed_ephemeris_manifest_and_hashes(self) -> None:
        manifest_path = DATA_DIR / "solar_ephemeris_manifest.json"
        ephem_path = DATA_DIR / "solar_ephemeris.json"
        self.assertTrue(manifest_path.is_file(), "Missing solar_ephemeris_manifest.json")
        self.assertTrue(ephem_path.is_file(), "Missing solar_ephemeris.json")

        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        ephem = json.loads(ephem_path.read_text(encoding="utf-8"))
        radiance_manifest = json.loads((DATA_DIR / "manifest.json").read_text(encoding="utf-8"))

        self.assertEqual(manifest["status"], "PASS")
        self.assertEqual(manifest["id"], "LW-DAYLIGHT-001-EPHEMERIS")
        self.assertEqual(manifest["ephemeris_bundle_id"], ephem["ephemeris_bundle_id"])
        self.assertEqual(manifest["scenario_sha256"], _sha256(HERE / "scenario.json"))
        self.assertEqual(manifest["scenario_sha256"], radiance_manifest["scenario_sha256"])
        self.assertEqual(manifest["reference_results_sha256"], radiance_manifest["outputs"]["illuminance_results.json"]["sha256"])
        self.assertTrue(manifest["noon_crosscheck_passed"])

        meta = manifest["outputs"]["solar_ephemeris.json"]
        self.assertEqual(ephem_path.stat().st_size, meta["bytes"])
        self.assertEqual(_sha256(ephem_path), meta["sha256"])

    def test_ephemeris_dates_cadence_and_cardinal_trigonometry(self) -> None:
        ephem = json.loads((DATA_DIR / "solar_ephemeris.json").read_text(encoding="utf-8"))
        self.assertEqual(ephem["date_order"], ["mar21", "jun21", "dec21"])
        self.assertEqual(ephem["sampling"]["cadence_minutes"], 5)
        self.assertEqual(ephem["sampling"]["samples_per_day"], 288)

        verified_count = 0
        for date_id in ("mar21", "jun21", "dec21"):
            d = ephem["dates"][date_id]
            samples = d["samples"]
            self.assertEqual(len(samples), 288)
            self.assertGreater(d["above_horizon_sample_count"], 100)
            self.assertLess(d["above_horizon_sample_count"], 200)

            for idx, s in enumerate(samples):
                self.assertEqual(s["minute_pst"], idx * 5)
                sx, sy, sz = s["sun_vector_toward_sun"]
                alt_rad = math.radians(s["altitude_deg"])
                az_rad = math.radians(s["azimuth_deg"])
                # Must match Ladybug optical frame (+X East, +Y North, +Z Up) — fails if mirrored!
                self.assertAlmostEqual(sx, math.cos(alt_rad) * math.sin(az_rad), places=5)
                self.assertAlmostEqual(sy, math.cos(alt_rad) * math.cos(az_rad), places=5)
                self.assertAlmostEqual(sz, math.sin(alt_rad), places=5)
                self.assertEqual(s["above_horizon"], s["altitude_deg"] > 0.0)
                self.assertEqual(s["south_incident"], s["above_horizon"] and sy < -1e-6)
                if s["verified_radiance_sky_id"] is not None:
                    verified_count += 1

            # Morning rises in East (+X), afternoon sets in West (-X)
            morning = samples[9 * 12]  # 09:00 PST
            afternoon = samples[15 * 12]  # 15:00 PST
            self.assertGreater(morning["sun_vector_toward_sun"][0], 0.3, f"{date_id} 09:00 must be East (+X)")
            self.assertLess(afternoon["sun_vector_toward_sun"][0], -0.3, f"{date_id} 15:00 must be West (-X)")

            # Midnight must be below horizon
            self.assertFalse(samples[0]["above_horizon"])
            self.assertFalse(samples[0]["south_incident"])

        # ONLY Mar 21 12:00 PST and Dec 21 12:00 PST carry verified Radiance sky IDs
        self.assertEqual(verified_count, 2)
        self.assertEqual(ephem["dates"]["mar21"]["samples"][144]["verified_radiance_sky_id"], "la_equinox_noon_pst")
        self.assertIsNone(ephem["dates"]["jun21"]["samples"][144]["verified_radiance_sky_id"])
        self.assertEqual(ephem["dates"]["dec21"]["samples"][144]["verified_radiance_sky_id"], "la_winter_noon_pst")

        # Summer solstice has early-morning & late-afternoon north-side above-horizon sun (non-incident on south window)
        jun = ephem["dates"]["jun21"]
        self.assertGreater(jun["north_above_horizon_sample_count"], 50)
        jun_0600 = jun["samples"][6 * 12]
        self.assertTrue(jun_0600["above_horizon"])
        self.assertGreater(jun_0600["sun_vector_toward_sun"][1], 0.0)
        self.assertFalse(jun_0600["south_incident"])

    def test_exact_noon_agreement_with_committed_radiance_results(self) -> None:
        ephem = json.loads((DATA_DIR / "solar_ephemeris.json").read_text(encoding="utf-8"))
        results = json.loads((DATA_DIR / "illuminance_results.json").read_text(encoding="utf-8"))
        for date_id, sky_id in (("mar21", "la_equinox_noon_pst"), ("dec21", "la_winter_noon_pst")):
            noon = ephem["dates"][date_id]["samples"][144]
            committed = results["sky_cases"][sky_id]["sun"]
            err = ephem_gen.angle_between_deg(noon["sun_vector_toward_sun"], committed["sun_vector_toward_sun"])
            self.assertLess(err, 1e-4, f"{sky_id} noon drifted by {err} deg")


if __name__ == "__main__":
    unittest.main()
