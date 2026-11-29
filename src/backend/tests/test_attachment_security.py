import io
import os
import uuid
import pytest
from src.backend import models
from src.backend.api import deps
from src.backend.api.v1.jira import ATTACHMENTS_STORAGE_DIR
from src.backend.main import app


def _create_test_user_and_issue(db_session):
    unique_suffix = uuid.uuid4().hex[:6]
    user = models.User(
        email=f"attach_sec_{unique_suffix}@axiom.test",
        full_name="Attach Sec Tester",
        is_active=True,
    )
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)

    org = models.Organization(name=f"Sec Org {unique_suffix}", created_by_id=user.id)
    db_session.add(org)
    db_session.commit()

    proj = models.JiraProject(
        organization_id=org.id,
        name="Sec Project",
        key=f"SEC{unique_suffix[:3].upper()}",
        created_by_id=user.id,
    )
    db_session.add(proj)
    db_session.commit()

    issue = models.Issue(
        project_id=proj.id,
        key=f"{proj.key}-1",
        summary="Security Hardening Task",
        type=models.IssueTypeEnum.TASK,
        status=models.IssueStatusEnum.TODO,
        priority=models.IssuePriorityEnum.HIGH,
        reporter_id=user.id,
    )
    db_session.add(issue)
    db_session.commit()
    db_session.refresh(issue)
    return user, issue


def test_reject_executable_attachment(client, db_session):
    user, test_issue = _create_test_user_and_issue(db_session)
    app.dependency_overrides[deps.get_current_user] = lambda: user
    try:
        files = {"file": ("malicious.exe", b"MZ......", "application/x-dosexec")}
        res = client.post(
            f"/api/v1/jira/issues/{test_issue.id}/attachments",
            files=files,
        )
        assert res.status_code == 400, res.text
        assert "Định dạng tệp không được hỗ trợ" in res.json()["detail"]
    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)


def test_reject_spoofed_magic_bytes_attachment(client, db_session):
    user, test_issue = _create_test_user_and_issue(db_session)
    app.dependency_overrides[deps.get_current_user] = lambda: user
    try:
        # Valid .pdf extension and application/pdf MIME, but Windows PE executable MZ magic header
        spoofed_pe = {"file": ("spoofed.pdf", b"MZ\x90\x00\x03\x00\x00\x00fake_pdf", "application/pdf")}
        res_pe = client.post(
            f"/api/v1/jira/issues/{test_issue.id}/attachments",
            files=spoofed_pe,
        )
        assert res_pe.status_code == 400, res_pe.text
        assert "Định dạng tệp không được hỗ trợ" in res_pe.json()["detail"]

        # Valid .txt extension and text/plain MIME, but shell shebang payload
        spoofed_sh = {"file": ("script.txt", b"#!/bin/bash\nrm -rf /", "text/plain")}
        res_sh = client.post(
            f"/api/v1/jira/issues/{test_issue.id}/attachments",
            files=spoofed_sh,
        )
        assert res_sh.status_code == 400, res_sh.text
        assert "Định dạng tệp không được hỗ trợ" in res_sh.json()["detail"]
    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)


def test_reject_disallowed_mime_type_attachment(client, db_session):
    user, test_issue = _create_test_user_and_issue(db_session)
    app.dependency_overrides[deps.get_current_user] = lambda: user
    try:
        # Valid .pdf extension and harmless bytes, but disallowed executable MIME type
        bad_mime = {"file": ("document.pdf", b"%PDF-1.4 safe bytes", "application/x-dosexec")}
        res = client.post(
            f"/api/v1/jira/issues/{test_issue.id}/attachments",
            files=bad_mime,
        )
        assert res.status_code == 400, res.text
        assert "Định dạng tệp không được hỗ trợ" in res.json()["detail"]
    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)


def test_reject_oversized_attachment_exceeding_25mb(client, db_session):
    user, test_issue = _create_test_user_and_issue(db_session)
    app.dependency_overrides[deps.get_current_user] = lambda: user
    try:
        oversized_payload = b"%PDF-1.4 " + (b"A" * (25 * 1024 * 1024))
        files = {"file": ("huge_report.pdf", io.BytesIO(oversized_payload), "application/pdf")}
        res = client.post(
            f"/api/v1/jira/issues/{test_issue.id}/attachments",
            files=files,
        )
        assert res.status_code == 400, res.text
        assert "25MB" in res.json()["detail"]
    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)


def test_reject_path_traversal_attachment(client, db_session):
    user, test_issue = _create_test_user_and_issue(db_session)
    app.dependency_overrides[deps.get_current_user] = lambda: user
    try:
        traversal_file = {"file": ("../../etc/passwd.pdf", b"%PDF-1.4 content", "application/pdf")}
        res = client.post(
            f"/api/v1/jira/issues/{test_issue.id}/attachments",
            files=traversal_file,
        )
        assert res.status_code == 400, res.text
        assert "không hợp lệ" in res.json()["detail"]
    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)


def test_attachment_security_validation_and_orphan_cleanup(client, db_session):
    user, issue = _create_test_user_and_issue(db_session)
    app.dependency_overrides[deps.get_current_user] = lambda: user
    try:
        # TEST 1: Reject dangerous executable file (.exe)
        malicious_file = ("malware.exe", io.BytesIO(b"MZtestpayload"), "application/x-dosexec")
        res = client.post(
            f"/api/v1/jira/issues/{issue.id}/attachments",
            files={"file": malicious_file},
        )
        assert res.status_code == 400, res.text
        data = res.json()
        error_msg = str(data.get("error", {}).get("message", "") or data.get("detail", ""))
        assert "không được phép" in error_msg or "không hợp lệ" in error_msg

        # TEST 2: Accept valid document (.pdf)
        valid_pdf = ("meeting_notes.pdf", io.BytesIO(b"%PDF-1.4 sample pdf content"), "application/pdf")
        res_ok = client.post(
            f"/api/v1/jira/issues/{issue.id}/attachments",
            files={"file": valid_pdf},
        )
        assert res_ok.status_code == 201, res_ok.text
        attachment_id = res_ok.json()["id"]
        assert res_ok.json()["filename"] == "meeting_notes.pdf"

        tracked_record = (
            db_session.query(models.IssueAttachment)
            .filter(models.IssueAttachment.id == attachment_id)
            .first()
        )
        assert tracked_record is not None
        assert os.path.exists(tracked_record.file_path)

        # TEST 3: Create an untracked orphan file on disk and trigger cleanup-orphans
        orphan_dir = os.path.join(ATTACHMENTS_STORAGE_DIR, f"orphan_{uuid.uuid4().hex[:8]}")
        os.makedirs(orphan_dir, exist_ok=True)
        orphan_file_path = os.path.join(orphan_dir, "ghost.pdf")
        with open(orphan_file_path, "wb") as f:
            f.write(b"%PDF-1.4 orphaned content")
        assert os.path.exists(orphan_file_path)

        cleanup_res = client.post("/api/v1/jira/attachments/cleanup-orphans")
        assert cleanup_res.status_code == 200, cleanup_res.text
        cleanup_data = cleanup_res.json()
        assert cleanup_data["removed_files_count"] >= 1
        assert cleanup_data["freed_bytes"] >= len(b"%PDF-1.4 orphaned content")
        assert not os.path.exists(orphan_file_path)
        assert not os.path.exists(orphan_dir)

        # Verify tracked file was NOT removed by orphan cleanup
        assert os.path.exists(tracked_record.file_path)
    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)
