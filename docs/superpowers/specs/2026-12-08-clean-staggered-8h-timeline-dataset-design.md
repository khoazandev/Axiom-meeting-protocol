# Clean Reset & Staggered 8h/Day 4-Tier Space Timeline Dataset Design

**Date:** 2026-12-08  
**Scope:** Full Clean Reset & Deterministic Staggered Enterprise Dataset Seeder (`src/backend/services/enterprise_seeder.py`, `scripts/seed_enterprise_dataset.py`, `src/backend/tests/test_jira_api.py`), plus Hierarchical Chronological Row Ordering & Auto-Window Focus on Space Timeline (`src/frontend/src/components/jira/space/SpaceTimelineCalendarDocsViews.tsx`).

---

## 1. Understanding Summary

- **What is being built:** A clean database reset and deterministic 4-tier (`EPIC -> STORY -> TASK -> BUG`) enterprise dataset generator covering 8 Spaces (5 active projects + 3 historical completed projects), 5 Departments, ~30 employees, Sprints, Space Rosters (`JiraSpaceMember`), Space Docs (`JiraSpaceDoc`), Meetings, and post-meeting `unscheduled_items`, paired with chronological tree ordering and project-window auto-focus on the Space `Timeline` view.
- **Why it exists:** Existing seeded data predates the strict 4-tier hierarchy, `estimated_hours < 8h` workload cap, `1-Member = 1-Team & 1-Active-Project` exclusivity, and `baseline_start_date`/`baseline_end_date` features, resulting in missing start dates and overlapping parallel tasks. The new dataset ensures every Timeline renders a clean, non-overlapping waterfall staircase where no employee exceeds `8h/day`.
- **Target users:** `Owner/Admin` (`admin@axiom.com`), `Department Managers` (`manager@axiom.com`, `long.le@axiom.com`, `khoa.eng@axiom.com`, `linh.prod@axiom.com`, `nam.fin@axiom.com`), and `Members` (`member@axiom.com`, `ngoc.tran@axiom.com`, etc.) — all retaining `password123` credentials.
- **Core schedule & status constraints (Cutoff Anchor `2026-12-08`):**
  1. **5 Active Spaces (`AXM`, `AIE`, `ENG`, `PROD`, `FIN`):** Run from **`2026-11-01` to `2027-01-01`** (`baseline_start_date = 2026-11-01`, `baseline_end_date = 2027-01-01`).
  2. **Post-`2026-12-08` Cutoff Rule:** Every work item with `start_date > 2026-12-08` (`2026-12-09` through `2027-01-01`) MUST have status **`TODO`** (`100%`).
  3. **On/Before `2026-12-08` Progression:** Work items starting on or before `2026-12-08` follow realistic chronological progression: completed November/early-December items are **`DONE`**, items wrapping up around `04/12 – 07/12` are **`IN_REVIEW`**, and items spanning across `08/12` are **`IN_PROGRESS`**.
  4. **3 Historical Completed Spaces (`AIE0`, `ENG0`, `PROD0`):** Run prior to November (`2026-09-01` to `2026-10-31`) with **`100% DONE`** work items and **`CLOSED`** Sprints.
  5. **Workload & Exclusivity Compliance:** Every executable `TASK`/`BUG` has `estimated_hours < 8.0h` (`4.0h – 7.5h` across `2–3 days`, yielding `2.0h – 3.5h/day`), each employee holds at most **1 active task on any calendar day**, and each `MEMBER` belongs to **1 Department** and **1 active Space (`EDITOR`)**.
- **Explicit non-goals:** No weakening of backend RBAC, 8h/day cap, or exclusivity rules; no retention of legacy `SUBTASK` issues or dateless tasks.

---

## 2. Assumptions & Non-Functional Requirements

- **Historical Project Archive Membership:** In the 3 historical completed Spaces (`2026-09-01 -> 2026-10-31`), 100% of issues are `DONE` and participating `MEMBER`s hold `space_role = "VIEWER"` (archive read-only) so they can inspect past work without triggering a conflict against their active `EDITOR` Space (`2026-11-01 -> 2027-01-01`).
- **Timeline View Usability Across Active & Historical Windows:** Adding `45 ngày` and `65 ngày` zoom options (dimension-locked trigger width) and auto-focusing `windowStart` to a Space's `min(start_date)` whenever `today` lies outside the Space's date span ensures historical Spaces (`09/2026 – 10/2026`) render their full Gantt bars immediately upon opening.
- **Performance & Reliability:** Full clean reset + re-seed completes in `< 10s` inside a database transaction and runs an automated self-audit (`verify_seeded_dataset_invariants`) before committing.

---

## 3. Decision Log

