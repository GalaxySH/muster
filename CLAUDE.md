# CLAUDE.md

Rules for any agent working in this repo. Read before every task. This file states
rules and points to details; it is not a history. `PLAN.md` is the spec (domain rules,
data model, auth, architecture, Changelog). `docs/architecture.md` has the
per-subsystem notes: read the relevant section before editing a subsystem.

## 1. Production posture

Muster is live at `muster.hauge.rocks`; students and the scheduler use it daily.

- Keep diffs minimal and well tested. No destructive migrations, no mass rewrites.
- Give extra scrutiny to auth, the DB schema and migrations, the roster import, and
  performance-sensitive paths, above all roster reads (a quadratic roster read caused
  the launch-day outage, PLAN.md Changelog 0.96).
- Confirm with the user before any change that is risky or hard to reverse.
- A `v*` tag push deploys to production. Never tag unless the user asks.

## 2. What Muster is and is not

- Muster **collects** student dining-worker availability, **validates** it at entry,
  **presents** it to the human scheduler, and **generates recommended schedules**
  (PLAN §17). The generator is permanently **advisory** (nothing student-facing is gated
  on it) and **admin-only** (students never see a generated schedule).
- **NEVER integrate with W2W programmatically**: no API, no credentials, no push or
  pull. The ceiling is a file Muster produces and a human uploads
  (`docs/w2w-shift-plan-roundtrip.md`).
- W2W, not Muster, holds the final schedule. The per-student schedule email is a
  confirmation the scheduler previews and sends by hand, not a record Muster keeps.

## 3. Commands and local setup

```bash
npm run dev            # next dev (needs a DB)
npm run build          # production build (standalone output for Docker)
npm test               # vitest run
npm run test:watch     # vitest watch (TDD loop)
npx vitest run src/lib/domain/time.test.ts   # one test file
npm run test:e2e       # playwright (starts the dev server itself)
npm run typecheck      # tsc --noEmit
npm run lint           # next lint (includes the module-boundary rule)

docker compose -f compose.dev.yaml up -d     # local MariaDB on localhost:3306
npm run db:generate    # generate a migration from schema changes
npm run db:migrate     # apply migrations
npm run db:seed        # seed positions/blocks into an EMPTY table only

# Roster import (the file is PII and gitignored), or upload on /admin/roster.
# Call tsx directly when passing flags: `npm run` swallows --by/--sheet as npm's own.
npx tsx src/scripts/import-roster.ts "PC & Training Tracker 26-27.xlsx" --by you@wisc.edu
npx tsx src/scripts/import-roster.ts tracker.xlsx --sheet Carson --allow-mass-deactivation
```

- Local setup: `cp .env.example .env.local`, start the dev DB, then
  `npm run db:migrate && npm run db:seed && npm run dev`.
- Dev login: `DEV_LOGIN_ENABLED=1 npm run dev`, then `/dev-login` signs in as any
  `@wisc.edu` email without OAuth. NEVER honored when `NODE_ENV=production`
  (`isDevLoginEnabled` in `src/lib/auth/policy.ts`).
- CI runs `lint`, `typecheck`, `test` and `build`. Run all four before calling work done.
- **NEVER run `npm run format` repo-wide**: it rewrites many unrelated files. Use
  `npx prettier --write <your files>`, then revert any hunk outside lines you edited.
- `build` and `dev` share `.next`. Do not build in a checkout with a running dev server.

## 4. Where things live

- `src/lib/domain/`: the **pure** rules core, each module with a co-located `*.test.ts`.
- `src/lib/terms/`: the semester seam (`scope.ts`, `working.ts`, `members.ts`).
- `src/lib/db/`: Drizzle schema; `index.ts` is `server-only`, `client.ts` is the
  `createDb()` factory for CLI scripts. Migrations are committed in `drizzle/`.
- `src/lib/env.ts`: zod-validated env, server modules only. `env-guard.ts` refuses to
  boot production with dev fallbacks.
- `src/lib/config/positions.ts`: the **initial seed fixture** only. After seeding the DB
  is authoritative; admins edit on `/admin/positions`.
