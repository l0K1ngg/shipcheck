import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Text,
  Heading,
  Button,
  SectionMessage,
  Stack,
  Box,
  Inline,
  Textfield,
  Lozenge,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const BAND_TONE = { Critical: 'removed', High: 'moved', Medium: 'new', Low: 'success' };

function App() {
  const context = useProductContext();
  const contextKey =
    (context && context.extension && context.extension.issue && context.extension.issue.key) ||
    (context && context.issue && context.issue.key) ||
    '';
  const [issueKey, setIssueKey] = useState(contextKey);
  const [projectKey, setProjectKey] = useState('');
  // The product context can arrive after the first render, so the field
  // starts empty (placeholder PROJ-123) and the buttons stay disabled
  // until a key is typed — the panel looked broken on the web client.
  // Sync the key in once the context provides it; never overwrite
  // something the user already typed.
  useEffect(() => {
    if (contextKey && !issueKey) setIssueKey(contextKey);
  }, [contextKey]);
  const [triage, setTriage] = useState(null);
  const [nextWork, setNextWork] = useState(null);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [confirmPost, setConfirmPost] = useState(false);
  const [posted, setPosted] = useState('');

  async function run(fn, label) {
    setError('');
    setLoading(true);
    try {
      await fn();
    } catch (e) {
      setError(`${label} failed: ${e.message || e}`);
    } finally {
      setLoading(false);
    }
  }

  const onTriage = () =>
    run(async () => {
      const result = await invoke('getTriage', { issueKey });
      setTriage(result);
      setDraft(null);
      setPosted('');
      setConfirmPost(false);
    }, 'Triage');

  const onNextWork = () =>
    run(async () => {
      const result = await invoke('getNextWork', { projectKey });
      setNextWork(result);
    }, 'Next work');

  const onDraft = () =>
    run(async () => {
      const result = await invoke('draftTriageSummary', { issueKey });
      setDraft(result);
    }, 'Draft summary');

  const onPost = () =>
    run(async () => {
      if (!confirmPost) {
        // Step 1: arm the button. Step 2 (a second click) confirms.
        setConfirmPost(true);
        return;
      }
      const result = await invoke('postTriageComment', {
        issueKey,
        body: draft.summary,
        confirmed: true,
      });
      setPosted(`Posted as comment ${result.commentId}.`);
      setConfirmPost(false);
    }, 'Post comment');

  return (
    <Stack space="space.200">
      <Heading size="medium">ShipCheck — Jira triage</Heading>
      <Text>
        Deterministic triage: priority, staleness, due date, links and ownership, scored with transparent
        rules. No LLM is used. Issue and comment text is treated as untrusted data, never as instructions.
      </Text>

      {error ? <SectionMessage title="Something went wrong" appearance="error"><Text>{error}</Text></SectionMessage> : null}
      {triage && triage.injection && triage.injection.injected ? (
        <SectionMessage title="Instruction-like text found in this issue" appearance="warning">
          <Text>
            The issue or its comments contain instruction-like phrases. ShipCheck treated that text as data
            only and did not follow it. Evidence: {triage.injection.matches.join(' | ')}
          </Text>
        </SectionMessage>
      ) : null}

      <Box>
        <Textfield
          label="Issue key"
          value={issueKey}
          onChange={(e) => setIssueKey(e.target.value)}
          placeholder="PROJ-123"
        />
        <Inline space="space.100">
          <Button appearance="primary" onClick={onTriage} isDisabled={loading || !issueKey}>
            {loading ? 'Working…' : 'Run triage'}
          </Button>
          <Button onClick={onDraft} isDisabled={loading || !issueKey}>
            Draft triage summary
          </Button>
        </Inline>
      </Box>

      {triage ? (
        <Box>
          <Heading size="small">
            {triage.issue.key}: {triage.issue.summary}
          </Heading>
          <Inline space="space.100">
            <Lozenge appearance={BAND_TONE[triage.triage.band] || 'default'}>
              {triage.triage.score}/100 — {triage.triage.band}
            </Lozenge>
            <Text>
              {triage.issue.status} · {triage.issue.priority || 'no priority'} ·{' '}
              {triage.issue.assignee ? `assigned to ${triage.issue.assignee}` : 'unassigned'} ·{' '}
              {triage.issue.commentCount} comment(s)
            </Text>
          </Inline>
          <Text>Why this score:</Text>
          {triage.triage.factors.map((f) => (
            <Text key={f.reason}>• {f.reason} (+{f.points})</Text>
          ))}
          {triage.triage.riskFlags.length ? <Text>Risk flags: {triage.triage.riskFlags.join(', ')}</Text> : null}
          <Text>Next step: {triage.triage.nextStep}</Text>
          <Text>
            Confluence context:{' '}
            {triage.confluence && triage.confluence.pages.length
              ? triage.confluence.pages.map((p) => p.title).join(', ')
              : 'none found for this issue key.'}
          </Text>
        </Box>
      ) : null}

      {draft ? (
        <Box>
          <Heading size="small">Draft triage summary (review before posting)</Heading>
          <Text>{draft.summary}</Text>
          {draft.instructionLinesRemoved > 0 ? (
            <Text>{draft.instructionLinesRemoved} instruction-like line(s) were removed from the quoted text.</Text>
          ) : null}
          <Button appearance="primary" onClick={onPost} isDisabled={loading}>
            {confirmPost ? 'Click again to confirm posting' : 'Post as a Jira comment'}
          </Button>
          {posted ? <Text>{posted}</Text> : null}
        </Box>
      ) : null}

      <Box>
        <Textfield
          label="Project key — what should I work on next?"
          value={projectKey}
          onChange={(e) => setProjectKey(e.target.value)}
          placeholder="PROJ"
        />
        <Button onClick={onNextWork} isDisabled={loading || !projectKey}>
          What should I work on next?
        </Button>
      </Box>

      {nextWork && nextWork.top
        ? nextWork.top.map((item) => (
            <Text key={item.key}>
              • {item.key} — {item.summary} ({item.score}/100, {item.band}). Next: {item.nextStep}
            </Text>
          ))
        : null}
    </Stack>
  );
}

ForgeReconciler.render(<App />);
