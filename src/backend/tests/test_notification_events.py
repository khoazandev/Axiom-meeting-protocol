import uuid
from datetime import datetime, timedelta, timezone
from src.backend import models
from src.backend.api import deps
from src.backend.api.v1.notifications import broadcaster, send_user_notification
from src.backend.main import app


def _setup_org_and_users(db_session):
    suffix = uuid.uuid4().hex[:6]
    admin_user = models.User(
        email=f"notif_admin_{suffix}@axiom.test",
        full_name="Notification Admin",
        is_active=True,
    )
    member_user = models.User(
        email=f"notif_member_{suffix}@axiom.test",
        full_name="Notification Member",
        is_active=True,
    )
    second_member = models.User(
        email=f"notif_member2_{suffix}@axiom.test",
        full_name="Second Member",
        is_active=True,
    )
    db_session.add_all([admin_user, member_user, second_member])
    db_session.commit()
    db_session.refresh(admin_user)
    db_session.refresh(member_user)
    db_session.refresh(second_member)

    owner_role = db_session.query(models.Role).filter(models.Role.name == "OWNER").first()
    if not owner_role:
        owner_role = models.Role(
            name="OWNER",
            description="Owner",
            scope=models.RoleScopeEnum.ORGANIZATION,
        )
        db_session.add(owner_role)
        db_session.commit()

    member_role = db_session.query(models.Role).filter(models.Role.name == "MEMBER").first()
    if not member_role:
        member_role = models.Role(
            name="MEMBER",
            description="Member",
            scope=models.RoleScopeEnum.ORGANIZATION,
        )
        db_session.add(member_role)
        db_session.commit()

    test_org = models.Organization(
        name=f"Notification Test Org {suffix}",
        created_by_id=admin_user.id,
    )
    db_session.add(test_org)
    db_session.commit()
    db_session.refresh(test_org)

    db_session.add_all(
        [
            models.OrganizationMember(
                organization_id=test_org.id,
                user_id=admin_user.id,
                role_id=owner_role.id,
                status=models.OrgMemberStatusEnum.ACTIVE,
            ),
            models.OrganizationMember(
                organization_id=test_org.id,
                user_id=member_user.id,
                role_id=member_role.id,
                status=models.OrgMemberStatusEnum.ACTIVE,
            ),
            models.OrganizationMember(
                organization_id=test_org.id,
                user_id=second_member.id,
                role_id=member_role.id,
                status=models.OrgMemberStatusEnum.ACTIVE,
            ),
        ]
    )
    db_session.commit()
    return test_org, admin_user, member_user, second_member


def test_create_issue_with_project_and_summary_generates_notification(client, db_session):
    test_org, admin_user, member_user, _ = _setup_org_and_users(db_session)
    suffix = uuid.uuid4().hex[:4].upper()

    app.dependency_overrides[deps.get_current_user] = lambda: admin_user
    try:
        proj_res = client.post(
            "/api/v1/jira/projects",
            json={
                "key": f"NT{suffix}",
                "name": "Notification Project",
                "organization_id": test_org.id,
            },
        )
        assert proj_res.status_code == 201, proj_res.text
        project_id = proj_res.json()["id"]

        issue_res = client.post(
            "/api/v1/jira/issues",
            json={
                "project_id": project_id,
                "summary": "Triển khai hệ thống SSE Notification",
                "assignee_id": member_user.id,
                "priority": "HIGH",
            },
        )
        assert issue_res.status_code == 201, issue_res.text

        # Switch to member_user and verify notification
        app.dependency_overrides[deps.get_current_user] = lambda: member_user
        notif_res = client.get("/api/v1/notifications")
        assert notif_res.status_code == 200
        data = notif_res.json()
        assert data["unread_count"] >= 1
        assert any(
            "Triển khai hệ thống SSE Notification" in n["title"]
            for n in data["notifications"]
        )
    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)


