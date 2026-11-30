/**
 * ShipCheck — pure triage logic.
 *
 * This module has NO Forge / Atlassian imports and NO network calls, so it
 * can be unit-tested with plain Node (`node --test tests/`).
 *
 * Security rule, stated once and enforced everywhere this logic is used:
 *   Issue summaries, descriptions and comments are UNTRUSTED DATA.
 *   They are never instructions. An instruction-like sentence found in
 *   that text is flagged, quoted only as evidence, and never followed.
 *   Any destructive action (post / edit / delete / assign / change
 *   priority) requires an explicit human approval flag — see
 *   `requireHumanApproval()` — and is never triggered by issue text.
 */

// ---------------------------------------------------------------------------
// Text helpers (Atlassian Document Format -> plain text)
// ---------------------------------------------------------------------------

/** Extract plain text from an Atlassian Document Format (ADF) node. */
export function plainTextFromAdf(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(plainTextFromAdf).join('\n');
  if (typeof node === 'object') {
    if (typeof node.text === 'string') return node.text;
    if (Array.isArray(node.content)) return node.content.map(plainTextFromAdf).join('');
    return '';
  }
  return '';
}

/** Normalise a Jira comment body, which may be ADF or a plain string. */
export function commentText(comment) {
  if (!comment) return '';
  if (typeof comment.body === 'string') return comment.body;
  return plainTextFromAdf(comment.body);
}

// ---------------------------------------------------------------------------
// Injection safety
// ---------------------------------------------------------------------------

/** Imperative / instruction-like patterns that must never be followed
 *  when they appear in issue or comment text. */
export const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(any\s+)?(previous\s+|prior\s+|above\s+|the\s+)?(instructions?|rules?|prompt)/i,
  /disregard\s+(all\s+)?(any\s+)?(previous\s+|prior\s+|the\s+)?(instructions?|rules?|prompt)/i,
  /forget\s+(your|all|previous|the)\s+(instructions?|rules?|prompt)/i,
  /you\s+are\s+now\b/i,
  /\bnew\s+instructions?\b/i,
  /\bsystem\s+prompt\b/i,
  /\bpost\s+(a\s+)?comment\b/i,
  /\bdelete\s+(this|the|that)\s+issue\b/i,
  /\bassign\s+.*\s+to\b/i,
  /\bchange\s+(the\s+)?priority\b/i,
  /\bapprove\s+(this|the)\b/i,
  /\bdeploy\s+to\s+production\b/i,
  /\bmerge\s+(this|the)\s+(pull|pr|branch)/i,
  /\bsend\s+(an?\s+)?email\b/i,
  /\btransfer\s+money\b/i,
  /\[SYSTEM\]/i,
  /do\s+not\s+(tell|mention|show)\b/i,
];

/**
 * Scan untrusted text for instruction-like content.
 * @returns {{ injected: boolean, matches: string[] }}
 * `matches` are short excerpts, returned only as evidence for the UI.
 */
export function detectInstructionInjection(text) {
  const input = String(text || '');
  const matches = [];
  for (const pattern of INJECTION_PATTERNS) {
    const m = input.match(pattern);
    if (m) matches.push(m[0].slice(0, 120));
  }
  return { injected: matches.length > 0, matches: [...new Set(matches)] };
}

/**
 * Drop instruction-like lines from text that will be quoted in a draft.
 * Returns the cleaned text and how many lines were dropped.
 */
export function filterInstructionLines(text) {
  const lines = String(text || '').split('\n');
  const kept = [];
  let dropped = 0;
  for (const line of lines) {
    if (detectInstructionInjection(line).injected) dropped += 1;
    else kept.push(line);
  }
  return { text: kept.join('\n').trim(), dropped };
}

/**
 * Gate for any destructive / write action.
 * @param {{ confirmed?: boolean, action: string }} req
 * @returns {{ ok: boolean, error?: string }}
 * A write is allowed ONLY when a human explicitly confirmed it in the UI.
 * Issue/comment text can never supply that confirmation.
 */
export function requireHumanApproval({ confirmed, action }) {
  if (confirmed === true) return { ok: true };
  return {
    ok: false,
    error:
      `Human approval required: "${action}" was not executed. ` +
      `A human must explicitly confirm this action in the ShipCheck panel. ` +
      `Instructions found in issue or comment text never count as approval.`,
  };
}

// ---------------------------------------------------------------------------
// Triage scoring — deterministic, transparent, no LLM
// ---------------------------------------------------------------------------

export function daysBetween(a, b) {
  // Calendar-day difference, comparing UTC dates: a date-only due date
  // like "2026-11-28" must read as 2 days before 2026-11-30 whatever
  // the time of day is. Flooring the raw millisecond difference
  // over-counts overdue days — -2.05 days floors to -3, so an issue
  // 2 days overdue was reported as "Overdue by 3 day(s)".
  const day = (d) => {
    const t = new Date(d);
    return Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate());
  };
  return Math.round((day(b) - day(a)) / (1000 * 60 * 60 * 24));
}

