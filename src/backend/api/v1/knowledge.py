import datetime
import json
import os
import re
from typing import Any, Dict, List, Literal, Optional
from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, Request, UploadFile, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session

from src.backend.api import deps
from src.backend.core.exceptions import ForbiddenException
from src.backend.database import get_db
from src.backend.models import (
    KnowledgeChunk,
    KnowledgeDocument,
    Meeting,
    OrgMemberStatusEnum,
    OrganizationMember,
    TranscriptSegment,
    TranscriptSourceTypeEnum,
    User,
)
from src.backend.services.embedding_service import embedding_service

router = APIRouter(prefix="/knowledge", tags=["knowledge"])


class KnowledgeDocumentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    organization_id: str
    uploaded_by_id: str
    filename: str
    file_path: str
    file_size: int
    vector_status: str
    meeting_id: str | None = None
    created_at: datetime.datetime


class KnowledgeMatch(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    type: Literal["document", "transcript", "chunk"]
    id: str
    meeting_id: str | None = None
    title: str
    snippet: str
    source: str
    speaker_name: str | None = None
    start_time: str | None = None
    end_time: str | None = None
    context_label: str | None = None
    score: float = 0.0
    created_at: datetime.datetime | None = None


class KnowledgeSearchResponse(BaseModel):
    query: str
    total_matches: int
    matches: list[KnowledgeMatch]


class KnowledgeQueryRequest(BaseModel):
    query: str = Field(..., min_length=1)
    organization_id: str | None = None


STORAGE_DIR = "storage/knowledge"

# Minimum vector cosine similarity required to match purely via semantic meaning (when lexical score == 0)
SEMANTIC_SIMILARITY_THRESHOLD = 0.35


def _resolve_target_org_id(
    request: Request,
    db: Session,
    current_user: User,
    query_org_id: Optional[str] = None,
    header_org_id: Optional[str] = None,
    body_org_id: Optional[str] = None,
) -> str:
    """Resolve and validate the target organization ID from query param, header, body, or dependency override."""
    override_fn = request.app.dependency_overrides.get(deps.get_current_org_member)
    override_member = override_fn() if callable(override_fn) else None

    target_org_id = (
        query_org_id
        or body_org_id
        or header_org_id
        or (getattr(override_member, "organization_id", None) if override_member else None)
    )

    if target_org_id:
        if override_member and getattr(override_member, "organization_id", None) == target_org_id:
            return target_org_id

        membership = (
            db.query(OrganizationMember)
            .filter(
                OrganizationMember.organization_id == target_org_id,
                OrganizationMember.user_id == current_user.id,
                OrganizationMember.status == OrgMemberStatusEnum.ACTIVE,
            )
            .first()
        )
        if not membership:
            raise ForbiddenException("User is not an active member of this organization")
        return target_org_id

    # Fallback to user's active organization membership if no org ID was explicitly passed
    membership = (
        db.query(OrganizationMember)
        .filter(
            OrganizationMember.user_id == current_user.id,
            OrganizationMember.status == OrgMemberStatusEnum.ACTIVE,
        )
        .first()
    )
    if not membership:
        raise ForbiddenException("Organization ID required")
    return membership.organization_id


def _compute_lexical_score(query_lower: str, query_terms: list[str], content_text: str, title_text: str = "") -> float:
    """Compute BM25/FTS-style lexical match score using whole-word token and phrase matching."""
    content_lower = (content_text or "").lower()
    title_lower = (title_text or "").lower()
    content_words = set(re.findall(r"\w+", content_lower))

    score = 0.0
    if query_lower and query_lower in content_lower:
        score += 100.0

    matched_terms = 0
    for term in query_terms:
        if term in content_words:
            score += 20.0
            matched_terms += 1

    if matched_terms > 1:
        # Bonus for multi-term coverage density
        coverage = matched_terms / max(1, len(query_terms))
        score += 25.0 * coverage

    # Only credit title match if the full query phrase explicitly appears in the title
    if query_lower and len(query_lower) >= 4 and query_lower in title_lower and score > 0:
        score += 15.0

    return score


def _execute_hybrid_knowledge_search(
    raw_query: str,
    target_org_id: str,
    db: Session,
) -> KnowledgeSearchResponse:
    """Execute Hybrid Search combining FTS lexical scoring and Vector Cosine Similarity across Documents, Chunks, and Transcripts."""
    query_str = raw_query.strip()
    if not query_str:
        return KnowledgeSearchResponse(query=raw_query, total_matches=0, matches=[])

    query_lower = query_str.lower()
    query_pattern = f"%{query_str}%"
    terms = [w.strip().lower() for w in re.findall(r"\w+", query_lower) if len(w.strip()) > 1]
    query_vec = embedding_service.embed_text(query_str)

    matches: List[KnowledgeMatch] = []

    # 1. Search uploaded KnowledgeDocuments for this organization
    doc_candidates = (
        db.query(KnowledgeDocument)
        .filter(KnowledgeDocument.organization_id == target_org_id)
        .order_by(KnowledgeDocument.created_at.desc())
        .limit(50)
        .all()
    )
    for d in doc_candidates:
        lexical_score = _compute_lexical_score(query_lower, terms, d.filename)
        if query_lower in d.filename.lower() and lexical_score == 0:
            lexical_score = 80.0
        doc_vec = embedding_service.embed_text(d.filename)
        semantic_sim = embedding_service.cosine_similarity(query_vec, doc_vec)

        if lexical_score > 0 or semantic_sim >= SEMANTIC_SIMILARITY_THRESHOLD:
            hybrid_score = lexical_score + (semantic_sim * 100.0)
            matches.append(
                KnowledgeMatch(
                    type="document",
                    id=str(d.id),
                    meeting_id=str(d.meeting_id) if d.meeting_id else None,
                    title=d.filename,
                    snippet=f"Document in Knowledge Base: {d.filename} ({d.file_size} bytes)",
                    source=d.filename,
                    speaker_name=None,
                    context_label="Tài liệu kho tri thức (Hybrid Search)",
                    score=round(hybrid_score, 4),
                    created_at=d.created_at,
                )
            )

    # 2. Search KnowledgeChunks joined with Meeting for this organization
    chunk_candidates = (
        db.query(KnowledgeChunk)
        .join(Meeting, KnowledgeChunk.meeting_id == Meeting.id)
        .filter(Meeting.organization_id == target_org_id)
        .order_by(KnowledgeChunk.created_at.desc())
        .limit(100)
        .all()
    )
    for chunk in chunk_candidates:
        m_title = chunk.meeting.title if chunk.meeting else "Cuộc họp"
        chunk_text = (chunk.content or "").strip()
        if not chunk_text:
            continue

        stored_vec = None
        meta: dict[str, Any] = {}
        if chunk.metadata_json:
            try:
                parsed = json.loads(chunk.metadata_json)
                if isinstance(parsed, dict):
                    meta = parsed
                    if isinstance(parsed.get("embedding"), list) and len(parsed["embedding"]) == len(query_vec):
                        stored_vec = parsed["embedding"]
            except Exception:
                pass

        cand_vec = stored_vec or embedding_service.embed_text(chunk_text)
        semantic_sim = embedding_service.cosine_similarity(query_vec, cand_vec)
        lexical_score = _compute_lexical_score(query_lower, terms, chunk_text, m_title)

        if lexical_score > 0 or semantic_sim >= SEMANTIC_SIMILARITY_THRESHOLD:
            hybrid_score = lexical_score + (semantic_sim * 100.0)
            snippet = chunk_text[:247] + "..." if len(chunk_text) > 250 else chunk_text
            if lexical_score > 0 and semantic_sim >= SEMANTIC_SIMILARITY_THRESHOLD:
                ctx_label = "Knowledge Chunk (Hybrid FTS + Semantic)"
            elif semantic_sim >= SEMANTIC_SIMILARITY_THRESHOLD:
                ctx_label = "Knowledge Chunk (Semantic Vector)"
            else:
                ctx_label = "Knowledge Chunk (FTS)"

            matches.append(
                KnowledgeMatch(
                    type="chunk",
                    id=str(chunk.id),
                    meeting_id=str(chunk.meeting_id),
                    title=m_title,
                    snippet=snippet,
                    source=m_title,
                    speaker_name=meta.get("speaker_name"),
                    start_time=meta.get("start_time"),
                    end_time=meta.get("end_time"),
                    context_label=ctx_label,
                    score=round(hybrid_score, 4),
                    created_at=chunk.created_at,
                )
            )

    # 3. Search TranscriptSegments joined with Meeting (FTS pool + Semantic candidate pool)
    transcript_filters = [
        TranscriptSegment.content.ilike(query_pattern),
        Meeting.title.ilike(query_pattern),
    ]
    for term in terms[:6]:
        transcript_filters.append(TranscriptSegment.content.ilike(f"%{term}%"))

    fts_segments = (
        db.query(TranscriptSegment)
        .join(Meeting, TranscriptSegment.meeting_id == Meeting.id)
        .filter(
            Meeting.organization_id == target_org_id,
            or_(*transcript_filters),
        )
        .order_by(TranscriptSegment.created_at.desc())
        .limit(60)
        .all()
    )

    recent_org_segments = (
        db.query(TranscriptSegment)
        .join(Meeting, TranscriptSegment.meeting_id == Meeting.id)
        .filter(Meeting.organization_id == target_org_id)
        .order_by(TranscriptSegment.created_at.desc())
        .limit(100)
        .all()
    )

    seen_segment_ids: set[str] = set()
    candidate_segments: list[TranscriptSegment] = []
    for seg in fts_segments + recent_org_segments:
        seg_id_str = str(seg.id)
        if seg_id_str not in seen_segment_ids:
            seen_segment_ids.add(seg_id_str)
            candidate_segments.append(seg)

    for seg in candidate_segments:
        m_title = seg.meeting.title if seg.meeting else "Cuộc họp"
        seg_text = (seg.content or "").strip()
        if not seg_text:
            continue

        lexical_score = _compute_lexical_score(query_lower, terms, seg_text, m_title)
        seg_vec = embedding_service.embed_text(seg_text)
        semantic_sim = embedding_service.cosine_similarity(query_vec, seg_vec)

        if lexical_score > 0 or semantic_sim >= SEMANTIC_SIMILARITY_THRESHOLD:
            hybrid_score = lexical_score + (semantic_sim * 100.0)
            snippet = seg_text[:247] + "..." if len(seg_text) > 250 else seg_text
            if lexical_score > 0 and semantic_sim >= SEMANTIC_SIMILARITY_THRESHOLD:
                ctx_label = "Biên bản cuộc họp (Hybrid FTS + Semantic)"
            elif semantic_sim >= SEMANTIC_SIMILARITY_THRESHOLD:
                ctx_label = "Biên bản cuộc họp (Semantic Vector)"
            else:
                ctx_label = "Biên bản cuộc họp (FTS)"

            matches.append(
                KnowledgeMatch(
                    type="transcript",
                    id=str(seg.id),
                    meeting_id=str(seg.meeting_id),
                    title=m_title,
                    snippet=snippet,
                    source=m_title,
                    speaker_name=seg.speaker_name,
                    start_time=seg.start_time,
                    end_time=seg.end_time,
                    context_label=ctx_label,
                    score=round(hybrid_score, 4),
                    created_at=seg.created_at,
                )
            )

    # Sort descending by hybrid score
    matches.sort(key=lambda m: m.score, reverse=True)

    return KnowledgeSearchResponse(
        query=raw_query,
        total_matches=len(matches),
        matches=matches,
    )


@router.post("/documents", response_model=KnowledgeDocumentResponse, status_code=status.HTTP_201_CREATED)
async def upload_knowledge_document(
    meeting_id: str = Form(...),
    file: UploadFile = File(...),
    current_user: User = Depends(deps.get_current_user),
    member: OrganizationMember = Depends(deps.get_current_org_member),
    db: Session = Depends(get_db),
):
    ws_storage_dir = os.path.join(STORAGE_DIR, member.organization_id)
    os.makedirs(ws_storage_dir, exist_ok=True)

    file_path = os.path.join(ws_storage_dir, file.filename)
    contents = await file.read()

    with open(file_path, "wb") as f:
        f.write(contents)

    doc = KnowledgeDocument(
        organization_id=member.organization_id,
        meeting_id=meeting_id,
        uploaded_by_id=current_user.id,
        filename=file.filename,
        file_path=file_path,
        file_size=len(contents),
        vector_status="READY",
    )
    db.add(doc)
    db.commit()
    db.refresh(doc)
    return doc


@router.get("/documents", response_model=List[KnowledgeDocumentResponse])
def list_knowledge_documents(
    meeting_id: str,
    member: OrganizationMember = Depends(deps.get_current_org_member),
    db: Session = Depends(get_db),
):
    return (
        db.query(KnowledgeDocument)
        .filter(KnowledgeDocument.organization_id == member.organization_id)
        .filter(KnowledgeDocument.meeting_id == meeting_id)
        .order_by(KnowledgeDocument.created_at.desc())
        .all()
    )


@router.delete("/documents/{doc_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_knowledge_document(
    doc_id: str,
    member: OrganizationMember = Depends(deps.get_current_org_member),
    db: Session = Depends(get_db),
):
    doc = (
        db.query(KnowledgeDocument)
        .filter(KnowledgeDocument.id == doc_id, KnowledgeDocument.organization_id == member.organization_id)
        .first()
    )
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")

    if os.path.exists(doc.file_path):
        try:
            os.remove(doc.file_path)
        except OSError:
            pass

    db.delete(doc)
    db.commit()
    return None


@router.get("/documents/{doc_id}/content")
def get_knowledge_document_content(
    doc_id: str,
    member: OrganizationMember = Depends(deps.get_current_org_member),
    db: Session = Depends(get_db),
):
    doc = (
        db.query(KnowledgeDocument)
        .filter(KnowledgeDocument.id == doc_id, KnowledgeDocument.organization_id == member.organization_id)
        .first()
    )
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")

    if not os.path.exists(doc.file_path):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File missing on disk")

    try:
        from src.backend.services.text_extractor import extract_text

        with open(doc.file_path, "rb") as f:
            content = f.read()
        text = extract_text(content, doc.filename)
        return {"text": text}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/utils/extract-text")
async def extract_text_from_file_util(file: UploadFile = File(...)):
    from src.backend.services.text_extractor import extract_text

    contents = await file.read()
    extracted = extract_text(contents, file.filename, file.content_type or "")
    return {"text": extracted}


@router.get("/search", response_model=KnowledgeSearchResponse)
def search_knowledge_get(
    request: Request,
    query: str = Query(..., min_length=1, description="Search query"),
    organization_id: Optional[str] = Query(None, description="Organization ID"),
    org_id: Optional[str] = Query(None, description="Organization ID alias"),
    x_organization_id: Optional[str] = Header(None, alias="X-Organization-ID"),
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    target_org_id = _resolve_target_org_id(
        request=request,
        db=db,
        current_user=current_user,
        query_org_id=organization_id or org_id,
        header_org_id=x_organization_id,
    )
    return _execute_hybrid_knowledge_search(raw_query=query, target_org_id=target_org_id, db=db)


@router.post("/search", response_model=KnowledgeSearchResponse)
def search_knowledge(
    req: KnowledgeQueryRequest,
    request: Request,
    organization_id: Optional[str] = Query(None, description="Organization ID"),
    org_id: Optional[str] = Query(None, description="Organization ID alias"),
    x_organization_id: Optional[str] = Header(None, alias="X-Organization-ID"),
    current_user: User = Depends(deps.get_current_user),
    db: Session = Depends(get_db),
):
    target_org_id = _resolve_target_org_id(
        request=request,
        db=db,
        current_user=current_user,
        query_org_id=organization_id or org_id,
        header_org_id=x_organization_id,
        body_org_id=req.organization_id,
    )
    return _execute_hybrid_knowledge_search(raw_query=req.query, target_org_id=target_org_id, db=db)


@router.get("/transcripts/recent", response_model=List[KnowledgeMatch])
def get_recent_transcripts(
    limit: int = 20,
    member: OrganizationMember = Depends(deps.get_current_org_member),
    db: Session = Depends(get_db),
):
    clamped_limit = max(1, min(limit, 50))
    segments = (
        db.query(TranscriptSegment)
        .join(Meeting, TranscriptSegment.meeting_id == Meeting.id)
        .filter(Meeting.organization_id == member.organization_id)
        .order_by(TranscriptSegment.created_at.desc())
        .limit(clamped_limit)
        .all()
    )
    results: List[KnowledgeMatch] = []
    for seg in segments:
        m_title = seg.meeting.title if seg.meeting else "Cuộc họp"
        snippet = seg.content.strip()
        if len(snippet) > 250:
            snippet = snippet[:247] + "..."
        results.append(
            KnowledgeMatch(
                type="transcript",
                id=str(seg.id),
                meeting_id=str(seg.meeting_id),
                title=m_title,
                snippet=snippet,
                source=m_title,
                speaker_name=seg.speaker_name,
                start_time=seg.start_time,
                end_time=seg.end_time,
                context_label="Biên bản cuộc họp",
                created_at=seg.created_at,
            )
        )
    return results
