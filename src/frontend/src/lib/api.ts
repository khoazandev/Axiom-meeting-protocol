/**
 * Axiom API Client
 *
 * Centralized API layer for all backend communication.
 * Auto-injects Authorization JWT token and X-Organization-ID header.
 */

import { useAuthStore } from './store/useAuthStore';

// ── Types ────────────────────────────────────────────────

export interface Meeting {
  id: string;
  title: string;
  description?: string | null;
  agenda?: string | null;
  scheduled_at?: string | null;
  started_at?: string | null;
  ended_at?: string | null;
  status: string;
  organization_id?: string | null;
  department_id?: string | null;
  department_name?: string | null;
  host_name?: string | null;
  host_avatar?: string | null;
  participant_count?: number;
  approval_status?: 'APPROVED' | 'PENDING' | 'REJECTED' | string;
  meeting_type?: 'OFFICIAL' | 'INTERNAL_TEAM' | 'EXECUTIVE' | string;
  duration_minutes?: number;
  summary?: string | null;
  key_points?: string | null;
  decisions?: string | null;
  task_count?: number;
  created_by_id: string;
  created_at: string;
  updated_at: string;
}

export interface MeetingCreate {
  title: string;
  description?: string | null;
  agenda?: string | null;
  scheduled_at?: string | null;
  organization_id?: string | null;
  department_id?: string | null;
  approval_status?: string | null;
  meeting_type?: string | null;
  participant_ids?: string[] | null;
}

export interface User {
  id: string;
  email: string;
  full_name: string;
  avatar_url?: string | null;
  role?: string | null;
  phone?: string | null;
  bio?: string | null;
  job_title?: string | null;
  provider: string;
  is_active: boolean;
  department_id?: string | null;
  department_name?: string | null;
}

export interface Organization {
  id: string;
  name: string;
  tagline?: string | null;
  logo_url?: string | null;
  banner_url?: string | null;
  industry?: string | null;
  size?: string | null;
  website?: string | null;
  headquarters?: string | null;
  description?: string | null;
  tax_id?: string | null;
  created_by_id: string;
  created_at: string;
  updated_at: string;
}

export interface AuthTokens {
  access_token: string;
  refresh_token: string;
  token_type: string;
}

export interface ApiError {
  error: {
    code: string;
    message: string;
    detail: string | null;
  };
}

export interface TokenResponse {
  token: string;
}

export interface RagSource {
  type: 'agenda' | 'transcript' | 'file' | 'bookmark';
  snippet: string;
  filename?: string | null;
  timestamp?: number | null;
}

export interface RagQueryResponse {
  question: string;
  answer: string;
  sources: RagSource[];
  context_used: string[];
}

export interface ActionItemResponse {
  id: string;
  meeting_id: string;
  title: string;
  description: string | null;
  status: string;
  speaker_name?: string | null;
  assignee_id?: string | null;
  assignee_name?: string | null;
  department_id?: string | null;
  start_date?: string | null;
  due_date?: string | null;
  created_at: string;
}

export interface FollowUpTask {
  id: string;
  meeting_id: string;
  title: string;
  description: string | null;
  status: 'CONFIRMED' | 'NOT_CONFIRMED';
  speaker_name?: string | null;
  assignee_id: string | null;
  assignee_name?: string | null;
  deadline: string | null;
  source: 'AI_REALTIME' | 'AI_FULL' | 'MANUAL';
  transcript_segment_id: string | null;
  created_at?: string;
}

export interface TranscriptResponse {
  id: string;
  meeting_id: string;
  speaker_id?: string | null;
  speaker_name?: string | null;
  speaker?: string | null;
  content: string;
  start_time?: string | null;
  end_time?: string | null;
  sequence?: number;
  confidence?: string | null;
  created_at?: string;
}

export interface MeetingSummaryResponse {
  id: string;
  meeting_id: string;
  summary: string;
  key_points?: string | null;
  decisions?: string | null;
}

export interface MeetingDecisionItem {
  id: string;
  meeting_id: string;
  description: string;
  status: string;
  rationale?: string | null;
  evidence_sentence?: string | null;
  proposer_name?: string | null;
  created_at?: string;
}

export interface MeetingEndResponse {
  meeting_id: string;
  status: string;
  summary: {
    id: string | null;
    content: string;
    key_points: string | null;
    decisions: string | null;
  } | null;
  follow_up_tasks: FollowUpTask[];
}

export interface KnowledgeMatch {
  type: 'document' | 'transcript';
  id: string;
  meeting_id?: string | null;
  title: string;
  snippet: string;
  source: string;
  speaker_name?: string | null;
  created_at?: string | null;
}

export interface KnowledgeSearchResponse {
  query: string;
  total_matches: number;
  matches: KnowledgeMatch[];
}

// ── Error Class ──────────────────────────────────────────

export class ApiRequestError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public detail: string | null = null
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

/**
 * Safely extract a human-readable error message from an unknown thrown value.
 */
export function getErrorMessage(err: unknown, fallback = 'Đã xảy ra lỗi không xác định'): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (typeof err === 'string' && err.trim()) {
    return err;
  }
  if (err && typeof err === 'object') {
    const record = err as Record<string, unknown>;
    if (typeof record.detail === 'string' && record.detail) {
      return record.detail;
    }
    if (typeof record.message === 'string' && record.message) {
      return record.message;
    }
  }
  return fallback;
}

// ── Base Fetch ───────────────────────────────────────────

const BASE_URL = process.env.NEXT_PUBLIC_API_URL || '';

/**
 * Get auth headers from Zustand store. Use this instead of
 * manually reading localStorage — keys are managed centrally.
 */
export function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  if (typeof window !== 'undefined') {
    let token = useAuthStore.getState().token;
    if (!token) {
      token = localStorage.getItem('axiom_auth_token') || localStorage.getItem('token') || null;
    }
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const activeOrganization = useAuthStore.getState().activeOrganization;
    if (activeOrganization?.id) {
      headers['X-Organization-ID'] = activeOrganization.id;
    }
  }
  return headers;
}

