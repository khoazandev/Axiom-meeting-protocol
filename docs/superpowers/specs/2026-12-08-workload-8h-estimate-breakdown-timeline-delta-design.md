# 8-Hour Workload Cap, Estimate & Work Breakdown, 1-Project/1-Team Exclusivity & Timeline Delta Forecast Design

**Date:** 2026-12-08  
**Scope:** Backend Capacity, Exclusivity, Breakdown & Baseline Engine (`models.py`, `main.py`, `schemas/jira.py`, `api/v1/jira.py`, `api/v1/departments.py`), Frontend Resource Availability, Smart Assignee Selectors, Work Breakdown Modal & Realtime Timeline Delta (`api.ts`, `SpaceWorkspaceHub.tsx`, `SpaceModals.tsx`, `SpaceSummaryAndBoardViews.tsx`, `SpaceListAndBacklogViews.tsx`, `SpaceTimelineCalendarDocsViews.tsx`), and Unit Tests (`test_jira_api.py`).

---

## 1. Understanding Summary

- **What is being built:**
  1. **Task Estimate (`estimated_hours`) & `< 8h` Work Breakdown Alert/Tool:** Every work item supports `estimated_hours`. Executable tasks assigned to staff must be `< 8h`. Tasks with `estimated_hours >= 8h` block direct `MEMBER` assignment, automatically notify the Manager (`TASK_BREAKDOWN_REQUIRED`), and offer a fast **Work Breakdown** action to split the large task into `< 8h` sibling tasks under the same `STORY`.
  2. **8h/Day Workload Cap & Fair Staff Allocation:** Managers/Admins can only assign tasks to employees who have sufficient remaining hours (`<= 8.0h/day` across unfinished tasks) during the task's date window. Assignee selectors rank `0h` (completely free) members first so no one sits idle while others are overloaded.
  3. **Team Availability & Free-Hours Matrix over Project Window:** Displays each team member's exact free days and remaining free hours across the project's active timeframe (`project_start -> project_end`), alongside total project estimated hours.
  4. **1-Member = 1-Team & 1-Project Exclusivity (Except Manager/Admin/Owner):** A `MEMBER` can only belong to 1 `Department` (Team) and participate in 1 active `JiraProject` (Space) at a time. Managers have explicit UI & API controls to add or withdraw (`remove`) personnel from a project.
  5. **Bottleneck Overdue Alert & Project Timeline Delta Display:** Tasks reaching/passing `due_date` while `status != DONE` notify the Manager (`TASK_BOTTLENECK`). When the Manager drags/adjusts task timelines on the **Timeline** tab, the UI compares the adjusted project span against the initial **Baseline Timeline** (first task start to last task end) and displays the exact day/duration delta (`+N ngày` / `-N ngày`) live while dragging and after saving.
- **Why it exists:** Prevents employee burnout and idle bench time, enforces optimal `< 8h` task sizing, keeps staff focused on a single team and project at a time, and gives Project Managers instant visibility into schedule slippage caused by bottlenecks.
- **Who it is for:** `Manager`, `Admin`, `Owner` (resource planning, breakdown, timeline adjustment) and `Member` (balanced execution).
- **Explicit non-goals:** Does not restrict `Manager`/`Admin`/`Owner` from overseeing multiple projects/teams; does not silently auto-shift deadlines without Manager confirmation.

---

## 2. Assumptions & Non-Functional Requirements

