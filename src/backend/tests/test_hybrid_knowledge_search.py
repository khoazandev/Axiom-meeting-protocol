import json
import uuid
import pytest
from src.backend import models
from src.backend.api import deps
from src.backend.core.security import create_access_token
from src.backend.main import app
from src.backend.services.embedding_service import embedding_service


def _seed_org_and_member(db_session):
    unique_suffix = uuid.uuid4().hex[:6]
    user = models.User(
        email=f"knowledge_user_{unique_suffix}@axiom.test",
        full_name="Knowledge Expert",
        is_active=True,
    )
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)

    org = models.Organization(name=f"Knowledge Org {unique_suffix}", created_by_id=user.id)
    db_session.add(org)
    db_session.commit()
    db_session.refresh(org)

    role = db_session.query(models.Role).filter(models.Role.name == "MEMBER").first()
    if not role:
        role = models.Role(name="MEMBER", description="Member", scope=models.RoleScopeEnum.ORGANIZATION)
        db_session.add(role)
        db_session.commit()

    member = models.OrganizationMember(
        organization_id=org.id,
        user_id=user.id,
        role_id=role.id,
        status=models.OrgMemberStatusEnum.ACTIVE,
    )
    db_session.add(member)
    db_session.commit()
    db_session.refresh(member)

    token = create_access_token(data={"sub": user.id})
    return user, org, member, token


def test_semantic_query_retrieves_relevant_transcript(client, db_session):
    """Task 5.1 Step 1: Search with synonyms that share zero exact keywords with the transcript segment."""
    user, test_org, member, member_token = _seed_org_and_member(db_session)

    meeting = models.Meeting(
        organization_id=test_org.id,
        created_by_id=user.id,
        title="Họp Hội Đồng Quản Trị Định Kỳ",
        status=models.MeetingStatusEnum.COMPLETED,
    )
    db_session.add(meeting)
    db_session.commit()

    # Segment 1 uses finance/growth synonyms without the exact words "chiến lược", "doanh thu", or "quý tới"
    seg_finance = models.TranscriptSegment(
        meeting_id=meeting.id,
        sequence=1,
        speaker_id=user.id,
        start_time="00:01:10",
        end_time="00:01:45",
        content="Kế hoạch tăng trưởng lợi nhuận và doanh số tài chính kèm ngân sách năm sau rất khả quan.",
    )
    # Segment 2 is completely unrelated (engineering/audio infrastructure)
    seg_unrelated = models.TranscriptSegment(
        meeting_id=meeting.id,
        sequence=2,
        speaker_id=user.id,
        start_time="00:02:00",
        end_time="00:02:30",
        content="Báo cáo kỹ thuật về hạ tầng âm thanh WebRTC và máy chủ LiveKit đã hoàn thành tốt.",
    )
    db_session.add_all([seg_finance, seg_unrelated])
    db_session.commit()

    res = client.get(
        f"/api/v1/knowledge/search?query=chiến lược doanh thu quý tới&organization_id={test_org.id}",
        headers={"Authorization": f"Bearer {member_token}"},
    )
    assert res.status_code == 200, res.text
    payload = res.json()
    results = payload["matches"]
    assert len(results) > 0

    top_match = results[0]
    assert top_match["id"] == seg_finance.id
    assert top_match["type"] == "transcript"
    assert top_match["meeting_id"] == meeting.id
    assert top_match["start_time"] == "00:01:10"
    assert top_match["end_time"] == "00:01:45"
    assert top_match["context_label"] is not None
    assert top_match["score"] > 0