- Path alias `@/*` maps to `src/*`.
- Docs beyond PLAN and architecture: `docs/module-separation-plan.md`,
  `docs/semester-domains-plan.md`, `docs/semester-rollover.md`, `docs/deploy.md`,
  `docs/schedule-generation-plan.md`. `docs/wireframes/` are old mockups, superseded by
  the admin design system.

## 5. Domain invariants

- **Selection = preferences, not a schedule.** Students mark every block they would
  accept; over-selecting past their hour cap is expected.
- **The only hard hours check is the minimum.** The **covered hours** of the selection
  (union per day, `domain/intervals.ts`: overlapping or contiguous blocks merge and
  shared time counts once, so 2p-5p + 4p-8p is 6h), **cycle-averaged**, must reach the
  position's `minHours` (seed: 10h, Shift Lead 15h).
- **Cycle-averaging** (`domain/capacity.ts`): weekdays count every week; both weekend
  days are summed, then x0.5 under A/B rotation, or x1 with the every-weekend opt-in.
- **The max cap (30h domestic, 20h international, `domain/caps.ts`) is NEVER enforced at
  entry.** The generator treats it as a ceiling; manual schedule edits only warn.
- **Blocks are data-driven**, per position and day-type (`weekday` Mon-Fri, `weekend`
  Sat+Sun). They overlap, so selection is a per-block checklist, never a time grid.
  **Open/close are derived** (earliest start, latest end). NEVER hardcode them.
- Rules read position config (`minHours`, `minDays`, `weekendExempt`), never position
  names. In the seed, Barista is weekday-only and weekend-exempt; Cashier (Market and
  Flamingo) and Stocker (dock and floor) are each one position with merged blocks;
  venue is the scheduler's call, not modeled.
- **Hard rules block submission; soft rules allow and flag** (`validateAvailability` and
  `checkDesiredHours` in `domain/validation.ts`). Hard: minimum hours, at least one open
  OR close block, `minDays` distinct days (seed: 2, Shift Lead 3), desired hours at or
  above the floor. Soft: no weekend picked means one is auto-assigned and flagged.
- **Late travel:** an entry created on or after the term's cutoff is refused by default;
  the term's "Accept late travel" toggle (`/admin/terms`) switches to accept-and-flag.
  Read it through `getLateTravelPolicy` (`lib/settings.ts`, seam in `domain/travel.ts`).
- Shift Leads must hold their required weekend-close claims to finalize (PLAN §18a).
- **Admins NEVER overwrite student availability.** The admin grid saves an **internal
  copy** (`internal_availability` + `internal_selections`); `shift_selections` stays the
  student's. Scheduling surfaces read the copy when present
  (`availability/effective.ts`; SQL via `effectiveSelections()` in
  `availability/internal.ts`). Student-facing surfaces NEVER read it. The copy is literal
  (no weekend auto-assign). A student edit while one exists raises
  `student_changed_after_internal_edit`, never a merge.
- **Evidence is advisory, NEVER auto-parsed.** Course schedules, extracurriculars and
  travel proofs are images/PDFs the scheduler checks by eye.

## 6. Hard rules

### 6.1 Terms ("Terms" in `docs/architecture.md`)

- Every per-semester table has a `term_id`. Queries stay in the term through the
  predicates in `lib/terms/scope.ts`; `scope-usage.test.ts` fails on a `submissions`
  statement that uses none (unless it addresses a row by id).
- A request works in one term: `workingTermId()` (`lib/terms/working.ts`), the current
  term for a student, the selected one for an admin. `currentTermId()` is only for what
  must follow the term students are filling in. Never take a term id from the client;
  in an action or route, resolve it once at the top and pass it down.
- A person's own form (student pages, actions with no `onBehalfOf`) is always the current
  term, also for an admin with another selected. Acting on behalf of anyone, oneself
  included, is the working term.
- Admin actions on a whole term, or naming a person by email without naming a term row,
  gate with `requireAdminIn(termId)` (`lib/auth/require-admin.ts`); on-behalf actions
  shared with students with `requireEditableStudent(onBehalfOf, termId)`
  (`lib/groups/gate.ts`).
- `students` is only the person. Position, roster flag and group live per term in
  `term_members`: join with `memberOf(termId)`, filter with `onRosterStudent(termId)`,
  write through `lib/terms/members.ts`.
