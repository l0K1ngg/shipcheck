# ShipCheck — Codegeist 2026 submission checklist

**Deadline: 22 Dec 2026, 12:00 PM PT** — https://codegeist2026.devpost.com/
**Category: Apps for Software Teams**
**Bonus targets: Best Rovo / Assignable agents · Best app with Atlassian MCP**

Everything in this repo is built. Nothing has been deployed, published
or submitted — the steps below are the only things Li still needs to do
personally, because they need Li's Atlassian account, Li's browser, and
Li's name on the submission. Do them in order; allow a full afternoon
for the first deploy, and do NOT leave the video to the last day.

## 1. Accounts (Li, ~30 min)

- [ ] Create a free Atlassian account if you do not have one
      (https://id.atlassian.com/).
- [ ] Create a free Atlassian Cloud developer site with Jira (and
      Confluence if you want the Confluence-context demo):
      https://developer.atlassian.com/platform/forge/getting-started/
      — a developer site is free; do not pay for a plan for this.
- [ ] Create a Devpost account if you do not have one, and join
      Codegeist 2026 at https://codegeist2026.devpost.com/.

## 2. Get the app running (Li, ~1–2 hours the first time)

From `~/workspace/codegeist-2026/shipcheck/`:

- [ ] Install Node.js 22+ and the Forge CLI:
      `npm install -g @forge/cli@16`
- [ ] `forge login` (opens a browser; sign in with YOUR Atlassian account).
- [ ] `npm install`
- [ ] `npm test` — all tests must pass before you deploy.
- [ ] `forge register` — this replaces the placeholder app id in
      `manifest.yml` (`00000000-0000-0000-0000-000000000000`) with the
      real id. Check the file afterwards; do not submit with the
      placeholder id.
- [ ] `forge deploy`
- [ ] `forge install` — pick your developer site, accept the scopes:
      `read:jira-work`, `write:jira-work`,
      `read:confluence-content.summary`, `search:confluence`.
- [ ] If `forge lint` / `forge deploy` reports a problem, fix it in the
      repo first — do not work around it by editing the deployed app
      in the Atlassian UI, or the repo and the submission will drift.
- [ ] Seed the demo issues from DEMO_SCRIPT.md (PROJ-101/102/103/104)
      and one Confluence page mentioning PROJ-101.
- [ ] Open a Jira issue, run ShipCheck triage, draft a summary, and
      post it (two clicks). Open Rovo Chat and ask
      *"What should I work on next?"* — confirm both work before
      you record anything.

## 3. Installation link for the judges (Li)

Devpost requires an installation link judges can test with.

- [ ] In the Atlassian developer console / Forge, create a
      **distribution / installation link** for the deployed app
      (direct distribution link for your developer site — see the
      Forge "distribute your app" docs). Test the link in a private
      browser window: it must let a judge install / open the app
      without your login.
- [ ] Paste that link into the Devpost form. Do NOT paste a link to
      your personal developer site's admin pages, and do NOT share
      your Atlassian password or API tokens anywhere in the submission.

## 4. Demo video (Li, ~1 hour)

- [ ] Follow `DEMO_SCRIPT.md` exactly — public YouTube video,
      **under 5 minutes**, showing the real running app.
- [ ] Upload to YouTube as **Public** (not Unlisted — judges must be
      able to open it from the Devpost form without signing in).
- [ ] Paste the YouTube URL into the Devpost form.

## 5. Devpost form (Li)

- [ ] **Category:** Apps for Software Teams.
- [ ] **Bonus prizes to claim:** Best Rovo / Assignable agents;
      Best app with Atlassian MCP. (Do NOT claim Teamwork Graph or
      Marketplace bonuses — this entry does not target them.)
- [ ] **How it meets the tech requirement:** state, in your own words,
      that ShipCheck is built on Atlassian Forge, integrates Jira
      (issue panel, REST API), Confluence (context search) and Rovo
      (a `rovo:agent` and a `rovo:mcp` server exposing the same three
      read-only actions), and uses no Forge LLM and no paid LLM key —
      scoring is deterministic rules in `src/triage.js`.
- [ ] **Installation link:** from step 3.
- [ ] **Demo video:** YouTube URL from step 4.
- [ ] **Code / repo:** upload or link this `shipcheck/` directory.
      If you put it on GitHub, make the repo public so judges can read it.
- [ ] Read the whole form once before submitting. Submit **before
      22 Dec 2026, 12:00 PM PT** — allow at least a day of buffer;
      Devpost will not accept late submissions.

## 6. After submitting (Li)

- [ ] Keep the developer site and the app installed until judging is
      finished — if you uninstall it, the judges' installation link
      stops working.
- [ ] If you redeploy after **5 Jan 2027**, add `app.rovo` metadata
      for the `rovo:mcp` module first (Atlassian requirement from that
      date). This does not affect the 22 Dec 2026 submission.

## What was deliberately NOT done (so you know)

- No Atlassian, Devpost, GitHub or YouTube account was created.
- Nothing was deployed, installed, published or submitted.
- No money was spent. No LLM key or paid service is used by the app.
- The app id in `manifest.yml` is a placeholder until `forge register`.