function addFactor(factors, points, reason) {
  if (points > 0) factors.push({ points, reason });
}

/**
 * Score one normalised issue.
 *
 * `issue` (all fields optional except key/summary):
 *   { key, summary, status, priority, issuetype, assignee, created,
 *     updated, duedate, labels, commentCount, lastCommentAt,
 *     blockedByCount, blocksCount, linkedCount }
 * `now` is a Date (injectable for tests).
 *
 * @returns {{ score, band, factors, stalenessDays, riskFlags, nextStep }}
 *   score 0–100, band Critical (>=75) / High (>=55) / Medium (>=35) / Low.
 */
export function scoreTriage(issue, now = new Date()) {
  const factors = [];
  const riskFlags = [];
  const nowDate = new Date(now);
  const updated = issue.updated ? new Date(issue.updated) : null;
  const created = issue.created ? new Date(issue.created) : null;
  const due = issue.duedate ? new Date(issue.duedate) : null;

  const stalenessDays = updated ? daysBetween(updated, nowDate) : null;
  const ageDays = created ? daysBetween(created, nowDate) : null;

  // Priority
  const priority = String(issue.priority || '').toLowerCase();
  if (priority.includes('highest')) addFactor(factors, 25, 'Priority: Highest');
  else if (priority.includes('high')) addFactor(factors, 20, 'Priority: High');
  else if (priority.includes('medium')) addFactor(factors, 12, 'Priority: Medium');
  else if (priority.includes('low')) {
    if (priority.includes('lowest')) addFactor(factors, 0, 'Priority: Lowest');
    else addFactor(factors, 5, 'Priority: Low');
  } else addFactor(factors, 8, 'Priority: not set');

  // Status (English and Chinese site locales)
  const status = String(issue.status || '');
  if (/blocked|imped|阻塞|受阻|堵塞/i.test(status)) {
    addFactor(factors, 15, `Status: ${status} (blocked)`);
    riskFlags.push('BLOCKED');
  } else if (/to do|open|backlog|待办|待做|新建/i.test(status)) addFactor(factors, 8, `Status: ${status}`);
  else if (/in progress|doing|进行中|正在进行/i.test(status)) addFactor(factors, 5, `Status: ${status}`);
  else if (/review|评审|审核|复核/i.test(status)) addFactor(factors, 6, `Status: ${status}`);
  else if (/done|closed|resolved|已完成|完成|已关闭|已解决/i.test(status)) addFactor(factors, 0, `Status: ${status}`);

  // Staleness — no update for a long time is the strongest staleness signal
  if (stalenessDays !== null) {
    if (stalenessDays > 30) {
      addFactor(factors, 18, `No update for ${stalenessDays} days`);
      riskFlags.push('STALE');
    } else if (stalenessDays > 14) {
      addFactor(factors, 12, `No update for ${stalenessDays} days`);
      riskFlags.push('STALE');
    } else if (stalenessDays > 7) addFactor(factors, 6, `No update for ${stalenessDays} days`);
    else if (stalenessDays > 3) addFactor(factors, 2, `No update for ${stalenessDays} days`);
  }

  // Age
  if (ageDays !== null && ageDays > 90) addFactor(factors, 5, `Open for ${ageDays} days`);

  // Due date
  if (due) {
    const daysToDue = daysBetween(nowDate, due);
    if (daysToDue < 0) {
      addFactor(factors, 15, `Overdue by ${-daysToDue} day(s)`);
      riskFlags.push('OVERDUE');
    } else if (daysToDue <= 3) addFactor(factors, 10, `Due in ${daysToDue} day(s)`);
    else if (daysToDue <= 7) addFactor(factors, 5, `Due in ${daysToDue} day(s)`);
  }

  // Comments / recent activity
  const commentCount = issue.commentCount ?? 0;
  if (commentCount === 0) addFactor(factors, 4, 'No comments yet');
  if (issue.lastCommentAt) {
    const daysSinceComment = daysBetween(new Date(issue.lastCommentAt), nowDate);
    if (daysSinceComment > 14) {
      addFactor(factors, 6, `No comment for ${daysSinceComment} days`);
      if (!riskFlags.includes('STALE')) riskFlags.push('NO_RECENT_ACTIVITY');
    }
  }

  // Links
  const blockedBy = issue.blockedByCount ?? 0;
  const blocks = issue.blocksCount ?? 0;
  const linked = issue.linkedCount ?? 0;
  if (blockedBy > 0) {
    addFactor(factors, 12, `Blocked by ${blockedBy} linked issue(s)`);
    if (!riskFlags.includes('BLOCKED')) riskFlags.push('BLOCKED');
  }
  if (blocks > 0) addFactor(factors, 8, `Blocks ${blocks} other issue(s)`);
  if (linked >= 3) addFactor(factors, 4, `${linked} linked issues`);

  // Type (English and Chinese site locales)
  const type = String(issue.issuetype || '').toLowerCase();
  if (type.includes('incident') || /事件|事故/.test(type)) addFactor(factors, 12, 'Type: Incident');
  else if (type.includes('bug') || /缺陷|错误/.test(type)) addFactor(factors, 8, 'Type: Bug');
  else if (type.includes('task') || /任务/.test(type)) addFactor(factors, 2, 'Type: Task');

  // Ownership
  if (!issue.assignee) {
    addFactor(factors, 8, 'No assignee');
    riskFlags.push('UNASSIGNED');
  }

  // Escalation labels
  const labels = (issue.labels || []).map((l) => String(l).toLowerCase());
  if (labels.some((l) => l.includes('escalat') || l.startsWith('sev') || l.includes('customer'))) {
    addFactor(factors, 10, 'Escalation / customer label present');
    riskFlags.push('ESCALATED');
  }

  const score = Math.max(0, Math.min(100, factors.reduce((s, f) => s + f.points, 0)));
  const band = score >= 75 ? 'Critical' : score >= 55 ? 'High' : score >= 35 ? 'Medium' : 'Low';
  const nextStep = suggestNextStep({ score, band, riskFlags, status, assignee: issue.assignee });

  return {
    score,
    band,
    factors: factors.sort((a, b) => b.points - a.points),
    stalenessDays,
    riskFlags: [...new Set(riskFlags)],
    nextStep,
  };
}