export async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const url = `${BASE_URL}${path}`;

  const headers: Record<string, string> = {
    ...(options?.headers as Record<string, string>),
  };
  if (!(options?.body instanceof FormData)) {
    headers['Content-Type'] = headers['Content-Type'] || 'application/json';
  }

  // Inject token and active organization header from localStorage / Zustand store
  if (typeof window !== 'undefined') {
    let token = useAuthStore.getState().token;
    if (!token) {
      token = localStorage.getItem('axiom_auth_token') || localStorage.getItem('token') || null;
    }
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const activeOrganization = useAuthStore.getState().activeOrganization;
    if (activeOrganization?.id) {
      headers['X-Organization-ID'] = activeOrganization.id;
    }
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...options,
      headers,
    });
  } catch (err: unknown) {
    if (err instanceof ApiRequestError) throw err;
    const msg =
      err instanceof Error ? err.message : 'Không thể kết nối đến máy chủ API (Network Error)';
    throw new ApiRequestError(0, 'NETWORK_ERROR', msg);
  }

  if (!response.ok) {
    if (
      response.status === 401 &&
      typeof window !== 'undefined' &&
      !window.location.pathname.startsWith('/login') &&
      !window.location.pathname.startsWith('/register')
    ) {
      useAuthStore.getState().logout();
      window.location.href = '/login';
    }

    let errorData: ApiError | null = null;
    try {
      errorData = await response.json();
    } catch {
      // Response body is not JSON
    }

    if (errorData?.error) {
      throw new ApiRequestError(
        response.status,
        errorData.error.code,
        errorData.error.message,
        errorData.error.detail
      );
    }

    throw new ApiRequestError(
      response.status,
      'UNKNOWN_ERROR',
      `Request failed with status ${response.status}`
    );
  }

  if (response.status === 204) {
    return {} as T;
  }
  const text = await response.text();
  if (!text || !text.trim()) {
    return {} as T;
  }
  try {
    return JSON.parse(text);
  } catch {
    return text as unknown as T;
  }
}

// ── Auth API ─────────────────────────────────────────────