| Decision                                                                           | Alternatives Considered                                                                                                                                      | Rationale                                                                                                                                                         |
| :--------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Deterministic Staggered Scheduler + Pre-Commit Self-Audit**                      | Algorithmic per-member cursor scheduler + invariant check vs. Manually hardcoded dates per issue vs. Sequential REST API seeding                             | Guarantees zero overlapping tasks per member, `< 8h/day` workload, exact `2026-11-01 -> 2027-01-01` project bounds, and strict `> 2026-12-08 => TODO` compliance. |
| **`VIEWER` Archive Role + `100% DONE` on Historical Spaces (`09/2026 – 10/2026`)** | `VIEWER` archive membership vs. `EDITOR` membership on both old and active projects                                                                          | Preserves historical visibility for employees while strictly honoring `1-Member = 1-Active-Project` exclusivity.                                                  |
| **4-Tier Tree Chronological Ordering + Auto-Window Focus in `SpaceTimelineView`**  | Raw unsorted issue list anchored only to `today` vs. Hierarchical chronological tree (`EPIC -> STORY -> TASK -> BUG`) + auto-focus for out-of-range projects | Produces a clean top-left-to-bottom-right waterfall staircase and immediately shows September–October completed project timelines without manual scrolling.       |

---

## 4. Final Technical Design

### 4.1 Safe Transactional Clean Reset

Before seeding, clean all existing domain tables in foreign-key-safe order:

1. Recruitment & evaluation records (`owner_approvals`, `hr_reviews`, `ai_evaluations`, `interview_sessions`, `assessment_attempts`, `assessment_definitions`, `recruitment_invitations`, `recruitment_audit_events`, `recruitment_applications`, `recruitment_policies`, `candidates`, `job_openings`, `user_resumes`).
2. Meeting & knowledge records (`extraction_corrections`, `follow_up_tasks`, `meeting_decisions`, `meeting_summaries`, `meeting_chat_messages`, `transcript_segments`, `topics`, `meeting_documents`, `meeting_members`, `knowledge_chunks`, `knowledge_documents`).
3. Space & Jira records (`issue_attachments`, `issue_comments`, `user_project_stars`, `issues`, `sprints`, `jira_space_docs`, `jira_space_members`, `jira_projects`, `meetings`).
4. Governance & membership records (`notifications`, `audit_logs`, `organization_policies`, `organization_invitations`, `department_members`, `departments`, `organization_member_permissions`, `organization_members`).

Upsert system RBAC (`OWNER`, `ADMIN`, `MANAGER`, `MEMBER`), primary `Axiom Enterprise` organization, and the 30 canonical user accounts (`password123`), assigning each `MEMBER` to exactly **1** `Department`.

### 4.2 8 Spaces Structure & Staggered Waterfall Allocation

#### A. 3 Historical Completed Spaces (`2026-09-01` to `2026-10-31` — `100% DONE`)

- `AIE0` (_Axiom Speech & Whisper Foundation v1_ — AI & R&D Dept)
- `ENG0` (_Axiom Multi-Tenant Core & Auth v1_ — Engineering Dept)
- `PROD0` (_Axiom Sovereign Design System v1_ — Product & Design Dept)
- Configuration: `strict_hierarchy = True`, `baseline_start_date = 2026-09-01`, `baseline_end_date = 2026-10-31`, 2 `CLOSED` Sprints (`01/09 -> 30/09`, `01/10 -> 31/10`), `2 EPIC -> 4 STORY -> 8 TASK/BUG` staggered cleanly across department members (`4.0h – 6.5h` per task, `status = DONE`), `JiraSpaceMember` set to `SPACE_ADMIN` for Manager and `VIEWER` for department members, plus 2 `Space Docs`.

#### B. 5 Active Department Spaces (`2026-11-01` to `2027-01-01`)

