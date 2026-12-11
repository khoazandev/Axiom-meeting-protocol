# Space List Minimal UI, Resizable Columns & 4-Tier Tree Indentation Design

**Date:** 2026-12-08  
**Scope:** `src/frontend/src/components/jira/space/SpaceListAndBacklogViews.tsx`, `src/frontend/src/components/jira/space/SpaceSummaryAndBoardViews.tsx`

---

## 1. Understanding Summary

- **What is being built:** A decluttered, minimal visual refinement for Space Work Items across **List**, **Backlog**, and **Kanban Board**, featuring a unified Jira-style `Work` tree column, draggable column resizers with automatic text truncation (`...`) in **List**, icon-only `Work type` indicators, and a plain neutral `+` (`Create child item`) button.
- **Why it exists:** Eliminates visual noise from redundant text badges, colorful inline `+ STORY/TASK/BUG` pills, and separated `Type | Key | Summary` columns that prevented clear parent-child indentation across the 4-tier hierarchy (`EPIC ▸ STORY ▸ TASK ▸ BUG`).
- **Who it is for:** All Space users (`Member`, `Manager`, `Admin`, `Owner`) managing multi-tier work items.
- **Key constraints:**
  1. Combine `[Expand/Collapse ▸/▾] + [Work type icon] + [Key] + [Summary] + [+] ` into a single primary `Work` column so child items indent cohesively (`depth * 24px`) with visual tree branch connectors.
  2. Display `Work type` as **icon-only** (no text badge) with tooltip; display `Create child item` as a **plain neutral `+` icon** (no text, no extra icon, no color fill) revealed on row/card hover across **List**, **Backlog**, and **Kanban Board**.
  3. Add draggable column resize handles between all `List` table headers; shrinking a column must smoothly truncate (`...`) overflowing cell content without layout breakage.
  4. Strictly adhere to `AGENTS.md` UI Stability & Anti-Layout-Shift rules and rebuild frontend Docker after implementation.
- **Explicit non-goals:** No backend API or database schema changes; existing 4-tier hierarchy validation and `Filter` / `Group` (`All fields`) logic remain intact.

---

## 2. Assumptions & Non-Functional Requirements

- **Performance:** Pointer-based column resizing updates at 60fps completely client-side with zero network calls.
- **Persistence & Safety Bounds:** Custom column widths persist in `localStorage` keyed by `space.id`, clamped to per-column `minWidth` thresholds (`Work >= 220px`, attribute columns `90px–105px`), with double-click on a resize handle resetting that column to its default width.
- **Security & Permissions:** Read-only `VIEWER` members can resize columns and expand/collapse tree nodes, while `+` (`Create child item`) and inline edits remain restricted to `canEdit`.
- **Maintainability:** Implemented natively with HTML `<table className="table-fixed">` and `<colgroup>` (zero external table dependencies).

---

## 3. Decision Log

| Decision                                                                                | Alternatives Considered                                                                                                 | Rationale                                                                                                                                                                         |
| :-------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Unified `Work` column at the start of the List table**                                | 1. Unified `Work` column (`▸ + Icon + Key + Summary + +`)<br>2. Separate `Type \| Key \| Summary` columns               | Indenting the chevron, work-type icon, issue key, and summary together makes 4-tier parent-child depth unmistakable and removes two redundant columns.                            |
| **Native `table-fixed` + `<colgroup>` + Pointer Events for column resizing**            | 1. Native `<table className="table-fixed">` + `<colgroup>`<br>2. Dynamic CSS Grid rewrite<br>3. `@tanstack/react-table` | Zero added dependencies, 60fps resizing, native `text-overflow: ellipsis` clamping on every `<td>`, and 100% compatibility with `colSpan` group headers (`Group` / `All fields`). |
| **Plain neutral hover `+` button & icon-only `Work type` across List, Backlog & Board** | 1. Sync across List, Backlog, and Kanban Board<br>2. Apply to List only                                                 | Ensures visual consistency and minimal clutter across the entire Space Workspace while preserving child `work_type` guidance via tooltip and modal banner.                        |

