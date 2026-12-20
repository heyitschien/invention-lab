#!/usr/bin/env python3
"""LW-DAYLIGHT-001 CAD Window Extractor (runs under isolated $CADQUERY_PYTHON).

Reads the frozen 51-component LW-SHADE-002 STEPCAF pose assemblies
(`pose_000.step`, `nominal_025.step`, `pose_060.step`), verifies every pinned
SHA-256 hash, validates the 13 slat rotation matrices (-theta about +X) and
room-space mounting bounds, and exports clean Radiance `.rad` triangle polygon
meshes (meters, centered on south wall Y=0, frame bottom at Z=0.60 m) for
consumption by the separate `$LAB_OPTICS_PYTHON` Honeybee/Radiance process.

Zero Honeybee or Radiance imports here; zero OCP imports in the optics venv.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import sys
import time
from pathlib import Path
from typing import Any

from OCP.BRep import BRep_Tool
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDF import TDF_Label, TDF_LabelSequence
from OCP.TDocStd import TDocStd_Document
from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED
from OCP.TopExp import TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS
from OCP.XCAFDoc import XCAFDoc_DocumentTool

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parents[2]
SCENARIO_PATH = HERE / "scenario.json"

SLAT_Z_MM = [270.0 + 80.0 * i for i in range(13)]
SLAT_PIVOT_Y_MM = -98.0


def require(cond: bool, msg: str) -> None:
    if not cond:
        raise ValueError(msg)


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def expected_rotor_matrix(theta_deg: float, axis_z_mm: float) -> list[list[float]]:
    r = math.radians(-theta_deg)
    c, s = math.cos(r), math.sin(r)
    return [
        [1.0, 0.0, 0.0, 0.0],
        [0.0, c, -s, SLAT_PIVOT_Y_MM],
        [0.0, s, c, float(axis_z_mm)],
        [0.0, 0.0, 0.0, 1.0],
    ]


def load_stepcaf_assembly(step_path: Path) -> tuple[dict[str, Any], dict[str, list[list[float]]]]:
    doc = TDocStd_Document(TCollection_ExtendedString("LW-DAYLIGHT-001"))
    reader = STEPCAFControl_Reader()
    reader.SetNameMode(True)
    require(reader.ReadFile(str(step_path)) == IFSelect_RetDone, f"Failed to read STEP: {step_path}")
    require(reader.Transfer(doc), f"Failed to transfer STEPCAF doc: {step_path}")
    tool = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
    roots = TDF_LabelSequence()
    tool.GetFreeShapes(roots)
    require(roots.Length() == 1, f"Expected 1 assembly root in {step_path}")
    top = roots.Value(1)
    children = TDF_LabelSequence()
    tool.GetComponents_s(top, children, False)

    shapes: dict[str, Any] = {}
    matrices: dict[str, list[list[float]]] = {}
    for idx in range(1, children.Length() + 1):
        child = children.Value(idx)
        defn = TDF_Label()
        require(tool.GetReferredShape_s(child, defn), "STEP occurrence missing definition")
        name_attr = TDataStd_Name()
        require(defn.FindAttribute(TDataStd_Name.GetID_s(), name_attr), "STEP definition missing name")
        part_id = name_attr.Get().ToExtString()
        loc = tool.GetLocation_s(child)
        trsf = loc.Transformation()
        mat = [[float(trsf.Value(r, c)) for c in range(1, 5)] for r in range(1, 4)] + [[0.0, 0.0, 0.0, 1.0]]
        shapes[part_id] = tool.GetShape_s(defn).Located(loc)
        matrices[part_id] = mat
    return shapes, matrices


def tessellate_shape_to_room_triangles(
    shape: Any,
    scale_mm_to_m: float,
    x_offset_m: float,
    y_offset_m: float,
    z_offset_m: float,
    linear_deflection_mm: float = 0.5,
    angular_deflection_rad: float = 0.35,
) -> tuple[list[tuple[tuple[float, float, float], tuple[float, float, float], tuple[float, float, float]]], float, list[list[float]]]:
    """Tessellate an OCCT solid into room-space (meters) non-degenerate triangles."""
    BRepMesh_IncrementalMesh(shape, linear_deflection_mm, False, angular_deflection_rad, True)
    tris: list[tuple[tuple[float, float, float], tuple[float, float, float], tuple[float, float, float]]] = []
    total_area_m2 = 0.0
    min_pt = [float("inf"), float("inf"), float("inf")]
    max_pt = [float("-inf"), float("-inf"), float("-inf")]

    exp = TopExp_Explorer(shape, TopAbs_FACE)
    while exp.More():
        face = TopoDS.Face_s(exp.Current())
        loc = TopLoc_Location()
        tri = BRep_Tool.Triangulation_s(face, loc)
        if tri is not None:
            trsf = loc.Transformation()
            reversed_orient = face.Orientation() == TopAbs_REVERSED
            n_nodes = tri.NbNodes()
            pts: list[tuple[float, float, float]] = [(0.0, 0.0, 0.0)] * (n_nodes + 1)
            for i in range(1, n_nodes + 1):
                p = tri.Node(i).Transformed(trsf)
                rx = p.X() * scale_mm_to_m + x_offset_m
                ry = p.Y() * scale_mm_to_m + y_offset_m
                rz = p.Z() * scale_mm_to_m + z_offset_m
                pts[i] = (rx, ry, rz)
                if rx < min_pt[0]:
                    min_pt[0] = rx
                if ry < min_pt[1]:
                    min_pt[1] = ry
                if rz < min_pt[2]:
                    min_pt[2] = rz
                if rx > max_pt[0]:
                    max_pt[0] = rx
                if ry > max_pt[1]:
                    max_pt[1] = ry
                if rz > max_pt[2]:
                    max_pt[2] = rz

            for t_idx in range(1, tri.NbTriangles() + 1):
                n1, n2, n3 = tri.Triangle(t_idx).Get()
                if reversed_orient:
                    n2, n3 = n3, n2
                a, b, c = pts[n1], pts[n2], pts[n3]
                # Cross product to skip degenerate slivers
                ux, uy, uz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
                vx, vy, vz = c[0] - a[0], c[1] - a[1], c[2] - a[2]
                cx = uy * vz - uz * vy
                cy = uz * vx - ux * vz
                cz = ux * vy - uy * vx
                area = 0.5 * math.sqrt(cx * cx + cy * cy + cz * cz)
                if area < 1e-10:
                    continue
                total_area_m2 += area
                tris.append((a, b, c))
        exp.Next()
    return tris, total_area_m2, [min_pt, max_pt]


def write_rad_polygons(
    path: Path,
    modifier_name: str,
    part_triangles: dict[str, list[tuple[tuple[float, float, float], tuple[float, float, float], tuple[float, float, float]]]],
    header_comment: str,
) -> int:
    lines: list[str] = [f"# {header_comment}", f"# Modifier: {modifier_name}", ""]
    count = 0
    for part_id in sorted(part_triangles.keys()):
        safe_id = part_id.replace(".", "_")
        for idx, (a, b, c) in enumerate(part_triangles[part_id], start=1):
            lines.append(f"{modifier_name} polygon {safe_id}_t{idx}")
            lines.append("0")
            lines.append("0")
            lines.append("9")
            lines.append(f"  {a[0]:.6f} {a[1]:.6f} {a[2]:.6f}")
            lines.append(f"  {b[0]:.6f} {b[1]:.6f} {b[2]:.6f}")
            lines.append(f"  {c[0]:.6f} {c[1]:.6f} {c[2]:.6f}")
            count += 1
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return count


def extract_all_poses(out_dir: Path, scenario_path: Path = SCENARIO_PATH, repo_root: Path = REPO_ROOT) -> dict[str, Any]:
    t0 = time.monotonic()
    scenario = json.loads(scenario_path.read_text(encoding="utf-8"))
    cad_src = scenario["cad_source"]
    xform = scenario["coordinate_contract"]["cad_to_room_transform"]
    scale = float(xform["units_scale_mm_to_m"])
    x_off = float(xform["x_offset_m"])
    y_off = float(xform["y_offset_m"])
    z_off = float(xform["z_offset_m"])
    excluded_glazing = set(cad_src["excluded_glazing_parts"])

    # 1. Verify all pinned frozen CAD hashes (fail-closed)
    verified_hashes: dict[str, str] = {}
    for rel_path, expected_sha in sorted(cad_src["pinned_hashes"].items()):
        full_path = repo_root / rel_path
        require(full_path.is_file(), f"Missing frozen CAD source file: {rel_path}")
        actual_sha = sha256_file(full_path)
        require(
            actual_sha == expected_sha,
            f"SHA-256 mismatch for {rel_path}: expected {expected_sha}, got {actual_sha}",
        )
        verified_hashes[rel_path] = actual_sha

    out_dir.mkdir(parents=True, exist_ok=True)
    pose_specs = [
        ("pose_000", 0.0, repo_root / "experiments/invention-lab/lw-shade-002/public/assets/pose_000.step"),
        ("nominal_025", 25.0, repo_root / "experiments/invention-lab/lw-shade-002/public/assets/nominal_025.step"),
        ("pose_060", 60.0, repo_root / "experiments/invention-lab/lw-shade-002/public/assets/pose_060.step"),
    ]

    manifest_poses: dict[str, Any] = {}
    frame_rad_written = False
    frame_info: dict[str, Any] = {}

    for pose_id, theta_deg, step_path in pose_specs:
        shapes, matrices = load_stepcaf_assembly(step_path)
        require(
            len(shapes) == cad_src["expected_part_count"],
            f"{pose_id}: expected {cad_src['expected_part_count']} solids, got {len(shapes)}",
        )
        slat_ids = sorted(k for k in shapes if k.startswith("shade.slat_rotor_"))
        require(
            len(slat_ids) == cad_src["expected_slat_count"],
            f"{pose_id}: expected {cad_src['expected_slat_count']} slats, got {len(slat_ids)}",
        )

        # Verify exact CAD -theta rotation matrix on all 13 slats
        max_mat_err = 0.0
        for idx, sid in enumerate(slat_ids):
            exp_m = expected_rotor_matrix(theta_deg, SLAT_Z_MM[idx])
            act_m = matrices[sid]
            for r in range(4):
                for c in range(4):
                    max_mat_err = max(max_mat_err, abs(act_m[r][c] - exp_m[r][c]))
        require(max_mat_err <= 1e-6, f"{pose_id}: slat rotation matrix drift {max_mat_err} > 1e-6")

        # Export opaque frame/vent/hardware solids once from pose_000 (static across poses; also verify moving coupler/crank per pose)
        # Note: coupler bar & cranks move slightly with pose, so export ALL 35 non-slat non-glazing opaque parts per pose for exact CAD fidelity!
        non_slat_opaque_ids = sorted(
            k for k in shapes if (k not in excluded_glazing and not k.startswith("shade.slat_rotor_"))
        )
        require(len(non_slat_opaque_ids) == 35, f"{pose_id}: expected 35 non-slat opaque solids, got {len(non_slat_opaque_ids)}")

        frame_tris: dict[str, Any] = {}
        frame_area = 0.0
        frame_bounds_check: dict[str, Any] = {}
        for pid in non_slat_opaque_ids:
            tris, area, bounds = tessellate_shape_to_room_triangles(shapes[pid], scale, x_off, y_off, z_off)
            frame_tris[pid] = tris
            frame_area += area
            if pid == "window.frame":
                frame_bounds_check = {"min_m": bounds[0], "max_m": bounds[1]}
                # Verify exact mounting: X in [-0.6, +0.6], Y in [-0.05, +0.035], Z in [0.6, 2.1] within 0.5 mm
                exp_min = [-0.6, -0.05, 0.6]
                exp_max = [0.6, 0.035, 2.1]
                for i in range(3):
                    require(abs(bounds[0][i] - exp_min[i]) <= 0.0005, f"window.frame min[{i}] mismatch: {bounds[0][i]}")
                    require(abs(bounds[1][i] - exp_max[i]) <= 0.0005, f"window.frame max[{i}] mismatch: {bounds[1][i]}")

        slat_tris: dict[str, Any] = {}
        slat_area = 0.0
        for sid in slat_ids:
            tris, area, _ = tessellate_shape_to_room_triangles(shapes[sid], scale, x_off, y_off, z_off)
            slat_tris[sid] = tris
            slat_area += area

        frame_rad = out_dir / f"{pose_id}_frame_hardware.rad"
        slats_rad = out_dir / f"{pose_id}_slats.rad"
        n_frame_tris = write_rad_polygons(
            frame_rad,
            "cad_frame_20",
            frame_tris,
            f"LW-DAYLIGHT-001 {pose_id} — 35 opaque CAD frame/vent/hardware solids (meters, mounted Z=0.60 m)",
        )
        n_slat_tris = write_rad_polygons(
            slats_rad,
            "cad_slat_50",
            slat_tris,
            f"LW-DAYLIGHT-001 {pose_id} — 13 CAD slats at {theta_deg} deg (-theta about +X, meters)",
        )

        manifest_poses[pose_id] = {
            "slat_angle_deg": theta_deg,
            "part_count_total": len(shapes),
            "excluded_glazing_count": len(excluded_glazing),
            "frame_hardware_solid_count": len(non_slat_opaque_ids),
            "slat_solid_count": len(slat_ids),
            "max_slat_rotation_matrix_err": max_mat_err,
            "window_frame_bounds_room_m": frame_bounds_check,
            "frame_hardware_rad": frame_rad.name,
            "frame_hardware_triangles": n_frame_tris,
            "frame_hardware_area_m2": round(frame_area, 6),
            "frame_hardware_sha256": sha256_file(frame_rad),
            "slats_rad": slats_rad.name,
            "slats_triangles": n_slat_tris,
            "slats_area_m2": round(slat_area, 6),
            "slats_sha256": sha256_file(slats_rad),
        }

    manifest = {
        "schema_version": 1,
        "id": "LW-DAYLIGHT-001-CAD-EXTRACTION",
        "elapsed_sec": round(time.monotonic() - t0, 3),
        "verified_source_hashes": verified_hashes,
        "poses": manifest_poses,
    }
    (out_dir / "cad_extraction_manifest.json").write_text(
        json.dumps(manifest, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    return manifest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Extract frozen LW-SHADE-002 51-part STEP poses to Radiance .rad.")
    parser.add_argument("--out", type=Path, required=True, help="Output directory for extracted .rad files and manifest.")
    args = parser.parse_args(argv)
    manifest = extract_all_poses(args.out)
    print(json.dumps(manifest, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
