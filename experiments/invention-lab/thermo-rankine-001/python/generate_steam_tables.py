#!/usr/bin/env python3
"""
THERMO-RANKINE-001 Authoritative Steam Table Generator & Cross-Validator

Generates a compact, high-accuracy precomputed steam property bundle for the
static client viewer using CoolProp HEOS::Water (IAPWS-95), and independently
cross-validates against:
  1. iapws.IAPWS97 (IAPWS-IF97 industrial formulation)
  2. Published textbook/NIST steam table reference values (Çengel & Boles, 9th ed.)
  3. 80 off-grid holdout operating points covering the full operating domain

All energies are in kJ/kg, entropies in kJ/(kg·K), temperatures in °C (K inside
internal calculations), boiler pressures in MPa, condenser pressures in kPa,
and mass flow in kg/s.
"""

from __future__ import annotations

import json
import math
import random
from datetime import datetime, timezone
from pathlib import Path

import CoolProp
import CoolProp.CoolProp as CP
import iapws
from iapws import IAPWS97

FLUID = "HEOS::Water"

# Validated operating domain (strictly subcritical boiler, superheated turbine inlet)
DOMAIN = {
    "pCondMinKPa": 5.0,
    "pCondMaxKPa": 100.0,
    "pBoilerMinMPa": 0.5,
    "pBoilerMaxMPa": 20.0,
    "minSuperheatC": 10.0,
    "tInletMaxC": 620.0,
    "mDotMinKgS": 1.0,
    "mDotMaxKgS": 100.0,
    "etaTurbineMin": 0.50,
    "etaTurbineMax": 1.00,
    "etaPumpMin": 0.50,
    "etaPumpMax": 1.00,
}

SUPERHEAT_GAMMA = 1.35
COND_SH_DH_MAX = 1200.0  # kJ/kg above h_g(P_cond)
COND_SH_DS_MAX = 2.20    # kJ/(kg·K) above s_g(P_cond)
COMP_LIQ_T_MIN_C = 30.0  # °C lower anchor for compressed-liquid isobar trace


def r(val: float, digits: int = 5) -> float:
    return round(float(val), digits)


def linspace(start: float, end: float, n: int) -> list[float]:
    if n == 1:
        return [start]
    step = (end - start) / (n - 1)
    return [start + i * step for i in range(n)]


def solve_cycle_coolprop(
    p_boiler_mpa: float,
    t_inlet_c: float,
    p_cond_kpa: float,
    m_dot: float,
    eta_t: float,
    eta_p: float,
) -> dict:
    """Exact Rankine cycle calculation using CoolProp HEOS::Water (IAPWS-95)."""
    p_cond_pa = p_cond_kpa * 1e3
    p_boiler_pa = p_boiler_mpa * 1e6

    # State 1: saturated liquid at condenser pressure
    t1_k = CP.PropsSI("T", "P", p_cond_pa, "Q", 0, FLUID)
    h1 = CP.PropsSI("H", "P", p_cond_pa, "Q", 0, FLUID) / 1e3
    s1 = CP.PropsSI("S", "P", p_cond_pa, "Q", 0, FLUID) / 1e3
    hg_c = CP.PropsSI("H", "P", p_cond_pa, "Q", 1, FLUID) / 1e3
    sg_c = CP.PropsSI("S", "P", p_cond_pa, "Q", 1, FLUID) / 1e3

    # State 2: compressed liquid at boiler pressure
    h2s = CP.PropsSI("H", "P", p_boiler_pa, "S", s1 * 1e3, FLUID) / 1e3
    t2s_k = CP.PropsSI("T", "P", p_boiler_pa, "S", s1 * 1e3, FLUID)
    h2 = h1 + (h2s - h1) / eta_p
    t2_k = CP.PropsSI("T", "P", p_boiler_pa, "H", h2 * 1e3, FLUID)
    s2 = CP.PropsSI("S", "P", p_boiler_pa, "H", h2 * 1e3, FLUID) / 1e3

    # State 3: superheated vapor at boiler pressure and turbine inlet temperature
    t3_k = t_inlet_c + 273.15
    t_sat_b_k = CP.PropsSI("T", "P", p_boiler_pa, "Q", 1, FLUID)
    if t3_k <= t_sat_b_k:
        raise ValueError(f"T3 ({t_inlet_c} °C) must exceed T_sat ({t_sat_b_k - 273.15:.2f} °C)")
    h3 = CP.PropsSI("H", "P", p_boiler_pa, "T", t3_k, FLUID) / 1e3
    s3 = CP.PropsSI("S", "P", p_boiler_pa, "T", t3_k, FLUID) / 1e3

    # State 4: condenser pressure exhaust
    if s3 <= sg_c:
        x4s = (s3 - s1) / (sg_c - s1)
        h4s = h1 + x4s * (hg_c - h1)
        t4s_k = t1_k
    else:
        x4s = None
        h4s = CP.PropsSI("H", "P", p_cond_pa, "S", s3 * 1e3, FLUID) / 1e3
        t4s_k = CP.PropsSI("T", "P", p_cond_pa, "S", s3 * 1e3, FLUID)

    h4 = h3 - eta_t * (h3 - h4s)
    if h4 <= hg_c:
        x4 = (h4 - h1) / (hg_c - h1)
        t4_k = t1_k
        s4 = s1 + x4 * (sg_c - s1)
        phase4 = "two-phase"
    else:
        x4 = None
        t4_k = CP.PropsSI("T", "P", p_cond_pa, "H", h4 * 1e3, FLUID)
        s4 = CP.PropsSI("S", "P", p_cond_pa, "H", h4 * 1e3, FLUID) / 1e3
        phase4 = "superheated-vapor"

    q_in = h3 - h2
    q_out = h4 - h1
    w_p = h2 - h1
    w_t = h3 - h4
    w_net = w_t - w_p
    eta_th = w_net / q_in

    return {
        "inputs": {
            "pBoilerMPa": p_boiler_mpa,
            "tInletC": t_inlet_c,
            "pCondKPa": p_cond_kpa,
            "mDotKgS": m_dot,
            "etaTurbine": eta_t,
            "etaPump": eta_p,
        },
        "states": {
            "1": {"P_kPa": p_cond_kpa, "T_C": t1_k - 273.15, "h": h1, "s": s1, "x": 0.0, "phase": "saturated-liquid"},
            "2s": {"P_kPa": p_boiler_mpa * 1e3, "T_C": t2s_k - 273.15, "h": h2s, "s": s1, "x": None, "phase": "compressed-liquid"},
            "2": {"P_kPa": p_boiler_mpa * 1e3, "T_C": t2_k - 273.15, "h": h2, "s": s2, "x": None, "phase": "compressed-liquid"},
            "3": {"P_kPa": p_boiler_mpa * 1e3, "T_C": t_inlet_c, "h": h3, "s": s3, "x": None, "phase": "superheated-vapor"},
            "4s": {"P_kPa": p_cond_kpa, "T_C": t4s_k - 273.15, "h": h4s, "s": s3, "x": x4s, "phase": "two-phase" if x4s is not None else "superheated-vapor"},
            "4": {"P_kPa": p_cond_kpa, "T_C": t4_k - 273.15, "h": h4, "s": s4, "x": x4, "phase": phase4},
        },
        "metrics": {
            "q_in": q_in,
            "q_out": q_out,
            "w_p": w_p,
            "w_t": w_t,
            "w_net": w_net,
            "energy_balance_residual": (q_in - q_out) - w_net,
            "eta_th": eta_th,
            "bwr": w_p / w_t,
            "W_net_kW": m_dot * w_net,
            "W_t_kW": m_dot * w_t,
            "W_p_kW": m_dot * w_p,
            "Q_in_kW": m_dot * q_in,
            "Q_out_kW": m_dot * q_out,
        },
    }


