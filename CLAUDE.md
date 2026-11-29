# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Production status (read this first)

**Muster is live in production at `muster.hauge.rocks` and has been released to
employees** — real students and the scheduler use it daily. Treat every change from
here on as high-stakes: keep diffs minimal and well-tested, avoid destructive
migrations or mass rewrites, and give extra scrutiny to anything touching auth, the DB
schema, the roster import, or performance-sensitive paths (a quadratic roster-read
regression already caused a same-day outage, v0.96 — see the Changelog). When a change
is risky or hard to reverse, confirm with the user before proceeding.

## Current state

Phase 1 done; Phase 2 built; Phase 3 done; Phase 4 built; **edit-window enforcement
done**; **guided student form-flow done** (a Google-Forms-style wizard with `/me` as the
hub — intro → course-schedule → availability → travel → exit, plus an SL-only closes step;
status flips to submitted only at the exit step; see `docs/architecture.md`): Next.js
scaffold, full TDD
toolchain, DB schema + migrations, the **pure-domain rules engine**, **Google sign-in
(Auth.js v5)**, **roster import + sign-in linking**, the **student availability form**
(`/availability`: weekday/weekend grid, every-weekend opt-in, desired-hours, live
validation, draft/submit with server-side re-validation), **weekend auto-assign +
flag persistence** + `travel_late` flagging (Phase 3), the **Google Drive proof
relay** + the student evidence pages — now **split** into `/course-schedule` (course
schedule + mandatory extracurriculars) and `/travel` (travel excusals); `/evidence`
redirects to `/course-schedule` (Phase 2), and the **admin views** (Phase 4): the
response dashboard (`/admin/responses`), the per-student view
(`/admin/students/[email]`), **non-response tracking** (`/admin/non-responses`), and a
**responses export** — an in-app CSV download plus a **running `Muster Responses` Google
Sheet** in the Drive folder. **Sign-in tracking + analytics** (v1.06): a throttled
`students.last_seen_at` stamped from the `getAppSession` seam records who has logged in
(distinct from who submitted); the per-student view has a Last seen card (timestamp or
"Never logged in"), and `/admin/analytics` reports the signed-in funnel + recency (see
`docs/architecture.md`). The roster import reads **one sheet of the PC & Training
Tracker** (v0.86; one sheet per dining unit, default **Gordon**, `.xlsx` or a `.csv`
export of a single sheet). **Being listed on the sheet is what puts someone on the
roster**, and dropping out of it is what takes them off; the sheet's **Status** column
is an administrative marker that says nothing about roster membership, so it is
deliberately **not read at all**. The active surfaces (response list, export,
non-response tracking) filter to `onRoster: true` so people who left drop out (their
submission stays in the DB). Because a departure is inferred from an absence, the
**absence guard** is **all-or-nothing**: if more than **20%** of the roster would be
taken off, the whole import is refused before anything is written (no rows changed, no
audit row), until an admin re-runs with the override. Admins import from the UI at
**`/admin/roster`** (upload → the same idempotent importer, parsed in memory, never
written to disk; renders the summary, or the refusal with the list and the override);
the CLI remains for scripted use. The old two-sheet PCPL workbook still imports (the
sheet picker falls back to `People Coming`).
The Drive relay + the running sheet are **confirmed live**. The **magic-link fallback**
(auth for users Google rejects) is built (PLAN §11). Ops hardening is largely done:
security-audit remediation (v0.26), production env guard (`env-guard.ts`, v0.25), and
CI/CD (v0.27 — GitHub Actions quality gate on push + SSH deploy on `v*` tag, verified
against the `/api/health` DB-probe endpoint on the box's loopback bind (Cloudflare Bot
Fight Mode blocks the runner from the public URL); setup in `docs/deploy.md`), prod
DB switched to the host's central MariaDB + scripted nightly backups (v0.29). The
production deploy is live and the **nightly backup cron is installed** on the box
(`/usr/local/sbin/backup-mariadb`, root crontab, 03:17 daily).
**Schedule change requests done** (roadmap 3.1, v0.48-0.49): the always-available
`/change-requests` mini-flow (not window-gated; rolling 3-per-24h cap; withdrawable),
admin review via the **unresolved queue** at `/admin/change-requests` + the per-student
page (resolved checkboxes on both; rows and digest lines deep-link to the anchored
request), and a daily digest email to the admin-configured recipients, sent by the
**in-app scheduler** (`src/instrumentation.ts` starts it; due at 7:00 America/Chicago,
compare-and-set claim on the last-run stamp, catch-up after downtime; no host setup).
The token-authenticated `POST /api/cron/change-digest` (`CRON_SECRET`) remains as a
manual fallback trigger, and `/admin/email-settings` shows the last run + run health
(docs/deploy.md §7).