def test_hybrid_knowledge_search_post_and_chunks(client, db_session):
    """Verify POST /api/v1/knowledge/search ranks hybrid FTS + vector chunks and transcripts accurately."""
    user, org, member, member_token = _seed_org_and_member(db_session)

    meeting = models.Meeting(
        organization_id=org.id,
        created_by_id=user.id,
        title="Họp Tổng Kết Dự Án",
        status=models.MeetingStatusEnum.COMPLETED,
    )
    db_session.add(meeting)
    db_session.commit()

    seg_exact_and_semantic = models.TranscriptSegment(
        meeting_id=meeting.id,
        sequence=1,
        speaker_id=user.id,
        start_time="00:00:05",
        end_time="00:00:15",
        content="Chúng ta cần tối ưu hóa chiến lược tăng trưởng doanh thu quý 4 bằng AI.",
    )
    seg_tech = models.TranscriptSegment(
        meeting_id=meeting.id,
        sequence=2,
        speaker_id=user.id,
        start_time="00:00:16",
        end_time="00:00:30",
        content="Báo cáo kỹ thuật về hạ tầng âm thanh WebRTC đã hoàn thành tốt.",
    )
    chunk_text = "Báo cáo phân tích lợi nhuận, ngân sách tài chính và mục tiêu doanh số kinh doanh."
    chunk_vec = embedding_service.embed_text(chunk_text)
    chunk_semantic = models.KnowledgeChunk(
        meeting_id=meeting.id,
        source_type=models.TranscriptSourceTypeEnum.DOCUMENT,
        source_id="doc-finance-001",
        content=chunk_text,
        chunk_index=0,
        metadata_json=json.dumps({
            "embedding": chunk_vec,
            "start_time": "00:05:00",
            "end_time": "00:05:30",
            "speaker_name": "CFO Advisor",
        }),
    )
    db_session.add_all([seg_exact_and_semantic, seg_tech, chunk_semantic])
    db_session.commit()

    app.dependency_overrides[deps.get_current_user] = lambda: user
    app.dependency_overrides[deps.get_current_org_member] = lambda: member
    try:
        res = client.post(
            "/api/v1/knowledge/search",
            headers={"X-Organization-ID": org.id},
            json={"query": "chiến lược doanh thu"},
        )
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["total_matches"] >= 2
        matches = data["matches"]

        # Exact + semantic match should rank #1, followed by the semantic finance KnowledgeChunk
        assert matches[0]["id"] == seg_exact_and_semantic.id
        assert matches[0]["type"] == "transcript"
        assert matches[0]["start_time"] == "00:00:05"
        assert matches[0]["score"] > matches[1]["score"]

        chunk_matches = [m for m in matches if m["type"] == "chunk"]
        assert len(chunk_matches) == 1
        assert chunk_matches[0]["id"] == chunk_semantic.id
        assert chunk_matches[0]["speaker_name"] == "CFO Advisor"
        assert chunk_matches[0]["context_label"] is not None

        # Unrelated WebRTC technical segment should not match finance query
        matched_ids = {m["id"] for m in matches}
        assert seg_tech.id not in matched_ids
    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)
        app.dependency_overrides.pop(deps.get_current_org_member, None)


def test_hybrid_search_tenant_isolation_and_no_false_positives(client, db_session):
    """Ensure hybrid search enforces tenant isolation and returns empty matches for unrelated queries."""
    user1, org1, member1, token1 = _seed_org_and_member(db_session)
    user2, org2, member2, token2 = _seed_org_and_member(db_session)

    meeting1 = models.Meeting(
        organization_id=org1.id,
        created_by_id=user1.id,
        title="Internal Security Audit",
        status=models.MeetingStatusEnum.COMPLETED,
    )
    meeting2 = models.Meeting(
        organization_id=org2.id,
        created_by_id=user2.id,
        title="Confidential Foreign Meeting",
        status=models.MeetingStatusEnum.COMPLETED,
    )
    db_session.add_all([meeting1, meeting2])
    db_session.commit()

    db_session.add_all([
        models.TranscriptSegment(
            meeting_id=meeting1.id,
            sequence=1,
            speaker_id=user1.id,
            start_time="00:00:10",
            end_time="00:00:20",
            content="Kiểm tra chính sách bảo mật và phân quyền RBAC trên hệ thống.",
        ),
        models.TranscriptSegment(
            meeting_id=meeting2.id,
            sequence=1,
            speaker_id=user2.id,
            start_time="00:00:10",
            end_time="00:00:20",
            content="Bí mật độc quyền foreign-secret-xyz của tổ chức khác.",
        ),
    ])
    db_session.commit()

    # 1. Querying completely unrelated term in org1 returns 0 matches
    res_empty = client.get(
        f"/api/v1/knowledge/search?query=xyz-nonexistent-term-999&organization_id={org1.id}",
        headers={"Authorization": f"Bearer {token1}"},
    )
    assert res_empty.status_code == 200
    assert res_empty.json()["matches"] == []

    # 2. Querying foreign organization's phrase from org1 returns 0 matches
    res_foreign_phrase = client.get(
        f"/api/v1/knowledge/search?query=foreign-secret-xyz&organization_id={org1.id}",
        headers={"Authorization": f"Bearer {token1}"},
    )
    assert res_foreign_phrase.status_code == 200
    assert res_foreign_phrase.json()["matches"] == []

    # 3. Attempting to query org2 directly with user1's token returns 403 Forbidden
    res_forbidden = client.get(
        f"/api/v1/knowledge/search?query=foreign-secret-xyz&organization_id={org2.id}",
        headers={"Authorization": f"Bearer {token1}"},
    )
    assert res_forbidden.status_code == 403