def solve_cycle_iapws97(
    p_boiler_mpa: float,
    t_inlet_c: float,
    p_cond_kpa: float,
    m_dot: float,
    eta_t: float,
    eta_p: float,
) -> dict:
    """Independent Rankine cycle calculation using iapws.IAPWS97 (IAPWS-IF97)."""
    p_cond_mpa = p_cond_kpa / 1e3

    st1 = IAPWS97(P=p_cond_mpa, x=0.0)
    st_g = IAPWS97(P=p_cond_mpa, x=1.0)
    h1, s1, t1_c = st1.h, st1.s, st1.T - 273.15
    hg_c, sg_c = st_g.h, st_g.s

    st2s = IAPWS97(P=p_boiler_mpa, s=s1)
    h2s = st2s.h
    h2 = h1 + (h2s - h1) / eta_p
    st2 = IAPWS97(P=p_boiler_mpa, h=h2)

    st3 = IAPWS97(P=p_boiler_mpa, T=t_inlet_c + 273.15)
    h3, s3 = st3.h, st3.s

    if s3 <= sg_c:
        x4s = (s3 - s1) / (sg_c - s1)
        h4s = h1 + x4s * (hg_c - h1)
    else:
        st4s = IAPWS97(P=p_cond_mpa, s=s3)
        h4s = st4s.h
        x4s = None

    h4 = h3 - eta_t * (h3 - h4s)
    if h4 <= hg_c:
        x4 = (h4 - h1) / (hg_c - h1)
        t4_c = t1_c
        s4 = s1 + x4 * (sg_c - s1)
    else:
        st4 = IAPWS97(P=p_cond_mpa, h=h4)
        x4 = None
        t4_c = st4.T - 273.15
        s4 = st4.s

    q_in = h3 - h2
    q_out = h4 - h1
    w_p = h2 - h1
    w_t = h3 - h4
    w_net = w_t - w_p
    eta_th = w_net / q_in

    return {
        "states": {
            "1": {"T_C": t1_c, "h": h1, "s": s1, "x": 0.0},
            "2": {"T_C": st2.T - 273.15, "h": h2, "s": st2.s, "x": None},
            "3": {"T_C": t_inlet_c, "h": h3, "s": s3, "x": None},
            "4": {"T_C": t4_c, "h": h4, "s": s4, "x": x4},
        },
        "metrics": {
            "q_in": q_in,
            "q_out": q_out,
            "w_p": w_p,
            "w_t": w_t,
            "w_net": w_net,
            "eta_th": eta_th,
            "W_net_kW": m_dot * w_net,
        },
    }