**Semesters done** (issue #40, 1.48 to 1.61; `docs/semester-domains-plan.md`): the app
runs in **terms**. Every per-semester table carries a `term_id`; `students` is only the
person, and their position, roster flag and group are per term in `term_members`.
Students always work in the **current** term; an admin can select another in the header
and work in it fully (a banner shows while they do). A new semester is started from
`/admin/terms`: it copies positions, blocks, roster settings and the roster, starts
with empty forms and no groups, and leaves the earlier semester untouched and still
editable. Each term has its own Drive folder and sheets. The rollover order is in
`docs/semester-rollover.md`.

**Per-subsystem architecture notes live in `docs/architecture.md`** — feature layering
and module seams for the Tier 2 features (2.1–2.5), SL weekend-close picking (3.2),
schedule change requests (3.1),
edit-window enforcement, the Drive folder layout, admin views, the evidence/Drive relay,
the availability form, the wizard form-flow + unified navigation, groups & form windows,
the magic-link fallback + email/digest settings, the test-account manager, the
roster import, and the two design systems (student 1.64, admin 1.67). **Read the relevant section before editing a subsystem, and update it
alongside code changes** (same rule as PLAN.md).

Auth surfaces: `/signin`, protected `/me` and `/admin`, `/api/auth/[...nextauth]`,
plus the **magic-link** `/magic/redeem`. Google OAuth client must list the redirect URI
`<base>/api/auth/callback/google` (localhost and `https://muster.hauge.rocks`). JWT
sessions (no DB adapter) resolve through `getAppSession()` in `src/lib/auth/session.ts` —
the method-agnostic seam **both** Google and magic-link plug into (`method` is carried on
the JWT). **Admin = `ADMIN_EMAILS` env allowlist OR the roster-imported `admin_users`
table** (computed in `getAppSession`).

For local testing (incl. Playwright MCP), a **dev-login bypass** at `/dev-login`
signs in as any `@wisc.edu` email without OAuth — a Credentials provider gated by
`DEV_LOGIN_ENABLED` and **never** honored when `NODE_ENV=production`
(`isDevLoginEnabled` in `auth/policy.ts`). Run `DEV_LOGIN_ENABLED=1 npm run dev`.

- `PLAN.md` — the authoritative spec. Treat it as the source of truth for domain
  rules, data model, auth, and architecture. **When behavior changes, update PLAN.md
  (and its Changelog + version) alongside the code.**
- `docs/architecture.md` — the per-subsystem layering notes (see above).
- `docs/wireframes/*.html` — static HTML mockups of admin surfaces. They use CSS
  custom properties (`--color-*`, `--font-sans`, `--border-radius-*`) and Tabler
  icons (`ti ti-*`); design references, not wired-up components. They predate the
  admin design system (1.67), which is what the console actually looks like.

### Settled stack decisions (beyond PLAN.md §14)

- **ORM:** Drizzle (`drizzle-kit` migrations in `drizzle/`).
- **Tests:** Vitest (unit/integration), Testing Library (components), Playwright (E2E).
- **Reverse proxy/TLS:** the **host Apache** (it fronts every site on the box)
  with the vhost in `apache/muster.conf` (certbot TLS, security headers,
  `ProxyPreserveHost` + `X-Forwarded-Proto`). The compose stack has **no proxy
  container**; the app binds loopback-only `127.0.0.1:3000`.
- **Prod DB:** the **host's central MariaDB** — `app`/`migrate` run with
  `network_mode: host` and connect to `127.0.0.1:3306` (no db container in prod,
  no MariaDB config changes; compose pins `HOSTNAME=127.0.0.1` so Next stays
  loopback-bound). **Two localhost-only accounts** (least privilege): the app's
  `DATABASE_URL` user (`musteru`) is **DML-only** — it can never ALTER/DROP —
  while the one-shot `migrate` service uses `MIGRATE_DATABASE_URL` (`musterm`,
  ALL on `muster.*`). Note: `drizzle-kit migrate` exits 1 **silently** on SQL
  errors (docs/deploy.md §5 has the troubleshooting probe). Local dev keeps the
  `compose.dev.yaml` container. Central-instance backups:
  `ops/backup/backup-mariadb.sh` (root cron; install notes in the script header).
- **Magic-link email:** Resend (abstract behind an interface until Phase 2/3).
- **Weekend cycle-averaging:** both weekend days are summed, then ×0.5 under A/B
  (×1.0 with the every-weekend opt-in). See `src/lib/domain/capacity.ts`.
- **Icons:** Font Awesome **Pro Kit** as an npm package (`@awesome.me/kit-925f6dce39`,
  with `@fortawesome/react-fontawesome` + `fontawesome-svg-core`). **Import icons by
  name from a style subpath** (e.g. `@awesome.me/kit-925f6dce39/icons/classic/regular`
  → `faDownload`) — **never** `byPrefixAndName`, which bundles the *entire* icon library
  and stalls the build. The private registry + scopes live in the committed `.npmrc`,
  which reads the **install-time-only** token from `FONTAWESOME_PACKAGE_TOKEN` (an env
  var locally; a **BuildKit secret** mounted into the Docker `deps` stage via compose
  `secrets.fa_token` — never baked into an image or needed at runtime). `app/layout.tsx`
  sets `config.autoAddCss = false` + imports the FA core CSS (SSR anti-flash).

## Commands

```bash
npm run dev            # next dev (needs a DB; see local setup below)
npm run build          # production build (standalone output for Docker)
npm test               # vitest run (all unit/integration tests)
npm run test:watch     # vitest in watch mode (TDD loop)
npx vitest run src/lib/domain/time.test.ts   # run a single test file
npm run test:e2e       # playwright (auto-starts dev server)
npm run typecheck      # tsc --noEmit
npm run lint           # eslint (next + prettier)
npm run format         # prettier --write

# Database (MariaDB)
docker compose -f compose.dev.yaml up -d     # local DB on localhost:3306
npm run db:generate    # generate a migration from schema changes
npm run db:migrate     # apply migrations
npm run db:seed        # upsert canonical position/block config
# Import the roster from the CLI (PII; gitignored) — or upload on /admin/roster.
# Call tsx directly when passing flags: `npm run` swallows --by/--sheet as npm's own.
npx tsx src/scripts/import-roster.ts "PC & Training Tracker 26-27.xlsx" --by you@wisc.edu
npx tsx src/scripts/import-roster.ts tracker.xlsx --sheet Carson --allow-mass-deactivation
```

Local dev setup: `cp .env.example .env.local`, start the dev DB, then
`npm run db:migrate && npm run db:seed && npm run dev`. Production deploys via
`docker compose up -d --build` (one-shot migrate + app, host-networked against the
host's central MariaDB; the host Apache proxies muster.hauge.rocks to the app's
loopback-bound 127.0.0.1:3000).

## UI verification

When changing frontend code, use the Playwright MCP server to open the running
app on localhost, take a screenshot, and visually confirm the change before
considering the task done. Prefer Playwright MCP over running Playwright via Bash.

## What Muster is (and is not)

Muster **collects** student dining-worker availability/preferences uniformly,
validates them at entry, presents them to a human scheduler, and **generates
recommended schedules** from them (in scope as of PLAN 0.98 — §17). Two limits on
the generator are permanent: it is **advisory** (nothing student-facing is gated on
it; the scheduler may ignore any of it) and **admin-only** (students never see a
generated schedule).

The boundary that remains is W2W: **no programmatic integration, ever** — no API, no
credentials, no push or pull. The scheduler still enters the schedule in W2W by hand.
The **ceiling** on that side is a **document Muster produces and a human uploads**, in
whatever format W2W's importer takes; that shipped in **1.09 (roadmap 5.3)** as the W2W
shift-plan round-trip (`docs/w2w-shift-plan-roundtrip.md`). Anything that talks to W2W
directly is still out of scope.

**Wish / known gap — the app doesn't hold the final schedule.** The batch
"your schedule has been created" email (roadmap 2.4) was **removed in 0.99 (roadmap
6.1)**: it could only *announce* that a schedule exists, never contain one, because the
authoritative schedule lives in W2W and Muster's generated run is a recommendation the
scheduler may have edited away from. **1.34 added a per-student schedule email** sent by
hand from the per-student page (the Mark scheduled menu) after the schedule is in W2W.
It can include the student's shifts from the current run (`schedule_table` /
`schedule_list`), which the scheduler sees in the preview and confirms by sending, so
it is a per-student confirmation, not a record Muster keeps. The wish that remains is
Muster **holding** the final schedule (5.3's export round-tripping back, or confirming a
whole run as final), so later reminders can be sent from it.

