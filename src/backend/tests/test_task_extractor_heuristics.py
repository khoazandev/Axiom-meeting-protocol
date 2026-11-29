"""Unit tests for bilingual heuristic task extraction rules."""

from src.backend.services.task_extractor import task_extractor_service


def test_heuristic_english_assign_and_non_person_rejection():
    """English explicit assignment extracts Long cleanly without capturing stopwords."""
    transcript = (
        "[Host]: Hello everyone. Today we will review the project schedule. "
        "Please assign Long to finish the report by Friday."
    )
    items = task_extractor_service._heuristic_rule_extraction(transcript)
    assignees = {item.get("assignee") for item in items}
    assert assignees.isdisjoint({"We will", "To finish the", "Today we will", "We"})

    long_items = [item for item in items if item.get("assignee") == "Long"]
    assert long_items, f"Expected an item assigned to Long, got: {items}"
    task_text = long_items[0]["task"]
    assert "finish the report" in task_text.lower()
    assert "by friday" not in task_text.lower()
    assert long_items[0].get("deadline") is not None


def test_heuristic_vietnamese_vocative_with_honorific():
    """Vietnamese directive still captures person name and deadline accurately."""
    transcript = "[Host]: Anh Long hãy hoàn thành báo cáo trước thứ Sáu."
    items = task_extractor_service._heuristic_rule_extraction(transcript)
    matched = [
        item
        for item in items
        if item.get("assignee") and "Long" in item["assignee"] and "báo cáo" in item["task"].lower()
    ]
    assert matched, f"Expected Vietnamese task assigned to Long, got: {items}"


def test_heuristic_lowercase_whisper_assign():
    """Lowercase Whisper output after explicit 'assign' still extracts Long."""
    transcript = "[Host]: Please assign long to finish the report by Friday."
    items = task_extractor_service._heuristic_rule_extraction(transcript)
    long_items = [item for item in items if item.get("assignee") == "Long"]
    assert long_items, f"Expected Long even when lowercase in STT, got: {items}"
    assert "finish the report" in long_items[0]["task"].lower()
    assert long_items[0].get("deadline") is not None


def test_heuristic_assign_non_person_rejected():
    """Non-person stopwords after 'assign' must not become assignees."""
    transcript = "[Host]: Please assign to the team the report."
    items = task_extractor_service._heuristic_rule_extraction(transcript)
    assignees = {item.get("assignee") for item in items if item.get("assignee")}
    assert assignees.isdisjoint({"To", "The", "To the", "The team"})