- New semesters start on `/admin/terms` (`lib/admin/start-term.ts`); runbook
  `docs/semester-rollover.md`.

### 6.2 Module boundaries (`eslint.config.mjs`)

- **Form core** (`lib/{availability,evidence,flow,roster,groups,changes,closes,drive,email,positions,test-accounts}`,
  the student routes and components, the `lib/domain` root) MUST NOT import the
  generator, W2W, or the console.
- **Generator** (`lib/schedule`, `lib/domain/scheduling`) and **W2W** (`lib/w2w`,
  `lib/domain/w2w-plan`) MUST NOT import each other, any component, or `lib/admin`.
- **Console** (`lib/admin`, `components/admin`, `app/admin`) may import all three;
  nothing imports the console.
- `lib/domain` root modules import no I/O, env, DB, settings or framework code, and no
  `scheduling/` or `w2w-plan/` file. `lib/terms` imports neither generator nor W2W.
- Scheduling surfaces read form data through a published reader, never the reverse.
- **The allowlist only shrinks.** For a new cross-module edge, add a port on the owning
  side instead.
- The rule sees import paths, not table access, and folder is not always layer
  (`closes/admin-actions.ts` is console code). Details: `docs/module-separation-plan.md`.

### 6.3 Deliberate duplication (do NOT "fix")

The register is `docs/module-separation-plan.md` §7. Above all,
`domain/scheduling/validate.ts` re-derives the labor rules from the spec without reading
`labor.ts`; a divergence is the safety net reporting a bug. Never merge them or share
helpers. Also intentional: `submissions.scheduled` as the generator's freeze primitive,
target staffing on the positions config path, and the delete guards in
`positions/actions.ts` that read generator tables.

### 6.4 Refactoring

Refactoring done during a task MUST leave the touched code simpler: deduplicate,
extract a pure seam, delete dead code, shrink a file. NEVER refactor by adding layers,
indirection or options beside the old path. If you cannot simplify, keep the change
minimal and leave the surroundings alone.

### 6.5 UI copy

User-facing text NEVER uses em dashes, reads the way a person would say it, and stays
short: what the user needs to know or do. NEVER explain why the system works that way
in the UI; rationale goes in code comments or PLAN.md. Code comments should also avoid
em dashes and read naturally.

### 6.6 Design systems ("Admin design system", "Student design system" in `docs/architecture.md`)

- Every admin page renders in `components/admin/AdminPage.tsx` and exports `metadata`
  with its title. A new page goes in `NAV` in `components/admin/AdminNav.tsx` (except
  Help, whose entry is the rail foot).
- Build from `components/admin/ui.tsx` primitives (`Panel`, `Notice`, `Button`, `Field`,
  `Disclosure`, `PageSettings`, ...), not inline styles. Page settings go in one
  `PageSettings` section above the content; view filters in the table's toolbar.
- Admin styles: `app/admin.css` plus one `app/admin-*.css` per area. A component rule is
  one `ms-` class; a bare-element rule is `:where(.ms) :where(el)`; colours come from
  `--ms-*` tokens.
- **NEVER name a class or id `ad`, `ad-...`, `ads`, `advert...` or `sponsor...`**: ad
  blockers hide them. `app/no-ad-classes.test.ts` enforces it.
- Student pages use their own system (`components/student/`, `app/student*.css`, `sf-`
  classes). The two systems never style each other.

### 6.7 Privacy and storage

- **NEVER store image bytes.** Uploads relay to UW Google Drive through an admin-only
  `drive.file` grant; persist only the Drive `fileId` (PLAN §12). NEVER request a broader
  `drive` scope.
- **Data minimization:** NEVER ingest Campus ID, phone, res hall, proficiency, or any
  onboarding or training column from the roster tracker. Only the PLAN §9 fields.
- Roster files are PII: never commit them. The `/admin/roster` upload is parsed in
  memory, never written to disk.
- Refresh tokens and the Drive grant are stored **encrypted server-side**
  (`ENCRYPTION_KEY`), NEVER in session cookies.

### 6.8 Roster import ("Roster import" in `docs/architecture.md`)