**Email testing rule:** outside production, `sendEmail` only delivers to
`EMAIL_TEST_RECIPIENTS`. When testing any email feature, set it to the owner's own
address only, never a student's, and never test-send to the schedule email's cc group.

## Domain concepts that drive the design

These are non-obvious and pervade the data model — internalize them before editing:

- **Selection = preferences, not a schedule.** Students mark every block they'd
  accept. Over-selecting beyond their hour cap is expected and allowed.
- **The only hard hours check is the minimum.** Feasibility = the **covered hours** of
  the selected blocks (union per day — `domain/intervals.ts`), **cycle-averaged**, must
  reach the position floor (10h; Shift Lead 15h). Shifts assign into designated blocks and
  an overlapping shift **extends** the block: overlapping/contiguous shifts merge into one
  continuous span with the shared time counted **once** (no double-count), so two adjacent
  shifts credit their full combined length (2p–5p + 4p–8p ⇒ 6h, not 7h). The max cap (30h
  domestic / 20h international) is **never** enforced at entry — it's scheduler-side
  context only.
- **Cycle-averaging:** weekday blocks count every week; weekend blocks count every
  *other* week under A/B rotation (×0.5), or every week if the every-weekend opt-in
  is set.
- **Shift blocks are data-driven config**, defined per position and per **day-type**
  (`weekday` = Mon–Fri / "Monday" layout; `weekend` = Sat+Sun / "Sunday" layout).
  Blocks **overlap/stagger**, so the selection UI is a per-block checklist, never a
  time grid. **Open/close are derived** (earliest-start = open, latest-end = close)
  per position per day-type — never hardcode them.