def generate_tables() -> dict:
    """Generate precomputed CoolProp HEOS::Water tables."""
    t_crit_k = CP.PropsSI("Tcrit", FLUID)
    p_crit_pa = CP.PropsSI("Pcrit", FLUID)
    h_crit = CP.PropsSI("H", "T", t_crit_k, "D", CP.PropsSI("rhocrit", FLUID), FLUID) / 1e3
    s_crit = CP.PropsSI("S", "T", t_crit_k, "D", CP.PropsSI("rhocrit", FLUID), FLUID) / 1e3

    # 1. Saturation dome curve (denser near critical point)
    t_triple_c = 0.01
    t_crit_c = t_crit_k - 273.15
    dome_temps = []
    # Smoothly cluster points toward critical point using u -> 1 - (1-u)^1.8
    for u in linspace(0.0, 0.996, 155):
        t_c = t_triple_c + (t_crit_c - t_triple_c) * (1.0 - (1.0 - u) ** 1.7)
        dome_temps.append(t_c)
    dome = []
    for t_c in dome_temps:
        t_k = t_c + 273.15
        p_kpa = CP.PropsSI("P", "T", t_k, "Q", 0, FLUID) / 1e3
        hf = CP.PropsSI("H", "T", t_k, "Q", 0, FLUID) / 1e3
        hg = CP.PropsSI("H", "T", t_k, "Q", 1, FLUID) / 1e3
        sf = CP.PropsSI("S", "T", t_k, "Q", 0, FLUID) / 1e3
        sg = CP.PropsSI("S", "T", t_k, "Q", 1, FLUID) / 1e3
        dome.append([r(t_c, 4), r(p_kpa, 4), r(hf, 4), r(hg, 4), r(sf, 5), r(sg, 5)])
    dome.append([r(t_crit_c, 4), r(p_crit_pa / 1e3, 3), r(h_crit, 4), r(h_crit, 4), r(s_crit, 5), r(s_crit, 5)])

    # 2. Condenser saturation table (81 points uniform in ln P_cond)
    n_pc_sat = 81
    ln_pc_min = math.log(DOMAIN["pCondMinKPa"])
    ln_pc_max = math.log(DOMAIN["pCondMaxKPa"])
    cond_sat = {"n": n_pc_sat, "lnPMin": ln_pc_min, "lnPMax": ln_pc_max, "T": [], "hf": [], "hg": [], "sf": [], "sg": [], "vf": []}
    for ln_p in linspace(ln_pc_min, ln_pc_max, n_pc_sat):
        p_pa = math.exp(ln_p) * 1e3
        cond_sat["T"].append(r(CP.PropsSI("T", "P", p_pa, "Q", 0, FLUID) - 273.15, 5))
        cond_sat["hf"].append(r(CP.PropsSI("H", "P", p_pa, "Q", 0, FLUID) / 1e3, 5))
        cond_sat["hg"].append(r(CP.PropsSI("H", "P", p_pa, "Q", 1, FLUID) / 1e3, 5))
        cond_sat["sf"].append(r(CP.PropsSI("S", "P", p_pa, "Q", 0, FLUID) / 1e3, 6))
        cond_sat["sg"].append(r(CP.PropsSI("S", "P", p_pa, "Q", 1, FLUID) / 1e3, 6))
        cond_sat["vf"].append(r(1.0 / CP.PropsSI("D", "P", p_pa, "Q", 0, FLUID), 8))

    # 3. Boiler saturation table (81 points uniform in ln P_boiler)
    n_pb_sat = 81
    ln_pb_min = math.log(DOMAIN["pBoilerMinMPa"])
    ln_pb_max = math.log(DOMAIN["pBoilerMaxMPa"])
    boil_sat = {"n": n_pb_sat, "lnPMin": ln_pb_min, "lnPMax": ln_pb_max, "T": [], "hf": [], "hg": [], "sf": [], "sg": []}
    for ln_p in linspace(ln_pb_min, ln_pb_max, n_pb_sat):
        p_pa = math.exp(ln_p) * 1e6
        boil_sat["T"].append(r(CP.PropsSI("T", "P", p_pa, "Q", 0, FLUID) - 273.15, 5))
        boil_sat["hf"].append(r(CP.PropsSI("H", "P", p_pa, "Q", 0, FLUID) / 1e3, 5))
        boil_sat["hg"].append(r(CP.PropsSI("H", "P", p_pa, "Q", 1, FLUID) / 1e3, 5))
        boil_sat["sf"].append(r(CP.PropsSI("S", "P", p_pa, "Q", 0, FLUID) / 1e3, 6))
        boil_sat["sg"].append(r(CP.PropsSI("S", "P", p_pa, "Q", 1, FLUID) / 1e3, 6))

    # 4. Pump outlet table: 2D grid (33 in ln P_cond x 41 in ln P_boiler)
    n_pc_pump = 33
    n_pb_pump = 41
    pump_h2s = []
    pump_t2s = []
    pump_cp2s = []
    for ln_pc in linspace(ln_pc_min, ln_pc_max, n_pc_pump):
        pc_pa = math.exp(ln_pc) * 1e3
        s1_j = CP.PropsSI("S", "P", pc_pa, "Q", 0, FLUID)
        for ln_pb in linspace(ln_pb_min, ln_pb_max, n_pb_pump):
            pb_pa = math.exp(ln_pb) * 1e6
            h2s_k = CP.PropsSI("H", "P", pb_pa, "S", s1_j, FLUID) / 1e3
            t2s_k = CP.PropsSI("T", "P", pb_pa, "S", s1_j, FLUID)
            cp2s_k = CP.PropsSI("Cpmass", "P", pb_pa, "S", s1_j, FLUID) / 1e3
            pump_h2s.append(r(h2s_k, 5))
            pump_t2s.append(r(t2s_k - 273.15, 5))
            pump_cp2s.append(r(cp2s_k, 5))
    pump_table = {
        "nPc": n_pc_pump,
        "nPb": n_pb_pump,
        "lnPcMin": ln_pc_min,
        "lnPcMax": ln_pc_max,
        "lnPbMin": ln_pb_min,
        "lnPbMax": ln_pb_max,
        "h2s": pump_h2s,
        "T2s": pump_t2s,
        "cp2s": pump_cp2s,
    }

    # 5. Superheated vapor table: 49 in ln P_boiler x 49 in xi in [0, 1]
    # T(xi) = T_sat(P_b) + (T_max - T_sat(P_b)) * xi^gamma
    n_pb_sh = 49
    n_xi_sh = 49
    sh_h = []
    sh_s = []
    for ln_pb in linspace(ln_pb_min, ln_pb_max, n_pb_sh):
        pb_pa = math.exp(ln_pb) * 1e6
        t_sat_c = CP.PropsSI("T", "P", pb_pa, "Q", 1, FLUID) - 273.15
        hg_b = CP.PropsSI("H", "P", pb_pa, "Q", 1, FLUID) / 1e3
        sg_b = CP.PropsSI("S", "P", pb_pa, "Q", 1, FLUID) / 1e3
        for idx, xi in enumerate(linspace(0.0, 1.0, n_xi_sh)):
            if idx == 0:
                sh_h.append(r(hg_b, 5))
                sh_s.append(r(sg_b, 6))
            else:
                t_c = t_sat_c + (DOMAIN["tInletMaxC"] - t_sat_c) * (xi ** SUPERHEAT_GAMMA)
                t_k = t_c + 273.15
                sh_h.append(r(CP.PropsSI("H", "P", pb_pa, "T", t_k, FLUID) / 1e3, 5))
                sh_s.append(r(CP.PropsSI("S", "P", pb_pa, "T", t_k, FLUID) / 1e3, 6))
    superheated = {
        "nPb": n_pb_sh,
        "nXi": n_xi_sh,
        "lnPbMin": ln_pb_min,
        "lnPbMax": ln_pb_max,
        "tMaxC": DOMAIN["tInletMaxC"],
        "gamma": SUPERHEAT_GAMMA,
        "h": sh_h,
        "s": sh_s,
    }

    # 6. Condenser-pressure superheated exhaust tables (for dry exhaust State 4 / 4s)
    n_pc_sh = 25
    n_dh_sh = 33
    cond_sh_h_T = []
    cond_sh_h_s = []
    for ln_pc in linspace(ln_pc_min, ln_pc_max, n_pc_sh):
        pc_pa = math.exp(ln_pc) * 1e3
        t_sat_c = CP.PropsSI("T", "P", pc_pa, "Q", 1, FLUID) - 273.15
        hg_c = CP.PropsSI("H", "P", pc_pa, "Q", 1, FLUID) / 1e3
        sg_c = CP.PropsSI("S", "P", pc_pa, "Q", 1, FLUID) / 1e3
        for idx, dh in enumerate(linspace(0.0, COND_SH_DH_MAX, n_dh_sh)):
            if idx == 0:
                cond_sh_h_T.append(r(t_sat_c, 5))
                cond_sh_h_s.append(r(sg_c, 6))
            else:
                h_j = (hg_c + dh) * 1e3
                cond_sh_h_T.append(r(CP.PropsSI("T", "P", pc_pa, "H", h_j, FLUID) - 273.15, 5))
                cond_sh_h_s.append(r(CP.PropsSI("S", "P", pc_pa, "H", h_j, FLUID) / 1e3, 6))

    n_ds_sh = 33
    cond_sh_s_h = []
    cond_sh_s_T = []
    for ln_pc in linspace(ln_pc_min, ln_pc_max, n_pc_sh):
        pc_pa = math.exp(ln_pc) * 1e3
        t_sat_c = CP.PropsSI("T", "P", pc_pa, "Q", 1, FLUID) - 273.15
        hg_c = CP.PropsSI("H", "P", pc_pa, "Q", 1, FLUID) / 1e3
        sg_c = CP.PropsSI("S", "P", pc_pa, "Q", 1, FLUID) / 1e3
        for idx, ds in enumerate(linspace(0.0, COND_SH_DS_MAX, n_ds_sh)):
            if idx == 0:
                cond_sh_s_h.append(r(hg_c, 5))
                cond_sh_s_T.append(r(t_sat_c, 5))
            else:
                s_j = (sg_c + ds) * 1e3
                cond_sh_s_h.append(r(CP.PropsSI("H", "P", pc_pa, "S", s_j, FLUID) / 1e3, 5))
                cond_sh_s_T.append(r(CP.PropsSI("T", "P", pc_pa, "S", s_j, FLUID) - 273.15, 5))

    cond_superheat = {
        "nPc": n_pc_sh,
        "lnPcMin": ln_pc_min,
        "lnPcMax": ln_pc_max,
        "nDh": n_dh_sh,
        "dhMax": COND_SH_DH_MAX,
        "byH_T": cond_sh_h_T,
        "byH_s": cond_sh_h_s,
        "nDs": n_ds_sh,
        "dsMax": COND_SH_DS_MAX,
        "byS_h": cond_sh_s_h,
        "byS_T": cond_sh_s_T,
    }

    # 7. Compressed liquid isobar table for exact 2 -> 2f curve on T-s diagram
    n_pb_cl = 25
    n_z_cl = 17
    cl_s = []
    for ln_pb in linspace(ln_pb_min, ln_pb_max, n_pb_cl):
        pb_pa = math.exp(ln_pb) * 1e6
        t_sat_c = CP.PropsSI("T", "P", pb_pa, "Q", 0, FLUID) - 273.15
        sf_b = CP.PropsSI("S", "P", pb_pa, "Q", 0, FLUID) / 1e3
        for idx, z in enumerate(linspace(0.0, 1.0, n_z_cl)):
            if idx == n_z_cl - 1:
                cl_s.append(r(sf_b, 6))
            else:
                t_c = COMP_LIQ_T_MIN_C + (t_sat_c - COMP_LIQ_T_MIN_C) * z
                cl_s.append(r(CP.PropsSI("S", "P", pb_pa, "T", t_c + 273.15, FLUID) / 1e3, 6))

    compressed_liquid_isobar = {
        "nPb": n_pb_cl,
        "nZ": n_z_cl,
        "lnPbMin": ln_pb_min,
        "lnPbMax": ln_pb_max,
        "tMinC": COMP_LIQ_T_MIN_C,
        "s": cl_s,
    }

    # 8. Reference benchmark cases (CoolProp HEOS::Water)
    benchmark_specs = [
        ("default_ideal", 8.0, 480.0, 10.0, 10.0, 1.0, 1.0),
        ("default_real", 8.0, 480.0, 10.0, 10.0, 0.85, 0.80),
        ("high_pressure_ideal", 15.0, 560.0, 7.5, 25.0, 1.0, 1.0),
        ("high_pressure_real", 15.0, 560.0, 7.5, 25.0, 0.88, 0.82),
        ("low_pressure_superheated_exhaust", 1.0, 580.0, 15.0, 5.0, 0.72, 0.75),
        ("high_condenser_pressure", 6.0, 450.0, 80.0, 15.0, 0.82, 0.78),
        ("near_domain_edge_high_p", 19.5, 610.0, 5.5, 50.0, 0.90, 0.85),
    ]
    benchmarks = {}
    for name, pb, t3, pc, mdot, etat, etap in benchmark_specs:
        benchmarks[name] = solve_cycle_coolprop(pb, t3, pc, mdot, etat, etap)

    return {
        "metadata": {
            "exhibitId": "THERMO-RANKINE-001",
            "schemaVersion": "1.0.0",
            "generatedAtUtc": datetime.now(timezone.utc).isoformat(),
            "primaryBackend": FLUID,
            "primaryEquationOfState": "IAPWS-95 (Wagner & Pruss, J. Phys. Chem. Ref. Data 31, 2002)",
            "coolpropVersion": CoolProp.__version__,
            "crossCheckBackend": "iapws.IAPWS97 (IAPWS-IF97, Wagner et al., 2000)",
            "iapwsVersion": iapws.__version__,
            "criticalPoint": {
                "T_C": r(t_crit_c, 4),
                "P_kPa": r(p_crit_pa / 1e3, 3),
                "h_kJ_kg": r(h_crit, 4),
                "s_kJ_kgK": r(s_crit, 5),
            },
            "units": {
                "pBoiler": "MPa",
                "pCond": "kPa",
                "T": "°C",
                "h": "kJ/kg",
                "s": "kJ/(kg·K)",
                "mDot": "kg/s",
                "specificWorkHeat": "kJ/kg",
                "powerHeatRate": "kW",
            },
            "signConventions": {
                "q_in": "h3 - h2 > 0 (heat added to working fluid in boiler)",
                "q_out": "h4 - h1 > 0 (heat rejected from working fluid in condenser)",
                "w_p": "h2 - h1 > 0 (shaft work input to feedwater pump)",
                "w_t": "h3 - h4 > 0 (shaft work output from steam turbine)",
                "w_net": "w_t - w_p = q_in - q_out (net specific shaft work output)",
                "generatorLosses": "Excluded; reported power is net turbine-minus-pump shaft power (m_dot * w_net).",
            },
            "domain": DOMAIN,
        },
        "saturationDome": dome,
        "condenserSat": cond_sat,
        "boilerSat": boil_sat,
        "pumpOutlet": pump_table,
        "superheated": superheated,
        "condenserSuperheat": cond_superheat,
        "compressedLiquidIsobar": compressed_liquid_isobar,
        "referenceBenchmarks": benchmarks,
    }


