from datetime import datetime
from typing import Dict, Optional, List
from pydantic import BaseModel, Field


# ---------------------------------------------------------------------------
# Space Member Schemas
# ---------------------------------------------------------------------------
class SpaceMemberInput(BaseModel):
    user_id: str
    space_role: str = "EDITOR"  # SPACE_ADMIN, EDITOR, VIEWER


class SpaceMemberResponse(BaseModel):
    id: str
    project_id: str
    user_id: str
    space_role: str
    full_name: Optional[str] = None
    email: Optional[str] = None
    avatar_url: Optional[str] = None
    created_at: datetime

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Space Document Schemas
# ---------------------------------------------------------------------------
class SpaceDocCreate(BaseModel):
    title: str
    content: str = ""


class SpaceDocUpdate(BaseModel):
    title: Optional[str] = None
    content: Optional[str] = None


class SpaceDocResponse(BaseModel):
    id: str
    project_id: str
    title: str
    content: str
    author_id: str
    author_name: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Jira Project / Space Schemas
# ---------------------------------------------------------------------------
class JiraProjectBase(BaseModel):
    key: Optional[str] = Field(None, max_length=20, description="Project Key prefix, e.g. SMA, PROJ")
    name: str
    description: Optional[str] = None
    meeting_id: Optional[str] = None
    organization_id: Optional[str] = None
    department_id: Optional[str] = None
    visibility: Optional[str] = "ORGANIZATION"  # PRIVATE, DEPARTMENT, ORGANIZATION
    default_access_role: Optional[str] = None  # EDITOR, VIEWER, or None
    statuses: Optional[List[str]] = None
    work_types: Optional[List[str]] = None
    labels: Optional[List[str]] = None
    strict_hierarchy: Optional[bool] = None


class JiraProjectCreate(JiraProjectBase):
    initial_members: Optional[List[SpaceMemberInput]] = None
    auto_deduplicate_key: bool = False


class JiraProjectUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    department_id: Optional[str] = None
    visibility: Optional[str] = None
    default_access_role: Optional[str] = None
    statuses: Optional[List[str]] = None
    work_types: Optional[List[str]] = None
    labels: Optional[List[str]] = None
    strict_hierarchy: Optional[bool] = None


class JiraProjectResponse(BaseModel):
    id: str
    key: str
    name: str
    description: Optional[str] = None
    meeting_id: Optional[str] = None
    organization_id: Optional[str] = None
    department_id: Optional[str] = None
    visibility: Optional[str] = "ORGANIZATION"
    default_access_role: Optional[str] = None
    statuses: List[str] = ["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE"]
    work_types: List[str] = ["EPIC", "STORY", "TASK", "BUG"]
    labels: List[str] = []
    strict_hierarchy: Optional[bool] = False
    baseline_start_date: Optional[datetime] = None
    baseline_end_date: Optional[datetime] = None
    created_by_id: str
    issue_counter: int
    current_user_space_role: Optional[str] = None
    member_count: Optional[int] = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Sprint Schemas
# ---------------------------------------------------------------------------
class SprintCreate(BaseModel):
    project_id: str
    name: str
    goal: Optional[str] = None
    duration: Optional[str] = "TWO_WEEKS"
    start_date: Optional[datetime] = None
    end_date: Optional[datetime] = None


class SprintStart(BaseModel):
    goal: Optional[str] = None
    duration: Optional[str] = "TWO_WEEKS"
    start_date: Optional[datetime] = None
    end_date: Optional[datetime] = None


class SprintComplete(BaseModel):
    move_incomplete_to_sprint_id: Optional[str] = None  # None = Backlog


class SprintUpdate(BaseModel):
    name: Optional[str] = None
    goal: Optional[str] = None
    duration: Optional[str] = None
    start_date: Optional[datetime] = None
    end_date: Optional[datetime] = None
    status: Optional[str] = None


class SprintResponse(BaseModel):
    id: str
    project_id: str
    name: str
    goal: Optional[str] = None
    duration: Optional[str] = None
    start_date: Optional[datetime] = None
    end_date: Optional[datetime] = None
    status: str
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Issue Comment Schemas
# ---------------------------------------------------------------------------
class IssueCommentCreate(BaseModel):
    content: str