export const authApi = {
  register(
    email: string,
    password: string,
    full_name: string,
    options?: {
      phone?: string;
      job_title?: string;
      department_id?: string;
      invite_token?: string;
      organization_name?: string;
      is_candidate?: boolean;
    }
  ): Promise<User> {
    return apiFetch<User>('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        email,
        password,
        full_name,
        phone: options?.phone,
        job_title: options?.job_title,
        department_id: options?.department_id,
        invite_token: options?.invite_token,
        organization_name: options?.organization_name,
        is_candidate: options?.is_candidate,
      }),
    });
  },

  login(email: string, password: string): Promise<AuthTokens> {
    return apiFetch<AuthTokens>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },

  magicLogin(token: string, email?: string): Promise<AuthTokens> {
    return apiFetch<AuthTokens>('/api/v1/auth/magic-login', {
      method: 'POST',
      body: JSON.stringify({ token, email }),
    });
  },

  me(): Promise<User> {
    return apiFetch<User>('/api/v1/auth/me');
  },

  updateMe(data: {
    full_name?: string;
    avatar_url?: string;
    email?: string;
    phone?: string;
    bio?: string;
  }): Promise<User> {
    return apiFetch<User>('/api/v1/auth/me', {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },
};

// ── User API ─────────────────────────────────────────────

export interface UserSearchResult {
  id: string;
  email: string;
  full_name: string;
  avatar_url: string | null;
}

export interface MeetingMember {
  id: string;
  meeting_id: string;
  user_id: string;
  role: string;
  status: string;
  joined_at: string | null;
  created_at: string;
  user_email?: string;
  user_name?: string;
}

export const usersApi = {
  /** Search users by email or name. */
  search(query: string, limit = 10): Promise<UserSearchResult[]> {
    return apiFetch<UserSearchResult[]>(
      `/api/v1/users/search?q=${encodeURIComponent(query)}&limit=${limit}`
    );
  },
};

// ── Organization API ────────────────────────────────────────

export const organizationApi = {
  create(name: string): Promise<Organization> {
    return apiFetch<Organization>('/api/v1/organizations', {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
  },

  list(): Promise<Organization[]> {
    return apiFetch<Organization[]>('/api/v1/organizations');
  },

  get(organizationId: string): Promise<Organization> {
    return apiFetch<Organization>(`/api/v1/organizations/${organizationId}`);
  },

  update(organizationId: string, data: Partial<Organization>): Promise<Organization> {
    return apiFetch<Organization>(`/api/v1/organizations/${organizationId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },
};

// ── Meeting API ──────────────────────────────────────────

export const meetingsApi = {
  /** List all meetings with optional pagination. */
  list(skip = 0, limit = 100, signal?: AbortSignal): Promise<Meeting[]> {
    return apiFetch<Meeting[]>(`/api/v1/meetings?skip=${skip}&limit=${limit}`, { signal });
  },

  /** Get a single meeting by ID. */
  get(id: number | string, signal?: AbortSignal): Promise<Meeting> {
    return apiFetch<Meeting>(`/api/v1/meetings/${id}`, { signal });
  },

  /** Create a new meeting. */
  create(data: MeetingCreate): Promise<Meeting> {
    return apiFetch<Meeting>('/api/v1/meetings', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  /** Update a meeting by ID (including agenda). */
  update(
    id: number | string,
    data: {
      title?: string;
      description?: string | null;
      agenda?: string | null;
      scheduled_at?: string | null;
      status?: string | null;
    }
  ): Promise<Meeting> {
    return apiFetch<Meeting>(`/api/v1/meetings/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },

  /** Delete a meeting by ID. */
  delete(id: number | string): Promise<{ message: string }> {
    return apiFetch<{ message: string }>(`/api/v1/meetings/${id}`, {
      method: 'DELETE',
    });
  },

  /** Start a scheduled meeting early and notify invited participants. */
  startEarly(id: number | string): Promise<Meeting> {
    return apiFetch<Meeting>(`/api/v1/meetings/${id}/start-early`, {
      method: 'POST',
    });
  },

  /** Upload and parse an agenda file (.docx, .pdf, .txt, .md, .csv, .xlsx) into clean plain text. */
  async parseAgenda(
    file: File
  ): Promise<{ filename: string; content: string; char_count: number; error?: string }> {
    const formData = new FormData();
    formData.append('file', file);

    const token = useAuthStore.getState().token;
    const headers: Record<string, string> = {};
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const activeOrganization = useAuthStore.getState().activeOrganization;
    if (activeOrganization?.id) {
      headers['X-Organization-ID'] = activeOrganization.id;
    }

    const res = await fetch(`${BASE_URL}/api/v1/meetings/parse-agenda`, {
      method: 'POST',
      headers,
      body: formData,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.detail || err?.message || 'Không thể trích xuất nội dung tệp');
    }
    return res.json();
  },

  /** Get a LiveKit token for a meeting room. */
  getToken(
    meetingId: number | string,
    participantName: string,
    language: string = 'vi',
    signal?: AbortSignal
  ): Promise<TokenResponse> {
    return apiFetch<TokenResponse>(
      `/api/v1/meetings/${meetingId}/token?participant_name=${encodeURIComponent(participantName)}&language=${encodeURIComponent(language)}`,
      { signal }
    );
  },

  /** Query the in-meeting RAG chatbot. */
  ragQuery(
    meetingId: number | string,
    question: string,
    liveTranscript?: string,
    chatHistory?: { sender: string; text: string; isAi?: boolean }[]
  ): Promise<RagQueryResponse> {
    return apiFetch<RagQueryResponse>(`/api/v1/meetings/${meetingId}/rag/query`, {
      method: 'POST',
      body: JSON.stringify({
        question,
        live_transcript: liveTranscript,
        chat_history: chatHistory,
      }),
    });
  },

  /** Sub-second bilingual translation using CTranslate2 INT8 model (~100-180ms). */
  translate(
    text: string,
    fromLang: string = 'vi',
    toLang: string = 'en',
    signal?: AbortSignal
  ): Promise<{
    original_text: string;
    translated_text: string;
    from_lang: string;
    to_lang: string;
  }> {
    return apiFetch<{
      original_text: string;
      translated_text: string;
      from_lang: string;
      to_lang: string;
    }>('/api/v1/meetings/translate', {
      method: 'POST',
      body: JSON.stringify({
        text,
        from_lang: fromLang,
        to_lang: toLang,
      }),
      signal,
    });
  },

  /** Save a transcript segment. */
  saveTranscript(
    meetingId: number | string,
    data: {
      content: string;
      start_time: string;
      end_time: string;
      sequence: number;
      confidence?: string;
    }
  ): Promise<TranscriptResponse> {
    return apiFetch<TranscriptResponse>(`/api/v1/meetings/${meetingId}/transcripts`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  /** Get follow-up tasks for a meeting. */
  getFollowUpTasks(meetingId: number | string): Promise<FollowUpTask[]> {
    return apiFetch<FollowUpTask[]>(`/api/v1/meetings/${meetingId}/follow-up-tasks`);
  },

  /** Create a manual follow-up task (HOST only). */
  createFollowUpTask(
    meetingId: number | string,
    data: { title: string; assignee_id?: string; deadline?: string }
  ): Promise<FollowUpTask> {
    return apiFetch<FollowUpTask>(`/api/v1/meetings/${meetingId}/follow-up-tasks`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  /** Update a follow-up task (HOST only). */
  updateFollowUpTask(
    meetingId: number | string,
    taskId: string,
    data: { title?: string; assignee_id?: string; deadline?: string; status?: string }
  ): Promise<FollowUpTask> {
    return apiFetch<FollowUpTask>(`/api/v1/meetings/${meetingId}/follow-up-tasks/${taskId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },

  /** Delete a follow-up task (HOST only). */
  deleteFollowUpTask(meetingId: number | string, taskId: string): Promise<void> {
    return apiFetch<void>(`/api/v1/meetings/${meetingId}/follow-up-tasks/${taskId}`, {
      method: 'DELETE',
    });
  },

  /** End a meeting (HOST only). Triggers full extraction + summary + room close. */
  endMeeting(meetingId: number | string): Promise<MeetingEndResponse> {
    return apiFetch<MeetingEndResponse>(`/api/v1/meetings/${meetingId}/end`, {
      method: 'POST',
    });
  },

  /** Push confirmed meeting follow-up tasks to Jira / Management Kanban */
  pushToJira(
    meetingId: number | string,
    tasks: Array<{
      id: string;
      title: string;
      assignee_id?: string | null;
      deadline?: string | null;
    }>
  ): Promise<{ status: string; message: string }> {
    return apiFetch<{ status: string; message: string }>(
      `/api/v1/meetings/${meetingId}/push-to-jira`,
      {
        method: 'POST',
        body: JSON.stringify({ tasks }),
      }
    );
  },

  /** On-demand AI task extraction from meeting transcripts. */
  extractTasks(meetingId: number | string): Promise<FollowUpTask[]> {
    return apiFetch<FollowUpTask[]>(`/api/v1/meetings/${meetingId}/extract-tasks`, {
      method: 'POST',
    });
  },

  /** @deprecated Use getFollowUpTasks instead */
  getActionItems(meetingId: number | string): Promise<ActionItemResponse[]> {
    return apiFetch<ActionItemResponse[]>(`/api/v1/meetings/${meetingId}/follow-up-tasks`);
  },

  /** Get transcripts for a meeting. */
  getTranscripts(meetingId: number | string): Promise<TranscriptResponse[]> {
    return apiFetch<TranscriptResponse[]>(`/api/v1/meetings/${meetingId}/transcripts`);
  },

  /** Get AI-generated summary and executive MoM for a meeting. */
  getSummary(meetingId: number | string): Promise<MeetingSummaryResponse> {
    return apiFetch<MeetingSummaryResponse>(`/api/v1/meetings/${meetingId}/summary`);
  },

  /** Get recorded decisions for a meeting. */
  getDecisions(meetingId: number | string): Promise<MeetingDecisionItem[]> {
    return apiFetch<MeetingDecisionItem[]>(`/api/v1/meetings/${meetingId}/decisions`);
  },

  /** List members of a meeting. */
  getMembers(meetingId: number | string): Promise<MeetingMember[]> {
    return apiFetch<MeetingMember[]>(`/api/v1/meetings/${meetingId}/members`);
  },

  /** Add a user as a member of a meeting. */
  addMember(
    meetingId: number | string,
    userId: string,
    role = 'PARTICIPANT'
  ): Promise<MeetingMember> {
    return apiFetch<MeetingMember>(`/api/v1/meetings/${meetingId}/members`, {
      method: 'POST',
      body: JSON.stringify({ user_id: userId, role }),
    });
  },

  /** Remove a member from a meeting. */
  removeMember(meetingId: number | string, memberId: string): Promise<void> {
    return apiFetch<void>(`/api/v1/meetings/${meetingId}/members/${memberId}`, {
      method: 'DELETE',
    });
  },

  /** Get pending meeting invitations for current user. */
  getPendingInvitations(): Promise<PendingInvitation[]> {
    return apiFetch<PendingInvitation[]>('/api/v1/meetings/invitations/pending');
  },

  /** Accept a meeting invitation. */
  acceptInvitation(meetingId: string, memberId: string): Promise<MeetingMember> {
    return apiFetch<MeetingMember>(`/api/v1/meetings/${meetingId}/members/${memberId}/accept`, {
      method: 'POST',
    });
  },

  /** Decline a meeting invitation. */
  declineInvitation(meetingId: string, memberId: string): Promise<void> {
    return apiFetch<void>(`/api/v1/meetings/${meetingId}/members/${memberId}/decline`, {
      method: 'POST',
    });
  },

  listWithFilters(params?: {
    status_filter?: string;
    approval_filter?: string;
    meeting_type_filter?: string;
    org_id?: string;
    department_id?: string;
    all_org_meetings?: boolean;
  }): Promise<Meeting[]> {
    const q = new URLSearchParams();
    if (params?.status_filter) q.append('status_filter', params.status_filter);
    if (params?.approval_filter) q.append('approval_filter', params.approval_filter);
    if (params?.meeting_type_filter) q.append('meeting_type_filter', params.meeting_type_filter);
    if (params?.org_id) q.append('org_id', params.org_id);
    if (params?.department_id) q.append('department_id', params.department_id);
    if (params?.all_org_meetings) q.append('all_org_meetings', 'true');
    const qs = q.toString();
    return apiFetch<Meeting[]>(qs ? `/api/v1/meetings?${qs}` : '/api/v1/meetings');
  },
};

export const meetingApi = meetingsApi;

export interface PendingInvitation {
  member_id: string;
  meeting_id: string;
  meeting_title: string;
  meeting_description: string | null;
  invited_by: string;
  invited_by_email: string;
  invited_at: string | null;
  role: string;
}

// ── Jira / Space Types & API ──────────────────────────────
export type SpaceVisibility = 'PRIVATE' | 'DEPARTMENT' | 'ORGANIZATION';
export type SpaceRole = 'SPACE_ADMIN' | 'EDITOR' | 'VIEWER';

export interface SpaceMember {
  id: string;
  project_id: string;
  user_id: string;
  space_role: SpaceRole | string;
  full_name?: string | null;
  email?: string | null;
  avatar_url?: string | null;
  created_at: string;
}

export interface SpaceDoc {
  id: string;
  project_id: string;
  title: string;
  content: string;
  author_id: string;
  author_name?: string | null;
  created_at: string;
  updated_at: string;
}

export interface JiraProject {
  id: string;
  key: string;
  name: string;
  description?: string | null;
  meeting_id?: string | null;
  organization_id?: string | null;
  department_id?: string | null;
  visibility?: SpaceVisibility | string | null;
  default_access_role?: SpaceRole | string | null;
  statuses?: string[];
  work_types?: string[];
  labels?: string[];
  strict_hierarchy?: boolean;
  baseline_start_date?: string | null;
  baseline_end_date?: string | null;
  created_by_id: string;
  issue_counter: number;
  current_user_space_role?: string | null;
  member_count?: number | null;
  created_at: string;
  updated_at: string;
}

export interface Sprint {
  id: string;
  project_id: string;
  name: string;
  goal?: string | null;
  duration?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  status: 'PENDING' | 'ACTIVE' | 'CLOSED';
  created_at: string;
  updated_at: string;
}

export interface IssueAttachment {
  id: string;
  issue_id: string;
  uploaded_by_id: string;
  filename: string;
  file_size: number;
  content_type?: string | null;
  created_at: string;
  uploader_name?: string | null;
  uploader_avatar?: string | null;
}

export interface StarredProjectsListResponse {
  starred_project_ids: string[];
}

export interface IssueComment {
  id: string;
  issue_id: string;
  author_id: string;
  author_name?: string | null;
  content: string;
  created_at: string;
  updated_at: string;
}

export interface Issue {
  id: string;
  project_id: string;
  key: string;
  summary: string;
  description?: string | null;
  type: 'EPIC' | 'STORY' | 'TASK' | 'BUG' | 'SUBTASK' | string;
  work_type?: 'EPIC' | 'STORY' | 'TASK' | 'BUG' | string;
  allowed_child_work_type?: 'STORY' | 'TASK' | 'BUG' | string | null;
  status: 'TODO' | 'IN_PROGRESS' | 'IN_REVIEW' | 'DONE' | string;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'HIGHEST' | 'CRITICAL' | string;
  labels?: string[];
  story_points?: number | null;
  estimated_hours?: number | null;
  parent_id?: string | null;
  parent_key?: string | null;
  epic_id?: string | null;
  depends_on_id?: string | null;
  depends_on_key?: string | null;
  sprint_id?: string | null;
  sprint_position: number;
  board_position: number;
  reporter_id: string;
  reporter_name?: string | null;
  assignee_id?: string | null;
  assignee_name?: string | null;
  department_id?: string | null;
  start_date?: string | null;
  due_date?: string | null;
  meeting_id?: string | null;
  transcript_segment_id?: string | null;
  created_at: string;
  updated_at: string;
  comments?: IssueComment[];
  subtasks?: Issue[];
  attachments?: IssueAttachment[];
}

export interface Department {
  id: string;
  organization_id: string;
  name: string;
  description?: string | null;
  parent_id?: string | null;
  created_at: string;
  updated_at: string;
}

export function requireActiveOrganizationId(explicitId?: string): string {
  const orgId = explicitId ?? useAuthStore.getState().activeOrganization?.id;
  if (!orgId) throw new Error('Chưa chọn tổ chức đang hoạt động');
  return orgId;
}

export const departmentApi = {
  list: async (orgId?: string): Promise<Department[]> => {
    const resolvedOrgId = requireActiveOrganizationId(orgId);
    return apiFetch<Department[]>(`/api/v1/organizations/${resolvedOrgId}/departments`);
  },
  create: async (
    orgId: string,
    data: { name: string; description?: string }
  ): Promise<Department> => {
    return apiFetch<Department>(`/api/v1/organizations/${orgId}/departments`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
};

export interface SpaceAnalyticsResponse {
  days: number;
  throughput: { date: string; created: number; completed: number }[];
  burndown: { date: string; open: number; ideal: number }[];
  workload: { user_id: string | null; name: string; open: number; done: number }[];
}

export interface OverviewTrendPoint {
  week_start: string;
  meetings: {
    SCHEDULED: number;
    IN_PROGRESS: number;
    COMPLETED: number;
    CANCELLED: number;
    PAUSED: number;
  };
  meetings_total: number;
  issues_completed: number;
}

export interface OverviewTrendsResponse {
  weeks: number;
  series: OverviewTrendPoint[];
}

export const jiraApi = {
  getSpaceAnalytics(projectId: string, days = 30): Promise<SpaceAnalyticsResponse> {
    return apiFetch<SpaceAnalyticsResponse>(
      `/api/v1/jira/projects/${projectId}/analytics?days=${days}`
    );
  },

  getProjects(params?: {
    department_id?: string;
    organization_id?: string;
  }): Promise<JiraProject[]> {
    const q = new URLSearchParams();
    if (params?.department_id) q.set('department_id', params.department_id);
    if (params?.organization_id) q.set('organization_id', params.organization_id);
    const qs = q.toString();
    return apiFetch<JiraProject[]>(qs ? `/api/v1/jira/projects?${qs}` : '/api/v1/jira/projects');
  },

  createProject(data: {
    key?: string;
    name: string;
    description?: string;
    meeting_id?: string;
    department_id?: string;
    organization_id?: string;
    visibility?: SpaceVisibility | string;
    default_access_role?: string | null;
    statuses?: string[];
    work_types?: string[];
    labels?: string[];
    strict_hierarchy?: boolean;
    initial_members?: { user_id: string; space_role: string }[];
    auto_deduplicate_key?: boolean;
  }): Promise<JiraProject> {
    return apiFetch<JiraProject>('/api/v1/jira/projects', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  getProject(idOrKey: string): Promise<JiraProject> {
    return apiFetch<JiraProject>(`/api/v1/jira/projects/${idOrKey}`);
  },

  updateProject(
    idOrKey: string,
    data: {
      name?: string;
      description?: string;
      department_id?: string | null;
      visibility?: SpaceVisibility | string;
      default_access_role?: string | null;
      statuses?: string[];
      work_types?: string[];
      labels?: string[];
      strict_hierarchy?: boolean;
    }
  ): Promise<JiraProject> {
    return apiFetch<JiraProject>(`/api/v1/jira/projects/${idOrKey}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  deleteProject(idOrKey: string): Promise<void> {
    return apiFetch<void>(`/api/v1/jira/projects/${idOrKey}`, {
      method: 'DELETE',
    });
  },

  getSpaceMembers(projectIdOrKey: string): Promise<SpaceMember[]> {
    return apiFetch<SpaceMember[]>(`/api/v1/jira/projects/${projectIdOrKey}/members`);
  },

  upsertSpaceMember(
    projectIdOrKey: string,
    data: { user_id: string; space_role: string }
  ): Promise<SpaceMember> {
    return apiFetch<SpaceMember>(`/api/v1/jira/projects/${projectIdOrKey}/members`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  removeSpaceMember(projectIdOrKey: string, userId: string): Promise<void> {
    return apiFetch<void>(`/api/v1/jira/projects/${projectIdOrKey}/members/${userId}`, {
      method: 'DELETE',
    });
  },

  getSpaceDocs(projectIdOrKey: string): Promise<SpaceDoc[]> {
    return apiFetch<SpaceDoc[]>(`/api/v1/jira/projects/${projectIdOrKey}/docs`);
  },

  createSpaceDoc(
    projectIdOrKey: string,
    data: { title: string; content: string }
  ): Promise<SpaceDoc> {
    return apiFetch<SpaceDoc>(`/api/v1/jira/projects/${projectIdOrKey}/docs`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  updateSpaceDoc(
    projectIdOrKey: string,
    docId: string,
    data: { title?: string; content?: string }
  ): Promise<SpaceDoc> {
    return apiFetch<SpaceDoc>(`/api/v1/jira/projects/${projectIdOrKey}/docs/${docId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  deleteSpaceDoc(projectIdOrKey: string, docId: string): Promise<void> {
    return apiFetch<void>(`/api/v1/jira/projects/${projectIdOrKey}/docs/${docId}`, {
      method: 'DELETE',
    });
  },

  getSprints(projectIdOrKey: string, statusFilter?: string): Promise<Sprint[]> {
    const url = statusFilter
      ? `/api/v1/jira/projects/${projectIdOrKey}/sprints?status_filter=${statusFilter}`
      : `/api/v1/jira/projects/${projectIdOrKey}/sprints`;
    return apiFetch<Sprint[]>(url);
  },

  createSprint(data: {
    project_id: string;
    name: string;
    goal?: string;
    duration?: string;
  }): Promise<Sprint> {
    return apiFetch<Sprint>('/api/v1/jira/sprints', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  startSprint(
    sprintId: string,
    data: { goal?: string; duration?: string; start_date?: string; end_date?: string }
  ): Promise<Sprint> {
    return apiFetch<Sprint>(`/api/v1/jira/sprints/${sprintId}/start`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  completeSprint(
    sprintId: string,
    data: { move_incomplete_to_sprint_id?: string | null }
  ): Promise<Sprint> {
    return apiFetch<Sprint>(`/api/v1/jira/sprints/${sprintId}/complete`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  updateSprint(sprintId: string, data: Partial<Sprint>): Promise<Sprint> {
    return apiFetch<Sprint>(`/api/v1/jira/sprints/${sprintId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  getIssues(
    projectIdOrKey: string,
    params?: {
      sprint_id?: string;
      parent_id?: string;
      work_type?: string;
      type_filter?: string;
      status_filter?: string;
      assignee_id?: string;
      label?: string;
    }
  ): Promise<Issue[]> {
    const query = new URLSearchParams();
    if (params?.sprint_id) query.append('sprint_id', params.sprint_id);
    if (params?.parent_id) query.append('parent_id', params.parent_id);
    if (params?.work_type) query.append('work_type', params.work_type);
    if (params?.type_filter) query.append('type_filter', params.type_filter);
    if (params?.status_filter) query.append('status_filter', params.status_filter);
    if (params?.assignee_id) query.append('assignee_id', params.assignee_id);
    if (params?.label) query.append('label', params.label);
    const qs = query.toString();
    return apiFetch<Issue[]>(`/api/v1/jira/projects/${projectIdOrKey}/issues${qs ? `?${qs}` : ''}`);
  },

  createIssue(data: {
    project_id: string;
    summary: string;
    description?: string;
    type?: string;
    work_type?: string;
    status?: string;
    priority?: string;
    labels?: string[];
    story_points?: number;
    estimated_hours?: number | null;
    parent_id?: string;
    epic_id?: string;
    depends_on_id?: string;
    sprint_id?: string;
    assignee_id?: string;
    start_date?: string;
    due_date?: string;
    department_id?: string;
    meeting_id?: string;
    transcript_segment_id?: string;
  }): Promise<Issue> {
    return apiFetch<Issue>('/api/v1/jira/issues', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  getIssue(issueIdOrKey: string): Promise<Issue> {
    return apiFetch<Issue>(`/api/v1/jira/issues/${issueIdOrKey}`);
  },

  updateIssue(issueIdOrKey: string, data: Partial<Issue>): Promise<Issue> {
    return apiFetch<Issue>(`/api/v1/jira/issues/${issueIdOrKey}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  bulkUpdateIssues(
    projectIdOrKey: string,
    data: {
      issue_ids: string[];
      status?: string;
      priority?: string;
      assignee_id?: string;
      sprint_id?: string;
      epic_id?: string;
      labels?: string[];
    }
  ): Promise<Issue[]> {
    return apiFetch<Issue[]>(`/api/v1/jira/projects/${projectIdOrKey}/issues/bulk-update`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  reorderIssue(
    issueIdOrKey: string,
    data: { sprint_id?: string | null; status?: string; position: number }
  ): Promise<Issue> {
    return apiFetch<Issue>(`/api/v1/jira/issues/${issueIdOrKey}/reorder`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  deleteIssue(issueIdOrKey: string): Promise<void> {
    return apiFetch<void>(`/api/v1/jira/issues/${issueIdOrKey}`, {
      method: 'DELETE',
    });
  },

  addComment(issueIdOrKey: string, content: string): Promise<IssueComment> {
    return apiFetch<IssueComment>(`/api/v1/jira/issues/${issueIdOrKey}/comments`, {
      method: 'POST',
      body: JSON.stringify({ content }),
    });
  },

  getMeetingWorkspace(meetingId: string): Promise<JiraProject> {
    return apiFetch<JiraProject>(`/api/v1/jira/meetings/${meetingId}/workspace`);
  },

  syncMeetingTasksToJira(
    meetingId: string,
    data: { project_key?: string; project_name?: string; target_project_id?: string }
  ): Promise<Issue[]> {
    return apiFetch<Issue[]>(`/api/v1/jira/meetings/${meetingId}/sync-to-jira`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  uploadAttachment(issueIdOrKey: string, file: File): Promise<IssueAttachment> {
    const formData = new FormData();
    formData.append('file', file);
    return apiFetch<IssueAttachment>(`/api/v1/jira/issues/${issueIdOrKey}/attachments`, {
      method: 'POST',
      body: formData,
    });
  },

  getAttachments(issueIdOrKey: string): Promise<IssueAttachment[]> {
    return apiFetch<IssueAttachment[]>(`/api/v1/jira/issues/${issueIdOrKey}/attachments`);
  },

  deleteAttachment(attachmentId: string): Promise<void> {
    return apiFetch<void>(`/api/v1/jira/attachments/${attachmentId}`, {
      method: 'DELETE',
    });
  },

  getAttachmentDownloadUrl(attachmentId: string): string {
    const baseUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8001';
    return `${baseUrl}/api/v1/jira/attachments/${attachmentId}/download`;
  },

  getStarredProjects(): Promise<StarredProjectsListResponse> {
    return apiFetch<StarredProjectsListResponse>('/api/v1/jira/user/starred');
  },

  starProject(projectId: string): Promise<StarredProjectsListResponse> {
    return apiFetch<StarredProjectsListResponse>(`/api/v1/jira/projects/${projectId}/star`, {
      method: 'POST',
    });
  },

  unstarProject(projectId: string): Promise<StarredProjectsListResponse> {
    return apiFetch<StarredProjectsListResponse>(`/api/v1/jira/projects/${projectId}/star`, {
      method: 'DELETE',
    });
  },

  getUnscheduledItems(params?: {
    organization_id?: string;
    project_id?: string;
    meeting_id?: string;
    assignee_id?: string;
  }): Promise<UnscheduledItem[]> {
    const query = new URLSearchParams();
    if (params?.organization_id) query.append('organization_id', params.organization_id);
    if (params?.project_id) query.append('project_id', params.project_id);
    if (params?.meeting_id) query.append('meeting_id', params.meeting_id);
    if (params?.assignee_id) query.append('assignee_id', params.assignee_id);
    const qs = query.toString();
    return apiFetch<UnscheduledItem[]>(`/api/v1/jira/unscheduled-items${qs ? `?${qs}` : ''}`);
  },

  scheduleUnscheduledItem(
    itemId: string,
    data: ScheduleUnscheduledItemPayload
  ): Promise<ScheduleUnscheduledItemResponse> {
    return apiFetch<ScheduleUnscheduledItemResponse>(
      `/api/v1/jira/unscheduled-items/${itemId}/schedule`,
      {
        method: 'POST',
        body: JSON.stringify(data),
      }
    );
  },

  dismissUnscheduledItem(itemId: string): Promise<void> {
    return apiFetch<void>(`/api/v1/jira/unscheduled-items/${itemId}`, {
      method: 'DELETE',
    });
  },

  getProjectCapacity(
    projectIdOrKey: string,
    params?: { window_start?: string; window_end?: string }
  ): Promise<SpaceCapacityResponse> {
    const q = new URLSearchParams();
    if (params?.window_start) q.set('window_start', params.window_start);
    if (params?.window_end) q.set('window_end', params.window_end);
    const qs = q.toString();
    return apiFetch<SpaceCapacityResponse>(
      `/api/v1/jira/projects/${projectIdOrKey}/capacity${qs ? `?${qs}` : ''}`
    );
  },

  resetProjectBaseline(projectIdOrKey: string): Promise<JiraProject> {
    return apiFetch<JiraProject>(`/api/v1/jira/projects/${projectIdOrKey}/baseline`, {
      method: 'POST',
    });
  },

  breakdownIssue(
    issueIdOrKey: string,
    parts: Array<{
      summary: string;
      estimated_hours: number;
      assignee_id?: string | null;
      start_date?: string;
      due_date?: string;
    }>
  ): Promise<Issue[]> {
    return apiFetch<Issue[]>(`/api/v1/jira/issues/${issueIdOrKey}/breakdown`, {
      method: 'POST',
      body: JSON.stringify({ parts }),
    });
  },
};

export interface UnscheduledItem {
  id: string;
  meeting_id: string;
  meeting_title: string;
  organization_id?: string | null;
  department_id?: string | null;
  title: string;
  description?: string | null;
  evidence_quote?: string | null;
  transcript_segment_id?: string | null;
  assignee_id?: string | null;
  assignee_name?: string | null;
  suggested_deadline?: string | null;
  source: string;
  status: string;
  created_at: string;
}

export interface ScheduleUnscheduledItemPayload {
  project_id: string;
  scheduled_date: string;
  start_date?: string;
  summary?: string;
  description?: string;
  work_type?: string;
  parent_id?: string | null;
  auto_create_meeting_hierarchy?: boolean;
  priority?: string;
  estimated_hours?: number | null;
  assignee_id?: string | null;
  labels?: string[];
}

export interface ScheduleUnscheduledItemResponse {
  unscheduled_item_id: string;
  issue: Issue;
  created_issues: Issue[];
}

export interface MemberAvailabilityItem {
  user_id: string;
  full_name: string;
  email: string;
  avatar_url?: string | null;
  role: string;
  department_id?: string | null;
  department_name?: string | null;
  allocated_to_this_project: boolean;
  locked_in_other_project_id?: string | null;
  locked_in_other_project_key?: string | null;
  locked_in_other_project_name?: string | null;
  active_open_tasks_count: number;
  active_open_hours: number;
  window_capacity_hours: number;
  total_free_hours_in_window: number;
  free_days_count: number;
  free_days: string[];
  daily_load: Record<string, number>;
  daily_free: Record<string, number>;
}

export interface BottleneckIssueItem {
  id: string;
  key: string;
  summary: string;
  assignee_id?: string | null;
  assignee_name?: string | null;
  due_date: string;
  overdue_days: number;
  estimated_hours?: number | null;
}

export interface SpaceCapacityResponse {
  project_id: string;
  project_key: string;
  daily_capacity_limit: number;
  window_start: string;
  window_end: string;
  window_days: number;
  baseline_start_date?: string | null;
  baseline_end_date?: string | null;
  baseline_duration_days?: number | null;
  current_start_date?: string | null;
  current_end_date?: string | null;
  current_duration_days?: number | null;
  timeline_delta_days: number;
  total_estimated_hours: number;
  remaining_estimated_hours: number;
  completed_estimated_hours: number;
  needs_breakdown_issue_ids: string[];
  bottleneck_issues: BottleneckIssueItem[];
  members: MemberAvailabilityItem[];
}

// ── Governance Policies API ──────────────────────────────

export interface OrganizationPolicy {
  id: string;
  organization_id: string;
  policy_key: string;
  name: string;
  description?: string | null;
  category: string;
  enabled: boolean;
  config_json?: string | null;
  created_at: string;
  updated_at: string;
}

export interface BatchPolicyUpdateItem {
  policy_key: string;
  enabled: boolean;
  name?: string;
  description?: string;
  category?: string;
  config_json?: string;
}

export const organizationPoliciesApi = {
  list(orgId: string): Promise<OrganizationPolicy[]> {
    return apiFetch<OrganizationPolicy[]>(`/api/v1/organizations/${orgId}/policies`);
  },

  update(
    orgId: string,
    policyKey: string,
    data: { enabled?: boolean; config_json?: string }
  ): Promise<OrganizationPolicy> {
    return apiFetch<OrganizationPolicy>(`/api/v1/organizations/${orgId}/policies/${policyKey}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },

  updateBatch(orgId: string, policies: BatchPolicyUpdateItem[]): Promise<OrganizationPolicy[]> {
    return apiFetch<OrganizationPolicy[]>(`/api/v1/organizations/${orgId}/policies/batch`, {
      method: 'PUT',
      body: JSON.stringify({ policies }),
    });
  },
};

// ── Owner & Executive Admin APIs ──────────────────────────

export interface AdminStats {
  total_members: number;
  total_meetings: number;
  total_tasks: number;
  total_departments: number;
  total_audit_events: number;
}

export interface OrgAnalytics {
  total_meetings_this_month: number;
  meetings_growth: string;
  on_time_punctual_rate: number;
  task_execution_rate: number;
  hours_saved_by_ai: number;
  total_members: number;
  total_departments: number;
  active_meetings_count: number;
  pending_approvals_count: number;
}

export interface EnrichedAuditLog {
  id: string;
  organization_id?: string | null;
  user_id?: string | null;
  user_name: string;
  user_email: string;
  action: string;
  resource: string;
  ip_address: string;
  details: string | null;
  category: string;
  severity: 'CRITICAL' | 'WARN' | 'INFO';
  created_at: string;
  timestamp?: string;
}

export interface SecuritySummary {
  total_events_24h: number;
  critical_alerts: number;
  warning_alerts: number;
  trust_score: number;
  severity_distribution: Record<string, number>;
  timeline_7d: { date: string; count: number; critical: number }[];
}

export interface OrgMemberDetail {
  id: string;
  user_id: string;
  organization_id: string;
  email: string;
  full_name: string;
  avatar_url?: string | null;
  role: 'OWNER' | 'ADMIN' | 'MANAGER' | 'MEMBER';
  department_id?: string | null;
  department_name?: string | null;
  status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  joined_at: string;
  meetings_count: number;
  tasks_count: number;
  job_title?: string | null;
  phone?: string | null;
}

export interface DepartmentProgressItem {
  id: string;
  name: string;
  code?: string;
  description?: string | null;
  manager_name: string;
  member_count: number;
  total_tasks: number;
  done_tasks: number;
  in_progress_tasks: number;
  todo_tasks: number;
  completion_rate: number;
  rating: string;
  rating_color: string;
  color: string;
}

export interface TimelineGanttItem {
  id: string;
  key: string;
  title: string;
  description?: string | null;
  department_id: string;
  department_name: string;
  department_code?: string;
  department_color: string;
  assignee_name?: string | null;
  assignee_avatar?: string | null;
  start_date: string;
  due_date: string;
  status: string;
  priority: string;
  progress_percent: number;
}

export interface DepartmentProgressResponse {
  departments: DepartmentProgressItem[];
  timeline_items: TimelineGanttItem[];
}

export const adminApi = {
  getStats(orgId?: string): Promise<AdminStats> {
    const q = orgId ? `?org_id=${encodeURIComponent(orgId)}` : '';
    return apiFetch<AdminStats>(`/api/v1/admin/stats${q}`);
  },

  getAuditLogs(
    orgId?: string,
    category?: string,
    severity?: string,
    limit = 100
  ): Promise<EnrichedAuditLog[]> {
    const params = new URLSearchParams();
    if (orgId) params.append('org_id', orgId);
    if (category && category !== 'ALL') params.append('category', category);
    if (severity && severity !== 'ALL') params.append('severity', severity);
    params.append('limit', String(limit));
    return apiFetch<EnrichedAuditLog[]>(`/api/v1/admin/audit-logs?${params.toString()}`);
  },

  getSecuritySummary(orgId?: string): Promise<SecuritySummary> {
    const q = orgId ? `?org_id=${encodeURIComponent(orgId)}` : '';
    return apiFetch<SecuritySummary>(`/api/v1/admin/security-summary${q}`);
  },
};

// Extend organizationApi with members and analytics
export const organizationAdminApi = {
  getMembers(orgId: string, departmentId?: string): Promise<OrgMemberDetail[]> {
    const query = departmentId ? `?department_id=${encodeURIComponent(departmentId)}` : '';
    return apiFetch<OrgMemberDetail[]>(`/api/v1/organizations/${orgId}/members${query}`);
  },

  updateMemberRole(orgId: string, userId: string, role: string): Promise<OrgMemberDetail> {
    return apiFetch<OrgMemberDetail>(`/api/v1/organizations/${orgId}/members/${userId}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    });
  },

  updateMemberDepartment(
    orgId: string,
    userId: string,
    departmentId: string | null
  ): Promise<OrgMemberDetail> {
    return apiFetch<OrgMemberDetail>(
      `/api/v1/organizations/${orgId}/members/${userId}/department`,
      {
        method: 'PATCH',
        body: JSON.stringify({ department_id: departmentId }),
      }
    );
  },

  getOverviewTrends(orgId: string, weeks = 8): Promise<OverviewTrendsResponse> {
    return apiFetch<OverviewTrendsResponse>(
      `/api/v1/organizations/${orgId}/analytics/overview-trends?weeks=${weeks}`
    );
  },

  getAnalytics(orgId: string): Promise<OrgAnalytics> {
    return apiFetch<OrgAnalytics>(`/api/v1/organizations/${orgId}/analytics`);
  },
};

// Extend departmentApi with list, create, update, delete, progress
export const departmentAdminApi = {
  list(orgId: string): Promise<Department[]> {
    return apiFetch<Department[]>(`/api/v1/organizations/${orgId}/departments`);
  },

  create(
    orgId: string,
    data: { name: string; description?: string; parent_id?: string | null }
  ): Promise<Department> {
    return apiFetch<Department>(`/api/v1/organizations/${orgId}/departments`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  update(
    orgId: string,
    deptId: string,
    data: { name: string; description?: string; parent_id?: string | null }
  ): Promise<Department> {
    return apiFetch<Department>(`/api/v1/organizations/${orgId}/departments/${deptId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  delete(orgId: string, deptId: string): Promise<void> {
    return apiFetch<void>(`/api/v1/organizations/${orgId}/departments/${deptId}`, {
      method: 'DELETE',
    });
  },

  getProgress(orgId: string): Promise<DepartmentProgressResponse> {
    return apiFetch<DepartmentProgressResponse>(
      `/api/v1/organizations/${orgId}/departments/progress`
    );
  },
};

// Extend meetingsApi with approval and filter query
export const meetingsAdminApi = {
  updateApproval(
    meetingId: string,
    data: { approval_status: 'APPROVED' | 'REJECTED'; reason?: string }
  ): Promise<Meeting> {
    return apiFetch<Meeting>(`/api/v1/meetings/${meetingId}/approval`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },

  listWithFilters(params?: {
    status_filter?: string;
    approval_filter?: string;
    meeting_type_filter?: string;
    org_id?: string;
    department_id?: string;
    all_org_meetings?: boolean;
  }): Promise<Meeting[]> {
    const q = new URLSearchParams();
    if (params?.status_filter) q.append('status_filter', params.status_filter);
    if (params?.approval_filter) q.append('approval_filter', params.approval_filter);
    if (params?.meeting_type_filter) q.append('meeting_type_filter', params.meeting_type_filter);
    if (params?.org_id) q.append('org_id', params.org_id);
    if (params?.department_id) q.append('department_id', params.department_id);
    if (params?.all_org_meetings) q.append('all_org_meetings', 'true');
    const qs = q.toString();
    return apiFetch<Meeting[]>(qs ? `/api/v1/meetings?${qs}` : '/api/v1/meetings');
  },
};

// ── Organization Invitation API ──────────────────────────

export interface OrgInvitationCreateRequest {
  email: string;
  full_name?: string;
  role_id?: string;
  department_id?: string;
  job_title?: string;
  phone?: string;
}

export interface OrgInvitationResponse {
  id: string;
  organization_id: string;
  email: string;
  full_name?: string;
  job_title?: string;
  phone?: string;
  role_id: string;
  department_id?: string;
  department_name?: string;
  status: string;
  token: string;
  invite_code?: string;
  register_url?: string;
  email_status?: string;
  expires_at: string;
  created_at: string;
}

export interface OrgInvitationVerifyResponse {
  token: string;
  invite_code?: string;
  email: string;
  full_name?: string;
  phone?: string;
  job_title?: string;
  role: string;
  organization_id: string;
  organization_name: string;
  department_id?: string;
  department_name?: string;
  available_departments: Array<{ id: string; name: string; description?: string }>;
  expires_at: string;
}

export const invitationApi = {
  create(orgId: string, data: OrgInvitationCreateRequest): Promise<OrgInvitationResponse> {
    return apiFetch<OrgInvitationResponse>(`/api/v1/organizations/${orgId}/invitations`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  list(orgId: string): Promise<OrgInvitationResponse[]> {
    return apiFetch<OrgInvitationResponse[]>(`/api/v1/organizations/${orgId}/invitations`);
  },

  verify(token: string): Promise<OrgInvitationVerifyResponse> {
    return apiFetch<OrgInvitationVerifyResponse>(`/api/v1/invitations/verify/${token}`);
  },

  accept(token: string): Promise<{ status: string; organization_id: string }> {
    return apiFetch<{ status: string; organization_id: string }>(
      `/api/v1/invitations/${token}/accept`,
      {
        method: 'POST',
      }
    );
  },
};

export const knowledgeApi = {
  search: (query: string, signal?: AbortSignal) =>
    apiFetch<KnowledgeSearchResponse>('/api/v1/knowledge/search', {
      method: 'POST',
      body: JSON.stringify({ query }),
      signal,
    }),
  recentTranscripts: (limit = 20, signal?: AbortSignal) =>
    apiFetch<KnowledgeMatch[]>(`/api/v1/knowledge/transcripts/recent?limit=${limit}`, { signal }),
};

export interface AppNotification {
  id: string;
  user_id: string;
  title: string;
  content: string;
  type: string;
  link?: string | null;
  is_read: boolean;
  created_at: string;
}

export interface NotificationListResponse {
  notifications: AppNotification[];
  unread_count: number;
}

export const notificationApi = {
  list(limit = 20): Promise<NotificationListResponse> {
    return apiFetch<NotificationListResponse>(`/api/v1/notifications?limit=${limit}`);
  },
  markAsRead(id: string): Promise<{ success: boolean; id: string }> {
    return apiFetch<{ success: boolean; id: string }>(`/api/v1/notifications/${id}/read`, {
      method: 'PATCH',
    });
  },
  markAllAsRead(): Promise<{ success: boolean }> {
    return apiFetch<{ success: boolean }>('/api/v1/notifications/mark-all-read', {
      method: 'POST',
    });
  },
};

export const analyticsApi = {
  getSummary(orgId: string): Promise<{
    organization_id: string;
    total_meetings: number;
    total_tasks: number;
    total_audit_events: number;
    total_members: number;
  }> {
    return apiFetch(`/api/v1/analytics/summary?org_id=${orgId}`);
  },
  async exportNdjson(orgId: string): Promise<string> {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    const res = await fetch(`/api/v1/analytics/export?org_id=${orgId}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('Không thể xuất dữ liệu phân tích');
    return res.text();
  },
};
