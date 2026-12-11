# Dashboard Charts Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add Recharts charts (distribution, workload, burndown, throughput, weekly trends) to Jira Space Summary and Admin Overview.

**Architecture:** Add `Issue.completed_at` maintained by one helper `apply_status_change`. Two aggregate endpoints (Space analytics, organization overview trends) compute series in the DB layer. Frontend adds shared lazy-loaded chart components and two data hooks.

**Tech Stack:** FastAPI, SQLAlchemy, pytest, Next.js, React, Recharts, TypeScript.

Design: `docs/plans/2026-12-11-dashboard-charts-design.md`

---

## Phase 1: Backend

### Task 1: `completed_at` column and migration

**Files:**

- Modify: `src/backend/models.py` (class `Issue`, after `due_date`)
- Modify: `src/backend/main.py` (inline migration block for `issues`, near line 72-80)
- Test: `src/backend/tests/test_jira_analytics.py` (create)

**Step 1: Write the failing test** — create an issue via the existing test helpers in `test_jira_api.py` and assert `issue.completed_at is None` on a TODO issue.

**Step 2:** Run `.venv\Scripts\python.exe -m pytest src/backend/tests/test_jira_analytics.py -v` — expect FAIL (attribute missing).

**Step 3: Implement**

- `models.py`: `completed_at = Column(DateTime, nullable=True, index=True)`.
- `main.py`, in the `issues` block add:
  ```python
  if "completed_at" not in issue_cols:
      conn.execute(text("ALTER TABLE issues ADD COLUMN completed_at TIMESTAMP"))
      conn.execute(
          text("UPDATE issues SET completed_at = updated_at WHERE status = 'DONE'")
      )
  ```

**Step 4:** Re-run the test — expect PASS.

**Step 5:** Commit `feat(jira): add Issue.completed_at with backfill migration`.

### Task 2: `apply_status_change` helper

**Files:**

- Create: `src/backend/services/issue_status.py`
- Modify: `src/backend/api/v1/jira.py:2037`, `:2115`, `:2183`
- Modify: `src/backend/seed_company_hierarchy.py:506`, `src/backend/services/enterprise_seeder.py` (where Issues are created with DONE status)
- Test: `src/backend/tests/test_jira_analytics.py`

**Step 1: Failing tests** — unit tests: TODO→DONE sets `completed_at`; DONE→IN_PROGRESS clears it; DONE→DONE keeps the original value; creating an issue directly as DONE sets it.

**Step 2:** Run the tests — expect FAIL (module missing).

**Step 3: Implement**

```python
import datetime
from datetime import timezone

from .. import models


def apply_status_change(issue: models.Issue, new_status: models.IssueStatusEnum) -> None:
    issue.status = new_status
    if new_status == models.IssueStatusEnum.DONE:
        if issue.completed_at is None:
            issue.completed_at = datetime.datetime.now(timezone.utc)
    else:
        issue.completed_at = None
```

Replace each `issue.status = ...` / `item.status = ...` in `jira.py` with `apply_status_change(issue, ...)`. For direct creation as DONE (seeders and `jira.py` create paths), set `completed_at` to a sensible timestamp. Search for any remaining writes with `Get-ChildItem src/backend -Recurse -Include *.py | Select-String "\.status\s*=" ` and review each one that targets an `Issue`.

**Step 4:** Run `pytest src/backend/tests/test_jira_analytics.py src/backend/tests/test_jira_api.py -v` — expect PASS.

**Step 5:** Commit `feat(jira): centralize issue status changes in apply_status_change`.

### Task 3: Space analytics endpoint

**Files:**

- Modify: `src/backend/schemas/jira.py` (add `SpaceAnalyticsResponse`, `DailyPoint`, `WorkloadRow`)
- Modify: `src/backend/api/v1/jira.py` (add `GET /projects/{project_id}/analytics`, reuse the existing Space access dependency used by the summary/issues endpoints)
- Test: `src/backend/tests/test_jira_analytics.py`

**Step 1: Failing test** — seed issues with fixed `created_at` and `completed_at` over 5 days, call `?days=7`, assert `throughput` (created/completed per day), `burndown` (open count per day plus ideal line from first to last day) and `workload` per assignee. Add tests: non-member gets 403/404; other organization gets 404; `days=0` and `days=366` return 422.

**Step 2:** Run — expect FAIL (404 route).