- Listed on the tracker sheet means on the roster; absent means off. The Status column
  is deliberately not read.
- The absence guard is all-or-nothing: if more than 20% of the roster would go
  (`ABSENCE_GUARD_SHARE`, `lib/roster/parse.ts`), nothing is written without the
  override. Do not weaken it.
- **Roster key:** the `Email` column MUST equal the Google sign-in email
  (`netid@wisc.edu`), not a `first.last@wisc.edu` alias, or lookups silently miss.
  Normalize on import if the source differs.

### 6.9 Auth (PLAN §11)

- Every auth path resolves to one session via `getAppSession()`
  (`lib/auth/session.ts`). Keep the rest of the app auth-method-agnostic.
- **Google:** sign-in scopes only (`openid email profile`), `hd=wisc.edu` enforced in the
  sign-in callback (`isAllowedGoogleSignIn`). The OAuth client lists
  `<base>/api/auth/callback/google`.
- **Magic link** for users Google rejects: token stored hashed, single-use, one-day,
  sent by Resend, redeemed at `/magic/redeem` into the same JWT session. Responses stay
  neutral, links go only to known people, and requests are rate-limited.
- **Admin = `ADMIN_EMAILS` OR the `admin_users` table**, recomputed in `getAppSession`
  on every request. Never trust the JWT claim for it.

### 6.10 Email

- All mail goes through `sendEmail` (`lib/email/resend.ts`). Outside production it
  delivers only to addresses on `EMAIL_TEST_RECIPIENTS`.
- When testing email, set `EMAIL_TEST_RECIPIENTS` to the owner's own address only.
  NEVER a student's, and NEVER test-send to the schedule email's cc group.

### 6.11 Icons (Font Awesome Pro Kit)

- Import icons by name from a style subpath (`faDownload` from
  `@awesome.me/kit-925f6dce39/icons/classic/regular`). NEVER use `byPrefixAndName`: it
  bundles every icon and stalls the build.
- `FONTAWESOME_PACKAGE_TOKEN` is install-time only (`.npmrc`; a BuildKit secret in the
  Docker `deps` stage). NEVER bake it into an image or need it at runtime. The kit
  registry bills by bandwidth: avoid cold reinstalls.

## 7. Stack and deploy facts

- Next.js App Router, Auth.js v5 (JWT, no DB adapter), Drizzle on MariaDB, Resend.
- Tests: Vitest, Testing Library (components), Playwright (E2E).
- Schema changes MUST ship as a committed `drizzle/` migration from `db:generate`; never
  `db:push` anything that ships. Parallel branches can mint the same migration number;
  renumber whichever merges second.
- Prod DB: the host's central MariaDB at `127.0.0.1:3306`. The app user (`DATABASE_URL`,
  `musteru`) is **DML-only**; only the one-shot `migrate` service
  (`MIGRATE_DATABASE_URL`, `musterm`) can change schema.
- `drizzle-kit migrate` exits 1 **silently** on SQL errors; see `docs/deploy.md`
  ("Server prerequisites" step 5, and "If migrate fails or hangs").
- The host Apache terminates TLS (`apache/muster.conf`) and proxies to the app on
  loopback-only `127.0.0.1:3000`. No proxy or DB container in prod; local dev uses
  `compose.dev.yaml`. Health: `GET /api/health`. Backups: `ops/backup/backup-mariadb.sh`.
  Everything else ops: `docs/deploy.md`.

## 8. Workflow

- **TDD for rules.** Extend `src/lib/domain` test-first and wire DB and UI around it;
  never embed rules in routes or components. Keep it pure: the same
  `validateAvailability` runs on the client (live feedback) and server (authority).
- **Docs move with code.** When behavior changes, update `PLAN.md` (Changelog and
  version) and the relevant `docs/architecture.md` section in the same change.
- **One version, three places.** A version bump sets PLAN.md's Version (`1.72`),
  `package.json` and the lockfile root (`1.72.0`) together; the release tag is `v1.72`.
  CI and the Deploy workflow fail on drift. Details: `docs/deploy.md`, "Releasing".
- **Verify UI changes in the running app** with the Playwright MCP server (not
  Playwright via Bash): open it on localhost, screenshot, confirm before calling it done.
