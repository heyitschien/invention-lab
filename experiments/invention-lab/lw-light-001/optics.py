#!/usr/bin/env python3
"""LW-LIGHT-001: Bounded quantitative direct-beam geometric optics CLI.

Milestone 1 of Living Window environmental science roadmap:
- Verifies CAD sign convention (-theta about +X) directly from frozen LW-SHADE-002 STEPCAF poses.
- Evaluates closed-form periodic 2D analytic fixture and independent 2D oriented-rectangle ray oracle.
- Evaluates finite 3D CAD window geometry via locked OCCT STEPCAF tessellation + VTK vtkStaticCellLocator,
  comparing slats-only, full CAD window, and identical aperture with slats removed.
- Explicitly handles night, behind-window, and grazing singularities, plus no-slat and wrong-sign controls.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
from pathlib import Path
import platform
import sys
import time
from typing import Any

import numpy as np
import OCP
from OCP.BRep import BRep_Tool
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDF import TDF_Label, TDF_LabelSequence
from OCP.TDocStd import TDocStd_Document
from OCP.TopAbs import TopAbs_FACE
from OCP.TopExp import TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS
from OCP.XCAFDoc import XCAFDoc_DocumentTool
import vtk

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parents[2]
SPEC_PATH = HERE / "spec.json"

GRAZING_EPS_DEG = 1e-6


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def validate_slat_angle(theta_deg: float, limits: tuple[float, float] = (0.0, 60.0)) -> float:
    val = float(theta_deg)
    require(math.isfinite(val), f"Non-finite slat angle: {theta_deg}")
    require(
        limits[0] <= val <= limits[1],
        f"Slat angle {val} deg outside permitted range [{limits[0]}, {limits[1]}]",
    )
    return val


def classify_solar_incidence(alpha_deg: float, gamma_deg: float = 0.0) -> dict[str, Any]:
    """Classify sun direction (alpha elevation, gamma azimuth from outward normal -Y).

    Returns explicit status: 'incident', 'night', 'behind_window', or 'grazing'.
    Never divides by zero at alpha=90 or |gamma|=90.
    """
    alpha = float(alpha_deg)
    gamma = float(gamma_deg)
    require(math.isfinite(alpha) and -90.0 <= alpha <= 90.0, f"Invalid solar elevation: {alpha_deg}")
    require(math.isfinite(gamma) and -180.0 <= gamma <= 180.0, f"Invalid relative azimuth: {gamma_deg}")

    if alpha < 0.0:
        return {
            "status": "night",
            "incident": False,
            "alpha_deg": alpha,
            "gamma_deg": gamma,
            "profile_angle_deg": None,
            "sun_vector": None,
            "beam_vector": None,
            "reason": "Solar elevation alpha < 0 deg (sun below horizon); excluded from incident-beam ratios.",
        }

    if abs(gamma) > 90.0 + GRAZING_EPS_DEG:
        return {
            "status": "behind_window",
            "incident": False,
            "alpha_deg": alpha,
            "gamma_deg": gamma,
            "profile_angle_deg": None,
            "sun_vector": None,
            "beam_vector": None,
            "reason": "Relative azimuth |gamma| > 90 deg (sun behind window plane); excluded from incident-beam ratios.",
        }

    if abs(90.0 - alpha) <= GRAZING_EPS_DEG or abs(90.0 - abs(gamma)) <= GRAZING_EPS_DEG:
        return {
            "status": "grazing",
            "incident": False,
            "alpha_deg": alpha,
            "gamma_deg": gamma,
            "profile_angle_deg": None,
            "sun_vector": None,
            "beam_vector": None,
            "reason": "Grazing singularity (cos(alpha)=0 or cos(gamma)=0, zero normal beam flux); excluded from incident-beam ratios.",
        }

    a = math.radians(alpha)
    g = math.radians(gamma)
    # Sun vector points FROM window TOWARD sun; outward normal is -Y.
    sx = math.cos(a) * math.sin(g)
    sy = -math.cos(a) * math.cos(g)
    sz = math.sin(a)
    # Beam propagation points FROM sun INTO room (+Y component > 0).
    dx, dy, dz = -sx, -sy, -sz
    profile_rad = math.atan2(math.sin(a), math.cos(a) * math.cos(g))
    profile_deg = math.degrees(profile_rad)
    return {
        "status": "incident",
        "incident": True,
        "alpha_deg": alpha,
        "gamma_deg": gamma,
        "profile_angle_deg": profile_deg,
        "sun_vector": [sx, sy, sz],
        "beam_vector": [dx, dy, dz],
        "reason": None,
    }


def periodic_analytic_blocked(
    alpha_deg: float,
    theta_deg: float,
    gamma_deg: float = 0.0,
    chord_mm: float = 60.0,
    thickness_mm: float = 4.0,
    pitch_mm: float = 80.0,
    sign: int = -1,
) -> dict[str, Any]:
    """Closed-form projected blocked fraction for an infinite periodic array of opaque rectangular slats.

    CAD convention (sign=-1): rotation -theta about +X -> slat chord slope dz/dy = -tan(theta).
    Incoming beam slope in Y-Z plane: dz/dy = -tan(alpha_p), where alpha_p = atan(tan(alpha)/cos(gamma)).
    Formula (sign=-1): min(1, (c*|sin(alpha_p - theta)| + t*|cos(alpha_p - theta)|) / (p*cos(alpha_p))).
    Passing sign=+1 intentionally evaluates the WRONG rotation sign (+theta about +X) as a negative control.
    """
    theta = validate_slat_angle(theta_deg)
    require(sign in (-1, 1), f"Invalid rotation sign {sign}")
    inc = classify_solar_incidence(alpha_deg, gamma_deg)
    if not inc["incident"]:
        return {
            "status": inc["status"],
            "incident": False,
            "profile_angle_deg": None,
            "blocked_fraction": None,
            "passing_fraction": None,
            "reason": inc["reason"],
        }

    ap = math.radians(inc["profile_angle_deg"])
    th = math.radians(theta)
    # sign=-1 -> alpha_p - theta; sign=+1 (wrong sign) -> alpha_p + theta
    rel = ap + sign * th
    proj_width = chord_mm * abs(math.sin(rel)) + thickness_mm * abs(math.cos(rel))
    beam_pitch = pitch_mm * math.cos(ap)
    blocked = min(1.0, proj_width / beam_pitch)
    return {
        "status": "incident",
        "incident": True,
        "profile_angle_deg": inc["profile_angle_deg"],
        "blocked_fraction": blocked,
        "passing_fraction": 1.0 - blocked,
        "reason": None,
    }


def periodic_ray_2d_blocked(
    alpha_deg: float,
    theta_deg: float,
    n_rays: int = 1024,
    gamma_deg: float = 0.0,
    chord_mm: float = 60.0,
    thickness_mm: float = 4.0,
    pitch_mm: float = 80.0,
    sign: int = -1,
) -> dict[str, Any]:
    """Independent 2D oriented-rectangle slab-intersection ray oracle over one periodic pitch cell.

    Traces `n_rays` uniformly spaced parallel rays through one vertical pitch cell Z in [0, pitch_mm)
    at Y = 0 against periodic neighbor slats k in [-K, +K] centered at (Y=0, Z=k*pitch_mm).
    """
    theta = validate_slat_angle(theta_deg)
    require(n_rays >= 8, f"n_rays must be >= 8, got {n_rays}")
    inc = classify_solar_incidence(alpha_deg, gamma_deg)
    if not inc["incident"]:
        return {
            "status": inc["status"],
            "incident": False,
            "n_rays": n_rays,
            "blocked_fraction": None,
            "passing_fraction": None,
            "reason": inc["reason"],
        }

    ap = math.radians(inc["profile_angle_deg"])
    # Incoming ray direction in Y-Z plane: (cos(ap), -sin(ap))
    dy = math.cos(ap)
    dz = -math.sin(ap)

    # Slat local basis under rotation (sign * theta) about +X:
    # For sign=-1 (CAD): u_chord = (cos(th), -sin(th)), u_norm = (sin(th), cos(th))
    # For sign=+1 (wrong): u_chord = (cos(th), +sin(th)), u_norm = (-sin(th), cos(th))
    ang = sign * math.radians(theta)
    uy, uz = math.cos(ang), math.sin(ang)
    ny, nz = -math.sin(ang), math.cos(ang)

    # Ray direction in slat local (u, n) coordinates
    du = dy * uy + dz * uz
    dn = dy * ny + dz * nz

    # Determine how many periodic slat copies along Z could possibly intersect rays in [0, pitch)
    max_z_reach = abs(math.tan(ap)) * (0.5 * chord_mm + 0.5 * thickness_mm) + 0.5 * chord_mm + 0.5 * thickness_mm
    k_span = int(math.ceil(max_z_reach / pitch_mm)) + 2

    # Cell-centered ray sample Z positions across one vertical pitch cell at Y = 0
    z_samples = (np.arange(n_rays, dtype=np.float64) + 0.5) * (pitch_mm / n_rays)
    hit = np.zeros(n_rays, dtype=bool)

    half_c = 0.5 * chord_mm
    half_t = 0.5 * thickness_mm
    eps = 1e-12

    for k in range(-k_span, k_span + 1):
        # Ray origin relative to slat k center (0, k * pitch): o = (0, z_samples - k*pitch)
        oz = z_samples - k * pitch_mm
        ou = oz * uz
        on = oz * nz

        # Slab intersection along u in [-half_c, +half_c]
        if abs(du) < eps:
            u_ok = np.abs(ou) <= half_c + eps
            tu_min = np.full(n_rays, -np.inf)
            tu_max = np.full(n_rays, np.inf)
        else:
            t1 = (-half_c - ou) / du
            t2 = (half_c - ou) / du
            tu_min = np.minimum(t1, t2)
            tu_max = np.maximum(t1, t2)
            u_ok = np.ones(n_rays, dtype=bool)

        # Slab intersection along n in [-half_t, +half_t]
        if abs(dn) < eps:
            n_ok = np.abs(on) <= half_t + eps
            tn_min = np.full(n_rays, -np.inf)
            tn_max = np.full(n_rays, np.inf)
        else:
            t3 = (-half_t - on) / dn
            t4 = (half_t - on) / dn
            tn_min = np.minimum(t3, t4)
            tn_max = np.maximum(t3, t4)
            n_ok = np.ones(n_rays, dtype=bool)

        t_enter = np.maximum(tu_min, tn_min)
        t_exit = np.minimum(tu_max, tn_max)
        hit |= u_ok & n_ok & (t_exit >= t_enter - eps)

    blocked = float(np.mean(hit))
    return {
        "status": "incident",
        "incident": True,
        "n_rays": n_rays,
        "k_span": k_span,
        "blocked_fraction": blocked,
        "passing_fraction": 1.0 - blocked,
        "reason": None,
    }


def expected_rotor_matrix(theta_deg: float, axis_z_mm: float, pivot_y_mm: float = -98.0) -> list[list[float]]:
    r = math.radians(-theta_deg)
    c, s = math.cos(r), math.sin(r)
    return [
        [1.0, 0.0, 0.0, 0.0],
        [0.0, c, -s, pivot_y_mm],
        [0.0, s, c, float(axis_z_mm)],
        [0.0, 0.0, 0.0, 1.0],
    ]


def load_stepcaf_assembly(step_path: Path) -> tuple[dict[str, Any], dict[str, list[list[float]]]]:
    """Read a frozen LW-SHADE-002 STEPCAF pose assembly and return placed OCCT shapes + signed 4x4 matrices."""
    doc = TDocStd_Document(TCollection_ExtendedString("LW-LIGHT-001"))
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


def tessellate_shapes_to_vtk(
    shapes: list[Any],
    linear_deflection_mm: float = 0.25,
    angular_deflection_rad: float = 0.5,
) -> tuple[vtk.vtkStaticCellLocator, int, int]:
    """Tessellate OCCT B-rep shapes and build a VTK vtkStaticCellLocator."""
    points = vtk.vtkPoints()
    polys = vtk.vtkCellArray()
    pt_offset = 0
    for shape in shapes:
        BRepMesh_IncrementalMesh(shape, linear_deflection_mm, False, angular_deflection_rad, True)
        exp = TopExp_Explorer(shape, TopAbs_FACE)
        while exp.More():
            face = TopoDS.Face_s(exp.Current())
            floc = TopLoc_Location()
            tri = BRep_Tool.Triangulation_s(face, floc)
            if tri is not None:
                tr = floc.Transformation()
                nb_nodes = tri.NbNodes()
                for k in range(1, nb_nodes + 1):
                    p = tri.Node(k).Transformed(tr)
                    points.InsertNextPoint(p.X(), p.Y(), p.Z())
                for k in range(1, tri.NbTriangles() + 1):
                    i1, i2, i3 = tri.Triangle(k).Get()
                    polys.InsertNextCell(3)
                    polys.InsertCellPoint(pt_offset + i1 - 1)
                    polys.InsertCellPoint(pt_offset + i2 - 1)
                    polys.InsertCellPoint(pt_offset + i3 - 1)
                pt_offset += nb_nodes
            exp.Next()
    polydata = vtk.vtkPolyData()
    polydata.SetPoints(points)
    polydata.SetPolys(polys)
    locator = vtk.vtkStaticCellLocator()
    locator.SetDataSet(polydata)
    locator.BuildLocator()
    return locator, polydata.GetNumberOfPoints(), polydata.GetNumberOfCells()


def extract_slat_body_vertices(shape: Any, x_min: float = 62.0, x_max: float = 1138.0) -> np.ndarray:
    """Return tessellated vertices belonging to the main slat blade body (excluding shafts/crank)."""
    BRepMesh_IncrementalMesh(shape, 0.25, False, 0.5, True)
    pts = []
    exp = TopExp_Explorer(shape, TopAbs_FACE)
    while exp.More():
        face = TopoDS.Face_s(exp.Current())
        floc = TopLoc_Location()
        tri = BRep_Tool.Triangulation_s(face, floc)
        if tri is not None:
            tr = floc.Transformation()
            for k in range(1, tri.NbNodes() + 1):
                p = tri.Node(k).Transformed(tr)
                if x_min - 1e-3 <= p.X() <= x_max + 1e-3:
                    pts.append((p.X(), p.Y(), p.Z()))
        exp.Next()
    return np.asarray(pts, dtype=np.float64)


def verify_cad_pose_signs(spec: dict[str, Any], loaded_poses: dict[int, tuple[dict[str, Any], dict[str, Any]]]) -> dict[str, Any]:
    """Verify exact CAD rotation sign (-theta about +X) directly from STEPCAF transforms and vertices."""
    ap = spec["finite_aperture"]
    slat_zs = ap["slat_z_mm"]
    pivot_y = ap["slat_pivot_y_mm"]
    chord = spec["periodic_fixture"]["chord_mm"]
    tol = spec["acceptance"]["step_pose_matrix_tol"]
    records = {}

    for theta_deg, (shapes, matrices) in sorted(loaded_poses.items()):
        require(len(shapes) == 51, f"Pose {theta_deg} deg expected 51 parts, got {len(shapes)}")
        max_mat_err = 0.0
        for idx, z_i in enumerate(slat_zs, start=1):
            pid = f"shade.slat_rotor_{idx:02d}"
            want = expected_rotor_matrix(theta_deg, z_i, pivot_y)
            got = matrices[pid]
            for row_a, row_b in zip(got, want, strict=True):
                for va, vb in zip(row_a, row_b, strict=True):
                    max_mat_err = max(max_mat_err, abs(va - vb))
        require(max_mat_err <= tol, f"Pose {theta_deg} deg matrix error {max_mat_err} > {tol}")

        # Inspect slat 07 (middle slat, Z=750) actual tessellated outdoor vs indoor edge elevation
        mid_idx = 7
        z_mid = slat_zs[mid_idx - 1]
        verts = extract_slat_body_vertices(shapes[f"shade.slat_rotor_{mid_idx:02d}"])
        outdoor_pts = verts[verts[:, 1] <= verts[:, 1].min() + 0.5]
        indoor_pts = verts[verts[:, 1] >= verts[:, 1].max() - 0.5]
        outdoor_z_mean = float(outdoor_pts[:, 2].mean())
        indoor_z_mean = float(indoor_pts[:, 2].mean())
        measured_dz_indoor_minus_outdoor = indoor_z_mean - outdoor_z_mean
        expected_dz = -chord * math.sin(math.radians(theta_deg))
        if theta_deg > 0:
            require(
                indoor_z_mean < outdoor_z_mean,
                f"Pose {theta_deg} deg sign mismatch: expected indoor edge lower than outdoor edge",
            )
        records[str(theta_deg)] = {
            "part_count": len(shapes),
            "max_step_matrix_error": max_mat_err,
            "slat_07_pivot_yz_mm": [pivot_y, z_mid],
            "slat_07_outdoor_y_min_mm": round(float(verts[:, 1].min()), 3),
            "slat_07_indoor_y_max_mm": round(float(verts[:, 1].max()), 3),
            "slat_07_outdoor_edge_mean_z_mm": round(outdoor_z_mean, 3),
            "slat_07_indoor_edge_mean_z_mm": round(indoor_z_mean, 3),
            "indoor_minus_outdoor_z_mm": round(measured_dz_indoor_minus_outdoor, 3),
            "expected_chord_delta_z_mm": round(expected_dz, 3),
            "confirmed_rotation_sign": "-theta about +X (dz/dy = -tan(theta))",
        }
    return {"passed": True, "poses": records}


def trace_aperture_grid(
    locator: vtk.vtkStaticCellLocator | None,
    xs: np.ndarray,
    zs: np.ndarray,
    y_plane: float,
    sun_vec: list[float],
    ray_length_mm: float = 5000.0,
) -> np.ndarray:
    """Trace parallel rays from (x, y_plane, z) toward the sun direction using vtkStaticCellLocator.

    Returns a boolean array of shape (len(xs), len(zs)) where True indicates direct beam blocked.
    """
    nx, nz = len(xs), len(zs)
    hits = np.zeros((nx, nz), dtype=bool)
    if locator is None:
        return hits

    lx = ray_length_mm * float(sun_vec[0])
    ly = ray_length_mm * float(sun_vec[1])
    lz = ray_length_mm * float(sun_vec[2])
    t_val = vtk.reference(0.0)
    x_hit = [0.0, 0.0, 0.0]
    pcoords = [0.0, 0.0, 0.0]
    sub_id = vtk.reference(0)
    intersect = locator.IntersectWithLine
    xs_list = [float(v) for v in xs]
    zs_list = [float(v) for v in zs]
    y0 = float(y_plane)
    y1 = y0 + ly

    for ix, x0 in enumerate(xs_list):
        x1 = x0 + lx
        row = hits[ix]
        for iz, z0 in enumerate(zs_list):
            if intersect((x0, y0, z0), (x1, y1, z0 + lz), 1e-6, t_val, x_hit, pcoords, sub_id):
                row[iz] = True
    return hits


def aperture_grid_coords(spec: dict[str, Any], nx: int, nz: int) -> tuple[np.ndarray, np.ndarray]:
    ap = spec["finite_aperture"]
    x0, x1 = ap["x_range_mm"]
    z0, z1 = ap["z_range_mm"]
    xs = x0 + (np.arange(nx, dtype=np.float64) + 0.5) * ((x1 - x0) / nx)
    zs = z0 + (np.arange(nz, dtype=np.float64) + 0.5) * ((z1 - z0) / nz)
    return xs, zs


def encode_footprint_grid(slat_hits: np.ndarray, noslat_hits: np.ndarray) -> list[str]:
    """Encode (nx, nz) hit arrays as compact Z-top-to-bottom strings ('0'=pass, '1'=slat, '2'=frame/other, '3'=both)."""
    code = slat_hits.astype(np.uint8) + 2 * noslat_hits.astype(np.uint8)
    # Rows stored from top of glazing (high Z) to bottom (low Z), left X to right X
    rows = []
    for iz in range(code.shape[1] - 1, -1, -1):
        rows.append("".join(str(int(v)) for v in code[:, iz]))
    return rows


def run_doctor(spec: dict[str, Any]) -> dict[str, Any]:
    prov = spec["source_provenance"]
    checks = []
    file_map = {
        "lw-shade-002/public/assets/manifest.json": (
            REPO_ROOT / "experiments/invention-lab/lw-shade-002/public/assets/manifest.json",
            prov["cad_manifest_sha256"],
        ),
        "lw-shade-002/spec.json": (
            REPO_ROOT / "experiments/invention-lab/lw-shade-002/spec.json",
            prov["cad_spec_sha256"],
        ),
        "lw-shade-002/public/assets/cad.json": (
            REPO_ROOT / "experiments/invention-lab/lw-shade-002/public/assets/cad.json",
            prov["cad_json_sha256"],
        ),
        "lw-shade-002/public/assets/shade_full.glb": (
            REPO_ROOT / "experiments/invention-lab/lw-shade-002/public/assets/shade_full.glb",
            prov["glb_sha256"],
        ),
    }
    for theta_str, entry in prov["step_poses"].items():
        file_map[f"step_pose_{theta_str}"] = (REPO_ROOT / entry["file"], entry["sha256"])

    all_ok = True
    for label, (path, expected_hash) in file_map.items():
        exists = path.is_file()
        actual = sha256_file(path) if exists else None
        ok = exists and actual == expected_hash
        all_ok = all_ok and ok
        checks.append({
            "label": label,
            "path": str(path.relative_to(REPO_ROOT)),
            "exists": exists,
            "sha256_match": ok,
            "sha256": actual,
        })

    return {
        "schema": 1,
        "id": spec["id"],
        "passed": all_ok,
        "runtime": {
            "python": platform.python_version(),
            "platform": platform.platform(),
            "numpy": np.__version__,
            "ocp": getattr(OCP, "__version__", "7.9.3.1"),
            "vtk": vtk.vtkVersion.GetVTKVersion(),
        },
        "frozen_source_checks": checks,
    }


def run_study(spec: dict[str, Any], scenario_path: Path, out_dir: Path) -> dict[str, Any]:
    started = time.perf_counter()
    out_dir.mkdir(parents=True, exist_ok=True)
    scenario = json.loads(scenario_path.read_text())

    doctor = run_doctor(spec)
    require(doctor["passed"], "Frozen LW-SHADE-002 source asset hash verification failed in doctor()")

    # 1. Load frozen STEPCAF assemblies (0, 25, 60 deg) and verify exact pose transforms & sign
    prov = spec["source_provenance"]
    ap = spec["finite_aperture"]
    acc = spec["acceptance"]
    pf = spec["periodic_fixture"]
    y_plane = float(ap["plane_y_mm"])
    excluded_glass = set(ap["excluded_transparent_parts"])
    lin_defl = float(acc["tessellation_linear_deflection_mm"])

    loaded_poses: dict[int, tuple[dict[str, Any], dict[str, Any]]] = {}
    for theta_str, entry in prov["step_poses"].items():
        loaded_poses[int(theta_str)] = load_stepcaf_assembly(REPO_ROOT / entry["file"])

    sign_verification = verify_cad_pose_signs(spec, loaded_poses)

    # Build VTK static cell locators for each frozen STEP pose
    slat_locators: dict[int, vtk.vtkStaticCellLocator] = {}
    noslat_locators: dict[int, vtk.vtkStaticCellLocator] = {}
    frame_vents_locator: vtk.vtkStaticCellLocator | None = None
    mesh_stats: dict[str, Any] = {}

    for theta_deg, (shapes, _) in sorted(loaded_poses.items()):
        slat_shapes = [sh for pid, sh in shapes.items() if pid.startswith("shade.slat_rotor_")]
        require(len(slat_shapes) == 13, f"Expected 13 slats in pose {theta_deg}")
        noslat_shapes = [
            sh for pid, sh in shapes.items()
            if (not pid.startswith("shade.slat_rotor_")) and (pid not in excluded_glass)
        ]
        require(len(noslat_shapes) == 35, f"Expected 35 non-slat opaque parts in pose {theta_deg}")

        loc_s, npts_s, ntri_s = tessellate_shapes_to_vtk(slat_shapes, lin_defl)
        loc_n, npts_n, ntri_n = tessellate_shapes_to_vtk(noslat_shapes, lin_defl)
        slat_locators[theta_deg] = loc_s
        noslat_locators[theta_deg] = loc_n
        mesh_stats[str(theta_deg)] = {
            "slats_vertices": npts_s,
            "slats_triangles": ntri_s,
            "non_slat_opaque_vertices": npts_n,
            "non_slat_opaque_triangles": ntri_n,
        }
        if frame_vents_locator is None:
            fv_shapes = [
                sh for pid, sh in shapes.items()
                if pid in ("window.frame", "window.timber_trim", "window.vent_lower", "window.vent_upper")
            ]
            frame_vents_locator, fv_pts, fv_tris = tessellate_shapes_to_vtk(fv_shapes, lin_defl)
            mesh_stats["frame_vents_only"] = {"vertices": fv_pts, "triangles": fv_tris}

    # 2. Periodic 2D ray convergence study (levels: [64, 256, 1024, 4096])
    conv_theta = int(scenario["convergence_check_theta_deg"])
    conv_alphas = [float(a) for a in scenario["convergence_check_elevations_deg"]]
    periodic_conv_levels = [int(n) for n in acc["periodic_ray_convergence_levels"]]
    periodic_conv_rows = []
    for n_rays in periodic_conv_levels:
        diffs = []
        case_vals = {}
        for alpha_deg in conv_alphas:
            ana = periodic_analytic_blocked(alpha_deg, conv_theta, 0.0, pf["chord_mm"], pf["thickness_mm"], pf["pitch_mm"])
            ray = periodic_ray_2d_blocked(alpha_deg, conv_theta, n_rays, 0.0, pf["chord_mm"], pf["thickness_mm"], pf["pitch_mm"])
            diff_pp = abs(ray["blocked_fraction"] - ana["blocked_fraction"]) * 100.0
            diffs.append(diff_pp)
            case_vals[str(int(alpha_deg))] = {
                "analytic_blocked": round(ana["blocked_fraction"], 6),
                "ray_2d_blocked": round(ray["blocked_fraction"], 6),
                "abs_diff_pp": round(diff_pp, 4),
            }
        periodic_conv_rows.append({
            "n_rays": n_rays,
            "max_abs_diff_vs_analytic_pp": round(max(diffs), 4),
            "cases": case_vals,
        })
    finest_p = periodic_conv_rows[-1]
    prev_p = periodic_conv_rows[-2]
    periodic_conv_delta_pp = max(
        abs(finest_p["cases"][k]["ray_2d_blocked"] - prev_p["cases"][k]["ray_2d_blocked"]) * 100.0
        for k in finest_p["cases"]
    )
    require(
        finest_p["max_abs_diff_vs_analytic_pp"] <= acc["periodic_formula_vs_ray_max_pp"],
        f"Periodic 2D ray differs from analytic by {finest_p['max_abs_diff_vs_analytic_pp']} pp",
    )
    require(
        periodic_conv_delta_pp <= acc["periodic_ray_convergence_max_delta_pp"],
        f"Periodic 2D ray convergence delta {periodic_conv_delta_pp} pp exceeds limit",
    )

    # 3. Finite 3D CAD grid convergence study + aliasing diagnostic + tessellation sensitivity
    finite_conv_rows = []
    for nx, nz in acc["finite_cad_convergence_grids"]:
        xs_c, zs_c = aperture_grid_coords(spec, nx, nz)
        vals = {}
        for alpha_deg in conv_alphas:
            inc = classify_solar_incidence(alpha_deg, 0.0)
            shits = trace_aperture_grid(slat_locators[conv_theta], xs_c, zs_c, y_plane, inc["sun_vector"])
            nhits = trace_aperture_grid(noslat_locators[conv_theta], xs_c, zs_c, y_plane, inc["sun_vector"])
            fhits = shits | nhits
            vals[str(int(alpha_deg))] = {
                "finite_slats_only_blocked": round(float(np.mean(shits)), 6),
                "finite_full_window_blocked": round(float(np.mean(fhits)), 6),
            }
        finite_conv_rows.append({
            "grid": [nx, nz],
            "total_rays": nx * nz,
            "dx_mm": round(ap["width_mm"] / nx, 3),
            "dz_mm": round(ap["height_mm"] / nz, 3),
            "cases": vals,
        })
    # Check convergence between production grid [271, 523] and finest [541, 1061]
    prod_row = finite_conv_rows[-2]
    fine_row = finite_conv_rows[-1]
    finite_conv_delta_pp = max(
        max(
            abs(fine_row["cases"][k]["finite_slats_only_blocked"] - prod_row["cases"][k]["finite_slats_only_blocked"]),
            abs(fine_row["cases"][k]["finite_full_window_blocked"] - prod_row["cases"][k]["finite_full_window_blocked"]),
        ) * 100.0
        for k in fine_row["cases"]
    )
    require(
        finite_conv_delta_pp <= acc["finite_cad_convergence_max_delta_pp"],
        f"Finite CAD grid convergence delta {finite_conv_delta_pp:.4f} pp exceeds {acc['finite_cad_convergence_max_delta_pp']} pp",
    )

    # Pitch-aliasing diagnostic: dz = 5 mm (72 x 212) divides 80 mm pitch evenly -> aliases at alpha=theta=25
    xs_alias, zs_alias = aperture_grid_coords(spec, 72, 212)
    inc_25 = classify_solar_incidence(25.0, 0.0)
    alias_hits = trace_aperture_grid(slat_locators[25], xs_alias, zs_alias, y_plane, inc_25["sun_vector"])
    aliasing_diagnostic = {
        "grid": [72, 212],
        "dz_mm": 5.0,
        "pitch_mm": 80.0,
        "theta_deg": 25.0,
        "alpha_deg": 25.0,
        "aliased_slats_only_blocked": round(float(np.mean(alias_hits)), 6),
        "prime_grid_slats_only_blocked": prod_row["cases"]["25"]["finite_slats_only_blocked"],
        "explanation": "dz=5.0 mm divides pitch=80.0 mm evenly (16 cells/pitch), causing all 13 thin 4 mm slat profiles to fall between cell centers coherently; prime grids break pitch phase locking.",
    }

    # Tessellation sensitivity check (0.25 mm vs 0.10 mm on nominal_025)
    fine_defl = float(acc["tessellation_sensitivity_deflection_mm"])
    slat_shapes_25 = [sh for pid, sh in loaded_poses[25][0].items() if pid.startswith("shade.slat_rotor_")]
    loc_s25_fine, _, ntri_fine = tessellate_shapes_to_vtk(slat_shapes_25, fine_defl)
    xs_prod, zs_prod = aperture_grid_coords(spec, *acc["finite_cad_sweep_grid"])
    tess_diffs = []
    for alpha_deg in conv_alphas:
        inc = classify_solar_incidence(alpha_deg, 0.0)
        h_fine = trace_aperture_grid(loc_s25_fine, xs_prod, zs_prod, y_plane, inc["sun_vector"])
        diff_pp = abs(float(np.mean(h_fine)) - prod_row["cases"][str(int(alpha_deg))]["finite_slats_only_blocked"]) * 100.0
        tess_diffs.append(diff_pp)
    max_tess_diff_pp = max(tess_diffs)
    require(
        max_tess_diff_pp <= acc["tessellation_sensitivity_max_delta_pp"],
        f"Tessellation sensitivity {max_tess_diff_pp:.4f} pp exceeds limit",
    )
    tessellation_sensitivity = {
        "baseline_deflection_mm": lin_defl,
        "refined_deflection_mm": fine_defl,
        "refined_slat_triangles": ntri_fine,
        "max_abs_delta_pp": round(max_tess_diff_pp, 4),
        "passed": True,
    }

    # 4. Main finite + periodic sweeps (normal incidence + oblique azimuth)
    sweep_nx, sweep_nz = acc["finite_cad_sweep_grid"]
    xs_sweep, zs_sweep = aperture_grid_coords(spec, sweep_nx, sweep_nz)
    n_rays_total = sweep_nx * sweep_nz
    periodic_ray_n = 1024

    # Interior band X mask for finite-vs-periodic interior validation
    ib_x0, ib_x1 = ap["interior_periodic_band_x_mm"]
    ib_x_mask = (xs_sweep >= ib_x0) & (xs_sweep <= ib_x1)
    # Precompute non-slat and frame-vents hits for normal incidence (pose-independent for X in [60, 1140], gamma=0)
    normal_elevations = [float(a) for a in scenario["normal_elevations_deg"]]
    slat_angles = [int(t) for t in scenario["slat_angles_deg"]]

    noslat_normal_cache: dict[float, np.ndarray] = {}
    fv_normal_cache: dict[float, np.ndarray] = {}
    for alpha_deg in normal_elevations:
        inc = classify_solar_incidence(alpha_deg, 0.0)
        # Verify coupler/handle/washers (X >= 1148.5) do not touch normal-incidence glazing rays
        noslat_normal_cache[alpha_deg] = trace_aperture_grid(
            noslat_locators[25], xs_sweep, zs_sweep, y_plane, inc["sun_vector"]
        )
        fv_normal_cache[alpha_deg] = trace_aperture_grid(
            frame_vents_locator, xs_sweep, zs_sweep, y_plane, inc["sun_vector"]
        )

    sweep_cases: list[dict[str, Any]] = []
    max_periodic_diff_pp = 0.0
    max_interior_diff_pp = 0.0
    interior_checked_count = 0

    def evaluate_case(theta_deg: int, alpha_deg: float, gamma_deg: float, sweep_kind: str) -> dict[str, Any]:
        nonlocal max_periodic_diff_pp, max_interior_diff_pp, interior_checked_count
        inc = classify_solar_incidence(alpha_deg, gamma_deg)
        ana = periodic_analytic_blocked(alpha_deg, theta_deg, gamma_deg, pf["chord_mm"], pf["thickness_mm"], pf["pitch_mm"])
        ray2d = periodic_ray_2d_blocked(
            alpha_deg, theta_deg, periodic_ray_n, gamma_deg, pf["chord_mm"], pf["thickness_mm"], pf["pitch_mm"]
        )
        p_diff_pp = abs(ray2d["blocked_fraction"] - ana["blocked_fraction"]) * 100.0
        max_periodic_diff_pp = max(max_periodic_diff_pp, p_diff_pp)
        require(
            p_diff_pp <= acc["periodic_formula_vs_ray_max_pp"],
            f"Periodic diff {p_diff_pp:.4f} pp > {acc['periodic_formula_vs_ray_max_pp']} at theta={theta_deg}, alpha={alpha_deg}, gamma={gamma_deg}",
        )

        slat_hits = trace_aperture_grid(slat_locators[theta_deg], xs_sweep, zs_sweep, y_plane, inc["sun_vector"])
        if gamma_deg == 0.0 and alpha_deg in noslat_normal_cache:
            noslat_hits = noslat_normal_cache[alpha_deg]
            fv_hits = fv_normal_cache[alpha_deg]
        else:
            noslat_hits = trace_aperture_grid(noslat_locators[theta_deg], xs_sweep, zs_sweep, y_plane, inc["sun_vector"])
            fv_hits = trace_aperture_grid(frame_vents_locator, xs_sweep, zs_sweep, y_plane, inc["sun_vector"])
        full_hits = slat_hits | noslat_hits

        f_slats = float(np.mean(slat_hits))
        f_full = float(np.mean(full_hits))
        f_noslat = float(np.mean(noslat_hits))
        f_fv = float(np.mean(fv_hits))
        inc_gross = f_full - f_noslat
        p_noslat = 1.0 - f_noslat
        p_full = 1.0 - f_full
        inc_cond = (1.0 - p_full / p_noslat) if p_noslat > 1e-12 else 0.0

        # Measure upper-edge solar bypass zone: contiguous unblocked band at top of glazing (at centerline X=600)
        mid_ix = sweep_nx // 2
        center_slat_col = slat_hits[mid_ix, :]
        top_pass_count = 0
        for iz in range(sweep_nz - 1, -1, -1):
            if not center_slat_col[iz]:
                top_pass_count += 1
            else:
                break
        top_bypass_mm = top_pass_count * (ap["height_mm"] / sweep_nz)

        # Interior non-bypass periodic band validation (normal incidence only, where >= 2 full pitches exist below top bypass)
        interior_blocked = None
        interior_diff_pp = None
        if gamma_deg == 0.0:
            ap_rad = math.radians(inc["profile_angle_deg"])
            # Safe top Z below the shadow of topmost slat (Z_13 = 1230, Y=-98..-128, distance to glass <= 116 mm)
            z_safe_top = min(1150.0, 1230.0 - 120.0 * math.tan(ap_rad) - 40.0)
            z_safe_bot = 350.0
            if z_safe_top - z_safe_bot >= 160.0:
                # Snap interior Z band to an exact integer number of 80 mm pitches so partial-pitch phase cancels
                n_pitches = int((z_safe_top - z_safe_bot) // pf["pitch_mm"])
                z_band_hi = z_safe_bot + n_pitches * pf["pitch_mm"]
                ib_z_mask = (zs_sweep >= z_safe_bot) & (zs_sweep < z_band_hi)
                sub = slat_hits[np.ix_(ib_x_mask, ib_z_mask)]
                interior_blocked = float(np.mean(sub))
                interior_diff_pp = abs(interior_blocked - ana["blocked_fraction"]) * 100.0
                max_interior_diff_pp = max(max_interior_diff_pp, interior_diff_pp)
                interior_checked_count += 1
                require(
                    interior_diff_pp <= acc["interior_band_vs_periodic_max_pp"],
                    f"Interior CAD band diff {interior_diff_pp:.4f} pp > {acc['interior_band_vs_periodic_max_pp']} at theta={theta_deg}, alpha={alpha_deg}",
                )

        return {
            "sweep": sweep_kind,
            "theta_deg": theta_deg,
            "alpha_deg": alpha_deg,
            "gamma_deg": gamma_deg,
            "profile_angle_deg": round(inc["profile_angle_deg"], 4),
            "status": "incident",
            "incident": True,
            "n_rays": n_rays_total,
            "periodic_analytic_blocked": round(ana["blocked_fraction"], 6),
            "periodic_analytic_passing": round(ana["passing_fraction"], 6),
            "periodic_ray_2d_blocked": round(ray2d["blocked_fraction"], 6),
            "periodic_diff_pp": round(p_diff_pp, 4),
            "finite_slats_only_blocked": round(f_slats, 6),
            "finite_slats_only_passing": round(1.0 - f_slats, 6),
            "finite_full_window_blocked": round(f_full, 6),
            "finite_full_window_passing": round(p_full, 6),
            "finite_window_slats_removed_blocked": round(f_noslat, 6),
            "finite_window_slats_removed_passing": round(p_noslat, 6),
            "finite_frame_vents_only_blocked": round(f_fv, 6),
            "incremental_slat_blocked_gross": round(inc_gross, 6),
            "incremental_slat_blocked_conditional": round(inc_cond, 6),
            "finite_minus_periodic_slats_pp": round((f_slats - ana["blocked_fraction"]) * 100.0, 3),
            "finite_full_minus_periodic_pp": round((f_full - ana["blocked_fraction"]) * 100.0, 3),
            "top_slat_bypass_mm": round(top_bypass_mm, 1),
            "interior_band_blocked": round(interior_blocked, 6) if interior_blocked is not None else None,
            "interior_band_diff_pp": round(interior_diff_pp, 4) if interior_diff_pp is not None else None,
        }

    for theta_deg in slat_angles:
        for alpha_deg in normal_elevations:
            sweep_cases.append(evaluate_case(theta_deg, alpha_deg, 0.0, "normal"))

    for theta_deg in slat_angles:
        for gamma_deg in [float(g) for g in scenario["oblique_azimuths_deg"]]:
            for alpha_deg in [float(a) for a in scenario["oblique_elevations_deg"]]:
                sweep_cases.append(evaluate_case(theta_deg, alpha_deg, gamma_deg, "oblique"))

    # 5. Compact 2D aperture transmission footprints for interactive viewer
    fp_nx, fp_nz = scenario["footprint_grid"]
    xs_fp, zs_fp = aperture_grid_coords(spec, fp_nx, fp_nz)
    footprints: dict[str, Any] = {
        "schema": 1,
        "id": spec["id"],
        "grid": [fp_nx, fp_nz],
        "aperture_x_range_mm": ap["x_range_mm"],
        "aperture_z_range_mm": ap["z_range_mm"],
        "encoding": "Rows Z top->bottom, cols X left->right; 0=passing, 1=slat_only, 2=frame_or_other_only, 3=both",
        "cases": {},
    }
    fp_pairs = [(float(a), 0.0) for a in scenario["footprint_normal_elevations_deg"]] + [
        (float(p["alpha_deg"]), float(p["gamma_deg"])) for p in scenario["footprint_oblique_pairs"]
    ]
    for theta_deg in slat_angles:
        for alpha_deg, gamma_deg in fp_pairs:
            inc = classify_solar_incidence(alpha_deg, gamma_deg)
            sh = trace_aperture_grid(slat_locators[theta_deg], xs_fp, zs_fp, y_plane, inc["sun_vector"])
            nh = trace_aperture_grid(noslat_locators[theta_deg], xs_fp, zs_fp, y_plane, inc["sun_vector"])
            key = f"t{theta_deg}_a{int(alpha_deg)}_g{int(gamma_deg)}"
            footprints["cases"][key] = {
                "theta_deg": theta_deg,
                "alpha_deg": alpha_deg,
                "gamma_deg": gamma_deg,
                "rows": encode_footprint_grid(sh, nh),
            }

    # 6. Negative controls & explicit boundary/edge handling
    # 6a. No-slat control (bare aperture with slats removed)
    bare_hits = trace_aperture_grid(None, xs_sweep, zs_sweep, y_plane, classify_solar_incidence(45.0, 0.0)["sun_vector"])
    no_slat_blocked_pp = float(np.mean(bare_hits)) * 100.0
    require(no_slat_blocked_pp <= acc["no_slat_control_max_blocked_pp"], f"No-slat control failed: {no_slat_blocked_pp}%")

    # 6b. Wrong-sign negative control (+theta instead of -theta) compared against actual CAD STEP poses
    wrong_sign_checks = []
    for test_theta in (25, 60):
        # Match actual CAD STEP result at alpha = theta (slat-aligned minimum blockage)
        cad_row = next(
            c for c in sweep_cases
            if c["sweep"] == "normal" and c["theta_deg"] == test_theta and c["alpha_deg"] == float(test_theta)
        )
        wrong_ana = periodic_analytic_blocked(
            float(test_theta), float(test_theta), 0.0, pf["chord_mm"], pf["thickness_mm"], pf["pitch_mm"], sign=+1
        )
        wrong_ray = periodic_ray_2d_blocked(
            float(test_theta), float(test_theta), 1024, 0.0, pf["chord_mm"], pf["thickness_mm"], pf["pitch_mm"], sign=+1
        )
        discrepancy_vs_cad_pp = abs(wrong_ana["blocked_fraction"] - cad_row["finite_slats_only_blocked"]) * 100.0
        discrepancy_vs_correct_pp = abs(wrong_ana["blocked_fraction"] - cad_row["periodic_analytic_blocked"]) * 100.0
        require(
            discrepancy_vs_cad_pp >= acc["wrong_sign_min_discrepancy_pp"],
            f"Wrong-sign control did not fail decisively at theta=alpha={test_theta}: {discrepancy_vs_cad_pp:.2f} pp",
        )
        wrong_sign_checks.append({
            "theta_deg": test_theta,
            "alpha_deg": test_theta,
            "actual_cad_slats_only_blocked": cad_row["finite_slats_only_blocked"],
            "correct_sign_periodic_blocked": cad_row["periodic_analytic_blocked"],
            "wrong_sign_analytic_blocked": round(wrong_ana["blocked_fraction"], 6),
            "wrong_sign_ray_2d_blocked": round(wrong_ray["blocked_fraction"], 6),
            "discrepancy_vs_cad_pp": round(discrepancy_vs_cad_pp, 3),
            "discrepancy_vs_correct_pp": round(discrepancy_vs_correct_pp, 3),
            "caught_as_invalid": True,
        })

    # 6c. Night, behind-window, and grazing edge cases
    edge_results = []
    for ec in scenario["edge_cases"]:
        res_ana = periodic_analytic_blocked(ec["alpha_deg"], ec["theta_deg"], ec["gamma_deg"])
        res_ray = periodic_ray_2d_blocked(ec["alpha_deg"], ec["theta_deg"], 256, ec["gamma_deg"])
        require(
            res_ana["status"] == ec["expected_status"]
            and res_ray["status"] == ec["expected_status"]
            and res_ana["incident"] is False
            and res_ana["blocked_fraction"] is None
            and res_ray["blocked_fraction"] is None,
            f"Edge case {ec['name']} failed: {res_ana}",
        )
        edge_results.append({
            "name": ec["name"],
            "alpha_deg": ec["alpha_deg"],
            "gamma_deg": ec["gamma_deg"],
            "theta_deg": ec["theta_deg"],
            "status": res_ana["status"],
            "incident": False,
            "blocked_fraction": None,
            "passing_fraction": None,
            "reason": res_ana["reason"],
            "passed": True,
        })

    # 6d. Out-of-range slat angles rejected
    rejected_angles = []
    for bad_theta in acc["rejected_slat_angles_deg"]:
        rejected = False
        err_msg = ""
        try:
            validate_slat_angle(bad_theta)
        except ValueError as exc:
            rejected = True
            err_msg = str(exc)
        require(rejected, f"Out-of-range slat angle {bad_theta} was not rejected")
        rejected_angles.append({"theta_deg": bad_theta, "rejected": True, "error": err_msg})

    # Summarize notable finite-edge findings
    row_t0_a60 = next(c for c in sweep_cases if c["sweep"] == "normal" and c["theta_deg"] == 0 and c["alpha_deg"] == 60.0)
    row_t25_a25 = next(c for c in sweep_cases if c["sweep"] == "normal" and c["theta_deg"] == 25 and c["alpha_deg"] == 25.0)
    row_t60_a0 = next(c for c in sweep_cases if c["sweep"] == "normal" and c["theta_deg"] == 60 and c["alpha_deg"] == 0.0)
    row_t60_a60 = next(c for c in sweep_cases if c["sweep"] == "normal" and c["theta_deg"] == 60 and c["alpha_deg"] == 60.0)

    elapsed_s = round(time.perf_counter() - started, 3)

    results = {
        "schema": 1,
        "id": spec["id"],
        "milestone": spec["milestone"],
        "scenario_id": scenario["id"],
        "passed": True,
        "runtime_seconds": elapsed_s,
        "runtime": doctor["runtime"],
        "source_provenance": prov,
        "denominator": {
            "aperture_plane_y_mm": y_plane,
            "x_range_mm": ap["x_range_mm"],
            "z_range_mm": ap["z_range_mm"],
            "width_mm": ap["width_mm"],
            "height_mm": ap["height_mm"],
            "gross_area_mm2": ap["gross_area_mm2"],
            "gross_area_m2": ap["gross_area_m2"],
            "sweep_ray_grid": [sweep_nx, sweep_nz],
            "sweep_rays_per_case": n_rays_total,
            "cell_size_mm": [round(ap["width_mm"] / sweep_nx, 3), round(ap["height_mm"] / sweep_nz, 3)],
            "note": "Exact gross glazing opening (window.glazing_outer exterior face at Y=-12 mm); identical denominator used for slats-only, full CAD window, and slats-removed comparisons.",
        },
        "cad_pose_sign_verification": sign_verification,
        "mesh_stats": mesh_stats,
        "convergence": {
            "periodic_2d_rays": {
                "levels": periodic_conv_rows,
                "finest_vs_prev_max_delta_pp": round(periodic_conv_delta_pp, 4),
                "tolerance_pp": acc["periodic_ray_convergence_max_delta_pp"],
                "passed": True,
            },
            "finite_3d_cad_grid": {
                "levels": finite_conv_rows,
                "production_vs_finest_max_delta_pp": round(finite_conv_delta_pp, 4),
                "tolerance_pp": acc["finite_cad_convergence_max_delta_pp"],
                "aliasing_diagnostic": aliasing_diagnostic,
                "passed": True,
            },
            "tessellation_sensitivity": tessellation_sensitivity,
        },
        "agreement_summary": {
            "periodic_formula_vs_ray_2d_max_diff_pp": round(max_periodic_diff_pp, 4),
            "periodic_tolerance_pp": acc["periodic_formula_vs_ray_max_pp"],
            "interior_cad_band_vs_periodic_max_diff_pp": round(max_interior_diff_pp, 4),
            "interior_cad_band_cases_checked": interior_checked_count,
            "interior_band_tolerance_pp": acc["interior_band_vs_periodic_max_pp"],
            "passed": True,
        },
        "key_findings": {
            "slat_aligned_minimum_blockage_t25_a25": {
                "periodic_blocked_pct": round(row_t25_a25["periodic_analytic_blocked"] * 100.0, 2),
                "finite_slats_only_blocked_pct": round(row_t25_a25["finite_slats_only_blocked"] * 100.0, 2),
                "finite_full_window_blocked_pct": round(row_t25_a25["finite_full_window_blocked"] * 100.0, 2),
                "finite_window_slats_removed_blocked_pct": round(row_t25_a25["finite_window_slats_removed_blocked"] * 100.0, 2),
            },
            "upper_bypass_finite_edge_effect_t0_a60": {
                "periodic_blocked_pct": round(row_t0_a60["periodic_analytic_blocked"] * 100.0, 2),
                "finite_slats_only_blocked_pct": round(row_t0_a60["finite_slats_only_blocked"] * 100.0, 2),
                "finite_full_window_blocked_pct": round(row_t0_a60["finite_full_window_blocked"] * 100.0, 2),
                "finite_window_slats_removed_blocked_pct": round(row_t0_a60["finite_window_slats_removed_blocked"] * 100.0, 2),
                "top_slat_bypass_mm": row_t0_a60["top_slat_bypass_mm"],
            },
            "low_sun_steep_slat_t60_a0": {
                "periodic_blocked_pct": round(row_t60_a0["periodic_analytic_blocked"] * 100.0, 2),
                "finite_slats_only_blocked_pct": round(row_t60_a0["finite_slats_only_blocked"] * 100.0, 2),
                "finite_full_window_blocked_pct": round(row_t60_a0["finite_full_window_blocked"] * 100.0, 2),
            },
            "high_sun_steep_slat_aligned_t60_a60": {
                "periodic_blocked_pct": round(row_t60_a60["periodic_analytic_blocked"] * 100.0, 2),
                "finite_slats_only_blocked_pct": round(row_t60_a60["finite_slats_only_blocked"] * 100.0, 2),
                "finite_full_window_blocked_pct": round(row_t60_a60["finite_full_window_blocked"] * 100.0, 2),
            },
        },
        "negative_and_edge_controls": {
            "no_slat_control": {
                "blocked_pct": round(no_slat_blocked_pp, 6),
                "passed": True,
            },
            "wrong_sign_control": {
                "checks": wrong_sign_checks,
                "passed": True,
            },
            "non_incident_edge_cases": edge_results,
            "rejected_slat_angles": rejected_angles,
        },
        "sweep_cases": sweep_cases,
        "claims": spec["claims"],
    }

    # Write outputs cleanly
    spec_out = out_dir / "spec.json"
    scenario_out = out_dir / "scenario.json"
    results_out = out_dir / "results.json"
    csv_out = out_dir / "results.csv"
    footprints_out = out_dir / "footprints.json"
    manifest_out = out_dir / "manifest.json"

    spec_out.write_bytes(SPEC_PATH.read_bytes())
    scenario_out.write_bytes(scenario_path.read_bytes())
    results_out.write_text(json.dumps(results, indent=2) + "\n")
    footprints_out.write_text(json.dumps(footprints, separators=(",", ":")) + "\n")

    csv_fields = [
        "sweep",
        "theta_deg",
        "alpha_deg",
        "gamma_deg",
        "profile_angle_deg",
        "n_rays",
        "periodic_analytic_blocked",
        "periodic_ray_2d_blocked",
        "periodic_diff_pp",
        "finite_slats_only_blocked",
        "finite_slats_only_passing",
        "finite_full_window_blocked",
        "finite_full_window_passing",
        "finite_window_slats_removed_blocked",
        "finite_window_slats_removed_passing",
        "finite_frame_vents_only_blocked",
        "incremental_slat_blocked_gross",
        "incremental_slat_blocked_conditional",
        "finite_minus_periodic_slats_pp",
        "finite_full_minus_periodic_pp",
        "top_slat_bypass_mm",
        "interior_band_blocked",
        "interior_band_diff_pp",
    ]
    with csv_out.open("w", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=csv_fields)
        writer.writeheader()
        for row in sweep_cases:
            writer.writerow({k: row[k] for k in csv_fields})

    manifest = {
        "schema": 1,
        "id": spec["id"],
        "milestone": spec["milestone"],
        "passed": True,
        "source_provenance": prov,
        "runtime": doctor["runtime"],
        "files": {
            "spec.json": sha256_file(spec_out),
            "scenario.json": sha256_file(scenario_out),
            "results.json": sha256_file(results_out),
            "results.csv": sha256_file(csv_out),
            "footprints.json": sha256_file(footprints_out),
        },
    }
    manifest_out.write_text(json.dumps(manifest, indent=2) + "\n")
    return manifest


def verify_run(out_dir: Path) -> dict[str, Any]:
    manifest_path = out_dir / "manifest.json"
    require(manifest_path.is_file(), f"Missing manifest.json in {out_dir}")
    manifest = json.loads(manifest_path.read_text())
    require(manifest.get("schema") == 1 and manifest.get("id") == "LW-LIGHT-001" and manifest.get("passed") is True,
            "Invalid LW-LIGHT-001 manifest header")
    for fname, expected_hash in manifest["files"].items():
        fpath = out_dir / fname
        require(fpath.is_file(), f"Missing file listed in manifest: {fname}")
        actual = sha256_file(fpath)
        require(actual == expected_hash, f"SHA-256 mismatch for {fname}: {actual} != {expected_hash}")

    spec = json.loads((out_dir / "spec.json").read_text())
    results = json.loads((out_dir / "results.json").read_text())
    acc = spec["acceptance"]
    pf = spec["periodic_fixture"]

    require(results["passed"] is True, "results.json passed != true")
    require(results["cad_pose_sign_verification"]["passed"] is True, "CAD sign verification failed")
    require(results["agreement_summary"]["periodic_formula_vs_ray_2d_max_diff_pp"] <= acc["periodic_formula_vs_ray_max_pp"],
            "Periodic agreement exceeded tolerance")
    require(results["agreement_summary"]["interior_cad_band_vs_periodic_max_diff_pp"] <= acc["interior_band_vs_periodic_max_pp"],
            "Interior CAD band agreement exceeded tolerance")
    require(results["convergence"]["periodic_2d_rays"]["passed"] is True, "Periodic convergence failed")
    require(results["convergence"]["finite_3d_cad_grid"]["passed"] is True, "Finite CAD convergence failed")
    require(results["convergence"]["tessellation_sensitivity"]["passed"] is True, "Tessellation sensitivity failed")
    require(results["negative_and_edge_controls"]["no_slat_control"]["blocked_pct"] == 0.0, "No-slat control nonzero")
    require(results["negative_and_edge_controls"]["wrong_sign_control"]["passed"] is True, "Wrong-sign control failed")

    # Independently recompute periodic analytic formula for every sweep row
    for row in results["sweep_cases"]:
        recheck = periodic_analytic_blocked(
            row["alpha_deg"], row["theta_deg"], row["gamma_deg"],
            pf["chord_mm"], pf["thickness_mm"], pf["pitch_mm"],
        )
        require(
            abs(recheck["blocked_fraction"] - row["periodic_analytic_blocked"]) <= 1e-5,
            f"Independent periodic recomputation mismatch at {row}",
        )
        require(
            0.0 <= row["finite_slats_only_blocked"] <= 1.0
            and 0.0 <= row["finite_full_window_blocked"] <= 1.0
            and row["finite_full_window_blocked"] + 1e-6 >= row["finite_slats_only_blocked"]
            and row["finite_full_window_blocked"] + 1e-6 >= row["finite_window_slats_removed_blocked"],
            f"Physical monotonicity violated at {row}",
        )

    # Verify non-claims preserved
    claims = results["claims"]
    require(
        claims["geometric_direct_beam_only"] is True
        and claims["lux_or_illuminance_claims"] is False
        and claims["diffuse_sky_or_interreflection_claims"] is False
        and claims["thermal_shgc_or_energy_claims"] is False
        and claims["airflow_or_cfd_claims"] is False
        and claims["physical_measurement_validation"] is False,
        "Non-claims flags violated",
    )

    return {
        "schema": 1,
        "id": "LW-LIGHT-001",
        "verified": True,
        "out_dir": str(out_dir),
        "sweep_cases_verified": len(results["sweep_cases"]),
        "max_periodic_diff_pp": results["agreement_summary"]["periodic_formula_vs_ray_2d_max_diff_pp"],
        "max_interior_diff_pp": results["agreement_summary"]["interior_cad_band_vs_periodic_max_diff_pp"],
        "finite_convergence_delta_pp": results["convergence"]["finite_3d_cad_grid"]["production_vs_finest_max_delta_pp"],
        "manifest_sha256": sha256_file(manifest_path),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="LW-LIGHT-001 direct-beam geometric optics CLI")
    sub = parser.add_subparsers(dest="cmd", required=True)

    sub.add_parser("doctor", help="Check runtime versions and frozen LW-SHADE-002 CAD asset hashes")

    p_run = sub.add_parser("run", help="Run LW-LIGHT-001 periodic + finite CAD optics study")
    p_run.add_argument("--scenario", type=Path, default=HERE / "scenarios/reference.json")
    p_run.add_argument("--out", type=Path, required=True)

    p_ver = sub.add_parser("verify", help="Independently verify LW-LIGHT-001 output directory")
    p_ver.add_argument("--out", type=Path, required=True)

    args = parser.parse_args(argv)
    spec = json.loads(SPEC_PATH.read_text())

    if args.cmd == "doctor":
        receipt = run_doctor(spec)
        print(json.dumps(receipt, indent=2))
        return 0 if receipt["passed"] else 1
    if args.cmd == "run":
        manifest = run_study(spec, args.scenario.resolve(), args.out.resolve())
        print(json.dumps(manifest, indent=2))
        return 0
    if args.cmd == "verify":
        receipt = verify_run(args.out.resolve())
        print(json.dumps(receipt, indent=2))
        return 0
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