- `AXM` (_Axiom Talent & People Operations Q4_ — HR Dept)
- `AIE` (_Axiom Neural Extraction & Hybrid RAG Q4_ — AI & R&D Dept)
- `ENG` (_Axiom LiveKit Cluster & Workload Engine Q4_ — Engineering Dept)
- `PROD` (_Axiom Space Timeline & Calendar UX Q4_ — Product & Design Dept)
- `FIN` (_Axiom FinOps Governance & 2027 Budget Q4_ — Finance & Ops Dept)
- Configuration:
  - `strict_hierarchy = True`, `baseline_start_date = 2026-11-01T08:00:00Z`, `baseline_end_date = 2027-01-01T17:30:00Z`.
  - `JiraSpaceMember`: Department Manager as `SPACE_ADMIN`, each of the department's 5 `MEMBER`s as `EDITOR` (1-Member = 1-Active-Project).
  - 3 Sprints per Space:
    - Sprint 1 (`2026-11-01 -> 2026-11-21`, `CLOSED`)
    - Sprint 2 (`2026-11-22 -> 2026-12-13`, `ACTIVE`)
    - Sprint 3 (`2026-12-14 -> 2027-01-01`, `PENDING`)
  - **4-Tier Tree & Staggered Schedule (`2 EPIC -> 4 STORY -> 15 TASK/BUG` per Space):**
    - Each of the 5 team members receives **3 sequential, non-overlapping tasks** across the 62-day window, staggered by 2–3 days relative to teammates so the Gantt bars form a clean diagonal staircase:
      - **Wave 1 (Nov 01 – Nov 26):** 1 task per member (`3–4 days`, `5.0h – 7.0h`, `~1.5h–2.3h/day`) $\rightarrow$ all **`DONE`**.
      - **Wave 2 (Nov 27 – Dec 12, crossing Dec 08 anchor):**
        - Members 1 & 2 finish `27/11 -> 03/12` $\rightarrow$ **`DONE`**.
        - Member 3 finishes `03/12 -> 07/12` $\rightarrow$ **`IN_REVIEW`**.
        - Member 4 runs `06/12 -> 09/12` (`start_date <= 08/12`) $\rightarrow$ **`IN_PROGRESS`**.
        - Member 5 runs `07/12 -> 10/12` (`start_date <= 08/12`) $\rightarrow$ **`IN_PROGRESS`**.
      - **Wave 3 (Dec 10 – Jan 01, strictly `start_date >= 2026-12-10 > 2026-12-08`):**
        - 1–2 sequential tasks per member stepping cleanly from `10/12/2026` through `01/01/2027` (`5.0h – 7.5h`, `< 8h`) $\rightarrow$ **100% `TODO`**.
    - Parent `STORY` and `EPIC` `start_date` / `due_date` envelope their child tasks accurately (`min(child.start_date)` to `max(child.due_date)`), and their status reflects their children (`DONE` if all children `DONE`, `TODO` if `start_date > 2026-12-08`, `IN_PROGRESS`/`IN_REVIEW` if spanning `08/12`).
    - Sequential `depends_on_id` links connect tasks within each `STORY` so dependency chains are clean and conflict-free (`task_b.start_date > task_a.due_date`).

#### C. Meetings, Space Docs & `unscheduled_items`

- Seed `2` Markdown `Space Docs` per Space.
- Seed Departmental & Executive Meetings: meetings on/before `2026-12-08` are `COMPLETED` (with Agendas, Transcripts, Summaries, Decisions, KnowledgeChunks, and `2` `FollowUpTask`s per active department left with `issue_id = None, is_dismissed = False` in `unscheduled_items` for Calendar drag-and-drop testing); meetings after `2026-12-08` are `SCHEDULED`.

### 4.3 `SpaceTimelineView` Enhancements (`SpaceTimelineCalendarDocsViews.tsx`)

1. **Chronological 4-Tier Tree Ordering:** Order Timeline rows by `EPIC` (sorted by `start_date`), followed immediately by each `EPIC`'s `STORY` children (sorted by `start_date`), followed by each `STORY`'s `TASK`/`BUG` children (sorted by `start_date`), with subtle tree indentation (`pl-3` for `STORY`, `pl-6` for `TASK`/`BUG`) in the `Work` column.
2. **Project Window Auto-Focus & Full-Span Zoom:**
   - Add `45 ngày` and `65 ngày` options to the window duration selector (with fixed width `w-28 shrink-0` to prevent CLS) and a quick **`Đầu dự án`** button next to `Hôm nay`.
   - When `space.id` changes (or issues load for a Space), if `today` falls outside `[minStart, maxEnd]` (e.g., historical completed Spaces `01/09/2026 -> 31/10/2026`), automatically position `windowStart` at `minStart` so the completed staircase bars are immediately visible.

### 4.4 Automated Self-Audit & Unit Test Verification

- `verify_seeded_dataset_invariants(db)` runs inside `seed_enterprise_dataset()` prior to `db.commit()` and asserts:
  1. Every `TASK` and `BUG` has `0 < estimated_hours < 8.0` and valid `start_date <= due_date`.
  2. For every user and every calendar day, total open (`status != DONE`) and total historical daily hours are `<= 8.0h/day`, and no member has overlapping concurrent tasks on the same day within their active project.
  3. Every issue with `start_date > 2026-12-08` has `status == TODO`.
  4. Every issue in historical Spaces (`AIE0`, `ENG0`, `PROD0`) has `status == DONE` and `due_date <= 2026-10-31`.
  5. Every active Space (`AXM`, `AIE`, `ENG`, `PROD`, `FIN`) spans `2026-11-01` to `2027-01-01` and every `MEMBER` belongs to at most 1 Department and 1 non-`VIEWER` Space.
