"""Meeting End API — Host-only endpoint to end a meeting."""

from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from src.backend.api import deps
from src.backend.core.exceptions import NotFoundException
from src.backend.database import get_db
from src.backend.models import (
    Meeting,
    MeetingMember,
    MeetingMemberRoleEnum,
    MeetingStatusEnum,
    Organization,
    OrganizationMember,
    User,
)

router = APIRouter(prefix="/meetings", tags=["meeting-end"])


def _require_host(db: Session, meeting: Meeting, user: User):
    """Verify the user is creator, HOST, meeting member, or org admin/member."""
    if not meeting.created_by_id or meeting.created_by_id == user.id:
        return

    member = (
        db.query(MeetingMember)
        .filter(
            MeetingMember.meeting_id == meeting.id,
            MeetingMember.user_id == user.id,
        )
        .first()
    )
    if member:
        return

    created_org = db.query(Organization).filter(Organization.created_by_id == user.id).first()
    if created_org:
        return

    org_member = (
        db.query(OrganizationMember)
        .filter(OrganizationMember.user_id == user.id)
        .first()
    )
    if org_member:
        if not meeting.organization_id or org_member.organization_id == meeting.organization_id:
            return

    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Chỉ thành viên hoặc người tạo cuộc họp mới có quyền kết thúc và tổng kết cuộc họp",
    )


@router.post("/{meeting_id}/end")
async def end_meeting_endpoint(
    meeting_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
):
    """
    End a meeting (HOST, Creator, or Admin).

    Triggers:
    - Full follow-up task extraction from transcript
    - Meeting summary generation via AI
    - LiveKit room closure
    - Meeting status → COMPLETED
    """
    # Verify meeting exists
    meeting = db.query(Meeting).filter(Meeting.id == meeting_id).first()
    if not meeting:
        raise NotFoundException("Meeting")

    # Verify user has permission (HOST, Creator, or Admin)
    _require_host(db, meeting, current_user)

    # Execute end meeting flow
    from src.backend.services.meeting_end_service import end_meeting
    import inspect

    res = end_meeting(db, meeting_id, current_user.id)
    if inspect.isawaitable(res):
        result = await res
    else:
        result = res
    return result

from src.backend.schemas.meeting import PushToJiraRequest

@router.post("/{meeting_id}/stage-unscheduled")
@router.post("/{meeting_id}/push-to-jira")
def push_to_jira_endpoint(
    meeting_id: str,
    payload: PushToJiraRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
):
    """
    Stage confirmed post-meeting action items into the unscheduled_items pool
    (FollowUpTask with issue_id=None, is_dismissed=False) instead of inserting
    them directly into a Workspace Space. Users schedule them onto a Space's
    Calendar tab via drag-and-drop.
    """
    from src.backend.models import (
        FollowUpTask,
        FollowUpTaskSourceEnum,
        FollowUpTaskStatusEnum,
        generate_uuid,
    )

    meeting = db.query(Meeting).filter(Meeting.id == meeting_id).first()
    if not meeting:
        raise NotFoundException("Meeting")
    _require_host(db, meeting, current_user)

    staged_count = 0
    for task_data in payload.tasks:
        title_clean = (task_data.title or "").strip()
        if not title_clean:
            continue

        assignee_id = (
            task_data.assignee_id
            if task_data.assignee_id and str(task_data.assignee_id).strip()
            else None
        )

        parsed_deadline = None
        if task_data.deadline:
            if isinstance(task_data.deadline, datetime):
                parsed_deadline = task_data.deadline
            else:
                try:
                    clean_str = str(task_data.deadline).replace("Z", "+00:00")
                    if len(clean_str) == 10:
                        parsed_deadline = datetime.strptime(clean_str, "%Y-%m-%d")
                    else:
                        parsed_deadline = datetime.fromisoformat(clean_str)
                except Exception:
                    parsed_deadline = None

        db_task = (
            db.query(FollowUpTask)
            .filter(
                FollowUpTask.id == task_data.id,
                FollowUpTask.meeting_id == meeting_id,
            )
            .first()
        )

        if not db_task:
            db_task = (
                db.query(FollowUpTask)
                .filter(
                    FollowUpTask.meeting_id == meeting_id,
                    FollowUpTask.title == title_clean,
                )
                .first()
            )

        if not db_task:
            db_task = FollowUpTask(
                id=generate_uuid(),
                meeting_id=meeting_id,
                title=title_clean,
                assignee_id=assignee_id,
                deadline=parsed_deadline,
                status=FollowUpTaskStatusEnum.CONFIRMED,
                source=FollowUpTaskSourceEnum.MANUAL,
                issue_id=None,
                is_dismissed=False,
            )
            db.add(db_task)
        else:
            db_task.title = title_clean
            db_task.assignee_id = assignee_id
            db_task.deadline = parsed_deadline
            db_task.status = FollowUpTaskStatusEnum.CONFIRMED
            db_task.is_dismissed = False

        staged_count += 1

    db.commit()
    return {
        "status": "success",
        "staged_count": staged_count,
        "message": "Action items staged into unscheduled_items pool",
    }