- **Daily Capacity Math:** Standard capacity is `8.0h/day`. For a task with `estimated_hours` (`< 8.0h`) spanning $D \ge 1$ calendar days (`start_date` to `due_date` inclusive), daily load is `estimated_hours / D` hours/day (if a single-day task or unscheduled single-day fallback, `D = 1`, daily load = `estimated_hours`). Any day where `existing_open_hours + new_daily_hours > 8.0` blocks assignment.
- **Baseline Timeline Initialization:** A Space's initial baseline (`baseline_start_date`, `baseline_end_date`) auto-locks the first time scheduled items exist (`min(start_date)` to `max(due_date)`), and Managers can explicitly re-snapshot the baseline via a `"Đặt lại mốc gốc"` button when intentionally expanding project scope.
- **Notification Deduplication:** Breakdown (`>= 8h`) and bottleneck (overdue `!= DONE`) notifications check existing unread notifications containing the issue's `[KEY]` and notification type to prevent duplicate spam.
- **Backward Compatibility:** Tasks created without explicit `estimated_hours` remain `None` (treated as `0h` until estimated, or defaulted to `4.0h` in UI forms) so all 133 existing unit tests remain 100% backward-compatible while strict validation enforces `< 8h` whenever `estimated_hours` is provided.

---

## 3. Decision Log

| Decision                                                                     | Alternatives Considered                                                                                                                                  | Rationale                                                                                                                  |
| :--------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------- |
| **On-the-fly Backend Capacity & Exclusivity Engine**                         | 1. Compute live from open `Issue`s + `JiraSpaceMember` / `DepartmentMember`<br>2. Separate `member_daily_slots` SQL table<br>3. Frontend-only validation | Guarantees real-time accuracy across all Spaces in the organization with zero stale cache risk and zero extra join tables. |
| **Work Breakdown splits into `< 8h` sibling `TASK`s under the same `STORY`** | 1. Split into `< 8h` `TASK`s under the same `STORY` parent<br>2. Introduce a 5th sub-task tier                                                           | Preserves the strict 4-tier Space hierarchy (`EPIC -> STORY -> TASK -> BUG`) without structural exceptions.                |
| **Persist `baseline_start_date` & `baseline_end_date` on `JiraProject`**     | 1. Persist baseline dates on `JiraProject` + live drag preview delta<br>2. Ephemeral session-only baseline                                               | Preserves the original project span across page reloads and lets Managers see cumulative slippage (`+N ngày`) accurately.  |

---

## 4. Final Design Specification

### 4.1 Database Schema Extensions (`models.py` & `main.py`)

- **`Issue`:** Add `estimated_hours = Column(Float, nullable=True)`.
- **`JiraProject`:** Add `baseline_start_date = Column(DateTime, nullable=True)` and `baseline_end_date = Column(DateTime, nullable=True)`.
- **`ensure_space_schema()` (`main.py`):** Idempotently `ALTER TABLE` to add `estimated_hours` on `issues` and `baseline_start_date`, `baseline_end_date` on `jira_projects`.

### 4.2 Backend Business Rules & Endpoints (`api/v1/jira.py` & `api/v1/departments.py`)

1. **1-Team Exclusivity (`api/v1/departments.py`):**
   - In `add_department_member`, if target user's effective org role is `MEMBER` and they already belong to another `Department` in `org_id`, return `409 Conflict`.
2. **1-Project Exclusivity & Manager Roster Authority (`api/v1/jira.py`):**
   - Allow `MANAGER` of the Space's department (in addition to `SPACE_ADMIN` / `OWNER` / `ADMIN`) to call `POST /projects/{id}/members` and `DELETE /projects/{id}/members/{user_id}` for `MEMBER` users.
   - Helper `_find_conflicting_active_project_for_member(db, user_id, current_project_id, org_id)`: checks if a `MEMBER` is already in `JiraSpaceMember` of another project or holds unfinished (`status != DONE`) issues in another project in the same org; if so, blocks allocation or task assignment with `409 Conflict`.
   - `DELETE /projects/{id}/members/{user_id}` removes the `JiraSpaceMember` row and unassigns any unfinished (`status != DONE`) issues of that user in `project.id` so they are cleanly released.
