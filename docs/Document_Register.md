# eTravel Insurance Document Register

Version 1.3 · 18 October 2026 · Proposed review baselines for individual and group tour insurance.

**Current operating-model target:** The user describes a government travel service led by the Ministry of Culture and Tourism and Ministry of Public Security, with a Ministry of Finance governed central insurance package and common coverage terms per tier. eTravel intends to issue/publish the ePolicy; the selected insurer bears the risk. ADR-011, the UX flow and engineering plan capture this clarification. The earlier Word baselines and policy-style samples have not been silently revised. Ministry instruments, approved terms/rates and insurer issuance delegation remain pending evidence.

| Artifact                    | File                                                             | Primary decision or usage                                                                                                                                                     |
| --------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Business requirements       | `eTravel_Insurance_BRD_Individual_Group_Tour_v1_0.docx`          | Objectives, stakeholders, scope and business outcomes.                                                                                                                        |
| Product requirements        | `eTravel_Insurance_PRD_Individual_Group_Tour_v1_0.docx`          | Personas, journeys, capabilities and acceptance.                                                                                                                              |
| Functional requirements     | `eTravel_Insurance_FRD_Individual_Group_Tour_v1_0.docx`          | Detailed system behavior and workflows.                                                                                                                                       |
| Functional specification    | `eTravel_Insurance_FSD_Individual_Group_Tour_v1_0.docx`          | State machines, entities, API behavior and integration algorithms.                                                                                                            |
| Technical requirements      | `eTravel_Insurance_TRD_Individual_Group_Tour_v1_0.docx`          | Proposed architecture, controls, stack and capacity targets.                                                                                                                  |
| Entity relationship model   | `eTravel_Insurance_ERD_Individual_Group_Tour_v1_0.md`            | Logical relationships and constraints, with Mermaid diagrams.                                                                                                                 |
| Test plan and QA            | `eTravel_Insurance_Test_Plan_QA_Individual_Group_Tour_v1_0.docx` | Test cases QA-01–QA-34 and release evidence gates.                                                                                                                            |
| UX flow and design system   | `UX_Flow_Design_System.md`                                       | Customer and officer navigation, responsive behavior and initial tokens.                                                                                                      |
| eTI project-contract draft  | `eTI_Project_Contract_Template.html`                             | Print-ready, insurer-neutral adaptation of the supplied `20260325_Policy-Style.html` layout and data sections; requested cover, premium and benefits are not issued coverage. |
| eTI project-contract sample | `eTI_Project_Contract_Sample.html`                               | Static rendering with fictional traveller, schedule, premium and benefit data plus simulated states; not an issued contract, payment receipt or insurance evidence.           |
| Decision register           | `Decision_Register.md`                                           | Architecture, partner and legal choices before implementation freeze.                                                                                                         |
| Engineering plan            | `ENGINEERING.md`                                                 | Implemented stages, test trace and remaining production requirements.                                                                                                         |

## Essential document mapping

| Label               | Maintained source                                                                       |
| ------------------- | --------------------------------------------------------------------------------------- |
| PRD                 | `eTravel_Insurance_PRD_Individual_Group_Tour_v1_0.docx`                                 |
| TRD                 | `eTravel_Insurance_TRD_Individual_Group_Tour_v1_0.docx`                                 |
| App Flow            | `UX_Flow_Design_System.md`                                                              |
| UI/UX Design Brief  | `UX_Flow_Design_System.md`                                                              |
| Backend Schema      | Proposed `eTravel_Insurance_ERD_Individual_Group_Tour_v1_0.md` and `server/migrations/` |
| Implementation Plan | `docs/ENGINEERING.md`                                                                   |

**Source precedence:** Current user-approved decisions recorded in `Decision_Register.md` update older proposed baselines. Current source, migrations and tests evidence actual implementation. If an approved decision conflicts with implementation, surface the conflict for resolution; neither the decision nor implementation silently settles it.

**Evidence boundary:** The Word documents and ERD remain product reference baselines. Current source, migrations and tests describe the implementation. Signed partner contracts and accepted runtime evidence are still required for live ministry, payment and insurance behavior.