- **Six positions** (SL, Culinary Assistant, Barista, Cashier, Dishwasher, Stocker).
  Barista is **weekday-only and weekend-exempt**. Cashier (Market+Flamingo) and
  Stocker (Dock+floor) are each one position with merged blocks; venue is resolved
  scheduler-side, not modeled here.
- **Hard rules block submission; soft rules allow + flag.** Hard: min reachable (§2),
  ≥1 open OR close selected (§6), spans ≥2 days (≥3 for SL) (§7). Soft: missing
  weekend → auto-assign + flag (Barista exempt) (§5). Travel on/after the **term's
  cutoff** (default: the day before the term starts; set per term on `/admin/terms`) is **refused outright** by default (§8);
  the admin's "Accept late travel" toggle on `/admin/terms` switches to
  accept-and-flag (entries stored `excused: false`, red "not excused (late)" cues,
  `travel_late` flag) — `getLateTravelPolicy` in `lib/settings.ts` over the seam in
  `domain/travel.ts`. Shift Leads must additionally hold **their own number of weekend-close
  claims** before they can finalize (§18a; the term's default, 3 for fall, unless an
  admin set the lead another; dormant until an admin generates the close inventory).
- **Admins never overwrite student availability (1.07).** The admin grid's save
  writes an **internal copy** (`internal_availability` + `internal_selections`);
  `shift_selections` stays the student's own record. Scheduling surfaces read the
  internal copy when one exists and the student's rows otherwise
  (`availability/effective.ts`; aggregate readers use the SQL seam
  `effectiveSelections()` in `availability/internal.ts`); student-facing surfaces
  never read it. The internal
  copy is **literal**: no weekend auto-assign runs on it (an empty weekend means no
  weekend shift). A student edit while a copy exists raises the
  `student_changed_after_internal_edit` flag instead of merging.
