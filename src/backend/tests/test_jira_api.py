from datetime import datetime, timezone
import pytest
from src.backend import models
from src.backend.api import deps
from src.backend.main import app


def test_jira_full_lifecycle(client, db_session):
    # 1. Create a mock user
    user = models.User(
        email="dev@axiom.test",
        full_name="Lead Engineer",
        is_active=True,
    )
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)

    app.dependency_overrides[deps.get_current_user] = lambda: user

    try:
        # 2. Create Jira Project
        res = client.post(
            "/api/v1/jira/projects",
            json={"key": "SMA", "name": "Smart Meeting Assistant", "description": "Core SMA project"},
        )
        assert res.status_code == 201, res.text
        proj_data = res.json()
        assert proj_data["key"] == "SMA"
        project_id = proj_data["id"]

        # 3. Create Sprint
        res = client.post(
            "/api/v1/jira/sprints",
            json={"project_id": project_id, "name": "SMA Sprint 1", "goal": "Deliver MVP"},
        )
        assert res.status_code == 201
        sprint_data = res.json()
        sprint_id = sprint_data["id"]
        assert sprint_data["status"] == "PENDING"

        # 4. Start Sprint
        res = client.post(
            f"/api/v1/jira/sprints/{sprint_id}/start",
            json={"goal": "Deliver MVP on time", "duration": "TWO_WEEKS"},
        )
        assert res.status_code == 200
        assert res.json()["status"] == "ACTIVE"

        # 5. Create Issues (Story, Bug, Task)
        res1 = client.post(
            "/api/v1/jira/issues",
            json={
                "project_id": project_id,
                "summary": "Implement realtime STT pipeline",
                "type": "STORY",
                "priority": "HIGH",
                "story_points": 5,
                "sprint_id": sprint_id,
            },
        )
        assert res1.status_code == 201
        issue1 = res1.json()
        assert issue1["key"] == "SMA-1"
        assert issue1["type"] == "STORY"
        assert issue1["status"] == "TODO"

        res2 = client.post(
            "/api/v1/jira/issues",
            json={
                "project_id": project_id,
                "summary": "Fix websocket disconnect bug",
                "type": "BUG",
                "priority": "CRITICAL",
                "story_points": 2,
                "sprint_id": sprint_id,
            },
        )
        assert res2.status_code == 201
        issue2 = res2.json()
        assert issue2["key"] == "SMA-2"

        # 6. Update Issue Status (Drag-and-Drop to IN_PROGRESS, then DONE)
        res = client.put(
            f"/api/v1/jira/issues/{issue1['id']}",
            json={"status": "IN_PROGRESS"},
        )
        assert res.status_code == 200
        assert res.json()["status"] == "IN_PROGRESS"

        res = client.put(
            f"/api/v1/jira/issues/{issue1['id']}",
            json={"status": "DONE"},
        )
        assert res.status_code == 200
        assert res.json()["status"] == "DONE"

        # 7. Add Comment to Issue
        res = client.post(
            f"/api/v1/jira/issues/{issue1['id']}/comments",
            json={"content": "Pipeline tested with 99.8% accuracy."},
        )
        assert res.status_code == 200
        assert res.json()["content"] == "Pipeline tested with 99.8% accuracy."

        # 8. Complete Sprint & Rollover Incomplete Issues (SMA-2 should rollover)
        res = client.post(
            f"/api/v1/jira/sprints/{sprint_id}/complete",
            json={"move_incomplete_to_sprint_id": None},  # To Backlog
        )
        assert res.status_code == 200
        assert res.json()["status"] == "CLOSED"

        # Verify SMA-2 is now in backlog (sprint_id is None)
        res = client.get(f"/api/v1/jira/issues/{issue2['id']}")
        assert res.status_code == 200
        assert res.json()["sprint_id"] is None
        assert res.json()["status"] == "TODO"

        # 9. Test Meeting to Jira Auto-Workspace & Task Sync
        meeting = models.Meeting(
            title="Q3 Strategy Review",
            description="Discuss company quarterly OKRs and timeline for release.",
            status=models.MeetingStatusEnum.COMPLETED,
            created_by_id=user.id,
        )
        db_session.add(meeting)
        db_session.commit()
        db_session.refresh(meeting)

        # Add follow-up task to meeting
        task = models.FollowUpTask(
            meeting_id=meeting.id,
            title="Prepare financial slides for board meeting",
            description="Detailed review of Q2 revenue and Q3 forecast.",
            status=models.FollowUpTaskStatusEnum.CONFIRMED,
        )
        db_session.add(task)
        db_session.commit()

        # Sync meeting tasks to Jira
        res = client.post(
            f"/api/v1/jira/meetings/{meeting.id}/sync-to-jira",
            json={"project_key": "Q3REV", "project_name": "Q3 Strategy"},
        )
        assert res.status_code == 200
        synced_issues = res.json()
        assert len(synced_issues) == 1
        assert synced_issues[0]["summary"] == "Prepare financial slides for board meeting"
        assert synced_issues[0]["key"] == "Q3REV-1"

    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)


