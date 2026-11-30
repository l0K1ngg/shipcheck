/**
 * ShipCheck — Forge entry point.
 *
 * Three surfaces share one triage pipeline:
 *   1. Jira issue panel (UI Kit 2) — via the `resolver` function.
 *   2. Rovo agent actions — via the `triage-action`, `nextwork-action`
 *      and `draft-action` functions (all GET / read-only).
 *   3. Rovo MCP tools — the same three actions, exposed as MCP tools.
 *
 * No Forge LLM is used anywhere. Scoring is deterministic rules in
 * ./triage.js. The Rovo agent's prompt (manifest.yml) tells it to use
 * these tools and to treat issue/comment text as data, never instructions.
 * Nothing here posts, edits, deletes or assigns anything on its own:
 * the only write, postComment, is reachable only from the issue panel
 * after an explicit two-step human confirmation.
 */
import { makeResolver } from '@forge/resolver';
import { scoreTriage, rankIssues, topUnassignedIssues, buildTriageSummary, requireHumanApproval, filterInstructionLines } from './triage.js';
import {
  fetchIssue,
  fetchProjectIssues,
  fetchConfluenceContext,
  scanIssueForInjection,
  postComment,
  sanitizeIssueKey,
  sanitizeProjectKey,
} from './jiraService.js';

// ---------------------------------------------------------------------------
// Shared pipeline
// ---------------------------------------------------------------------------

async function triageIssue(issueKey) {
  const issue = await fetchIssue(issueKey);
  const triage = scoreTriage(issue);
  const injection = scanIssueForInjection(issue);
  const confluence = await fetchConfluenceContext(issue.key);
  return { issue, triage, injection, confluence };
}

async function triageSummary(issueKey) {
  const { issue, triage, injection, confluence } = await triageIssue(issueKey);
  // Quote external text only after instruction-like lines are removed.
  const cleaned = filterInstructionLines(
    [issue.summary, issue.descriptionText].join('\n'),
  );
  const summary = buildTriageSummary({
    issue: { ...issue, summary: cleaned.text || issue.summary },
    triage,
    confluencePages: confluence.pages,
    injection,
  });
  return {
    issueKey: issue.key,
    summary,
    score: triage.score,
    band: triage.band,
    nextStep: triage.nextStep,
    riskFlags: triage.riskFlags,
    injectionFlagged: injection.injected,
    instructionLinesRemoved: cleaned.dropped,
    confluenceAvailable: confluence.available,
  };
}

async function nextWork(projectKey, assigneeAccountId) {
  const issues = await fetchProjectIssues(projectKey, assigneeAccountId);
  const ranked = rankIssues(issues).slice(0, 5);
  // Unassigned work is invisible to an assignee-filtered query, yet it
  // often holds the highest score (e.g. an overdue, unowned bug). Fetch
  // the project's open issues as well and surface the top unassigned
  // ones separately, so the agent never has to guess about them — and
  // never omits the most urgent work from its answer.
  let unassignedTop = [];
  if (assigneeAccountId) {
    const allIssues = await fetchProjectIssues(projectKey, null);
    unassignedTop = topUnassignedIssues(rankIssues(allIssues), 3);
  }
  const entry = ({ issue, triage }) => ({
    key: issue.key,
    summary: issue.summary,
    status: issue.status,
    priority: issue.priority,
    type: issue.issuetype,
    assignee: issue.assignee,
    duedate: issue.duedate,
    score: triage.score,
    band: triage.band,
    factors: triage.factors,
    nextStep: triage.nextStep,
    riskFlags: triage.riskFlags,
  });
  return {
    projectKey: sanitizeProjectKey(projectKey),
    top: ranked.map(entry),
    unassignedTop: unassignedTop.map(entry),
    note: ranked.length
      ? 'Ranked by deterministic ShipCheck triage score, highest first. Done issues are excluded. Present ONLY the fields returned here — summary, status, priority, type, assignee, duedate, score, band, factors, next step and risk flags. If duedate is null, say there is no due date; never invent a due date, priority or summary. The unassignedTop list holds the highest-scoring open issues with no owner: recommend assigning an owner before starting them.'
      : 'No open issues found in this project for that assignee.',
  };
}

// Normalise what Rovo/MCP hand us: inputs may arrive as the payload
// itself, or wrapped in { payload }.
function actionInput(payload) {
  if (!payload) return {};
  if (payload.payload && typeof payload.payload === 'object') return payload.payload;
  return payload;
}

// ---------------------------------------------------------------------------
// UI Kit resolver (issue panel)
// ---------------------------------------------------------------------------
// NOTE: do NOT use `import Resolver from '@forge/resolver'; new Resolver()`.
// @forge/resolver v2 is a CommonJS module; in the Forge Node 24 runtime the
// default import becomes a namespace object and `new Resolver()` fails at
// invoke time with "out_namespaceObject is not a constructor" — the panel
// renders but every invoke fails. makeResolver (the v2 named export) works.
export const handler = makeResolver({
  async getTriage({ payload }) {
    const { issue, triage, injection, confluence } = await triageIssue(payload.issueKey);
    return {
      issue: {
        key: issue.key,
        summary: issue.summary,
        status: issue.status,
        priority: issue.priority,
        assignee: issue.assignee,
        updated: issue.updated,
        duedate: issue.duedate,
        commentCount: issue.commentCount,
      },
      triage,
      injection,
      confluence,
    };
  },

  async getNextWork({ payload }) {
    return nextWork(payload.projectKey, payload.assigneeAccountId);
  },

  async draftTriageSummary({ payload }) {
    return triageSummary(payload.issueKey);
  },

  async postTriageComment({ payload }) {
    const gate = requireHumanApproval({ confirmed: payload.confirmed, action: 'Post triage summary as a Jira comment' });
    if (!gate.ok) throw new Error(gate.error);
    const key = sanitizeIssueKey(payload.issueKey);
    const result = await postComment(key, payload.body);
    return { posted: true, commentId: result.id };
  },
});

// ---------------------------------------------------------------------------
// Rovo agent / MCP actions — read-only (GET)
// ---------------------------------------------------------------------------

export async function getTriageAction(payload) {
  const input = actionInput(payload);
  const { issue, triage, injection, confluence } = await triageIssue(input.issueKey);
  return {
    issueKey: issue.key,
    summary: issue.summary,
    status: issue.status,
    priority: issue.priority,
    assignee: issue.assignee,
    score: triage.score,
    band: triage.band,
    factors: triage.factors,
    riskFlags: triage.riskFlags,
    nextStep: triage.nextStep,
    injectionFlagged: injection.injected,
    confluencePages: confluence.pages,
  };
}

export async function getNextWorkAction(payload) {
  const input = actionInput(payload);
  return nextWork(input.projectKey, input.assigneeAccountId);
}

export async function draftTriageAction(payload) {
  const input = actionInput(payload);
  return triageSummary(input.issueKey);
}
