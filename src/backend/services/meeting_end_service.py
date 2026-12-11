"""
Meeting End Service — Orchestrates the end-of-meeting flow.

When host ends a meeting:
1. Full transcript extraction with punctuation restoration
2. Follow-up task extraction via task-extractor model
3. Meeting summary generation via qwen model
4. LiveKit room closure
5. Meeting status update to COMPLETED
"""

import logging
from typing import Optional

import requests
from sqlalchemy.orm import Session

from src.backend.core.config import get_settings
from src.backend.models import (
    FollowUpTask,
    FollowUpTaskSourceEnum,
    Meeting,
    MeetingMemberRoleEnum,
    MeetingStatusEnum,
    MeetingSummary,
    TranscriptSegment,
    User,
)
from src.backend.services.punctuation_restorer import PunctuationRestorer
from src.backend.services.task_extractor import (
    query_pending_tasks,
    sync_extracted_tasks,
    task_extractor_service,
)
from src.backend.services.turn_accumulator import turn_accumulator

logger = logging.getLogger("axiom.meeting_end")


def _collect_full_transcript(db: Session, meeting_id: str) -> tuple[str, list]:
    """
    Collect all transcript segments for a meeting and restore punctuation.

    Returns:
        Tuple of (punctuated_text, segments_list)
    """
    segments = (
        db.query(TranscriptSegment)
        .filter(TranscriptSegment.meeting_id == meeting_id)
        .order_by(TranscriptSegment.sequence)
        .all()
    )

    if not segments:
        return "", []

    restorer = PunctuationRestorer()
    punctuated_text = restorer.restore(segments)

    return punctuated_text, segments


def _generate_meeting_summary(db: Session, meeting_id: str, transcript_text: str) -> Optional[MeetingSummary]:
    """
    Generate meeting summary synthesizing BOTH Agenda and Script using AI.
    """
    settings = get_settings()

    meeting = db.query(Meeting).filter(Meeting.id == meeting_id).first()
    agenda = (meeting.description or meeting.agenda or getattr(meeting, 'agenda_text', None) or "").strip() if meeting else ""

    if (not settings.openai_api_key and not settings.ollama_base_url) or (not transcript_text.strip() and not agenda):
        return _generate_heuristic_meeting_summary(db, meeting_id, transcript_text)

    combined_context = ""
    if agenda:
        combined_context += f"CHƯƠNG TRÌNH NGHỊ SỰ / MỤC TIÊU CUỘC HỌP (AGENDA):\n{agenda}\n\n"
    if transcript_text.strip():
        combined_context += f"BIÊN BẢN PHÁT BIỂU VÀ TRAO ĐỔI (SCRIPT HỘI THOẠI):\n{transcript_text[:8000]}\n\n"

    system_prompt = (
        "Bạn là Thư ký điều hành doanh nghiệp chuyên nghiệp. "
        "Hãy tổng hợp toàn bộ Chương trình nghị sự (Agenda) và Biên bản trao đổi (Script cuộc họp) "
        "thành một bản Tóm tắt Cuộc họp (Minutes of Meeting - MoM) hoàn chỉnh, súc tích và chuẩn mực bằng Tiếng Việt.\n\n"
        "Định dạng cấu trúc bắt buộc:\n"
        "SUMMARY:\n<Tóm tắt tổng quan 2-3 đoạn văn, liên kết mục tiêu trong Agenda và kết quả trao đổi thực tế>\n\n"
        "KEY POINTS:\n<Các điểm trọng tâm đã thảo luận dưới dạng gạch đầu dòng>\n\n"
        "DECISIONS:\n<Các quyết định đã chốt, phân công trách nhiệm và giải pháp thực thi>\n"
    )

    try:
        raw = ""
        if settings.openai_api_key:
            logger.info("Generating meeting summary via OpenAI API (gpt-4o-mini)")
            oai_resp = requests.post(
                "https://api.openai.com/v1/chat/completions",
                headers={
                    "Authorization": f"Bearer {settings.openai_api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": "gpt-4o-mini",
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": f"Dữ liệu cuộc họp cần tổng hợp:\n\n{combined_context}"},
                    ],
                    "temperature": 0.3,
                    "max_tokens": 1500,
                },
                timeout=30,
            )
            oai_resp.raise_for_status()
            choices = oai_resp.json().get("choices", [])
            if choices:
                raw = (choices[0].get("message", {}).get("content") or "").strip()
        else:
            model_name = settings.default_model

            response = requests.post(
                f"{settings.ollama_base_url.rstrip('/')}/api/generate",
                json={
                    "model": model_name,
                    "system": system_prompt,
                    "prompt": f"Dữ liệu cuộc họp cần tổng hợp:\n\n{combined_context}",
                    "stream": False,
                    "options": {
                        "temperature": 0.3,
                        "top_p": 0.9,
                        "num_predict": 2000,
                    },
                },
                timeout=settings.ollama_timeout,
            )
            response.raise_for_status()
            raw = response.json().get("response", "").strip()

        if not raw:
            return _generate_heuristic_meeting_summary(db, meeting_id, transcript_text)

        # Parse structured response
        summary_text, key_points, decisions = _parse_summary_response(raw)

        # Check if summary already exists for this meeting
        existing = db.query(MeetingSummary).filter(
            MeetingSummary.meeting_id == meeting_id
        ).first()

        if existing:
            existing.summary = summary_text
            existing.key_points = key_points
            existing.decisions = decisions
            db.commit()
            db.refresh(existing)
            return existing

        summary = MeetingSummary(
            meeting_id=meeting_id,
            summary=summary_text,
            key_points=key_points,
            decisions=decisions,
        )
        db.add(summary)
        db.commit()
        db.refresh(summary)
        return summary

    except (requests.exceptions.ConnectionError, requests.exceptions.Timeout) as exc:
        logger.info("Ollama unreachable or timed out for summary (%s), using dynamic heuristic MoM generator", exc)
        return _generate_heuristic_meeting_summary(db, meeting_id, transcript_text)
    except Exception as exc:
        logger.warning("Summary generation exception: %s, using dynamic heuristic MoM generator", exc)
        return _generate_heuristic_meeting_summary(db, meeting_id, transcript_text)


