# Unscheduled Items Pool & Space Calendar Drag-and-Drop Scheduling Design

**Date:** 2026-12-08  
**Scope:** Meeting Post-Processing (`meeting_end.py`, `ArchiveTransferModal.tsx`, `meeting-room-client.tsx`), Backend Unscheduled Items API (`models.py`, `main.py`, `schemas/jira.py`, `api/v1/jira.py`), Space Calendar Drag-and-Drop UI (`SpaceTimelineCalendarDocsViews.tsx`, `SpaceWorkspaceHub.tsx`, `api.ts`), and Backend Unit Tests (`test_jira_api.py`).

---

## 1. Understanding Summary

- **What is being built:**
  1. **Decouple Meeting Action Items from Direct Workspace Insertion:** Action items extracted during or at the end of a meeting are no longer auto-created as Workspace `Issue` records; instead, they enter a staging repository called **`unscheduled_items`**.
  2. **`unscheduled_items` Drawer & Drag-and-Drop onto Space `Calendar`:** Inside each Space's **`Calendar`** sub-tab (`SpaceCalendarView`), a dedicated collapsible **`unscheduled_items`** drawer displays pending meeting action items (scoped by organization/meeting visibility, filterable by Meeting and Assignee, with draft dismissal).
  3. **Drop-to-Schedule Confirmation with 4-Tier Hierarchy Enforcement:** Dragging an unscheduled item onto a Calendar date cell opens a pre-filled mini confirmation modal (dropped date, summary, assignee, meeting context) allowing the user to select a valid `Work type` & `Parent` (`EPIC -> STORY -> TASK -> BUG`, including a 1-click auto-create/reuse Meeting `EPIC ▸ STORY` option) to create the official Space `Issue` and remove the item from `unscheduled_items`.
- **Why it exists:** Prevents raw, unscheduled meeting action items from polluting project Spaces without explicit date scheduling and proper 4-tier hierarchy placement.
- **Who it is for:** `Owner/Admin`, `Manager`, and `Member` users (with Space `canEdit` rights) triaging and scheduling post-meeting action items.
- **Key constraints:**
  - Preserve full meeting provenance (`meeting_id`, `transcript_segment_id`, `evidence_quote`) when converting an `unscheduled_item` into a Space `Issue`.
  - Enforce multi-tenant organization & meeting visibility rules and Space RBAC (`VIEWER` cannot schedule into a Space).
  - Lock filter trigger widths per `AGENTS.md` UI Stability & Anti-Layout-Shift rules.
- **Explicit non-goals:** Does not alter the standalone outer left-sidebar `Calendar` (meeting schedule view); does not silently push items into any Space without explicit user scheduling.

---

## 2. Assumptions & Non-Functional Requirements

- **Performance:** HTML5 Drag-and-Drop highlights target Calendar day cells at 60fps; `GET /api/v1/jira/unscheduled-items` executes in `< 100ms` via indexed queries on `follow_up_tasks` and `meetings`.
- **Atomicity & Idempotency:** Scheduling an item runs in a single database transaction that creates the `Issue` and sets `FollowUpTask.issue_id = new_issue.id`. Attempting to schedule an already-scheduled item returns `409 Conflict`, preventing duplicate Workspace tasks.
- **Security & Multi-Tenancy:** Strict isolation by `organization_id`; `Member` users only see unscheduled items from meetings they attended, created, or belong to within their department (excluding restricted `EXECUTIVE`/`BOARD` meetings they are not part of).
- **Maintainability:** Reuses `FollowUpTask` (`issue_id IS NULL` and `is_dismissed = False`) as the single source of truth so meeting minutes (`MeetingDetailsModal`) and `unscheduled_items` never diverge.

---

## 3. Decision Log

| Decision                                                                                         | Alternatives Considered                                                                                                                                                           | Rationale                                                                                                                                             |
| :----------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Place `unscheduled_items` drawer inside Space `Calendar` sub-tab**                             | 1. Space `Calendar` sub-tab<br>2. Outer sidebar Meeting Calendar<br>3. Both                                                                                                       | Directly connects unscheduled meeting action items to a target Space's schedule and 4-tier work hierarchy.                                            |
| **Back `unscheduled_items` with `follow_up_tasks` (`issue_id IS NULL`, `is_dismissed = False`)** | 1. Single source of truth on `follow_up_tasks` + `/api/v1/jira/unscheduled-items`<br>2. Separate `unscheduled_items` SQL table<br>3. Orphan `Issue` rows with `project_id = NULL` | Eliminates data duplication with meeting minutes, preserves AI transcript/evidence links, and keeps all existing AI extraction pipelines 100% intact. |
| **Mini confirmation modal on Calendar date drop**                                                | 1. Pre-filled mini modal with 4-tier Parent selector + 1-click Meeting `EPIC ▸ STORY` option<br>2. Silent auto-insert without confirmation                                        | Guarantees strict compliance with `EPIC -> STORY -> TASK -> BUG` while allowing 1-click scheduling even in an empty Space.                            |

---

## 4. Final Design Specification

### 4.1 Database & Post-Meeting Flow Changes

