# The Invention Lab — Visual Master Architecture
**Version 1.0 | 2026-11-30 | Living architectural map, not an installation manifest**

> The inventions become our curriculum. The pipeline becomes our laboratory. Curiosity becomes our teacher.

**One authoritative design. Multiple scientific representations. Traceable evidence.**

This companion to the [four-layer engineering architecture](INVENTION-LAB-ENGINEERING-ARCHITECTURE.md) is a visual orientation guide for humans and agents. Open it in GitHub to view the diagrams. It maps responsibilities, scientific environments, interfaces, current experiments and possible future instruments. It does not replace the source specifications, runbooks or evidence records and does not authorize new work. Digital exploration only; no fabrication obligation.

## 1. Human–AI collaboration: the laboratory's nervous system

```mermaid
flowchart TD
    H["Human<br/>Curiosity, imagination, values, judgment"]
    C["ChatGPT<br/>Research, learning, architecture, coordination, review"]
    H <--> C
    C --> A["Authorized work order<br/>GitHub + shared dispatcher"]
    C --> L["Local agent UI<br/>Human-approved operations"]
    A --> G["Antigravity / Codex / OpenCode"]
    L --> G
    G --> S["Engineering and scientific instruments"]
    S --> E["Artifacts, experiments, tests, findings"]
    E --> V["Independent review + human interpretation"]
    V --> C
    V --> H
    A -.-> N["Claim and terminal notifications"]
    N -.-> H
    classDef human fill:#e7d9b8,stroke:#91713e,color:#29251d
    classDef coordination fill:#dbe8f3,stroke:#52799b,color:#17324b
    classDef science fill:#dcebe0,stroke:#55886b,color:#203b2a
    class H human
    class C,A,L,G,N coordination
    class S,E,V science
```

The human and AI conversation is the intellectual orchestration layer; Python is a computational orchestration tool. Human intent, aesthetics and judgment determine meaningful questions and approve scope. Agents implement bounded tasks and report back; a builder's success message is not independent scientific acceptance. Local UI and remote dispatch are complementary. The remote control plane manages authorization, isolated worktrees, receipts and publication; it does not own the physical laws or design decisions.

## 2. Four layers: a recurring cycle of discovery

```mermaid
flowchart TD
    I["1. Imagination<br/>Observe nature, research, question, envision"]
    D["2. CAD / geometry<br/>Dimensions, constraints, authoritative design"]
    S["3. Simulation<br/>Physics, assumptions, numerical instruments"]
    V["4. Interaction and validation<br/>Explore, measure, compare, interpret"]
    I --> D --> S --> V --> I
    D --> V
    V -.-> D
    classDef creative fill:#e7d9b8,stroke:#91713e,color:#29251d
    classDef geometry fill:#dbe8f3,stroke:#52799b,color:#17324b
    classDef science fill:#dcebe0,stroke:#55886b,color:#203b2a
    class I creative
    class D geometry
    class S,V science
```

Validation runs through all four layers. An illustrative render is not a scientific result; a dimensioned solid is not proof of mechanical durability. A simulation is a model of reality, not physical measurement. Our objective is to investigate nature through technology, not merely create convincing pictures.

## 3. Mac workstation: independently maintained scientific environments

