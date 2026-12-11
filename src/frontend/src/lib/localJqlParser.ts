import type { Issue, OrgMemberDetail, Sprint } from '@/lib/api';

/**
 * Strip Vietnamese diacritics and derive an uppercase Space key from the initial letters
 * of words in the Space Name (e.g. "Hệ Thống Quản Lý AI" -> "HTQLA").
 */
export function generateSpaceKeyFromName(name: string): string {
  const ascii = (name || '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const words = ascii.match(/[A-Za-z0-9]+/g) || [];
  if (words.length >= 2) {
    return words
      .slice(0, 10)
      .map((w) => w[0])
      .join('')
      .toUpperCase();
  }
  if (words.length === 1) {
    const w = words[0].toUpperCase();
    return w.length >= 2 ? w.slice(0, 3) : `${w}S`;
  }
  return '';
}

export function normalizePriorityKey(raw?: string | null): 'LOW' | 'MEDIUM' | 'HIGH' | 'HIGHEST' {
  const upper = (raw || 'MEDIUM').toUpperCase();
  if (upper === 'HIGHEST' || upper === 'CRITICAL') return 'HIGHEST';
  if (upper === 'HIGH') return 'HIGH';
  if (upper === 'LOW' || upper === 'LOWEST') return 'LOW';
  return 'MEDIUM';
}

export function normalizeStatusKey(
  raw?: string | null
): 'TODO' | 'IN_PROGRESS' | 'IN_REVIEW' | 'DONE' {
  const upper = (raw || 'TODO').toUpperCase().replace(/[\s-]+/g, '_');
  if (upper === 'IN_PROGRESS' || upper === 'INPROGRESS') return 'IN_PROGRESS';
  if (upper === 'IN_REVIEW' || upper === 'REVIEW' || upper === 'IN_PREVIEW') return 'IN_REVIEW';
  if (upper === 'DONE' || upper === 'COMPLETED' || upper === 'RESOLVED') return 'DONE';
  return 'TODO';
}

export interface LocalFilterContext {
  currentUserId?: string | null;
  members?: OrgMemberDetail[];
  sprints?: Sprint[];
  epics?: Issue[];
}

export interface LocalFilterResult {
  items: Issue[];
  mode: 'ALL' | 'JQL' | 'NL';
  chips: string[];
  error?: string;
}

function stripVi(s: string): string {
  return s
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const JQL_DETECTION_REGEX =
  /\b(type|issuetype|work_type|worktype|status|priority|assignee|reporter|key|summary|title|description|text|epic|parent|sprint|due|duedate|label|labels)\s*(=|!=|~|!~|>=|<=|>|<|\bIN\b|\bNOT\s+IN\b|\bIS\b)/i;

function unquote(val: string): string {
  const t = val.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1).trim();
  }
  return t;
}

function parseValueToken(val: string): string[] {
  const trimmed = val.trim();
  if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
    return trimmed
      .slice(1, -1)
      .split(',')
      .map((x) => unquote(x))
      .filter(Boolean);
  }
  return [unquote(trimmed)];
}

const PRIORITY_RANK: Record<string, number> = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  HIGHEST: 4,
  CRITICAL: 4,
};

