# Support inbox (mail intake + triage)

Support mail to `@match-ops.com` is kept in a private EU bucket, and a daily agent
classifies it and drafts replies. The owner still gets every message in his usual
inbox, and **nothing is ever sent automatically**.

```
sender ──► Cloudflare Email Routing ──► Worker matchops-mail-intake
                                           1. forward to the owner's inbox (as before)
                                           2. copy to R2 matchops-mail (EU), best effort
                                                       │
                     daily, PRIVATE ops repo ◄─────────┘
                     triage.mjs fetch → prepare → agent (read-only) → file
                     = one private issue a day + one per urgent item, assigned to the owner
```

| Part | Where | State (2026-12-17) |
|------|-------|--------------------|
| Bucket `matchops-mail` | Cloudflare R2, jurisdiction **eu** (EEUR), private (no r2.dev, no custom domain) | live |
| Lifecycle rule `delete-all-after-12-months` | the bucket | live: deletes every object 365 days after upload; aborts stale multipart uploads after 7 days |
| Worker `matchops-mail-intake` | `intake/` | live: email handler only, no workers.dev URL, logs on |
| Route `inbox-test@match-ops.com` → Worker | Email Routing rules | live (Phase 1 test route) |
| `hello@` / `support@` | Email Routing rules | **unchanged**: still forward straight to the inbox (Phase 2 switches them) |
| Triage workflow | `triage/` (template) | built and tested here, runs only in a private ops repo once one exists |