```mermaid
flowchart TD
    subgraph W["Mac workstation — reusable runtime lanes"]
      direction TB
      subgraph P["Geometry and numerical foundation — established"]
        CAD["Python 3.12 + CadQuery + OCP"]
        NUM["Python / NumPy / VTK<br/>Analytical and geometric analysis"]
        CAD --> NUM
      end
      subgraph O["Optical science — M2 integration in progress"]
        LB["Ladybug Core<br/>Solar position"]
        HB["Honeybee Core / Radiance<br/>Scene, materials, sensors"]
        RA["Radiance native binaries<br/>Light transport"]
        LB --> HB --> RA
      end
      subgraph F["Future specialist lanes — candidates only"]
        DY["Dynamics<br/>MuJoCo / Chrono"]
        AE["Aerodynamics<br/>OpenVSP / VSPAERO"]
        CF["Fluid flow<br/>OpenFOAM"]
        ST["Structures<br/>Gmsh / CalculiX"]
        EN["Building energy<br/>EnergyPlus"]
      end
      SH["Shared engineering interface<br/>Specs, coordinate maps, versioned files, Python runners"]
      CAD <--> SH
      NUM <--> SH
      HB <--> SH
      RA --> SH
      SH -.-> DY
      SH -.-> AE
      SH -.-> CF
      SH -.-> ST
      SH -.-> EN
      DY -.-> SH
      AE -.-> SH
      CF -.-> SH
      ST -.-> SH
      EN -.-> SH
    end
    SH --> BL["Blender<br/>Visual meshes, studio presentation"]
    SH --> WEB["Three.js<br/>Interactive data, charts and model inspection"]
    BL --> WEB
    WEB --> REV["Human exploration and independent validation"]
    classDef existing fill:#dbe8f3,stroke:#52799b,color:#17324b
    classDef active fill:#dcebe0,stroke:#55886b,color:#203b2a
    classDef candidate fill:#f0f0f0,stroke:#888,color:#333,stroke-dasharray: 5 4
    class CAD,NUM,SH,BL,WEB existing
    class LB,HB,RA active
    class DY,AE,CF,ST,EN candidate
```

**Legend:** blue = established foundation or existing interface; green = active integration, not yet accepted; dashed gray = proposed candidates, not installed or authorized by this map. The shared interface is a file-and-runner contract, not a proposed new middleware service. The optical environment is separate from CAD; Python coordinates tools throughout, not just at one point in the flow.

| Lane | Role | Status at this snapshot |
|---|---|---|
| Geometry | CadQuery 2.8.0, OCP 7.9.3.1, Python 3.12.12; parametric solids, assembly and STEP | Frozen v1.0 foundation |
| Numerical | Python, NumPy, VTK; analytical controls and geometric ray intersection | Demonstrated in LW-LIGHT-001; draft review evidence |
| Optics | Ladybug Core, Honeybee Core / Honeybee Radiance, Radiance binaries | M2 benchmark fixture prepared; local provisioning/calibration requested, not independently confirmed |
| Visual | Blender 4.4.0, GLB, Three.js, Vite, Playwright | Existing verified baseline; newer preview integration remains draft |
| Agent infrastructure | Shared dispatcher, provider CLIs, scoped authorization and validators | Frozen baseline and successful new remote receipt; notification reliability under review |
| Specialist instruments | Dynamics, aerodynamics, fluid mechanics, structural and thermal candidates | Future evaluation only |

Use the existing [agent runbook](INVENTION-LAB-AGENT-RUNBOOK.md), [baseline pins and acceptance](INVENTION-LAB-V1-BASELINE-ACCEPTANCE.md) and [technology landscape](INVENTION-LAB-TOOL-LANDSCAPE.md) for exact details. Prefer native Apple Silicon and small controlled experiments. Install each approved tool once in a compatible isolated runtime; record provenance, exact lock, resource use and rollback. Do not modify the CAD environment to satisfy an optical dependency or assume every provider has access to every instrument.

## 4. One design, many scientific representations

```mermaid
flowchart TD
    D["Design intent and versioned parameters"] --> C["CadQuery / OCP<br/>Authoritative CAD and STEP"]
    C --> VIS["Tessellation / Blender / GLB<br/>Visual representation"]
    C --> GEO["Derived analysis geometry<br/>Explicit units, pose, IDs, transformations"]
    GEO --> P["Python scientific runners"]
    B["Boundary conditions, materials,<br/>loads, sky, sensors, assumptions"] --> P
    P --> A["Analytical references"]
    P --> S["Appropriate specialist solver"]
    A --> Q["Compare, verify, record uncertainty"]
    S --> Q
    Q --> R["Versioned results + run manifest<br/>JSON / CSV / VTK / native output"]
    VIS --> W["Three.js interactive model"]
    R --> W
    W --> H["Human interpretation and new questions"]
    H --> D
```

CAD owns dimensions. The solver owns calculated behavior under its assumptions. The renderer owns presentation. Python prepares inputs, calls tools, checks outputs and preserves provenance. In this lab CAD uses millimetres and Z-up; the established Three.js mapping is metres with CAD [x,y,z] mapped to [x,z,-y]. Record other solver mappings explicitly. STEP, GLB, solver meshes and semantic room/robot models are different representations; conversions require verification and may intentionally simplify geometry.

