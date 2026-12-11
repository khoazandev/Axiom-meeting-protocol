"""Pydantic schemas for Organization, Department, and related resources."""

from datetime import datetime
from typing import Dict, List

from pydantic import BaseModel, EmailStr, Field


# ---------------------------------------------------------------------------
# Organization
# ---------------------------------------------------------------------------
class OrganizationCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)


class OrganizationUpdate(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=100)
    tagline: str | None = None
    logo_url: str | None = None
    banner_url: str | None = None
    industry: str | None = None
    size: str | None = None
    website: str | None = None
    headquarters: str | None = None
    description: str | None = None
    tax_id: str | None = None


class OrganizationResponse(BaseModel):
    id: str
    name: str
    tagline: str | None = None
    logo_url: str | None = None
    banner_url: str | None = None
    industry: str | None = None
    size: str | None = None
    website: str | None = None
    headquarters: str | None = None
    description: str | None = None
    tax_id: str | None = None
    created_by_id: str
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class OrganizationMemberResponse(BaseModel):
    id: str
    organization_id: str
    user_id: str
    role_id: str
    status: str
    joined_at: datetime

    model_config = {"from_attributes": True}


class MemberDetailResponse(BaseModel):
    id: str
    user_id: str
    organization_id: str
    email: str
    full_name: str
    avatar_url: str | None = None
    role: str
    department_id: str | None = None
    department_name: str | None = None
    status: str
    joined_at: datetime
    meetings_count: int = 0
    tasks_count: int = 0
    job_title: str | None = None
    phone: str | None = None

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Organization Governance Policies
# ---------------------------------------------------------------------------
class OrganizationPolicyResponse(BaseModel):
    id: str
    organization_id: str
    policy_key: str
    name: str
    description: str | None = None
    category: str
    enabled: bool
    config_json: str | None = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class OrganizationPolicyUpdate(BaseModel):
    enabled: bool | None = None
    config_json: str | None = None


class BatchPolicyUpdateItem(BaseModel):
    policy_key: str
    enabled: bool
    name: str | None = None
    description: str | None = None
    category: str | None = None
    config_json: str | None = None


class BatchPolicyUpdateRequest(BaseModel):
    policies: list[BatchPolicyUpdateItem]

    model_config = {"from_attributes": True}


class UpdateMemberRoleRequest(BaseModel):
    role: str = Field(..., pattern="^(OWNER|ADMIN|MANAGER|MEMBER)$")


class UpdateMemberDepartmentRequest(BaseModel):
    department_id: str | None = None


class OrgAnalyticsResponse(BaseModel):
    total_meetings_this_month: int
    meetings_growth: str
    on_time_punctual_rate: float
    task_execution_rate: float
    hours_saved_by_ai: float
    total_members: int
    total_departments: int
    active_meetings_count: int
    pending_approvals_count: int



# ---------------------------------------------------------------------------
# Department
# ---------------------------------------------------------------------------
class DepartmentCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    description: str | None = None
    parent_id: str | None = None


class DepartmentResponse(BaseModel):
    id: str
    organization_id: str
    name: str
    description: str | None = None
    parent_id: str | None = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class DepartmentMemberAdd(BaseModel):
    user_id: str
    role_id: str | None = None  # defaults to MEMBER role


class DepartmentMemberResponse(BaseModel):
    id: str
    department_id: str
    user_id: str
    role_id: str
    joined_at: datetime

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Organization Invitation
# ---------------------------------------------------------------------------
class OrgInvitationCreate(BaseModel):
    email: EmailStr
    full_name: str | None = None
    role_id: str | None = None  # defaults to MEMBER role
    department_id: str | None = None
    job_title: str | None = None
    phone: str | None = None


class OrgInvitationResponse(BaseModel):
    id: str
    organization_id: str
    email: str
    full_name: str | None = None
    job_title: str | None = None
    phone: str | None = None
    role_id: str
    department_id: str | None = None
    department_name: str | None = None
    status: str
    token: str | None = None
    invite_code: str | None = None
    register_url: str | None = None
    email_status: str | None = None
    expires_at: datetime
    created_at: datetime
    recruitment_application_id: str | None = None
    idempotency_key: str | None = None

    model_config = {"from_attributes": True}


class OrgInvitationVerifyResponse(BaseModel):
    token: str | None = None
    invite_code: str | None = None
    email: str
    full_name: str | None = None
    phone: str | None = None
    job_title: str | None = None
    role: str
    organization_id: str
    organization_name: str
    department_id: str | None = None
    department_name: str | None = None
    available_departments: list[dict] = []
    expires_at: datetime
    recruitment_application_id: str | None = None


class OverviewTrendPoint(BaseModel):
    week_start: str
    meetings: Dict[str, int]
    meetings_total: int
    issues_completed: int


class OverviewTrendsResponse(BaseModel):
    weeks: int
    series: List[OverviewTrendPoint]
