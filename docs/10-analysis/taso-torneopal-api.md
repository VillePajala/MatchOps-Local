# Taso / Torneopal API: what exists (investigated 2026-09-08)

**Extended 2026-09-16 with myClub (section 7); 2026-11-30 with a draft target
architecture (section 8) and access control in Taso (section 9); 2026-12-01 with the
routes (section 10); 2026-12-02 with Palloliitto's answer (section 11) and the data map
(section 12).** The two systems bracket the same coach workflow, and they turned out to
have the same shape, so they belong in one document.

> **Current position (2026-12-02, after Palloliitto's answer - section 11).** This
> overrides anything older in this document that plans or hopes for more:
> - **Writing to Taso through an interface: not available, and Palloliitto does not
>   expect it.** No lineups, results or events go from MatchOps to Taso programmatically.
>   The manual step (the coach copies the Pöytäkirja view into Taso's own UI) stays, and
>   making it faster is worth doing.
> - **PalloID sign-in for third-party apps / a user-scoped Taso API (route B, section
>   10): closed for the foreseeable future.** Kept as history, not planned.
> - **Reading: per club, with the club's own REST key and consent.** The club's main user
>   accepts the terms and decides who gets the key; the key exposes a lot of personal
>   data, so the club is responsible for that choice. Route A (club key held server-side,
>   read-only) is the realistic integration; what MatchOps would read, and never read, is
>   in section 12.
> - **Other clubs' data:** only under a separate agreement meant mainly for media
>   companies, likely to become paid. Whether a coaching app qualifies is an open question.
> - **Route C (Jopox):** the same limits - read only, never a way to write to Taso.

Read before any Taso integration work. Companion to UNIFIED-ROADMAP.md, "Palloliitto Taso
integration". Every claim below comes from a public source listed at the end; where the
source is thin it says so.

## 1. Who is who

- **Taso** (taso.palloliitto.fi) is Palloliitto's competition system: team rosters,
  lineups, electronic match reports, referee assignments and fees, live match tracking.
  Login with an 8-digit PalloID (created in Pelipaikka, fin.ma.services). No OAuth or
  third-party login exists.
- **Tulospalvelu** (tulospalvelu.palloliitto.fi) is the public results site, rebuilt
  2021-03-15 with design agency Genero.
- Both are built and run by **Sentinel Software SSW Oy**, Riihimaki (Y-tunnus 1028911-9),
  trading as **TorneoPal / TorneoPal International**. CEO Panu Hiltunen. Support
  tuki@torneopal.fi, +358 44 987 7970; sales info@torneopal.com. PHP on Linux, MariaDB.
  Also runs Basketball Finland, Kaukalopalloliitto and tournament customers abroad.
- Torneopal's FAQ: "Yes, we offer API support; however, it is not included in the standard
  pricing." So a product-level integration is a commercial conversation with Torneopal, and
  for Taso data, with Palloliitto as the organiser.

## 2. The official API ("Tason rajapinta")

Palloliitto's support article describes two tiers, both obtained by logging into Taso:

| Tier | Who | What you get |
|---|---|---|
| Team credentials, "API" menu | any team | JavaScript widgets (team's matches, league table) for the club website |
| Club admin, "Rajapinta" menu | club administrator, after accepting terms | a REST api_key covering all the club's teams |

REST facts (from the help page, spl.torneopal.net/taso/rest/help):

- Base URL `https://spl.torneopal.net/taso/rest` (spl.torneopal.fi also resolves).
  `api_key` goes as a query parameter. JSON responses. Results cached up to 1 minute;
  `getScore` is never cached and may be polled at most once per second. Pagination via
  `page_size` / `page_number`.
- **Rule stated on the page: use the key only between your server and the competition
  server. Never embed the key in a web page or an application.** For MatchOps that means a
  backend, not the client-direct pattern Kirjuri uses.
- **Read-only. Every method is a GET. There is no write method of any kind** (no lineups,
  no results, no events, no live input).
- No GDPR, retention or personal-data wording anywhere in the docs.
- Club keys return the club's own data only (`getClub` note).

Methods, grouped: competitions (`getCompetitions`, `getCompetition`, `getSeasons`,
`getCategories`, `getCategory`, `getCategoryTree`), groups and tables (`getGroup`,
`getGroups`), teams (`getTeams`, `getTeam`, `getNextMatches`), players (`getPlayer`),
matches (`getMatches` by competition/category/date range/venue/team/group,
`getMatch`, `getScore`, `getMultiMatches`, `getMatchCount`, `getCalendar`,
`getMapMatches`), clubs (`getClubs`, `getClub`), venues and geography (`getVenues`,
`getVenue`, `getVenueEvents`, `getCity`, `getLocation`, `getArea`), plus news, info pages,
referee clubs, weather. `getSports`, `getDistricts`, `getSeason` and `getWeather` need no key.

What `getMatch` carries (the fields that matter to us): `match_id`, `match_number`,
`status` (Fixture, Planned, Live, Break, Played, Canceled, Suspended, Abandoned,
Reschedule), `date`, `time`, `time_zone`, `venue_*`, `competition_*`, `category_*`,
`group_*`, `round_*`, `team_A_id/name`, `team_B_id/name`, `club_A/B_*`, full-time and
half-time scores (`fs_A/B`, `hts_A/B`), period scores and times (`p1s_A` ... `p5_*`),
`period_count`, `period_min`, `playing_time_min`, `lineups`, `lineups_filled`,
`lineups_published`, `starting_players`, `substitutions`, `substitution_events`, `goals`,
`bookings`, `events`, referees, `live_*` clock fields, `match_report_exists`, `stream_url`.

What `getTeam` carries: `team_id`, `team_name`, `club_*`, `home_venue_*`, and per player
`player_id`, `first_name`, `last_name`, `shirt_number`, `shirt_name`, `captain`,
`position`, `birthday`, `birthyear`, `height`, `weight`, `nationality`, season stats;
officials with roles; category participation history. **That is personal data about
children, more than MatchOps needs.** Any sync must pull the minimum (name, shirt number,
player_id) and leave birthdays and measurements alone.

The public results site uses the same REST behind the scenes with a key carried in an
`Accept` header; the open-source `tulospalvelu-mcp` copies that header out of the browser
to work. That is exactly the embedded key the terms forbid, revocable at any time. Not a
basis for a product.

## 3. Existing integrations (all read-only, all club-key)

- **myClub** (club management, "service level 3" add-on): the club enters its Taso API key,
  matches are pulled once a day as draft calendar events, immediate refresh on demand,
  each myClub group is mapped by hand to a Taso group/team, only venue and time are
  overwritten on refresh, matches deleted in Taso are marked POISTETTU.
- **ASIO** (field booking): club admin pulls fixtures from Taso into the booking calendar
  on demand, chooses which teams and venues, can re-import to update. The slides say in so
  many words: "the interface is not two-way synchronisation; it is one-way, Taso to Asio,
  on a read principle."
- **torneopal-info** (GitHub, PHP): venue info screens from `getMatches`.
- **tulospalvelu-mcp** (GitHub): read-only MCP server over the same endpoints.

No third party writes to Taso. myClub and ASIO are the closest precedents and both stop at
fixtures in, results back.

## 4. How a result gets into Taso today (the write side)

Everything below is browser UI on taso.palloliitto.fi. There is no Taso mobile app; the
"TASO" app on Google Play is an unrelated product.

1. **Before**: both teams fill their lineup at least 4 hours before kickoff: players from
   the club's registered list (PalloID-backed, pelipassi check), shirt numbers, captain
   marked C, staff, a match-specific responsible person. Signing locks the lineup; the
   referee can unlock with a day code. Changes after kickoff are not possible.
2. **Match report states**: Ennakko -> Lukittu -> Alkanut -> (Keskeytetty) -> Pelattu ->
   Tarkistettu. After Tarkistettu only the competition organiser can edit.
3. **LIVE (otteluseuranta)**: the home team, or anyone holding the match-specific code
   (e.g. "XUKPB", shown to the home team's responsible person), runs a browser page:
   start clock, goal + scorer (+ assist), penalty scored/missed, substitution out then in
   at the same minute, caution, sending-off, added time, half-time, second half,
   attendance, weather, final whistle, end tracking -> state Pelattu. Events buffer
   offline and upload when the connection returns. Events show on Tulospalvelu in real
   time. Tracked events vary by level: goals, assists, cards, subs, penalties, fouls,
   free kicks, offsides, corners, shots, saves.
4. **Not LIVE**: the home team's responsible person or the referee fills result, goals
   (minute, scorer), cards, substitutions after the match and sets Pelattu.
5. **Referee confirms** the report (Vahvista poytakirja) -> Tarkistettu.

So the write path is a person with a PalloID or a match code, in a browser. The only
programmatic ways in are (a) a partnership with Palloliitto and Sentinel for an API that
does not exist publicly, or (b) driving the web UI, which is fragile and against the terms.
(b) is not an option for a product. **Update 2026-12-02:** (a) is closed too - Palloliitto
says writing to Taso through interfaces is not possible and not expected (section 11).
The write path stays a person in a browser.

## 5. What this means for MatchOps

> **2026-12-02:** the read part below still holds (minimum fields: section 12). The write
> part is settled - no write interface exists or is expected (section 11) - so "Not
> feasible without a partnership" now reads "not available"; the email in step 1 has been
> answered and step 4 will not happen.

**Feasible now, with a club's own key, read-only:**
- Fixtures for the club's teams: opponent, date, time, venue, competition, Taso match_id.
  Results and confirmed events after the referee signs. Standings.
- Requires: our own backend that holds the club key (the key may never be in the app), a
  club admin who enters it, a mapping Taso team_id <-> MatchOps team (myClub does this by
  hand), and a poll (daily plus on demand, like myClub; the 1-minute cache is the floor).
- Privacy: pull only what the coach's team needs. No birthdays, heights, weights. Field
  by field: section 12.
- Value: the coach never types an opponent, date or venue again; a played match can be
  reconciled against the official result; the club sees every team's fixtures in one place.

**Not available (2026-12-02: not possible and not expected, section 11):** lineups in,
results out, live events out. (Originally written as "not feasible without a
partnership".)

**Middle path that removes most of the double entry with no write access:** MatchOps
already knows the lineup with shirt numbers, goals with minute and scorer, substitutions
and cards. A "Taso helper" view (parked 2026-07-01) could present them in exactly the
order and form Taso's screens want (subs as out-then-in at the same minute, goals with
scorer, cards with reason), so filling the report is a copy, not a recall. Zero API,
zero terms risk, works today.

**Order that makes sense:**
1. One email to Palloliitto kilpailutoiminta and Torneopal: may a coaching product use
   club REST keys through its own backend (terms), and does any write interface exist or
   is one planned, and at what price. **Answered 2026-12-02 (section 11):** the club
   decides who gets its key; no write interface, none expected.
2. Prototype the read sync on staging with the owner's own club key: fixtures in,
   results compared. Backend piece plus team mapping UI.
3. Taso helper view, regardless of 1 and 2.
4. Write-back only if 1 opens a door. **Closed 2026-12-02:** it did not.

**Open questions:** whether the club terms permit a third-party SaaS to hold the key on
the club's behalf (myClub does, so presumably yes); which competitions publish lineups
(`lineups_published`); how junior "harraste" levels appear (many U10 games may not be in
Taso at all, or without events); how to reconcile MatchOps players with Taso players
without importing PalloIDs.

## Decision (owner, 2026-09-08)

> **2026-11-30: superseded, pending review.** After the PePo regional coach demo the
> read-only decision below is being revisited: centralised fixtures and player lists
> remove most of the coach's typing even without write-back. See section 8 and
> UNIFIED-ROADMAP.md, "After the PePo demo (2026-11-30)".

- **Read-only sync: not worth doing.** The point of a Taso integration was one ecosystem
  in which the coach stops using several platforms. Fixtures-in does not achieve that;
  results and lineups still get typed into Taso by hand. It also needs a backend and a
  club key for a minor convenience, and covers least the levels where MatchOps is used
  most. Revisit only if a write interface appears.
- **Taso helper view: build it, high priority.** Removes most of the real double entry
  with no API, no key, no terms. See UNIFIED-ROADMAP.md, P3 top.
- **Write API: none exists publicly.** (Confirmed by Palloliitto 2026-12-02: none
  exists, and none is expected - section 11.) Checked 2026-09-08: Palloliitto's help page,
  Torneopal's generic `api.torneopal.com/taso/rest/help` (same read-only set), Torneopal's
  FAQ/features, and every public integration (myClub, ASIO, GitHub). If one exists it is
  a private partner arrangement. The one email (section 5, step 1) is the only way to
  learn that, and it costs nothing to send.

## Sources

- Palloliitto: Tason rajapinta, https://tuki.palloliitto.fi/fi/support/solutions/articles/103000036813-tason-rajapinta
- Taso REST help, https://spl.torneopal.net/taso/rest/help
- Palloliitto: Kokoonpanojen tayttaminen ja vahvistaminen, https://tuki.palloliitto.fi/fi/support/solutions/articles/103000036808
- Palloliitto: Otteluseuranta ja ottelupoytakirjan tayttaminen (+ LIVE-seuranta 10.7.2020 PDF), https://tuki.palloliitto.fi/fi/support/solutions/articles/103000036806
- Palloliitto: Ohjeet erotuomareille, sahkoinen poytakirja (PDF), https://tuki.palloliitto.fi/fi/support/solutions/articles/103000036809
- Palloliitto: Kirjautuminen eri jarjestelmiin, https://tuki.palloliitto.fi/fi/support/solutions/articles/103000240734
- Palloliitto news, new results service 2021, https://uutisarkisto.palloliitto.fi/uusi-tulospalvelu-hemmottelee-kayttajia-uusilla-ominaisuuksilla-meille-ei
- myClub TASO-integraatio, https://docs.myclub.fi/manager/add-ons/myturn/taso-integraatio
- ASIO: Ottelusiirrot Palloliiton TASO-jarjestelmasta ASIO-kenttavarausjarjestelmaan (PDF), https://www.asio.fi/pdf/Palloliiton_TASO_Asio_ottelusiirrot_ja_API-rajapinta.pdf
- TorneoPal FAQ, https://www.torneopal.com/faq ; features, https://www.torneopal.com/features ; torneopal.fi
- Sentinel Software SSW Oy, https://www.finder.fi/Sovellukset+ja+ohjelmistot/Sentinel+Software+Ssw+Oy/Riihim%C3%A4ki/yhteystiedot/859036
- mplattu/torneopal-info, https://github.com/mplattu/torneopal-info
- jsvirtane/tulospalvelu-mcp, https://github.com/jsvirtane/tulospalvelu-mcp
- LePa toimihenkilo-opas: TASO-jarjestelman kayttaminen (PDF), https://bin.yhdistysavain.fi/1592044/00K3wwro4WiauGVXIeFV0YS0Jj/Toimihenkil%C3%B6opas-TASOn%20k%C3%A4ytt%C3%A4minen.pdf


---

## 7. myClub (investigated 2026-09-16)

Added because the owner described the real flow, which is three systems, not two:
check **myClub** for who is coming -> create the game in **MatchOps** -> enter the
lineup in **Taso** before, the result and scorers after -> mark who actually
participated back in **myClub**. MatchOps sits in the middle of that and is the only
one of the three the coach can change.

### 7.1 Two products, and only one of them is a web page

- **myClub web** is a **per-club subdomain**: `https://<club>.myclub.fi`. Verified
  resolving: `hjk.`, `hpm.`, `ljk.`. There is no single club-agnostic app URL.
  A central identity login exists at `https://id.myclub.fi/flow/login` (verified 200),
  which is the only URL we can hardcode for everybody.
- **myClub Coach** is a **native iOS/Android app**, not a web page. Android package
  `fi.myclub.coach` (Play listing verified 200). It is where attendance is actually
  marked - by tap or by scanning the member card - and the marks flow into the
  training diary and club statistics. Requires toimihenkilo rights.
  `https://www.myclub.fi/install-coach` redirects to the docs article, not the store,
  so it is not a useful link target.

This is the one structural difference from Taso: **Taso is one URL for everyone,
myClub is a different URL per club plus an app that has no URL at all.**

### 7.2 The API, and it has the same shape as Taso's

OpenAPI spec at `https://taikala.github.io/myclub-api-docs/fi`. Base URL
`https://{own-domain}.myclub.fi/api` - the per-club subdomain again. 62 paths.

**Reads what we want:**

- `GET /events?include_participants=true` - the events with who is coming. This is
  exactly the screen the coach checks before a game.
- `GET /members`, `GET /members/search`, `GET /groups/{id}/memberships` - the roster.
- `GET /venues`, `GET /rosters`, `GET /event_categories`, `GET /groups`.

**Writes - but not the write that matters.** `POST /events` and `PUT /events/{id}`
exist. The writable payload (`event-core`) is: `allow_comments`, `course_id`,
`description`, `description_html`, `starts_at`, `ends_at`, `event_category_id`,
`group_id`, `max_participations`, `name`, `participants_public`, `queue_enabled`,
`registration`, `registration_opens_at`, `registration_closes_at`,
`send_confirmation`, `venue_id`, `visibility`.

**No participation or attendance field anywhere in it.** There is no
`/participations` path and no `/events/{id}/participants`. All 62 paths were checked.

So attendance is readable and not writable - the same asymmetry as Taso, arrived at
independently:

| | Read | Write |
|---|---|---|
| myClub attendance | yes | **no** |
| Taso lineup / result / scorers | yes | **no** |

**The consequence for MatchOps is the whole story:** the app can *pull* from both and
*push* to neither. Every hand-off out of MatchOps stays a person typing, and no change
of app format (native, Capacitor, anything) alters that, because the wall is on their
servers.

### 7.3 Key, cost and terms - and the one way myClub is easier than Taso

- The key is **per member**: log in as the account it belongs to, user menu ->
  "Rajapinta-avain" -> Nayta. Enabled under Settings -> Add-ons, which is a club
  administrator.
- **It costs 10 EUR per key per month** (myclub.fi/hinnoittelu, checked
  2026-09-17). A `lisapalvelu` in no plan - the same price on both Hopea and
  Kulta. Separately it is outside free support: *"koska kyseessa on
  asiantuntijatason ohjelmistokehitysrajapinta ... ei ohjelmistorajapinnan kaytto
  kuulu maksuttoman tuotetuen piiriin"* - note that this quote is about SUPPORT,
  not price; an earlier draft of this section cited it as evidence of cost,
  which it is not. The price is on the pricing page.
- The docs warn *"Ala koskaan laheta rajapinta-avainta sahkopostitse tai jaa sita
  muille"* but state **no server-side-only rule**. That is the difference from
  Torneopal, whose terms explicitly forbid embedding the key in an application. A
  per-member key that the coach holds and never shares is the BYOK shape Kirjuri
  already uses - so myClub, unlike Taso, does not on its face require us to run a
  backend.
- **There is no test environment** (*"Jarjestelmassa ei ole tarjottavana
  testiymparistoa"*). Any development runs against a real club's live data.

### 7.4 Verdict on a games pull: do not build it

Settled 2026-09-17, and it is settled by the project's own precedent rather
than by anything new.

**The numbers.** A club pays **10 EUR/month, indefinitely**, so that a coach
stops retyping a date, a venue and a squad at game creation. Call it a minute a
match and twenty-five matches a season: **120 EUR a year to save under half an
hour.** That arithmetic does not survive being written down.

**The distribution problem is worse than the price.** The key is per club and
issued by a club administrator who must first buy the add-on. So the feature
can never simply work for a new user - every coach who wanted it would have to
persuade their club to take on a monthly cost for one person's convenience.
There is no version of this that ships to everyone.

**And this decision has already been made here, about Taso, on 2026-09-08:**

> *"Read-only sync: not worth doing. The point of a Taso integration was one
> ecosystem in which the coach stops using several platforms. Fixtures-in does
> not achieve that; results and lineups still get typed into Taso by hand. It
> also needs a backend and a club key for a minor convenience."*

The myClub pull is that same shape - club key, minor convenience, probably a
backend - with a monthly invoice attached. It was scoped on 2026-09-16 without
weighing it against this decision, which was an oversight.

**What would change the answer:** a write interface, from either system. The
whole value was never fixtures-in; it was the coach entering a match once
instead of three times. Reading more of what they already have does not move
that, and only writing does.

### 7.4b Coverage: what OpenStreetMap does not know (measured 2026-09-17)

Recorded because it is the one real cost of choosing Photon/OSM over Google
Places for the venue lookup, and it is better written down than rediscovered.

**OSM carries a venue's REAL name, not its sponsor's.** Measured against the
live API:

| Searched | Result |
|---|---|
| `Mitta-Keittiöt Areena` | nothing |
| `jäähalli Savonlinna` | Jäähalli Monrepos, Talvisalon jäähalli |

Same building. Finnish sports venues are routinely renamed after a sponsor every
few years, and OSM keeps the durable name while Google indexes the commercial
one. So a coach searching the name on the shirt finds nothing.

**Two consolations, and they are real:**

- The typed name is still saved; it simply gets no pin. Nothing is blocked.
- The OSM name is arguably the better identity for data: a sponsor name changes
  and would fragment grouping across seasons, which is the same argument that
  made picking adopt the official name in the first place.

**What it would take to fix:** Google Places, which means a Google Cloud project
with billing enabled. The free tier would cover the volume (10,000 autocomplete
events a month against a coach's handful), so this is a decision about wanting a
billing account, not about money. See §7.3 for the same trade on the myClub key.

**Mitigation shipped instead:** a search that finds nothing now says so, and
suggests the plain name. Silence read as a broken field.

### 7.5 The blocker that would have to be settled first, if it ever is: CORS

An unauthenticated preflight on 2026-09-16 -
`OPTIONS https://<club>.myclub.fi/api/events` with `Origin` and
`Access-Control-Request-Method: GET`, tried against two clubs - returned **403 from
`awselb/2.0` with no `access-control-allow-origin` header**.

Suggestive, not conclusive: the clubs tested may not have the add-on at all, and a
WAF may simply refuse OPTIONS. But if there is no CORS, a browser cannot call this
API no matter who holds the key, and the BYOK advantage in 7.3 evaporates - the
feature would need a Supabase Edge Function proxy and would become cloud-mode only.

**The spike is one request:** with a real key, does a `GET` from a browser origin come
back with CORS headers? That single answer decides whether a myClub pull is a
client-side feature or a backend feature.

### 7.6 Opening the apps from a link: what is actually possible

Settled on a device with both apps installed (Android "Aseta oletukseksi" ->
"Tuetut verkko-osoitteet", 2026-09-16). This is the authority, not the served
statement file:

| App | Claims | Openable from a link? |
|---|---|---|
| **myClub** (`fi.myclub.member`) | `*.myclub.fi`, `www.myclub.fi` | **Yes** - `id.myclub.fi` is covered by the wildcard |
| **myClub Coach** (`fi.myclub.coach`) | **nothing** - the list is empty and greyed out | **No** |

**Coach declares no web addresses at all**, so no https URL, and therefore no
intent built from one, can ever resolve to it. That is why the first attempt
appeared to "fall back to the Play page even though the app was installed":
there was nothing to fall back from. Chrome additionally refuses to launch an
app by package alone - a MAIN/LAUNCHER intent from the web is blocked by design
- so there is no other route in.

**Note the contradiction:** `myclub.fi/.well-known/assetlinks.json` grants
`handle_all_urls` to `fi.myclub.coach` (section 7.1), but the shipped manifest
evidently declares no matching intent filters. The statement file and the app
disagree, and the phone wins. Anyone reading assetlinks.json alone would
conclude Coach is deep-linkable; it is not.

**And the member app cannot be opened either, for a different reason.** An
intent aimed at `id.myclub.fi/flow/login`, with `package=fi.myclub.member`, the
host matching `*.myclub.fi` and link-opening switched on, still fell through to
its fallback - in a **plain Chrome tab**, not only inside the installed PWA, so
the app context was not the cause. The host matches and the path does not:
`id.myclub.fi` is the identity service, and an app that claimed its own login
URLs would break signing in through a browser, so that page is very likely
excluded deliberately.

**Consequence for the app:** neither row can open its app, so both are plain
links. Do not re-add an intent for either without new evidence from that
settings screen.

**A club subdomain does not open it either - tested, and myClub proves it
themselves.** Opening `pepo.myclub.fi` in Chrome, signed in, with the member
app installed, stayed in the browser. The page then displayed myClub's own
interstitial: *"Huomasimme, etta kaytat myClubia mobiiliselaimessa. Uusi
myClub-sovellus on nyt ladattavissa sovelluskaupoissa"* with a Play badge and
"Ei kiitos, jatkan selaimella".

That banner only needs to exist because myClub cannot hand off to their own app
from their own site. If their club URLs were genuinely app-claimed, Android
would have opened the app and there would be nothing to advertise. It is the
same statement-file-versus-manifest disagreement as Coach, on a larger scale:
`assetlinks.json` says `handle_all_urls`, the apps claim far less.

**Settled: no myClub URL opens the myClub app.** Use plain links and stop
looking.

**And the links themselves were then removed (owner, 2026-09-17).** Opening the
apps was the whole point: a row that lands the coach in a browser is slower
than the app's own icon on their home screen. With deep linking impossible, the
rows cost a tap and returned nothing, so they came out. Taso stays, because
Taso has no app and the browser genuinely IS the destination.

**What the test did establish** is worth keeping. After signing in, a coach
lands on `https://<club>.myclub.fi/flow/` - the club dashboard, with attendance
and events on it. The central login we can hardcode is two steps short of that.
So the club-subdomain setting still earns its place, but for landing the coach
where they work rather than for opening anything.

### 7.7 Sources

- myClub API docs, https://taikala.github.io/myclub-api-docs/fi
- myClub: sovellusrajapinta, https://docs.myclub.fi/article/1432-sovellusrajapinta
- myClub: toimihenkiloiden mobiilisovellus, https://docs.myclub.fi/article/1161-mobiilisovellus
- myClub: API-rajapinta / jarjestelmaintegraatiot, https://www.myclub.fi/uutiset/api-rajapinta-jarjestelmaintegraatiot/
- myClub: lasnaoloseuranta, https://www.myclub.fi/ominaisuudet/lasnaoloseuranta/
- myClub Coach on Google Play, https://play.google.com/store/apps/details?id=fi.myclub.coach

---

## 8. Target architecture (draft, 2026-11-30)

Draft written after the PePo / Etelä-Karjala regional coach demo, where a Taso connection
for centralised player lists and games was named the app's biggest limitation. Context and
ordering: UNIFIED-ROADMAP.md, "After the PePo demo (2026-11-30)". Nothing here is built or
scheduled. Phase 1 is possible with what exists publicly (section 2); Phase 2 is not.

> **2026-12-02: Phase 2 is closed for the foreseeable future** - Palloliitto says writing
> to Taso through interfaces is not possible and not expected (section 11). The plan is
> Phase 0 (manual copy, worth optimising) plus Phase 1 (read, club key). Phase 2 is kept
> below as history. Phase 1's fields: section 12.

```mermaid
flowchart LR
  subgraph P0["Phase 0 - today, no connection"]
    C0[Coach records match in MatchOps] --> PK[Pöytäkirja view: Taso's fields in Taso's order]
    PK -->|coach types by hand, PalloID or match code| T0[(Taso web UI)]
  end
  subgraph P1["Phase 1 - read, club's own REST key"]
    A[Club admin: club key in MatchOps club settings] --> S[Taso connection service: Supabase Edge Function + scheduled job, EU Stockholm, key encrypted server-side]
    S -->|getTeams, getMatches, getMatch - daily + on demand, 1-min cache floor| TR[(Taso REST)]
    S --> DB[(MatchOps Postgres: clubs, teams + Taso team_id, fixtures + Taso match_id, minimal players)]
    DB -->|SyncedDataStore, local-first, offline on game day| APP[Coach's app: games prefilled]
    APP -.->|after referee confirms in Taso| CMP[Compare official result]
  end
  subgraph P2["Phase 2 - write: CLOSED 2026-12-02, not expected"]
    APP2[MatchOps] -->|lineup >= 4 h before, live events, result after| TW[(Taso write interface - does not exist publicly)]
    TW --> REF[Referee still confirms in Taso]
  end
  P0 --> P1 --> P2
```

| Phase | What happens | Needs | Possible today? |
|-------|--------------|-------|-----------------|
| **0 - today** | Coach records the match in MatchOps; the Pöytäkirja view shows Taso's fields in Taso's order; the coach types them into Taso in the browser (PalloID or match code). | Nothing. | Yes - shipped. |
| **1 - read** | Club admin enters the club's own Taso REST key in MatchOps club settings. A new MatchOps "Taso connection" service in Supabase (EU, Stockholm; Edge Function + scheduled job; key stored server-side encrypted, never in the app) polls Taso REST (`getTeams`, `getMatches`, `getMatch`; daily + on demand, 1-minute cache floor) into club-level tables in MatchOps Postgres: clubs, teams (with Taso `team_id` mapping), fixtures (with Taso `match_id`), minimal player data (name, shirt number, Taso `player_id` - no birthdays, heights or weights). Coaches' apps sync them via the existing SyncedDataStore (local-first, works offline on game day); games arrive prefilled. After the referee confirms the result in Taso, the official result can be compared with the app's. | The club's REST key (server-to-server), a backend service, the centralised model below. | Yes, technically - with a club key. |
| **2 - write** *(closed 2026-12-02)* | MatchOps -> Taso: lineup at least 4 h before kick-off, live events during the game (goals, assists, substitutions, cards), result after. The referee still confirms in Taso. | A write interface, which Palloliitto says is not possible and not expected (section 11). | No, and not expected. |

**Prerequisite for Phase 1 (originally "for both Phase 1 and Phase 2"): the centralised model.** Today MatchOps is one
coach per account. Taso data is club data, so it needs:

- **Club accounts**, and **teams shared by several coaches**.
- **Roles**: club admin (holds the key, maps teams, assigns coaches) and coach.
- **A data processing agreement with the club**: the data is children's, so player fields
  stay minimal (see Phase 1) and the club is the controller.
- **Terms from Palloliitto / Torneopal** permitting a third-party SaaS to hold club keys on
  the clubs' behalf (open question in section 5; myClub's precedent suggests yes).
  **Answered 2026-12-02 (section 11):** the club's main user accepts Taso's terms and the
  club decides who it gives the key to, and is responsible for it.
- **Torneopal's API support cost**, which is not in standard pricing (section 2).

**Optional side: club-management systems.** If a collaboration happens, Jopox or myClub
could be a source for players and attendance alongside Taso (myClub's API: section 7;
Jopox: not investigated). Same shape as Phase 1: read-only, club key, server-side.

## 9. Access control in Taso (researched 2026-11-30)

Question: how is it controlled what one coach sees and can do in Taso? Is it the club key?
Is the club layer already in Taso, so that MatchOps could replace the Taso UI for coaches?
Public sources only (no logins); each claim is tagged with its source number (list at the
end of the section). **Confirmed** = stated in a source. **Inferred** = our reading,
marked as such.

### 9.1 Short answer

- **No, it is not the club key.** A coach's access is a personal login (PalloID +
  password) scoped by which teams he is attached to *inside Taso*. The club REST key is a
  separate, read-only, club-wide credential with no notion of a user.
- **Yes, the club layer exists in Taso** - club Taso main user, team main user, "Vastuu"
  officials - but only inside Taso's own UI. Nothing in the public API exposes it in a way
  a third party can use to act for a coach.
- **So MatchOps can replace the Taso *read* view for coaches** (with the club key and its
  own coach-to-team permissions), **but not the write side** (lineups, live events,
  reports) without a partner interface from Palloliitto + Torneopal that authenticates the
  coach himself. **2026-12-02:** no such interface exists or is expected (section 11), so
  the write side stays in Taso's own UI.

### 9.2 Two systems, two layers (confirmed)

| | Pelipaikka (fin.ma.services) | Taso (taso.palloliitto.fi) |
|---|---|---|
| What it is | Palloliitto's registry: all player, official, coach and referee registrations, transfers, pelipassi, insurance [S5] | Competition system: team rosters, lineups, match reports, live tracking [S1, S5] |
| Login | email + own password; MFA from 26.10.2026 [S1] | 8-digit PalloID + password [S1, S2] |
| Source of truth for | **who a person is and which roles he holds in which club** (data "created and updated in Pelipaikka", synced to other systems in 1-2 days) [S1, S2] | **which registered persons are attached to which team**, and with what team rights [S3, S4] |
| Public API | none found | read-only club REST (section 2) + team JS widgets |

Pelipaikka's vendor was not identified from public sources (the domain is fin.ma.services);
no public or partner API for it was found.

### 9.3 Role model

**Pelipaikka, club level (confirmed, [S6], [S7]):**

| Role | Approved by | Can |
|---|---|---|
| Seuran pääkäyttäjä (club main user) | Palloliitto; only for the chair, board members or their nominees. Only Palloliitto can remove it. | reports, user-rights management (approves the roles below) |
| Seuran sihteeri | club main user | club details, registering club and team officials, requesting personal data |
| Seurakäyttäjä | club main user | transfers, amateur/hobby player registrations, coach registrations, personal data requests |
| Sopimuspelaajien käsittelijä, taloudenhoitaja | club main user | contract players; payments |

**Pelipaikka, person level (confirmed, [S8], [S9]):** a person with a PalloID adds a
*coach* or *team official* role (joukkueenjohtaja, huoltaja, taloudenhoitaja,
fysioterapeutti, lääkäri) to himself and sends it to the club; the club approves; the role
becomes active and reaches Taso the next day. An active role for the current year is
required before a Taso password can even be requested [S1]. Clubs repeat this every
pelipassi season (from 1 December) [S5].

**Taso, team level (confirmed, [S2], [S3], [S8], [S9]):**

- Login alone is not enough: "you must also be attached to at least one team. Your club's
  or team's main user can attach you." The coach-role article says the same: the official
  can log in "once the club's Taso main user has attached him to his team as an official".
- Attaching happens on the team's **Taustat** tab, "Liitä taustahenkilöitä seurasta"
  (pick from the club's registered officials, or by PalloID).
- Per-person flags on that tab:
  - **Pöytäkirja**: appears on the match report staff list.
  - **Vastuu**: "the same rights to the team's data as the main user".
  - **Tiedotteet**: receives Taso bulletins.
  - **Talous**: team treasurer.
- Each team has one **team Taso main user** ("manages the team's data and the access
  rights of the persons attached to the team"). The club's Taso main user can name him;
  after that the team main user / Vastuu persons can change him.
- One PalloID login manages *all* teams and roles attached to that PalloID [S2].
- Players are registered in Pelipaikka and attached to the team in Taso ("Liitä pelaajia
  seurasta", or by PalloID); Taso shows each player's pelipassi status, standard shirt
  number, captain, position, overage/dual-registration permits [S4].
- Team entries to competitions are done by the club with club credentials in Taso [S5].
- Match-day roles (section 4): the home team's responsible person or anyone holding the
  match-specific code runs LIVE; the referee unlocks lineups with a day code and confirms
  the report.

**Team credentials (partly legacy).** An older club guide (LePa, undated) logs into Taso
"with the code delivered with the team's registration", one shared login per team [S10];
the Taso API article still speaks of logging in "with the club's or the team's
credentials" [S11]. The current login article says PalloID + password applies to all
individual actors including referees [S2]. **Inferred:** shared team codes are being or
have been replaced by personal PalloID logins plus team attachment; whether any shared team
login still works today is not stated publicly.

**What each role sees (inferred from the above, not documented as a matrix):** a team
official sees and edits only the teams he is attached to (roster, lineups, match reports,
staff); Vastuu/team main user additionally manages who else is attached; the club Taso
main user sees all the club's teams, registers teams to competitions and is the one who
can open the REST key [S11]. No public page lists read rights field by field (for example
whether a plain Pöytäkirja official sees players' birthdays).

### 9.4 The API has no user layer (confirmed, with the inferences marked)

- **Club tier:** only the club main user gets the REST key, after accepting terms; the key
  covers "the club's teams' data" [S11]. It is to be used only server-to-server, never in
  an app [S12]. Every method is GET (section 2).
- **Team tier:** the team login's "API" menu gives JavaScript widgets only (match list,
  table) - **there is no team-scoped REST key** [S11].
- **No OAuth, SSO, user tokens, delegated access or "act on behalf of a user"**
  mechanism appears anywhere in the REST help or the support articles [S11, S12]. No
  POST methods exist.
- **What the key can tell about team officials:** `getTeam` returns an `officials` array
  with `official_id`, `first_name`, `last_name`, `official_role` (e.g. "Huoltaja") [S12].
  It does **not** document the PalloID, an email, or the Vastuu / team-main-user flags.
  **Inferred:** `official_id` is a Taso-internal id (the example is 5 digits, PalloIDs are
  8), so it cannot be matched to a person who signs into MatchOps without a PalloID
  lookup that does not exist publicly.
- `getMatch` lists `lineup_officials`, `rights`, `allow_match_edit` and
  `allow_referee_edit` with no description, and `getCompetitions` has an `owner=me`
  filter ("current user") [S12]. **Inferred:** the key is linked internally to the account
  that created it, and Taso has per-match permission data, but none of it is documented
  as usable by a third party. Worth asking Torneopal about, not worth building on.

So per-coach, per-team enforcement exists **only inside Taso's UI**, keyed to the PalloID
session. Anyone holding the club key reads every team of the club; the key cannot be
narrowed to one team or one coach.

### 9.5 Precedent

None found of a third party writing to Taso or acting as a coach-facing Taso UI. myClub and
ASIO (section 3) both use the club key, one way, read-only; ASIO's onboarding lists
"käyttöoikeushallinto kytkennät" (access-rights wiring) and "API key activation for the
club", i.e. permissions live in ASIO, not in Taso [S13]. myClub likewise maps teams by hand
inside myClub.

### 9.6 What "replacing the Taso UI for coaches" would take

**Read side - possible with what exists (Phase 1 in section 8):**

1. The club main user opens the REST key in Taso and enters it in MatchOps; it lives only
   in the MatchOps backend (section 2 terms).
2. **MatchOps must own the coach-to-team permission itself.** The key is club-wide, so
   MatchOps becomes the party that keeps team A's coach out of team B's children's data.
   That means: club accounts, a MatchOps club admin role, and an explicit
   "coach X may see Taso team Y" assignment made by that admin (as myClub and ASIO do).
3. Taso's officials list (`getTeam` -> `officials`) can only be a **hint** for that
   assignment (name + role per team, no PalloID or email), never the authority: a name
   match does not prove the signed-in MatchOps user is that person. The club admin
   confirms.
4. Data processing agreement with the club (the club is controller; MatchOps processes
   children's data and enforces the per-team scoping), plus Palloliitto/Torneopal terms
   that permit a third-party SaaS to hold the key (open question in section 5).

**Write side - needs a partner interface, and the right shape matters:**

> **2026-12-02: moot for the foreseeable future.** Palloliitto says no write interface
> exists or is expected (section 11). Kept as the analysis of what it would have taken.

- Taso already enforces who may write what (team attachment, Vastuu, match code, referee
  day code, 4-hour lineup deadline, Tarkistettu lock). The clean way to keep that is for
  the **coach to authenticate to Taso himself** and MatchOps to call a write API with
  *his* token: for example OAuth/OIDC "sign in with PalloID" with consent, returning a
  user-scoped token. Taso then keeps enforcing permissions exactly as in its UI.
- The alternative - a MatchOps service key plus "act as PalloID N" - moves enforcement
  to MatchOps and would require Palloliitto to trust MatchOps' role mirror; less likely to
  be accepted and a bigger liability for us.
- MatchOps must never collect coaches' Taso passwords to drive the UI (terms, security;
  Pelipaikka is also moving to MFA [S1]).
- Contractually: Palloliitto (organiser and data owner) agrees to it, Torneopal builds or
  opens it (API work is "not included in the standard pricing", section 1), and each club
  signs the DPA.

**What stays in Palloliitto's systems regardless:** registering persons and roles
(Pelipaikka), pelipassi and transfers, attaching players and officials to teams (Taso),
referee confirmation. MatchOps would replace the coach's *day-to-day* Taso screens at
most, not the registry or the club main user's work.

**Questions to add to the one email (section 5, step 1):** *(2026-12-02: question 1 answered
no by Palloliitto, section 11; questions 2-3 are unanswered and matter only for route A's
team scoping - ask Torneopal if a read trial goes ahead.)*
1. Is there, or is there planned, any user-authenticated (PalloID-based) API, read or
   write, that a coaching app could use?
2. Can a REST key be scoped to one team, or can `getTeam` return officials' PalloIDs and
   Vastuu/main-user flags so a club-authorised app could mirror Taso's team assignments?
3. What do the undocumented `rights` / `allow_match_edit` fields mean?

### 9.7 Sources (section 9)

- [S1] Palloliitto: Kuinka kirjaudutaan Palloliiton eri järjestelmiin?, https://tuki.palloliitto.fi/fi/support/solutions/articles/103000240734
- [S2] Palloliitto: Kuinka kirjaudun Tasoon?, https://tuki.palloliitto.fi/fi/support/solutions/articles/103000036807
- [S3] Palloliitto: Kuinka taustahenkilöitä hallinnoidaan Tasossa?, https://tuki.palloliitto.fi/fi/support/solutions/articles/103000036812
- [S4] Palloliitto: Kuinka pelaajatietoja hallinnoidaan Tasossa?, https://tuki.palloliitto.fi/fi/support/solutions/articles/103000036811
- [S5] FC Honka: Joukkueenjohtajan opas 2026 (sections 11-14, TASO and Pelipaikka), https://fchonka.fi/wp-content/uploads/2026/02/JoukkuenjohtajanOpas_2026.pdf
- [S6] Palloliitto: Kuinka haen seuran käyttöoikeuksia Pelipaikkaan?, https://tuki.palloliitto.fi/fi/support/solutions/articles/103000036819
- [S7] Palloliitto: Kuinka käyttöoikeushakemus käsitellään?, https://tuki.palloliitto.fi/fi/support/solutions/articles/103000036820
- [S8] Palloliitto: Kuinka lisään itselleni joukkuetoimihenkilöroolin?, https://tuki.palloliitto.fi/fi/support/solutions/articles/103000036795
- [S9] Palloliitto: Kuinka lisään itselleni valmentajaroolin?, https://tuki.palloliitto.fi/fi/support/solutions/articles/103000036822
- [S10] LePa: Toimihenkilöopas, TASO-järjestelmän käyttäminen (PDF, undated), https://bin.yhdistysavain.fi/1592044/00K3wwro4WiauGVXIeFV0YS0Jj/Toimihenkil%C3%B6opas-TASOn%20k%C3%A4ytt%C3%A4minen.pdf
- [S11] Palloliitto: Tason rajapinta, https://tuki.palloliitto.fi/fi/support/solutions/articles/103000036813
- [S12] Taso REST help (getTeam `officials`, getMatch fields, getCompetitions `owner`), https://spl.torneopal.net/taso/rest/help
- [S13] ASIO: Palloliiton TASO - Asio ottelusiirrot ja API-rajapinta (PDF), https://www.asio.fi/pdf/Palloliiton_TASO_Asio_ottelusiirrot_ja_API-rajapinta.pdf
- Palloliitto support, Taso and Pelipaikka categories (article index), https://tuki.palloliitto.fi/fi/support/solutions/103000097971 , https://tuki.palloliitto.fi/fi/support/solutions/103000083916

## 10. The owner's target: Taso as it is, coaches sign in with PalloID (route B, 2026-12-01)

> **Superseded 2026-12-02: route B is closed for the foreseeable future.** Palloliitto's
> Head of IT answered that writing to Taso through interfaces is not possible and not
> expected, and offered nothing user-scoped: own-club read with the club's key is what
> exists (section 11). The section below is the 2026-12-01 target, kept as history. The
> current position is at the top of this document; the realistic integration is route A,
> read-only (section 12).

**The idea (owner, 2026-11-30/12-01):** keep Taso exactly as it is. Clubs keep granting
rights in Taso the way they do today (Palloliitto approves the club main user, who
approves team main users, who attach coaches and staff with their flags; see 9.3). A coach
opens MatchOps, presses **"Kirjaudu PalloID:llä"**, and gets access to exactly the teams,
games and players he can see in Taso, with his own rights. MatchOps is the coach's
game-day interface on top of Taso; Taso stays the registry and keeps enforcing the
permissions.

**The flow:**
1. The coach presses "Kirjaudu PalloID:llä" in MatchOps. He signs in on Palloliitto's own
   page (OAuth 2 / OpenID Connect, like "Sign in with Suomi.fi" or Google); the password
   never reaches MatchOps.
2. Taso tells MatchOps who he is and which teams he is attached to, with which flags
   (Pöytäkirja, Vastuu, ...): a user-scoped token.
3. MatchOps reads his teams' fixtures and players with that token, keeps them locally
   (local-first, works offline on game day) and syncs them across his devices.
4. Before the game MatchOps sends the lineup; after it the match report (goals,
   substitutions, cards, result) goes to Taso with his rights. The referee still confirms
   in Taso.

**What MatchOps would NOT need on this route:** its own club layer, a club REST key, a
club admin role in MatchOps, or any duplicate admin work by the club. Data protection
stays where it is today: Taso decides who sees which children's data.

**What it needs from Palloliitto and Torneopal (none of this exists publicly, see 9.4):**
1. PalloID as an identity provider for third-party apps (OAuth 2 / OIDC, with consent).
2. A user-scoped API: the signed-in person's teams, fixtures and players, scoped by his
   Taso rights.
3. Write methods with the same token: lineup (by the 4-hour deadline) and the match
   report.
4. An agreement: Palloliitto as organiser and data owner agrees, Torneopal builds or opens
   it (API support is outside standard pricing, section 1), and the terms say what a
   third-party app may store.

**Why Palloliitto might want it:** coaches would fill Taso better and earlier, because it
happens as part of the game day instead of as a separate chore; Palloliitto gets a better
coach experience without building or maintaining a new app; other providers (Jopox,
myClub) could later use the same interface, so it is not a favour to one vendor. The
undocumented `rights`, `allow_match_edit` and `owner=me` fields (9.4) hint that a
user-level model may already exist behind the REST API, which would make this smaller
than it sounds. That is an inference until Torneopal confirms it.

### 10.1 The three routes compared

| Route | How MatchOps knows a coach's teams | Needs | Status |
|---|---|---|---|
| **B. Taso's own permissions (target 2026-12-01)** | the coach signs in with PalloID; Taso says which teams and rights | PalloID OIDC + user-scoped read/write API + agreement | **closed for the foreseeable future (2026-12-02, section 11)** |
| **A. MatchOps club layer** | the club admin assigns teams in MatchOps once; Taso's officials list is only a hint (9.6) | club accounts, roles, a club REST key held server-side, DPA with the club; read only | possible now - **the realistic integration (2026-12-02)**; fields: section 12 |
| **C. Jopox** | Jopox's existing club structure (clubs, teams, members, roles) | a collaboration with Jopox | depends on talks; read only, same limits as A (Jopox cannot write to Taso either) |

**Decision (owner, 2026-12-01; target overtaken 2026-12-02 - route B closed, section 11):** route B is the target. Do **not** build the MatchOps
club layer (route A) before the answers from Palloliitto/Torneopal and the Jopox talks are
in. A "lite" read trial is allowed meanwhile: one club key in one coach's account, that
coach's team only, no roles, on staging - it proves the connection and how much typing it
saves without the architecture change.

### 10.2 Who to contact, in this order

> **Status 2026-12-02:** Palloliitto has been reached and has answered. The owner asked
> Timo Valkeapää (Itäinen alue competition manager) on 2026-12-01 who to talk to; Jan
> Lodenius (Head of IT) answered on 2026-12-02 (section 11). The PalloID / user-scoped
> question (contact 2) is answered no. Still open: contact 1 (PePo's Taso main user, for a
> read trial with PePo's key), the Torneopal questions that matter for reading (team-scoped
> keys, `rights` / `owner=me`), whether the media-style agreement could cover a coaching
> app (Palloliitto), and Jopox (contact 4).

1. **PePo's own Taso main user** (inside the owner's club, first): may MatchOps read PePo's
   fixtures with the club key for a staging trial? Costs nothing, gives a concrete trial,
   and PePo's support strengthens the next conversations.
2. **Palloliitto** (organiser and data owner - decides the terms): preferably through a
   warm introduction from the PePo / regional people who saw the demo, to the person
   responsible for competition operations or digital services; the demo recording as an
   attachment. Main question: could PalloID sign-in and a user-scoped interface be offered
   to third-party coaching apps, and on what terms?
3. **Torneopal** (technical supplier, sales info@torneopal.com; tuki@torneopal.fi is user
   support): the meaning of `rights` / `allow_match_edit` / `owner=me`, whether an
   OIDC/PalloID login or write interface exists or is planned, team-scoped keys, and the
   price. Mention the Palloliitto contact.
4. **Jopox** separately, only after a company exists and with an NDA (roadmap, "After the
   PePo demo", item 4).

The questions in 9.6 ("Questions to add to the one email") are part of contacts 2 and 3.

### 10.3 Who to talk to at Palloliitto (researched 2026-12-01)

Public web sources only; nobody was contacted. Names appear here only where Palloliitto's own
pages or documents show them. The org charts give initials only, so initials are kept as
they are. Palloliitto's staff directory ([P1]) is a search box that only works in a
browser. The owner can look up full names and addresses there; this research did not
read them out of it.

**Confirmed facts**

*Where Taso sits in Palloliitto.* The org chart (updated 12/2025, [P2]) has a
**Kilpailutoiminta** (competition operations) unit led by the *Kilpailutoiminnan johtaja*
(competition director) **P. Soini**. "Tulospalvelu, Taso" (results service and Taso) is one
of its basic processes. The same unit has a *Kilpailupäällikkö* (competition manager,
P. Lundström), a *Kehityspäällikkö* (development manager, H. Kylmäniemi), a
*Tulospalveluasiantuntija* (results-service specialist, S. Taurinen) and one regional
competition manager per area. The 1/2025 chart ([P3]) shows the same structure.

*The other units that matter* (same chart [P2]):
- **IT** sits under the secretary general (M. Casagrande), with an *IT-päällikkö*
  (IT manager), **J. Lodenius**. No unit or post is called "digital services" or "Taso
  product owner".
- **Jäsenpalvelut** (member services) sits in *Seurapalvelut* (club services). It has a
  *Jäsenpalvelupäällikkö* (member services manager, T. Sopanen) and four specialists.
  Seurapalvelut is led by **Timo Huttunen**, *seurapalvelujohtaja, apulaispääsihteeri*
  (club services director and deputy secretary general); the full name and title are on
  Palloliitto's 2026 Itä club-forum slides [P6].
- **Tiedolla johtaminen** (data and analytics): *Tutkimus- ja kehitysjohtaja* V. Inkilä,
  a data scientist and a data engineer.
- The website's contact-search filters include a subject "Digitaaliset jäsenpalvelut"
  (digital member services) [P1]. The org chart has no unit with that name.

*Support and data protection.*
- tuki.palloliitto.fi offers **only a ticket form** ("Lähetä tukipyyntö"), with no email or
  phone. Its categories are Pelipaikka, Taso, Tulospalvelu, e-Akatemia, Tiedolla johtaminen,
  shop, tickets, and "Muut asiat ja tietosuoja" [P7]. The Tason rajapinta article points to
  that same form for API questions. It also says "Hyväksymällä käyttöehdot saa
  käyttöoikeuden REST-rajapinnan kautta tarjottavaan dataan", but does not link the terms
  [P8]. The Itäinen alue 2026 team instructions send member-services questions (staff
  registrations, player passes, transfers) to the same portal [P5].
- Data protection: the personal-data privacy statement names the register contact as
  "Suomen Palloliitto / Tietosuoja", PL 191, 00251 Helsinki, **tietosuoja@palloliitto.fi**.
  It names no DPO. It covers Pelipaikka; Taso and PalloID are not mentioned. It says that
  access to "rajapintojen" (interfaces) and related services may be paid [P9].
- Palloliitto has no developer, partner or open-data channel or programme, and no public
  statement about third-party integrations. The only public descriptions of integrations
  come from the vendors (ASIO, myClub; see section 3).
- Main office: Urheilukatu 5, 00250 Helsinki, (09) 742 151 [P10].

*The regional level (Itäinen alue).* Palloliitto has four areas: Eteläinen, Läntinen, Itäinen
and Pohjoinen [P2] [P11]. The Itäinen alue staff, from the 12/2025 chart [P2] and the 2026
Itä club-forum slides [P6]:
- **Janne Pieviläinen**, *aluepäällikkö, Itäinen* (regional manager; per [P2] half-time,
  covering Itäinen and Pohjoinen, and also *vastuullisuuspäällikkö*, responsibility
  manager). His contact is published on Palloliitto's alueparlamentit page:
  janne.pievilainen@palloliitto.fi, +358 50 306 3557 [P4].
- **Timo Valkeapää**, *alueellinen kilpailupäällikkö* (regional competition manager).
  **Mika Järvinen**, *alueellinen kilpailuasiantuntija* (regional competition specialist).
- **Jaakko Pulkkinen**, *alueellinen seurakehityspäällikkö* (regional club development
  manager); **Anssi Viren** and **Paavo Kurkaa**, *seurakehittäjät* (club developers).
- Itäinen alue's elected regional parliament: chair Jutta Kurki, vice-chair Linda
  Häyrinen; Pieviläinen presents to it [P4].
- The 2026 Itä team instructions do not name the competition staff; they link to
  palloliitto.fi/kilpailut for "Itäisen alueen kilpailutoiminnon yhteystiedot" [P5].

*Torneopal (update to section 1).*
- Its own sites list **info@torneopal.com** (.com) and **info@torneopal.fi**,
  +358 44 987 7970, "Riihimäki & Helsinki" [T1] [T2].
- Its privacy statement gives the controller as "Sentinel Software SSW Oy / TorneoPal
  International, Temppelikatu 8, 11100 Riihimäki". It names **tuki@torneopal.fi** for data
  checks and deletion requests [T3].
- No named people, CEO, or sales or partnership contacts appear on Torneopal's own sites.
  The CEO name (Panu Hiltunen) comes only from business directories [T4].

**Inference (not confirmed)**
- **Etelä-Karjala belongs to Itäinen alue.** Palloliitto never states this on a page that
  was found. It follows from three things: the old Kaakkois-Suomi district competition
  manager (Veijo Vainikka) became Itäinen alue's kilpailupäällikkö in 2020 [P12];
  Palloliitto's southern-area job ad covers Uusimaa, Kymenlaakso and Päijät-Häme, which
  leaves out Etelä-Karjala (2019 ad, [P13]); and the Finnish Wikipedia lists Etelä-Karjala under
  Itäinen. The owner can confirm it from PePo's series in Taso (the `itajp26` competition).
- **The national owner of the Taso question is the Kilpailutoiminta unit**: the competition
  director, with the results-service specialist as the day-to-day Taso person. The org
  chart supports this, but no page calls anyone "Taso product owner".
- **PalloID and Pelipaikka** most likely belong to Jäsenpalvelut, which handles
  registrations and passes, together with IT. A PalloID sign-in for third-party apps
  would also need IT and Torneopal, and Tietosuoja for the terms.
- The privacy statement's "rajapintojen ... maksullista" wording suggests Palloliitto
  already expects interface access to be something it agrees on and may charge for. It is
  not a ban on such access.

**Recommendation**

Make the first contact regional: **Timo Valkeapää**, Itäinen alue's regional competition
manager, who runs the Taso side of PePo's series. If an introduction is needed, go through
**Janne Pieviläinen** (regional manager, the only published direct contact). The best route
is a warm introduction from the PePo / regional people who saw the demo. The ask is short:
the demo recording, the club-key question, and "who in Kilpailutoiminta owns Taso and its
interfaces?" Valkeapää can then forward the email to the competition director (P. Soini)
or the results-service specialist (S. Taurinen), who are his own line management. A
regional manager's forward carries more weight than a cold email to Helsinki.

The fallback is a direct ticket on tuki.palloliitto.fi, category "Taso" (or "Muut asiat ja
tietosuoja"), asking for the request to go to the Taso / interface owner in Kilpailutoiminta.
The data-storage part of the club-key question can go in parallel to
tietosuoja@palloliitto.fi. Contact Torneopal (info@torneopal.com) only after Palloliitto has
named a contact person (10.2).

**Sources (10.3)**
- [P1] Palloliitto: Henkilöstön yhteystiedot (contact search, subject filters), https://www.palloliitto.fi/palloliitto/yhteystiedot/henkilokunnan-yhteystiedot
- [P2] Palloliitto: organisation chart 12/2025 (PDF), https://www.datocms-assets.com/62562/1764661611-organisaatiokaavio-12-2025.pdf
- [P3] Palloliitto: organisation chart, updated 1/2025 (PDF), https://www.datocms-assets.com/62562/1738594197-organisaatiokaaviot-paivittyva.pdf
- [P4] Palloliitto: Alueparlamentit, https://www.palloliitto.fi/alueparlamentit
- [P5] Palloliitto: Itäisen alueen jalkapallon kilpailutoiminta, toimintaohjeet joukkueille 2026 (PDF), https://www-assets.palloliitto.fi/62562/1771937698-toimintaohjeet-2026-ita.pdf
- [P6] Palloliitto: Seurojen Ääni, Itä (forum slides incl. staff list) (PDF), https://www-assets.palloliitto.fi/62562/1770654189-seurojen-aani-2026-itainen-alue-perjantai.pdf
- [P7] Palloliitto tukipalvelu (home, ticket form), https://tuki.palloliitto.fi/fi/support/home
- [P8] Palloliitto: Tason rajapinta, https://tuki.palloliitto.fi/fi/support/solutions/articles/103000036813-tason-rajapinta
- [P9] Palloliitto: Henkilörekisterin tietosuojaseloste, https://www.palloliitto.fi/tietosuoja/henkilorekisterin-tietosuojaseloste
- [P10] Palloliitto: Yhteystiedot, https://www.palloliitto.fi/yhteystiedot
- [P11] Palloliitto: Ilmoittautumiset jalkapallokaudelle 2025 (four areas), https://www.palloliitto.fi/ajankohtaista/ilmoittautumiset-jalkapallokaudelle-2025-kaynnissa
- [P12] Palloliitto news archive: Itäisen alueen henkilöstö 1.1.2020 alkaen, https://uutisarkisto.palloliitto.fi/itaisen-alueen-henkilosto-112020-alkaen
- [P13] Palloliitto news archive: Palloliitto hakee seurakehittäjää eteläiselle alueelle, https://uutisarkisto.palloliitto.fi/palloliitto-hakee-seurakehittajaa-etelaiselle-alueelle
- Finnish Wikipedia, Suomen Palloliitto (secondary, area membership), https://fi.wikipedia.org/wiki/Suomen_Palloliitto
- [T1] TorneoPal (international site), https://www.torneopal.com/
- [T2] TorneoPal (Finnish site, contact), https://www.torneopal.fi/contactus
- [T3] TorneoPal: Tietosuojaseloste, https://www.torneopal.fi/tietosuojaseloste
- [T4] Profinder: Sentinel Software SSW Oy (directory, CEO), https://b2b.profinder.fi/haku/sentinel-software-ssw-oy/10289119 ; Vainu, https://search.vainu.com/company/289173/

**Visual:** the architecture map of this target (Finnish, private artifact, shareable by
the owner): https://claude.ai/artifact/7FWw1rxNK4Er4hZRoi8vNJ


### 10.4 Read trial implementation (2026-12-01)

The "lite" read trial allowed by the 10.1 decision is built on branch `feat/taso-read-trial`
and waits for a club key. One club's Taso REST key in **one coach's account**, that coach's
team only, no club layer, no roles, **staging only**, behind the per-account flag
`taso_trial`. The flag is granted to nobody. Without the flag and a key the trial does not
exist for an account, and the app shows nothing new.

**Pieces**

| Piece | Where | What it does |
|---|---|---|
| Migration 069 | `supabase/migrations/069_taso_read_trial.sql` | `taso_connections` (one row per account: the Vault id of the key and the picked Taso team; RLS on, no client access at all), service-role-only functions `taso_set_key` / `taso_get_key` / `taso_remove_key`, a trigger that deletes the Vault secret with the row, and `games.taso_match_id` (nullable). Applied to **staging**; **not applied to production**. |
| Edge Function `taso-sync` | `supabase/functions/taso-sync/` | For the signed-in user: checks the JWT, a rate limit (20 requests/min per user, fails closed) and the `taso_trial` flag, reads the key from Vault, calls Taso REST and returns a normalised, allow-listed payload (section 14). Actions: `status`, `teams`, `select_team`, `preview`, `tournaments`, `tournament_preview`. Mock mode: `TASO_MOCK=1` (below). Not deployed yet. |
| Mock fixtures | `supabase/functions/taso-sync/mock.ts` | Fictional club "Esimerkkiseura FC" (girls' team T2016, 12 players), a league group of six teams with 10 fixtures, a tournament with two groups; dates relative to today; full of fake noise (contacts, officials, other clubs' lineups, player statistics) for the allow-list test. |
| App | `src/taso/`, gear sheet on Home | "Taso-kokeilu" row (flag + cloud mode only): pick the Taso team, pick the MatchOps team, preview, import players and upcoming games; pick a tournament, import its games into a MatchOps tournament. Shows a "mock data" note in mock mode. |
| Key script | `scripts/taso-key.sh` | `set` / `status` / `remove` for one account on staging. |
| Tests | `src/taso/__tests__/`, `tests/fixtures/taso/` | Contract tests against **fictional** fixtures shaped like the real responses (section 14; no real response, no network), the allow-list test (every property the normalisers read is recorded and checked against the allow-list), and an end-to-end import from the mock. Staging smoke section 10 covers the SQL side. |

**How to enter a key** (staging; the owner, once a club gives a key)
1. Deploy the function to staging:
   `supabase functions deploy taso-sync --project-ref uncyxrffqrloypgjalzz --no-verify-jwt`.
2. Grant the flag to the trial account (SQL editor or Management API):
   `insert into public.account_features (user_id, feature) values ('<user-id>', 'taso_trial');`
3. `scripts/taso-key.sh set <user-id>` and paste the key at the hidden prompt. The script
   calls `taso_set_key` through PostgREST with the service role, so the key travels as a bound
   parameter. It never goes into SQL text (statement logs), the command line or the output.
   Running `set` again replaces the key in place.
4. In the app (signed in as that account, staging build): Home -> gear -> Taso-kokeilu.

**Mock mode** (no club key, no Taso, fictional data only; this is the mode to use until
Palloliitto answers the section 13 question)
1. `supabase secrets set TASO_MOCK=1 --project-ref uncyxrffqrloypgjalzz`, then deploy as in
   step 1 above. With the secret set, every Taso call is answered from `mock.ts`; the real
   fetch is not even wired in. Any other value, or no secret, means the real Taso.
2. Grant the flag (step 2) and give the account a **placeholder** key:
   `scripts/taso-key.sh set <user-id>` and type `mock` at the prompt (the key row is what
   holds the picked team; the value is never used in mock mode).
3. In the app the trial shows a "Testidataa" note. Pick "Esimerkkiseura FC T2016".
4. Back to real: `supabase secrets unset TASO_MOCK --project-ref uncyxrffqrloypgjalzz` and
   redeploy. Never set `TASO_MOCK` on production.

**What is fetched** (only when the coach opens the view or makes a choice; no polling, no
scheduled job)
- `getClub`: the club's own teams (`club.teams[]`), for the team picker.
- `getTeam(team_id)` for the picked team: its players (and the kit colour and crest).
- `getMatches(team, start_date, end_date)` for the picked team, from 60 days back to 240
  days ahead. The listing carries the scores, so `getMatch` is never called.
- `getCompetitions(current=1, competition_type=tournament)`: the tournament picker.
- For a picked tournament: `getCategories(competition_id, extra_fields=teams)` to find the
  categories the team is in, then `getMatches(competition_id, category_id)` for each (at most
  4), keeping only matches with the team as `team_A_id` / `team_B_id`.
- Never: `getMatch` (both teams' lineups, scorers, events), `getGroup` (all clubs' player
  statistics), `getPlayer`.

Each answer is cached for one minute per user (Taso's own cache floor). Parameter names
and envelopes follow the structure probe (section 14). Still unchecked: paging (`getMatches`
echoes `per_page` / `page` / `total_result_count`; one page is read) and whether
`competition_type` is honoured server-side (the function filters it again).

**What is returned and stored (data minimisation)**
- Players: Taso `player_id`, first name, last name, shirt number. Nothing else is even read:
  no birth year, height, weight, nationality, position, stats or officials. The allow-list
  test records every property the normalisers touch and fails on anything outside the
  allow-list (section 14).
- Fixtures: Taso `match_id`, date, time, venue name, city and coordinates, opponent team
  name, home/away, competition / category / group names, status, format (`period_count`,
  `period_min`) and, for played games, the final and half-time score.
- Team: name, kit colour (`kit_1_primary_color`) and crest URL, for club theming later (not
  stored by the import yet).
- Stored in MatchOps after an import: ordinary roster players (name, shirt number, first name
  as the nickname), and ordinary games (opponent, date, time, venue with its map pin,
  home/away, format when it is 1 or 2 periods, the MatchOps team, and for a tournament
  import the MatchOps tournament, found by name or created with Taso's dates) with
  `taso_match_id`. Taso player ids are not stored; a re-import matches players by
  name + shirt number, then by a unique name.
- Stored server-side: the key (Vault, encrypted) and the picked Taso team id. Taso's raw
  responses are not stored anywhere. The `call` echo in Taso's envelope, which may repeat the
  key, is never passed on.

**Import rules**
- Additive only: players are created or added to the chosen team, never deleted, renamed or
  re-numbered. A matched player the coach has archived is left alone.
- Only fixtures still to come become games: not played, cancelled, suspended or abandoned,
  and not before today. They are never marked played.
- A re-import finds the game by `taso_match_id`. It updates opponent, date, time, venue (and
  pin), home/away and format only while the game is untouched (not started, nothing recorded, not marked
  played). A game the coach has used is never changed.
- A tournament import uses the same rules, adds `tournamentId`, and links an untouched game
  that the league import already created (the team's `getMatches` lists its tournament games
  too) instead of duplicating it. It never changes players.
- `save_game_with_relations` writes `taso_match_id` when it inserts a game and never updates
  it, so the link set at import time stays (staging smoke checks this). On production the
  column does not exist yet; the RPC ignores the key there, so the client is safe on both.

**How to remove it**
- The key: `scripts/taso-key.sh remove <user-id>` (deletes the Vault secret and the row).
  Deleting the account removes both too (FK cascade + trigger). "Delete all cloud data"
  keeps the key, like the account's feature flags.
- The flag: `delete from public.account_features where user_id = '<user-id>' and feature = 'taso_trial';`
  The row disappears from the app after the next flag refresh (sign-in or app resume).
- The function: `supabase functions delete taso-sync --project-ref uncyxrffqrloypgjalzz`.
- Imported games and players are ordinary data; the coach deletes them like any other.
- The whole trial: revert the branch's commit. Migration 069 only adds objects; dropping
  them is `drop table public.taso_connections` (the trigger deletes the secrets),
  `drop function public.taso_set_key, public.taso_get_key, public.taso_remove_key, public.taso_connections_delete_secret`
  and `alter table public.games drop column taso_match_id`.

## 11. Palloliitto's answer (2026-12-02)

The owner asked Palloliitto's Itäinen alue competition manager (Timo Valkeapää) who to talk to about the Taso API. The answer came from **Jan Lodenius, Head of IT (IT-päällikkö), Suomen Palloliitto**, on 2026-12-02. In substance:

1. **Own club's data:** clubs that take part in the leagues can, at least for now, get their own club's data from the REST interface (the support article "Tason rajapinta", https://tuki.palloliitto.fi/fi/support/solutions/articles/103000036813). The terms are always accepted by the club's main user.
2. **Personal data warning:** the interface returns quite a lot of personal data, so **a club should think carefully about who it hands the key to.** (Not a prohibition on a third party holding it; the decision and the responsibility are the club's.)
3. **Other clubs' data:** available only under a **separate agreement, mainly for media companies**, with separate contract templates; this service **will probably become paid soon**.
4. **Writing to Taso:** he does **not believe it will be possible to write anything to Taso through interfaces**. It is not technically possible today, and he does not think Taso's development is heading that way.

**What it means:**
- **Route B (PalloID sign-in + user-scoped read/write, section 10) is closed for the foreseeable future.** The owner's target cannot be reached through Palloliitto as things stand. Keep it documented, not planned.
- **Writing to Taso stays manual.** The Pöytäkirja view (Taso's fields in Taso's order) remains the way results reach Taso; making that copy step as fast as possible is worth more than waiting for an API.
- **Reading is real, per club, with the club's consent.** Route A (a club key held server-side + MatchOps deciding which coach sees which team) is the realistic integration. A club must trust MatchOps with a key that exposes personal data: a data processing agreement with the club, data minimisation (section 2: no birthdays, heights, weights) and the key held only server-side are preconditions, not extras. What exactly MatchOps would read, never read, and how it handles it: **section 12**.
- **A new option: the media-style agreement** for data beyond one club. If such an agreement could cover a coaching app (fixtures and results for any team, probably without player personal data), MatchOps could prefill fixtures for every coach without collecting club keys. It is meant mainly for media companies and is likely to become paid; whether a coaching app qualifies, and what it would include and cost, is an open question to Palloliitto.
- **Route C (Jopox)** is unaffected for reading, and equally limited for writing.

**Decision (owner, pending):** the club-layer decision was waiting for this answer and the Jopox talks (section 10.1). Palloliitto's half is now in.

## 12. Data map: what MatchOps would read from Taso (2026-12-02)

For route A, the only realistic integration (section 11): the club's own REST key, read
only, own team only. This is the list to show a club before it hands over its key, and
the limit for any read trial. Field names are Taso REST names (section 2) where they are
known. Anything not listed under NEED or WANT is not read; the NEVER list names the
tempting ones explicitly.

**NEED - the minimum for the read trial**

| Data (own team only) | Taso source | Purpose |
|---|---|---|
| Team id | `team_id` (`getClub` `teams[]`, `getTeam`) | Map the Taso team to the MatchOps team once. |
| Team name | `team_name` | Show and confirm the mapping. |
| Player id | `player_id` (`getTeam`) | Match the same player on the next fetch, no duplicates. |
| First name, last name | `first_name`, `last_name` | The roster, without typing it. |
| Shirt number | `shirt_number` | Lineups and the Pöytäkirja view (Taso needs the numbers). |
| Match id | `match_id` (`getMatches`, `getMatch`) | Match the same game on the next fetch; update instead of duplicate. |
| Date, time | `date`, `time` (`time_zone`) | Create the game with its kick-off. |
| Status | `status` (Fixture, Planned, Played, Canceled, Reschedule, ...) | Show a cancelled or moved game; stop prefilling played ones. |
| Venue name and city | `venue_name`, `venue_city_name` (`getMatches`) | The game's location. |
| Venue coordinates | `venue_lat`, `venue_lon` (`getMatches`, confirmed 2026-12-03) | The map pin: the existing Maps link and departure time. No `getVenue` call needed. |
| Opponent team name | `team_A_name` / `team_B_name` (the other side) | The opponent, without typing it. Name only. |
| Competition, category, group (series) names | `competition_*`, `category_*`, `group_*` | Attach the game to the right season / league. |
| Period count and length | `period_count`, `period_min` (`getMatches`, confirmed) | Prefill the game format. |

**WANT - later, still own team only**

| Data | Taso source | Purpose |
|---|---|---|
| Final and half-time score of own played games | `fs_A/B`, `hts_A/B` (in the `getMatches` listing) | Compare the official result with the coach's own record. |
| Kit colour and crest of the own team | `kit_1_primary_color`, `crest` (`getTeam`) | Club theming. |
| Own team's tournaments | `getCompetitions` -> `getCategories` -> `getMatches` (section 14) | Prefill a tournament's games. |
| Own team's goals: minute and scorer | `goals` (`getMatch`) | Cross-check the coach's record. **Not in the trial**: `getMatch` returns both teams' lineups and scorers in one answer (section 14), so it is not called at all. |
| The group's standings table | `getGroup` `live_standings` | Show where the team stands. **Not in the trial**: the same answer carries every club's `player_statistics` (section 14). |
| Captain flag | `captain` (`getTeam`) | Prefill the captain in the lineup. |

**NEVER**

| Data | Why not |
|---|---|
| Birthdays, birth years (`birthday`, `birthyear`) | Personal data about children that MatchOps does not need. |
| Height, weight (`height`, `weight`) | Same. |
| Nationality (`nationality`) | Same. |
| Player season statistics | Not needed; the app keeps its own records. |
| Officials' and referees' personal details | Not needed. (Section 9.6: the officials list could at most hint a coach assignment; it is not read.) |
| Contact details (`contact_*`, `contact_info`, `contact_person`) | Adults' personal data (club, team and official contacts in `getClub` / `getTeam`). Not needed. |
| Opponent players' data: lineups, events, names | Not our team, not our data. |
| Other teams' rosters | Same. |
| Anything outside the own team | The club key covers all the club's teams; MatchOps reads only the team the coach is assigned to. |

**HANDLING**

| Rule | What it means |
|---|---|
| Key only server-side | Stored in Supabase Vault (EU); never in the app, never in logs. |
| No raw responses stored | Taso's responses are processed in memory; only the NEED / WANT fields above are kept. |
| Who sees the data | Lite trial: only the coach's own account. Later: only the coaches the club assigns to that team. |
| How often | Daily plus on demand; the 1-minute Taso cache is the floor. |
| Removing the key | Stops all fetching. |
| Deleting | The coach can delete imported players and games like any others. |
| Agreement | A written data processing agreement with the club before real use (the club is the controller). |
| Taso's terms | Taso's own terms (accepted by the club's main user) apply on top of these rules. |

## 14. Real response structure (probed 2026-12-03)

The owner, as a Pallopantterit club official, ran a **structure-only** probe against the real
Taso REST with the club's key (`~/taso-schema.py`, section 13: values never printed or
saved). Only field names and types reached MatchOps' side. Names below are exact; `[]` is a
list, `{}` an object. The read trial's function and mock fixtures follow this structure.

**Envelope.** Every answer is `{ call: {...}, <payload> }`. `call` echoes `method`,
`parameters`, `status` (`ok`), timing and, for lists, `per_page`, `page`,
`total_result_count`, `result_count`; `getGroup`'s also carries `error`, `error_message`.
The function never passes `call` on.

| Method (parameters used) | Payload | Fields (names only; **bold** = read by the trial) |
|---|---|---|
| `getClub` (none: the club key's own club) | `club` | club_id, name, abbrevation, city_*, www, crest, district*, home_venue_*, officials[], contact_name / address / zipcode / city / phone / email, category_groups[], **teams[]**: **team_id**, **team_name**, age_group, yob, gender, gender_fi, home_venue_*, status, sport_id, **primary_category** {competition_id/name, category_id, **category_name**, tournament_*, category_group_id, ...}, contact_name, contact_email, categories[] |
| `getTeam` (`team_id`) | `team` | **team_id**, **team_name**, club_*, contact_info {first_name, last_name, email, address, zipcode, city, phone, ...}, **crest**, crest_dark_bg, age_group, birthyear, gender, home_venue_*, **kit_1_primary_color**, kit_2_primary_color, kit_gk__primary_color, kit_*_front/back, contact_person {official_id, first_name, last_name, email, phone}, primary_category {...}, **players[]**: **player_id**, **first_name**, **last_name**, **shirt_number**, shirt_name, short_name, captain, position(_fi/_en), birthyear, height, weight, nationality(_3), inactive, added, removed, season stats (matches, goals, assists, playing_time, shots_*, ...), representation flags, licence; removed_players[] (same shape), officials[], officials_valmentaja[], officials_jojo[] (official_id, first_name, last_name, official_role, ...), categories[] (competition_*, competition_type, category_*), groups[] (competition_*, category_*, group_id, group_name, ...), suspensions[], sponsors[], invoices[], obstacles[] (team_obstacle_id, team_id, competition_id, date, date_end, description) |
| `getMatches` (`team`, `start_date`, `end_date`) or (`competition_id`, `category_id`) | `matches[]` (~303 fields each) | **match_id**, match_number, last_modified, competition_id / **competition_name**, category_id / **category_name**, group_id / **group_name**, round_*, phase_*, **date**, **time**, time_end, time_zone, club_A_* / club_B_* (name, crest, ...), **team_A_id**, **team_A_name**, **team_B_id**, **team_B_name**, **status**, winner, **fs_A/B**, **hts_A/B**, p1..p5 scores, referee_*, assistant_referee_*, secretary_*, delegate_*, venue_id, **venue_name**, **venue_lat**, **venue_lon**, **venue_city_name**, venue_area_*, playing_time_min, **period_count**, **period_min**, period_lengths_sec[], extra_period_*, live_*, stream_*, attendance, weather, ... |
| `getMatch` (`match_id`) | `match` | the getMatches fields plus lineups[] (**both teams**: player_id, player_name, first_name, last_name, shirt_number, start, captain, position, birthyear, per-match stats), lineup_officials[], goals[] (team_id, player_id, player_name, time_min, score_A/B, ...), bookings[], events[], substitution_events[], kits[] |
| `getGroup` (`competition_id`, `category_id`, `group_id`) | `group` | group_*, competition_*, category_*, period_count, period_min, teams[] (team_id, team_name, club_*, crest, standings figures), live_standings[] (team_id, team_name, current_standing, points, matches_played/won/tied/lost, goals_for/against, ...), player_statistics[] (**all clubs' players**: player_id, player_name, first_name, last_name, team_id, goals, assists, warnings, playing_time, ...), rounds[] |
| `getCompetitions` (`current=1`, `competition_type=tournament` or `league`) | `competitions[]` | **competition_id**, **competition_name**, competition_status, **competition_start_date**, **competition_end_date**, season_id, organiser(_name), **competition_type**, competition_location_* / city_*, competition_logo, categories[] |
| `getCategories` (`competition_id`, `extra_fields=teams` / `groups,teams`) | `categories[]` | competition_*, **category_id**, category_name, period_count, period_time_min, players_aside, team_count, competition_type, ..., groups[] (group_id, group_name, ...), **teams[]** (**team_id**, team_name, club_*, crest, ...) |
| `getNextMatches` | `matches[]` | empty in the probe |

**Data-minimisation finding.** The club key returns far more than the club's own roster:
**other clubs' players** (both lineups and scorers in `getMatch`, every club's
`player_statistics` in `getGroup`) and **adults' personal data** (club, team and official
contacts with e-mail and phone in `getClub` / `getTeam`), on top of children's birth years,
heights and weights. Hence a **strict allow-list** (the bold fields above, kept in
`TASO_ALLOWED_FIELDS` in `taso.ts`): the normalisers read nothing else, `getMatch` and
`getGroup` are not called at all, and a test proves it by recording every property read
against the noisiest fixtures. This also bears on section 13: whatever the agreement with
Palloliitto and the club, what MatchOps processes is limited to these fields.

**Tournaments are reachable with the club key.** `getCompetitions(current=1,
competition_type=tournament)` lists current tournaments; `getCategories(competition_id)`
gives their categories (with `extra_fields=teams`, the teams in each); and
`getMatches(competition_id, category_id)` returned one tournament's whole schedule (45
matches in one category). Filtered to the own team's `team_A_id` / `team_B_id`, that is the
team's tournament programme. The probe's `call` echo did not list `competition_type`, so the
function filters by it again.

**Useful extras found**
- **Venue coordinates** (`venue_lat`, `venue_lon`) and city in every match row: the map pin
  and travel time without `getVenue` or a geocoding lookup.
- **Format** (`period_count`, `period_min`; categories also have `period_time_min`,
  `players_aside`): prefills the game format.
- **Team kit colours and crest** (`kit_1/2/gk__primary_color`, `crest`, `crest_dark_bg`):
  club theming could start from Taso. The trial returns `kit_1_primary_color` (as `#rrggbb`)
  and the crest URL, not yet used.
- **Team obstacles** (`obstacles[]`: date, date_end, description): the team's reported
  unavailable dates; a possible later calendar hint. Not read by the trial.
- Half-time scores (`hts_A/B`) are in the listing too.

**Corrections to earlier assumptions (sections 2, 10.4).** There is no `getTeams` call in
the trial: a club key's own teams come from `getClub` `teams[]`. `getMatches` takes the team
as `team` (not `team_id`). Scores need no `getMatch` call.
