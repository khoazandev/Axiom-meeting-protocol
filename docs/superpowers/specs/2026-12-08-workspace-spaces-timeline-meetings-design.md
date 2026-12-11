# Workspace Spaces, Timeline Top Scrollbar, Meetings Default Tab & Camera-Background Sync Design

**Date:** 2026-12-08  
**Status:** Approved

---

## 1. Understanding Summary

- **Space-based Workspace across all 3 portals (`Admin/Owner`, `Manager`, `Member`):**
  - Users of any role can initialize a **Space** with:
    - **Name**
    - **Key** automatically derived from the initials of words in `Name` (normalized ASCII uppercase, e.g., `"Hệ Thống AI"` → `HTA`), numbering work items sequentially as `KEY-1`, `KEY-2`, ..., `KEY-i` (`i++`).
    - **Space permissions:** `PRIVATE` (invited members + creator), `DEPARTMENT` (specified department + invited members + org Owner/Admin), or `ORGANIZATION` (all active org members), paired with per-Space member roles (`SPACE_ADMIN`, `EDITOR`, `VIEWER`).
    - **Statuses:** Default 4 columns `TO DO`, `IN PROGRESS`, `REVIEW`, `DONE` (`TODO`, `IN_PROGRESS`, `IN_REVIEW`, `DONE`).
  - Inside each Space, **7 views** are available:
    1. **Summary:** Flow metrics across `TO DO → IN PROGRESS → REVIEW → DONE`, completion rate, hierarchy & priority breakdown.
    2. **List:** Inline and bulk multi-row editing, powered by an instant **0ms Local JQL + Natural Language (VI/EN) Parser**.
    3. **Kanban Board:** Drag-and-drop workflow across `TO DO → IN PROGRESS → REVIEW → DONE`.
    4. **Timeline (Space level):** `Work | Status | Assignee | Timeline` table with horizontal bar dragging/resizing (`start_date` / `due_date`), relative schedule & item dependencies (`depends_on_id`), plus a top synced horizontal scrollbar.
    5. **Calendar:** Monthly calendar view of Space work items based on `start_date` and `due_date`.
    6. **Docs:** Full CRUD Markdown pages stored in the Space's database (`jira_space_docs`), plus linked meeting minutes/transcripts if the Space is linked to a meeting.
    7. **Backlog:** Reordering and flexible grouping of work items (by Sprint/Backlog, Epic hierarchy, Priority, or Status).
  - **Work Item Hierarchy (`work_type` owned by Space) & Creation:**
    - Strict 4-tier linear hierarchy belonging to each Space's `work_types`: **`EPIC -> STORY -> TASK -> BUG`**.
    - Only `EPIC` is root (`parent_id = null`); `STORY` requires an `EPIC` parent; `TASK` requires a `STORY` parent; `BUG` requires a `TASK` parent (enforced on both UI and Backend).
    - **Create Child Item (`+` icon):** Available on `EPIC` (suggests & creates `STORY`), `STORY` (suggests & creates `TASK`), and `TASK` (suggests & creates `BUG`), with explicit UI guidance for the allowed child `work_type`. `BUG` is a leaf node and cannot create children.
    - **Labels (`labels`):** Flexible Space-level label catalog persisted in DB; users can create/attach labels inline or in modals, automatically syncing new labels to the Space catalog for filtering.
    - **List Tab `Filter` & `Group` Sub-tabs (UI & Backend):**
      - `Filter`: Structured filters by `Parent`, `Assignee`, `Status`, `Work type`, and `Labels` (backed by server query params & local JQL/NL).
      - `Group`: Default 4-tier collapsible tree (`EPIC ▸ STORY ▸ TASK ▸ BUG`), single-field grouping (`Assignee`, `Status`, `Priority`, `Due date`, `Work type`, `Parent`, `Labels`, `Sprint`), and multi-level nested **`All fields`** grouping.
- **Top Horizontal Scrollbar on Project Timelines:** A synchronized horizontal scrollbar placed directly above the timeline header across `DepartmentGanttTimeline`, `ManagerTimelineTab`, `MemberTimelineTab`, and `SpaceTimelineView`.
- **Meetings List Filter Tabs:** Remove the `"Tất cả"` (`ALL`) tab and default to `"Đang họp"` (`LIVE`), leaving `Đang họp` | `Sắp diễn ra` | `Đã kết thúc`.
- **Camera & Virtual Background Two-Way Sync:** Virtual background defaults to `none` (off); selecting any non-`none` background automatically enables the camera; turning off the camera via the Camera button automatically resets the virtual background to `none` and clears the active icon state.

---

## 2. Assumptions & Non-Functional Requirements