def test_create_issue_with_organization_id_and_title_generates_notification(client, db_session):
    """Exact spec payload from Task 3.1: title + organization_id + assignee_id + priority."""
    test_org, admin_user, member_user, _ = _setup_org_and_users(db_session)

    app.dependency_overrides[deps.get_current_user] = lambda: admin_user
    try:
        payload = {
            "title": "Nhiệm vụ kiểm tra thông báo",
            "organization_id": test_org.id,
            "assignee_id": member_user.id,
            "priority": "HIGH",
        }
        res = client.post("/api/v1/jira/issues", json=payload)
        assert res.status_code == 201, res.text
        assert res.json()["summary"] == "Nhiệm vụ kiểm tra thông báo"

        app.dependency_overrides[deps.get_current_user] = lambda: member_user
        notif_res = client.get("/api/v1/notifications")
        assert notif_res.status_code == 200
        assert any(
            "Nhiệm vụ kiểm tra thông báo" in n["title"]
            for n in notif_res.json()["notifications"]
        )
    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)


def test_reassign_issue_generates_notification_for_new_assignee(client, db_session):
    test_org, admin_user, member_user, second_member = _setup_org_and_users(db_session)

    app.dependency_overrides[deps.get_current_user] = lambda: admin_user
    try:
        create_res = client.post(
            "/api/v1/jira/issues",
            json={
                "title": "Task cần chuyển giao",
                "organization_id": test_org.id,
                "assignee_id": member_user.id,
                "priority": "MEDIUM",
            },
        )
        assert create_res.status_code == 201, create_res.text
        issue_id = create_res.json()["id"]

        # Reassign to second_member
        update_res = client.put(
            f"/api/v1/jira/issues/{issue_id}",
            json={"assignee_id": second_member.id},
        )
        assert update_res.status_code == 200, update_res.text
        assert update_res.json()["assignee_id"] == second_member.id

        app.dependency_overrides[deps.get_current_user] = lambda: second_member
        notif_res = client.get("/api/v1/notifications")
        assert notif_res.status_code == 200
        assert any(
            "Task cần chuyển giao" in n["title"]
            for n in notif_res.json()["notifications"]
        )
    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)


def test_schedule_meeting_generates_notifications_for_org_members(client, db_session):
    test_org, admin_user, member_user, _ = _setup_org_and_users(db_session)
    future_time = (datetime.now(timezone.utc) + timedelta(hours=3)).isoformat()

    app.dependency_overrides[deps.get_current_user] = lambda: admin_user
    try:
        res = client.post(
            "/api/v1/meetings",
            json={
                "title": "Họp chiến lược quý 4",
                "organization_id": test_org.id,
                "scheduled_at": future_time,
            },
        )
        assert res.status_code == 201, res.text

        app.dependency_overrides[deps.get_current_user] = lambda: member_user
        notif_res = client.get("/api/v1/notifications")
        assert notif_res.status_code == 200
        notifications = notif_res.json()["notifications"]
        assert any(
            n["type"] in ("MEETING_SCHEDULED", "MEETING_STARTED")
            and "Họp chiến lược quý 4" in n["content"]
            for n in notifications
        )
    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)


def test_broadcaster_receives_realtime_payload_on_send_user_notification(db_session):
    _, _, member_user, _ = _setup_org_and_users(db_session)

    queue = broadcaster.register(member_user.id)
    try:
        notif = send_user_notification(
            db=db_session,
            user_id=member_user.id,
            title="Thông báo SSE tức thời",
            content="Kiểm tra hàng đợi realtime broadcaster",
            type="TASK_ASSIGNED",
            link="/member?tab=jira",
        )
        assert not queue.empty()
        payload = queue.get_nowait()
        assert payload["id"] == notif.id
        assert payload["user_id"] == member_user.id
        assert payload["title"] == "Thông báo SSE tức thời"
        assert payload["content"] == "Kiểm tra hàng đợi realtime broadcaster"
        assert payload["type"] == "TASK_ASSIGNED"
    finally:
        broadcaster.unregister(member_user.id, queue)