def test_space_lifecycle_permissions_and_docs(client, db_session):
    creator = models.User(email="creator@space.test", full_name="Space Creator", is_active=True)
    editor = models.User(email="editor@space.test", full_name="Space Editor", is_active=True)
    viewer = models.User(email="viewer@space.test", full_name="Space Viewer", is_active=True)
    outsider = models.User(email="outsider@space.test", full_name="Outsider", is_active=True)
    db_session.add_all([creator, editor, viewer, outsider])
    db_session.commit()
    for u in (creator, editor, viewer, outsider):
        db_session.refresh(u)

    try:
        # 1. Creator creates a PRIVATE Space with strict 4-tier work_types: EPIC -> STORY -> TASK -> BUG
        app.dependency_overrides[deps.get_current_user] = lambda: creator
        res_space = client.post(
            "/api/v1/jira/projects",
            json={
                "name": "Hệ Thống Quản Lý AI",
                "visibility": "PRIVATE",
                "statuses": ["TO DO", "INPROGRESS", "REVIEW", "DONE"],
                "work_types": ["EPIC", "STORY", "TASK", "BUG"],
                "strict_hierarchy": True,
                "initial_members": [
                    {"user_id": editor.id, "space_role": "EDITOR"},
                    {"user_id": viewer.id, "space_role": "VIEWER"},
                ],
            },
        )
        assert res_space.status_code == 201, res_space.text
        space = res_space.json()
        assert space["key"] == "HTQLA"
        assert space["visibility"] == "PRIVATE"
        assert space["statuses"] == ["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE"]
        assert space["work_types"] == ["EPIC", "STORY", "TASK", "BUG"]
        assert space["strict_hierarchy"] is True
        space_id = space["id"]

        # 2. Outsider cannot view PRIVATE Space (403)
        app.dependency_overrides[deps.get_current_user] = lambda: outsider
        assert client.get(f"/api/v1/jira/projects/{space_id}").status_code == 403
        assert len(client.get("/api/v1/jira/projects").json()) == 0

        # 3. Editor creates strict 4-tier chain EPIC -> STORY -> TASK -> BUG with labels
        app.dependency_overrides[deps.get_current_user] = lambda: editor

        # Cannot create orphan STORY without EPIC parent in strict Space
        assert (
            client.post(
                "/api/v1/jira/issues",
                json={"project_id": space_id, "summary": "Orphan Story", "work_type": "STORY"},
            ).status_code
            == 400
        )

        res_epic = client.post(
            "/api/v1/jira/issues",
            json={
                "project_id": space_id,
                "summary": "Core AI Architecture Epic",
                "description": "Epic description",
                "work_type": "EPIC",
                "priority": "HIGHEST",
                "labels": ["ai-core", "roadmap"],
            },
        )
        assert res_epic.status_code == 201, res_epic.text
        epic = res_epic.json()
        assert epic["key"] == "HTQLA-1"
        assert epic["work_type"] == "EPIC"
        assert epic["allowed_child_work_type"] == "STORY"
        assert epic["labels"] == ["ai-core", "roadmap"]

        res_story = client.post(
            "/api/v1/jira/issues",
            json={
                "project_id": space_id,
                "summary": "Realtime Space Timeline Story",
                "description": "Story under Epic",
                "work_type": "STORY",
                "priority": "HIGH",
                "parent_id": epic["id"],
                "labels": ["frontend"],
            },
        )
        assert res_story.status_code == 201, res_story.text
        story = res_story.json()
        assert story["key"] == "HTQLA-2"
        assert story["parent_id"] == epic["id"]
        assert story["epic_id"] == epic["id"]
        assert story["allowed_child_work_type"] == "TASK"

        res_task = client.post(
            "/api/v1/jira/issues",
            json={
                "project_id": space_id,
                "summary": "Build JQL Parser Task",
                "description": "Task under Story",
                "work_type": "TASK",
                "priority": "MEDIUM",
                "parent_id": story["id"],
                "depends_on_id": story["id"],
                "labels": ["parser", "frontend"],
            },
        )
        assert res_task.status_code == 201, res_task.text
        task_item = res_task.json()
        assert task_item["key"] == "HTQLA-3"
        assert task_item["parent_id"] == story["id"]
        assert task_item["epic_id"] == epic["id"]
        assert task_item["allowed_child_work_type"] == "BUG"
        assert task_item["depends_on_key"] == "HTQLA-2"

        # Invalid hierarchy: BUG directly under STORY must be rejected (400)
        res_bad_bug = client.post(
            "/api/v1/jira/issues",
            json={
                "project_id": space_id,
                "summary": "Invalid Bug under Story",
                "work_type": "BUG",
                "parent_id": story["id"],
            },
        )
        assert res_bad_bug.status_code == 400

        # Valid hierarchy: BUG under TASK -> 201
        res_bug = client.post(
            "/api/v1/jira/issues",
            json={
                "project_id": space_id,
                "summary": "Fix Drag Bar Offset Bug",
                "description": "Bug under Task",
                "work_type": "BUG",
                "priority": "LOW",
                "parent_id": task_item["id"],
                "labels": ["bugfix"],
            },
        )
        assert res_bug.status_code == 201, res_bug.text
        bug_item = res_bug.json()
        assert bug_item["key"] == "HTQLA-4"
        assert bug_item["parent_id"] == task_item["id"]
        assert bug_item["epic_id"] == epic["id"]
        assert bug_item["allowed_child_work_type"] is None

        # Verify Space labels catalog synced all new labels automatically
        refreshed_space = client.get(f"/api/v1/jira/projects/{space_id}").json()
        assert set(refreshed_space["labels"]) == {"ai-core", "roadmap", "frontend", "parser", "bugfix"}

        # Verify List tab Backend filters (parent_id, work_type, label)
        children_of_task = client.get(
            f"/api/v1/jira/projects/{space_id}/issues?parent_id={task_item['id']}"
        ).json()
        assert [c["key"] for c in children_of_task] == ["HTQLA-4"]

        frontend_labeled = client.get(
            f"/api/v1/jira/projects/{space_id}/issues?label=frontend"
        ).json()
        assert {c["key"] for c in frontend_labeled} == {"HTQLA-2", "HTQLA-3"}

        only_epics_and_stories = client.get(
            f"/api/v1/jira/projects/{space_id}/issues?work_type=EPIC,STORY"
        ).json()
        assert {c["key"] for c in only_epics_and_stories} == {"HTQLA-1", "HTQLA-2"}

        # 4. Bulk update in List view
        res_bulk = client.post(
            f"/api/v1/jira/projects/{space_id}/issues/bulk-update",
            json={"issue_ids": [task_item["id"], bug_item["id"]], "status": "REVIEW"},
        )
        assert res_bulk.status_code == 200
        assert all(i["status"] == "IN_REVIEW" for i in res_bulk.json())

        # 5. Space Docs CRUD by Editor
        res_doc = client.post(
            f"/api/v1/jira/projects/{space_id}/docs",
            json={"title": "Space Architecture Spec", "content": "# Overview\nMarkdown content"},
        )
        assert res_doc.status_code == 201
        doc_id = res_doc.json()["id"]

        # 6. Viewer CAN read issues & docs, CANNOT create/update issues or docs (403)
        app.dependency_overrides[deps.get_current_user] = lambda: viewer
        assert len(client.get(f"/api/v1/jira/projects/{space_id}/issues").json()) == 4
        assert len(client.get(f"/api/v1/jira/projects/{space_id}/docs").json()) == 1
        assert (
            client.post(
                "/api/v1/jira/issues",
                json={"project_id": space_id, "summary": "Blocked", "type": "TASK"},
            ).status_code
            == 403
        )
        assert (
            client.put(f"/api/v1/jira/projects/{space_id}/docs/{doc_id}", json={"content": "Nope"}).status_code
            == 403
        )

    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)


