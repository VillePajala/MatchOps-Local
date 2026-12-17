# Nightly audit (roaming bug hunter)

A scheduled agent that reads the code from one **angle** per night and reports
real bugs. It is **report-only**: it never changes code, never pushes, never
comments on PRs, never touches production. Its output is GitHub issues.

Workflow: `.github/workflows/nightly-audit.yml` (23:00 UTC = 01:00/02:00
Helsinki, plus manual runs from the Actions tab).

## How one night works

1. **Prepare** (`audit.mjs prepare`): pick the angle (rotation below), collect
   every finding filed before from issues labelled `audit` (open and closed),
   build the finder prompt.
2. **Find** (agent 1): reads the code with Read/Grep/Glob only and returns at
   most `max_findings` candidates as structured JSON: file:line, failure
   scenario, evidence, severity, lane.
3. **Refute** (agent 2, a separate session, a stronger model): tries to prove
   each candidate wrong. A candidate survives only as `confirmed` **with a
   code-path trace** (`proof`). It may also be judged a duplicate of a known
   finding, or have its severity lowered.
4. **Dedup and file** (`audit.mjs file`): each survivor gets a fingerprint,
   `sha256(angle | file | normalised title)` (12 hex chars), stored in the issue
   body as `<!-- audit-fp:… -->`. A fingerprint seen in any `audit` issue (open
   or closed) is never filed again. Survivors go to:
   - the **weekly digest** issue `Audit digest – week NN (YYYY)` (labels
     `audit`, `digest`), created when missing, at most `digest_max_items`;
   - a **separate issue** for each `critical` finding (labels `audit`,
     `critical`, assigned to the repo owner): this is the "alert at once"
     channel;
   - the **daily report** (below).

Severity: `critical` = data loss or a security hole; everything else `normal`.

## Daily or weekly report

`settings.report` in `angles.yml`:
- `daily` (default, the start-up phase): after every run a new issue
  `Audit report YYYY-MM-DD` (labels `audit`, `report`), **assigned to the repo
  owner**, so GitHub notifies them. It is posted even with 0 findings and lists:
  the angle, what was checked, candidates → verified / refuted / duplicate,
  each surviving finding in one line, and cost/duration. The previous report
  issue is closed automatically. A failed run still posts a report saying so.
- `weekly`: no daily issue. The weekly digest is assigned to the owner when it
  is created, so there is one notification a week (plus critical issues).

## Rotation and angles

Tonight's angle is `angles[dayOfYear % len(angles)]`, the day of year taken in
`settings.timezone`. It is deterministic: re-running the same day gives the
same angle. A manual run can force one: Actions → Nightly Audit → Run workflow
→ `angle`.

**To add an angle:**
1. Write `.github/audit/prompts/<id>.md`: what the project is (two lines), the
   scope (files and failure types to hunt), and a "Do NOT flag" list. The
   generic rules (read-only, max findings, output format, severity) are added
   automatically from `prompts/_finder.md`.
2. Append `{ id, title, prompt }` to `angles` in `angles.yml`. The `id` is part
   of every fingerprint: never rename an angle that has filed findings.
3. Try it once: run the workflow with `angle=<id>` and `test` ticked.

Adding an angle shifts the rotation of the others; that is fine.

**Current angles (MatchOps):** `data-sync`, `security`, `error-handling`.
`sentry-triage` is a TODO in `angles.yml`: it needs a read-only Sentry API token
stored as a GitHub secret first.

## Rejecting a finding (teaches the audit)

- **A critical issue:** close it with the label `audit-rejected`.
- **A digest item:** edit the digest issue and write `rejected` (and a short
  reason) at the very end of the item's line, after the hidden
  `<!-- audit-fp:… -->` marker.

A rejected fingerprint is never filed again, and the finder sees it in its
"known findings (do not re-raise)" list, so it also avoids rewordings of the
same point. To accept an item, tick it, fix it, or turn it into its own issue.

**Precision:** once a month, count accepted ÷ filed per angle. An angle under
about 30 % for a month is retuned (its prompt's "Do NOT flag" list) or dropped.

## Cost and limits

- One run = two Claude Code sessions. Limits from `angles.yml`:
  `max_turns` and `max_budget_usd` per agent (finder 60 turns / $3, verifier
  40 turns / $3), `max_findings` 5 per night, and step + job timeouts in the
  workflow (30 + 20 min, job 60 min). Runs never overlap (`concurrency`).
- Each report shows the API-equivalent cost, minutes, turns and tokens of both
  agents (from the action's execution file); so does the run's Summary page.
  With the `CLAUDE_CODE_OAUTH_TOKEN` (subscription) the tokens count against the
  subscription's usage, not a separate bill.
- **Expectation: about $30–80 a month** API-equivalent, plus 10–20 Actions
  minutes a night. **Re-measure after the first month** from the reports and
  adjust models, turns or cadence.

## Test runs

Run the workflow manually with `test` ticked. Everything it creates gets the
extra label `audit-test` and a `[test]` title suffix; real runs ignore
`audit-test` issues for dedup. Close them afterwards.

The pure helpers have unit tests, run as the workflow's first step:
`node --test .github/audit/scripts/audit.test.mjs`.

## Reusing this in another project

Generic (copy as is): `.github/workflows/nightly-audit.yml`,
`.github/audit/scripts/`, `prompts/_finder.md`, `prompts/_verifier.md`, this
README's process. Project-specific (rewrite): `angles.yml` (angles and limits)
and `prompts/<angle>.md`. Needs the secret `CLAUDE_CODE_OAUTH_TOKEN` (or switch
the action to `anthropic_api_key`). The scripts need only Node and `gh`, which
GitHub's Ubuntu runners have; `yq` converts the config.