# --- Pure-Python mirror of the JS bicubic interpolator for holdout verification ---
def lagrange4(y0: float, y1: float, y2: float, y3: float, t: float) -> float:
    """4-point cubic Lagrange interpolation on uniform grid indices -1, 0, 1, 2 with t in [0, 1]."""
    c0 = -t * (t - 1.0) * (t - 2.0) / 6.0
    c1 = (t + 1.0) * (t - 1.0) * (t - 2.0) / 2.0
    c2 = -(t + 1.0) * t * (t - 2.0) / 2.0
    c3 = (t + 1.0) * t * (t - 1.0) / 6.0
    return c0 * y0 + c1 * y1 + c2 * y2 + c3 * y3


def interp1d_cubic(arr: list[float], u_norm: float) -> float:
    n = len(arr)
    x = u_norm * (n - 1)
    if x <= 0.0:
        return arr[0]
    if x >= n - 1:
        return arr[n - 1]
    i = int(math.floor(x))
    if i >= n - 1:
        i = n - 2
    # Shift stencil cleanly near boundaries to keep 4 interior points
    i0 = max(0, min(n - 4, i - 1))
    t = x - (i0 + 1)
    return lagrange4(arr[i0], arr[i0 + 1], arr[i0 + 2], arr[i0 + 3], t)