def test_unscheduled_items_staging_and_calendar_schedule_flow(client, db_session):
    owner = models.User(email="owner@unsched.test", full_name="Org Owner", is_active=True)
    editor = models.User(email="editor@unsched.test", full_name="Space Editor", is_active=True)
    viewer = models.User(email="viewer@unsched.test", full_name="Space Viewer", is_active=True)
    foreign = models.User(email="foreign@other.test", full_name="Foreign User", is_active=True)
    db_session.add_all([owner, editor, viewer, foreign])
    db_session.commit()
    for u in (owner, editor, viewer, foreign):
        db_session.refresh(u)

    org = models.Organization(name="Unsched Org", created_by_id=owner.id)
    foreign_org = models.Organization(name="Foreign Org", created_by_id=foreign.id)
    db_session.add_all([org, foreign_org])
    db_session.commit()
    db_session.refresh(org)
    db_session.refresh(foreign_org)

    member_role = models.Role(
        name="MEMBER",
        description="Member",
        scope=models.RoleScopeEnum.ORGANIZATION,
    )
    db_session.add(member_role)
    db_session.commit()
    db_session.refresh(member_role)

    db_session.add_all(
        [
            models.OrganizationMember(
                organization_id=org.id,
                user_id=editor.id,
                role_id=member_role.id,
                status=models.OrgMemberStatusEnum.ACTIVE,
            ),
            models.OrganizationMember(
                organization_id=org.id,
                user_id=viewer.id,
                role_id=member_role.id,
                status=models.OrgMemberStatusEnum.ACTIVE,
            ),
        ]
    )
    db_session.commit()

    meeting = models.Meeting(
        title="Họp Quy Hoạch Q4",
        description="Thảo luận các hạng mục triển khai và lịch phát hành sản phẩm quý 4",
        status=models.MeetingStatusEnum.COMPLETED,
        organization_id=org.id,
        created_by_id=owner.id,
    )
    db_session.add(meeting)
    db_session.commit()
    db_session.refresh(meeting)

    try:
        # 1. Create a strict 4-tier Space
        app.dependency_overrides[deps.get_current_user] = lambda: owner
        res_space = client.post(
            "/api/v1/jira/projects",
            json={
                "name": "Không Gian Sản Phẩm Q4",
                "organization_id": org.id,
                "visibility": "ORGANIZATION",
                "work_types": ["EPIC", "STORY", "TASK", "BUG"],
                "strict_hierarchy": True,
                "initial_members": [
                    {"user_id": editor.id, "space_role": "EDITOR"},
                    {"user_id": viewer.id, "space_role": "VIEWER"},
                ],
            },
        )
        assert res_space.status_code == 201, res_space.text
        space_id = res_space.json()["id"]

        # 2. Post-meeting archive stages tasks into unscheduled_items WITHOUT creating Space issues
        res_stage = client.post(
            f"/api/v1/meetings/{meeting.id}/push-to-jira",
            json={
                "tasks": [
                    {
                        "id": "draft-1",
                        "title": "Chuẩn bị tài liệu kiến trúc hệ thống",
                        "assignee_id": editor.id,
                        "deadline": "2026-12-20",
                    },
                    {
                        "id": "draft-2",
                        "title": "Kiểm tra hiệu năng truy vấn báo cáo",
                        "assignee_id": None,
                        "deadline": None,
                    },
                ]
            },
        )
        assert res_stage.status_code == 200, res_stage.text
        assert res_stage.json()["staged_count"] == 2
        assert len(client.get(f"/api/v1/jira/projects/{space_id}/issues").json()) == 0

        # 3. GET /unscheduled-items returns both staged items for org member
        unsched_list = client.get(
            f"/api/v1/jira/unscheduled-items?organization_id={org.id}"
        ).json()
        assert len(unsched_list) == 2
        item1 = next(x for x in unsched_list if "kiến trúc" in x["title"])
        item2 = next(x for x in unsched_list if "hiệu năng" in x["title"])
        assert item1["meeting_title"] == "Họp Quy Hoạch Q4"
        assert item1["assignee_id"] == editor.id

        # Foreign user from another org cannot see or schedule items
        app.dependency_overrides[deps.get_current_user] = lambda: foreign
        assert (
            len(
                client.get(
                    f"/api/v1/jira/unscheduled-items?organization_id={org.id}"
                ).json()
            )
            == 0
        )
        assert (
            client.post(
                f"/api/v1/jira/unscheduled-items/{item1['id']}/schedule",
                json={
                    "project_id": space_id,
                    "scheduled_date": "2026-12-18",
                    "work_type": "TASK",
                    "auto_create_meeting_hierarchy": True,
                },
            ).status_code
            == 403
        )

        # Space VIEWER cannot schedule onto Space Calendar (403)
        app.dependency_overrides[deps.get_current_user] = lambda: viewer
        assert (
            client.post(
                f"/api/v1/jira/unscheduled-items/{item1['id']}/schedule",
                json={
                    "project_id": space_id,
                    "scheduled_date": "2026-12-18",
                    "work_type": "TASK",
                    "auto_create_meeting_hierarchy": True,
                },
            ).status_code
            == 403
        )

        # 4. Space EDITOR drops item1 onto Calendar date 2026-12-18 with 1-click meeting hierarchy
        app.dependency_overrides[deps.get_current_user] = lambda: editor
        res_sched = client.post(
            f"/api/v1/jira/unscheduled-items/{item1['id']}/schedule",
            json={
                "project_id": space_id,
                "scheduled_date": "2026-12-18",
                "work_type": "TASK",
                "auto_create_meeting_hierarchy": True,
                "priority": "HIGH",
                "labels": ["q4-plan"],
            },
        )
        assert res_sched.status_code == 201, res_sched.text
        sched_body = res_sched.json()
        assert len(sched_body["created_issues"]) == 3  # Meeting EPIC + Meeting STORY + TASK
        scheduled_issue = sched_body["issue"]
        assert scheduled_issue["work_type"] == "TASK"
        assert scheduled_issue["due_date"].startswith("2026-12-18")
        assert scheduled_issue["meeting_id"] == meeting.id
        assert scheduled_issue["labels"] == ["q4-plan"]

        # Double-scheduling the same item returns 409 Conflict
        res_dup = client.post(
            f"/api/v1/jira/unscheduled-items/{item1['id']}/schedule",
            json={
                "project_id": space_id,
                "scheduled_date": "2026-12-19",
                "work_type": "TASK",
                "auto_create_meeting_hierarchy": True,
            },
        )
        assert res_dup.status_code == 409

        # Only item2 remains in unscheduled_items
        remaining = client.get(
            f"/api/v1/jira/unscheduled-items?organization_id={org.id}"
        ).json()
        assert [x["id"] for x in remaining] == [item2["id"]]

        # 5. Dismiss item2 -> leaves unscheduled_items pool
        res_dismiss = client.delete(f"/api/v1/jira/unscheduled-items/{item2['id']}")
        assert res_dismiss.status_code == 204
        assert (
            len(
                client.get(
                    f"/api/v1/jira/unscheduled-items?organization_id={org.id}"
                ).json()
            )
            == 0
        )

    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)