- **`FollowUpTask` Model (`src/backend/models.py` & `src/backend/main.py`):**
  - Add `is_dismissed = Column(Boolean, default=False, nullable=False)` (auto-migrated idempotently in `ensure_space_schema()`).
- **Post-Meeting Staging (`src/backend/api/v1/meeting_end.py`, `ArchiveTransferModal.tsx`, `meeting-room-client.tsx`):**
  - Update `POST /api/v1/meetings/{meeting_id}/push-to-jira` (and alias/behavior) so confirming tasks at meeting end upserts confirmed `FollowUpTask` records with `issue_id = None` and `is_dismissed = False` into `unscheduled_items` **without** creating `JiraProject` or `Issue` rows directly.
  - Update `ArchiveTransferModal` copy & `meeting-room-client.tsx` (`handleConfirmArchive` and `handleOpenJiraWorkspace`) so ending a meeting saves action items to `unscheduled_items` and navigates to the Workspace (`Calendar` sub-tab ready for drag-and-drop scheduling) rather than auto-calling `syncMeetingTasksToJira`.

### 4.2 Backend `unscheduled_items` API (`src/backend/api/v1/jira.py` & `src/backend/schemas/jira.py`)

- **`GET /api/v1/jira/unscheduled-items`:**
  - Query params: `organization_id` (optional, defaults to user's active org), `meeting_id` (optional), `assignee_id` (`me`, `unassigned`, or user UUID).
  - Filters `FollowUpTask` where `issue_id IS NULL` and `is_dismissed == False`, joined with `Meeting` scoped to accessible meetings in the organization.
  - Response schema `UnscheduledItemResponse`: `id`, `meeting_id`, `meeting_title`, `department_id`, `title`, `description`, `evidence_quote`, `transcript_segment_id`, `assignee_id`, `assignee_name`, `suggested_deadline`, `source`, `created_at`.
- **`POST /api/v1/jira/unscheduled-items/{item_id}/schedule`:**
  - Request schema `ScheduleUnscheduledItemRequest`: `project_id`, `scheduled_date` (`YYYY-MM-DD`), `start_date` (optional `YYYY-MM-DD`), `summary` (optional override), `description` (optional), `work_type` (`EPIC` | `STORY` | `TASK` | `BUG`, default `TASK`), `parent_id` (optional), `auto_create_meeting_hierarchy` (bool, default `False`), `priority` (default `MEDIUM`), `assignee_id` (optional), `labels` (optional `List[str]`).
  - Validates Space `canEdit` permissions (`403` for `VIEWER` or unauthorized user).
  - Returns `409 Conflict` if `task.issue_id` is already populated.
  - If `auto_create_meeting_hierarchy=True` and `work_type == "TASK"` without `parent_id`, reuses or creates `[Meeting EPIC] -> [Meeting STORY]` inside the target Space so strict 4-tier hierarchy is satisfied seamlessly; otherwise validates `work_type` & `parent_id` via `_validate_and_resolve_hierarchy`.
  - Allocates sequential `KEY-i`, creates `Issue` with `start_date`, `due_date`, `meeting_id`, `transcript_segment_id`, links `task.issue_id = issue.id` (`task.status = CONFIRMED`), commits atomically, and returns `IssueResponse`.
- **`DELETE /api/v1/jira/unscheduled-items/{item_id}`:**
  - Marks `task.is_dismissed = True` after verifying meeting/org access (`204 No Content`).

### 4.3 Frontend Space `Calendar` Drag-and-Drop UI (`SpaceTimelineCalendarDocsViews.tsx` & `SpaceWorkspaceHub.tsx`)

- **Space Sub-Tab Badge:** `Calendar` sub-tab button displays a subtle count pill when `unscheduledItems.length > 0`.
- **Two-Pane Calendar Layout:**
  - **Left/Main Monthly Grid:** Every day cell supports `onDragOver` (highlights cell with blue dashed ring + `+ Lên lịch DD/MM` indicator) and `onDrop` (opens the Mini Schedule Confirmation Modal for that `unscheduled_item` + `cell.dateStr`). Existing scheduled items on the Calendar can also be clicked to view/edit details.
  - **Right Collapsible `unscheduled_items` Drawer (`w-80 shrink-0`):**
    - Header with count badge and collapse/refresh controls.
    - Fixed-width filter selects (`Cuộc họp` & `Phụ trách`) preventing layout shift.
    - Draggable item cards (`draggable={canEdit}`) showing drag grip, title, meeting badge, assignee/suggested date, and hover `×` dismiss button.
- **Mini Schedule Confirmation Modal:**
  - Pre-fills dropped `start_date` & `due_date`, `summary`, `assignee_id`, `priority`, and `work_type` (`TASK` by default).
  - Offers valid `Parent` dropdown for the selected `work_type`, plus the 1-click **"Tự tạo/gắn nhánh EPIC ▸ STORY của cuộc họp"** option when `work_type === 'TASK'`.
  - On submit, calls `POST /api/v1/jira/unscheduled-items/{id}/schedule`, adds the returned `Issue` immediately to the Space's `issues` state, and removes the item from `unscheduledItems`.