function evaluateJqlClause(
  issue: Issue,
  rawClause: string,
  ctx: LocalFilterContext
): { pass: boolean; chip: string } {
  const clause = rawClause.trim();
  if (!clause) return { pass: true, chip: '' };

  // Handle: field IS NOT EMPTY / field IS EMPTY
  const isEmptyMatch = clause.match(/^([a-zA-Z_]+)\s+IS\s+(NOT\s+)?(EMPTY|NULL)$/i);
  if (isEmptyMatch) {
    const field = isEmptyMatch[1].toLowerCase();
    const isNot = Boolean(isEmptyMatch[2]);
    let empty = false;
    if (field === 'assignee') empty = !issue.assignee_id;
    else if (field === 'epic') empty = !issue.epic_id;
    else if (field === 'parent') empty = !issue.parent_id;
    else if (field === 'sprint') empty = !issue.sprint_id;
    else if (field === 'due' || field === 'duedate') empty = !issue.due_date;
    else if (field === 'label' || field === 'labels')
      empty = !issue.labels || issue.labels.length === 0;
    else if (field === 'description') empty = !issue.description;
    return {
      pass: isNot ? !empty : empty,
      chip: `${field} IS ${isNot ? 'NOT ' : ''}EMPTY`,
    };
  }

  // Handle: field NOT IN (...) / field IN (...)
  const inMatch = clause.match(/^([a-zA-Z_]+)\s+(NOT\s+)?IN\s*(\([^)]+\))$/i);
  if (inMatch) {
    const field = inMatch[1].toLowerCase();
    const isNot = Boolean(inMatch[2]);
    const targets = parseValueToken(inMatch[3]);
    const anyMatch = targets.some((t) => matchFieldSingle(issue, field, '=', t, ctx));
    return {
      pass: isNot ? !anyMatch : anyMatch,
      chip: `${field} ${isNot ? 'NOT IN' : 'IN'} (${targets.join(', ')})`,
    };
  }

  // Handle standard operators: !=, !~, >=, <=, =, ~, >, <
  const opMatch = clause.match(/^([a-zA-Z_]+)\s*(!=|!~|>=|<=|=|~|>|<)\s*(.+)$/);
  if (!opMatch) {
    const needle = stripVi(unquote(clause));
    const hay = stripVi(`${issue.key} ${issue.summary} ${issue.description || ''}`);
    return { pass: hay.includes(needle), chip: `text ~ "${unquote(clause)}"` };
  }

  const field = opMatch[1].toLowerCase();
  const op = opMatch[2];
  const val = unquote(opMatch[3]);
  return {
    pass: matchFieldSingle(issue, field, op, val, ctx),
    chip: `${field} ${op} ${val}`,
  };
}