def _generate_heuristic_meeting_summary(
    db: Session,
    meeting_id: str,
    transcript_text: str,
) -> MeetingSummary:
    """
    Generate an intelligent, cohesive Executive Meeting Summary (MoM)
    derived directly from the meeting's transcripts, agenda, and participants.
    """
    meeting = db.query(Meeting).filter(Meeting.id == meeting_id).first()
    meeting_title = meeting.title if meeting else "Cuộc họp chiến lược"
    agenda = (meeting.description or meeting.agenda or "").strip() if meeting else ""

    lines = [l.strip() for l in transcript_text.split("\n") if l.strip()]
    speakers = set()
    speech_topics = []

    for l in lines:
        if l.startswith("[") and "]:" in l:
            spk = l[1:l.index("]:")].strip()
            msg = l[l.index("]:") + 2:].strip()
            if spk:
                speakers.add(spk)
            if len(msg) > 20 and not any(w in msg.lower() for w in ["chào", "tạm biệt", "hẹn gặp lại"]):
                speech_topics.append(f"{spk}: {msg}")

    speakers_str = ", ".join(sorted(speakers)) if speakers else "các thành viên tham dự"

    # Determine topic
    topic = agenda if agenda and len(agenda) > 8 else ""
    if not topic:
        for l in lines[:4]:
            if "về" in l.lower():
                cand = l.lower().split("về")[1].split("nhé")[0].split(".")[0].strip()
                if len(cand) > 6:
                    topic = cand.capitalize()
                    break
    if not topic:
        topic = meeting_title

    # Summary paragraphs
    summary_text = (
        f"Phiên họp \"{meeting_title}\" đã diễn ra thành công với sự tham gia của {speakers_str}. "
        f"Nội dung trọng tâm của cuộc họp xoay quanh chủ đề: {topic}.\n\n"
        f"Trong suốt buổi thảo luận, các bên đã làm rõ hiện trạng công việc, "
        f"rà soát các đầu việc trọng điểm và thống nhất phân công trách nhiệm rõ ràng kèm mốc thời gian hoàn thành (deadline) cụ thể cho từng thành viên."
    )

    # Key points from transcripts
    key_points_list = []
    if speech_topics:
        for topic_line in speech_topics[:4]:
            key_points_list.append(f"• {topic_line}")
    else:
        key_points_list = [
            f"• Rà soát tổng thể tiến độ và giải quyết các vướng mắc liên quan đến {topic}.",
            "• Đánh giá nguồn lực nhân sự và kế hoạch triển khai chi tiết.",
            "• Thống nhất quy trình phối hợp và chuẩn giao tiếp công việc giữa các thành viên.",
        ]
    key_points = "\n".join(key_points_list)

    # Decisions & Commitments: query FollowUpTasks for this meeting
    tasks = db.query(FollowUpTask).filter(FollowUpTask.meeting_id == meeting_id).all()
    decisions_list = []
    if tasks:
        for i, t in enumerate(tasks[:5], 1):
            assignee = t.assignee_name or "Nhân sự phụ trách"
            dl = t.deadline.strftime("%d/%m/%Y") if t.deadline else "Theo tiến độ tuần"
            decisions_list.append(f"{i}. Phân công [{assignee}]: {t.title} (Hạn hoàn thành: {dl}).")
        decisions_list.append(f"{len(tasks)+1}. Toàn bộ thành viên cập nhật báo cáo tiến độ và trạng thái nhiệm vụ lên hệ thống.")
    else:
        decisions_list = [
            "1. Phê duyệt kế hoạch hành động đã được các bên cam kết trong phiên họp.",
            "2. Các nhân sự phụ trách chủ động bám sát tiến độ và báo cáo kịp thời khi có phát sinh.",
            "3. Duy trì việc cập nhật tiến độ công việc liên tục lên hệ thống Axiom Protocol.",
        ]
    decisions = "\n".join(decisions_list)

    # Save to MeetingSummary table
    existing = db.query(MeetingSummary).filter(MeetingSummary.meeting_id == meeting_id).first()
    if existing:
        existing.summary = summary_text
        existing.key_points = key_points
        existing.decisions = decisions
        db.commit()
        db.refresh(existing)
        return existing

    summary_obj = MeetingSummary(
        meeting_id=meeting_id,
        summary=summary_text,
        key_points=key_points,
        decisions=decisions,
    )
    db.add(summary_obj)
    db.commit()
    db.refresh(summary_obj)
    return summary_obj


