"""
Unit & Integration tests for RBAC and Jira Task Assignment / Department Transfer permissions:
1. Member cannot create top-level tasks or assign/reassign tasks to others (403 Forbidden).
2. Member can create/update subtasks and move task status to IN_PROGRESS / IN_REVIEW, but cannot approve top-level tasks to DONE (403 Forbidden).
3. Manager cannot transfer employees between departments (PATCH /api/v1/organizations/{org_id}/members/{user_id}/department requires OWNER or ADMIN -> 403 Forbidden for MANAGER).
4. Manager can assign tasks (with deadline/due_date and start_date) to members in their own department (201/200 OK), but cannot assign tasks to members of other departments (403 Forbidden).
5. Owner can assign/reassign tasks to any member across any department and transfer members between departments (200/201 OK).
"""

import uuid
from datetime import datetime, timedelta, timezone
from src.backend import models
from src.backend.api import deps
from src.backend.main import app


def test_rbac_department_transfer_and_jira_task_assignment_rules(client, db_session):
    sfx = uuid.uuid4().hex[:6]

    # 1. Seed Roles
    roles = {}
    for r_name, r_scope in [
        ("OWNER", models.RoleScopeEnum.ORGANIZATION),
        ("ADMIN", models.RoleScopeEnum.ORGANIZATION),
        ("MANAGER", models.RoleScopeEnum.DEPARTMENT),
        ("MEMBER", models.RoleScopeEnum.ORGANIZATION),
    ]:
        role = db_session.query(models.Role).filter(models.Role.name == r_name).first()
        if not role:
            role = models.Role(name=r_name, description=r_name, scope=r_scope, is_system=True)
            db_session.add(role)
            db_session.flush()
        roles[r_name] = role

    # 2. Seed Users: Owner, Manager Dept A, Member Dept A, Member Dept B
    owner = models.User(email=f"owner_{sfx}@axiom.test", full_name="Owner CEO", is_active=True)
    mgr_a = models.User(email=f"mgr_a_{sfx}@axiom.test", full_name="Manager Dept A", is_active=True)
    mem_a1 = models.User(email=f"mem_a1_{sfx}@axiom.test", full_name="Member A1", is_active=True)
    mem_a2 = models.User(email=f"mem_a2_{sfx}@axiom.test", full_name="Member A2", is_active=True)
    mem_b1 = models.User(email=f"mem_b1_{sfx}@axiom.test", full_name="Member B1", is_active=True)
    db_session.add_all([owner, mgr_a, mem_a1, mem_a2, mem_b1])
    db_session.flush()

    # 3. Seed Organization & 2 Departments (Dept A & Dept B)
    org = models.Organization(name=f"RBAC Test Org {sfx}", created_by_id=owner.id)
    db_session.add(org)
    db_session.flush()

    dept_a = models.Department(organization_id=org.id, name=f"Engineering Dept A {sfx}")
    dept_b = models.Department(organization_id=org.id, name=f"Finance Dept B {sfx}")
    db_session.add_all([dept_a, dept_b])
    db_session.flush()

    # 4. Organization Memberships
    for u, r_key in [
        (owner, "OWNER"),
        (mgr_a, "MANAGER"),
        (mem_a1, "MEMBER"),
        (mem_a2, "MEMBER"),
        (mem_b1, "MEMBER"),
    ]:
        db_session.add(
            models.OrganizationMember(
                organization_id=org.id,
                user_id=u.id,
                role_id=roles[r_key].id,
                status=models.OrgMemberStatusEnum.ACTIVE,
            )
        )

    # 5. Department Memberships
    db_session.add_all(
        [
            models.DepartmentMember(department_id=dept_a.id, user_id=mgr_a.id, role_id=roles["MANAGER"].id),
            models.DepartmentMember(department_id=dept_a.id, user_id=mem_a1.id, role_id=roles["MEMBER"].id),
            models.DepartmentMember(department_id=dept_a.id, user_id=mem_a2.id, role_id=roles["MEMBER"].id),
            models.DepartmentMember(department_id=dept_b.id, user_id=mem_b1.id, role_id=roles["MEMBER"].id),
        ]
    )

    # 6. Jira Project for Dept A
    proj_a = models.JiraProject(
        key=f"DPA{sfx[:3].upper()}",
        name="Dept A Workspace",
        organization_id=org.id,
        department_id=dept_a.id,
        created_by_id=mgr_a.id,
    )
    db_session.add(proj_a)
    db_session.commit()

    try:
        # ------------------------------------------------------------------
        # TEST 1: Manager CANNOT transfer employee between departments (403)
        # ------------------------------------------------------------------
        app.dependency_overrides[deps.get_current_user] = lambda: mgr_a
        res_transfer_mgr = client.patch(
            f"/api/v1/organizations/{org.id}/members/{mem_a1.id}/department",
            json={"department_id": dept_b.id},
        )
        assert res_transfer_mgr.status_code == 403, res_transfer_mgr.text

        # Owner CAN transfer employee between departments (200)
        app.dependency_overrides[deps.get_current_user] = lambda: owner
        res_transfer_owner = client.patch(
            f"/api/v1/organizations/{org.id}/members/{mem_a1.id}/department",
            json={"department_id": dept_a.id},
        )
        assert res_transfer_owner.status_code == 200, res_transfer_owner.text

        # ------------------------------------------------------------------
        # TEST 2: Member CANNOT create a top-level task (403)
        # ------------------------------------------------------------------
        app.dependency_overrides[deps.get_current_user] = lambda: mem_a1
        res_mem_create = client.post(
            "/api/v1/jira/issues",
            json={
                "project_id": proj_a.id,
                "summary": "Unauthorized member task creation",
                "type": "TASK",
                "assignee_id": mem_a2.id,
            },
        )
        assert res_mem_create.status_code == 403, res_mem_create.text

        # ------------------------------------------------------------------
        # TEST 3: Manager CAN create task with deadline for member in OWN department (201)
        #         Manager CANNOT assign task to member in ANOTHER department (403)
        # ------------------------------------------------------------------
        app.dependency_overrides[deps.get_current_user] = lambda: mgr_a
        due_dt = (datetime.now(timezone.utc) + timedelta(days=5)).isoformat()
        res_mgr_valid = client.post(
            "/api/v1/jira/issues",
            json={
                "project_id": proj_a.id,
                "summary": "Valid task for Dept A member with deadline",
                "type": "TASK",
                "priority": "HIGH",
                "assignee_id": mem_a1.id,
                "due_date": due_dt,
            },
        )
        assert res_mgr_valid.status_code == 201, res_mgr_valid.text
        created_issue = res_mgr_valid.json()
        assert created_issue["assignee_id"] == mem_a1.id
        assert created_issue["due_date"] is not None

        # Manager attempts to create task assigned to mem_b1 (Dept B) -> 403
        res_mgr_cross_dept = client.post(
            "/api/v1/jira/issues",
            json={
                "project_id": proj_a.id,
                "summary": "Cross-dept task assignment by Manager",
                "type": "TASK",
                "assignee_id": mem_b1.id,
            },
        )
        assert res_mgr_cross_dept.status_code == 403, res_mgr_cross_dept.text

        # Manager attempts to reassign existing issue to mem_b1 (Dept B) -> 403
        res_mgr_reassign_cross = client.put(
            f"/api/v1/jira/issues/{created_issue['id']}",
            json={"assignee_id": mem_b1.id},
        )
        assert res_mgr_reassign_cross.status_code == 403, res_mgr_reassign_cross.text

        # Manager CAN update Timeline start_date & due_date and reassign within Dept A -> 200
        new_start = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()
        new_due = (datetime.now(timezone.utc) + timedelta(days=8)).isoformat()
        res_mgr_timeline = client.put(
            f"/api/v1/jira/issues/{created_issue['id']}",
            json={
                "assignee_id": mem_a2.id,
                "start_date": new_start,
                "due_date": new_due,
            },
        )
        assert res_mgr_timeline.status_code == 200, res_mgr_timeline.text
        assert res_mgr_timeline.json()["assignee_id"] == mem_a2.id

        # ------------------------------------------------------------------
        # TEST 4: Member CANNOT reassign task to another person or move to DONE (403)
        #         Member CAN move status to IN_PROGRESS / IN_REVIEW (200)
        # ------------------------------------------------------------------
        app.dependency_overrides[deps.get_current_user] = lambda: mem_a2
        res_mem_reassign = client.put(
            f"/api/v1/jira/issues/{created_issue['id']}",
            json={"assignee_id": mem_a1.id},
        )
        assert res_mem_reassign.status_code == 403, res_mem_reassign.text

        res_mem_done = client.put(
            f"/api/v1/jira/issues/{created_issue['id']}",
            json={"status": "DONE"},
        )
        assert res_mem_done.status_code == 403, res_mem_done.text

        res_mem_review = client.put(
            f"/api/v1/jira/issues/{created_issue['id']}",
            json={"status": "IN_REVIEW"},
        )
        assert res_mem_review.status_code == 200, res_mem_review.text
        assert res_mem_review.json()["status"] == "IN_REVIEW"

        # ------------------------------------------------------------------
        # TEST 5: Owner CAN assign/reassign tasks to ANY member across departments (200/201)
        # ------------------------------------------------------------------
        app.dependency_overrides[deps.get_current_user] = lambda: owner
        res_owner_assign = client.put(
            f"/api/v1/jira/issues/{created_issue['id']}",
            json={"assignee_id": mem_b1.id, "status": "DONE"},
        )
        assert res_owner_assign.status_code == 200, res_owner_assign.text
        assert res_owner_assign.json()["assignee_id"] == mem_b1.id
        assert res_owner_assign.json()["status"] == "DONE"

    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)