Minimum scientific record: source revision, design parameters, units and axes, geometry mapping, tool/lock versions, boundary conditions and physical material assumptions, solver flags, raw results, run IDs/hashes, analytical benchmark, negative controls, convergence where applicable, baseline comparison and limitations. Keep raw host-specific logs and credentials out of Git. Never use aesthetic display colors or transparency as unverified physical material properties.

## 5. Active investigation — Living Window to Living Room

```mermaid
flowchart TD
    M["Frozen LW-SHADE-002<br/>51 named solids, 13 linked slats"]
    M --> L["M1 LW-LIGHT-001<br/>Python + VTK ray intersection<br/>Direct beam blockage"]
    L --> B["M2 optical benchmark<br/>Analytical reference and five virtual sensors"]
    B --> O["Isolated Ladybug / Honeybee / Radiance<br/>Provision and calibrate"]
    O --> G["M3 room scene<br/>CAD-derived window and room surfaces"]
    G --> R["Python + Honeybee + Radiance<br/>Calculated illuminance"]
    R --> I["Three.js Living Room<br/>Clean visual mode and scientific overlay"]
    I --> V["M4 independent validation<br/>Reusable optical capability"]
    V -.-> F["M5 optional further questions<br/>Seasonal daylight or ventilation"]
    classDef established fill:#dbe8f3,stroke:#52799b,color:#17324b
    classDef active fill:#dcebe0,stroke:#55886b,color:#203b2a
    classDef future fill:#f0f0f0,stroke:#888,color:#333,stroke-dasharray: 5 4
    class M,L,B established
    class O active
    class G,R,I,V,F future
```

The window study progresses from geometric direct sunlight blockage to a room-scale illuminance investigation. The proposed first room is a simple rectangular reference scene, with architectural furnishings initially presentation-only unless included explicitly in the optical model. Sun position alone does not specify a complete sky or irradiance input.

```mermaid
flowchart TD
    CAD["CAD window + room surfaces"] --> H["Honeybee scene/export"]
    LB["Ladybug<br/>Location, date, time, north"] --> SKY["Explicit sun and sky inputs"]
    SKY --> H
    MS["Optical materials and sensor locations"] --> H
    H --> R["Radiance oconv + rtrace<br/>Irradiance samples"]
    R --> P["Python<br/>RGB-to-lux, comparison, provenance"]
    REF["Analytical and direct CLI references"] --> P
    P --> VIEW["Three.js<br/>Matched scientific scenarios"]
    CAD --> GLB["CAD-derived GLB visual geometry"]
    GLB --> VIEW
    VIEW --> Q["How does the shade affect daylight?"]
```

Honeybee is the preferred scene/export route subject to parity with direct Radiance; the direct CLI remains a reference/fallback. The browser consumes versioned solver results, not fictitious live lux values; unmatched scenarios must show stale/unavailable status. Direct-only benchmark is not validation of diffuse sky, interreflection, glare, annual energy, thermal comfort or real measured daylight.