class IssueCommentResponse(BaseModel):
    id: str
    issue_id: str
    author_id: str
    author_name: Optional[str] = None
    content: str
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Issue / Work Item Schemas
# ---------------------------------------------------------------------------
class IssueCreate(BaseModel):
    project_id: Optional[str] = None
    organization_id: Optional[str] = None
    summary: Optional[str] = None
    title: Optional[str] = None
    description: Optional[str] = None
    type: str = "TASK"  # EPIC, STORY, TASK, BUG, SUBTASK
    work_type: Optional[str] = None  # Space work_type: EPIC -> STORY -> TASK -> BUG
    status: str = "TODO"
    priority: str = "MEDIUM"  # LOW, MEDIUM, HIGH, HIGHEST, CRITICAL
    labels: Optional[List[str]] = None
    story_points: Optional[int] = None
    estimated_hours: Optional[float] = None
    parent_id: Optional[str] = None
    epic_id: Optional[str] = None
    depends_on_id: Optional[str] = None
    sprint_id: Optional[str] = None
    assignee_id: Optional[str] = None
    start_date: Optional[datetime] = None
    due_date: Optional[datetime] = None
    meeting_id: Optional[str] = None
    transcript_segment_id: Optional[str] = None
    department_id: Optional[str] = None


class IssueUpdate(BaseModel):
    summary: Optional[str] = None
    description: Optional[str] = None
    type: Optional[str] = None
    work_type: Optional[str] = None
    status: Optional[str] = None
    priority: Optional[str] = None
    labels: Optional[List[str]] = None
    story_points: Optional[int] = None
    estimated_hours: Optional[float] = None
    parent_id: Optional[str] = None
    epic_id: Optional[str] = None
    depends_on_id: Optional[str] = None
    sprint_id: Optional[str] = None
    assignee_id: Optional[str] = None
    start_date: Optional[datetime] = None
    due_date: Optional[datetime] = None
    department_id: Optional[str] = None
    sprint_position: Optional[int] = None
    board_position: Optional[int] = None


class IssueBulkUpdateRequest(BaseModel):
    issue_ids: List[str]
    status: Optional[str] = None
    priority: Optional[str] = None
    assignee_id: Optional[str] = None
    sprint_id: Optional[str] = None
    epic_id: Optional[str] = None
    labels: Optional[List[str]] = None


class IssueReorder(BaseModel):
    sprint_id: Optional[str] = None  # None = Backlog
    status: Optional[str] = None
    position: int = 0


class IssueResponse(BaseModel):
    id: str
    project_id: str
    key: str
    summary: str
    description: Optional[str] = None
    type: str
    work_type: str = "TASK"
    allowed_child_work_type: Optional[str] = None
    status: str
    priority: str
    labels: List[str] = []
    story_points: Optional[int] = None
    estimated_hours: Optional[float] = None
    parent_id: Optional[str] = None
    parent_key: Optional[str] = None
    epic_id: Optional[str] = None
    depends_on_id: Optional[str] = None
    depends_on_key: Optional[str] = None
    sprint_id: Optional[str] = None
    sprint_position: int
    board_position: int
    reporter_id: str
    reporter_name: Optional[str] = None
    assignee_id: Optional[str] = None
    assignee_name: Optional[str] = None
    department_id: Optional[str] = None
    start_date: Optional[datetime] = None
    due_date: Optional[datetime] = None
    meeting_id: Optional[str] = None
    transcript_segment_id: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class IssueDetailResponse(IssueResponse):
    comments: List[IssueCommentResponse] = []
    subtasks: List[IssueResponse] = []
    attachments: List["IssueAttachmentResponse"] = []


# ---------------------------------------------------------------------------
# Issue Attachments
# ---------------------------------------------------------------------------
class IssueAttachmentResponse(BaseModel):
    id: str
    issue_id: str
    uploaded_by_id: Optional[str] = None
    filename: str
    file_size: int
    content_type: Optional[str] = None
    created_at: datetime
    uploader_name: Optional[str] = None

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Starred Spaces
# ---------------------------------------------------------------------------
class StarredProjectResponse(BaseModel):
    project_id: str
    created_at: datetime

    model_config = {"from_attributes": True}


class StarredProjectsListResponse(BaseModel):
    starred_project_ids: List[str]