**Step 3: Implement** — validate `days` with `Query(30, ge=1, le=90)`. Compute daily buckets in Python over the date range from grouped queries (`func.date(Issue.created_at)` and `func.date(Issue.completed_at)` grouped counts, plus the count of issues open before the window start). `workload`: group by `assignee_id` and status class (open vs DONE), join user names.

**Step 4:** Run — expect PASS.

**Step 5:** Commit `feat(jira): add Space analytics endpoint`.

### Task 4: Organization overview trends endpoint

**Files:**

- Modify: `src/backend/api/v1/organizations.py` (near the existing stats at lines ~558-572; add `GET /analytics/overview-trends` or under the existing organization router, matching the admin permission dependency used there)
- Test: `src/backend/tests/test_jira_analytics.py`

**Step 1: Failing test** — seed meetings in different statuses across 3 weeks plus completed issues; assert weekly series and that a MEMBER role gets 403.

**Step 2:** Run — expect FAIL.

**Step 3: Implement** — `weeks=Query(8, ge=1, le=26)`; group meetings by ISO week and status, group completed issues (`completed_at`) by week; zero-fill missing weeks.

**Step 4:** Run — expect PASS.

**Step 5:** Commit `feat(analytics): add organization overview trends endpoint`.

### Task 5: Backend gate

Run the CI command from `AGENTS.md`:
`.venv\Scripts\python.exe -m pytest src/backend/tests/ --ignore=src/backend/tests/test_llm_extraction.py --ignore=src/backend/tests/test_e2e_extraction.py -v` — expect 100% passed.

---

## Phase 2: Frontend

### Task 6: Dependency and shared chart components

**Files:**

- Modify: `src/frontend/package.json` (via `npm install recharts` in `src/frontend`)
- Create: `src/frontend/src/components/charts/ChartCard.tsx`, `DonutChart.tsx`, `BarListChart.tsx`, `TrendChart.tsx`, `chartTheme.ts`

**Steps:**

1. `ChartCard` props: `title`, `height` (fixed, default 220), `loading`, `error`, `empty`, `onRetry`, `note?`, `children`. The container height is always fixed to prevent layout shift.
2. Each Recharts chart component is a default export, loaded elsewhere with `next/dynamic(() => import(...), { ssr: false })`.
3. `chartTheme.ts` exports colors as CSS variables (`var(--primary)`, `var(--success)`, etc.).
4. Run `eslint`, `tsc --noEmit` — expect 0 errors.
5. Commit `feat(charts): add shared Recharts components`.

### Task 7: Space Summary charts

**Files:**

- Modify: `src/frontend/src/lib/api.ts` (add `jiraApi.getSpaceAnalytics(projectId, days)` and types)
- Create: `src/frontend/src/hooks/useSpaceAnalytics.ts`
- Modify: `src/frontend/src/components/jira/space/SpaceSummaryAndBoardViews.tsx` (`SpaceSummaryView`)

**Steps:**

1. Add API function and types matching `SpaceAnalyticsResponse`.
2. Hook returns `{ data, loading, error, reload }` and cancels stale requests on unmount.
3. In `SpaceSummaryView`, below the status-flow banner, add a responsive grid: donut (status), bar (priority), bar (work type) from existing `issues`; bar (workload), burndown, throughput from the hook, each in its own `ChartCard`. Show the "ước lượng" note on trend charts when the space has backfilled data.
4. `eslint`, `tsc --noEmit`, `prettier@3.9.6 --check`.
5. Rebuild: `docker compose up -d --build frontend`, check the Space Summary page in both themes.
6. Commit `feat(jira): add charts to Space Summary`.

### Task 8: Admin Overview charts

**Files:**

- Modify: `src/frontend/src/lib/api.ts` (add `getOverviewTrends(weeks)`)
- Modify: `src/frontend/src/components/admin/OverviewPulseTab.tsx`

**Steps:**

1. Add API function, types, and a small hook.
2. Add two `ChartCard`s (meetings per week stacked by status; completed tasks per week line).
3. Same checks, rebuild, visual verification.
4. Commit `feat(admin): add weekly trend charts to Overview`.

### Task 9: Final gate and merge

1. `npx --yes prettier@3.9.6 --write "**/*.{js,jsx,ts,tsx,json,md}" src/frontend/src/app/globals.css`, then `--check`.
2. Full backend pytest (Task 5 command), `eslint . --quiet`, `tsc --noEmit`.
3. Remove temporary files such as `test_shared.db`, confirm `git status` is clean, then push the feature branch and open a PR to `develop`.
4. After pushing, confirm CI with `gh run list --limit 3`.