> **Status 2026-12-18: PARKED by the owner.** There is no support mail traffic yet,
> so triage would only add complexity. The pieces above stay live (they cost
> nothing and handle only the test address). No private ops repo exists and no
> triage secrets are set. When it is picked up again, follow
> [Resuming triage](#resuming-triage-checklist). The owner has already decided to
> run triage on an **Anthropic API key**, not the Claude subscription.

## Privacy rules (do not relax)

- **No email content in this public repo**: not in code, tests, issues, PR text or
  Actions logs. Tests use synthetic messages only.
- The Worker logs only the storage id, size and outcomes, never addresses, subjects
  or body. The R2 index entry holds headers only, never the body.
- The triage runs **only in a private repo**. The workflow job has
  `if: github.event.repository.private == true`, and `triage.mjs` exits if the event
  says the repo is public. Its output is private issues.
- The agent sees only mail sent to the addresses in `TRIAGE_RECIPIENTS` (default:
  `inbox-test@match-ops.com`). **Real addresses go there only after the
  privacy-policy text naming Anthropic is approved and live.** Mail to other
  addresses is stored but skipped by the triage, and the cursor moves past it, so
  it is not triaged later either (it is in the inbox as usual).
- The public repo may receive anonymised counts at most: `triage.mjs file` writes
  `metrics/<date>-<run>.json` (counts per category, no content) to the bucket.
- The forward address is a Worker secret (`FORWARD_TO`), not in the repo.

## Storage layout

```
raw/YYYY/MM/DD/<YYYYMMDDTHHMMSSmmmZ>-<8 hex>.eml    raw MIME (message/rfc822)
index/YYYY/MM/DD/<same id>.json                     {v, id, raw, receivedAt, envelopeFrom, envelopeTo,
                                                     from, replyTo, subject, date, messageId, size,
                                                     forwarded, forwardError}
state/triage-cursor.json                            last index key the triage handled
state/seen-message-ids.json                         hashes (not the ids) of triaged Message-IDs, last 2000
metrics/<YYYY-MM-DD>-<run id>.json                  anonymised counts per triage run
```

Keys sort by time, so the triage lists `index/` with `start-after = cursor`. The
index entry is written after its raw copy, so an index entry always has its raw.
The key carries the time the Worker *started* on the mail, but the entry appears
only when it is written. So the triage takes only entries older than 15 minutes
and stops at the first newer one: the cursor never passes an entry that may still
be on its way. Repeat deliveries of one message (a sender retrying after a 4xx)
are skipped across runs by their Message-ID hash. A message without a
Message-ID cannot be matched, so a retried one can show up twice.

**Retention.** Everything in the bucket is deleted 12 months after upload. The
privacy policy must say so before hello@/support@ are switched (draft text: see the
PR). Read the rule back
with the Cloudflare API: `GET /accounts/{account}/r2/buckets/matchops-mail/lifecycle`
with the header `cf-r2-jurisdiction: eu`.

## Intake Worker (`intake/`)

What it does for each message (`src/worker.mjs`):
1. `message.forward(FORWARD_TO)` **first**.
2. Then it reads the raw stream and stores `raw/` + `index/` in R2.
3. A storage error is logged and swallowed: it never fails the delivery.
4. A forward error is not swallowed. The copy is still stored, then the error is
   rethrown. Email Routing then answers with a temporary 4xx and the sending server
   retries. The triage drops repeat deliveries by Message-ID.

It does no MIME parsing, which keeps it far below the Workers CPU limit.

**Tests:** `node --test infra/support-inbox/intake/test/worker.test.mjs` (also in CI,
job Lint).

**Local simulation** (no Cloudflare login needed; the R2 bucket is simulated):
```bash
cd infra/support-inbox/intake
npx wrangler@4 dev --port 8799 --var FORWARD_TO:owner@example.com
curl -X POST "http://localhost:8799/cdn-cgi/handler/email?from=a@example.com&to=inbox-test@match-ops.com" \
  --data-binary @synthetic.eml
# then list the simulated bucket:
curl http://localhost:8799/cdn-cgi/local/explorer/api/r2/buckets/matchops-mail/objects
```

**Deploy.** With wrangler logged in to the MatchOps Cloudflare account:
```bash
cd infra/support-inbox/intake
npx wrangler@4 deploy
npx wrangler@4 secret put FORWARD_TO   # the verified destination of the hello@/support@ rules
```
The first deploy (2026-12-17) went through the Cloudflare API with the same module,
bindings and settings as `wrangler.jsonc`, because wrangler was not logged in.

**How it was verified (2026-12-17).**
- *Local:* `wrangler dev` email simulation. The Worker forwarded, then stored
  `raw/` + `index/` in the simulated bucket.
- *Live:* a real test mail to `inbox-test@match-ops.com`. It was stored in R2 (raw +
  index), and the index recorded `forwarded: true`, so `forward()` succeeded and
  reading the raw stream after forwarding works in production. The owner checks
  that the mail reached his inbox.

## Triage (`triage/`)

| File | Role |
|------|------|
| `triage.mjs` | `fetch` (R2 → work dir), `prepare` (parse with postal-mime, one JSON per message, prompt + args), `file` (issues, cursor, counts) |
| `prompt.md` | the agent's instructions: categories, urgency rules, how to draft (Finnish per the style guide) |
| `support-triage.yml` | the workflow, a template for the private repo |
| `package.json` + lock | pins `postal-mime` (installed with `--ignore-scripts`) |
| `test/triage.test.mjs` | unit tests (also in CI, job Lint) |

**Categories:** bug, question, feature_request, account_data_request, spam, other.
**Urgent:** data loss, any account or data request (GDPR; the code forces these
urgent whatever the agent says), legal, payment, security, child safety, and any
message the agent failed to classify.

**The agent** (claude-code-action) gets only `Read` and `Glob`, with no shell, web
or write tools. The template still uses the subscription token, as the nightly
audit does. For real mail it must run on an Anthropic API key (see
[Resuming triage](#resuming-triage-checklist)).
- Reads of `/proc`, `/sys`, `/etc`, `/root` and the raw mail are denied
  (deny-rules in `claudeArgs`, verified with the CLI).
- The R2 keys and the issue-writing token are set only on the steps that need
  them, so the agent step does not have them.
- Email text is untrusted input. A crafted mail can skew its own classification
  or draft, or try to pull other runner files (e.g. the checkout) into its draft.
  Either way the output only reaches a private issue that the owner reads before
  sending anything.
- All text written to issues is flattened, with `@mentions`, `#123` references
  and HTML comments defused; drafts and originals sit in fenced blocks.

**Failure behaviour.**
- If the agent (or the parsing) fails, `file` exits 1 without moving the cursor.
  The next run retries the same mail, and GitHub emails the owner about the failed run.
- The cursor and the seen-list are saved right after the daily issue is created,
  so a later failure (an urgent issue, the counts) never files the batch twice. A
  failed urgent issue still fails the run, and the item is in the daily issue,
  marked 🔴. A failed counts write is only logged (that day's counts are lost).
- If the owner's login cannot be assigned (e.g. an org-owned repo), the issues
  are filed unassigned.
- The agent's output reaches `file` as an environment variable, which is fine
  at `TRIAGE_MAX=25`. A far larger batch could hit the OS limit on one variable;
  the run then fails and keeps the cursor. If one message keeps failing (e.g. it cannot be parsed),
every run fails on it: read it in Gmail, then move `state/triage-cursor.json` past
its index key. With 0 new messages there is no issue, only the run summary.

### Setting up the private repo (needs the owner's OK)

1. Create a private repo, e.g. `VillePajala/matchops-ops`.
2. Copy `infra/support-inbox/triage/` to `triage/`. Copy
   `support-triage.yml` to `.github/workflows/`. Add the Finnish style guide as
   `triage/suomen-kielen-opas.md`.
3. Create an R2 API token: **Object Read & Write, bucket `matchops-mail` only**.
   Add these secrets:
   - `MAIL_R2_ACCESS_KEY_ID` and `MAIL_R2_SECRET_ACCESS_KEY`;
   - `MAIL_R2_ENDPOINT` = `https://<account id>.eu.r2.cloudflarestorage.com`;
   - `ANTHROPIC_API_KEY`: an API key from console.anthropic.com, with a monthly
     spend limit (e.g. $5). This is the owner's decision. Do not use the
     subscription's `CLAUDE_CODE_OAUTH_TOKEN` for real mail: the consumer
     subscription carries no GDPR data processing agreement, while API use falls
     under Anthropic's Commercial Terms. The workflow must be switched to the API
     key first (step 1 of the checklist).
4. Run it once by hand (Actions → Support triage → Run workflow). The test mail on
   `inbox-test@` should become a "Support triage" issue. Also check the first
   **scheduled** run: the private-repo guard reads `repository.private` from the
   event, and if a schedule payload ever lacks it, the run stops with exit 2
   (it fails closed).
5. Only after the privacy text is live: set the repo variable
   `TRIAGE_RECIPIENTS=inbox-test@match-ops.com,hello@match-ops.com,support@match-ops.com`.
   **Until then, mail to hello@/support@ is passed over for good** (the cursor
   moves past it; it is in the inbox as usual). To triage it anyway, set
   `state/triage-cursor.json` back to an earlier key.

## Phase 2: route hello@ and support@ through the Worker (owner's OK first)

The Worker forwards to the same inbox, so for the owner nothing changes, except
that a copy lands in R2. Rule ids in the zone `match-ops.com`:
- `888d1fa9a95e46b98de0e98bcf97fa46` (`hello@`)
- `84c3ff1320cc47739118e3c28880a5e8` (`support@`)

**Before:** the test route has worked for some days (every test mail in the inbox
and in R2, no `forwarded: false` in `index/`, no errors in the Worker's logs).

**Switch, one address at a time** (hello@ first, then support@ a day later):
- *Dashboard:* match-ops.com → Email → Email Routing → Routing rules → edit the
  rule → Action "Send to a Worker" → `matchops-mail-intake` → Save.
- *Or the API:* `PUT /zones/{zone}/email/routing/rules/{rule id}`, keeping the same
  matcher and name, with `actions: [{type: "worker", value: ["matchops-mail-intake"]}]`.

**Verify:** send a mail to the switched address and check that:
- it reaches the inbox;
- a new `index/` entry has `forwarded: true` and the right `envelopeTo`;
- its `raw/` object is non-empty, with a size close to the index's `size`.

**Rollback** (seconds, no data at risk): set the rule's action back to "Send to an
email" → the same verified destination. Via the API that is
`actions: [{type: "forward", value: ["<verified destination>"]}]`. Already stored
copies stay until the 12-month rule deletes them; delete the `raw/` and `index/`
objects by hand if they must go sooner.

**Kill switch for the Worker itself:** if the Worker ever misbehaves, rolling the
rules back as above takes it out of the mail path completely; the test route can
be deleted.

## Resuming triage (checklist)

Parked on 2026-12-18. Do these in order when support mail starts arriving.

1. **Switch the workflow to an API key.** In `support-triage.yml`, pass
   `anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}` to claude-code-action
   instead of the OAuth token. The owner creates the key in console.anthropic.com
   with a monthly limit (e.g. $5). At a few messages a day the cost is cents.
2. **Hardening from the PR #1241 review.** Do it in this folder first, then copy it:
   - The private-repo guard must also hold on `schedule` events: fall back to
     `github.repository_visibility == 'private'` when the event lacks
     `repository.private`, and confirm with the first scheduled run.
   - A staleness alert: if no successful run (or `metrics/` object) has appeared
     for 2+ days, open or refresh one issue for the owner.
   - The agent's file access becomes an allow-list (the batch's message files
     and the style guide) instead of a deny-list. If the action can't express
     that, also deny `~/.claude`, `~/.aws`, `$RUNNER_TEMP` and the action's own
     directories.
   - A missing `raw/` object is counted and shown as a WARNING, not skipped silently.
   - A `command -v aws` guard with a clear error.
3. **Create the private repo** and set it up as in
   [Setting up the private repo](#setting-up-the-private-repo-needs-the-owners-ok).
   Keep the schedule off until a manual run has worked. It uses about 150 of the
   2,000 free private Actions minutes a month.
4. **Privacy policy.** Before real mail reaches the agent, replace
   `privacyPolicy.thirdPartyServices.supportEmail` and `supportEmailDesc` (app
   `public/` + site privacy page). Have a lawyer check the text.

   **FI** title: "Tukisähköposti (Cloudflare, Google, Anthropic ja GitHub)"

   > Osoitteisiin hello@match-ops.com ja support@match-ops.com lähettämäsi viestit
   > vastaanottaa Cloudflare Email Routing. Cloudflare välittää ne
   > Gmail-postilaatikkoon (Google), jossa luemme ne ja vastaamme, ja tallentaa
   > kopion yksityiseen tallennustilaamme EU:ssa (Cloudflare R2). Kopio poistetaan
   > 12 kuukauden kuluttua. Jotta ehdimme vastata nopeammin, lajittelemme viestit
   > (esimerkiksi vikailmoitus, kysymys tai tietopyyntö) ja teemme
   > vastausluonnokset tekoälypalvelulla (Anthropicin Claude). Käsittely tapahtuu
   > GitHubin palvelimilla, ja tulokset säilytetään yksityisessä
   > GitHub-projektissa, johon vain meillä on pääsy. Ihminen lukee jokaisen
   > viestin ja jokaisen vastauksen ennen lähettämistä: mitään ei päätetä eikä
   > lähetetä automaattisesti. Google, Anthropic ja GitHub voivat käsitellä
   > viestejä myös EU:n ulkopuolella, esimerkiksi Yhdysvalloissa, EU:n
   > vakiosopimuslausekkeiden tai EU:n ja Yhdysvaltojen tietosuojakehyksen
   > nojalla. Älä lähetä viesteissä pelaajien tietoja, ellei se ole tarpeen.

   **EN** title: "Support email (Cloudflare, Google, Anthropic and GitHub)"

   > Messages you send to hello@match-ops.com or support@match-ops.com are
   > received by Cloudflare Email Routing. Cloudflare forwards them to a Gmail
   > inbox (Google), where we read them and reply, and keeps a copy in our private
   > storage in the EU (Cloudflare R2); the copy is deleted after 12 months. To
   > answer faster, we use an AI service, Claude by Anthropic, to sort the
   > messages (for example bug report, question or data request) and to draft
   > replies. This runs on GitHub's servers, and the results are kept in a private
   > GitHub repository that only we can access. A person reads every message and
   > every reply before it is sent; nothing is decided or sent automatically.
   > Google, Anthropic and GitHub may process the messages outside the EU, for
   > example in the US, under the EU standard contractual clauses or the EU–US
   > Data Privacy Framework. Please don't include players' details unless needed.

   Also update the intro line `privacyPolicy.thirdPartyServices.intro`
   ("…kulkevat Cloudflaren, Googlen, Anthropicin ja GitHubin kautta…", and the
   same in EN). Add to the retention text: FI "Tukisähköpostien kopiot
   säilytetään enintään 12 kuukautta." / EN "Copies of support emails are kept for
   at most 12 months." With the API key in use, check Anthropic's current
   Commercial Terms on training and retention before adding any sentence about
   them.
5. **Phase 2:** switch hello@, then support@, as in [Phase 2](#phase-2-route-hello-and-support-through-the-worker-owners-ok-first).
6. **Turn on triage for real mail.** Only now set `TRIAGE_RECIPIENTS` to include
   hello@ and support@, and switch on the daily schedule.
7. **Update** `docs/07-business/infrastructure-map.md` (processor table: Anthropic,
   GitHub; R2 bucket `matchops-mail`).
