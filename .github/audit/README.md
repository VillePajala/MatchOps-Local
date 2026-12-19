# Nightly audit (roaming bug hunter)

A scheduled agent that reads the code from one **angle** per night and reports
real bugs. It is **report-only**: it never changes code, never pushes, never
comments on PRs, never touches production. Its output is GitHub issues.

Workflow: `.github/workflows/nightly-audit.yml` (23:00 UTC = 01:00/02:00
Helsinki, plus manual runs from the Actions tab).

## How one night works

1. **Prepare** (`audit.mjs prepare`): pick the angle (rotation below), collect
   every finding filed before from issues labelled `audit` (open and closed)
   and what earlier reports of this angle already checked, build the finder
   prompt. The finder is told to go deep on one or two areas not covered yet,
   so the angle roams over the code night by night.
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
If creating a critical issue fails (an API error), the report says so and the
finding is still in the digest marked critical, but it is not retried on a
later night (its fingerprint is already known): open the issue by hand.

**What the audit remembers.** Every candidate that reached the verifier leaves a
fingerprint somewhere: survivors in the digest and report, refuted ones with a
` refuted` marker in the report (in `weekly` mode: in a collapsed block of the
digest). All of them, plus owner rejections, go into the next finder's "known
findings" list and count as duplicates. The fingerprint hashes the finding's
title, so a reworded title is a new fingerprint; the verifier's `duplicate`
verdict (it sees the same known list) catches those, and the report lists every
duplicate with the fingerprint it matched, so a wrong call is visible.

**Trust boundary.** Text from `audit` issues (titles, owner notes) goes into the
agents' prompts. The agents are read-only and all agent text is flattened to
one line with `@mentions` and HTML comments defused before it is written to an
issue, so the worst a crafted issue edit can do is skew one night's report.
Anyone with write access to the repo can edit those issues; nobody else can.

## Daily or weekly report

`settings.report` in `angles.yml`:
- `daily` (default, the start-up phase): after every run a new issue
  `Audit report YYYY-MM-DD` (labels `audit`, `report`), **assigned to the repo
  owner**, so GitHub notifies them. It is posted even with 0 findings and lists:
  the angle, what was checked, candidates → verified / refuted / duplicate,
  each surviving finding in one line, and the agents' minutes and turns. The previous report
  issue is closed automatically. A failed run still posts a report saying so.
- `weekly`: no daily issue. The weekly digest gets a section every night
  (what was checked, findings, refuted ones), and it is assigned to the owner
  when it is created, so there is one notification a week (plus critical
  issues).

Either way, each night's "what was checked" line carries a hidden
`<!-- audit-checked:<angle>:<date> -->` marker; the next finder of that angle
reads them and picks an area not covered yet.

## Rotation and angles

Tonight's angle is `angles[dayNumber % len(angles)]`, where `dayNumber` is the
number of days since 1970-01-01 in `settings.timezone`. It is deterministic
(re-running the same day gives the same angle) and continuous across New Year. A manual run can force one: Actions → Nightly Audit → Run workflow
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

- **A critical issue:** close it with the label `audit-rejected`. Use the
  label only on critical issues: on a digest or report it would reject every
  finding in it.
- **A digest or report item:** edit the issue and write `rejected` (and a short
  reason) at the very end of the item's line, after the hidden
  `<!-- audit-fp:… -->` marker.

A rejected fingerprint is never filed again, and the finder sees it in its
"known findings (do not re-raise)" list, so it also avoids rewordings of the
same point. To accept an item, tick it, fix it, or turn it into its own issue.

**Precision:** once a month, count accepted ÷ filed per angle. An angle under
about 30 % for a month is retuned (its prompt's "Do NOT flag" list) or dropped.

## Usage and limits

The agents authenticate with `CLAUDE_CODE_OAUTH_TOKEN`, the owner's **Claude
subscription**: there is no per-token bill. The repo is public, so Actions
minutes are free. What a run spends is a **share of the subscription's usage
limits**:
- Runs happen at night, so they do not compete with daytime work inside the
  5-hour window.
- They do count toward the **weekly limit**. Check the weekly usage after the
  first month and adjust models, turns or cadence if the audit takes too much.

Limits (from `angles.yml` and the workflow): `max_turns` per agent (finder 60,
verifier 40), `max_findings` 5 per night, step timeouts 30 + 20 min, job 60
min. Runs never overlap (`concurrency`). Each report shows each agent's
minutes, turns and tokens (from the action's execution file); so does the
run's Summary page.

## Test runs

Run the workflow manually with `test` ticked. Everything it creates gets the
extra label `audit-test` and a `[test]` title suffix; real runs ignore
`audit-test` issues for dedup. Close them afterwards.

The pure helpers have unit tests, run as the workflow's first step:
`node --test .github/audit/scripts/audit.test.mjs`. A failing self-test stops
the run before any agent starts (no report that night; GitHub emails the
failed scheduled run), so a broken filing script never touches real findings.

## Reusing this in another project

Generic (copy as is): `.github/workflows/nightly-audit.yml`,
`.github/audit/scripts/`, `prompts/_finder.md`, `prompts/_verifier.md`, this
README's process. Project-specific (rewrite): `angles.yml` (angles and limits)
and `prompts/<angle>.md`. Needs the secret `CLAUDE_CODE_OAUTH_TOKEN` (or switch
the action to `anthropic_api_key`). The scripts need only Node and `gh`, which
GitHub's Ubuntu runners have; `yq` converts the config.