function matchFieldSingle(
  issue: Issue,
  field: string,
  op: string,
  rawVal: string,
  ctx: LocalFilterContext
): boolean {
  const valUpper = rawVal.toUpperCase();
  const valNorm = stripVi(rawVal);

  const applyEq = (actual: string, expected: string) =>
    op === '!=' ? actual !== expected : actual === expected;

  const applyText = (actual: string) => {
    const hay = stripVi(actual);
    if (op === '!~' || op === '!=') return !hay.includes(valNorm);
    if (op === '=') return hay === valNorm || hay.includes(valNorm);
    return hay.includes(valNorm);
  };

  switch (field) {
    case 'type':
    case 'issuetype':
    case 'work_type':
    case 'worktype':
      return applyEq((issue.work_type || issue.type || 'TASK').toUpperCase(), valUpper);

    case 'label':
    case 'labels': {
      const lbs = (issue.labels || []).map((l) => stripVi(l));
      const hit = lbs.some((l) => (op === '~' ? l.includes(valNorm) : l === valNorm));
      return op === '!=' || op === '!~' ? !hit : hit;
    }

    case 'status': {
      const target = normalizeStatusKey(rawVal);
      const curr = normalizeStatusKey(issue.status);
      return applyEq(curr, target);
    }

    case 'priority': {
      const target = normalizePriorityKey(rawVal);
      const curr = normalizePriorityKey(issue.priority);
      if (op === '>' || op === '>=' || op === '<' || op === '<=') {
        const rCurr = PRIORITY_RANK[curr] || 2;
        const rTarg = PRIORITY_RANK[target] || 2;
        if (op === '>') return rCurr > rTarg;
        if (op === '>=') return rCurr >= rTarg;
        if (op === '<') return rCurr < rTarg;
        return rCurr <= rTarg;
      }
      return applyEq(curr, target);
    }

    case 'assignee': {
      if (valNorm === 'me' || valNorm === 'currentuser()' || valNorm === 'toi') {
        const isMe = Boolean(ctx.currentUserId && issue.assignee_id === ctx.currentUserId);
        return op === '!=' ? !isMe : isMe;
      }
      if (valNorm === 'empty' || valNorm === 'unassigned' || valNorm === 'null') {
        const isEmpty = !issue.assignee_id;
        return op === '!=' ? !isEmpty : isEmpty;
      }
      const memberName =
        issue.assignee_name ||
        ctx.members?.find((m) => m.user_id === issue.assignee_id)?.full_name ||
        '';
      const matches = issue.assignee_id === rawVal || stripVi(memberName).includes(valNorm);
      return op === '!=' || op === '!~' ? !matches : matches;
    }

    case 'reporter': {
      if (valNorm === 'me' || valNorm === 'currentuser()' || valNorm === 'toi') {
        const isMe = Boolean(ctx.currentUserId && issue.reporter_id === ctx.currentUserId);
        return op === '!=' ? !isMe : isMe;
      }
      const repName = issue.reporter_name || '';
      const matches = issue.reporter_id === rawVal || stripVi(repName).includes(valNorm);
      return op === '!=' || op === '!~' ? !matches : matches;
    }

    case 'key':
    case 'id':
      if (op === '~') return issue.key.toUpperCase().includes(valUpper);
      return applyEq(issue.key.toUpperCase(), valUpper);

    case 'epic':
    case 'parent': {
      const epicMatch = ctx.epics?.find((e) => e.id === issue.epic_id || e.id === issue.parent_id);
      const actualKey = epicMatch?.key?.toUpperCase() || '';
      const matches =
        issue.epic_id === rawVal ||
        issue.parent_id === rawVal ||
        actualKey === valUpper ||
        (epicMatch ? stripVi(epicMatch.summary).includes(valNorm) : false);
      return op === '!=' ? !matches : matches;
    }

    case 'sprint': {
      if (valNorm === 'backlog' || valNorm === 'empty' || valNorm === 'null') {
        const inBacklog = !issue.sprint_id;
        return op === '!=' ? !inBacklog : inBacklog;
      }
      const sp = ctx.sprints?.find((s) => s.id === issue.sprint_id);
      const matches =
        issue.sprint_id === rawVal || (sp ? stripVi(sp.name).includes(valNorm) : false);
      return op === '!=' ? !matches : matches;
    }

    case 'due':
    case 'duedate': {
      if (!issue.due_date) return false;
      const issueTs = new Date(issue.due_date).setHours(0, 0, 0, 0);
      const targetTs =
        valNorm === 'now()' || valNorm === 'today' || valNorm === 'hom nay'
          ? new Date().setHours(0, 0, 0, 0)
          : new Date(rawVal).setHours(0, 0, 0, 0);
      if (Number.isNaN(targetTs)) return false;
      if (op === '<') return issueTs < targetTs;
      if (op === '<=') return issueTs <= targetTs;
      if (op === '>') return issueTs > targetTs;
      if (op === '>=') return issueTs >= targetTs;
      if (op === '!=') return issueTs !== targetTs;
      return issueTs === targetTs;
    }

    case 'summary':
    case 'title':
      return applyText(issue.summary);

    case 'description':
      return applyText(issue.description || '');

    case 'text':
    default:
      return applyText(`${issue.key} ${issue.summary} ${issue.description || ''}`);
  }
}

/**
 * Instant 0ms Local JQL & Vietnamese/English Natural Language filter engine.
 */
