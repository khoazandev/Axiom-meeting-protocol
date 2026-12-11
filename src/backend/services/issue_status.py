import datetime
from datetime import timezone

from .. import models


def apply_status_change(issue: models.Issue, new_status: models.IssueStatusEnum) -> None:
    """Set issue status and keep completed_at consistent."""
    issue.status = new_status
    if new_status == models.IssueStatusEnum.DONE:
        if issue.completed_at is None:
            issue.completed_at = datetime.datetime.now(timezone.utc)
    else:
        issue.completed_at = None