def test_workload_8h_breakdown_exclusivity_and_timeline_delta(client, db_session):
    owner = models.User(email="owner@cap.test", full_name="Cap Owner", is_active=True)
    mgr = models.User(email="mgr@cap.test", full_name="Team Manager", is_active=True)
    mem_busy = models.User(email="busy@cap.test", full_name="Busy Member", is_active=True)
    mem_idle = models.User(email="idle@cap.test", full_name="Idle Member", is_active=True)
    db_session.add_all([owner, mgr, mem_busy, mem_idle])
    db_session.commit()
    for u in (owner, mgr, mem_busy, mem_idle):
        db_session.refresh(u)

    owner_role = models.Role(
        name="OWNER",
        description="Owner",
        scope=models.RoleScopeEnum.ORGANIZATION,
        is_system=True,
    )
    mgr_role = models.Role(
        name="MANAGER",
        description="Manager",
        scope=models.RoleScopeEnum.DEPARTMENT,
        is_system=True,
    )
    mem_role = models.Role(
        name="MEMBER",
        description="Member",
        scope=models.RoleScopeEnum.ORGANIZATION,
        is_system=True,
    )
    db_session.add_all([owner_role, mgr_role, mem_role])
    db_session.commit()

    org = models.Organization(name="Capacity Org", created_by_id=owner.id)
    db_session.add(org)
    db_session.commit()
    db_session.refresh(org)

    dept_a = models.Department(organization_id=org.id, name="Team Alpha")
    dept_b = models.Department(organization_id=org.id, name="Team Beta")
    db_session.add_all([dept_a, dept_b])
    db_session.commit()

    for u, r in [
        (owner, owner_role),
        (mgr, mgr_role),
        (mem_busy, mem_role),
        (mem_idle, mem_role),
    ]:
        db_session.add(
            models.OrganizationMember(
                organization_id=org.id,
                user_id=u.id,
                role_id=r.id,
                status=models.OrgMemberStatusEnum.ACTIVE,
            )
        )
    db_session.commit()

    try:
        # 1. 1-Team Exclusivity: Owner adds mem_busy, mem_idle, mgr to Team Alpha;
        #    adding MEMBER mem_busy to Team Beta fails (409), while MANAGER mgr can join Team Beta!
        app.dependency_overrides[deps.get_current_user] = lambda: owner
        assert (
            client.post(
                f"/api/v1/organizations/{org.id}/departments/{dept_a.id}/members",
                json={"user_id": mgr.id, "role_id": mgr_role.id},
            ).status_code
            == 201
        )
        assert (
            client.post(
                f"/api/v1/organizations/{org.id}/departments/{dept_a.id}/members",
                json={"user_id": mem_busy.id, "role_id": mem_role.id},
            ).status_code
            == 201
        )
        assert (
            client.post(
                f"/api/v1/organizations/{org.id}/departments/{dept_a.id}/members",
                json={"user_id": mem_idle.id, "role_id": mem_role.id},
            ).status_code
            == 201
        )
        # Member cannot join 2nd team simultaneously
        assert (
            client.post(
                f"/api/v1/organizations/{org.id}/departments/{dept_b.id}/members",
                json={"user_id": mem_busy.id, "role_id": mem_role.id},
            ).status_code
            == 409
        )
        # Manager CAN oversee 2nd team
        assert (
            client.post(
                f"/api/v1/organizations/{org.id}/departments/{dept_b.id}/members",
                json={"user_id": mgr.id, "role_id": mgr_role.id},
            ).status_code
            == 201
        )

        # 2. Manager creates Project A & Project B; 1-Project exclusivity + add/withdraw staff
        app.dependency_overrides[deps.get_current_user] = lambda: mgr
        proj_a = client.post(
            "/api/v1/jira/projects",
            json={
                "name": "Project Alpha One",
                "key": "PAO",
                "organization_id": org.id,
                "department_id": dept_a.id,
                "strict_hierarchy": True,
                "work_types": ["EPIC", "STORY", "TASK", "BUG"],
            },
        ).json()
        proj_b = client.post(
            "/api/v1/jira/projects",
            json={
                "name": "Project Beta Two",
                "key": "PBT",
                "organization_id": org.id,
                "department_id": dept_a.id,
                "strict_hierarchy": False,
            },
        ).json()

        # Manager allocates mem_busy to Project B -> cannot allocate or assign in Project A (409)
        assert (
            client.post(
                f"/api/v1/jira/projects/{proj_b['id']}/members",
                json={"user_id": mem_busy.id, "space_role": "EDITOR"},
            ).status_code
            == 201
        )
        assert (
            client.post(
                f"/api/v1/jira/projects/{proj_a['id']}/members",
                json={"user_id": mem_busy.id, "space_role": "EDITOR"},
            ).status_code
            == 409
        )
        # Manager withdraws mem_busy from Project B -> now free to join Project A!
        assert (
            client.delete(
                f"/api/v1/jira/projects/{proj_b['id']}/members/{mem_busy.id}"
            ).status_code
            == 204
        )
        assert (
            client.post(
                f"/api/v1/jira/projects/{proj_a['id']}/members",
                json={"user_id": mem_busy.id, "space_role": "EDITOR"},
            ).status_code
            == 201
        )

        # 3. Build EPIC -> STORY in Project A
        epic = client.post(
            "/api/v1/jira/issues",
            json={
                "project_id": proj_a["id"],
                "summary": "Platform Epic",
                "work_type": "EPIC",
                "start_date": "2026-12-10T08:00:00Z",
                "due_date": "2026-12-15T17:30:00Z",
            },
        ).json()
        story = client.post(
            "/api/v1/jira/issues",
            json={
                "project_id": proj_a["id"],
                "summary": "Core Story",
                "work_type": "STORY",
                "parent_id": epic["id"],
                "start_date": "2026-12-10T08:00:00Z",
                "due_date": "2026-12-15T17:30:00Z",
            },
        ).json()

        # 4. Task >= 8h (12h) blocks direct assignment to MEMBER (400) AND notifies Manager!
        res_oversize_assign = client.post(
            "/api/v1/jira/issues",
            json={
                "project_id": proj_a["id"],
                "summary": "Oversized Migration Task",
                "work_type": "TASK",
                "parent_id": story["id"],
                "estimated_hours": 12.0,
                "assignee_id": mem_busy.id,
                "start_date": "2026-12-12T08:00:00Z",
                "due_date": "2026-12-12T17:30:00Z",
            },
        )
        assert res_oversize_assign.status_code == 400
        mgr_notifs = (
            db_session.query(models.Notification)
            .filter(
                models.Notification.user_id == mgr.id,
                models.Notification.type == "TASK_BREAKDOWN_REQUIRED",
            )
            .all()
        )
        assert len(mgr_notifs) >= 1

        # Create unassigned 12h task -> Manager breaks it down into two 6h (< 8h) sibling tasks!
        oversize_unassigned = client.post(
            "/api/v1/jira/issues",
            json={
                "project_id": proj_a["id"],
                "summary": "Oversized Migration Task",
                "work_type": "TASK",
                "parent_id": story["id"],
                "estimated_hours": 12.0,
                "start_date": "2026-12-12T08:00:00Z",
                "due_date": "2026-12-12T17:30:00Z",
            },
        ).json()

        res_bd = client.post(
            f"/api/v1/jira/issues/{oversize_unassigned['id']}/breakdown",
            json={
                "parts": [
                    {
                        "summary": "Migration Part 1 (Schema)",
                        "estimated_hours": 6.0,
                        "assignee_id": mem_busy.id,
                        "start_date": "2026-12-12T08:00:00Z",
                        "due_date": "2026-12-12T17:30:00Z",
                    },
                    {
                        "summary": "Migration Part 2 (Backfill)",
                        "estimated_hours": 5.0,
                        "assignee_id": mem_idle.id,
                        "start_date": "2026-12-13T08:00:00Z",
                        "due_date": "2026-12-15T17:30:00Z",
                    },
                ]
            },
        )
        assert res_bd.status_code == 200, res_bd.text
        bd_parts = res_bd.json()
        assert len(bd_parts) == 2

        # 5. Daily 8h Cap: mem_busy already has 6.0h on 2026-12-12 -> adding 3.0h on 2026-12-12 fails (400),
        #    while adding 1.5h on 2026-12-12 (total 7.5h <= 8h) succeeds (201)!
        assert (
            client.post(
                "/api/v1/jira/issues",
                json={
                    "project_id": proj_a["id"],
                    "summary": "Overload 3h Task",
                    "work_type": "TASK",
                    "parent_id": story["id"],
                    "estimated_hours": 3.0,
                    "assignee_id": mem_busy.id,
                    "start_date": "2026-12-12T08:00:00Z",
                    "due_date": "2026-12-12T17:30:00Z",
                },
            ).status_code
            == 400
        )
        res_fit = client.post(
            "/api/v1/jira/issues",
            json={
                "project_id": proj_a["id"],
                "summary": "Fits 1.5h Remaining Slot",
                "work_type": "TASK",
                "parent_id": story["id"],
                "estimated_hours": 1.5,
                "assignee_id": mem_busy.id,
                "start_date": "2026-12-12T08:00:00Z",
                "due_date": "2026-12-12T17:30:00Z",
            },
        )
        assert res_fit.status_code == 201, res_fit.text

        # 6. Baseline Timeline vs. Bottleneck Drag Extension (+4 days delta) & Bottleneck Notification
        # Add an overdue task starting 2026-12-10 due 2026-12-11 (already in the past if now > 2026-12-11,
        # or use 2025-01-05 so it is guaranteed past-due in any test clock!)
        # First check initial baseline span (2026-12-10 -> 2026-12-15 = 6 days)
        cap_before = client.get(f"/api/v1/jira/projects/{proj_a['id']}/capacity").json()
        assert cap_before["baseline_duration_days"] == 6
        assert cap_before["current_duration_days"] == 6
        assert cap_before["timeline_delta_days"] == 0
        assert cap_before["total_estimated_hours"] == 12.5
        # Idle member (5.0h) ranks before Busy member (7.5h)
        member_order = [m["user_id"] for m in cap_before["members"] if m["role"] == "MEMBER"]
        assert member_order == [mem_idle.id, mem_busy.id]

        # Simulate task bottleneck: set Part 2's due_date to past date first -> triggers TASK_BOTTLENECK notification
        part2_id = bd_parts[1]["id"]
        client.put(
            f"/api/v1/jira/issues/{part2_id}",
            json={"start_date": "2025-05-01T08:00:00Z", "due_date": "2025-05-02T17:30:00Z"},
        )
        cap_overdue = client.get(f"/api/v1/jira/projects/{proj_a['id']}/capacity").json()
        assert any(b["id"] == part2_id for b in cap_overdue["bottleneck_issues"])
        bottleneck_notifs = (
            db_session.query(models.Notification)
            .filter(
                models.Notification.user_id == mgr.id,
                models.Notification.type == "TASK_BOTTLENECK",
            )
            .all()
        )
        assert len(bottleneck_notifs) >= 1

        # Manager negotiates new deadline and drags Part 2 timeline to 2026-12-19 (+4 days past baseline 2026-12-15!)
        res_drag = client.put(
            f"/api/v1/jira/issues/{part2_id}",
            json={"start_date": "2026-12-13T08:00:00Z", "due_date": "2026-12-19T17:30:00Z"},
        )
        assert res_drag.status_code == 200
        cap_after = client.get(f"/api/v1/jira/projects/{proj_a['id']}/capacity").json()
        assert cap_after["baseline_duration_days"] == 6
        assert cap_after["current_duration_days"] == 10
        assert cap_after["timeline_delta_days"] == 4

    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)