# ---------------------------------------------------------------------------
# Sync Meeting to Jira
# ---------------------------------------------------------------------------
class MeetingSyncToJiraRequest(BaseModel):
    project_key: Optional[str] = None
    project_name: Optional[str] = None
    create_new_project: bool = True
    target_project_id: Optional[str] = None
    sprint_name: Optional[str] = None


# ---------------------------------------------------------------------------
# Unscheduled Items Pool (Post-Meeting Action Items -> Space Calendar DnD)
# ---------------------------------------------------------------------------
class UnscheduledItemResponse(BaseModel):
    id: str
    meeting_id: str
    meeting_title: str
    organization_id: Optional[str] = None
    department_id: Optional[str] = None
    title: str
    description: Optional[str] = None
    evidence_quote: Optional[str] = None
    transcript_segment_id: Optional[str] = None
    assignee_id: Optional[str] = None
    assignee_name: Optional[str] = None
    suggested_deadline: Optional[datetime] = None
    source: str
    status: str
    created_at: datetime


class ScheduleUnscheduledItemRequest(BaseModel):
    project_id: str
    scheduled_date: str
    start_date: Optional[str] = None
    summary: Optional[str] = None
    description: Optional[str] = None
    work_type: Optional[str] = "TASK"
    parent_id: Optional[str] = None
    auto_create_meeting_hierarchy: bool = False
    priority: Optional[str] = "MEDIUM"
    estimated_hours: Optional[float] = None
    assignee_id: Optional[str] = None
    labels: Optional[List[str]] = None


class ScheduleUnscheduledItemResponse(BaseModel):
    unscheduled_item_id: str
    issue: IssueResponse
    created_issues: List[IssueResponse] = []


# ---------------------------------------------------------------------------
# Workload Capacity (8h/day), Work Breakdown (< 8h) & Baseline Timeline Delta
# ---------------------------------------------------------------------------
class IssueBreakdownPartInput(BaseModel):
    summary: str
    estimated_hours: float
    assignee_id: Optional[str] = None
    start_date: Optional[datetime] = None
    due_date: Optional[datetime] = None


class IssueBreakdownRequest(BaseModel):
    parts: List[IssueBreakdownPartInput]


class MemberAvailabilityItem(BaseModel):
    user_id: str
    full_name: str
    email: str
    avatar_url: Optional[str] = None
    role: str
    department_id: Optional[str] = None
    department_name: Optional[str] = None
    allocated_to_this_project: bool = False
    locked_in_other_project_id: Optional[str] = None
    locked_in_other_project_key: Optional[str] = None
    locked_in_other_project_name: Optional[str] = None
    active_open_tasks_count: int = 0
    active_open_hours: float = 0.0
    window_capacity_hours: float = 0.0
    total_free_hours_in_window: float = 0.0
    free_days_count: int = 0
    free_days: List[str] = []
    daily_load: Dict[str, float] = {}
    daily_free: Dict[str, float] = {}


class BottleneckIssueItem(BaseModel):
    id: str
    key: str
    summary: str
    assignee_id: Optional[str] = None
    assignee_name: Optional[str] = None
    due_date: datetime
    overdue_days: int
    estimated_hours: Optional[float] = None


class SpaceCapacityResponse(BaseModel):
    project_id: str
    project_key: str
    daily_capacity_limit: float = 8.0
    window_start: str
    window_end: str
    window_days: int
    baseline_start_date: Optional[str] = None
    baseline_end_date: Optional[str] = None
    baseline_duration_days: Optional[int] = None
    current_start_date: Optional[str] = None
    current_end_date: Optional[str] = None
    current_duration_days: Optional[int] = None
    timeline_delta_days: int = 0
    total_estimated_hours: float = 0.0
    remaining_estimated_hours: float = 0.0
    completed_estimated_hours: float = 0.0
    needs_breakdown_issue_ids: List[str] = []
    bottleneck_issues: List[BottleneckIssueItem] = []
    members: List[MemberAvailabilityItem] = []


# ── Space analytics ──────────────────────────────────────────────────────
class ThroughputPoint(BaseModel):
    date: str
    created: int
    completed: int


class BurndownPoint(BaseModel):
    date: str
    open: int
    ideal: float


class WorkloadRow(BaseModel):
    user_id: Optional[str] = None
    name: str
    open: int
    done: int


class SpaceAnalyticsResponse(BaseModel):
    days: int
    throughput: List[ThroughputPoint]
    burndown: List[BurndownPoint]
    workload: List[WorkloadRow]