---

## 4. Final Design Specification

### 4.1 Resizable Fixed-Layout List Table

- **Columns & Default / Minimum Widths:**
  - `Checkbox` (when `canEdit`): fixed `38px` (non-resizable)
  - `Work`: default `440px`, `minWidth: 220px`
  - `Labels`: default `165px`, `minWidth: 100px`
  - `Status`: default `130px`, `minWidth: 95px`
  - `Priority`: default `115px`, `minWidth: 90px`
  - `Assignee`: default `155px`, `minWidth: 105px`
  - `Due Date`: default `130px`, `minWidth: 105px`
- **Resize Handle Interaction:**
  - Right edge of each resizable `<th>` renders an interactive `w-1.5` drag handle (`cursor-col-resize`) with hover/active highlight.
  - `pointerdown` captures initial X and column width; `pointermove` updates width (`Math.max(col.minWidth, startWidth + deltaX)`); `pointerup` saves widths to `localStorage` (`axiom_space_list_cols_${space.id}`).
  - Double-clicking a column's resize handle resets that column's width to default.
- **Overflow & Truncation (`...`):**
  - Table uses `table-fixed` with explicit total pixel width (`sum(columnWidths)`), enabling horizontal scroll when total width exceeds viewport while strictly enforcing exact column widths when narrowed.
  - Every `<td>` uses `overflow-hidden`; inner text, label strips (`flex items-center gap-1 overflow-hidden whitespace-nowrap`), `<select>`, and `<input>` use `w-full min-w-0 truncate` with `title` tooltips.

### 4.2 Clear 4-Tier Tree Hierarchy (`EPIC ▸ STORY ▸ TASK ▸ BUG`)

- In `groupMode === 'NONE'` (4-tier tree mode), each row inside `Work` renders:
  1. **Tree Guide & Indentation (`depth * 24px`)**: For `depth > 0`, renders subtle vertical/elbow guide lines (`border-l` / `└─`) clearly stepping inward per level (`EPIC` = `0px`, `STORY` = `24px`, `TASK` = `48px`, `BUG` = `72px`).
  2. **Expand/Collapse Slot (`w-5 h-5 shrink-0`)**: Clickable `ChevronRight` / `ChevronDown` if `hasChildren`, otherwise subtle node dot/connector so sibling icons align cleanly.
  3. **Icon-Only Work Type (`shrink-0`)**: `14px` colored icon (`Zap` / `Bookmark` / `CheckSquare` / `Bug`) with `title={wt}` — no text badge.
  4. **Issue Key (`font-mono text-[11.5px] font-bold shrink-0`)** + **Summary (`truncate flex-1 min-w-0`)**.
  5. **Collapsed Count Pill (only when collapsed & `childCount > 0`)**: Compact neutral count pill (e.g., `+2`).
  6. **Plain Neutral `+` Action (`w-6 h-6 shrink-0`)**: Rendered only for `EPIC`, `STORY`, `TASK` when `canEdit`; uses `opacity-0 group-hover/row:opacity-100`, plain `<Plus size={14} />`, neutral slate styling (`text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md`), and `title="Create child item: Tạo STORY"` (or `TASK` / `BUG`).

### 4.3 Visual Decluttering Across List, Backlog & Kanban Board

- **List Toolbar:** Remove the verbose `"Chuỗi tạo mục con (+): EPIC -> STORY -> TASK -> BUG"` banner and remove redundant `↳ Parent: KEY (TYPE)` sub-lines in tree mode (keep a minimal parent key hint only when flat-filtered without its parent visible).
- **Backlog Rows & Epic Headers:** Replace wide `[Icon + EPIC/STORY/TASK/BUG]` badges with icon-only `Work type`, and replace colored `+ STORY/TASK/BUG` pills with the same plain neutral hover `+` button (`w-6 h-6`).
- **Kanban Board Cards:** Replace colored `+ STORY/TASK/BUG` pill on card header with the plain neutral hover `+` icon button (`w-5 h-5 opacity-0 group-hover/card:opacity-100`).