def test_clean_staggered_8h_enterprise_dataset_seeder(client, db_session):
    """Verify clean reset & staggered 8h/day 4-tier dataset across 5 active + 3 historical Spaces."""
    from src.backend.services.enterprise_seeder import seed_enterprise_dataset

    report = seed_enterprise_dataset(db=db_session)
    assert report["invariant_audit"]["verified"] is True
    assert report["total_spaces"] == 8
    assert report["total_departments"] == 5
    assert report["total_unscheduled_items"] == 10
    assert report["invariant_audit"]["max_employee_daily_hours"] < 8.0

    eng_mgr = (
        db_session.query(models.User)
        .filter(models.User.email == "khoa.eng@axiom.com")
        .first()
    )
    assert eng_mgr is not None

    app.dependency_overrides[deps.get_current_user] = lambda: eng_mgr
    try:
        # Active Space ENG: 2026-11-01 -> 2027-01-01, mixed DONE/IN_REVIEW/IN_PROGRESS <= Dec 8, TODO > Dec 8
        cap_eng = client.get("/api/v1/jira/projects/ENG/capacity")
        assert cap_eng.status_code == 200, cap_eng.text
        cap_data = cap_eng.json()
        assert cap_data["baseline_start_date"] == "2026-11-01"
        assert cap_data["baseline_end_date"] == "2027-01-01"
        assert cap_data["timeline_delta_days"] == 0
        assert cap_data["needs_breakdown_issue_ids"] == []
        for mem in cap_data["members"]:
            assert mem["locked_in_other_project_id"] is None

        eng_issues = client.get("/api/v1/jira/projects/ENG/issues").json()
        pre_statuses = set()
        for iss in eng_issues:
            s_day = iss["start_date"][:10]
            if s_day > "2026-12-08":
                assert iss["status"] == "TODO"
            else:
                pre_statuses.add(iss["status"])
        assert {"DONE", "IN_REVIEW", "IN_PROGRESS"}.issubset(pre_statuses)

        # Historical Space ENG0: 2026-09-01 -> 2026-10-31, 100% DONE
        eng0_issues = client.get("/api/v1/jira/projects/ENG0/issues").json()
        assert len(eng0_issues) == 18
        assert all(iss["status"] == "DONE" for iss in eng0_issues)
    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)