**Checkpoint, 2026-11-30:** [PR #49](https://github.com/heyitschien/threejs-experiment-animations/pull/49) preserves the direct-beam study; [PR #50](https://github.com/heyitschien/threejs-experiment-animations/pull/50) adds the stdlib benchmark fixture (worker-reported 11/11 tests; actual Radiance/Honeybee not run). Local M2 optical installation and reference runs are the immediate objective. Independent runtime acceptance and scoped provider access are pending. M3 room study is not implemented. See [roadmap PR #32](https://github.com/heyitschien/threejs-experiment-animations/pull/32) and [milestone tracker #33](https://github.com/heyitschien/threejs-experiment-animations/issues/33).

## 6. Future instrument selection — follow curiosity, not a tool checklist

| Question | Candidate instrument | CAD-derived representation | First useful scientific check |
|---|---|---|---|
| How does a hand grasp or a mechanism move under load? | MuJoCo; Chrono if justified | Joints, inertias, collision shapes, actuator and contact data | Pendulum period, timestep sensitivity |
| How does a wing fly? | OpenVSP / VSPAERO | Parametric wing sections and reference areas | Lift trend against reference; attached-flow limitations |
| How does air move through a vent? | OpenFOAM | Watertight fluid domain, mesh and boundary conditions | Simple channel pressure-flow comparison |
| How does a structure carry load? | Gmsh / CalculiX | Structural elements, material data, supports and loads | Analytical beam and mesh convergence |
| How does a room gain and lose heat? | EnergyPlus, compatible Honeybee thermal workflow | Thermal zones, constructions, weather and schedules | Simple heat balance |

These are research candidates from the existing [technology landscape](INVENTION-LAB-TOOL-LANDSCAPE.md), not verified installs. Each new instrument earns its place through a meaningful question, official source/license review, host compatibility, controlled reference case, resource cost and reproducible results. No need to implement everything; reuse the simplest instrument already available.

## 7. Repository and operational map

| Location | Responsibility |
|---|---|
| [Invention Lab repository](https://github.com/heyitschien/threejs-experiment-animations) | Canonical designs, experiments, views, evidence and scientific documentation |
| [Agent Orchestration repository](https://github.com/heyitschien/agent-orchestration) | Shared execution infrastructure, authorization and independent validators |
| [Central mailbox #38](https://github.com/heyitschien/agent-orchestration/issues/38) | Authorized remote work orders and execution receipts |
| [Operator runbook](https://github.com/heyitschien/agent-orchestration/blob/main/docs/cao-dispatch/OPERATOR-RUNBOOK.md) | Current dispatch contract and security/operational procedures |
| [Living Record #21](https://github.com/heyitschien/threejs-experiment-animations/issues/21) | Standing project instructions and maintenance record |
| [Preview PR #30](https://github.com/heyitschien/threejs-experiment-animations/pull/30) | Independent browser routes and preview packaging; cloud update not confirmed |
| [Reliability issue #53](https://github.com/heyitschien/agent-orchestration/issues/53) | Missing-receipt/notification and recovery investigation |

Preserve OCTO, HNG-001, LW-SHADE-001, LW-SHADE-002 and newer experimental artifacts independently. Remote acceptance requires observed claim/execution/terminal evidence; a successful receipt does not prove notification delivery or solver validity. Use local UI for approved provisioning, never bypass permissions, never publish private host data. No merge, deployment, policy expansion or cross-repository change follows from this document.

## 8. Evidence anchors and maintenance

Snapshot sources reviewed for this map:
- Lab main: [b1a2d6c7](https://github.com/heyitschien/threejs-experiment-animations/commit/b1a2d6c79b5a74db34a0f0212d9888db55037448); frozen `invention-lab-v1.0` baseline. [Acceptance record](INVENTION-LAB-V1-BASELINE-ACCEPTANCE.md).
- Control plane main: [14f8a42e](https://github.com/heyitschien/agent-orchestration/commit/14f8a42e699f2bf540386e320509d5823accca63); baseline acceptance supersedes older statements that the shade validator was still only proposed.
- Roadmap [7243e435](https://github.com/heyitschien/threejs-experiment-animations/blob/7243e4356a8e4a5591217050559c53c05a4ddbeb/docs/INVENTION-LAB-LIVING-WINDOW-ENVIRONMENTAL-ROADMAP.md).
- Direct-beam learning guide [e30c01a3](https://github.com/heyitschien/threejs-experiment-animations/blob/e30c01a3f59df9e4aa72018788984c4efb8be7b6/docs/INVENTION-LAB-LW-LIGHT-001-EXECUTIVE-LEARNING-GUIDE.md).
- Optical benchmark [c398ccb1](https://github.com/heyitschien/threejs-experiment-animations/blob/c398ccb1db5f2f49816080f0d7d25fc8ef4beac0/experiments/invention-lab/lw-daylight-benchmark/README.md) and [remote receipt](https://github.com/heyitschien/agent-orchestration/issues/38#issuecomment-7299868431).

Update this map after meaningful capability changes, not every job. Reconcile status against actual commits and evidence, retain historical revisions in Git, and keep proposed tools visibly distinct from working tools. Keep the document accessible through the Living Record. This is a documentation-only snapshot while local M2 work is underway.

**Imagine freely. Learn deeply. Build thoughtfully. Share responsibly.**