def interp2d_bicubic(flat: list[float], n_rows: int, n_cols: int, u_row: float, u_col: float) -> float:
    xr = u_row * (n_rows - 1)
    xc = u_col * (n_cols - 1)
    ir = max(0, min(n_rows - 4, int(math.floor(xr)) - 1))
    ic = max(0, min(n_cols - 4, int(math.floor(xc)) - 1))
    tr = xr - (ir + 1)
    tc = xc - (ic + 1)
    row_vals = []
    for dr in range(4):
        base = (ir + dr) * n_cols + ic
        row_vals.append(lagrange4(flat[base], flat[base + 1], flat[base + 2], flat[base + 3], tc))
    return lagrange4(row_vals[0], row_vals[1], row_vals[2], row_vals[3], tr)


def solve_cycle_from_grid(tables: dict, pb: float, t3: float, pc: float, m_dot: float, eta_t: float, eta_p: float) -> dict:
    cs = tables["condenserSat"]
    bs = tables["boilerSat"]
    pm = tables["pumpOutlet"]
    sh = tables["superheated"]
    csh = tables["condenserSuperheat"]

    uc = (math.log(pc) - cs["lnPMin"]) / (cs["lnPMax"] - cs["lnPMin"])
    ub = (math.log(pb) - bs["lnPMin"]) / (bs["lnPMax"] - bs["lnPMin"])

    t1 = interp1d_cubic(cs["T"], uc)
    h1 = interp1d_cubic(cs["hf"], uc)
    hg_c = interp1d_cubic(cs["hg"], uc)
    s1 = interp1d_cubic(cs["sf"], uc)
    sg_c = interp1d_cubic(cs["sg"], uc)

    t_sat_b = interp1d_cubic(bs["T"], ub)

    h2s = interp2d_bicubic(pm["h2s"], pm["nPc"], pm["nPb"], uc, ub)
    t2s = interp2d_bicubic(pm["T2s"], pm["nPc"], pm["nPb"], uc, ub)
    cp2s = interp2d_bicubic(pm["cp2s"], pm["nPc"], pm["nPb"], uc, ub)

    h2 = h1 + (h2s - h1) / eta_p
    dh_irrev = h2 - h2s
    t2 = t2s + dh_irrev / cp2s
    s2 = s1 + cp2s * math.log((t2 + 273.15) / (t2s + 273.15))

    tau = (t3 - t_sat_b) / (sh["tMaxC"] - t_sat_b)
    xi = tau ** (1.0 / sh["gamma"])
    h3 = interp2d_bicubic(sh["h"], sh["nPb"], sh["nXi"], ub, xi)
    s3 = interp2d_bicubic(sh["s"], sh["nPb"], sh["nXi"], ub, xi)

    if s3 <= sg_c:
        x4s = (s3 - s1) / (sg_c - s1)
        h4s = h1 + x4s * (hg_c - h1)
    else:
        ds = s3 - sg_c
        us = ds / csh["dsMax"]
        h4s = interp2d_bicubic(csh["byS_h"], csh["nPc"], csh["nDs"], uc, us)

    h4 = h3 - eta_t * (h3 - h4s)
    if h4 <= hg_c:
        x4 = (h4 - h1) / (hg_c - h1)
        t4 = t1
        s4 = s1 + x4 * (sg_c - s1)
    else:
        x4 = None
        dh = h4 - hg_c
        uh = dh / csh["dhMax"]
        t4 = interp2d_bicubic(csh["byH_T"], csh["nPc"], csh["nDh"], uc, uh)
        s4 = interp2d_bicubic(csh["byH_s"], csh["nPc"], csh["nDh"], uc, uh)

    q_in = h3 - h2
    q_out = h4 - h1
    w_p = h2 - h1
    w_t = h3 - h4
    w_net = w_t - w_p
    eta_th = w_net / q_in

    return {
        "T1": t1, "h1": h1, "s1": s1,
        "T2": t2, "h2": h2, "s2": s2,
        "T3": t3, "h3": h3, "s3": s3,
        "T4": t4, "h4": h4, "s4": s4, "x4": x4,
        "q_in": q_in, "q_out": q_out, "w_p": w_p, "w_t": w_t,
        "w_net": w_net, "eta_th": eta_th, "W_net_kW": m_dot * w_net,
    }


