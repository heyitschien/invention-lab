#!/usr/bin/env python3
"""Focused contract, dataset integrity, and negative-control tests for LW-DAYLIGHT-001."""

from __future__ import annotations

import csv
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA_DIR = HERE / "public" / "data"
sys.path.insert(0, str(HERE))
import daylight  # noqa: E402


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


class ScenarioAndDatasetContractTests(unittest.TestCase):
    def test_scenario_and_workplane_grid_contract(self) -> None:
        sc = daylight.load_scenario()
        self.assertEqual(sc["id"], "LW-DAYLIGHT-001")
        self.assertEqual(sc["room"]["width_x_m"], 4.0)
        self.assertEqual(sc["room"]["depth_y_m"], 5.0)
        self.assertEqual(sc["room"]["height_z_m"], 2.7)
        self.assertEqual(sc["room"]["window_frame_bottom_z_m"], 0.6)
        self.assertEqual(sc["cad_source"]["expected_part_count"], 51)
        self.assertEqual(sc["cad_source"]["expected_slat_count"], 13)

        sensors = daylight.build_workplane_sensors(sc)
        self.assertEqual(len(sensors), 285)
        self.assertEqual(sensors[0]["position_room_m"], [-1.75, 0.25, 0.8])
        self.assertEqual(sensors[-1]["position_room_m"], [1.75, 4.75, 0.8])
        # Verify Three.js mapping [X, Z, -Y]
        self.assertEqual(sensors[0]["position_threejs_m"], [-1.75, 0.8, -0.25])

    def test_negative_controls_invalid_state_and_night(self) -> None:
        sc = daylight.load_scenario()
        with self.assertRaises(ValueError):
            daylight.validate_slat_state_id("pose_090", sc)
        # Night check requires ladybug; run when optics venv active
        if daylight.benchmark.probe_environment()["honeybee_ready"]:
            with self.assertRaises(ValueError):
                daylight.compute_ladybug_sun(34.0522, -118.2437, -8.0, 3, 21, 0.0)

    def test_generated_viewer_datasets_match_manifest_and_gates(self) -> None:
        manifest_path = DATA_DIR / "manifest.json"
        self.assertTrue(manifest_path.is_file(), "Missing public/data/manifest.json")
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        self.assertEqual(manifest["status"], "PASS")
        self.assertEqual(manifest["scenario_sha256"], _sha256(HERE / "scenario.json"))

        # Verify every committed output file matches its recorded SHA-256 and byte count
        for fname, meta in manifest["outputs"].items():
            fpath = DATA_DIR / fname
            self.assertTrue(fpath.is_file(), f"Missing output file: {fname}")
            self.assertEqual(fpath.stat().st_size, meta["bytes"])
            self.assertEqual(_sha256(fpath), meta["sha256"])

        # Verify frozen CAD source files match pinned hashes
        for rel_path, expected_sha in manifest["verified_cad_source_hashes"].items():
            p = daylight.REPO_ROOT / rel_path
            self.assertTrue(p.is_file(), f"Missing frozen CAD source: {rel_path}")
            self.assertEqual(_sha256(p), expected_sha)

        # Verify cross-file bundle_id and scenario_sha256 binding (rejects mixed-version bundles)
        room_geom = json.loads((DATA_DIR / "room_geometry.json").read_text(encoding="utf-8"))
        results = json.loads((DATA_DIR / "illuminance_results.json").read_text(encoding="utf-8"))
        self.assertTrue(manifest.get("bundle_id", "").startswith("lw-daylight-001-"))
        self.assertEqual(room_geom["bundle_id"], manifest["bundle_id"])
        self.assertEqual(results["bundle_id"], manifest["bundle_id"])
        self.assertEqual(room_geom["scenario_sha256"], manifest["scenario_sha256"])
        self.assertEqual(results["scenario_sha256"], manifest["scenario_sha256"])
        self.assertEqual(len(room_geom["simulation_component_contract"]["slats_removed_hidden_part_ids"]), 13)
        self.assertEqual(room_geom["simulation_component_contract"]["slats_removed_retained_opaque_count"], 35)

        # Verify scientific gates in illuminance_results.json
        self.assertEqual(results["status"], "PASS")
        self.assertTrue(results["m1_direct_crosscheck"]["passed"])
        self.assertTrue(results["convergence_audit"]["passed"])
        self.assertTrue(results["negative_controls"]["passed"])

        # Verify single-sun invariant across all sky cases
        for cid, cdata in results["sky_cases"].items():
            sv = cdata["single_sun_verification"]
            self.assertEqual(sv["source_sun_count"], 1, f"{cid}: expected single sun source")
            self.assertLessEqual(sv["ladybug_vs_gensky_sun_angle_deg"], 0.01)
            for sid in ("slats_removed", "pose_000", "nominal_025", "pose_060"):
                self.assertEqual(len(cdata["states"][sid]["standard_total"]["sensor_lux"]), 285)
                self.assertEqual(len(cdata["states"][sid]["direct_only"]["sensor_lux"]), 285)

        # Verify tidy CSV row count: 2 sky cases x 4 states x 285 sensors = 2280 rows
        with (DATA_DIR / "illuminance_grid.csv").open("r", encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        self.assertEqual(len(rows), 2 * 4 * 285)

    def test_tampered_cad_hash_fails_closed(self) -> None:
        sc = daylight.load_scenario()
        sc["cad_source"]["pinned_hashes"]["experiments/invention-lab/lw-shade-002/public/assets/nominal_025.step"] = "0" * 64
        with tempfile.TemporaryDirectory() as tmp:
            bad_sc = Path(tmp) / "bad_scenario.json"
            bad_sc.write_text(json.dumps(sc), encoding="utf-8")
            doc = daylight.run_doctor(scenario_path=bad_sc)
            self.assertFalse(doc["frozen_cad_hashes_verified"])
            self.assertFalse(doc["ready"])


if __name__ == "__main__":
    unittest.main()
