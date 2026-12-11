from src.backend import models
from src.backend.api import deps
from src.backend.main import app


def _make_issue(db, status=models.IssueStatusEnum.TODO, key="AN-1"):
    user = models.User(email=f"{key.lower()}@axiom.test", full_name="U", is_active=True)
    db.add(user)
    db.flush()
    project = models.JiraProject(key=key.split("-")[0], name="Analytics", created_by_id=user.id)
    db.add(project)
    db.flush()
    issue = models.Issue(
        project_id=project.id, key=key, summary="s", type=models.IssueTypeEnum.TASK, status=status,
        reporter_id=user.id,
    )
    db.add(issue)
    db.commit()
    db.refresh(issue)
    return issue


def test_new_todo_issue_has_no_completed_at(db_session):
    issue = _make_issue(db_session)
    assert issue.completed_at is None


def test_apply_status_change_todo_to_done_sets_completed_at(db_session):
    from src.backend.services.issue_status import apply_status_change

    issue = _make_issue(db_session, key="AB-1")
    apply_status_change(issue, models.IssueStatusEnum.DONE)
    assert issue.status == models.IssueStatusEnum.DONE
    assert issue.completed_at is not None


def test_apply_status_change_reopen_clears_completed_at(db_session):
    from src.backend.services.issue_status import apply_status_change

    issue = _make_issue(db_session, key="AC-1")
    apply_status_change(issue, models.IssueStatusEnum.DONE)
    apply_status_change(issue, models.IssueStatusEnum.IN_PROGRESS)
    assert issue.completed_at is None


def test_apply_status_change_done_to_done_keeps_value(db_session):
    from src.backend.services.issue_status import apply_status_change

    issue = _make_issue(db_session, key="AD-1")
    apply_status_change(issue, models.IssueStatusEnum.DONE)
    first = issue.completed_at
    apply_status_change(issue, models.IssueStatusEnum.DONE)
    assert issue.completed_at == first


def test_issue_created_as_done_gets_completed_at(db_session):
    issue = _make_issue(db_session, status=models.IssueStatusEnum.DONE, key="AE-1")
    assert issue.completed_at is not None


def test_api_status_update_maintains_completed_at(client, db_session):
    user = models.User(email="api@axiom.test", full_name="Api", is_active=True)
    db_session.add(user)
    db_session.commit()
    app.dependency_overrides[deps.get_current_user] = lambda: user
    try:
        res = client.post(
            "/api/v1/jira/projects", json={"key": "APX", "name": "P", "description": "d"}
        )
        pid = res.json()["id"]
        res = client.post(
            "/api/v1/jira/issues", json={"project_id": pid, "summary": "x", "type": "TASK"}
        )
        iid = res.json()["id"]
        assert client.put(f"/api/v1/jira/issues/{iid}", json={"status": "DONE"}).status_code == 200
        issue = db_session.get(models.Issue, iid)
        db_session.refresh(issue)
        assert issue.completed_at is not None
        assert client.put(f"/api/v1/jira/issues/{iid}", json={"status": "TODO"}).status_code == 200
        db_session.refresh(issue)
        assert issue.completed_at is None
    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)

# ---------------------------------------------------------------------------
# Task 3 / 4: analytics endpoints
# ---------------------------------------------------------------------------
import datetime as _dt

import pytest

FIXED_TODAY = _dt.date(2026, 3, 11)  # Wednesday


def _dtm(day: _dt.date, hour: int = 10) -> _dt.datetime:
    return _dt.datetime(day.year, day.month, day.day, hour, 0, 0)


@pytest.fixture
def fixed_today(monkeypatch):
    from src.backend.api.v1 import jira as jira_api
    from src.backend.api.v1 import organizations as org_api

    monkeypatch.setattr(jira_api, "_utc_today", lambda: FIXED_TODAY)
    monkeypatch.setattr(org_api, "_utc_today", lambda: FIXED_TODAY)


def _role(db, name):
    role = db.query(models.Role).filter_by(name=name).first()
    if not role:
        role = models.Role(name=name, scope=models.RoleScopeEnum.ORGANIZATION, is_system=True)
        db.add(role)
        db.flush()
    return role