def run_validation(tables: dict) -> dict:
    """Cross-validate CoolProp vs IAPWS97, published steam tables, and grid holdout points."""
    # 1. Published textbook / NIST reference points (Çengel & Boles, 9th ed., Tables A-5 & A-6)
    published_checks = [
        {"label": "Sat liquid 10 kPa T_sat (°C)", "ref": 45.81, "actual": CP.PropsSI("T", "P", 10e3, "Q", 0, FLUID) - 273.15, "tol": 0.02, "citation": "Cengel & Boles, Thermodynamics 9th ed., Table A-5"},
        {"label": "Sat liquid 10 kPa h_f (kJ/kg)", "ref": 191.81, "actual": CP.PropsSI("H", "P", 10e3, "Q", 0, FLUID) / 1e3, "tol": 0.10, "citation": "Cengel & Boles, Thermodynamics 9th ed., Table A-5"},
        {"label": "Sat vapor 10 kPa h_g (kJ/kg)", "ref": 2583.9, "actual": CP.PropsSI("H", "P", 10e3, "Q", 1, FLUID) / 1e3, "tol": 0.50, "citation": "Cengel & Boles, Thermodynamics 9th ed., Table A-5"},
        {"label": "Sat vapor 10 kPa s_g (kJ/(kg·K))", "ref": 8.1488, "actual": CP.PropsSI("S", "P", 10e3, "Q", 1, FLUID) / 1e3, "tol": 0.002, "citation": "Cengel & Boles, Thermodynamics 9th ed., Table A-5"},
        {"label": "Sat 100 kPa T_sat (°C)", "ref": 99.61, "actual": CP.PropsSI("T", "P", 100e3, "Q", 0, FLUID) - 273.15, "tol": 0.02, "citation": "Cengel & Boles, Thermodynamics 9th ed., Table A-5"},
        {"label": "Sat 8 MPa T_sat (°C)", "ref": 295.01, "actual": CP.PropsSI("T", "P", 8e6, "Q", 0, FLUID) - 273.15, "tol": 0.05, "citation": "Cengel & Boles, Thermodynamics 9th ed., Table A-5"},
        {"label": "Superheated 8 MPa 500°C h (kJ/kg)", "ref": 3399.5, "actual": CP.PropsSI("H", "P", 8e6, "T", 773.15, FLUID) / 1e3, "tol": 1.0, "citation": "Cengel & Boles, Thermodynamics 9th ed., Table A-6"},
        {"label": "Superheated 8 MPa 500°C s (kJ/(kg·K))", "ref": 6.7266, "actual": CP.PropsSI("S", "P", 8e6, "T", 773.15, FLUID) / 1e3, "tol": 0.002, "citation": "Cengel & Boles, Thermodynamics 9th ed., Table A-6"},
        {"label": "Superheated 15 MPa 600°C h (kJ/kg)", "ref": 3583.1, "actual": CP.PropsSI("H", "P", 15e6, "T", 873.15, FLUID) / 1e3, "tol": 1.0, "citation": "Cengel & Boles, Thermodynamics 9th ed., Table A-6"},
        {"label": "Superheated 15 MPa 600°C s (kJ/(kg·K))", "ref": 6.6796, "actual": CP.PropsSI("S", "P", 15e6, "T", 873.15, FLUID) / 1e3, "tol": 0.002, "citation": "Cengel & Boles, Thermodynamics 9th ed., Table A-6"},
    ]
    for item in published_checks:
        item["absDiff"] = r(abs(item["actual"] - item["ref"]), 6)
        item["actual"] = r(item["actual"], 5)
        item["pass"] = bool(item["absDiff"] <= item["tol"])

    # 2. CoolProp HEOS::Water vs iapws.IAPWS97 cross-check on all benchmark cycles
    if97_checks = []
    for name, bm in tables["referenceBenchmarks"].items():
        inp = bm["inputs"]
        ref_if97 = solve_cycle_iapws97(
            inp["pBoilerMPa"], inp["tInletC"], inp["pCondKPa"],
            inp["mDotKgS"], inp["etaTurbine"], inp["etaPump"],
        )
        dh_max = max(
            abs(bm["states"][k]["h"] - ref_if97["states"][k]["h"])
            for k in ("1", "2", "3", "4")
        )
        ds_max = max(
            abs(bm["states"][k]["s"] - ref_if97["states"][k]["s"])
            for k in ("1", "2", "3", "4")
        )
        dt_max = max(
            abs(bm["states"][k]["T_C"] - ref_if97["states"][k]["T_C"])
            for k in ("1", "2", "3", "4")
        )
        deta = abs(bm["metrics"]["eta_th"] - ref_if97["metrics"]["eta_th"])
        if97_checks.append({
            "case": name,
            "maxAbsDh_kJ_kg": r(dh_max, 5),
            "maxAbsDs_kJ_kgK": r(ds_max, 6),
            "maxAbsDT_C": r(dt_max, 5),
            "absDEta_pctPts": r(deta * 100.0, 6),
            "pass": bool(dh_max < 0.25 and ds_max < 0.001 and dt_max < 0.05 and deta < 0.0002),
        })

    # 3. Holdout grid interpolation accuracy check (80 deterministic off-grid points)
    rng = random.Random(20261205)
    holdout_cases = []
    # Include both interior random points and deliberate edge/corner points
    for _ in range(72):
        pb = math.exp(rng.uniform(math.log(DOMAIN["pBoilerMinMPa"]), math.log(DOMAIN["pBoilerMaxMPa"])))
        t_sat_b = CP.PropsSI("T", "P", pb * 1e6, "Q", 1, FLUID) - 273.15
        t3 = rng.uniform(t_sat_b + DOMAIN["minSuperheatC"], DOMAIN["tInletMaxC"])
        pc = math.exp(rng.uniform(math.log(DOMAIN["pCondMinKPa"]), math.log(DOMAIN["pCondMaxKPa"])))
        eta_t = rng.uniform(DOMAIN["etaTurbineMin"], DOMAIN["etaTurbineMax"])
        eta_p = rng.uniform(DOMAIN["etaPumpMin"], DOMAIN["etaPumpMax"])
        m_dot = rng.uniform(DOMAIN["mDotMinKgS"], DOMAIN["mDotMaxKgS"])
        holdout_cases.append((pb, t3, pc, m_dot, eta_t, eta_p))

    # Add 8 explicit challenging edge cases (near saturation, near 20 MPa, superheated exhaust)
    holdout_cases.extend([
        (8.0, 480.0, 10.0, 10.0, 1.0, 1.0),
        (8.0, 480.0, 10.0, 10.0, 0.85, 0.80),
        (19.9, 376.0, 5.1, 12.5, 0.92, 0.85),
        (19.9, 619.0, 99.0, 88.0, 0.55, 0.55),
        (0.51, 165.0, 5.05, 1.5, 1.0, 1.0),
        (0.55, 615.0, 12.0, 20.0, 0.65, 0.70),
        (12.34, 512.7, 17.8, 33.3, 0.83, 0.77),
        (3.75, 415.2, 42.6, 18.4, 0.78, 0.68),
    ])

    errs = {"T": [], "h": [], "s": [], "x4": [], "eta_pctPts": [], "w_net": []}
    worst_case = None
    worst_dh = -1.0

    for pb, t3, pc, m_dot, eta_t, eta_p in holdout_cases:
        exact = solve_cycle_coolprop(pb, t3, pc, m_dot, eta_t, eta_p)
        grid = solve_cycle_from_grid(tables, pb, t3, pc, m_dot, eta_t, eta_p)

        for k in ("1", "2", "3", "4"):
            st = exact["states"][k]
            dt = abs(grid[f"T{k}"] - st["T_C"])
            dh = abs(grid[f"h{k}"] - st["h"])
            ds = abs(grid[f"s{k}"] - st["s"])
            errs["T"].append(dt)
            errs["h"].append(dh)
            errs["s"].append(ds)
            if dh > worst_dh:
                worst_dh = dh
                worst_case = {
                    "state": k,
                    "inputs": {"pBoilerMPa": r(pb, 4), "tInletC": r(t3, 2), "pCondKPa": r(pc, 3), "etaTurbine": r(eta_t, 3), "etaPump": r(eta_p, 3)},
                    "exact_h": r(st["h"], 4),
                    "grid_h": r(grid[f"h{k}"], 4),
                    "absErr_h": r(dh, 5),
                }
        if exact["states"]["4"]["x"] is not None and grid["x4"] is not None:
            errs["x4"].append(abs(grid["x4"] - exact["states"]["4"]["x"]))
        errs["eta_pctPts"].append(abs(grid["eta_th"] - exact["metrics"]["eta_th"]) * 100.0)
        errs["w_net"].append(abs(grid["w_net"] - exact["metrics"]["w_net"]))

    def summarize(vals: list[float]) -> dict:
        rms = math.sqrt(sum(v * v for v in vals) / max(len(vals), 1))
        return {"max": r(max(vals), 6), "rms": r(rms, 6)}

    holdout_summary = {
        "sampleCount": len(holdout_cases),
        "tolerances": {
            "maxAbsDT_C": 0.10,
            "maxAbsDh_kJ_kg": 0.50,
            "maxAbsDs_kJ_kgK": 0.0015,
            "maxAbsDx4": 0.0005,
            "maxAbsDEta_pctPts": 0.05,
            "maxAbsDWnet_kJ_kg": 0.50,
        },
        "measured": {
            "T_C": summarize(errs["T"]),
            "h_kJ_kg": summarize(errs["h"]),
            "s_kJ_kgK": summarize(errs["s"]),
            "x4": summarize(errs["x4"]),
            "eta_pctPts": summarize(errs["eta_pctPts"]),
            "w_net_kJ_kg": summarize(errs["w_net"]),
        },
        "worstEnthalpyPoint": worst_case,
    }
    holdout_summary["pass"] = bool(
        holdout_summary["measured"]["T_C"]["max"] <= holdout_summary["tolerances"]["maxAbsDT_C"]
        and holdout_summary["measured"]["h_kJ_kg"]["max"] <= holdout_summary["tolerances"]["maxAbsDh_kJ_kg"]
        and holdout_summary["measured"]["s_kJ_kgK"]["max"] <= holdout_summary["tolerances"]["maxAbsDs_kJ_kgK"]
        and holdout_summary["measured"]["x4"]["max"] <= holdout_summary["tolerances"]["maxAbsDx4"]
        and holdout_summary["measured"]["eta_pctPts"]["max"] <= holdout_summary["tolerances"]["maxAbsDEta_pctPts"]
        and holdout_summary["measured"]["w_net_kJ_kg"]["max"] <= holdout_summary["tolerances"]["maxAbsDWnet_kJ_kg"]
    )

    all_pass = bool(
        all(c["pass"] for c in published_checks)
        and all(c["pass"] for c in if97_checks)
        and holdout_summary["pass"]
    )

    return {
        "generatedAtUtc": datetime.now(timezone.utc).isoformat(),
        "primaryBackend": f"{FLUID} (CoolProp {CoolProp.__version__})",
        "crossCheckBackend": f"IAPWS97 (iapws {iapws.__version__})",
        "overallPass": all_pass,
        "publishedSteamTableChecks": published_checks,
        "coolpropVsIapws97Benchmarks": if97_checks,
        "gridHoldoutInterpolation": holdout_summary,
        "defaultIdealReference": tables["referenceBenchmarks"]["default_ideal"],
        "defaultRealReference": tables["referenceBenchmarks"]["default_real"],
    }


def main() -> None:
    root = Path(__file__).resolve().parent.parent
    out_dir = root / "public" / "assets"
    out_dir.mkdir(parents=True, exist_ok=True)

    tables = generate_tables()
    report = run_validation(tables)

    tables_path = out_dir / "steam-tables.json"
    report_path = out_dir / "validation-report.json"

    tables_path.write_text(json.dumps(tables, separators=(",", ":")), encoding="utf-8")
    report_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

    print(f"Wrote {tables_path} ({tables_path.stat().st_size / 1024:.1f} KiB)")
    print(f"Wrote {report_path} ({report_path.stat().st_size / 1024:.1f} KiB)")
    print(f"Overall validation pass: {report['overallPass']}")
    print("Holdout measured errors:", json.dumps(report["gridHoldoutInterpolation"]["measured"], indent=2))
    print("Worst enthalpy point:", json.dumps(report["gridHoldoutInterpolation"]["worstEnthalpyPoint"]))
    if not report["overallPass"]:
        raise SystemExit("Validation FAILED — check validation-report.json")


if __name__ == "__main__":
    main()