export function filterIssuesByJqlOrNaturalLanguage(
  issues: Issue[],
  rawQuery: string,
  ctx: LocalFilterContext = {}
): LocalFilterResult {
  const query = rawQuery.trim();
  if (!query) {
    return { items: issues, mode: 'ALL', chips: [] };
  }

  // ── 1. JQL Mode ──────────────────────────────────────────────────────────
  if (JQL_DETECTION_REGEX.test(query) || /\bORDER\s+BY\b/i.test(query)) {
    let filterPart = query;
    let orderField: string | null = null;
    let orderDir: 'ASC' | 'DESC' = 'ASC';

    const orderSplit = query.split(/\bORDER\s+BY\b/i);
    if (orderSplit.length > 1) {
      filterPart = orderSplit[0].trim();
      const ordMatch = orderSplit[1].trim().match(/^([a-zA-Z_]+)(?:\s+(ASC|DESC))?/i);
      if (ordMatch) {
        orderField = ordMatch[1].toLowerCase();
        orderDir = (ordMatch[2] || 'ASC').toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
      }
    }

    const orGroups = filterPart
      ? filterPart.split(/\s+OR\s+/i).map((grp) => grp.split(/\s+AND\s+/i))
      : [];

    const chipsSet = new Set<string>();
    const matched = issues.filter((issue) => {
      if (orGroups.length === 0) return true;
      return orGroups.some((andClauses) =>
        andClauses.every((cl) => {
          const res = evaluateJqlClause(issue, cl, ctx);
          if (res.chip) chipsSet.add(res.chip);
          return res.pass;
        })
      );
    });

    if (orderField) {
      chipsSet.add(`ORDER BY ${orderField} ${orderDir}`);
      matched.sort((a, b) => {
        let cmp = 0;
        if (orderField === 'priority') {
          cmp =
            (PRIORITY_RANK[normalizePriorityKey(a.priority)] || 2) -
            (PRIORITY_RANK[normalizePriorityKey(b.priority)] || 2);
        } else if (orderField === 'due' || orderField === 'duedate') {
          cmp =
            new Date(a.due_date || '9999-12-31').getTime() -
            new Date(b.due_date || '9999-12-31').getTime();
        } else if (orderField === 'key') {
          cmp = a.key.localeCompare(b.key, undefined, { numeric: true });
        } else if (orderField === 'status') {
          cmp = normalizeStatusKey(a.status).localeCompare(normalizeStatusKey(b.status));
        } else {
          cmp = a.summary.localeCompare(b.summary);
        }
        return orderDir === 'DESC' ? -cmp : cmp;
      });
    }

    return {
      items: matched,
      mode: 'JQL',
      chips: Array.from(chipsSet),
    };
  }

  // ── 2. Natural Language Mode (Vietnamese & English, 0ms deterministic) ───
  let residual = ` ${stripVi(query)} `;
  const chips: string[] = [];
  const predicates: ((issue: Issue) => boolean)[] = [];

  const consumePhrase = (patterns: RegExp[], onMatch: () => void) => {
    let hit = false;
    for (const pat of patterns) {
      if (pat.test(residual)) {
        hit = true;
        residual = residual.replace(pat, ' ');
      }
    }
    if (hit) onMatch();
  };

  // Issue types
  const wantedTypes = new Set<string>();
  consumePhrase([/\bepics?\b/g], () => wantedTypes.add('EPIC'));
  consumePhrase([/\bstor(y|ies)\b/g], () => wantedTypes.add('STORY'));
  consumePhrase([/\bbugs?\b/g, /\bloi\b/g], () => wantedTypes.add('BUG'));
  consumePhrase([/\btasks?\b/g], () => wantedTypes.add('TASK'));
  if (wantedTypes.size > 0) {
    chips.push(`Loại: ${Array.from(wantedTypes).join(', ')}`);
    predicates.push((i) => wantedTypes.has((i.type || 'TASK').toUpperCase()));
  }

  // Priorities
  const wantedPriorities = new Set<string>();
  consumePhrase(
    [/\bcao nhat\b/g, /\bkhan cap\b/g, /\bhighest\b/g, /\bcritical\b/g, /\burgent\b/g],
    () => wantedPriorities.add('HIGHEST')
  );
  consumePhrase([/\buu tien cao\b/g, /\bquan trong\b/g, /\bhigh priority\b/g, /\bhigh\b/g], () =>
    wantedPriorities.add('HIGH')
  );
  consumePhrase([/\btrung binh\b/g, /\bmedium\b/g], () => wantedPriorities.add('MEDIUM'));
  consumePhrase([/\buu tien thap\b/g, /\bthap\b/g, /\blow\b/g], () => wantedPriorities.add('LOW'));
  if (wantedPriorities.size > 0) {
    chips.push(`Ưu tiên: ${Array.from(wantedPriorities).join(', ')}`);
    predicates.push((i) => wantedPriorities.has(normalizePriorityKey(i.priority)));
  }

  // Statuses
  consumePhrase(
    [
      /\bchua xong\b/g,
      /\bchua hoan thanh\b/g,
      /\bunfinished\b/g,
      /\bincomplete\b/g,
      /\bnot done\b/g,
    ],
    () => {
      chips.push('Trạng thái != DONE');
      predicates.push((i) => normalizeStatusKey(i.status) !== 'DONE');
    }
  );
  consumePhrase([/\bda xong\b/g, /\bhoan thanh\b/g, /\bcompleted\b/g, /\bdone\b/g], () => {
    chips.push('Trạng thái: DONE');
    predicates.push((i) => normalizeStatusKey(i.status) === 'DONE');
  });
  consumePhrase(
    [/\bdang lam\b/g, /\bdang thuc hien\b/g, /\bin progress\b/g, /\binprogress\b/g],
    () => {
      chips.push('Trạng thái: IN PROGRESS');
      predicates.push((i) => normalizeStatusKey(i.status) === 'IN_PROGRESS');
    }
  );
  consumePhrase([/\bcho duyet\b/g, /\bdang review\b/g, /\bin review\b/g, /\breview\b/g], () => {
    chips.push('Trạng thái: REVIEW');
    predicates.push((i) => normalizeStatusKey(i.status) === 'IN_REVIEW');
  });
  consumePhrase([/\bchua lam\b/g, /\bcan lam\b/g, /\bto do\b/g, /\btodo\b/g], () => {
    chips.push('Trạng thái: TO DO');
    predicates.push((i) => normalizeStatusKey(i.status) === 'TODO');
  });

  // Assignee / Ownership
  consumePhrase(
    [/\bcua toi\b/g, /\bgiao cho toi\b/g, /\btoi lam\b/g, /\bassigned to me\b/g, /\bmy\b/g],
    () => {
      chips.push('Người làm: Tôi');
      predicates.push((i) => Boolean(ctx.currentUserId && i.assignee_id === ctx.currentUserId));
    }
  );
  consumePhrase([/\bchua giao\b/g, /\bchua phan cong\b/g, /\bunassigned\b/g], () => {
    chips.push('Chưa phân công');
    predicates.push((i) => !i.assignee_id);
  });

  // Overdue / Backlog
  consumePhrase([/\bqua han\b/g, /\btre han\b/g, /\boverdue\b/g], () => {
    chips.push('Quá hạn');
    const todayTs = new Date().setHours(0, 0, 0, 0);
    predicates.push(
      (i) =>
        Boolean(i.due_date) &&
        new Date(i.due_date!).getTime() < todayTs &&
        normalizeStatusKey(i.status) !== 'DONE'
    );
  });
  consumePhrase([/\btrong backlog\b/g, /\bbacklog\b/g], () => {
    chips.push('Backlog');
    predicates.push((i) => !i.sprint_id);
  });

  // Named member detection (e.g. "cua Khoa")
  if (ctx.members && ctx.members.length > 0) {
    for (const mem of ctx.members) {
      if (!mem.full_name) continue;
      const fullNorm = stripVi(mem.full_name).trim();
      if (fullNorm.length >= 3 && residual.includes(` ${fullNorm} `)) {
        residual = residual.split(` ${fullNorm} `).join(' ');
        chips.push(`Người làm: ${mem.full_name}`);
        predicates.push((i) => i.assignee_id === mem.user_id);
      }
    }
  }

  // Strip common Vietnamese/English filler words before checking residual keyword search
  const FILLER_WORDS = new Set([
    'cac',
    'nhung',
    'cong',
    'viec',
    'nhiem',
    'vu',
    'item',
    'items',
    'work',
    'tim',
    'loc',
    'xem',
    'hien',
    'thi',
    'tat',
    'ca',
    'va',
    'hoac',
    'cua',
    'cho',
    'trong',
    'all',
    'show',
    'find',
    'filter',
    'with',
    'and',
    'the',
    'uu',
    'tien',
  ]);

  const leftoverTokens = residual
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && !FILLER_WORDS.has(t));

  if (leftoverTokens.length > 0) {
    const phrase = leftoverTokens.join(' ');
    chips.push(`Từ khóa: "${phrase}"`);
    predicates.push((i) => {
      const hay = stripVi(`${i.key} ${i.summary} ${i.description || ''}`);
      return leftoverTokens.every((tok) => hay.includes(tok));
    });
  }

  const matched =
    predicates.length === 0
      ? issues
      : issues.filter((issue) => predicates.every((fn) => fn(issue)));

  return {
    items: matched,
    mode: 'NL',
    chips,
  };
}