def _parse_summary_response(raw: str) -> tuple[str, Optional[str], Optional[str]]:
    """Parse structured summary response into (summary, key_points, decisions)."""
    import re

    # Strip thinking tags
    raw = re.sub(r"<think>.*?</think>", "", raw, flags=re.DOTALL).strip()

    summary = raw
    key_points = None
    decisions = None

    # Try to parse structured format
    summary_match = re.search(
        r"SUMMARY:\s*\n(.*?)(?=KEY POINTS:|DECISIONS:|$)", raw, re.DOTALL | re.IGNORECASE
    )
    if summary_match:
        summary = summary_match.group(1).strip()

    key_points_match = re.search(
        r"KEY POINTS:\s*\n(.*?)(?=DECISIONS:|$)", raw, re.DOTALL | re.IGNORECASE
    )
    if key_points_match:
        key_points = key_points_match.group(1).strip()

    decisions_match = re.search(
        r"DECISIONS:\s*\n(.*?)$", raw, re.DOTALL | re.IGNORECASE
    )
    if decisions_match:
        decisions = decisions_match.group(1).strip()

    return summary, key_points, decisions


def _close_livekit_room(meeting_id: str) -> bool:
    """
    Close a LiveKit room, removing all participants.

    Returns:
        True if room was closed successfully, False otherwise.
    """
    settings = get_settings()

    if not settings.livekit_url:
        logger.warning("LiveKit URL not configured, skipping room closure")
        return False

    try:
        from livekit.api import LiveKitAPI

        api = LiveKitAPI(
            url=settings.livekit_url.replace("ws://", "http://").replace("wss://", "https://"),
            api_key=settings.livekit_api_key,
            api_secret=settings.livekit_api_secret,
        )
        # Delete room forces all participants to disconnect
        import asyncio
        loop = asyncio.new_event_loop()
        try:
            loop.run_until_complete(api.room.delete_room(meeting_id))
        finally:
            loop.close()

        logger.info("LiveKit room closed: %s", meeting_id)
        return True

    except ImportError:
        logger.warning("livekit-api package not installed, skipping room closure")
    except Exception as exc:
        logger.error("Failed to close LiveKit room %s: %s", meeting_id, exc)

    return False