def _org_with_members(db, tag):
    owner = models.User(email=f"own-{tag}@axiom.test", full_name="Owner", is_active=True)
    member = models.User(email=f"mem-{tag}@axiom.test", full_name="Member", is_active=True)
    db.add_all([owner, member])
    db.flush()
    org = models.Organization(name=f"Org {tag}", created_by_id=owner.id)
    db.add(org)
    db.flush()
    for u, rname in ((owner, "OWNER"), (member, "MEMBER")):
        db.add(
            models.OrganizationMember(
                organization_id=org.id, user_id=u.id, role_id=_role(db, rname).id,
                status=models.OrgMemberStatusEnum.ACTIVE,
            )
        )
    db.commit()
    for o in (owner, member, org):
        db.refresh(o)
    return org, owner, member


def _space_with_issues(db, tag="ZZ"):
    org, owner, member = _org_with_members(db, tag.lower())
    project = models.JiraProject(
        key=tag, name="Space", created_by_id=owner.id, organization_id=org.id, visibility="ORGANIZATION"
    )
    db.add(project)
    db.flush()
    d = FIXED_TODAY
    S = models.IssueStatusEnum
    specs = [
        # (n, created, completed, assignee, status)
        (1, d - _dt.timedelta(days=20), None, owner, S.TODO),  # before window (days=7)
        (2, d - _dt.timedelta(days=10), d - _dt.timedelta(days=8), owner, S.DONE),  # before window
        (3, d - _dt.timedelta(days=4), d - _dt.timedelta(days=2), member, S.DONE),
        (4, d - _dt.timedelta(days=4), None, member, S.IN_PROGRESS),
        (5, d - _dt.timedelta(days=2), d, None, S.DONE),
        (6, d, None, None, S.TODO),
    ]
    for n, created, completed, assignee, st in specs:
        db.add(
            models.Issue(
                project_id=project.id, key=f"{tag}-{n}", summary="s", type=models.IssueTypeEnum.TASK,
                status=st, reporter_id=owner.id, assignee_id=assignee.id if assignee else None,
                created_at=_dtm(created), completed_at=_dtm(completed, 15) if completed else None,
            )
        )
    db.commit()
    db.refresh(project)
    return project, org, owner, member


def _as(user):
    app.dependency_overrides[deps.get_current_user] = lambda: user


def test_space_analytics_values(client, db_session, fixed_today):
    project, org, owner, member = _space_with_issues(db_session)
    try:
        _as(owner)
        res = client.get(f"/api/v1/jira/projects/{project.id}/analytics?days=7")
        assert res.status_code == 200, res.text
        body = res.json()
        assert body["days"] == 7
        dates = [p["date"] for p in body["throughput"]]
        assert dates[0] == "2026-03-05" and dates[-1] == "2026-03-11" and len(dates) == 7
        tp = {p["date"]: (p["created"], p["completed"]) for p in body["throughput"]}
        assert tp["2026-03-05"] == (0, 0)  # zero filled
        assert tp["2026-03-07"] == (2, 0)
        assert tp["2026-03-09"] == (1, 1)
        assert tp["2026-03-11"] == (1, 1)
        # open before window: issues 1 and 2(done) -> 1 open
        bd = {p["date"]: p["open"] for p in body["burndown"]}
        assert bd["2026-03-05"] == 1
        assert bd["2026-03-07"] == 3
        assert bd["2026-03-09"] == 3  # +1 created -1 completed(#3 on 03-09)
        assert bd["2026-03-11"] == 3  # +1 created (#6) -1 completed (#5)
        ideal = [p["ideal"] for p in body["burndown"]]
        assert ideal[0] == 1 and ideal[-1] == 0
        rows = {r["user_id"]: r for r in body["workload"]}
        assert rows[owner.id]["open"] == 1 and rows[owner.id]["done"] == 1
        assert rows[owner.id]["name"] == "Owner"
        assert rows[member.id]["open"] == 1 and rows[member.id]["done"] == 1
        assert rows[None]["open"] == 1 and rows[None]["done"] == 1
        assert rows[None]["name"] == "unassigned"
    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)