- **Evidence is advisory, never auto-parsed.** Course schedule (required),
  extracurriculars (optional), and travel proofs are all uploaded images/PDFs shown
  to the scheduler as clickable thumbnails → lightbox for manual review. Conflict
  detection against the course schedule is done by eyeball, not code.

## Code layout & conventions

- `src/lib/domain/` — **pure** scheduling logic (time, blocks, intervals, capacity,
  validation, travel, close-claims). No I/O, no env, no DB imports — this is the TDD
  core; every
  module has a co-located `*.test.ts`. The same `validateAvailability` runs on the
  client (live feedback) and server (authority). Keep it pure.
- `src/lib/config/positions.ts` — the **initial seed fixture** for positions/blocks
  (insert-only-when-empty; once seeded the DB is authoritative and admins edit on
  `/admin/positions`). A test asserts the fixture's derived open/close match PLAN §6.3.
- `src/lib/terms/` — the semester the app runs in (PLAN 1.48). Every per-semester
  table carries a `term_id`, and a query stays inside the term through the predicates
  in `scope.ts`. A shared root like `lib/db`. Read "Terms" in `docs/architecture.md`
  before writing any query on `submissions`, runs, plans, closes, groups or positions.
  **A request works in one term (1.55):** `workingTermId()` in `working.ts`, the
  current term for a student and the selected one for an admin. A person's own
  form (the student pages, and an action sent with no `onBehalfOf`) is always the
  current term, also for an admin with another selected (1.60). An admin who names
  themselves as the person acted for is on behalf like anyone else, so that is the
  working term (`?student=<own email>`, or picking yourself on the change-request
  form). Use it everywhere else;
  `currentTermId()` is only for what must follow the term students are filling in.
  An admin action that acts on a whole term, or names a person by email, and names
  no row of the term gates with `requireAdminIn(termId)` (on-behalf actions shared
  with students: `requireEditableStudent(onBehalfOf, termId)`). A new semester is
  started from the Semester page (`lib/admin/start-term.ts`; runbook
  `docs/semester-rollover.md`).
  **`students` is only the person (1.51).** Their position, roster flag and group are
  per term, in `term_members`: join it with `memberOf(termId)` or filter with
  `onRosterStudent(termId)`, and write it through `lib/terms/members.ts`.
- `src/lib/db/` — Drizzle schema + client. `index.ts` is `server-only` (lazy pool);
  `client.ts` is the plain `createDb()` factory CLI scripts (seed/migrate) reuse.
- `src/lib/env.ts` — zod-validated env; import only from server modules.
- Path alias `@/*` → `src/*`. Migrations live in `drizzle/` (committed).

When adding rules, extend the domain layer test-first; wire DB/UI around it rather
than embedding logic in routes or components.

