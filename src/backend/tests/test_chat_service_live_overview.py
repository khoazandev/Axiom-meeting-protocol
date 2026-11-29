"""Unit tests for live-meeting overview handling in chat_service."""

from src.backend.services.chat_service import _detect_intent, _synthesize_meeting_answer


def test_detect_intent_live_overview():
    """Live overview questions should resolve to meeting_overview."""
    assert _detect_intent("Cuộc họp đang bàn về gì?") == "meeting_overview"


def test_synthesize_live_overview_uses_agenda_and_transcripts():
    """Live meetings without summaries should synthesize from agenda and transcripts."""
    meeting_info = {
        "title": "T",
        "agenda": "1. Review project schedule for Q4.",
        "summary": "",
        "key_points": "",
        "tasks": [],
        "decisions": [],
        "transcript_segments": [
            {"speaker": "An", "content": "Please assign Long to finish the report"}
        ],
    }
    answer = _synthesize_meeting_answer(
        "Cuộc họp đang bàn về gì?",
        "meeting_overview",
        meeting_info,
        [],
    )
    assert "Review project schedule" in answer
    assert "finish the report" in answer
    assert "không tìm thấy" not in answer.lower()


def test_synthesize_live_overview_empty_context_returns_notice():
    """Empty meeting context should still return the polite not-found notice."""
    meeting_info = {
        "title": "T",
        "agenda": "",
        "summary": "",
        "key_points": "",
        "tasks": [],
        "decisions": [],
        "transcript_segments": [],
    }
    answer = _synthesize_meeting_answer(
        "Cuộc họp đang bàn về gì?",
        "meeting_overview",
        meeting_info,
        [],
    )
    assert "không tìm thấy" in answer.lower()
