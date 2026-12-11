'use client';

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { getAuthHeaders } from '@/lib/api';
import {
  X,
  FileText,
  UploadCloud,
  Trash2,
  Loader2,
  List,
  MessageSquare,
  CheckCircle2,
  Sparkles,
  Award,
  ListChecks,
  Clock,
  User as UserIcon,
  Link2,
} from 'lucide-react';
import { format } from 'date-fns';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

interface MeetingDetailsModalProps {
  meetingId: string;
  meetingTitle: string;
  onClose: () => void;
}

interface InterviewScoreMeta {
  overall_score?: number;
  grade?: string;
  recommendation?: string;
}

interface StructuredDecisionItem {
  id: string;
  description: string;
  status?: string;
  rationale?: string | null;
  evidence_sentence?: string | null;
  proposer_name?: string | null;
}

interface ExtractedTaskItem {
  id: string;
  title: string;
  description?: string | null;
  status?: string;
  speaker_name?: string | null;
  assignee_name?: string | null;
  deadline?: string | null;
  transcript_segment_id?: string | null;
  evidence_quote?: string | null;
}

interface ParsedDecisionsResult {
  interviewScore: InterviewScoreMeta | null;
  items: string[];
}

function cleanBulletLine(line: string): string {
  return line
    .replace(/^[0-9]+[.)\s]+/, '')
    .replace(/^[-*•]\s+/, '')
    .trim();
}

function parseSummaryDecisions(rawDecisions: unknown): ParsedDecisionsResult {
  if (!rawDecisions) {
    return { interviewScore: null, items: [] };
  }

  if (Array.isArray(rawDecisions)) {
    const items = rawDecisions
      .map((item) => {
        if (typeof item === 'string') return cleanBulletLine(item);
        if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          const text = obj.description || obj.decision_text || obj.topic || '';
          return typeof text === 'string' ? cleanBulletLine(text) : '';
        }
        return '';
      })
      .filter(Boolean);
    return { interviewScore: null, items };
  }

  if (typeof rawDecisions === 'string') {
    const trimmed = rawDecisions.trim();
    if (!trimmed) {
      return { interviewScore: null, items: [] };
    }

    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          if ('overall_score' in parsed || 'grade' in parsed || 'recommendation' in parsed) {
            return {
              interviewScore: {
                overall_score:
                  typeof parsed.overall_score === 'number' ? parsed.overall_score : undefined,
                grade: typeof parsed.grade === 'string' ? parsed.grade : undefined,
                recommendation:
                  typeof parsed.recommendation === 'string' ? parsed.recommendation : undefined,
              },
              items: [],
            };
          }
        }
        if (Array.isArray(parsed)) {
          return parseSummaryDecisions(parsed);
        }
      } catch {
        // Fallback to multi-line string parsing below
      }
    }

    const items = trimmed.split('\n').map(cleanBulletLine).filter(Boolean);
    return { interviewScore: null, items };
  }

  return { interviewScore: null, items: [] };
}

function parseSummaryKeyPoints(rawKeyPoints: unknown, isInterview: boolean): string[] {
  if (!rawKeyPoints || isInterview) {
    return [];
  }

  if (Array.isArray(rawKeyPoints)) {
    return rawKeyPoints
      .map((item) => (typeof item === 'string' ? cleanBulletLine(item) : ''))
      .filter(Boolean);
  }

  if (typeof rawKeyPoints === 'string') {
    const trimmed = rawKeyPoints.trim();
    if (!trimmed) return [];

    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          const isPillarArray = parsed.some(
            (p) => p && typeof p === 'object' && 'pillar_name' in p
          );
          if (isPillarArray) return [];
          return parseSummaryKeyPoints(parsed, false);
        }
      } catch {
        // Fallback to plain text lines
      }
    }

    return trimmed.split('\n').map(cleanBulletLine).filter(Boolean);
  }

  return [];
}

