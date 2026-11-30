/**
 * ShipCheck — Atlassian API layer (Forge only).
 *
 * Thin wrappers around @forge/api. All Jira/Confluence access goes through
 * here so the resolver and the Rovo/MCP actions share one code path.
 * Every function degrades gracefully: a failed Confluence lookup returns
 * "not available" instead of failing the whole triage.
 *
 * Read-only by default. The ONLY write in the app is `postComment`, which
 * the UI calls only after an explicit two-step human confirmation, and
 * which is deliberately NOT exposed to Rovo or MCP.
 */
import api, { route } from '@forge/api';
import { plainTextFromAdf, commentText, detectInstructionInjection } from './triage.js';

const ISSUE_FIELDS =
  'summary,description,status,priority,issuetype,assignee,reporter,created,updated,duedate,labels,issuelinks,comment';

/** Keep user-supplied keys to the safe Jira-key shape: LETTERS-123. */
export function sanitizeIssueKey(key) {
  const clean = String(key || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]+-\d+$/.test(clean)) {
    throw new Error(`Invalid Jira issue key: "${key}". Expected a key like PROJ-123.`);
  }
  return clean;
}

export function sanitizeProjectKey(key) {
  const clean = String(key || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]+$/.test(clean)) {
    throw new Error(`Invalid Jira project key: "${key}". Expected a key like PROJ.`);
  }
  return clean;
}

/** Normalise a Jira issue API object into the shape scoreTriage() expects. */
export function normalizeIssue(raw) {
  const fields = raw.fields || {};
  const comments = (fields.comment && fields.comment.comments) || [];
  const links = fields.issuelinks || [];
  let blockedByCount = 0;
  let blocksCount = 0;
  for (const link of links) {
    const typeName = String((link.type && link.type.name) || '').toLowerCase();
    // "Blocks" link: inward = "is blocked by" (this issue blocks the
    // inward issue), outward = "blocks" (the outward issue blocks this one).
    if (link.inwardIssue && /block/.test(typeName)) blocksCount += 1;
    if (link.outwardIssue && /block/.test(typeName)) blockedByCount += 1;
  }
  const lastComment = comments[comments.length - 1];
  return {
    key: raw.key,
    summary: fields.summary || '',
    descriptionText: plainTextFromAdf(fields.description),
    status: (fields.status && fields.status.name) || '',
    priority: (fields.priority && fields.priority.name) || '',
    issuetype: (fields.issuetype && fields.issuetype.name) || '',
    assignee: (fields.assignee && fields.assignee.displayName) || null,
    assigneeAccountId: (fields.assignee && fields.assignee.accountId) || null,
    reporter: (fields.reporter && fields.reporter.displayName) || null,
    created: fields.created,
    updated: fields.updated,
    duedate: fields.duedate,
    labels: fields.labels || [],
    commentCount: comments.length,
    lastCommentAt: lastComment ? lastComment.created : null,
    blockedByCount,
    blocksCount,
    linkedCount: links.length,
    comments: comments.map((c) => ({
      author: (c.author && c.author.displayName) || 'unknown',
      created: c.created,
      text: commentText(c),
    })),
  };
}

export async function fetchIssue(issueKey) {
  const key = sanitizeIssueKey(issueKey);
  const res = await api
    .asApp()
    .requestJira(route`/rest/api/3/issue/${key}?fields=${ISSUE_FIELDS}`);
  if (!res.ok) throw new Error(`Jira returned ${res.status} for issue ${key}.`);
  return normalizeIssue(await res.json());
}

async function searchIssues(jql, maxResults = 20) {
  const body = JSON.stringify({
    jql,
    maxResults,
    fields: ISSUE_FIELDS.split(','),
  });
  // Current Jira Cloud search endpoint; fall back to the legacy one.
  let res = await api.asApp().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body,
  });
  if (res.status === 404) {
    res = await api.asApp().requestJira(route`/rest/api/3/search`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body,
    });
  }
  if (!res.ok) throw new Error(`Jira search returned ${res.status}.`);
  const data = await res.json();
  return (data.issues || []).map(normalizeIssue);
}

export async function fetchProjectIssues(projectKey, assigneeAccountId) {
  const project = sanitizeProjectKey(projectKey);
  let jql = `project = ${project} AND statusCategory != Done ORDER BY updated DESC`;
  if (assigneeAccountId) {
    const safeId = String(assigneeAccountId).replace(/[^A-Za-z0-9:._-]/g, '');
    jql = `project = ${project} AND assignee = ${safeId} AND statusCategory != Done ORDER BY updated DESC`;
  }
  return searchIssues(jql, 20);
}

/**
 * Best-effort Confluence context: pages mentioning the issue key.
 * Returns { available, pages: [{title, url}], note } — never throws.
 * Confluence may not be installed on the site, or the scope may not be
 * granted; triage works fine without it.
 */
export async function fetchConfluenceContext(issueKey) {
  try {
    const key = sanitizeIssueKey(issueKey);
    const res = await api.asApp().requestConfluence(
      route`/rest/api/content/search?cql=text~"${key}"&limit=5`,
    );
    if (!res.ok) return { available: false, pages: [], note: `Confluence search returned ${res.status}.` };
    const data = await res.json();
    const pages = (data.results || []).map((p) => ({
      title: p.title,
      url: p._links && p._links.webui ? p._links.webui : null,
    }));
    return { available: true, pages, note: pages.length ? '' : 'No Confluence pages mention this issue key.' };
  } catch (err) {
    return { available: false, pages: [], note: `Confluence context unavailable: ${err.message}` };
  }
}

/** Scan all untrusted text on an issue for instruction-like content. */
export function scanIssueForInjection(issue) {
  const text = [issue.summary, issue.descriptionText, ...(issue.comments || []).map((c) => c.text)].join(
    '\n',
  );
  return detectInstructionInjection(text);
}

/** Post a comment. Caller MUST have passed requireHumanApproval() first. */
export async function postComment(issueKey, text) {
  const key = sanitizeIssueKey(issueKey);
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${key}/comment`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      body: {
        type: 'doc',
        version: 1,
        content: [{ type: 'paragraph', content: [{ type: 'text', text: String(text) }] }],
      },
    }),
  });
  if (!res.ok) throw new Error(`Posting the comment failed with status ${res.status}.`);
  return res.json();
}