**Admin UI (1.67):** every admin page renders in `components/admin/AdminPage.tsx` (the
`.ms` root, the section rail `AdminNav`, the top bar with `components/AdminTools.tsx`,
the page's one `h1` from `title`) and exports `metadata` with its title; a new page
also goes in the `NAV` list in `AdminNav.tsx`. Build from the primitives in
`components/admin/ui.tsx` (`Panel`, `Notice`, `Button`, `Field`, `Disclosure`, ...)
rather than inline styles. Styles live in `app/admin.css` plus one `app/admin-*.css`
per area: a component rule is a single `ms-` prefixed class, a bare-element rule is
`:where(.ms) :where(el)`, and colours come from the `--ms-*` tokens. **Never name a class or
id `ad-...`, `ads`, `advert...` or `sponsor...`:** ad blockers hide such names on every site
(the 1.67 console used `ad-` and was blank behind uBlock Origin); `no-ad-classes.test.ts`
fails on them. A page's settings
go in one `PageSettings` section above its content, view filters in the table's
toolbar. Student pages have their own system (`components/student/`, `app/student*.css`,
`sf-` classes); the two never style each other. Read "Admin design system" and
"Student design system" in `docs/architecture.md` first.

**Module boundaries (hard rule):** Muster is three peer modules with an admin console
composing them. **The form core** (`lib/{availability,evidence,flow,roster,groups,changes,closes,drive,email,positions,test-accounts}`,
the student routes and their components, and the shared `lib/domain` root) **must not
import the generator, W2W, or the console.** The **generator** (`lib/schedule`,
`lib/domain/scheduling`) and **W2W** (`lib/w2w`, `lib/domain/w2w-plan`) must not import
each other, and neither may import any component or anything in `lib/admin`. The
**console** (`lib/admin`, `components/admin`, `app/admin`) may depend on all three and
carries no restriction of its own; nothing depends upward on it. Scheduling surfaces
read form data through a published reader, never the reverse.

`eslint.config.mjs` enforces this, with a shrinking allowlist of pre-existing edges that
each name the plan item removing them. **The allowlist only shrinks.** If you need a new
cross-module edge, add a port on the owning side instead. Note the rule sees import paths
only, not table access, and that a file's folder does not always decide its layer:
`closes/admin-actions.ts` is console code living in a form-core folder, and the config
names it. Full rationale and the item register: `docs/module-separation-plan.md`.

**Deliberate duplication (do not "fix"):** some repetition here is load-bearing.
`domain/scheduling/validate.ts` is a second derivation of the labor rules written from
the spec by an author who did not read `labor.ts`; a divergence between them is the
safety net reporting a bug in one of them. Its header forbids folding it in or sharing
helpers, and that stands. The same applies to `submissions.scheduled` as the generator's
freeze primitive and to target staffing living on the positions config path: both are
documented cross-module couplings that are intentional. `docs/module-separation-plan.md`
§7 is the full register.

**Refactoring rule (hard rule):** any refactoring done while implementing a task must
leave the touched code **simpler and better** than before — deduplicate, extract a pure
seam, delete dead code, shrink a file. Never "refactor" by only adding layers,
indirection, or options alongside the old path. If a change can't simplify what it
touches, keep the change minimal and leave the surrounding code alone.

**UI copy rule (hard rule):** user-facing text must never use em dashes, and it must
read naturally, the way a person would say it. Keep it short and functional: tell the
user what they need to know or do, and leave out WHY the system works that way.
Implementation rationale belongs in code comments or PLAN.md, never in the UI (e.g.
"so they never appear in the response list or other tracking" is a design reason, not
user-facing copy). Where possible, code comments should also avoid em dashes and read
naturally.

## Privacy / storage invariant (do not violate)

- **The app never stores image bytes.** Uploads are relayed into UW-managed Google
  Drive via an **admin-only `drive.file` grant**; the app persists only the returned
  Drive `fileId` (§12). `drive.file` is per-file (app sees only files it created) —
  do not request broader `drive` scope.
- **Data minimization:** do not ingest Campus ID, phone, or onboarding-tracking
  columns from the roster tracker (also: Res Hall, Proficiency, and every onboarding
  or training column). Only the fields in the §9 data
  model.
- Refresh tokens / the Drive grant are stored **encrypted server-side** — never in
  session cookies (a POC mistake explicitly called out in §11).

## Auth model

Two paths resolve to the **same session abstraction** (session bound to a student
email) — keep the rest of the app auth-method-agnostic:

1. **Google OAuth, sign-in scopes only** (`openid email profile`), `hd=wisc.edu`
   enforced via an Auth.js domain-check callback. This is the student path.
2. **Self-service magic link** (built, auth-only — PLAN §11) for users Google rejects
   (mainly under-18): the app generates + owns a high-entropy token (stored **hashed**,
   single-use, 1-day), Resend delivers it (from `re.hauge.rocks`); redemption via the
   `magic-link` Credentials provider sets the same JWT session (`method: "magic-link"`).
   Responses are always neutral ("if eligible, we've sent a link"), issued only to known
   students/admins, and rate-limited to avoid roster probing. (Session is a standard JWT
   for now; the form-window-scoped cookie in §11 is a noted refinement.)

The admin path additionally holds the `drive.file` grant for the image relay.

## Roster-key gotcha

The roster `Email` column **must equal the Google sign-in email** (`netid@wisc.edu`),
not a `first.last@wisc.edu` alias, or lookups silently miss. Normalize on import if
the source format differs (open question §16.1).