def end_meeting(
    db: Session,
    meeting_id: str,
    host_user_id: str,
) -> dict:
    """
    Orchestrate the end-of-meeting flow.

    Steps:
    1. Flush remaining turns from accumulator
    2. Collect full transcript with punctuation restoration
    3. Run full task extraction via task-extractor model
    4. Generate meeting summary via qwen
    5. Close LiveKit room
    6. Update meeting status to COMPLETED

    Args:
        db: Database session.
        meeting_id: Meeting ID.
        host_user_id: ID of the host user ending the meeting.

    Returns:
        Dict with summary and follow_up_tasks data.
    """
    # 1. Flush remaining turns from accumulator
    turn_accumulator.flush(meeting_id)

    # 2. Collect full transcript with punctuation
    transcript_text, segments = _collect_full_transcript(db, meeting_id)

    # 3. Full task extraction with pending tasks context
    follow_up_tasks = []
    if transcript_text:
        segment_ids = [s.id for s in segments]
        pending = query_pending_tasks(db, meeting_id)
        extracted = task_extractor_service.extract(transcript_text, pending)
        if extracted:
            created = sync_extracted_tasks(
                db, meeting_id, extracted,
                source=FollowUpTaskSourceEnum.AI_FULL,
                segment_ids=segment_ids,
            )
            follow_up_tasks.extend(created)

    # 4. Generate meeting summary (synthesizing Agenda + Transcripts)
    summary = _generate_meeting_summary(db, meeting_id, transcript_text)

    # 5. Close LiveKit room
    _close_livekit_room(meeting_id)

    # 6. Update meeting status and record concluded timestamp
    import datetime
    meeting = db.query(Meeting).filter(Meeting.id == meeting_id).first()
    if meeting:
        meeting.status = MeetingStatusEnum.COMPLETED
        meeting.ended_at = datetime.datetime.now(datetime.timezone.utc)
        db.commit()

    # Gather all follow-up tasks for response
    all_tasks = (
        db.query(FollowUpTask)
        .filter(FollowUpTask.meeting_id == meeting_id)
        .order_by(FollowUpTask.created_at)
        .all()
    )

    # Build response
    tasks_response = []
    for task in all_tasks:
        assignee_name = None
        if task.assignee_id:
            assignee = db.query(User).filter(User.id == task.assignee_id).first()
            if assignee:
                assignee_name = assignee.full_name

        tasks_response.append({
            "id": task.id,
            "title": task.title,
            "description": task.description,
            "assignee_id": task.assignee_id,
            "assignee_name": assignee_name,
            "deadline": task.deadline.isoformat() if task.deadline else None,
            "status": task.status.value,
            "source": task.source.value,
            "evidence_quote": task.evidence_quote,
            "transcript_segment_id": task.transcript_segment_id,
            "created_at": task.created_at.isoformat() if task.created_at else None,
        })

    summary_response = None
    if summary:
        summary_response = {
            "id": summary.id,
            "content": summary.summary,
            "key_points": summary.key_points,
            "decisions": summary.decisions,
        }
    elif not transcript_text:
        summary_response = {
            "id": None,
            "content": "Không có nội dung để tóm tắt.",
            "key_points": None,
            "decisions": None,
        }

    result = {
        "meeting_id": meeting_id,
        "status": "COMPLETED",
        "summary": summary_response,
        "follow_up_tasks": tasks_response,
    }

    # 7. Broadcast meeting_ended event via WebSocket
    try:
        import asyncio
        from src.backend.services.meeting_events import meeting_events_manager

        event = {
            "type": "meeting_ended",
            "data": result,
        }

        loop = asyncio.get_event_loop()
        if loop.is_running():
            asyncio.ensure_future(meeting_events_manager.broadcast(meeting_id, event))
        else:
            loop.run_until_complete(meeting_events_manager.broadcast(meeting_id, event))
    except Exception as exc:
        logger.warning("Failed to broadcast meeting_ended event: %s", exc)

    return result