@pytest.mark.parametrize("days", [0, 91, 366])
def test_space_analytics_days_validation(client, db_session, fixed_today, days):
    project, org, owner, member = _space_with_issues(db_session, "ZV")
    try:
        _as(owner)
        res = client.get(f"/api/v1/jira/projects/{project.id}/analytics?days={days}")
        assert res.status_code == 422
    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)


def test_space_analytics_rejects_other_org_user(client, db_session, fixed_today):
    project, org, owner, member = _space_with_issues(db_session, "ZX")
    _, other_owner, _ = _org_with_members(db_session, "zx2")
    try:
        _as(other_owner)
        res = client.get(f"/api/v1/jira/projects/{project.id}/analytics")
        assert res.status_code in (403, 404)
    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)


def test_space_analytics_unknown_project_404(client, db_session, fixed_today):
    _, owner, _ = _org_with_members(db_session, "zu")
    try:
        _as(owner)
        assert client.get("/api/v1/jira/projects/nope-id/analytics").status_code == 404
    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)


def _seed_trends(db):
    org, owner, member = _org_with_members(db, "tr")
    project = models.JiraProject(key="TR", name="T", created_by_id=owner.id, organization_id=org.id)
    db.add(project)
    db.flush()
    M = models.MeetingStatusEnum
    # current week starts Mon 2026-03-09; previous 2026-03-02; before 2026-02-23
    for i, (day, st) in enumerate(
        [
            (_dt.date(2026, 3, 10), M.COMPLETED),
            (_dt.date(2026, 3, 11), M.COMPLETED),
            (_dt.date(2026, 3, 11), M.SCHEDULED),
            (_dt.date(2026, 3, 3), M.CANCELLED),
            (_dt.date(2026, 2, 24), M.COMPLETED),
        ]
    ):
        db.add(
            models.Meeting(
                organization_id=org.id, created_by_id=owner.id, title=f"m{i}", status=st,
                scheduled_at=_dtm(day), created_at=_dtm(day),
            )
        )
    for n, day in enumerate([_dt.date(2026, 3, 9), _dt.date(2026, 3, 4), _dt.date(2026, 3, 5)]):
        db.add(
            models.Issue(
                project_id=project.id, key=f"TR-{n}", summary="s", type=models.IssueTypeEnum.TASK,
                status=models.IssueStatusEnum.DONE, reporter_id=owner.id,
                created_at=_dtm(day), completed_at=_dtm(day),
            )
        )
    db.commit()
    return org, owner, member


def test_overview_trends_values(client, db_session, fixed_today):
    org, owner, member = _seed_trends(db_session)
    try:
        _as(owner)
        res = client.get(f"/api/v1/organizations/{org.id}/analytics/overview-trends?weeks=3")
        assert res.status_code == 200, res.text
        body = res.json()
        assert body["weeks"] == 3
        pts = body["series"]
        assert [p["week_start"] for p in pts] == ["2026-02-23", "2026-03-02", "2026-03-09"]
        assert pts[0]["meetings"]["COMPLETED"] == 1 and pts[0]["issues_completed"] == 0
        assert pts[1]["meetings"]["CANCELLED"] == 1 and pts[1]["issues_completed"] == 2
        assert pts[2]["meetings"]["COMPLETED"] == 2 and pts[2]["meetings"]["SCHEDULED"] == 1
        assert pts[2]["issues_completed"] == 1
        assert pts[2]["meetings"]["IN_PROGRESS"] == 0  # zero filled
        assert pts[2]["meetings_total"] == 3
    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)


def test_overview_trends_member_forbidden(client, db_session, fixed_today):
    org, owner, member = _seed_trends(db_session)
    try:
        _as(member)
        res = client.get(f"/api/v1/organizations/{org.id}/analytics/overview-trends")
        assert res.status_code == 403
    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)


@pytest.mark.parametrize("weeks", [0, 27])
def test_overview_trends_weeks_validation(client, db_session, fixed_today, weeks):
    org, owner, member = _seed_trends(db_session)
    try:
        _as(owner)
        res = client.get(f"/api/v1/organizations/{org.id}/analytics/overview-trends?weeks={weeks}")
        assert res.status_code == 422
    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)
