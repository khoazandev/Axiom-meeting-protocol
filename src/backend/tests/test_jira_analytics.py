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
