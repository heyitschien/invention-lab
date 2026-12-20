# THERMO-RANKINE-001 — Interactive 3D Rankine Steam Power Cycle Exhibit

Standalone scientific learning exhibit for [Issue #56](https://github.com/heyitschien/threejs-experiment-animations/issues/56). Isolated under `experiments/invention-lab/thermo-rankine-001/`; all existing OCTO and Invention Lab experiments (`hng-001`, `lw-shade-001`, `lw-shade-002`, `session-0.1`) remain untouched.

## Quick Local Preview

From the repository root:

```bash
npm run thermo-rankine:build && npm run thermo-rankine:serve
```

Open **`http://127.0.0.1:4178/`** in a desktop or mobile browser.

## Thermodynamic Formulation, Units & Sign Conventions

Working fluid: pure water/steam ($\text{H}_2\text{O}$), steady-flow closed Rankine cycle with four numbered states:

1. **State 1 (Condenser Exit / Pump Inlet):** Saturated liquid at condenser pressure $P_1 = P_{\text{cond}}$ ($T_1 = T_{\text{sat}}(P_1)$, $h_1 = h_f(P_1)$, $s_1 = s_f(P_1)$).
2. **State 2 (Pump Exit / Boiler Inlet):** Compressed liquid at boiler pressure $P_2 = P_{\text{boiler}}$:
   $$h_{2s} = h(P_2, s_1), \qquad h_2 = h_1 + \frac{h_{2s} - h_1}{\eta_p}, \qquad T_2 = T(P_2, h_2), \qquad s_2 = s(P_2, h_2)$$
3. **State 3 (Boiler Exit / Turbine Inlet):** Superheated vapor at $P_3 = P_{\text{boiler}}$ and $T_3 > T_{\text{sat}}(P_3)$:
   $$h_3 = h(P_3, T_3), \qquad s_3 = s(P_3, T_3)$$
4. **State 4 (Turbine Exit / Condenser Inlet):** Expanded steam at condenser pressure $P_4 = P_{\text{cond}}$:
   $$h_{4s} = h(P_4, s_3), \qquad h_4 = h_3 - \eta_t (h_3 - h_{4s}), \qquad T_4 = T(P_4, h_4), \qquad s_4 = s(P_4, h_4)$$
   Vapor quality $x_4 = (h_4 - h_f(P_4)) / (h_g(P_4) - h_f(P_4))$ is computed and displayed **only** when State 4 lies inside the two-phase dome ($h_f(P_4) \le h_4 \le h_g(P_4)$); otherwise State 4 is reported as superheated vapor (`x = —`).

### Specific Energy Transfers & Power Rates

All energy magnitudes follow the positive heat-engine sign convention:

- Heat added in boiler: $q_{\text{in}} = h_3 - h_2 > 0\;\text{[kJ/kg]}$, $\dot{Q}_{\text{in}} = \dot{m}\,q_{\text{in}}\;\text{[kW]}$
- Heat rejected in condenser: $q_{\text{out}} = h_4 - h_1 > 0\;\text{[kJ/kg]}$, $\dot{Q}_{\text{out}} = \dot{m}\,q_{\text{out}}\;\text{[kW]}$
- Pump shaft work input: $w_p = h_2 - h_1 > 0\;\text{[kJ/kg]}$, $\dot{W}_p = \dot{m}\,w_p\;\text{[kW]}$
- Turbine shaft work output: $w_t = h_3 - h_4 > 0\;\text{[kJ/kg]}$, $\dot{W}_t = \dot{m}\,w_t\;\text{[kW]}$
- Net specific shaft work: $w_{\text{net}} = w_t - w_p = q_{\text{in}} - q_{\text{out}}\;\text{[kJ/kg]}$
- Net shaft power: $\dot{W}_{\text{net}} = \dot{m}\,w_{\text{net}}\;\text{[kW]}$ *(generator electrical/mechanical losses excluded)*
- Thermal efficiency: $\eta_{\text{th}} = w_{\text{net}} / q_{\text{in}}$
- Carnot reference ceiling: $\eta_{\text{Carnot}} = 1 - T_{1,\text{K}} / T_{3,\text{K}}$
- Back-work ratio: $\text{BWR} = w_p / w_t$

## Data Provenance & Precomputed Grid Domain

The static client uses `public/assets/steam-tables.json` (144.8 KiB) generated reproducibly by [`python/generate_steam_tables.py`](./python/generate_steam_tables.py):

- **Primary property backend:** `CoolProp 8.1.0`, backend **`HEOS::Water`** (IAPWS-95 Helmholtz equation of state; Wagner & Pruß, *J. Phys. Chem. Ref. Data* 31, 387–535, 2002).
- **Independent cross-check #1:** `iapws 1.5.5`, **`IAPWS97`** (IAPWS-IF97 industrial formulation; Wagner et al., *ASME J. Eng. Gas Turbines Power* 122, 150–184, 2000).
- **Independent cross-check #2:** Published steam tables (Çengel & Boles, *Thermodynamics: An Engineering Approach*, 9th ed., Tables A-5 & A-6).

### Validated Operating Domain (Strict Rejection Outside Bounds)

The solver enforces hard domain validation and **never silently clamps or fabricates values**:

| Parameter | Validated Domain | Default |
| --- | --- | --- |
| Boiler pressure $P_{\text{boiler}}$ | $0.5 \le P_{\text{boiler}} \le 20.0\;\text{MPa}$ (strictly subcritical, $< P_{\text{crit}} = 22.064\;\text{MPa}$) | `8.0 MPa` |
| Condenser pressure $P_{\text{cond}}$ | $5.0 \le P_{\text{cond}} \le 100.0\;\text{kPa}$ (with $P_{\text{boiler}} > P_{\text{cond}}$) | `10.0 kPa` |
| Turbine inlet temperature $T_3$ | $T_{\text{sat}}(P_{\text{boiler}}) + 10^\circ\text{C} \le T_3 \le 620.0^\circ\text{C}$ | `480.0 °C` |
| Mass flow rate $\dot{m}$ | $1.0 \le \dot{m} \le 100.0\;\text{kg/s}$ | `10.0 kg/s` |
| Turbine isentropic efficiency $\eta_t$ | $0.50 \le \eta_t \le 1.00$ | `1.00` (Ideal) |
| Pump isentropic efficiency $\eta_p$ | $0.50 \le \eta_p \le 1.00$ | `1.00` (Ideal) |

## Reproducible Reference State Tables

Operating point: $P_{\text{boiler}} = 8.0\;\text{MPa}$, $T_3 = 480.0^\circ\text{C}$, $P_{\text{cond}} = 10.0\;\text{kPa}$, $\dot{m} = 10.0\;\text{kg/s}$ (CoolProp `HEOS::Water`, `public/assets/validation-report.json`).

### Default Ideal Cycle ($\eta_t = 100\%,\;\eta_p = 100\%$)

| State | Phase | $P$ | $T$ (°C) | $h$ (kJ/kg) | $s$ (kJ/kg·K) | Quality $x$ |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Saturated liquid | 10.0 kPa | 45.81 | 191.81 | 0.6492 | — |
| 2 | Compressed liquid | 8.00 MPa | 46.07 | 199.86 | 0.6492 | — |
| 3 | Superheated vapor | 8.00 MPa | 480.00 | 3349.65 | 6.6613 | — |
| 4 | Two-phase wet steam | 10.0 kPa | 45.81 | 2109.39 | 6.6613 | 0.8016 |

- $q_{\text{in}} = 3149.78\;\text{kJ/kg}$ ($31.50\;\text{MW}$), $q_{\text{out}} = 1917.59\;\text{kJ/kg}$ ($19.18\;\text{MW}$)
- $w_t = 1240.25\;\text{kJ/kg}$ ($12.40\;\text{MW}$), $w_p = 8.06\;\text{kJ/kg}$ ($80.6\;\text{kW}$, $\text{BWR} = 0.65\%$)
- $w_{\text{net}} = 1232.19\;\text{kJ/kg}$, $\dot{W}_{\text{net}} = 12.32\;\text{MW}$, $\eta_{\text{th}} = \mathbf{39.12\%}$

### Real-World Comparison ($\eta_t = 85\%,\;\eta_p = 80\%$)

| State | Phase | $P$ | $T$ (°C) | $h$ (kJ/kg) | $s$ (kJ/kg·K) | Quality $x$ |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Saturated liquid | 10.0 kPa | 45.81 | 191.81 | 0.6492 | — |
| 2 | Compressed liquid | 8.00 MPa | 46.56 | 201.88 | 0.6555 | — |
| 3 | Superheated vapor | 8.00 MPa | 480.00 | 3349.65 | 6.6613 | — |
| 4 | Two-phase wet steam | 10.0 kPa | 45.81 | 2295.43 | 7.2445 | 0.8794 |

- $\dot{W}_{\text{net}} = 10.44\;\text{MW}$ (−1.88 MW vs. ideal), $\eta_{\text{th}} = \mathbf{33.17\%}$ (−5.95 percentage points vs. ideal)

## Validation Results

Full machine-readable receipts are stored in [`public/assets/validation-report.json`](./public/assets/validation-report.json) and [`evidence/browser.json`](./evidence/browser.json):

1. **Published Steam Table Checks (10/10 PASS):** Max $|\Delta T_{\text{sat}}| = 0.004^\circ\text{C}$, max $|\Delta h| = 0.041\;\text{kJ/kg}$, max $|\Delta s| = 0.00002\;\text{kJ/(kg·K)}$ against Çengel & Boles 9th ed. Tables A-5 & A-6.
2. **CoolProp `HEOS::Water` vs. `IAPWS97` Cross-Check (7/7 benchmark cycles PASS):** Max $|\Delta h| = 0.235\;\text{kJ/kg}$ (at 19.5 MPa near-critical edge), max $|\Delta \eta_{\text{th}}| = 0.0018$ percentage points.
3. **80-Point Off-Grid Holdout Interpolation Validation (PASS):** 4-point cubic/bicubic Lagrange interpolation over the precomputed grids measured against direct CoolProp `HEOS::Water`:
   - $|\Delta T|$: max `0.0088 °C`, RMS `0.00059 °C` (tolerance `0.10 °C`)
   - $|\Delta h|$: max `0.0034 kJ/kg`, RMS `0.00040 kJ/kg` (tolerance `0.50 kJ/kg`)
   - $|\Delta s|$: max `0.000008 kJ/(kg·K)`, RMS `0.000001` (tolerance `0.0015`)
   - $|\Delta x_4|$: max `0.000001`, RMS `0.000000` (tolerance `0.0005`)
   - $|\Delta \eta_{\text{th}}|$: max `0.000009` pct pts (tolerance `0.05` pct pts)
4. **Automated Node Unit Tests (`npm run thermo-rankine:unit`):** 8/8 passing — First Law energy closure ($q_{\text{in}} - q_{\text{out}} = w_{\text{net}}$ to $< 10^{-10}$), reference accuracy, efficiency bounds ($0 < \eta_{\text{real}} < \eta_{\text{ideal}} < \eta_{\text{Carnot}} < 1$), quality domain handling (both wet and dry superheated exhaust), proportional power scaling with $\dot{m}$, and invalid-input rejection.
5. **Playwright Visual & Interaction QA (`npm run thermo-rankine:test`):** Desktop (`1440×900`), Mobile (`390×844`), and `prefers-reduced-motion: reduce` verified with zero console errors, zero page errors, zero horizontal overflow, keyboard focus verification, and screenshots in `evidence/`.

## Reproducing Generation, Tests & QA

```bash
# 1. Regenerate & cross-validate steam tables (requires Python 3.12 + CoolProp + iapws)
uv venv --python python3.12 .venv-thermo
uv pip install --python .venv-thermo/bin/python CoolProp iapws
.venv-thermo/bin/python experiments/invention-lab/thermo-rankine-001/python/generate_steam_tables.py

# 2. Run thermodynamic unit tests
npm run thermo-rankine:unit

# 3. Build static production bundle
npm run thermo-rankine:build

# 4. Run Playwright desktop/mobile QA & regenerate screenshots
npm run thermo-rankine:test

# 5. Launch local preview at http://127.0.0.1:4178/
npm run thermo-rankine:serve
```

## Limitations & Scope Boundaries

- **Illustrative 3D flow:** Animated particles and rotating machinery visualize phase, direction, and relative heat/work flows; they are **not** CFD, heat-transfer, or turbomachinery transient simulations.
- **Excluded real-plant losses:** Net power is net shaft power ($\dot{W}_t - \dot{W}_p$). Generator electrical/mechanical losses, boiler stack/combustion losses, piping pressure drops, pump seal losses, and ambient heat leaks are excluded.
- **Subcritical single-stage simple Rankine cycle:** Reheat, regenerative feedwater heating, and supercritical cycles ($P > 20\;\text{MPa}$) are outside the validated domain and rejected explicitly.
- **Irreversible T–s transitions:** Isobars ($2 \to 3$, $4 \to 1$) and the saturation dome are calculated CoolProp property curves; irreversible $1 \to 2$ and $3 \to 4$ segments connect exact calculated endpoints because intermediate entropy generation depends on internal blade-row geometry.