3. **`< 8h` Rule, Daily `8h` Cap & Notifications:**
   - Helper `_resolve_project_managers(db, project)`: returns Manager(s) of `project.department_id` plus `SPACE_ADMIN` / project creator so notifications always reach the responsible Manager.
   - If `estimated_hours is not None and estimated_hours >= 8.0` on a `TASK` / `BUG`:
     - Automatically send deduplicated `TASK_BREAKDOWN_REQUIRED` notification to Manager(s).
     - If `assignee_id` points to a `MEMBER`, reject assignment (`400 Bad Request`: task must be broken down `< 8h` before assigning to an employee).
   - If `assignee_id` is set and `estimated_hours` (`< 8h`) is present: compute daily hours across `[start_day .. due_day]` and verify that for every day in that range, the assignee's total open hours across all unfinished issues (excluding current issue on update) `+ new_daily_hours <= 8.0`; otherwise reject (`400 Bad Request`) with exact overloaded date & hours.
4. **Work Breakdown Endpoint (`POST /api/v1/jira/issues/{issue_id}/breakdown`):**
   - Accepts `parts: List[{ summary: str, estimated_hours: float, assignee_id?: str, start_date?: datetime, due_date?: datetime }]` (each part must have `0 < estimated_hours < 8.0`).
   - Updates the original issue to the first part (or shrinks & creates sibling `TASK`s under the same `parent_id`/`epic_id`) within one transaction and returns all resulting `< 8h` issues.
5. **Project Capacity, Availability & Bottleneck Check Endpoint (`GET /api/v1/jira/projects/{id}/capacity`):**
   - Computes project window (`window_start` to `window_end`, defaulting to next 7 days if no dated tasks yet), total project `estimated_hours` (remaining vs. completed), and baseline vs. current duration delta.
   - Evaluates overdue unfinished issues (`due_date < now` and `status != DONE`), sends deduplicated `TASK_BOTTLENECK` notifications to Manager(s), and returns `bottleneck_issues`.
   - Returns per-member availability for team/org members: `user_id`, `full_name`, `role`, `department_id`, `allocated_to_this_project`, `locked_in_other_project_key`, `active_open_hours`, `total_free_hours_in_window`, `free_days_summary`, and `daily_load: Record<YYYY-MM-DD, number>`.
6. **Baseline Snapshot / Reset Endpoint (`POST /api/v1/jira/projects/{id}/baseline`):**
   - Auto-populated whenever dated issues exist and baseline is empty; Manager can POST to lock current `min(start_date)` and `max(due_date)` as the new baseline.

### 4.3 Frontend UI Components

- **`SpaceModals.tsx` & `SpaceListAndBacklogViews.tsx`:**
  - Add `Estimate (h)` numeric input (`step="0.5"`, `min="0.5"`) in Create/Detail/Calendar Schedule modals and a compact resizable `Est.` column in `List` (showing `4h`, or amber `12h • Tách` warning when `>= 8h`).
  - Add **Work Breakdown Modal / Inline Section** for Manager/Admin on any `>= 8h` task to split into `< 8h` parts with 1 click.
  - Upgrade `Assignee` dropdowns using Space Capacity data: sort `0h` / highest free-hours available members to the top (`[Trống 8h/ngày] Tên nhân viên`), and `disabled` members who are in another project or lack enough free hours in the target date range.
- **`SpaceSummaryView` (`SpaceSummaryAndBoardViews.tsx`):**
  - Add **Project Effort & Team Availability Panel**: displays total project `Estimate (giờ)`, bottleneck alerts, and a clear table of Team members showing which project they belong to, **Add / Withdraw (`Thêm / Rút`)** roster buttons for Managers, when each member is free, and how many free hours they have across the project window.
- **`SpaceTimelineView` (`SpaceTimelineCalendarDocsViews.tsx`):**
  - Add **Project Timeline Baseline vs. Current Delta Bar** right above the Gantt chart:
    - Shows `Timeline ban đầu: DD/MM → DD/MM (N ngày)` vs `Sau điều chỉnh: DD/MM → DD/MM (M ngày)` and live delta badge (`+K ngày` in rose/amber when extended, `-K ngày` in emerald when shortened, `Không đổi` in slate), updating **live during pointer drag** on any task bar as well as after drop!