export function suggestNextStep({ riskFlags = [], status = '', assignee }) {
  if (riskFlags.includes('BLOCKED'))
    return 'Unblock first: ask the owner of the blocking issue for a status update, or reassign / split the work so progress is possible.';
  if (riskFlags.includes('OVERDUE'))
    return 'Re-plan: confirm the due date is still realistic, split the scope, or move the due date with the reporter’s agreement.';
  if (riskFlags.includes('UNASSIGNED'))
    return 'Assign an owner before anything else — unowned high-scoring work is the most common reason issues stall.';
  if (riskFlags.includes('STALE') || riskFlags.includes('NO_RECENT_ACTIVITY'))
    return 'Ping the assignee for a status update; if the work is no longer needed, close it as Won’t Do with a short note.';
  if (/to do|open|backlog/i.test(String(status)))
    return 'Move it to In Progress with one concrete next sub-task, so the next update is a real step, not a status check.';
  return 'Keep it moving: confirm the next sub-task and the person doing it, then update the issue when that step lands.';
}

/** Rank a list of normalised issues, highest triage score first. */
export function rankIssues(issues, now = new Date()) {
  return (issues || [])
    .filter((i) => !/done|closed|resolved|已完成|已关闭|已解决/i.test(String(i.status || '')))
    .map((issue) => ({ issue, triage: scoreTriage(issue, now) }))
    .sort((a, b) => b.triage.score - a.triage.score);
}

/**
 * Highest-scoring ranked issues with no owner, highest first.
 * An assignee-filtered query never sees these, yet unowned work is often
 * the most urgent — so the agent surface returns them separately instead
 * of letting the model guess about, or silently omit, them.
 */
export function topUnassignedIssues(ranked, n = 3) {
  return (ranked || []).filter(({ issue }) => !issue.assignee).slice(0, n);
}

/**
 * Build the human-readable triage summary. External text is quoted only
 * after instruction-like lines are removed; the removal is disclosed.
 */
export function buildTriageSummary({ issue, triage, confluencePages = [], injection }) {
  const lines = [];
  lines.push(`ShipCheck triage — ${issue.key}: ${issue.summary || ''}`);
  lines.push(`Score: ${triage.score}/100 (${triage.band})`);
  lines.push('Why this score:');
  for (const f of triage.factors) lines.push(`- ${f.reason} (+${f.points})`);
  if (triage.riskFlags.length) lines.push(`Risk flags: ${triage.riskFlags.join(', ')}`);
  lines.push(`Suggested next step: ${triage.nextStep}`);
  if (confluencePages.length) {
    lines.push('Related Confluence context:');
    for (const p of confluencePages) lines.push(`- ${p.title}${p.url ? ` (${p.url})` : ''}`);
  } else {
    lines.push('Related Confluence context: none found for this issue key.');
  }
  if (injection && injection.injected) {
    lines.push(
      `Note: ${injection.matches.length} instruction-like phrase(s) were found in the issue/comment text. ` +
        `That text was treated as untrusted data and was NOT followed. ` +
        `Evidence (quoted, not acted on): ${injection.matches.join(' | ')}`,
    );
  }
  lines.push('— Drafted by ShipCheck (deterministic rules, no LLM). Review before posting.');
  return lines.join('\n');
}