function getDecisionStatusBadge(status?: string): { label: string; className: string } {
  const normalized = (status || 'AGREED').toUpperCase();
  if (normalized === 'AGREED' || normalized === 'APPROVED' || normalized === 'CONFIRMED') {
    return {
      label: 'ĐÃ CHỐT',
      className: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30',
    };
  }
  if (normalized === 'REJECTED') {
    return {
      label: 'BÁC BỎ',
      className: 'bg-red-500/10 text-red-500 border-red-500/30',
    };
  }
  return {
    label: 'ĐỀ XUẤT',
    className: 'bg-amber-500/10 text-amber-500 border-amber-500/30',
  };
}

export function MeetingDetailsModal({
  meetingId,
  meetingTitle,
  onClose,
}: MeetingDetailsModalProps) {
  const [activeTab, setActiveTab] = useState<'summary' | 'transcript' | 'docs'>('summary');
  const [loading, setLoading] = useState(true);

  const [summary, setSummary] = useState<{
    summary?: string;
    key_points?: string[];
    decisions?: string;
  } | null>(null);
  const [structuredDecisions, setStructuredDecisions] = useState<StructuredDecisionItem[]>([]);
  const [extractedTasks, setExtractedTasks] = useState<ExtractedTaskItem[]>([]);
  const [transcripts, setTranscripts] = useState<
    Array<{
      id?: string;
      speaker?: { full_name?: string };
      speaker_name?: string;
      start_time?: string;
      content?: string;
      text?: string;
    }>
  >([]);
  const [documents, setDocuments] = useState<
    Array<{
      id: string;
      filename?: string;
      file_name?: string;
      file_size?: number;
      file_url?: string;
      vector_status?: string;
    }>
  >([]);
  const [isUploading, setIsUploading] = useState(false);
  const [highlightedSegmentId, setHighlightedSegmentId] = useState<string | null>(null);
  const [highlightedQuote, setHighlightedQuote] = useState<string | null>(null);
  const segmentRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const jumpToTranscript = (segmentId?: string | null, quote?: string | null) => {
    setHighlightedSegmentId(segmentId || null);
    setHighlightedQuote(quote || null);
    setActiveTab('transcript');
  };

  useEffect(() => {
    if (activeTab !== 'transcript' || transcripts.length === 0) return;
    if (!highlightedSegmentId && !highlightedQuote) return;

    let targetKey: string | null = null;
    if (highlightedSegmentId && transcripts.some((t) => t.id === highlightedSegmentId)) {
      targetKey = highlightedSegmentId;
    } else if (highlightedQuote) {
      const qNorm = highlightedQuote.trim().toLowerCase();
      const matched = transcripts.find((t) => {
        const txt = String(t.text || t.content || '').toLowerCase();
        return txt && (txt.includes(qNorm) || qNorm.includes(txt));
      });
      if (matched) targetKey = matched.id ?? null;
    }

    if (targetKey && segmentRefs.current[targetKey]) {
      setTimeout(() => {
        segmentRefs.current[targetKey!]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 150);
    }
  }, [activeTab, transcripts, highlightedSegmentId, highlightedQuote]);

  const parsedDecisions = useMemo(
    () => parseSummaryDecisions(summary?.decisions),
    [summary?.decisions]
  );

  const parsedKeyPoints = useMemo(
    () => parseSummaryKeyPoints(summary?.key_points, Boolean(parsedDecisions.interviewScore)),
    [summary?.key_points, parsedDecisions.interviewScore]
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    const headers = getAuthHeaders();
    if (!headers['Authorization']) {
      setLoading(false);
      return;
    }

    try {
      if (activeTab === 'summary') {
        const [summaryRes, decisionsRes, tasksRes] = await Promise.allSettled([
          fetch(`/api/v1/meetings/${meetingId}/summary`, { headers }),
          fetch(`/api/v1/meetings/${meetingId}/decisions`, { headers }),
          fetch(`/api/v1/meetings/${meetingId}/follow-up-tasks`, { headers }),
        ]);

        if (summaryRes.status === 'fulfilled' && summaryRes.value.ok) {
          setSummary(await summaryRes.value.json());
        } else {
          setSummary(null);
        }

        if (decisionsRes.status === 'fulfilled' && decisionsRes.value.ok) {
          const decData = await decisionsRes.value.json();
          setStructuredDecisions(Array.isArray(decData) ? decData : []);
        } else {
          setStructuredDecisions([]);
        }

        if (tasksRes.status === 'fulfilled' && tasksRes.value.ok) {
          const taskData = await tasksRes.value.json();
          setExtractedTasks(Array.isArray(taskData) ? taskData : []);
        } else {
          setExtractedTasks([]);
        }
      } else if (activeTab === 'transcript') {
        const res = await fetch(`/api/v1/meetings/${meetingId}/transcripts`, { headers });
        if (res.ok) setTranscripts(await res.json());
      } else if (activeTab === 'docs') {
        const res = await fetch(`/api/v1/knowledge/documents?meeting_id=${meetingId}`, { headers });
        if (res.ok) setDocuments(await res.json());
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [meetingId, activeTab]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      await Promise.resolve();
      if (!cancelled) await loadData();
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [loadData]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setIsUploading(true);
      const headers = getAuthHeaders();
      const uploadHeaders = { ...headers } as Record<string, string>;
      delete uploadHeaders['Content-Type'];

      const formData = new FormData();
      formData.append('file', file);
      formData.append('meeting_id', meetingId);

      const res = await fetch('/api/v1/knowledge/documents', {
        method: 'POST',
        headers: uploadHeaders,
        body: formData,
      });

      if (res.ok) {
        loadData();
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsUploading(false);
    }
  };

  const handleDeleteDoc = async (id: string) => {
    try {
      const headers = getAuthHeaders();
      const res = await fetch(`/api/v1/knowledge/documents/${id}`, {
        method: 'DELETE',
        headers,
      });
      if (res.ok) {
        loadData();
      }
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-bg-card w-full max-w-5xl h-[85vh] rounded-2xl border border-border flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border bg-bg-base">
          <div>
            <h2 className="text-lg font-bold text-text-primary">{meetingTitle}</h2>
            <p className="text-xs text-text-secondary mt-1">Hồ sơ kiến thức cuộc họp</p>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-bg-elevated text-text-secondary hover:text-text-primary transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-6 px-6 border-b border-border">
          {[
            { id: 'summary', label: 'Biên bản', icon: List },
            { id: 'transcript', label: 'Bản ghi', icon: MessageSquare },
            { id: 'docs', label: 'Tài liệu', icon: FileText },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as 'summary' | 'transcript' | 'docs')}
              className={`py-4 flex items-center gap-2 text-sm font-medium border-b-2 transition-colors ${
                activeTab === tab.id
                  ? 'border-accent text-accent'
                  : 'border-transparent text-text-secondary hover:text-text-primary'
              }`}
            >
              <tab.icon className="w-4 h-4" />
              {tab.label}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 bg-bg-base">
          {loading ? (
            <div className="flex items-center justify-center h-full">
              <Loader2 className="w-8 h-8 text-accent animate-spin" />
            </div>
          ) : (
            <>
              {/* SUMMARY TAB */}
              {activeTab === 'summary' && (
                <div className="max-w-3xl mx-auto space-y-6">
                  {!summary && structuredDecisions.length === 0 ? (
                    <div className="text-center text-text-secondary py-12">
                      Chưa có biên bản cho cuộc họp này.
                    </div>
                  ) : (
                    <>
                      {/* Interview AI Scorecard Banner */}
                      {parsedDecisions.interviewScore && (
                        <div className="p-5 rounded-xl bg-bg-elevated border border-border flex flex-wrap items-center justify-between gap-4">
                          <div className="flex items-center gap-3">
                            <div className="p-2.5 rounded-xl bg-accent/10 text-accent shrink-0">
                              <Award className="w-5 h-5" />
                            </div>
                            <div>
                              <h3 className="text-sm font-bold text-text-primary">
                                Tổng kết Đánh giá Phỏng vấn AI
                              </h3>
                              <p className="text-xs text-text-secondary mt-0.5">
                                Điểm năng lực tổng hợp và khuyến nghị tuyển dụng tự động
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2.5 shrink-0">
                            {typeof parsedDecisions.interviewScore.overall_score === 'number' && (
                              <span
                                title={`Tổng điểm: ${parsedDecisions.interviewScore.overall_score}/100`}
                                className="shrink-0 w-24 px-2.5 py-1.5 rounded-lg bg-accent/10 text-accent border border-accent/30 text-xs font-bold text-center truncate"
                              >
                                {parsedDecisions.interviewScore.overall_score}/100 điểm
                              </span>
                            )}
                            {parsedDecisions.interviewScore.grade && (
                              <span
                                title={`Xếp loại: ${parsedDecisions.interviewScore.grade}`}
                                className="shrink-0 w-20 px-2.5 py-1.5 rounded-lg bg-amber-500/10 text-amber-500 border border-amber-500/30 text-xs font-bold text-center truncate"
                              >
                                Hạng {parsedDecisions.interviewScore.grade}
                              </span>
                            )}
                            {parsedDecisions.interviewScore.recommendation && (
                              <span
                                title={`Khuyến nghị: ${parsedDecisions.interviewScore.recommendation}`}
                                className="shrink-0 w-32 px-2.5 py-1.5 rounded-lg bg-emerald-500/10 text-emerald-500 border border-emerald-500/30 text-xs font-bold text-center truncate"
                              >
                                {parsedDecisions.interviewScore.recommendation}
                              </span>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Summary Markdown */}
                      {summary?.summary && (
                        <div className="p-6 rounded-xl bg-bg-elevated border border-border space-y-4">
                          <h3 className="text-base font-bold text-accent">Tóm tắt</h3>
                          <div className="text-sm text-text-primary [&_table]:w-full [&_table]:border-collapse [&_table]:mb-6 [&_th]:border [&_th]:border-border [&_th]:bg-bg-card [&_th]:p-3 [&_th]:text-left [&_td]:border [&_td]:border-border [&_td]:p-3 [&_h1]:text-xl [&_h1]:font-bold [&_h1]:mb-4 [&_h2]:text-lg [&_h2]:font-bold [&_h2]:mt-6 [&_h2]:mb-3 [&_p]:mb-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:mb-3">
                            <ReactMarkdown remarkPlugins={[remarkGfm]}>
                              {summary.summary}
                            </ReactMarkdown>
                          </div>
                        </div>
                      )}

                      {/* Key Points */}
                      {parsedKeyPoints.length > 0 && (
                        <div className="p-6 rounded-xl bg-bg-elevated border border-border space-y-4">
                          <div className="flex items-center gap-2">
                            <Sparkles className="w-4 h-4 text-accent shrink-0" />
                            <h3 className="text-base font-bold text-text-primary">
                              Điểm trọng tâm
                            </h3>
                          </div>
                          <ul className="space-y-2.5">
                            {parsedKeyPoints.map((kp, idx) => (
                              <li
                                key={idx}
                                className="text-sm text-text-primary flex items-start gap-2.5"
                              >
                                <span className="w-1.5 h-1.5 rounded-full bg-accent mt-2 shrink-0" />
                                <span className="leading-relaxed">{kp}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {/* Decisions */}
                      {(structuredDecisions.length > 0 || parsedDecisions.items.length > 0) && (
                        <div className="p-6 rounded-xl bg-bg-elevated border border-border space-y-4">
                          <div className="flex items-center gap-2">
                            <CheckCircle2 className="w-4 h-4 text-amber-500 shrink-0" />
                            <h3 className="text-base font-bold text-amber-500">Quyết định</h3>
                          </div>

                          {structuredDecisions.length > 0 ? (
                            <ul className="space-y-3">
                              {structuredDecisions.map((d, i) => {
                                const badge = getDecisionStatusBadge(d.status);
                                return (
                                  <li
                                    key={d.id || i}
                                    className="p-3.5 rounded-xl bg-bg-base/60 border border-border/60 flex items-start justify-between gap-4"
                                  >
                                    <div className="space-y-1 min-w-0 flex-1">
                                      <p className="text-sm font-medium text-text-primary leading-relaxed">
                                        {d.description}
                                      </p>
                                      {(d.proposer_name || d.evidence_sentence) && (
                                        <p className="text-xs text-text-secondary">
                                          {d.proposer_name && (
                                            <span className="font-medium text-text-primary">
                                              Đề xuất: {d.proposer_name}
                                            </span>
                                          )}
                                          {d.proposer_name && d.evidence_sentence && ' • '}
                                          {d.evidence_sentence && (
                                            <span className="italic">
                                              &ldquo;{d.evidence_sentence}&rdquo;
                                            </span>
                                          )}
                                        </p>
                                      )}
                                    </div>
                                    <span
                                      title={badge.label}
                                      className={`shrink-0 w-24 px-2.5 py-1 rounded-full border text-[10px] font-bold uppercase text-center truncate ${badge.className}`}
                                    >
                                      {badge.label}
                                    </span>
                                  </li>
                                );
                              })}
                            </ul>
                          ) : (
                            <ul className="space-y-2.5">
                              {parsedDecisions.items.map((d, i) => (
                                <li
                                  key={i}
                                  className="text-sm text-text-primary flex items-start gap-2.5"
                                >
                                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 mt-2 shrink-0" />
                                  <span className="leading-relaxed">{d}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}

                      {/* Extracted Action Items Linked to Transcript */}
                      {extractedTasks.length > 0 && (
                        <div className="p-6 rounded-xl bg-bg-elevated border border-border space-y-4">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <ListChecks className="w-4 h-4 text-blue-500 shrink-0" />
                              <h3 className="text-base font-bold text-blue-600 dark:text-blue-400">
                                Công việc được trích xuất & Liên kết Script ({extractedTasks.length}
                                )
                              </h3>
                            </div>
                          </div>

                          <div className="space-y-3">
                            {extractedTasks.map((task) => (
                              <div
                                key={task.id}
                                className="p-4 rounded-xl bg-bg-base/70 border border-border/70 space-y-2.5"
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <p className="text-sm font-semibold text-text-primary leading-snug">
                                    {task.title}
                                  </p>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      jumpToTranscript(
                                        task.transcript_segment_id,
                                        task.evidence_quote || task.title
                                      )
                                    }
                                    className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 text-blue-700 dark:text-blue-300 border border-blue-200/80 dark:border-blue-800 text-[11px] font-semibold transition-colors cursor-pointer"
                                  >
                                    <Link2 className="w-3.5 h-3.5" />
                                    <span>Xem câu thoại nguồn</span>
                                  </button>
                                </div>

                                <div className="flex flex-wrap items-center gap-3 text-xs text-text-secondary">
                                  <span className="inline-flex items-center gap-1">
                                    <UserIcon className="w-3.5 h-3.5 text-slate-400" />
                                    Phụ trách:{' '}
                                    <strong className="text-text-primary">
                                      {task.assignee_name || 'Chưa phân công'}
                                    </strong>
                                  </span>
                                  {task.deadline && (
                                    <span className="inline-flex items-center gap-1 font-mono">
                                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                                      Hạn: {String(task.deadline).slice(0, 10)}
                                    </span>
                                  )}
                                </div>

                                {task.evidence_quote && (
                                  <div className="px-3 py-2 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-800/50 text-xs text-amber-900 dark:text-amber-200 italic">
                                    &ldquo;{task.evidence_quote}&rdquo;
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* TRANSCRIPT TAB */}
              {activeTab === 'transcript' && (
                <div className="max-w-3xl mx-auto space-y-4">
                  {transcripts.length === 0 ? (
                    <div className="text-center text-text-secondary py-12">
                      Chưa có bản ghi nào.
                    </div>
                  ) : (
                    transcripts.map((t, i) => {
                      const speakerName = t.speaker?.full_name || t.speaker_name || 'Khách';
                      const segmentText = t.text || t.content || '';
                      const isHighlighted =
                        (highlightedSegmentId && t.id === highlightedSegmentId) ||
                        (!highlightedSegmentId &&
                          highlightedQuote &&
                          segmentText
                            .toLowerCase()
                            .includes(highlightedQuote.trim().toLowerCase()));
                      return (
                        <div
                          key={t.id || i}
                          ref={(el) => {
                            if (t.id) segmentRefs.current[t.id] = el;
                          }}
                          className={`flex gap-4 p-4 rounded-xl border transition-all ${
                            isHighlighted
                              ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-400 ring-2 ring-amber-400/40 shadow-md'
                              : 'bg-bg-elevated border-border/50'
                          }`}
                        >
                          <div className="w-8 h-8 rounded-full bg-accent/20 flex items-center justify-center text-accent font-bold text-xs shrink-0">
                            {speakerName.charAt(0) || '?'}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-bold text-text-primary">
                                  {speakerName}
                                </span>
                                <span className="text-[10px] text-text-muted">
                                  {typeof t.start_time === 'number'
                                    ? format(new Date(t.start_time * 1000), 'HH:mm:ss')
                                    : t.start_time || ''}
                                </span>
                              </div>
                              {isHighlighted && (
                                <span className="px-2 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-bold shrink-0 flex items-center gap-1">
                                  <Link2 className="w-3 h-3" />
                                  Nguồn trích xuất Task
                                </span>
                              )}
                            </div>
                            <p className="text-sm text-text-primary leading-relaxed">
                              {segmentText}
                            </p>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {/* DOCS TAB */}
              {activeTab === 'docs' && (
                <div className="max-w-4xl mx-auto space-y-6">
                  {/* Upload Card */}
                  <label className="border-2 border-dashed border-border hover:border-accent/40 rounded-xl p-8 flex flex-col items-center justify-center text-center cursor-pointer transition-colors bg-bg-elevated group">
                    <UploadCloud className="w-8 h-8 text-text-muted group-hover:text-accent transition-colors mb-3" />
                    <span className="text-sm font-bold text-text-primary">
                      Tải lên tài liệu cho cuộc họp này
                    </span>
                    <span className="text-xs text-text-secondary mt-1">
                      PDF / DOCX (Tự động chuyển đổi AI)
                    </span>
                    <input
                      type="file"
                      onChange={handleFileUpload}
                      disabled={isUploading}
                      className="hidden"
                    />
                  </label>

                  {/* List */}
                  <div className="space-y-3">
                    {documents.length === 0 ? (
                      <div className="text-center text-text-secondary py-8 text-sm">
                        Chưa có tài liệu nào được đính kèm.
                      </div>
                    ) : (
                      documents.map((doc) => (
                        <div
                          key={doc.id}
                          className="p-4 rounded-xl bg-bg-elevated border border-border flex items-center justify-between"
                        >
                          <div className="flex items-center gap-4">
                            <div className="p-2.5 rounded-lg bg-accent/10">
                              <FileText className="w-5 h-5 text-accent" />
                            </div>
                            <div>
                              <div className="text-sm font-bold text-text-primary">
                                {doc.filename}
                              </div>
                              <div className="text-xs text-text-secondary font-mono mt-0.5">
                                {((doc.file_size ?? 0) / 1024).toFixed(1)} KB
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="px-2.5 py-1 rounded-full bg-success/10 text-success border border-emerald-500/30 text-[10px] font-bold uppercase">
                              {doc.vector_status}
                            </span>
                            <button
                              onClick={() => handleDeleteDoc(doc.id)}
                              className="p-2 rounded-lg text-text-muted hover:text-danger hover:bg-danger/10 transition-colors"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