- **Backward Compatibility:** Existing `JiraProject` rows behave seamlessly as Spaces; existing `CRITICAL` priority values map cleanly with `HIGHEST` so existing data and CI tests remain 100% green.
- **Performance:**
  - Local JQL + VI/EN Natural Language filtering executes deterministically on the client in `< 5ms` with zero LLM network latency.
  - Dual horizontal scrollbars sync `scrollLeft` with a re-entrancy lock (`isSyncingRef`) and `ResizeObserver` for 60fps scrolling.
  - UI Stability (`AGENTS.md`): All triggers, Space selectors, status/priority/type dropdowns use fixed widths with `truncate` and `title` tooltips to guarantee 0 Cumulative Layout Shift (CLS).
- **Security:** Backend validates Space read/write permissions on every Space, Work Item, and Space Doc endpoint (`VIEWER` is strictly read-only; `EDITOR` can manage items/docs; `SPACE_ADMIN` manages Space settings & member permissions).

---

## 3. Decision Log

| Topic                        | Decision                                                                                                                        | Alternatives Considered                                          | Rationale                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Portal Scope                 | Unified across all 3 portals (`Admin`, `Manager`, `Member`)                                                                     | Partial rollout to 1–2 portals                                   | Consistent cross-organization collaboration in Spaces                                 |
| Space Creation & Permissions | Any role can create Spaces; 3 visibility levels (`PRIVATE`, `DEPARTMENT`, `ORGANIZATION`) + `SPACE_ADMIN` / `EDITOR` / `VIEWER` | Restrict creation to Admin/Manager; simple Public/Private toggle | Supports personal, cross-functional, and departmental Spaces                          |
| Storage Architecture         | Extend `JiraProject` & `Issue` + add `jira_space_members` and `jira_space_docs`                                                 | Separate `/spaces` tables or external `/jira` redirect           | Preserves 100% compatibility with AI meeting task sync and role portal sidebars       |
| List JQL & NL Search         | 0ms Local Parser supporting JQL syntax and VI/EN natural language rules                                                         | Backend LLM translation                                          | Instant 0ms response, deterministic behavior, zero LLM dependency                     |
| Space `Docs` Tab             | Database-persisted Markdown CRUD per Space + linked meeting notes                                                               | Read-only meeting transcripts or standalone local notes          | Works for both standalone Spaces and meeting-linked Spaces                            |
| Camera ⮂ Background          | Default `none`; selecting background enables Camera; disabling Camera resets background to `none`                               | Persist background while Camera is off                           | Explicit state feedback; prevents unintended virtual background on next camera toggle |

---

## 4. Architecture & Data Model

### 4.1 Database Extensions (`src/backend/models.py` & `reconcile_database.py`)

- **`JiraProject` (`jira_projects`):**
  - `visibility`: `String(20)`, default `"ORGANIZATION"` (`PRIVATE` | `DEPARTMENT` | `ORGANIZATION`).
  - `statuses_json`: `Text` (JSON array of status keys/columns, default `["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE"]`).
- **`JiraSpaceMember` (`jira_space_members`):**
  - `id` (PK), `project_id` (FK `jira_projects.id`), `user_id` (FK `users.id`), `space_role` (`SPACE_ADMIN` | `EDITOR` | `VIEWER`), `created_at`.
- **`JiraSpaceDoc` (`jira_space_docs`):**
  - `id` (PK), `project_id` (FK `jira_projects.id`), `title`, `content` (Markdown text), `author_id` (FK `users.id`), `created_at`, `updated_at`.
- **`Issue` (`issues`):**
  - `start_date`: `DateTime`, nullable.
  - `depends_on_id`: `String`, FK `issues.id`, nullable.
  - `priority`: accepts `"HIGHEST"` (normalized/stored alongside `IssuePriorityEnum` safely) as well as `LOW`, `MEDIUM`, `HIGH`.
  - Hierarchy: `EPIC > STORY > TASK | BUG` via `epic_id` and `parent_id`.

### 4.2 Frontend Modules

- **`src/frontend/src/components/ui/TopSyncedScrollContainer.tsx`:** Reusable dual-scrollbar container with `ResizeObserver` width tracking.
- **`src/frontend/src/lib/localJqlParser.ts`:** Deterministic lexer/evaluator for JQL (`field = != ~ IN (...) AND/OR`) and Vietnamese/English natural language intent extraction.
- **`src/frontend/src/components/jira/space/SpaceWorkspaceHub.tsx` & sub-views:**
  - `SpaceHeaderBar`, `CreateSpaceModal`, `SpacePermissionsModal`, `CreateWorkItemModal`
  - Views: `SpaceSummaryView`, `SpaceListView`, `SpaceBoardView`, `SpaceTimelineView`, `SpaceCalendarView`, `SpaceDocsView`, `SpaceBacklogView`.
