# Architecture notes (per subsystem)

Per-subsystem layering notes moved out of CLAUDE.md so they load on demand instead
of every session. Read the relevant section before editing a subsystem, and **update
it alongside code changes** (same rule as PLAN.md). PLAN.md remains the authoritative
spec; these notes describe how the implementation is layered.

## Terms: the semester the app runs in (PLAN 1.48, `docs/semester-domains-plan.md`)

Every per-semester table carries a `term_id`, and exactly one term is current: the
`current_term_id` row in `app_settings`. Students only ever see the current term.
An admin can select another term and work in it (1.55, below).

**The roster is per term (1.51).** `students` is the person: email, name,
international, hire date, last seen. `term_members` is their place in one term: the
position they hold, whether they are on the roster, the tracker title they came in
under, and their group. **A query on `students` alone can no longer say who is on the
roster or what job anyone has.** It joins `term_members` through `memberOf(termId)`,
or filters with `onRosterStudent(termId)` when it has no other reason to join.
The old columns on `students` were dropped in 1.57. Two things the type checker cannot see, so check them by hand: a query
that selects `termMembers.*` must actually join it (a predicate held in a variable is
the easy one to miss), and a list of a term's people wants an **inner** join, because
someone with no row was never part of that term.

- **`src/lib/terms/` is a shared root**, like `lib/db`: the form core, the generator,
  W2W and the console all import it, and it imports none of them (`eslint.config.mjs`
  says so).
  - `term-id.ts`: `getCurrentTermId(db)`, plain and CLI-safe. It **throws** when the
    pointer is missing. Nothing may ever fall back to reading every term.
  - `working.ts` (1.55; it was `current.ts`): the term a request works in.
    `currentTermId()` is the pointer read. Both it and `workingTermId()` are
    memoized with React `cache`, which holds only during a render: a page that
    calls several loaders resolves the term once, but inside a server action or a
    route handler every call reads the pointer again (see "Who resolves the
    term").
    `workingTermId()` is what every loader and action calls: the current term,
    unless the request carries the selection cookie (`TERM_COOKIE`), the session is
    an admin's and the cookie names a term that exists, in which case it is that
    term. The decision itself is the pure `chooseWorkingTerm` in `domain/terms.ts`.
    The cookie is read before the pointer on purpose: reading it is what tells Next
    the page belongs to a request, and the image is built with no database.
    The session is only looked at when a cookie is present, so a student's request
    costs nothing extra, and it is imported lazily because `auth/session` reads the
    roster, which reads this file. `cookies()` throws where there is no request (the
    digest scheduler, a script); that falls back to the current term, and Next's own
    control-flow errors are passed on with `unstable_rethrow`. The route
    handler `POST /api/term` (`app/api/term/route.ts`) is the only writer of the
    cookie. It is not a server action because a server action that sets a cookie
    re-renders the open page in place with the new term's data before the reload,
    and a client component holding the old term's state can throw in that render. `workingTerm()`
    is the row itself, for the code that needs the term's dates and rules: the travel
    cutoff and late-travel switch (through `getTravelCutoff` / `getLateTravelPolicy`
    in `lib/settings.ts`), the new-hire cutoff (`isReturningStudent`), the start date
    (the generator's late-start threshold and, with the end date, the close inventory
    default) and the exit page's schedule note. None of these is derived from the
    clock any more.
  - `scope.ts`: the predicates. `submissionOf(email, termId)`,
    `submissionOfStudent(termId)` and `submissionInTerm(termId)` are the whole of how a
    submissions query stays inside a term; `currentRunOf`, `currentPlanOf` and
    `closeClaimInTerm` do the same for runs, plans and close claims (a claim has no
    term column, it is scoped through its slot). The roster predicates sit beside
    them: `memberOf(termId)` (ON clause for `students JOIN term_members`),
    `memberOfSubmission()` (the same from a submission, following the submission's
    own term), `rosterOf(termId)` (WHERE for a query that starts from `term_members`)
    and `onRosterStudent(termId)` (an EXISTS test for a `students` query).
  - `members.ts`: the one writer of a person's roster place (`enrollMember`,
    `setMemberPosition`, `takeOffRoster`). Plain and CLI-safe, because the importer and the dev scripts use it. The
    group on the same row is written by `groups/membership.ts`.
- **The Semester page (`/admin/terms`, 1.49).** `TermDetailsForm` edits the current
  term's name, dates, new-hire date, schedule note and system message through
  `saveTermDetails` (`lib/admin/term-actions.ts`); the rules are pure, in
  `domain/terms.ts` (`validateTermDetails`, `termYearFor`, `termNamesIn`). The
  system message (1.62) is the term's `systemMessage` and `systemMessageTone`:
  `/me` reads the current term's and shows it first, to people on the roster, as a
  student-design `Notice` in that colour. The form's preview renders that same
  `Notice` (1.67; before that it was a console-styled `SystemMessage` card that no
  longer matched what students saw). Empty
  means none, and a new term starts with none. A group has a message of its own
  (1.69, `groups.message` and `groups.messageTone`): `GroupMessageButton` in the
  groups table opens it in the shared `Modal` and saves through
  `setGroupMessage`; it reaches `/me` on the flow state (`access.message`, read
  off the group row `resolveStudentAccess` already loads) and shows under the
  term's. Both messages share their controls (`SystemMessageFields`) and their
  rules (`domain/system-message.ts`). Saving the details never
  moves the travel cutoff, even when the first day changes. The travel cutoff
  and the late-travel toggle sit in the same details card (1.63) and save with
  it, through their own actions (`setTravelCutoff`, `setLateTravelAccepted`). The
  page warns when the saved schedule email names
  another term (`listOtherTermNames`). `AdminTools` (the console's top bar) shows the
  term's name to admins. The nav was grouped into "This semester" and "All semesters"
  until 1.67, which regrouped the rail by job (see "Admin design system").
- **The welcome screen text (1.73).** The paragraph under "Welcome to Muster" on
  `/` is one site-wide `app_settings` row, `welcome_text` (not per term, so a new
  semester keeps it), read through `getWelcomeText` in `lib/settings.ts`; absent
  means `DEFAULT_WELCOME_TEXT`, the copy the page had before. It is edited in the
  Semester page's **Welcome screen** panel (`WelcomeTextPanel`), an open panel
  because that page is all settings, through `saveWelcomeText` /
  `resetWelcomeText` (`lib/admin/welcome-actions.ts`, gated by `requireAdmin`
  since it names no term; reset deletes the row). It is written like the schedule
  email's text, a textarea where blank lines split paragraphs, and the rules are
  pure in `domain/welcome-text.ts`, on the same `sanitize-html` the email uses
  with a wider allowlist: `p`, `br`, `b`/`strong`, `i`/`em`, `u`, `a` (only
  `href`, only http, https, mailto or relative), `ul`, `ol`, `li`. A block that
  starts with one of those block tags is not wrapped in a paragraph. Every
  student sees it, so it is sanitized twice: `sanitizeWelcomeText` on save (the
  row is always clean; a typed `&` is kept as typed, and nothing else is decoded,
  so `&lt;` never becomes a tag) and `welcomeTextToHtml` on render. A link that
  loses its address (`javascript:`, `data:`) is unwrapped to its text. The panel's
  preview runs the same renderer under `sf-scope`. `/` is `force-dynamic` (never
  prerendered with a build-time text) and falls back to the default text if the
  read fails, so the way to sign-in stays up.
- **Who resolves the term.** Request-side loaders call `workingTermId()`
  themselves: they are defined as "the working term's" data. **A server action or
  route handler resolves the term once, at the top, and passes it down (1.58).**
  Calling it again later in the same action reads the pointer again, so an action
  in flight while a semester starts could gate in one term and write in the other.
  Never call it inside a transaction: it takes a second pooled connection while the
  transaction holds the first, and enough of those at once starve the pool
  (`persistAvailability` and `positions/actions.ts` show the shape). Call `currentTermId()`
  only for something that must follow the term students are filling in whatever an
  admin has selected, and say why at the call (today: the header's banner,
  `selectTerm`, and the roster import's `updatePeople`). Anything that takes a
  database handle or a transaction (`importRoster`, `applyPositionChange`,
  `resolveDeferredCarryOver`, `releaseDepartedSchedules`, `writeRunAsCurrent`,
  `pruneStaleRuns`, `lib/groups/membership.ts`) takes `termId` as an argument, so its
  transaction body gains no read. **No server action takes its term from the
  client.** An action may receive the term id its page was rendered for, but only
  to compare it with the working term (`requireAdminIn`, below), and it acts in the
  working term. Where a client sends a row id (a group, a position, a block, a close
  slot, a run, a W2W mapping), the lookup also tests the term, so another term's row
  reads as not found. The three change-request row actions also take the page's term
  and gate with `requireAdminIn`, so a stale tab is told to reload instead (1.60).
  Hand edits to a schedule only accept shift blocks of the run's
  term (`schedule/manual.ts`). An admin reaches another term only by selecting it, which changes the working
  term for the whole request.
- **Actions that name no row (1.55).** The selection belongs to the browser, not
  the tab, so a tab still showing fall can submit after another tab moved to spring.
  An action that acts on a whole term takes the term id its page was rendered for
  and gates with `requireAdminIn(termId)` (`auth/require-admin.ts`), which refuses
  anything but the working term. The id comes from `useRenderedTermId()`
  (`components/RenderedTerm.tsx`), provided once by `app/admin/layout.tsx`; a
  layout is not re-rendered on navigation, so it stays what the tab is showing.
  When adding an admin action that takes no term-scoped row id, use this gate.
  Since 1.58 that covers the actions that create something in the term and name no
  row: `createPosition`, `createPositionForTitle`, `createGroup`,
  `runDefaultAssignmentSweep`, `saveScheduleParams`, `saveScheduleRunSnapshot` and
  `deleteW2wMapping` (a W2W id is the same in every term). What still gates with
  `requireAdmin()` alone acts on something that is not one term's rows: the three
  sheet rebuilds (`rebuildResponsesSheet`, `rebuildClosesSheet`,
  `rebuildScheduleSheet`) rewrite the working term's sheet from that term's own
  data; `setDefaultAutoAssign`, the email and change-request switches and the
  schedule email template are settings shared by every term;
  `importW2wEmployeesFromUpload` writes `w2w_employees`, which has no term; and
  `setPlanRotationWeek` names a plan, looked up as the working term's current plan.
  The gate also covers any action that names a **person by email**: the same person
  is in every term. Actions shared with the student's own form go through
  `requireEditableStudent(onBehalfOf, renderedTermId)` (`groups/gate.ts`), which
  checks the term only on the on-behalf branch and refuses when none was sent. The
  on-behalf pages on student routes wrap their form in `<WorkingTerm>`
  (`components/WorkingTerm.tsx`), the same provider the admin layout uses.
  `TermSwitcher` also keeps one browser's tabs together (a tab reloads when another
  changes the selection), which is a convenience, not the guard.
- **Person facts follow the current term (1.55).** `importRoster` takes
  `updatePeople`: false for an earlier term, where it leaves names, the
  international flag, hire dates and `admin_users` alone.
- **Starting a term (1.56).** `lib/admin/start-term.ts`, console code and plain
  (it takes a database handle): `startNewTerm` creates the term, copies the
  configuration and the roster with new ids, and moves the pointer, in one
  transaction that first locks the pointer row and refuses when it no longer names
  the term the caller saw. `makeTermCurrent` moves the pointer back. The pure parts (`termSlug`,
  `newTermDefaults`, `validateNewTerm`) are in `domain/terms.ts`. Both actions use
  the *current* term, never the working one. The engine params are stored per term
  (`getSchedulingParams(termId)` in `lib/settings.ts`); the copy remaps their position
  ids as plain JSON so the console does not import the generator's parser. The two
  change-request switches (1.70) are per term too and copied as they are, each falling
  back to its site-wide pre-1.70 value when the old term never set its own; the copy
  reads all three keys in one query.
- **Client state and the term.** Selecting a term reloads the page
  (`TermSwitcher`), because a form that seeded `useState` from its props would
  otherwise keep the other term's values. Where a page changes term without a
  reload (the Semester page after a start), key its forms by the term id.
- **Drive per term (1.55).** `drive/relay.ts` resolves a term's folder
  (`termFolder`): the Drive root for the term named by `drive_root_term` (fall 2026),
  otherwise a folder named after the term, created under the root on first use and
  cached (1.58). It is never looked up by name: `drive.file` shows the app only its
  own folders, so a name match could only be another term's folder, one renamed and
  then reused. Concurrent first writes for the same key share one in-flight creation
  (`singleFlight`, which holds because the app is one Node process). Sheets are
  still found by cached id, then by name inside the term's folder, then created.
  A sheet's id is cached inside that shared resolution, before the first write
  to it, so a later sync never searches Drive for a sheet that was only just
  made. A sheet found deleted (404) is replaced in its own in-flight step per
  dead id, shared only with other syncs replacing that id (never with a plain
  lookup, which may still hand out the dead id): it returns the replacement
  another sync already cached instead of making a second, and never searches
  by name (1.59, 1.60). Every call to Google has a time limit
  (`driveFetch` in `drive/api.ts`: 30 s, 120 s for a call carrying file bytes;
  the token refresh through `transporterOptions`), so a hung call fails its
  request instead of holding it, and everyone sharing its result, open.
  Proofs and the three sheets live in it, and every cached id and sync stamp
  is stored under `termSettingKey(base, termId)`. `admin/sheet-sync.ts` acts on the
  working term.
- **`students LEFT JOIN submissions` puts the term in the ON clause**
  (`submissionOfStudent`), never the WHERE: a WHERE on the right side of a left join
  drops everyone who has not responded, and without the term the join returns one row
  per term a student ever submitted in. This is the roster-read path of the v0.96
  outage, so treat it with the same care.
- **The guard.** A missing filter is silent and no mocked-database test can see it.
  `terms/scope-usage.test.ts` reads the source instead: every statement that selects
  from, joins, updates or deletes `submissions` must use a scope predicate or address
  the row by id, with a short allowlist of statements that are right to read every
  term (each entry says why, and the list may only shrink).
- **Tests.** `vitest.setup.ts` mocks `@/lib/terms/working` for every test file, so the
  per-file database fakes never have to queue the pointer read. `term-id.test.ts`
  tests the real pointer read and `working.test.ts` the real resolver.
- **What is deliberately not term-scoped:** `students` (the person, in no term),
  `position_changes`, `admin_users`, `w2w_employees`, the Drive grant and magic
  links. The admin change-request queue, its counts and row actions follow the
  working term. The change-request digest runs with no admin and no selection,
  so it reads the current term itself (`getCurrentTermId`, once per run, before
  it stamps anything) and reports only that term's requests (1.61).
- **Expand, then contract: done.** The 1.48 migrations added every `term_id` with a
  database default and kept the pre-term columns and settings written in step, so the
  release before could still run. 1.56 dropped the defaults (0049, 0050) and 1.57
  dropped the old `students` columns and the pre-term settings (0051, 0052). Nothing
  is written twice any more, and an insert with no term is refused by the database as
  well as by TypeScript.
- **Verifying a change here.** Unit tests cannot see a term leak. Run the loaders
  against a real MariaDB holding two terms (a throwaway container, never the shared
  dev database) and compare what each term shows; `docs/semester-domains-plan.md` §8
  describes the method.

## Module boundaries (PLAN 1.21)

Muster is **three peer modules with an admin console composing them**. This is the
layering every other section in this file sits inside, so read it first.

```
              admin console   lib/admin, src/components, app/admin
                 |  |  |      may depend on all three
                 v  v  v      nothing depends upward on it
    form core   generator    W2W
        ^            |        |
        |____________|________|   both read form data through published
                                  readers; the form core never reads them
```

- **Form core** — `lib/{availability,evidence,flow,roster,groups,changes,closes,drive,email,positions,test-accounts}`,
  the student routes, their components (`src/components` outside `admin/`), and the
  shared `lib/domain` root. Knows nothing about the other two, and has **zero**
  import-path edges into them.
- **Generator** — `lib/domain/scheduling` (pure) over `lib/schedule` (I/O shell).
- **W2W** — `lib/domain/w2w-plan` (pure) over `lib/w2w` (I/O shell).
- **Console** — `lib/admin`, `components/admin`, `app/admin`. Composes the three. Its
  dependence on all of them is correct, not contamination; the mistake to avoid is the
  reverse edge, which is why the console alone carries no import restriction. Folder is
  not layer: `closes/admin-actions.ts` is console code inside a form-core folder, and
  `eslint.config.mjs` names it rather than pretending otherwise.

The **schema has always encoded this correctly**: all three cross-boundary foreign keys
(`schedule_assignments.student_email`, `schedule_assignments.shift_block_id`,
`w2w_position_map.muster_position_id`) point outward from the generator and W2W into
form and config, and no form table points back. Imports had no equivalent rule for 48
commits and drifted the other way, which is what `eslint.config.mjs` now prevents.

The lint allowlist holds the edges that already existed, each naming the plan item that
removes it: the generator's repair-seed import from W2W and W2W's read of the current
run (A5), and the four callers of `admin/sheet-sync` (A19). **The allowlist only
shrinks.**

`admin/sheet-sync.ts` is the one genuine cycle left. The form core calls it after a
student submits or claims, and it reaches down into `lib/schedule` to build the schedule
matrix, so the form core depends on the generator through it. The fix is a registry each
module registers its own matrix builder with, which is item **A19**; until then its four
callers are allowlisted.
It sees import paths only, so table-level coupling (`positions/actions.ts` reaching
generator and W2W tables via `@/lib/db/schema`) is invisible to it and is tracked as A7.
One such edge is already gone: W2W used to write `shift_blocks.desired_capacity`
straight into the table and unvalidated, and now goes through `positions/capacity.ts`,
which checks the whole batch before writing any of it (A6).

**Deliberate duplication.** `domain/scheduling/validate.ts` is a second derivation of
the labor rules, written from the spec by an author who did not read `labor.ts`, so a
divergence between them is a bug report rather than drift. It must not be folded in or
share helpers. `submissions.scheduled` as the generator's student-freeze primitive and
target staffing riding the positions config path are likewise intentional cross-module
couplings. `docs/module-separation-plan.md` §7 is the full register, and §3 is the item
backlog behind the allowlist entries above.

## Tier 2 features (roadmap 2.1–2.5, PLAN 0.42)

(1) **hire-date ingest** — the import reads an optional Hire Date column from People
Coming into `students.hiredOn`, driving a **welcome-back** greeting on `/me` for
returners (hired before the term's new-hire date; pure `flow/returner.ts`). The
hire date is a calendar day end to end: `parseHireDate` builds local midnight, the
`calendarDay` column type in `db/schema.ts` writes and reads it as local midnight
(Drizzle's own `date` column reads midnight UTC, which came back a day early west
of UTC until 1.59; the travel dates use the same type), and every reader takes the
day off `localDay` (`domain/calendar-day.ts`), never off a UTC instant or a timezone
conversion (PLAN 1.50); (2)
**URL-driven group + position + flag filters** on `/admin/responses` that follow you
into the per-student view (pure `admin/response-filters.ts`; `listResponses(filters)`
is the single source for the list AND the prev/next walk; the per-student name is a
jump-to dropdown; the flag filter replaces the never-built flags window; the position
filter (`positionId`, `NO_POSITION` sentinel) mirrors the group filter's "none"
handling; a later **show-off-roster switch**, `roster=all` in the same seam, reveals
badged off-roster submissions); (3) an
**upcoming-travel** tab `/admin/travel` (pure `admin/upcoming-travel.ts`, grouped by
Sunday-week, now through +3 weeks). Each entry is `components/admin/UpcomingTravelRow.tsx`
(1.61): the note clamped by CSS to two lines with the full text in `title` on the left,
and on the right the proof as an `EvidenceThumb` (none for a trip an admin recorded
without one), then the dates and the resolved checkbox. `EvidenceThumb`'s small image is
Drive's preview (`?size=thumb`, see the evidence relay section), `loading="lazy"` inside
its fixed-size box, so a long list only pulls the previews scrolled into view and never
an original. Each entry carries a **resolved** marker
(`travel_requests.resolved`, migration `0020`): the admin-only `TravelResolvedCheckbox`
island calls `setTravelResolved` (`admin/actions.ts`, `requireAdmin`-gated, revalidates
the travel list + the student page + the hub), and a resolved row green-tints on both
the travel list and the per-student travel card. It is a review marker only, distinct
from the cutoff-derived `excused` flag. The hub's imminent-travel alert reads it (see the
admin-views section). (4) a **batch schedule-ready email** at
`/admin/schedule-email` — **removed in 0.99 (roadmap 6.1)**; its lasting piece is the
split of `email/resend.ts` into a generic `sendEmail` core + template callers, which
the magic-link mail and the change digest still sit on (its
`submissions.scheduleEmailSentAt` column is reused by the per-student schedule email,
1.34; see that section); (5) **computed
high-demand** — the busy-shift mark
derives from live selection counts (pure `domain/demand.ts`): each (block × day) cell
is gated on its own block target (at least `desiredCapacity` takers) plus an absolute
floor (`DEMAND_MIN_CELL_COUNT`), with **no cohort-size floor**, then the busiest
**~25%** (`DEMAND_TOP_SHARE`) of each day-type by **contention** (takers ÷ target) are
flagged; computed in `availability/data.ts` `loadHighDemandCells` (loads per-block
targets + per-cell distinct-submission counts) as a set of `demandCellKey(blockId, day)`
cells. Retired the manual `shift_blocks.high_demand` column + the `ShiftBlock.highDemand`
field. The mark renders **per (block × day) cell** (`grid.ts` `BlockRow.highDemandDays[]`,
one flag per day) on both the student grid (`AvailabilityForm`, with a steering hint;
the mark is a flame icon in the cell's corner, `.sf-cell-hot`) and the admin
per-student grid (`PrefGridCalculator`, its own inline `hotTick`). The two share the
loader and cell set but not the mark's styling. **The student half is switchable** (v1.25):
`getHighDemandMarksEnabled` (`app_settings.high_demand_marks`, on when absent) gates the
loader call in `app/availability/page.tsx`, so off means an empty cell set, no marks, no
legend, and no demand queries. The admin grids never consult it, since the signal is
scheduler context there. The toggle is `PopularShiftsPanel` on `/admin/groups`, over
`setHighDemandMarksEnabled` in `admin/actions.ts`.

## SL weekend-close picking (roadmap 3.2, PLAN §18a, v0.46)

**Per term since 1.48.** A close slot belongs to a term and claims are scoped through
their slot (`closeClaimInTerm`), so only this term's closes count toward a lead's
limit and a slot id from another term reads as gone. "Shift Lead" is whichever
position has `picks_closes` set (`positionPicksCloses` in `closes/data.ts`); there is
no fixed position id.

**A number per lead since 1.53.** The fixed 3 is gone. `terms.close_requirement` is the
term's default and `close_requirements` holds one row per lead per term.
`closes/requirements.ts` (plain, CLI-safe) owns both seams: `ensureCloseRequirements(db,
termId)` gives a row at the current default to everyone in the term who holds a closes
position and has none, and `closeRequirementOf(db, termId, email)` reads one person's
number, falling back to the term default (`assigned: false`) when they have no row.
`ensureCloseRequirements` fills every gap instead of adding one person, so a missed
call site is healed by the next; it runs at the end of a roster import, in
`applyPositionChange` on a move into a closes position, on test account creation and
when the inventory is generated. Request-side code asks `loadCloseRequirement(email,
positionId)` in `closes/data.ts`, which is null when closes have nothing to do with
the person (not a closes position, or no inventory) and otherwise their number, 0
included; the pure `closeStepApplies` decides whether a student sees the step. The
pure rules (`closeClaimsComplete` is "at least", `canClaimAnotherClose`,
`closeLeadStatus` short/done/over, feasibility over the sum of numbers) are in
`domain/close-claims.ts`. The admin write is `setCloseRequirements(emails, n)` in
`closes/admin-actions.ts`; it only accepts people holding a closes position in the
current term and releases nothing.

A claim/inventory subsystem for Shift Leads, who must each claim their number of Fri/Sat
close shifts (6p–11:30p) for the semester. Tables `close_slots` (dated inventory, a
date unique within its term via `close_slots_term_date_unique` since 1.58, per-slot
capacity) + `close_claims` (composite PK `(closeSlotId,
studentEmail)`, cascading deletes); pure rules in `domain/close-claims.ts` (default
range = first September weekend → second December weekend, slot generation, remaining
capacity, feasibility, and the per-lead rules above); server layer in `src/lib/closes/`
(`data.ts` loaders; `claim-write.ts` the **shared atomic claim insert** — student-row →
slot-row lock order inside one transaction, PK backstop, returns a code the caller maps
to its own message; `actions.ts` student claims, losers get "just filled" + the
refreshed board; `admin-actions.ts` idempotent inventory generation that never removes
claimed slots, plus `assignCloseClaim`/`unassignCloseClaim` (v0.53) so the admin can
place or pull leads directly, through the same locking insert, and `removeCloseSlot`
(v0.57) which deletes one shift outright — claims cascade after a client confirm).
The **roster import** also releases claims (v1.36): someone it takes off the roster loses
their closes after their People Leaving resignation date, or, with no date, from today
on if the admin says so (see the roster import section). A **position change** releases
them too (v1.52): `applyPositionChange` deletes the claims from today on when someone
moves from a position that picks closes to one that does not, whatever caused the move.
The import deletes `close_claims` rows
directly inside its own transaction rather than calling `admin-actions.ts`, which is
console code the form core can't import; so the closes backup sheet only catches up on
the next claim change or a manual Rebuild.
The SL-only **`/closes`** wizard step sits between travel and exit (weekend-grouped
board via `components/closes/CloseClaimBoard.tsx`, open/full status polled every 10 s,
dormant until an admin generates slots). Capacity and claim counts are **admin-only**:
the student board's `CloseSlotView` carries a server-computed `full` boolean instead of
`capacity`/`claimedCount`, so SLs only ever see whether a slot is still open (v0.52); the step list is **position-aware** (`wizardSteps` /
`loadWizardNav` replace the static list; the step indicator takes `steps`);
`finalizeSubmission` refuses an SL holding fewer than their number; `/me` shows a red
warning card + a closes review link. Admin surface **`/admin/closes`** (rebuilt in
1.54 from `docs/wireframes/admin_closes_v2.html`): `CloseLeadProgress` is a collapsible
table of active leads with required, picked and status, a number box per lead that
saves on blur, row checkboxes with a batch "Set closes to", and All / Short / Over
filters, all through `setCloseRequirements`; it starts collapsed, showing only its
one-line summary. `CloseWeekendBoard` lays the closes out by weekend under a month heading
(`groupCloseWeekends`, pure): one chip per assigned lead with its own remove control,
a dashed placeholder per open spot, the first of which is the "Add a lead" picker
(only leads who can still take a close, assigned on select), a fill pill from
`closeSlotFill` (open, full, over), and "Remove this close" behind a row menu and the
same confirmation as before. The grid is `auto-fit`, so Friday and Saturday stack on a
phone without a media query. The inventory editor and the sheet controls sit behind an
"Inventory and Google Sheet" disclosure once an inventory exists. The server actions
re-check everything. Also a feasibility
warning, and a second backup Drive sheet
(`Muster SL Closes`) — `sheet-sync.ts` + `drive/relay.ts` are now **parametrized by
sheet target** (`RESPONSES_SHEET` / `CLOSES_SHEET`, `syncSheet`/`trySyncSheet`/
`getSheetUrl`), the student-action gate is deduplicated into `groups/gate.ts`
(`requireEditableStudent`, used by availability/evidence/closes actions), and the old
`ResponsesToolbar` folded into the shared `components/admin/SheetControls.tsx`.

## Schedule change requests (roadmap 3.1, PLAN §4.1, v0.48–0.51, v0.56)

An always-available mini-flow **outside** the wizard and its group/window gates: any
known student (a `students` row; test accounts included) can send requests all semester
at **`/change-requests`**, linked from a card on `/me`. Table `change_requests`
(migration `0012`: day enum + free-text `shiftText`/`comment` since the actual W2W
schedule isn't modeled, status `open|withdrawn|resolved`, `digestSentAt`, cascades with
the student; migration `0013` adds `permanent` — false = one-time — plus the
`change_request_files` table: up to `MAX_CHANGE_REQUEST_FILES` (3) optional
supporting-proof fileIds per request, relayed through the same `relayUpload` seam as
all evidence (`ProofKind` "change-request"), cascading with the request). Pure rules
in `domain/change-requests.ts` (TDD: validation + a rolling
3-per-24h rate cap on created rows — withdrawing doesn't refund). Server layer
`src/lib/changes/`: `data.ts` (one `listChangeRequests` drives both the student and
admin lists, plus the pending-digest batch, `changeRequestFilesByRequest` for the
per-student proofs, and `collectChangeRequestDriveFileIds` which the test-account
delete calls to clean Drive — these proofs hang off the student, not the submission),
student `actions.ts` (create/withdraw-open;
gate = session + roster row only; `createChangeRequest` takes FormData, validates
every file before any byte relays, and deletes already-relayed files when one fails),
`admin-actions.ts` (resolve/reopen; withdrawn
stays withdrawn), `digest.ts` + pure `digest-email.ts` (TDD; each line carries the
permanent/one-time kind), and pure deep-link
helpers in `links.ts` (`changeRequestAnchor`/`changeRequestAdminPath`). Student UI is
the `components/changes/ChangeRequestsPanel.tsx` island (day + shift + permanent
checkbox + comment + optional proof files, with the events/extracurriculars-need-proof
note). **Admin on-behalf** (v0.56): the panel gains an admin-only **Employee** field —
the `EmployeePicker` type-to-search island (debounced, reuses the admin-gated
`searchStudentsForPicker` seam from the groups module, capped result dropdown) — whose
target rides FormData `employee` into `createChangeRequest` (`resolveTargetStudent`:
admins only, target must be a known student, rate cap skipped since it bounds student
abuse; an admin without a roster row must pick an employee), and an admin-only
**Mark as resolved on submission** checkbox (default off, FormData `resolved`) that
creates the request already `resolved` — for logging a change handled on the spot;
the flag is honored only for admin sessions, and resolved rows never enter the digest
batch (it selects `open` only). The list under the form
follows whoever the form targets (admin-gated `adminListChangeRequests` in
`admin-actions.ts`), and `withdrawChangeRequest` lets admins withdraw **any** open
request (students still only their own). The per-student admin page header carries a
**New change request** quick link to `/change-requests?student=email`, which the page
resolves server-side to pre-seed the picker. Admin surfaces (v0.49–0.51):
the per-student page renders **all** of a student's requests in the working term,
independent of the submission, each anchored as `#change-request-<id>`. A link to one
(`changeRequestAdminPath`) also carries `?request=<id>`, so when it names this student's
request in another semester the card says which, with a switch button, instead of
silently missing (`requestInOtherTerm` in `data.ts`). It is the first card of the
page's right column, and the request list is the card's own scroll container (max 48vh)
so a long history never stretches the page below the other cards. Since 1.67 the page is
**three columns** rendered by `components/admin/StudentBoard.tsx`, so a card is in the
same place on every student. By default: the grid, the automatic **flags** and the
position's coverage on the left; what the student sent in the middle (course schedule,
extracurriculars, travel, weekend closes); what came after on the right (change
requests, the two notes, Student details). From 1200px the pen button in the rail (**Arrange cards**, shown only on this page;
the board and `AdminNav` share its state through `components/admin/arrange-store.ts`,
since the rail is outside the page's tree) lets an admin move cards
(drag, or the move buttons on each card's bar) and resize the columns (separators,
each column 20% to 60%); the arrangement is saved to their account (`saveStudentLayout`,
below) and comes back from the server, so the page never flashes the default. The
Reset / Done bar shows only while arranging. Coverage and Student details are
`RememberedDisclosure`s: open by default, and each toggle saves the admin's choice
(`foldedCards` in the preferences, `saveCardFolded`), so the server renders them the
way that admin left them. Student details is always open for a student with no
position. The page
gives each card a stable id (`grid`, `flags`, `coverage`, `course`, `extracurriculars`,
`travel`, `closes`, `changes`, `scheduler-notes`, `student-notes`, `details`), and
`arrangeCards` in `lib/admin/student-board.ts` merges the saved order with the cards
this student has: a card the saved layout lacks goes to its default column, a card that
is not rendering keeps its saved place for students who have it. A column with no cards
collapses outside arrange mode. Under 1200px the second and third columns stack beside
the first, and under 960px everything stacks in column order. Moving a card to another
column remounts it, so unsaved state inside it (trial picks on the grid) is lost.
(From v0.68 to 1.66 this was a CSS multi-column masonry with three cards pinned to the
front; fixed columns replaced it because a card's position moved with the content of
the others.)

**Admin preferences (1.67).** An admin's own console settings, the theme and the
student page layout, which foldable cards are closed and the response list's default
filters, are one `app_settings` row per admin keyed `admin_prefs:<sha256 of
the email, 40 hex>` (the key column is 64 characters), JSON parsed leniently by
`parseAdminPrefs` in `lib/admin/preferences-shape.ts` (anything unreadable falls back
to the default). `lib/admin/preferences.ts` reads (`getAdminPrefsCached`, once per
request) and merges writes; the actions in `preferences-actions.ts` take the email from
the session, so an admin only ever writes their own row.

**Stored flags read short (1.67).** The page shows a stored lifecycle flag through
`shortFlagDetail` (`lib/admin/flag-copy.ts`), which shortens the stored `detail` at
display time, so rows written in older words read the same way: a position change keeps
its outcomes ("Shift Lead to Cashier. 16 picks left on the old position."), an
orphaned-pick flag drops its shift list (the grid marks them), and a failed-validation
flag shows its list only when an internal copy exists (otherwise the check lines under
it say the same). The stored text is the record and is not changed. The queue at
`/admin/change-requests` lists the working term's open requests oldest first (name + email +
permanent/one-time per row) with
rows deep-linking to that anchor; an off-by-default **Show resolved** toggle
(`ShowResolvedToggle`, state in `?resolved=1` so the server page drives the query)
mixes resolved rows back in via `listChangeRequestQueue(termId, includeResolved)` (withdrawn
never appears). A settings card at the top of that page (v1.12,
`ChangeRequestsEnabledToggle` + `setChangeRequestsEnabled`, setting
`change_requests_enabled` in `lib/settings.ts`, per term since 1.70, on by default) is a student-facing
display switch only: off keeps the "Schedule changes" card on `/me` but swaps its body
from the `/change-requests` link to "send us an email" (same swap on `/intro`, from
"submit a change request" to "send us an email"). While the form is off, a second
row (1.70, `setChangeRequestsOffCardShown`, setting `change_requests_off_card`, shown by
default) can drop that `/me` card entirely; `/intro` keeps its email line either way.
Both switches are keyed by term (`termSettingKey`): the admin sets the working term's,
`/me` and `/intro` read the current term's, and a term with no value of its own reads
the site-wide value stored before 1.70 (`termSwitch` in `lib/settings.ts`), so the
current term kept its setting with no data change.
The `/change-requests` route and
this admin queue stay reachable either way, so an admin can still log a request on a
student's behalf or a direct link still works. Proof files render only on the per-student page, as inline
`EvidenceThumb`s (thumbnail → lightbox, like travel); each thumb fetches a preview through
the Drive proxy, so only the newest `CHANGE_PREVIEW_ROWS` (3) file-bearing requests get
thumbnails and older ones fall back to plain proof links. Every request row is an
outline box; resolved requests read as done everywhere: green-tinted row + the
shared `ChangeStatusBadge` (check icon). Both surfaces use the
`ChangeRequestResolvedCheckbox` island (checked = resolved, uncheck reopens; withdrawn
shows no control), and the per-student header email is a `SelectableEmail` island
(click selects the address for copying). The **daily digest email** carries an inline deep link on every
request line and goes ONLY to the v0.47 admin-configured recipients
and honors the digest toggle plus the master email switch. It reports the **current
semester's** open, unreported requests only (1.61): `runChangeDigest` reads the pointer
once, before stamping anything (a broken pointer throws, so nothing is stamped or sent),
and passes it to `loadPendingDigestRequests`. An earlier semester's requests it never
reported are not emailed; they stay in that semester's queue. Because a digest link can
still be followed while an earlier semester is selected, the per-student page keeps
saying which semester the request is from. `runChangeDigest` is
idempotent via `digestSentAt` (stamped once at least one recipient was sent it; since
1.60 every recipient is still tried when one throws, and the rows are stamped even then,
so a recipient whose send threw misses that digest while the requests stay in the admin
queue, rather than everyone else getting the growing batch every day; a run that reached
nobody, by a skip or every send throwing, leaves rows unstamped and the next run sends the
batch again; since 1.47 a message that was only logged or blocked by the test-recipient
guard is not a send) and is triggered by the **in-app
scheduler** in `changes/scheduler.ts`: started once per server process from
`src/instrumentation.ts` (Node runtime only; production always, dev only behind
`DIGEST_SCHEDULER_DEV` so local servers and Playwright runs never send spontaneously),
it ticks every 5 minutes plus once at boot, asks the pure `isDigestDue` in
`changes/digest-schedule.ts` (TDD) whether the 7:00 America/Chicago send instant —
DST-correct via `Intl` zone math — has passed without a recorded run (null last-run ⇒
due, so downtime catch-up is free), then takes an **atomic compare-and-set claim** on
`change_digest_last_run` (`claimChangeDigestRun` in `settings.ts`: UPDATE … WHERE
value = the-value-read, or insert-if-absent for the first run; 0 affected rows = lost
race) before calling `runChangeDigest`, so two processes on one DB cannot double-send.
`POST /api/cron/change-digest` with `Authorization: Bearer $CRON_SECRET` remains as a
**manual fallback trigger** (it bypasses due-check + claim deliberately; unset secret ⇒
the route refuses; docs/deploy.md, Server prerequisites step 7).
The shared `DAY_LABEL` map now lives in `domain/types.ts` (grids, exports, emails).

**A request can span several days, and admins can edit or delete one (1.33).** The day
column takes `multiple` as well as a weekday (migration 0035; `changeRequestDayEnum` in
the schema, `ChangeRequestDay` + `CHANGE_REQUEST_DAYS` in `domain/change-requests.ts`),
and every list, the queue, and the digest print it through `changeRequestDayLabel`
("Multiple days"). The form opens on **Multiple** (`CHANGE_REQUEST_DAY_OPTIONS` puts it
first). Under the shift-time box sits a row of **quick-insert pills**, one per distinct
shift span of the targeted person's position: the pure `shiftTimeOptions(blocks, day)`
filters by day type (Multiple shows both), dedupes identical spans, labels them with
`formatSpan`, and always ends with a **Multiple** pill (`MULTIPLE_SHIFT_TIMES`, 1.40) for
every position, so it is the lone pill when there are no blocks; `insertShiftTime` fills
or appends (", "-joined, never twice). The page
passes the initial target's blocks (the `?student=` employee, else the signed-in user);
picking another employee fetches theirs through the admin-gated `adminShiftTimeBlocks`,
which returns only `dayType/start/end`. On the per-student page each request row carries
**Edit** and **Delete** (`components/admin/ChangeRequestEntryActions.tsx`, modeled on
`TravelEntryActions`) over `updateChangeRequest` (day, shift, comment, permanent through
`validateChangeRequest`; status and the digest stamp untouched) and `deleteChangeRequest`
(the row goes, its file rows cascade, then each Drive proof is `relayDelete`d best-effort,
the same order as `removeTravelRequest`). The row itself is two compact lines: day and
shift (wrapping anywhere) with the status badge and resolved checkbox pinned right, then a
small "permanent / one time · stamp · Edit Delete" line, then the comment.

## Edit-window enforcement (PLAN §13)

Gates the student form on **admin-configured student groups** with open/close
windows — three gates: (1) **membership** — a student must
have a persisted `students.groupId` or they're **denied** the form (no inferred fallback);
(2) **window** — their group's window must be **open** to edit, else read-only; (3)
**post-submit lock** — an optional per-group `groups.lockAfterSubmit` flag that keeps
**accepting new submissions** while open but makes a student **read-only once they finalize**
(`status = submitted`) — drafts unaffected, so new submissions still flow (default **off**).
The pure state machine is `src/lib/domain/window.ts` (`windowState` → `before|open|closed|
unconfigured`; `canEditInWindow` = open only; `unconfigured` locks — the secure default;
`canEditSubmission`/`isLockedAfterSubmit` fold in the post-submit lock), shared by the
server gates and the UI. `resolveStudentAccess` loads the submission status + group flag and
returns `canEdit` + `lockedAfterSubmit` (the student pages show a `SubmittedLockBanner` vs.
the window banner; admins toggle the lock per group via `setGroupLockAfterSubmit`).
**Exactly one group holds `groups.isDefault`** (seeded as **"New Student"**, id `default`;
re-pointable via `setDefaultGroup` — test group refused; the flag holder can't be
deleted): it catches ungrouped/self-added students **only when** the admin's
default-assignment toggle is on; the batch sweep, the **Assign ungrouped students now** button (`runDefaultAssignmentSweep`),
assigns it (resolved by flag, never by id) to `groupId IS NULL AND groupAssignedAuto =
false` students and marks them auto (sticky `students.groupAssignedAuto`, so a later
manual unassign isn't re-grabbed). Group assignment is **persisted** — written by the
admin (picker / pasted emails), the sweep, or `placeNewMembers` (`membership.ts`, plain),
which the roster import calls in its transaction for everyone new to the term: when the
import's term is the current one and the toggle is on, they land in the default group,
marked auto. An import into another term places nobody, so `/admin/roster` warns
there and the toggle on `/admin/groups` is locked (`setDefaultAutoAssign` refuses
outside the current term; the sweep button still sweeps the selected one). A future self-add flow
would call the same function. **Test accounts are
locked to the test-accounts group:** `canJoinGroup` in `membership.ts` (pure) lets a
synthetic address into the group of kind `test` and nowhere else, and nobody else into
it. `assignStudents`, `unassignStudents` and the sweep quietly skip whoever it refuses
(the first two refuse only when that is everyone), and a pasted list for the test group
is refused. The UI never mentions it: the assign card leaves test accounts out of its
list (`withoutTestAccounts`) and the test group out of its targets, and the per-student
page offers no group control for a test account. The test-users manager and the semester rollover place test accounts directly
through `assignMembers` / the rollover insert, within the same rule. Migration `0005` adds
`groups` + the two student columns; `0006` drops the old unused `form_windows` table
(superseded); `0007` adds `groups.lockAfterSubmit`. The seed inserts the "New Student"
group only if absent (default-flagged only when no group holds the flag). The
**travel-excusal cutoff** (default: the day before the term starts) lives on the term
(`getTravelCutoff` in `settings.ts`), editable on the Semester page, `/admin/terms`
(moved there from `/admin/groups` in 1.49; part of the details card, `TermDetailsForm`,
since 1.63), which also carries
the **"Accept late travel" toggle** (`terms.late_travel_accept`, read via
`getLateTravelPolicy`, written by `setLateTravelAccepted`). Off (default), on/after the
cutoff the travel step **refuses** new entries and locks existing ones; on, entries
keep flowing but store `excused: false` (late) and finalize raises `travel_late`. The
pure policy seam is `LATE_TRAVEL_POLICY`/`decideTravelSubmission` in
`domain/travel.ts`; every gate (`addTravelRequest`, `removeTravelRequest`, the
`/travel` page) passes the configured policy, and the hub's `travel-cutoff-past`
warning is suppressed while late travel is accepted. A second toggle,
**"Keep travel open after the form closes"** (`terms.travel_after_close`, written by
`setTravelAfterClose`, 1.65), keeps the travel step alone editable after a closed
window until the cutoff, when the cutoff is after the group's close
(`travelOpenPastClose` in `domain/window.ts`). `resolveStudentAccess` reports it as
`travelOpenUntil` (null unless it applies; the post-submit lock still wins);
`canEdit` stays the whole form's answer, and only the travel actions opt in, via
`requireEditableStudent(onBehalfOf, termId, "travel")`. The `/travel` page swaps the
closed banner for a "rest of the form is closed" notice and drops Continue; `/me`
links to it. Late entries render a red outline
plus a red late pill on the student list, the upcoming-travel list, and the
per-student card.

## Drive folder layout (PLAN §12)

Each term has its own folder under the configured root (`DRIVE_FOLDER_ID`); fall 2026
uses the root itself (`drive_root_term`). The term's folder holds its running
`Muster Responses` spreadsheet and the other sheets; **all of a term's proof files live
in a single `proofs/` subfolder** (named `{email}__{kind}__{timestamp}.{ext}`). Folders
are created on first use and their ids cached in `app_settings` under per-term keys
(`src/lib/settings.ts`); they are never looked up by name (1.58). A sheet is found by its
cached id, then by name in the term's folder, then created. Concurrent first writes
share one in-flight creation. See "Drive per term" under Terms. The
sheet is written via the **Google Sheets API v4** (`drive/api.ts` `createSpreadsheet`
[empty native sheet via Drive] + `writeSheetValues` [read title → clear → RAW values →
freeze/bold header]) — within the `drive.file` grant (the Sheets API is now enabled on the
Cloud project). The export matrix is pure (`admin/export.ts`, test-first) and shared by the
CSV route (`/admin/responses/export`) and the Drive sheet; `admin/export-data.ts`
bulk-loads it; both are driven from the **Responses card on `/admin/drive`** (1.27),
next to the grant they depend on, rather than from a row of buttons above the response
list; `admin/sheet-sync.ts` orchestrates the rebuild behind a **split rate limit**
(pure `cooldownRemainingMs`): a **30-second** cooldown for the admin "Rebuild" button vs. a
**10-minute** cooldown for the best-effort resync after a student submit. Timestamp columns
(Submitted/Last edited) render full UTC `h:m:s`; proof columns are public Drive web links so
folder members can open them straight from the sheet. Note: user-facing copy says **"proof"**
(the `evidence/` lib modules, the `/api/evidence/[fileId]` proxy, and DB columns keep the
old name; the student-facing pages are now `/course-schedule` + `/travel`).

## Admin-views layering (`src/lib/admin/` + `src/components/admin/`)

`summary.ts` is the
**pure** presenter (`hourCap`, `buildAdminGrid` — overlays the saved selection +
auto-assigned cell onto the shared `availability/grid.ts` model as per-cell
on/auto/off, plus the computed high-demand set). `data.ts` (server-only) loads
`loadStudentDetail` (student + position + blocks + submission + selection/auto split +
flags + evidence via `evidence/data.ts`), `listResponses(filters)` (the canonical nav
order, now filter-aware; each row also carries `hiredOn` plus an `openChangeRequests`
count from one grouped query over the term's `change_requests.status = "open"`, the student's
`groupName` from a left join on `groups`, and `scheduledMinutes`),
`getResponseNeighbors(email, filters, sort)` (prev/next + the
filtered short list for the header jump menu), and `loadUpcomingTravel` (2.3).
`listResponses` is **roster-wide**: `FROM students LEFT
JOIN submissions`, so a student with no response is a row with null submission fields.
The three-way status is one exported rule, **`responseStatus(row)`** → `submitted |
draft | missing`, shared by the list, `listNonResponses`, and the per-student header: a
submission row alone means nothing (an admin action can create an empty draft), so
`missing` covers both "no row" and "a draft the student never confirmed"
(`confirmed_at IS NULL`; see the form-flow section). The **group + position + flag +
off-roster + all-students + start-date filters** are a pure
seam (`response-filters.ts`, TDD) parsed from the URL on both `/admin/responses` and the
per-student page, so the filter follows you and the neighbor walk stays in lockstep;
`ResponseFilterBar` drives the URL. **Sort travels with the filters** (1.23,
`response-sort.ts`): it used to be client-only state inside the table, so it stopped at
the row you clicked and the walk was always in name order, which made "next" a student
nowhere near the one under the cursor. The order now rides in the URL (`sort` + `dir`,
absent while it is the default name-ascending) on the row links, the prev/next links,
the jump dropdown, and the crumb back to the list, and the server orders the walk with
the **same comparator** the table sorts by rather than a second one kept in step by hand.
`sortResponses` breaks ties on name so the order is total: without that, two students
with equal flag counts could swap between the table and the walk and "next" would not be
the row underneath. Visibility lives in this seam too (not the
`listResponses` SQL): off-roster responders are hidden unless `roster=all`, and
never-started students unless the submission-state select asks for them (`status` =
submitted|draft|missing|all, empty being the default view that keeps the dashboard a list
of responses; the old `all=1` link still parses as an alias for `status=all`), each badged
in the list. `getResponseNeighbors` re-lists with off-roster on when the student being
viewed isn't in the filtered list, widening the submission state only when none was
chosen, so a chosen state still governs the prev/next walk.
The start-date filter (`started` = before|after|on + `startedDate`, applied only when
both halves are valid) compares `students.hiredOn` by calendar day; rows with no hire
date never match.
**Default filters.** An admin can save the current filters as their own default
(`responseFilters` in the admin preferences, stored as the normalized query through
`normalizeFilterQuery`, null for none; `saveResponseFilterDefaults`). A visit whose URL
holds **no filter key** (a sort alone does not count) is redirected server-side to
`?<saved>` plus its sort (`defaultFiltersRedirect`, pure and tested), so the URL stays
the one place the filters live and the row links keep carrying them. The defaults are
per admin but group and position ids are per term, so `usableDefaultFilters` first drops
an id the working term lacks (after a rollover, or with another term selected); if
nothing is left there is no redirect. Any filter key wins,
including dashboard links like `?review=todo` and a half-set start date. Because a bare
URL now means "my defaults", choosing no filters while defaults exist navigates to the
sentinel **`filters=none`**, which counts as a chosen (empty) view; `listFilterQuery`
keeps it on the row links and the per-student page's links so the walk and the crumb
back do not snap to the defaults. The filter bar shows **Save as default** and **Reset
filters** (back to `?<saved>`, or bare) only while the active filters differ from the
saved ones.
**Scheduled hours on the list (1.27):** `scheduledMinutes` is the current run's cycle-
averaged weekly minutes for that student, from a module-private
`scheduledMinutesByStudent()` that reads the current run once and measures every
student's rows with the generator's own `weekMinutesForRows`. That is the same measure
`/admin/schedule`'s student table and the one-student popup quote, so no two surfaces
put different hours on the same rows. It is null before the first run and for anyone the
run holds nothing for, which is what lets the Hours cell tell "not scheduled" from
"scheduled zero hours"; it is independent of the `scheduled` mark, because the run is
what says how many hours somebody has. This is a console-side read composing
`schedule/data.ts` (`loadCurrentRunRow`), the same direction as the popup's loader. The list itself (`ResponseList`) is a full-width
`ms-table ms-table--stack` (the console's table, which replaced `.stack-table` in 1.67)
on a `width="full"` page, like every other list: rows stack
into labeled blocks under 720px; the Flags cell is width-adaptive via the CSS-only
`.ms-ls-flags-full`/`.ms-ls-flags-count` pair in `admin-lists.css` (individual red pills
on a wide screen and in stacked mobile rows, the compact count + alert pills between); an open
change-request count pill sits next to the name (nothing at zero); a `missing` row shows
the red status badge, dashes for its submission-only cells, and no delete control.
It also takes `ms-table--zebra` and `ms-table--hover` (`admin.css`; the 1.27
`.ruled-table` / `.hover-table` classes in globals.css are gone): banded rows, and a row
that dims under the cursor to match the fact that the whole row is the link. **The filters and the search share one panel** above
the table: the page builds `ResponseFilterBar` and hands it to `ResponseList` as the
`filters` prop, because filtering and searching are one job and the search term is
client state the table owns. The element is keyed at the page, since React cannot tell a
Flight-deserialized element was static JSX and warns about a missing key otherwise. The
Group cell prints the group name, or **"no group" in red**: ungrouped is a gap somebody
has to close. The Hours cell is `scheduled/requested` once the run holds shifts and the
requested figure alone otherwise, and the scheduled mark is a **solid green pill**, not a
tick, so the column can be read down at a glance. A calendar icon beside each name opens
`StudentScheduleModalLink`, the same current-run popup the schedule page's shift count
opens; the trigger stops the click reaching the row, and `Modal`'s overlay does the same
for the click that dismisses it, so neither navigates. `StudentScheduleModalLink` no
longer styles its own trigger (its two call sites do), which is what lets one component
serve an underlined count and an icon button. The
Travel and Extracurriculars cards carry an `AddEvidenceButton` link (v0.67; **Add** on
travel, **Edit** on extracurriculars since 1.33) that writes through the student evidence
actions; travel entries additionally carry
**Edit** and **Remove** (`TravelEntryActions`, 1.23), through `updateTravelRequest` and
the existing `removeTravelRequest` on the same on-behalf seam. Editing covers the dates
and the note only: the proof is the evidence for the trip and `excused` records how the
entry arrived relative to the cutoff, so neither is something a date correction should
rewrite (swap a proof by removing and re-adding). Both statements are scoped to the named
student's submission, so an id from someone else's entry cannot be driven through them.
See the evidence/Drive section.
`actions.ts` ("use server", **admin-gated**) owns
`setScheduled` / `saveSchedulerNotes`, both through one `updateSubmission` that calls
`ensureSubmissionId`: the draft row is **created on demand**, so the scheduler can put
notes and a scheduled mark on anyone on the roster (gated on the student existing, since
`studentEmail` is an FK; `deleteResponse` still refuses when there is no row).
The per-student page is a server component that renders for
**any** roster student, submission or not: with no submission the selection is simply
empty, so the KPI cards, the hours calculator over an empty grid, the scheduler-notes
card, and the empty evidence cards (each with a quick link to add entries on the
student's behalf; see the evidence section) all still render, while the **Flags panel is
deliberately hidden until the student has started** (against an empty selection every
check would read as failing) and a student with no position gets a notice instead of the
calculator. The header carries a red bar on its leading edge (`ms-st-head--unsubmitted`) with a
draft/missing pill until the response is submitted; its controls are the console's
`Button` / `ButtonLink`, whose hover states are in `admin.css` (the `.btn-hover` class
that inline style objects needed is gone).

**Header timestamps (v0.82).** `ResponseStamps` renders both submission stamps as two
label→value rows in one tinted panel: **Submitted** (write-once first submit, "not yet"
on a draft) and **Last updated** (the student's own last edit). See the availability
section for who is allowed to move each. Two constraints are load-bearing. The pair is
**two lines, not four** (label inline with its value) and tuned to stay **under the 40px
avatar** beside it, so the avatar remains the tallest element and the bar keeps the
height it had when it showed one timestamp — if you change the font size, line height, or
padding, re-measure. And the old header fell back to `updatedAt` when `submittedAt` was
null, which labelled an edit time as a submit time; the stamps are now distinct fields
and never substitute for each other. `fmtStamp` is the page's one timestamp format
(US Central, seconds dropped; the change-request rows use it too since 1.33). The client
islands are `MarkScheduledButton`, `NotesCard`, `EvidenceThumb` (one
thumbnail+lightbox for all three evidence kinds, from `components/evidence/`; the course
schedule fills its card with the larger `?size=preview`, so a PDF shows its first page),
`PrefGridCalculator`, and `JumpMenu`
(the header name → responder-list disclosure; a client wrapper around the native
`<details>` so a click outside or Escape closes it, not just a second click on the name).
`PrefGridCalculator` **is** the availability card: the admin clicks grid cells to try a
schedule and a corner readout shows the live hours from the same `computeCapacity` (cycle-averaged)
that drives preference capacity, so the trial recomputes hours identically to entry. It
seeds from the student's picks (readout opens at their pref. capacity), reads the
persisted picks/auto overlay from `buildAdminGrid` (`admin/summary.ts`) as a reference
layer, and offers Reset/Clear. A trial is client state **until the admin saves it**
(v0.81): once anything differs from the student's picks a **Save** joins Reset/Clear and
runs `Save → Saving… → Saved`, calling `saveAvailabilityFor` (see the availability
section) to write the selection + rotation on the student's behalf. Nothing else in the
card persists, so it stays a calculator that can commit rather than an editor. The
settle is prop-driven, not a local mutation: `router.refresh()` re-renders the page, the
saved trial returns as the student's picks, `dirty` drops, and the button retires itself
(the "Saved" receipt also self-clears after `SAVED_MS`, and **any** edit drops it
immediately so it can never describe a trial that has moved on). The weekend rotation
pill is part of the trial too: clicking it flips A/B ↔ every-weekend, re-weighting the
weekend (×0.5 ↔ ×1.0) in the same `computeCapacity` call, and Reset restores the
student's real rotation along with their picks. The pill keeps its submitted look (filled
blue for an every-weekend opt-in, quiet for A/B) but takes the grid's amber dashed ring
once flipped, so a trial rotation never reads as the student's answer. When the trial's weekend holds **only**
the auto-assigned shift, the readout becomes a **range**: the upper bound is a second
`computeCapacity` over picks + the auto cell (so it tracks the rotation), tinted
`--color-text-auto` because those hours are additional and not the student's own pick.
Any weekend pick in the trial replaces the auto shift, so the range collapses to the
single number that pick already counts for. Since 0.99 the card is titled
**Availability and schedule** and carries the current run's assignments as a second
layer: a cell splits **only when this student has a generated shift** (or while Edit
schedule is active): an inner square for the student's pick and the outer square for
the scheduled shift (engine rows green, manual rows violet), so a shift that is only
scheduled is a hollow square, with a legend (a diagonal split until 1.67). With no
schedule to compare against, the preference fills the whole square and the legend
drops the split explainer and the scheduled swatches (the `hasSchedule` prop, 1.01).
The layer is fed by `buildAdminGrid`'s optional assignments parameter (`AdminCell` = `{selected,
autoAssigned, assigned, assignmentSource}`, loaded via `loadStudentCurrentAssignments`
in `schedule/data.ts`). An **Edit mode** toggle picks the click target: **Edit
preferences** is the trial/save behavior above; **Edit schedule** (disabled with a
generate-first note until a run exists) is the SAME trial/save shape since 1.15. Clicks
build a local trial of the run's rows for this student and write nothing; Save sends the
whole diff to `applyScheduleEdits` as one transaction (see the schedule generation
section), and Reset drops it. There is no Clear in schedule mode: wiping a schedule
should not be one click inside the grid itself. The Student details card below carries
its own last-resort `ClearStudentScheduleButton` (v1.39) instead, a quiet two-step
button separate from the grid, for when their rows are wrong in a way cell-by-cell
editing isn't worth it; see the schedule generation section's Clearing entry. A click
that would break the unique-coverage rule is refused on
the spot, in the sentence the server would use (`dayConflictMessage`, shared so the two
cannot paraphrase each other); a removal is always allowed in a trial, since a later add
in the same batch can make it legal and the save-time check on the final state is the
truth. Pending cells carry the amber dashed ring the grid already uses for "deviates",
with a matching legend entry, a pending add showing the manual violet in its schedule
half and a pending removal showing that half empty.
**The weekend header carries a rotation control per mode** (1.24), because the two modes
ask different questions of it: in preference mode it is the pill above, the student's own
A/B ↔ every-weekend answer; in schedule mode it is **the run's rotation**, read off the
student's current-run rows (`weekendCohortOf`, the `scheduleCohort` prop) rather than off
their answer. Flipping it there moves every weekend row they hold, and while the plan is
alternating a small **A / B** pair beside it picks the week. It is part of the schedule
trial: nothing is written until Save, Reset drops it, the pill takes the same amber dashed
ring, and Save sends the chosen rotation as a fourth argument to `applyScheduleEdits` so
the rows and their week move in one transaction. The argument goes only when the admin
actually moved it, which is what keeps a batch of cell edits from normalizing rows that
carry a mix of A and B (see the schedule generation section). A rotation with no weekend
shift to put in it is not a change and offers no Save; leaving every-weekend lands on the
week the run recorded, else A.
Since 1.15 the readout line carries **two** figures: the preferred hours above and the
student's **scheduled** hours from the current run. They render in a fixed order, preferred
then scheduled, and the mode changes only which one is full size with its status line beside
it and which collapses to a labelled miniature ("12.5h scheduled", "10h preferred") so the
two can never be read as one number. Order is fixed on purpose (1.22): a figure that changed
sides as well as size on every mode click had to be re-found each time. The shared `Readout`
component holds both forms.
The scheduled figure is the `scheduledMinutes` prop, totalled on the server with the same
`weekMinutesForRows` the schedule page's student table uses and off the run's own
rows, so a row carried on a retired shift still counts and every `router.refresh()` after
a schedule edit moves it. Since 1.24 that measure weights the weekend by **the rows' own
cohorts**, not by the student's rotation flag: those rows are the schedule, so moving
somebody onto every weekend in it has to move what it comes to. Nothing the engine
generated reads differently, since it only ever writes "every" for an every-weekend
opt-in. While the schedule trial is dirty the figure follows it, as
`scheduledMinutes` plus a **delta** between the trial's grid cells and the persisted ones
(both `computeCapacity`, each under its own rotation, so a rotation move re-weights here
too): a delta rather than a fresh total precisely so the retired-shift rows above stay
counted. Neither side reads the preference trial's pill, which answers a different
question.
**Which figure answers to which rule** was corrected in 1.22. The **cap** is now judged on
the scheduled figure alone: selecting past it is expected and allowed (PLAN §5 #3), so a
red "over Nh cap" on a preference total was reporting a rule that does not exist. The
scheduled figure carries both verdicts the schedule page's student-table pills carry, on the
same predicates (`isOverMaxHours`, `isBelowMinHours`) so the two surfaces never disagree:
"over Nh cap" in the danger accent, "below Nh floor" in the warning accent, else "scheduled",
"trial schedule" while dirty, or "nothing scheduled" at zero (zero reads as its own state
rather than a floor miss). A verdict survives the miniature form, appended after the noun
("21h scheduled · over 20h cap"), so leaving schedule mode is not what silences it. The
preferred figure keeps the **floor** alone, since that rule is about whether the picks can
reach the minimum, and it is the live cue while the admin composes a trial that the
server-rendered flags panel below cannot be.
Preference saves that fail hard rules warn and need an explicit Save anyway (see the
availability section). The flags & checks
panel is **recomputed live** from `validateAvailability` + the evidence, not read from
the persisted `flags` rows. The **`Weekend closes` card** (v0.70, PLAN §18c) closes the
last hole in "everything about one student on one page": `loadStudentCloseClaims`
(`closes/data.ts`) joins `close_claims` ⋈ `close_slots` and `loadStudentDetail` pulls it
in parallel with the evidence, so it costs no extra latency. Visibility is gated on the
**same predicate the student `/closes` step uses** (`isCloseStepRequired` = shift-lead **and**
a non-empty inventory), so the card and the step can never disagree, non-leads
short-circuit before any query, and it stays invisible while the closes feature is dormant.
It renders through the pure `formatCloseSlot` (`domain/close-claims.ts`) and is deliberately
compact (a title+pill row, ≤3 lines, a link) because the page's design constraint is that
it fits 1920×1080 without scrolling. It also renders standalone when a lead has claims but
no submission, since an admin can assign closes before the lead ever opens the form.
New admin pages: `/admin/travel` (2.3); `/admin/schedule-email` (2.4) was added here
too and removed in 0.99 (roadmap 6.1). Wireframe design tokens (`--color-*`,
`--border-radius-*`) live in `globals.css`.

### Google Form paste import (1.46)

**Paste form response** in the per-student header (`FormPasteButton`) brings in one
Google Form response copied by the sheet script. The full contract and rules are in
`docs/form-paste.md`; the layering:

- `lib/admin/form-paste.ts` is pure: it parses the `MUSTER-FORM v1` text, reads the
  answers, and builds a plan of steps from the paste plus an `OnFile` snapshot the page
  already has (no extra query). Each step carries its preview text, what's on file, and
  whether it starts checked.
- `lib/admin/form-paste-apply.ts` runs the checked steps against a `PasteActions` object.
  The component passes the real server actions; the tests pass fakes. Uploads run first
  so the notes footer (`form-file: <driveId> -> <fileId>`) is written from what actually
  landed. Every step reports its own result, and a failure never stops the rest.
- Writes go through the existing on-behalf actions. The upload actions return the new
  Drive `fileId` for the footer, and `addTravelRequest` honors `excused=0` from an admin.
  `lib/admin/form-paste-actions.ts` adds `saveEveryWeekendFor` (re-syncs
  `revalidation_failed` like desired hours) and `recordFormResponse` (status submitted,
  `submitted_via = google_form`, the form's timestamp, a responses-sheet refresh, and a
  `revalidation_failed` re-sync, since the earlier steps checked the row as a Muster one).
- A Google Form response has no availability, so while none is on file
  (`availabilityNotCollected` in `domain/validation.ts`) `syncRevalidationFlag` judges it on
  desired hours only and the per-student Flags card shows a neutral line instead of the
  availability checks (1.63).
- `submitted_via` shows as a "via Google Form" tag in `ResponseList` and the student
  header. `travelStanding` in `domain/travel.ts` keeps an imported no-proof entry from
  reading as late on every travel surface and in the export.

### Every answer is editable on the per-student page (1.33)

The per-student page lets the scheduler change anything the student's form collects,
never requiring an upload (the evidence and change-request sections above cover those
cards). The rest:

- **Requested hours.** The number in the REQUESTED tile is `RequestedHoursEditor`: a
  plain-looking button (dotted underline and faint fill on hover or focus, title "Click to
  edit") that turns into a number box; Enter or blur saves, Escape cancels, an empty box
  clears the answer. `saveDesiredHoursFor` in `availability/actions.ts` **overwrites
  `submissions.desired_hours`** (owner's call: this is not part of the 1.07 internal copy),
  validates through the same `checkDesiredHours` floor as the student form plus a
  whole-number check, re-syncs `revalidation_failed`, and never moves `updated_at`.
- **Notes.** Scheduling notes and student notes are one component, `NotesCard`
  (`kind: "scheduling" | "student"`): the full text as `pre-wrap` paragraphs (never a
  text box, never truncated; "No notes." when empty), edited in a modal opened by the
  header's **Edit** or a **double-click** on the text, and saved by Save or
  **Ctrl/Cmd+Enter** (`submitOnCtrlEnter` in `components/form-keys.ts`, 1.41, which clicks the
  form's submit button so a pending save can't go twice; the extracurricular details and
  change-request Edit dialogs use it too, the schedule email dialog does not). Scheduling notes save through
  `saveSchedulerNotes` (`lib/admin/actions.ts`), student notes through
  `saveStudentNotesFor`, which has the same gating and stamp rule as desired hours.
  Both of those availability actions share a private `writeAnswerFor` (gate via `requireEditableStudent`,
  `ensureSubmissionId`, responses-sheet refresh when submitted, revalidate).
- **Group.** `StudentGroupChanger` sits under the position changer: a select defaulting to
  the student's group (`StudentDetail.groupId`) plus "No group", saved through the
  existing `assignStudents` / `unassignStudents`.
- **Coverage is a card like the rest.** The position's coverage grid moved from a
  full-width panel under the dashboard into the masonry as its last card. The tables
  are sized to their numbers, never stretched to the card (1.67 dropped the `stacked`
  prop that did): side by side when they fit, Weekends wrapping under Weekdays when
  not, each scrolling sideways inside the card. The card also opts into `compact` (v1.38): no Target column and
  no tier/close pills on the Shift column, so the grid needs less horizontal scrolling
  next to the card's own narrow width. `/admin/schedule` keeps the full columns.
- **Availability and schedule card.** It opens on **Edit schedule** whenever a current
  run exists (the tab is disabled otherwise, so Edit preferences stays the fallback). In
  Edit preferences a read-only chip beside the rotation pill ("Sched A", "Sched B",
  "Sched E") shows the week the **saved** run puts the student's weekend on
  (`scheduleCohort`), so the answer is visible without switching tabs; it is a
  `role="note"` span, not a control, and it is absent in Edit schedule and when the run
  gives them no weekend.

## Admin overview (roadmap 4.1, PLAN §10b, v0.68; laid out anew in 1.67)

`/admin` used to be 13 bare links and loaded no data. It is now the daily entry point,
titled **Overview** (older notes call it "the hub"), and it answers "what needs me
today?" before it offers navigation.

Three layers, and the split is the point:

- **`dashboard.ts`** (server-only) fetches, and only fetches. Everything runs in one
  `Promise.all`. Most reads are aggregates (`count`/`GROUP BY`) or reuse the existing
  cheap status helpers (`getDriveGrantStatus`, `getRosterStatus`, `hasCloseInventory`,
  `getLastSheetSync`, the email settings); the row-heavy list loaders (`listResponses`,
  `listNonResponses`) are deliberately **not** reused. The one exception is the student
  roll: one thin row per **on-roster** student (~400), because it lets every
  submitted/draft/never-started/ungrouped/stalled/no-schedule split fall out of a single
  pure pass, and because reusing `listNonResponses`'s exact roster predicate is what
  keeps the hub's totals from drifting away from `/admin/non-responses`.
- **`dashboard-view.ts`** is **pure** (TDD, no I/O) and owns every policy decision: what
  counts as a problem, how bad it is, what order the problems appear in, who is worth
  nudging, which blocks look thin. `buildDashboardView(snapshot, now)`.
- **`app/admin/page.tsx`** renders. No derivation.

**The alert list renders only what is actually wrong**, worst first, and collapses to one
green line otherwise. Rows disappear when fixed; they are never greyed out. The dangers
are the states that silently stop a student submitting (Drive disconnected, Drive
connected but **failing**, no group, a group whose window is `unconfigured`, a **position
whose shift blocks a student can never satisfy**) or that mean stored data is now wrong (`revalidation_failed`, a dead digest
scheduler); warnings are things to get to. The no-group and unconfigured-window cases were
previously **invisible**: `windowState()` already returned `unconfigured` and
`resolveStudentAccess()` already denied `no-group`, but nothing surfaced either to a human.

**Configuration and integration errors are now surfaced too**, each reusing an existing
pure seam rather than re-deriving:
- **Positions/shift-blocks** run through the same `blockSetWarnings` (`domain/config-validation.ts`)
  the `/admin/positions` editor shows, over every active position with on-roster students.
  A block set that cannot reach the hour or day floor (the extreme being **no blocks at
  all**) is a `danger` (those students can never submit); a missing weekday or weekend
  layout is a `warning`. `blockSetWarnings` gained `no_weekday_blocks` and
  `min_days_unreachable` for this. Students left on a **deactivated or merged** position,
  and roster emails that are **not `wisc.edu`** or that **look like a name alias** (dotted
  NetID) rather than the sign-in address, are warnings: all three quietly lock a student
  out with no other signal. The on-roster non-`wisc.edu` check is defence in depth: the
  importer already skips those rows (they can sign in through neither Google nor
  magic-link, both gated on `isWiscEmail`), so it fires only if one lands on the roster
  another way. The live signal is the **import skip**: a real worker entered with a wrong
  email silently never lands on the roster, so `roster_imports` carries a
  `skipped_non_wisc` count and the hub flags **the last import's** non-`wisc.edu` skips
  (it clears on a clean re-import).
- **Env/settings misconfig** the hub can read without a probe: `DRIVE_FOLDER_ID` unset
  (uploads go to a personal Drive), the **travel cutoff already past** while a form window
  is still open, a **recently closed window** that left members unsubmitted, and the
  running **responses / SL-closes sheets that have never synced** while there is data to
  mirror. Boot-time misconfig (`GOOGLE_CLIENT_ID`/`SECRET` empty, `NEXTAUTH_URL` still
  localhost, and since 1.47 `RESEND_API_KEY` empty or `EMAIL_FROM` not a sender address)
  is caught earlier, in `env-guard.ts`, which refuses to start prod. That retired the
  hub's `email-no-key` danger, which could only fire in production.
- **Imminent unresolved travel** (`travel-imminent-unresolved`, a warning): any travel
  entry starting within `IMMINENT_TRAVEL_DAYS` (2) days that no one has ticked resolved,
  naming up to three students. The snapshot no longer carries a `travelCount: number`;
  `dashboard.ts` `loadTravel` hands the pure layer a single de-duped `travel[]` list
  (`{ studentName, startDate, endDate, resolved }`) that drives **both** the travel tile
  count (`travel.length`) and this alert. Start dates compare as ISO strings against the
  UTC day, matching how `upcoming-travel.ts` buckets, so the alert and the list agree.
- **The digest-scheduler check is no longer gated on the open queue.** Because every run
  stamps `change_digest_last_run`, a missing or stale stamp means the *scheduler* is dead
  (it would stop all future catch-up), so `dashboard-view.ts` calls `digestRunHealth()`
  directly and fires on `never-ran`/`stale` even on a quiet day (the startup grace covers
  a just-booted process).
- **Nudge lists are scoped to open windows** (all three, and so "Copy all"): reminding a student whose window has not
  opened (cannot start) or has closed (locked out) points the admin at people they cannot
  help.
- **The test-accounts group (the term's group of `kind` `test`, "Test accounts") never appears in the
  Response progress table.** It is not a real cohort to track, so `buildDashboardView`
  filters it out of `groups` before returning (`dashboard-view.ts`); it still appears
  and is manageable on `/admin/groups`.

**A few `app_settings` keys exist purely so the hub can be honest** about subsystems it
cannot cheaply probe:
- `change_digest_last_run` — stamped by `runChangeDigest()` on **every** run, *before*
  any early return, so a run that sends nothing still proves the scheduler fired. Without
  it a dead scheduler is indistinguishable from a quiet week. It doubles as the
  compare-and-set target the scheduler claims runs through.
- `drive_last_ok_at` / `drive_last_error_at` — stamped after any Drive write that
  succeeds / throws (`relayUpload`, `upsertManagedSheet`). No token expiry is stored and
  the only true probe (`testDriveRelay`) uploads a live file, which must never run on page
  load. The tile says *connected as X*, never *healthy*; the **`drive-failing`** alert
  fires when the error stamp is newer than the ok stamp, catching a revoked grant that the
  row-existence "connected" check cannot see. A later success flips the order back and the
  alert clears itself.

**Least staffed shifts** counts, per (block, day), how many submitted on-roster students picked
it **themselves** — machine-assigned weekend cells are excluded, since counting them
would hide exactly the thin weekend coverage the panel exists to show. Cells nobody
picked are the whole point and a `GROUP BY` cannot return them, so the block × day grid is
expanded in code and the counts laid over it; only positions with on-roster students are
included. Open/close come from the per-position per-day-type bounds (PLAN §6.3), never
hardcoded. **It ranks, it does not alarm**: no per-block headcount target is modeled, so
a low count is only low *relative to other blocks*. When nobody has picked anything the
panel does not render at all (every block tied at zero is an empty cycle, not a shortage).

**Layout (1.67).** The page renders in the console's shell (`AdminPage`, see "Admin
design system") and is the only page that passes it `navCounts`, so the rail shows live
counts here and nowhere else (the other pages do not load the dashboard). The body
(`admin-overview.css`, `ms-ov-`) runs top to bottom: **Needs attention** beside
**Response progress** (`.ms-ov-top`, two columns that stack when each would be under
24rem); the alert panel shows `ALERTS_SHOWN` (6) rows and folds the rest under a
"Show N more" disclosure, and the progress panel holds the bar, the per-group table and
**Students to follow up** with its copy-emails buttons (the legend's submitted and
draft counts link to `/admin/responses?status=submitted` / `?status=draft`, not started
to `/admin/non-responses`; "Copy all N" copies `nudge.allEmails`, every stalled,
never-started and no-course-schedule student once). Then the daily queues as one
`StatStrip` of linked figures (To review, Change requests, Flagged, Travel, Shift lead
closes when there is an inventory). Then Least staffed shifts, Recent submissions and
System status, always open, in a grid (`.ms-ov-panels`: three across at 1280px, one on a
phone; they used to sit under a closed **More** disclosure). Nothing in the body may
force page-level horizontal scroll. From v0.72
to 1.66 the rail was part of this page only (`.admin-shell` in `globals.css`, `NavCard`
rows grouped Review / Configuration / Email, later This semester / All semesters) and
the body was a tile strip over a masonry of open panels; 1.67 moved the rail into the
shell every admin page shares and closed what is looked at less often.

A count in the rail that needs explaining carries it as a `title`/`aria-label` instead
of widening the pill. Signing out is a text link beside the admin email in the top bar
(`SignOutLink`, rendered by `AdminTools`), not a rail item.

The admin primitives live in **`components/admin/ui.tsx`** (class-based since 1.67; the
style objects it used to export, `StatTile` and `SectionLabel` are gone, see "Admin
design system"). That file is presentational only. The helpers shaped by the
generator (`FROZEN_LABEL`, `Bar`, `toneColor`, `barColor`, plus the engine/manual fill
colors) live next door in **`components/admin/schedule-ui.tsx`**, which is the one admin
UI module allowed to type-import `HealthBar`/`HealthTone` and `FrozenReason` (plan item
A2). The split is what lets a travel or responses page import the shared kit without
taking on the engine's vocabulary. The student finder (`components/StudentQuickSearch.tsx`)
is not part of the overview: since 1.37 it is rendered for admins on every page, by
`components/AdminTools.tsx` (named `AppHeader` until 1.67, when its breadcrumbs went).
`AdminTools` is an async server component that resolves the session itself and
calls `listRosterNames` (`roster/lookup.ts`) only when `isAdmin`, so the roster never ships
to a student's page; that gate is what `AdminTools.test.tsx` pins. Both files sit in the form
core (`src/components/*.tsx`), which is why neither may import `components/admin` or
`lib/admin`. The finder is a client island: the roster is small enough to filter locally,
so results are instant and there is no request per keystroke (`/` focuses it). Its layout
lives in `globals.css` (`.admin-tools`, `.student-search-*`) so it can wrap to a full-width
row under 640px and grow its tap targets on coarse pointers.

The **`review` filter** (`response-filters.ts`, `todo` | `done`) exists so the To-review
tile has somewhere to link: `todo` = submitted and not yet marked scheduled. A draft is
nobody's to review, so it matches neither side.

## Sign-in tracking & analytics (PLAN §10, §11, v1.06)

"Has this person logged in?" is separate from "did they submit the form?", and the app
tracks it in one nullable column, **`students.last_seen_at`**, and the same stamp
goes on the person's place in the current term, **`term_members.last_seen_at`**
(1.60), which is what `/admin/analytics` reads: a term's stamp only moves while it
is the current one, so an earlier semester's numbers do not count later visits.
The per-student Last seen card still shows the person's own stamp. The write happens at the
**single session seam** every authenticated request passes through, `getAppSession`
(`lib/auth/session.ts`) — method-agnostic across Google, magic-link, and dev-login — so
adding it there covers every path without touching the NextAuth callbacks. A null stamp
therefore means the person has genuinely never signed in.

The write is deliberately cheap. `lib/auth/last-seen.ts` (server-only) holds an
in-process `Map<email, lastWriteMs>` throttle and stamps at most once per person per
10 minutes; the pure decision (`shouldRecord`) is split into
`last-seen-throttle.ts` so it is testable without dragging in `getDb` (which is
server-only). A stamp is an UPDATE of `students` by email, a plain read of the
current term id (`getCurrentTermId`), and an UPDATE of `term_members` by email and
that id passed as a value. It is not named by a subquery inside the UPDATE, because
InnoDB would then lock the pointer row, which starting a semester holds FOR UPDATE.
A signed-in address with no roster row (e.g. an env-allowlist admin) simply updates
0 rows, and any failure, a missing term pointer included, is swallowed and retried
on a later request: telemetry must never break auth. A single container fronts prod, so the
in-memory throttle is enough; a restart just means the next request writes.

Two read surfaces. The per-student view has a **Last seen** card (kept last in the card
order) showing the timestamp or a red "Never logged in" (`loadStudentDetail` now selects
`lastSeenAt`; formatting is local to the page). The
**`/admin/analytics`** page (in the rail under Tools) is the same loader + pure-view
split the overview uses: `admin/analytics.ts` reads one thin on-roster row per student joined
to submission status, and `admin/analytics-view.ts` (pure, TDD) buckets it into the
signed-in count/share, the never→signed-in→submitted funnel, last-active recency windows,
and the never-signed-in follow-up list. The funnel's "submitted" bucket keys on
submission status, not last-seen, so a response an admin submitted on someone's behalf
still counts as submitted even with a null stamp.

## Evidence/Drive layering (`src/lib/drive/` + `src/lib/evidence/`)

The admin grants
`drive.file` once via a **separate OAuth flow** (`/api/drive/connect` → `/api/drive/callback`,
distinct from student sign-in); the refresh token is stored **AES-256-GCM encrypted**
(`crypto/secretbox.ts`) in `admin_google_grants` — never in a cookie. `drive/relay.ts` is
the only seam that touches Drive (upload/download/thumbnail/delete via `drive/api.ts` REST + a
`google-auth-library` token from `drive/oauth.ts`). Delete means **move to the Drive
trash** (`trashed: true`, 1.42), never a permanent delete; a file restored from the trash
does not come back into the app. Student uploads go through
`evidence/actions.ts` → relay → DB stores only the `fileId`; **no image bytes ever touch
the app**. `drive.file` files aren't browsable, so they're served back through an
authenticated proxy (`/api/evidence/[fileId]`, admin-or-owner via `evidence/data.ts`
`studentOwnsFile`). Pure pre-relay validation lives in `drive/upload-validation.ts`.

**Thumbnails are Drive's previews (1.61).** `?size=thumb` on the proxy (same session and
ownership check as the file itself) serves Drive's own preview image instead of the
original, and `?size=preview` a larger one; any other value is a 400. `relayThumbnail` →
`downloadThumbnail` (`drive/api.ts`) makes one metadata call for `hasThumbnail` +
`thumbnailLink` with the Bearer token, then fetches that short-lived link through
`driveFetch` **without** it: the link is itself the capability, so the token never
leaves `www.googleapis.com` on this path. The original (`alt=media`) is never downloaded on this path, and neither
the link nor the bytes are kept. No preview (no link, `hasThumbnail` false, the link
answering 401/403/404/410, a redirect to a Location that won't parse, a body that is not
JPEG/PNG/WebP/GIF) is a `404 No preview` with `no-store`, not logged; with no token sent,
a 401 from the preview host means no more than a 403. Any other answer (a 429 or 5xx
too) is a Drive failure: it throws with the status only, never the link or
the body (an error page can echo the link), logs and answers as the full path does, and
the larger size is not retried after it. Bodies that are not read are cancelled. On the
student pages a missing or failed preview loads the original in the small image, as
before 1.61, so a file just uploaded shows while Drive is still making its preview; the
admin views never load the original for a thumbnail.
The link came from an API response, so `isGoogleHttpsUrl` only lets it go to
`*.googleusercontent.com` (a suffix match, since Google may use other `lhN` hosts) over
https on the default port with no userinfo, and redirects are followed by hand (at most
2) with every hop passing the same check. The larger size rewrites a trailing
`=s<digits>` to `=s1200` (`LARGE_PREVIEW_PX`); that suffix is not a documented contract,
so a link without it is used as given, and a refused rewrite falls back to the link as
given. Drive's preview of a PDF is its first page, so a PDF thumbnails like an image.
A read-only check against the real Drive on 2026-11-25 (8 files, jpeg, png and pdf, all
with previews) found every link on `lh3.googleusercontent.com` ending `=s220`, answering
200 with no redirects and without an Authorization header, PDFs previewing as PNG, a PNG
original previewing as JPEG at 220 and PNG at 1200, and the largest 1200 preview at
460 KB.

The one thumbnail is `components/evidence/EvidenceThumb.tsx`, form-core so the student
pages can use it and the admin views import it from there. Its small image lazy loads in
a fixed box and becomes a plain file box on error (on the student pages, only after the
original also fails), also when it had already failed before hydration: an effect checks
`complete && naturalWidth === 0` and moves on to the next source. `opens` picks the
click: `"lightbox"` (every admin view) mounts the original only when opened, as an
`<img>` that switches to the `<iframe>` PDF viewer if it won't load, since a preview
can't say which the file is; `"tab"` (the student pages, in their own look) links the
original in a new tab. `preload` (the per-student page's evidence) starts loading the
original once the preview has loaded and the browser is idle, as a low-priority
`new Image()` with the lightbox's exact URL, so opening it is served from the cache
(the proxy answers `private, max-age=300`); an original that fails as an image (a PDF)
makes the lightbox open straight in the `<iframe>`. The student UI is split into two client forms —
`components/evidence/CourseScheduleForm.tsx` (course schedule + extracurriculars) and
`TravelForm.tsx` (travel) — sharing `components/evidence/shared.tsx` (the
`useEvidenceRunner` action hook, `Thumb` (the shared thumbnail plus the student's Remove
button), `Section`, styles). They render on the `/course-schedule` and `/travel` server
pages.
**Admin on-behalf entry:** both pages take `?student=<email>` (linked from the evidence
cards on `/admin/students/[email]`) and, for an admin session, render the target's
evidence with an `OnBehalfBanner` and no step indicator. All six evidence actions
thread the target into `requireEditableStudent(onBehalfOf)` (`groups/gate.ts`), via the
`OnBehalfField` hidden FormData `student` field for the upload actions and an optional
second argument for the rest; the gate admin-gates the path and skips the
group/window/post-submit gates (the admin is the authority, not the window). The
travel cutoff (PLAN §8) still applies, `relayUpload` was already identity-agnostic, and
the privacy invariant is untouched (no image bytes, still the admin `drive.file` grant).
Uploading this way starts the student's submission via the same `ensureSubmissionId`,
which leaves `confirmed_at` NULL, so they stay a non-responder. Mirrors the on-behalf
change-request path.

**Admin on-behalf entry (v0.67).** `requireStudent(onBehalfOf)` in `evidence/actions.ts` is
the gate seam: empty ⇒ the signed-in student through `requireEditableStudent` (roster +
group + window); an email ⇒ `requireAdmin` + `findStudentByEmail`, so an admin writes for a
student without their window binding (the same shape as `resolveTargetStudent` in
`changes/actions.ts`). `addTravelRequest` and `addExtracurricularFile` read that email from
FormData `student` (`saveExtracurricularNotes` takes it as a second arg); `revalidateEvidence`
then also revalidates the admin's per-student page. The **travel cutoff binds students
only** (refused by default; stored late/unexcused under the accept-late toggle) — an admin
adding an entry is the excusal call, so it stores `excused: true` past the cutoff either
way. The caller is `components/admin/AddEvidenceButton.tsx`, the **Add** link in the
Course schedule / Travel / Extracurriculars card headers on `/admin/students/[email]`
(the card is a `Panel`, and the link sits in its
`aside` slot; before 1.67 this was `SectionLabel`'s `action`): one modal per kind, the
same fields as the student form, with the
extracurricular details box prefilled from the submission so the admin edits rather than
replaces the student's text (details are one column, not per file). The **course-schedule
kind** (v0.81) is the same component against `uploadCourseSchedule`, which already took the
on-behalf `student` field — it needed a caller, not a new path. A schedule is one column,
not a list, so when one is on file the link reads **Replace** and the modal says so;
`uploadCourseSchedule` relay-deletes the old Drive file itself. That kind is only a file
picker, so it takes a shorter fixed height rather than opening mostly empty. The form holds
**one size** whatever happens inside it (fixed height per kind, scrolling field area, an
always-reserved error row), so a failed upload never shifts the buttons under the pointer.

The modal shell is the shared `components/Modal.tsx` (backdrop, Escape, click-outside),
extracted from `EvidenceThumb`'s lightbox and reused by it. The panel always **spends the
full width it is given**, capped per caller by `--modal-max-width` (900px for the lightbox,
420px for the add form); under 720px `.modal-overlay`/`.modal-panel` (globals.css) drop the
backdrop margin and the rounded corners so it runs **edge to edge on a phone**, where width
is the scarce axis. Children of a modal therefore size in percentages, never fixed pixel
widths.

**A travel entry may have no proof (1.26).** `travel_requests.proof_file_id` is nullable
(migration 0032) and `addTravelRequest` skips `readUpload`/`relayUpload` entirely when the
caller is on-behalf and supplied no file, so an admin-recorded trip relays nothing to
Drive. A student still must upload one, and both of `readUpload`'s refusals are unchanged
for them: a missing field ("No file was provided.") and the size-0 `File` a browser sends
for an untouched input ("The file is empty."). The null is carried as **null**, never an
empty-string stand-in, because `EvidenceThumb` would otherwise link `/api/evidence/` and
the export would emit `.../file/d//view`; `TravelEntry.proofFileId` is `string | null` and
the guards live at each render and export site, with `relayDelete` skipped on removal.

**No admin edit needs an upload (1.33).** The extracurricular header link reads **Edit**:
the modal's proof field is optional for the admin, so saving with no file only calls
`saveExtracurricularNotes` (and nothing at all when the details are unchanged), while a
file still goes through `addExtracurricularFile`, which keeps requiring one server-side.
Each extracurricular proof and an on-file course schedule get a **Remove**
(`RemoveEvidenceButton`, confirm first) over `removeExtracurricularFile` and the new
`removeCourseSchedule`. The latter is **admin-only**: the schedule is required of
students, and their page offers only Replace, so a student call is refused rather than
letting a submitted response lose a required item. The course schedule stays image-only
(no text stand-in); travel was already proof-optional for admins.
`collectSubmissionDriveFileIds` already dropped falsy ids, so the proxy gate needed no
change.

Both travel forms share `components/evidence/TravelDateRange.tsx`: Start defaults to
today, End follows Start when empty or earlier, and an End the user set is never
overridden. It uses **uncontrolled inputs with a ref**, because `useEvidenceRunner` calls
`form.reset()` after a successful add and controlled inputs would stop resetting; and it
reads the date in an effect after mount rather than during render, since the form is SSR'd
and the server's clock would otherwise decide the student's "today". The local calendar
date comes from the existing `localDay()` in `domain/calendar-day.ts` rather than a second
formatter. The console imports this form-side component, which is the allowed direction;
`components/evidence` never imports `components/admin`.

## Availability form layering

`src/lib/availability/` has the pure grid view-model
(`grid.ts`) + selection-key helpers (`selection.ts`), the server data loader
(`data.ts`, server-only), and `actions.ts` (the authority). `saveAvailability({ mode })`
reloads blocks, drops cells outside the position, re-runs `validateAvailability`, and
**never promotes status** (`mode: "draft"` saves freely; `"continue"` is a validated gate
that refuses to advance on a hard-rule/desired-hours failure). The status flip to
**submitted** lives in **`finalizeSubmission`** (the `/exit` Submit, §13.1): it
re-validates, **requires the course schedule**, **auto-assigns a weekend shift** for
non-exempt students who picked none (pure `domain/auto-assign.ts`) as an `auto_assigned`
`shift_selections` row + an `auto_assigned_weekend` `flags` row, raises `travel_late`, and
resyncs the Drive sheet. Both actions share a private `writeSelectionAndFlags` (auto-assign
+ flags run only when the effective status is `submitted`, so an already-submitted form
stays consistent when edited). `finalizeSubmission` stamps `submitted_at` **only when it is
null**, so it records the first submit and a student finishing the wizard again keeps it.

**Who moves `updated_at` (v0.82).** It means "when the student last changed their own
answers", so it is deliberately **not** `ON UPDATE CURRENT_TIMESTAMP` (migration `0016`
dropped the clause) — otherwise every admin write to the row silently moved it. Student
paths set it explicitly: `saveAvailability` (via `persistAvailability`, which since 1.07
serves only the student path and always stamps it),
`finalizeSubmission`, `confirmRosterInfo`, and the evidence actions when not on behalf.
Admin paths set nothing and therefore leave it alone: `admin/actions.ts` `updateSubmission`
(notes, scheduled mark) and `saveAvailabilityFor`. The one shared
seam that needs care is evidence, where the same action serves both callers: `editStamp(who)`
spreads the column into a `.set()` that is already updating the submission, and
`touchSubmission(id, who)` covers the actions that only wrote child rows (a travel entry, a
proof file) and would otherwise leave the parent's stamp stale. Both key off the `onBehalf`
flag the gate already returns. Downstream, this makes the hub's stalled-draft cutoff and
"recent submissions" honest: an admin note no longer refreshes a stalled draft, and a
re-submit no longer jumps someone to the top of recent.

**`saveAvailabilityFor(student, …)` (v0.81; rewritten 1.07)** is the admin's save,
called by `PrefGridCalculator` on the per-student page (§10a). It gates through
`requireEditableStudent(student)` like the evidence actions, but since 1.07 it writes
the **internal copy only** — `internal_availability` (rotation + `editedBy`/`editedAt`)
upserted and `internal_selections` replaced, via the same `replaceSelectionCells`
writer the student path uses (the two cell tables are shape-identical on purpose).
The student's own submission row, `shift_selections`, flags, and `updated_at` are
never touched, so what the student submitted survives every admin edit verbatim.
The copy is written **literally**: `applyAutoAssign: false`, so an empty weekend
stays empty (no machine pick, ever). The hard-rule gate is **soft** (0.99): a save
that fails the finalize checks returns the failing rules and only goes through when
re-invoked with `overrideInvalid`; since 1.07 an override raises **no flag** —
`revalidation_failed` describes the student's stored answers only, and the internal
copy is the scheduler's own working state. Saving also clears
`student_changed_after_internal_edit` (the admin has just re-curated), and resyncs
the Drive sheet when the response is submitted, because the export carries the
"Adjusted internally" marker. Status behaviour matches every other on-behalf action:
`ensureSubmissionId` starts a stub draft when there is none (the internal tables hang
off the submission row) and never promotes, leaving `confirmed_at` NULL, so an
admin-filled row still reads **missing** until the student confirms.

**Internal availability (1.07).** The middle layer between the student's raw
submission and the generated schedule:

```
student shift_selections → internal_availability/internal_selections → generator → schedule_assignments
     (student truth)              (admin working copy)                              (output)
```

- **Effective resolution:** `availability/effective.ts` holds the pure override rule
  (`applyInternalOverrides`: internal copy replaces selection + rotation where present,
  pass-through otherwise); `availability/internal.ts` (server-only) loads copies —
  `loadInternalDetail` for the per-student page, `loadInternalCopiesByEmail` for the
  generator — and exposes `effectiveSelections()`, a Drizzle `UNION ALL` subquery
  (student rows filtered by a `NOT EXISTS` probe against `internal_availability`,
  plus all internal rows) so aggregate readers resolve in SQL, not by fanning out
  per student in JS (the v0.96 lesson). Consumers: the generation problem builder
  (`schedule/actions.ts`) and the manual weekend-cohort pick (`schedule/manual.ts`,
  a `COALESCE` join) resolve in JS; schedule coverage counts and frozen-mismatch
  (`schedule/data.ts`) and the dashboard's least-staffed cells (`admin/dashboard.ts`)
  group over the subquery. Student-facing reads (own grid, demand nudges) and the
  responses export stay on the student rows by design.
- **Reconcile flag:** `writeSelectionAndFlags` (student saves + finalize only) re-raises
  `student_changed_after_internal_edit` after its blanket flag delete whenever an
  internal header exists, drafts included. Cleared by an admin re-save, by
  `revertInternalAvailability`, which deletes the header (cells cascade off it) and
  falls back to the student's rows (the `RevertInternalButton` on the per-student page
  drives it behind a confirm step), or by the "Keep this copy" dismiss on the flag row
  (`DismissFlagButton` → `dismissFlag` in `admin/actions.ts`, the generalization of the
  old position_change-only clear; both dismissable flag types go through it).
- **Config integrity:** `applyPositionChange` runs the same carry-over remap over
  `internal_selections` as over `shift_selections` (otherwise the engine would silently
  drop out-of-position internal cells), and the position/block delete guards
  (`positions/actions.ts`) count internal cells too, since they FK `shift_blocks`.
- **The grid shows effective:** the per-student page builds the grid from the internal
  copy when one exists (with a banner naming `editedBy`/`editedAt`, a one-line diff
  summary from the pure `diffInternalFromStudent` in `availability/effective.ts`, and
  the revert button; cell tooltips stop attributing picks to the student), while the
  validation card, KPI strip, and flags card keep reading the student's own data — they
  explain the student's submission, not the working copy. With a copy loaded the grid
  also gets `studentCells` (the student's picks + machine-assigned weekend) and draws
  per-cell diff rings against the **trial** state: amber dashed on a trial cell the
  student never picked, blue dotted on a student cell missing from the trial, so the
  cues update live as the admin clicks and a re-added cell sheds its ring. The client form
(`components/AvailabilityForm.tsx`) runs the
same validator live; in the wizard (unsubmitted) it shows **Save draft** + **Save and
continue** (the latter routes to `/travel` on success), and for an already-submitted form
it shows **Save changes** (edit-in-place, no downgrade). The buttons sit in the student
design system's `ActionBar` (`components/student/ui.tsx`), as do `FinishButton`'s and the
Back and Continue pair (`StepActions`) on the other steps. It renders the
server's auto-assigned cell distinctly (★, never re-sent as a manual pick) and takes an
`editable` prop (read-only when the window isn't open). Unsaved edits arm
`components/useUnsavedChangesWarning.ts` (a `beforeunload` prompt + a capture-phase
`confirm()` on same-tab link clicks, since the App Router can't block route changes);
the dirty snapshot resets on each successful save.

The grid's cells are styled by the `.sf-grid` / `.sf-cell` rules in `student.css` (1.64;
before that the `.avail-*` block in `globals.css`, which 1.67 deleted). Under
`@media (pointer: coarse), (max-width: 640px)` the cells become **44×44** rather than the
desktop 30×26, meeting the platform touch-target floor: most students fill this form on a
phone, and a mis-tap silently flips a preference that then reaches the scheduler as if it
were deliberate (PLAN §18c). The constraint was the row-label column, not the cells: on
touch the ` · open` / ` · close` tag drops to its own line (the separator is a `::before`)
and the label may wrap, so the table's min-content shrinks below any phone width and
horizontal overflow is structurally impossible (verified 44×44 with zero overflow at 390px
and 360px). The admin `PrefGridCalculator` keeps its own smaller cells: it is a
mouse-driven desktop tool.

## Form-flow layering (`src/lib/flow/` + wizard pages)

`steps.ts` is **pure** (TDD) —
`WIZARD_STEPS` + `CLOSES_STEP`/`wizardSteps` + `nextHref`, `flowStatus(inputs)` → `done |
not-started | continue(href)` (resume step inferred from data, **no progress column**), and
`reachableStepKeys(inputs)` → which steps are unlocked (availability needs a course
schedule, travel and the SL closes step need that + a complete availability; everything
opens once submitted).
`data.ts` (server-only) `loadFlowState(email)` resolves the two access gates + the flow
inputs (`submitted`, `hasConfirmed`, `hasCourseSchedule`, `availabilityComplete` via
`validateAvailability`, plus the closes state); `loadWizardNav(email)` reuses the same
input computation (shared `computeFlowInputs`) and returns the position-aware step list +
unlocked step keys for the step progress.
`actions.ts` `confirmRosterInfo()` stamps `submissions.confirmed_at` on the student's
(draft) row so `/me` resumes, then redirects to `/intro`. **"Started" means confirmed, not
"a submission row exists"**: an admin can start a submission on a student's behalf (draft
row, scheduler notes, an uploaded course schedule) before the student's first sign-in, and
that must not skip the student past the confirm card. `confirmRosterInfo()` is the only
writer of `confirmed_at`; `ensureSubmissionId()` and the availability create-if-missing
path leave it NULL. Migration `0015` backfills `confirmed_at = created_at` for every
pre-existing submission, since those students already confirmed.
`app/me/page.tsx` renders one extra branch on top of that flow state: an admin with no
roster row (`session.isAdmin && !flow.onRoster`, the normal case for staff) gets a
greeting + an "open the admin dashboard" card instead of the off-roster notice,
and the bottom "Admin access" card is then reserved for admins who are also students.
This is a render-time branch only: it adds no query, so `loadFlowState` stays the single
source of hub state. Since 1.37 that card's button is `components/AdminHomeRedirect.tsx`,
which forwards to `/admin` after `ADMIN_REDIRECT_MS` (4s): a darker fill wipes across the
button and the redirect fires on the fill's `animationend` rather than a separate timer,
so what the admin sees is what runs (a background tab, where animations pause, doesn't
jump unseen). Any `pointerdown`/`keydown`/`focusin` outside the button cancels it, which
keeps sign-out and the header's student finder from racing it; `router.replace` keeps
`/me` out of history. Reduced motion swaps the wipe for a colour fade of the same length,
so the `animationend` still arrives. Admins who are also students are not redirected.

## Unified navigation

Student pages render in `components/student/StudentPage.tsx` (1.64): a sticky top bar
with the Muster wordmark (to `/me`) and a Home link, a skip link, and `<main>`. On the
flow pages it is passed `nav` (from `loadWizardNav`) and renders
`components/student/StepProgress.tsx`, which **is** the flow's navigation: "Step 2 of 3"
plus a row of numbered dots, where the current step is filled, **unlocked** steps are
links (a check once a later step is unlocked) and locked steps show a lock and are not
links, so it can't jump ahead of the data, mirroring the per-step "Next" gates. The
introduction and the final review are not numbered steps; they pass `progressLabel`
(and `/exit` passes `stepsDone`). For an admin, `StudentPage` also renders the console's
`components/AdminTools.tsx` under the top bar (semester switcher, student finder, the
other-semester banner), since admins reach `/course-schedule` and `/travel` on a
student's behalf. Admin pages render in `components/admin/AdminPage.tsx`, whose top bar
holds the same `AdminTools` (with the signed-in email and Sign out) and whose section
rail is the navigation; there are no breadcrumbs (`AppHeader` and its `Crumb` went in
1.67). A page opened from a list passes `back` and gets a link to that list.

Pages: `/me` (hub: confirm-info card / continue / review rows), `/intro`, the data steps
(`/course-schedule`, `/availability`, `/travel`, SL-only `/closes`), and `/exit`
(`components/FinishButton.tsx` → `finalizeSubmission`). Each step's forward control sits
in an `ActionBar` (sticky at the bottom of the screen); it is hidden once
`status = submitted` on the auto-saving pages (`/course-schedule`, `/travel` read
`EvidenceView.submitted`) since the step progress then handles review navigation. The
travel→next gate is `components/evidence/TravelContinue.tsx` (an acknowledgement
checkbox, since travel is optional; its target comes from the position-aware
`nextHref`).

## Student design system (1.64)

The student pages have their own look, separate from the admin console's.

- **Scope.** `StudentPage` renders a root `.sf` element, which sets the `--sf-*`
  custom properties. Every rule in `app/student.css` (tokens, shell, primitives, the
  availability grid) is on an `sf-` prefixed class, and only `StudentPage` and the
  components inside it render those classes; that is the isolation, since most of the
  rules do not also nest under `.sf`. The three per-area files beside it
  (`student-pages.css`, `student-evidence.css`, `student-requests.css`) additionally
  nest every rule under `.sf`. The two exceptions are the `html:has(.sf)` and
  `html:has(.sf-actionbar)` scroll-padding rules, which keep a focused control clear of
  the sticky bars. So nothing there reaches an admin page. (When this was written the
  console still had the `.page` shell and `components/ui.tsx`; 1.67 replaced both, see
  "Admin design system".) The reverse
  case is the console's `AdminTools`, which `StudentPage` renders for an admin inside
  `.sf-admin-tools`: those rules reset the inherited text styles and set the row
  against the right edge, and the student focus ring
  is listed by region so it leaves the tools out. A component both sides render
  (`EvidenceThumb`, `TravelDateRange`'s stacked layout, `Modal`) keeps its own look
  there, drawn from the `--color-*` tokens in `globals.css`.
- **Footer.** `StudentPage` ends every page with a quiet `.sf-footer`, the app version
  (see "App version"), centred under `<main>`.
- **Primitives.** `components/student/ui.tsx` (no hooks, usable from server pages):
  `Button`, `ButtonLink`, `Card`, `Notice`, `Pill`, `ActionBar`, `StepActions` (the
  Back and gated Continue bar every step shares), `StatusLine`, `VisuallyHidden`.
  `components/student/StudentDeadEnd.tsx` is the page a student gets when there is
  nothing for them to do (not on the roster, no group, no position): the title, the
  reason, and a way back to `/me`. `components/student/FormControls.tsx` (client): `FormSubmitButton`
  (pending state from `useFormStatus`) and `FilePicker` (a tap tile over a native file
  input, so keyboard use, `required` and `form.reset()` stay the browser's own).
- **Mobile first.** The base rules are the phone layout; the few `min-width` queries
  only add room (step names beside the dots, the two availability grids side by side).
  Sizes are in rem, inputs are 16px so iOS does not zoom on focus, and every page holds
  at 320px without sideways scroll.
- **Accessibility (WCAG 2.2 AA) by construction.** Colours are used in the tested pairs
  listed at the top of `student.css` (text 4.5:1 or better, control borders and state
  marks 3:1 or better). One `:focus-visible` ring for every control (a selected
  availability cell has its own, so it stands apart from selected neighbours). Controls
  are at least 44px tall. State never rests on colour alone: notices and status lines carry an
  icon, pills carry text, and each availability cell state has its own glyph, a legend
  entry and a suffix on the cell's accessible name. Every page sets its own `<title>`
  (the layout's `%s | Muster` template) and has one `<h1>`.
- **Announcements.** Errors from an action render with `role="alert"`, successes with
  `role="status"`. `/availability` keeps one always-mounted polite region that speaks
  how many requirements are left, debounced so a run of taps is announced once. Its
  Continue button is never a dead control: pressed with requirements unmet
  (`aria-disabled`), it saves nothing and moves focus to the Requirements card.

## Admin design system (1.67)

The admin console has its own look: the same family as the student pages (warm
neutrals, ink, the red accent used sparingly) at tighter metrics, for a dense desktop
tool. The laptop (1280px) leads; under 960px the rail becomes a drawer and under 720px
tables stack. It is presentation only: no loader, query, server action, FormData name
or auth check changed with it.

- **Scope, and the one convention.** Only `components/admin/AdminPage.tsx` renders the
  `.ms` root, which sets the `--ms-*` custom properties. Every admin stylesheet follows
  one rule: a component rule is a **single `ms-` prefixed class** (`.ms-panel`), and a
  rule on a bare element is `:where(.ms) :where(el)`, which scopes it without raising
  its specificity. So any class, and any inline style, still wins over a base rule,
  and nothing here reaches a student page. A per-area file may nest a bare element
  under one of its own classes (the grids do). The prefix was `ad-` in 1.67 and is
  `ms-` since 1.68: EasyList, the list uBlock Origin and most blockers use, hides
  `.ad-main`, `.ad-body`, `.ad-panel` and about twenty more of those names on every
  site, so every admin page was blank for an admin with a blocker on. Never use an
  `ad`, `ads`, `advert` or `sponsor` name; `app/no-ad-classes.test.ts` fails on one.
- **The shell.** `AdminPage` is what every admin page renders in: a skip link, the
  section rail (`AdminNav`), a sticky top bar holding `AdminTools` (student finder,
  semester switcher, the other-semester banner, the signed-in email and Sign out),
  `<main>`, and a quiet `.ms-footer` with the app version (see "App version"). Props: `title` (the page's one `<h1>`; a student's page draws its own and
  leaves it out), `description` (one line under it), `back` (the list the page was
  opened from), `actions` (right of the title), `width` (`full` for tables, the
  overview, a student's page and the schedule; `form` for pages that are mostly
  fields), `navCounts` (only the overview passes them) and `rail="icons"` (start the
  rail folded; a student's page does). Each page still does its own sign-in and admin
  check before rendering it; the shell is not a gate.
- **The rail.** `AdminNav` (client) holds the one list of admin pages, grouped
  **Daily / Schedule / Setup / Settings / Tools**, plus Help and Student home links in
  its foot. The
  current entry is the **longest href the path sits under** (`/admin/schedule/plan` is
  the plan, not the schedule), a student's page belongs to Responses, and `/admin/help`
  is the foot's Help link (the help page is not in `NAV`; the foot link is its entry).
  Under 960px
  it is a drawer behind a Menu button in the top bar: opening moves focus in, Escape
  or the backdrop closes it and returns focus to the button. The semester picker moves
  into the drawer there: `AdminPage` reads the semesters and passes them as `term`, the
  drawer renders its own `TermSwitcher` at the top (`.ms-rail-term`), and `admin.css`
  hides the top bar's under 960px and the drawer's from 960px, so only one is ever
  shown. The banner for another semester stays in the top bar. On a wide screen a button
  at its foot folds it to icons for as long as the page is open (it is component
  state, not remembered between pages); the labels stay in the markup, so each link
  keeps its name. Folded, the item under the pointer or focus slides its label out
  past the rail's edge (`.ms-rail-tip`, about 110ms, none under reduced motion): one
  element fixed to the viewport, placed from the item's box, so the rail's scrolling
  box never clips it, and hidden when the rail scrolls. It is `aria-hidden`, since
  the item already has its name. A new admin page is added to the `NAV` list there.
- **Primitives.** `components/admin/ui.tsx` (no hooks, usable from server pages and
  client components, and it knows no module): `Panel`, `Notice`, `Pill`, `Button`
  (with a `pending` label swap), `ButtonLink`, `ExternalLink`, `Disclosure`,
  `PageSettings`, `SettingRow`, `Field`, `CheckRow`, `StatStrip` / `Stat`, `Status`,
  `ActionMessage`, `EmptyState`, `EmptyMark`, `VisuallyHidden`, plus the
  `ROTATION_TAG_LABEL` and `formatDayLabel` helpers. They are class-based, so a
  stylesheet and a media query can reach them; the style objects the file used to
  export (`panelStyle`, `cardStyle`, the table and button styles), `StatTile` and
  `SectionLabel` are gone. Tables are plain `<table className="ms-table">` with the
  modifiers `--stack` (labeled blocks under 720px, from each cell's `data-label`),
  `--zebra`, `--hover` and `--middle`. Anything shaped by the generator stays in
  `components/admin/schedule-ui.tsx`. `components/ui.tsx` is deleted (`Page`,
  `InfoCard`, `SystemMessage`, `ActionButton`, the shared button styles); its one
  non-visual helper, `submitOnCtrlEnter`, is in `components/form-keys.ts`.
- **Where settings live.** Four places, so a setting is always where the last one was:
  (1) a filter that changes what a table shows is in that table's toolbar
  (`.ms-toolbar`); (2) a page's own settings are in **one** closed `PageSettings`
  section titled "Settings", above the page's content, with a one-line `summary` of
  the current values (it opens by itself when the page cannot work until something is
  set, as weekend closes does with no inventory); (3) a run or row action sits beside
  what it acts on; (4) a page **links** to a setting that lives on another page rather
  than moving or repeating it (Upcoming travel points at the Semester page). The
  pages that are only settings (Semester, Email, Google Drive, Roster import, Test
  accounts) are `width="form"` pages of open panels with `SettingRow`s.
- **Stylesheets.** `app/admin.css` holds the tokens (with the tested contrast pairs
  listed at its top), the base element rules, the shell and the primitives. One file
  per area sits beside it, each with its own class prefix, all imported in
  `app/layout.tsx`:

  | File | Prefix | Covers |
  | --- | --- | --- |
  | `admin-overview.css` | `ms-ov-` | the overview |
  | `admin-lists.css` | `ms-ls-` | responses, missing responses, change requests, travel, analytics |
  | `admin-student.css` | `ms-st-` | a student's page and the components only it renders |
  | `admin-dialogs.css` | `ms-dg-` | the dialogs and popups opened from a student's page |
  | `admin-grid.css` | `ms-gr-` | the preference grid, the coverage grid, the slot dialog, the schedule health bar |
  | `admin-schedule.css` | `ms-sc-` | the schedule page and its run controls |
  | `admin-plan.css` | `ms-pl-` | W2W plan, W2W positions, weekend closes |
  | `admin-setup.css` | `ms-su-` | Semester, groups and windows, positions and shifts |
  | `admin-settings.css` | `ms-se-` | roster import, email, Google Drive, test accounts |
  | `admin-help.css` | `ms-hp-` | the help page |

  A hex colour belongs in a token block (`admin.css`, or the few grid-only ones at the
  top of `admin-grid.css`, which lists its own pairs), not in a rule or an inline
  style. Inline `style` is kept for values that are data (a bar's width).
- **Dark mode.** Every colour token has a dark value in `admin.css`, applied under
  `.ms[data-theme="dark"]` and, when the admin has not chosen, under
  `prefers-color-scheme: dark`; the two copies are kept identical by
  `app/admin-theme.test.ts`, which also checks the contrast pairs in both themes.
  `AdminPage` renders `data-theme` from the admin's saved preference (no flash), and
  `ThemeToggle` in the top bar flips it and saves it (`saveAdminTheme`); its name says
  what a click does ("Switch to light mode" / "Switch to dark mode"). A new colour
  needs a dark value too; a grid-only colour gets its dark override in `admin-grid.css`.
- **Page patterns.** Lists share one pattern, a toolbar over a dense table
  (`ResponseList` is the model); Missing responses is one table with a heading row per
  bucket. A student's page is three arrangeable columns with the grid's legend closed
  and coverage and Student details open unless the admin closed them. The schedule page uses the full width with its
  settings, run history and compare closed. A position is a closed card
  (`PositionCard`) that opens when it has warnings, unsaved edits or a result to show.
- **Accessibility (WCAG 2.2 AA) by construction.** Colours are used in the tested
  pairs at the top of `admin.css` (text 4.5:1 or better, control borders and state
  marks 3:1 or better). One `:focus-visible` ring for every control, and
  `scroll-padding-top` keeps a focused control clear of the sticky top bar. A bare
  `<button>` is the secondary button, so no control keeps the browser's look. State
  never rests on colour alone: notices and `Status` carry an icon, pills carry text.
  An action's result renders through `ActionMessage` (`role="status"` for a success,
  `role="alert"` for an error). On touch pointers inputs are 16px and buttons taller.
  Every admin page exports `metadata` with its own title (the layout's `%s | Muster`
  template) and has one `<h1>`. `Modal` (below) holds focus.
- **Shared with the student pages, and how the two stay apart.** The two systems
  never style each other: `sf-` classes exist only under `StudentPage`, `ms-` classes
  only under `AdminPage`, and neither side's stylesheets have a rule on the other's
  prefix, with the one exception of the preview below. Four things cross:
  - `components/AdminTools.tsx` (the old `AppHeader`, minus its breadcrumbs) is in the
    form core because both shells render it: `AdminPage` in its top bar with
    `account`, `StudentPage` inside `.sf-admin-tools` for an admin acting for a
    student. Its own classes (`.admin-tools`, `.term-banner`, `.student-search-*`) are
    in `globals.css`, outside both systems.
  - `components/Modal.tsx` (classes in `globals.css`), `EvidenceThumb` and
    `TravelDateRange` (inline styles) read the older `--color-*` /
    `--border-radius-*` tokens. Inside
    `.ms` those names are **remapped** to the `--ms-*` values, so the shared pieces
    join the console's palette there and keep the `globals.css` values on a student
    page. `Modal` now moves focus into the panel when it opens (unless a field
    inside asked for it with `autoFocus`), keeps Tab inside, closes on Escape and
    returns focus to whatever opened it. That is a behaviour change on the student
    pages too (the evidence lightbox).
  - The Semester page's system-message preview is the one place the console renders
    a student primitive: `TermDetailsForm` imports the student `Notice` and wraps it
    in an element with both `sf` (for the student tokens) and `ms-su-preview-sf`
    (which undoes `.sf`'s page layout, and holds the one `ms-` rule that names an
    `sf-` class), so the preview is exactly what `/me` shows.
    The console may import `components/student`; nothing imports the other way.
  - `components/AdminHomeRedirect.tsx` (the admin's card on `/me`) is a student-side
    component and uses the student button classes.
- **What `globals.css` still holds.** The `--color-*` tokens, the shared pieces above
  and the admin's redirect card on `/me` (`.admin-redirect*`). The console's former
  layout and table classes were deleted with the redesign: `.page*`, `.admin-shell*`,
  `.admin-nav-*`, `.app-header`, `.stack-table*`, `.zebra-table`, `.ruled-table`,
  `.hover-table`, `.btn-hover`, `.flags-expanded`, `.avail-grid*`,
  `.response-actionbar`, `.response-identity`.

## App version (1.72)

One version names a release, in three places that must agree: `package.json`'s
`version` (`1.72.0`), PLAN.md's Version line (`1.72`) and the git tag that deploys it
(`v1.72`). A patch release is `1.72.1` / `1.72.1` / `v1.72.1`.

- **What the footers show.** `APP_VERSION` from `src/lib/version.ts`, rendered by both
  shells (`.sf-footer` in `StudentPage`, `.ms-footer` in `AdminPage`) as "Muster v1.72".
  `resolveAppVersion` is the pure rule: a well-formed release tag (`vX.Y` or `vX.Y.Z`)
  is shown as it is; anything else, or none, falls back to package.json, with a `.0`
  patch dropped so it reads like a tag.
- **How the tag gets in.** Nothing reads git or GitHub at runtime. The deploy script
  (`ops/deploy/muster-deploy.sh`) finds the newest well-formed `v*` tag on the commit it
  checked out and passes it as `APP_RELEASE_TAG` to `docker compose up --build`;
  compose hands it to the Dockerfile's builder stage as a build arg, and
  `next.config.ts` inlines it into the bundle through `env`, so the running container
  needs nothing. Local dev, a manual `docker compose up` and an untagged commit leave it
  empty and show package.json's version.
- **Bumps keep the install cached.** The Dockerfile's `deps` stage installs from
  copies of `package.json` and the lockfile whose `version` the `manifest` stage sets
  to `0.0.0`, so a release that only bumps the version reuses the cached `npm ci`
  layer (v1.72, the first bump, re-ran it and took a 13-minute deploy). The builder
  stage's `COPY . .` puts the real files back before `next build`.
- **Drift guards.** `src/lib/version.test.ts` fails CI when PLAN.md's Version line and
  package.json disagree. The Deploy workflow fails a tag push whose tag does not match
  package.json at that commit, before anything reaches the server; a manual run (a
  rollback to an older tag) skips that check. The bump itself is in `docs/deploy.md`,
  "Releasing".

## Groups & form-windows layering (`src/lib/groups/` + `src/components/admin/`)

**Groups and membership are per term (1.48).** A group row belongs to one term, and a
student's group lives on their `term_members` row (one row per person per term), not
on the student. `groups/membership.ts` is the only reader and writer of the group on
that row: `groupOf(db, email, termId)`, the WHERE predicates (`inGroup`, `inNoGroup`,
`inTestGroup`; the join itself is `memberOf` in `lib/terms/scope.ts`), and
`assignMembers` / `unassignMembers` /
`listUnsweptEmails`. The
test-accounts group is recognized by `groups.kind = 'test'`, never by its id.

The pure
seam is `domain/window.ts`; pure email parsing is `groups/parse-emails.ts` (both
TDD-tested). `groups/data.ts` (server-only) has `resolveStudentAccess(email)` (the two-gate
decision used by every gate), `listGroups`/`getDefaultGroup`/`getDefaultAutoAssignEnabled`,
and `listStudentsForPicker(filters)`. Most `PickerFilters` push down to SQL `where`
conditions, but the hire-date compare (`hiredOn: { mode, date }`, roadmap 2.2) is applied
in memory with `matchesStarted` imported from `admin/response-filters.ts` — the same
before/after/on comparator the response dashboard's start-date filter uses against the
same `students.hiredOn` column, rather than duplicating it as a SQL date comparison.
`groups/actions.ts` ("use server", **admin-gated**)
owns the mutations (create/rename/setWindow/delete, `assignStudents`/`assignByPaste`/
`unassignStudents`, `setDefaultAutoAssign`, `runDefaultAssignmentSweep`) + a
`searchStudentsForPicker` read. `groups/constants.ts` holds the default group id/name;
`groups/window-message.ts` is the shared (pure) banner/error copy, including
`readOnlyNotice(state)` (v0.70): the read-only line on `/me` is **derived from
`WindowState`**, not hardcoded, and returns `null` for `unconfigured`. It used to be one
fixed string telling the student to "check back during the window shown above" even when
no window existed to show, which is the first thing a student saw if they arrived before an
admin set a window (PLAN §18c). `before`/`closed` always carry a real date in the banner,
so only those get a line. Enforcement lives in
the shared `groups/gate.ts` `requireEditableStudent(onBehalfOf?)`, used by
`availability/actions.ts`, the `requireStudent` adapter in `evidence/actions.ts` (gates
all six evidence mutations), and the closes claim actions. Passing `onBehalfOf` switches
it to the **admin path** (admin session + the target must be a known student), which
returns the target's email/position and skips the group, window, and post-submit gates,
since an admin must be able to enter a student's details outside the window. The gate
carries `onBehalf` back to the caller, which uses it to also revalidate the admin's view
of that student (`gate.test.ts`). The admin UI is
`/admin/groups` (server page) with client islands `GroupWindowsTable`,
`DefaultAssignmentPanel`, `StudentAssigner`; the student pages render
`components/FormWindowBanner.tsx` (`NoGroupNotice` + `FormWindowBanner`). Window bounds
cross the client/server boundary as **ISO instants** (client converts its local
`datetime-local` input to ISO before sending) so they're timezone-unambiguous.

## Magic-link fallback (PLAN §11)

Auth only, for users Google rejects: pure token/validity/
cooldown logic in `src/lib/auth/magic-link.ts` (TDD); server-only DB issue/redeem in
`magic-link-store.ts` (only the SHA-256 hash stored; redemption is one atomic single-use
`UPDATE`); delivery via `src/lib/email/resend.ts` (verified domain `re.hauge.rocks`;
**no `RESEND_API_KEY` ⇒ the link is logged to the server console** for local dev). All
outbound email flows through one choke point, `sendEmail`, which obeys a **master switch**
(`app_settings.email_sending_enabled`, `getEmailSendingEnabled`; enabled by default):
when off it suppresses+logs every message, so sign-in links and the change digest both
stop. It also gives every send an `Idempotency-Key` hashed from the message as sent
(recipient, sender, subject, text, html, cc, reply-to), so Resend treats an identical
message within 24 hours as one email; a caller passes `sendId` to send the same message
again on purpose (1.60). Admins flip the switch on **`/admin/email-settings`** (`setEmailSendingEnabled` +
`EmailSettingsPanel`). The same page also holds the **schedule-change digest settings** (roadmap 3.1
prep, v0.47; `DigestSettingsPanel`): a digest on/off toggle + the admin-configured
recipient list, stored in `app_settings` (`change_digest_enabled`,
`change_digest_recipients`; accessors `getChangeDigestEnabled`/
`getChangeDigestRecipients`). Digest recipients come **only** from that list — the
`ADMIN_EMAILS` env allowlist and the `admin_users` table play no part — and any
well-formed address is accepted (`isEmailShaped`; `parseEmailList` now takes an optional
validity check). The digest sender is `runChangeDigest` (see the schedule change
requests section; delivery is the in-app scheduler in `changes/scheduler.ts`). The
panel also carries **run health**: the page computes it server-side from
`digestSchedulerEnabled` (env.ts) + `getChangeDigestLastRun()` + `process.uptime()` via
the pure `digestRunHealth` in `changes/digest-health.ts` (`disabled` | `starting` |
`never-ran` | `stale` | `ok`; the startup grace keeps a fresh boot from reading as
broken, and `DIGEST_STALE_HOURS` lives there too — the hub's `dashboard-view.ts`
imports it, one threshold for both surfaces). While enabled but `never-ran`/`stale`
the card goes danger-toned and its title says the scheduler is not running instead of
a bare "on"; a "Last run" line renders always. Server
actions in `magic-link-actions.ts`: `requestMagicLink` (collects **only the email**;
eligibility = known student/admin only; 60 s/email cooldown; **always-neutral** redirect to
`/signin?sent=1` — no enumeration) and `redeemAndSignIn` (hands token+email to the
`magic-link` Credentials
provider in `config.ts`). The recipient's name is inferred from the roster via
`inferRosterName`, kept separate from `isEligibleForMagicLink` (both in `magic-link-store.ts`)
so a future self-add can broaden eligibility without coupling to name resolution. Access
still requires the roster + group gates (§13); non-roster self-add stays deferred (it
would place the new person with `placeNewMembers`).

Admins can also mint a link **for** a student from the per-student view
(`/admin/students/[email]`): the **Sign-in link** header control
(`components/admin/GenerateMagicLinkButton.tsx`) calls `generateStudentMagicLink`
(`admin/actions.ts`), which reuses `issueMagicLink` and, like **Get link** on the
test-account manager, assembles the `/magic/redeem` URL from `env.NEXTAUTH_URL` (never a
caller-supplied one). It skips the self-service cooldown (explicit admin action, not
roster-probing input) and sends no email; the raw URL and the student's email come back to
the client, which shows them in the shared `Modal` + `MagicLinkCopy`. The email is **not**
in the URL (redemption stays bound to token+email); the modal shows it separately as the
reminder the student needs to enter at `/magic/redeem`.

## Schedule email (per student, PLAN 1.34)

The "your schedule is posted" email a scheduler sends one student after entering their
schedule in W2W. Design notes and the owner's decisions: `docs/scheduler-automation.md`.

- **Pure core:** `lib/email/schedule-email.ts` holds the config type + default template,
  `parseScheduleEmailConfig`, the Liquid engine (`liquidjs` with a no-files `FS`, so
  `include`/`render`/`layout` fail; `strictVariables`, `strictFilters`, `jsTruthy` so a
  blank optional field is falsy; `outputEscape: "escape"` so every value is HTML-escaped;
  `timezoneOffset: 0` with `start_date` passed as UTC midnight so the `date` filter
  keeps the day; parse/render/memory limits), `renderScheduleEmail`, `checkScheduleTemplate` /
  `validateScheduleEmailConfig` (run on save), `buildScheduleEmailVars` +
  `validateScheduleEmailInput` (shared by the dialog preview and the server send), and
  the dialog's date helpers (`chicagoToday`, `nextSunday`, `suggestFirstShiftTime`, which
  reads only weekday and every-weekend rows since A/B weeks have no dates). The client
  renders the same code for live previews; the server re-renders from the saved config
  on send.
- **Render pipeline** (`renderScheduleEmail`): Liquid renders the body once, with values
  escaped and `schedule_table` / `schedule_list` bound to plain-text placeholders (or ""
  when the student has no shifts, so `{% if schedule_table %}` works). `lib/email/format.ts`
  then makes the HTML part (blank lines become paragraphs, `sanitize-html` keeps only
  `p br b strong i em u` plus `<mark>` rewritten to a background-colored span, and drops
  empty paragraphs) and the plain-text part (`sanitize-html` with no tags, then
  `entities` decoding). Only after sanitizing are the placeholders replaced: the table
  (`lib/email/schedule-table.ts`: Day and Shift times, Monday first, overlaps merged with
  `mergeRanges` within each rotation, weekend times suffixed "(A)", "(B)" or "(E)", no
  dates) in the HTML, the list in the text. The generated
  markup never passes through the author allowlist, and the allowlist never needs table
  tags. The dialog and settings previews render `html` with `dangerouslySetInnerHTML`,
  which is safe because of that order.
- **Settings:** one JSON key, `schedule_email` (`getScheduleEmailConfig` in
  `lib/settings.ts`), edited by `ScheduleEmailSettingsPanel` on `/admin/email-settings`.
  The cc email is always the reply-to; the sender's domain always comes from
  `EMAIL_FROM` (Resend only sends from the verified domain), so only the name and local
  part are editable. The body font is an id from `EMAIL_FONTS` (`lib/email/format.ts`),
  never free text: an unknown stored id reads as "default" and an unknown one is refused
  on save. `renderScheduleEmail` wraps the finished HTML in a `font-family` div and puts
  the same stack on each table cell (desktop Outlook doesn't carry it into tables).
  **Reset to default** (`resetScheduleEmailTemplate`, behind a confirmation modal) writes
  `DEFAULT_SCHEDULE_EMAIL`'s subject, body and font over the saved config and keeps the
  cc, sender and marks-scheduled toggle; the button is disabled while both the saved and
  the edited email already match the default. A saved template never follows later
  changes to the coded default, so reset is how an admin picks up a new one.
- **Actions:** `lib/admin/schedule-email-actions.ts` (`saveScheduleEmailConfig`,
  `sendScheduleEmailTest` to the signed-in admin with no cc, `sendScheduleEmails`,
  `loadScheduleEmailDialog`). One send action serves one student and a selection:
  `sendScheduleEmails(emails, input, termId)` gates once (`requireAdminIn`), checks the
  dialog's subject and text with `validateScheduleTemplate` (the same lengths and render
  checks as a save), refuses the whole call when the master switch is off, reads the
  config and term once, then sends each student in turn and returns one outcome each
  (`sent` | `logged` | `skipped` | `failed` with a reason); one student's failure never
  stops the rest. Recipients come from `lib/admin/schedule-email-data.ts`
  (`loadScheduleEmailRecipients`: name, position and current-run shifts in a fixed number
  of queries; test accounts and unknown addresses come back as skipped), the same reader
  `loadScheduleEmailDialog` uses for the response list's preview, so what was previewed
  is what is sent. Each student's `sendId` is the dialog's request id (minted when it
  opens) plus their email, so a double click or a retried part sends nobody twice (the
  test send passes a fresh id each press). Only a `sent` outcome stamps
  `schedule_email_sent_at` (plus `scheduled` when `marksScheduled` is on; a message only
  logged for lack of a Resend key records nothing) through `updateSubmission`, which
  lives in the `server-only` `lib/admin/update-submission.ts` so it can't become a
  client-callable action. A call takes at most 25 students, and with a Resend key the
  sends are spaced about 550 ms apart per process (Resend allows about two a second).
- **UI:** `MarkScheduledButton` is a split button; its caret menu opens
  `SendScheduleEmailDialog`, loaded with `next/dynamic` so Liquid and `sanitize-html`
  download only when it opens. The per-student page passes the template, cc, sender,
  toggle, master-switch state, and the student's current-run rows (the schedule table
  and the first-shift suggestion). The response list's select mode opens the same
  dialog for the picked students (`components/admin/response-batch-actions.tsx` loads
  its data with `loadScheduleEmailDialog` when chosen). With several recipients the
  preview has a picker to show any one student's email, the first-shift field is left
  out (it differs per student), the cc box starts unticked (one copy per student would
  flood the team inbox), the skipped are listed before sending, and students who already
  got it (the reader returns `sentAt` from `schedule_email_sent_at`) are listed with
  their date and left out unless "Send to them again" is ticked. The dialog sends ten
  per call so no request runs for minutes; while it runs the dialog can't be dismissed,
  and Stop ends it after the current part. A part whose call throws (network, timeout,
  restart) is reported as "may not have gone out" and the loop stops. Then it sums up
  who was sent, logged or missed and why. The dialog has Preview and Edit tabs. Edit starts from the saved
  subject and text and changes only this send ("Undo my changes" restores it); one-off
  text such as a cross-over shift goes there, since there is no cross-over variable.
  Student details shows "Schedule email sent" once the column is set.
- **Batch actions on a list:** `components/admin/SelectionBar.tsx` is the select-mode
  bar (count, actions, Clear, Done) and the `BatchAction<Row>` type (`id`, `label`,
  `render(rows, close)`). A list keeps its picks and renders the bar; an action opens on
  a snapshot of the picked rows. Adding one is one entry in the list's array
  (`RESPONSE_BATCH_ACTIONS` for the response list).
- **Dark previews:** the email's highlight is an inline `#fff59d` background (it must
  survive mail clients), so in the dark console the previews give text on it
  `--ms-on-highlight` (dark in both themes) instead of the page's light ink.
- **Test safety:** `sendEmail` returns an `EmailOutcome` (`sent` | `suppressed` |
  `logged` | `blocked`). Outside production it filters every `to`/`cc` through
  `EMAIL_TEST_RECIPIENTS` (pure `lib/email/guard.ts`): a main recipient not on the list
  blocks the message, a cc not on it is dropped, and an unset list delivers nothing.
  This covers the magic-link mail and the digest too.

## Test-account manager

The **throwaway test-account manager** is a **production admin feature** at
**`/admin/test-users`** (`src/lib/test-accounts/`, gated by the shared `requireAdmin`
in `auth/require-admin.ts` — also used by `admin/actions.ts` + `groups/actions.ts`),
for walking the student flow in any position (admin training). Create by display
name — the email is derived as `slug@test.muster.invalid` (pure, TDD-tested
`test-accounts/email.ts`); position, international, and hire date are settable at
create (hire date defaults to today in America/Chicago and reuses the importer's
`parseHireDate` — blank ⇒ null, exercising both the returner greeting and the
workbook-omitted case); accounts are off-roster in the `dev-test` group ("Test
accounts", seeded wide-open; window editable on `/admin/groups` like any group), so
they never show in responses/export/sheet/non-response tracking. **Sign-in-as** mints a magic-link token (`issueMagicLink`) and redeems it
via the existing `magic-link` provider (no auth-config changes; replaces the admin's
session — return via Google). **Get link** mints the same token but skips redemption:
it redirects back to the manager with `?token=&for=`, and the page (not the query)
assembles the absolute `/magic/redeem` URL from `env.NEXTAUTH_URL` — so a crafted
query can't plant a foreign link — showing it in a copy field
(`components/admin/MagicLinkCopy.tsx`) for the admin to open in a private window,
keeping their own session. The minted URL carries `&email=` which `/magic/redeem`
uses only as a form prefill (emailed links never include it; redemption stays bound
to token+email). The synthetic domain fails `isWiscEmail`, so the
admin-minted token is the **only** door in. Rails: create refuses existing rows
(never upserts); sign-in-as, get-link and delete share one gate (`requireTestAccount`:
test-group membership AND the synthetic domain). **Delete needs a synthetic address
(1.58):** it deletes the person in every term, so a real student moved into the test
group can never be deleted from here, and the page offers it only where
`canManage` is true. **Shifts (1.47):** the per-student grid
refuses to add shifts for off-roster students except synthetic-domain test accounts,
which may be placed on purpose; the on-roster filter keeps their rows off every
schedule surface, generation drops them from the previous run's rows, and deleting
such an account lets its rows cascade. (The per-term schedule check that used to
guard deleting a non-synthetic member is gone with that case.) Starting a semester
carries only synthetic addresses into the new term's test group. Delete also cleans up relayed Drive proofs (shared
`collectSubmissionDriveFileIds` in `evidence/data.ts`); the test group can't
be deleted on `/admin/groups`. This replaces the old dev-only manager on `/dev-login`
(and before that, `/admin/preview`).

## Roster import (`src/lib/roster/`)

**How the file is read is the term's own (1.48).** `roster/config.ts` is the pure
shape and parser of `terms.roster_config` (sheets tried, the leavers sheet, admin
titles, excluded titles, column names; each field falls back to its built-in default
on its own) and `roster/config-data.ts` reads and writes it through a database handle,
so the CLI shares it. Since 1.49 all of it is edited on `/admin/roster`: the excluded
titles in `ExcludedTitlesPanel` as before, the rest in `RosterReadingPanel`
(`setRosterReading` in `admin/actions.ts`, cleaned and checked by
`cleanRosterReading` / `validateRosterReading`). **Column names** are for a tracker
whose headers were reworded past the built-in matching: `extractRosterRows(grid,
columns)` matches a named header exactly (normalized like titles) and requires it,
and finds a blank one the built-in way. The People Leaving sheet always uses the
built-in matching. `importRoster` takes `termId` from its caller, loads that config, and reads
this term's title mappings and positions only. Excluded titles fall back to the
pre-term `excluded_roster_titles` setting until the term saves its own list.

Parses one sheet of the **PC & Training Tracker** (v0.86; one sheet per dining unit,
default **Gordon**) → upserts `students` (minimized fields only — name, position,
international, and a **Start Date** → `students.hiredOn`, located by header, tolerated
when absent) + `admin_users`, idempotently.

The layering is **source adapter → pure grid parsing → orchestrator**, which is what
makes the format differences cheap:

- `read-workbook.ts` is I/O only: bytes (path or buffer) → `{sheetName, grid}` where
  the grid is a plain `string[][]`. It sniffs xlsx (a zip, so `PK`) vs CSV rather than
  trusting the extension, decodes CSV as **CP1252** when the bytes aren't valid UTF-8
  (Excel's export; without this "Retail and Café Team Member" became an unmapped ghost),
  renders Date cells as `yyyy-mm-dd`, and picks the worksheet by name or by the
  term's sheet candidates (`roster/config.ts`; by default `Gordon`, then `People
  Coming`, so old PCPL workbooks still import). It knows nothing about which columns matter. The grid build must
  stay **linear in populated rows** (`eachRow` + per-row `cellCount`): ExcelJS's
  `ws.rowCount`/`ws.columnCount` are O(rows) getters and `getRow` materializes every
  index it touches, so looping to them made the read quadratic on a sheet whose used
  range is polluted far down — a stray cell near the bottom of the real tracker pinned
  the event loop for hours and took the site down on launch day (2026-07-29, v0.96).
- `csv.ts` (`parseCsv`) is a pure RFC 4180 reader — the tracker's names are
  `"Last, First"`, so fields need real quote handling.
- `parse.ts` is pure and holds everything format-shaped: `extractRosterRows` finds the
  **header row** (the tracker has a merged section banner above it) by looking for a row
  with both Name and Email, then locates columns by header text with **exact matchers
  tried before fuzzy ones** across the whole row (the tracker has "Email" *and* "Welcome
  Email"), which is also what lets the per-sheet column-order differences pass through
  untouched. Data minimization is enforced here, in one place, and that includes the
  tracker's **Status** column: it is an administrative marker that says nothing about
  roster membership, so it is never read. `RosterFormatError` carries admin-actionable
  messages (a missing sheet lists the sheets present) which `actions.ts` passes through
  verbatim.

`importRoster` takes a file path or an in-memory buffer, plus an optional `sheetName`
and `allowMassDeactivation`; two entry points share it — the CLI script and the
`/admin/roster` upload (`roster/actions.ts` `importRosterFromUpload`, admin-gated;
pure pre-validation in `roster/upload-validation.ts` (xlsx or csv), page data in
`roster/status.ts`, client island `components/admin/RosterImportPanel.tsx`, which keeps
the chosen file when the guard trips so the override can resend it). Title→position
mapping is **DB data** since v0.63: the `roster_title_mappings` table, seeded once
from the `TITLE_TO_POSITION` fixture in `position-mapping.ts`; `importRoster` loads it
up front, resolves alias chains via `buildEffectiveTitleMap` (pure, tested), and
injects the effective map into `parseRoster` (which stays pure). The **excluded-title
list** is settings data since v0.76 (roadmap 1.7): `excluded_roster_titles` in
`app_settings` (one title per line), edited on `/admin/roster` (`ExcludedTitlesPanel`
+ `setExcludedRosterTitles` in `admin/actions.ts`), falling back to the `SKIP_TITLES`
fixture until first saved; `importRoster` reads it through its own db handle (so the
CLI honors it too) and injects the set into `parseRoster` the same way. The pure seams
(`normalizeTitleList`, `effectiveExcludedTitles`) and the setting key live in
`position-mapping.ts`; the server accessor is `getExcludedRosterTitles` in
`settings.ts`. Admin titles (Office/Head Student Supervisor) stay code-side in
`position-mapping.ts` — deliberately not admin-editable. The importer also stores each
student's raw `rosterTitle` and **detects position changes** on upsert, running
`positions/apply-change.ts` per changed student inside the import transaction
(summary field `positionChanges`); unmapped titles become ghosts (see the positions
config section). Reconciliation is pure and
tested in `parse.ts`: `reconcileAdmins` (a sheet admin holding an active student row was
promoted to supervisor → the importer flips that student row off-roster, onRoster only;
summary field `movedToAdmin`).

**Roster membership is presence.** Being listed puts someone on
(`onRoster: true`, full upsert); no longer being listed takes them off
(`summary.deactivatedByAbsence`). The orchestrator applies departures plus
`movedToAdmin` as one `update ... set onRoster = false where email in (...)` after the
upserts, so a submission, name and position always survive. Rows skipped for an excluded
title deliberately don't count as "seen", so retitling someone into the excluded list
retires them.

The same departure also runs `releaseDepartedSchedules` (v1.35): it unmarks
`submissions.scheduled` for everyone just taken off-roster and drops their rows from the
CURRENT run only, batched over the whole deactivated set rather than per email. This is
the same pair of steps `applyPositionChange` already runs on a position change, for the
same reason, stated in that module's own comment: a schedule the student isn't going to
work is gone, so the marker saying it was built has to go with it. Left set, a rehire
later (a new import re-listing them, `onRoster: true` again) would still read as frozen
and the generator would carry their pre-departure shifts into the new run verbatim
instead of rebuilding them. Superseded and pinned runs are untouched, same as a position
change: they stay the record of what was true while the student really was on the
roster.

**Leavers' closes (v1.36).** `readRosterGrid` also returns the workbook's optional
**People Leaving** sheet (`leavingGrid`, null for a CSV or the Gordon tracker, which never
has one), loaded in the same pass. `extractResignationDates` (pure) reads only its Email
and Resignation Effective Date columns, in memory, never stored; a malformed sheet just
yields no dates. After the absence guard, the orchestrator loads the close claims of
everyone it is taking off the roster (`deactivatedByAbsence` + `movedToAdmin` only, so
already-off-roster people such as test accounts are never touched) and
`planCloseReleases` (pure) splits them: `dated` = strictly after the person's
resignation date, released without asking; `undated` = from today (America/Chicago,
`chicagoToday` in `domain/time.ts`) on for a leaver with no date. If `undated` is
non-empty and `releaseUndatedCloses` is unset, it throws `RosterClosesPrompt` **before
the transaction**, exactly like the guard: nothing is written, `actions.ts` returns
`closesPrompt`, and the panel asks "Take them off" / "Keep them on", re-sending the
same file with the answer (CLI: `--release-closes` / `--keep-closes`). Released
claims are deleted in the import transaction (summary `closesReleased`). A lead the
sheet moves to a position that picks no closes is not part of this plan or its
question: the position-change routine releases their closes from today on, and the
import adds them to the same summary list.

Because a departure is *inferred* from an absence rather than stated anywhere, the
**absence guard** (`evaluateAbsenceGuard`, pure) is **all-or-nothing**: if more than
`ABSENCE_GUARD_SHARE` (20%) of the current roster would go, `importRoster` throws
`RosterGuardError` **before opening the transaction**, so a wrong-sheet upload writes
nothing at all and doesn't even record an audit row. There is deliberately no
small-roster floor. The error carries the absent list, the limit and the roster size;
`actions.ts` turns it into `RosterImportResult.guard` so the panel can list who would
have gone and offer the override checkbox, and the CLI prints it and exits 1. A summary
therefore never describes a partly applied run.

PCPL/tracker emails are netid `@wisc.edu` = the Google identity, so `findStudentByEmail`
links directly on sign-in.

## Positions & blocks config (roadmap 3.3, PLAN §6, v0.63)

Pure seams (all TDD, `src/lib/domain/`): `carry-over.ts` (`carryOverSelections` — the
time-matched keep/drop rule, generic over the row type so DB rows pass through),
`config-validation.ts` (`validateBlockTimes`, `blockSetWarnings` — empty weekend set,
unreachable min hours via `capacity.ts`), `position-alias.ts` (`resolveAlias`,
`canAliasTo`), `time.ts` (`minutesToHHMM`/`hhmmToMinutes`). A new position gets a
random id (1.58; it used to be a slug of the name, which had to be unique across every
term), so its name is only compared within its term; `positions/slug.ts` keeps only
`POSITION_NAME_MAX`. Reads live in `positions/data.ts`
(server-only): `listPositions`/`positionOptions` (the picker seam every former
`config/positions.ts` consumer now uses), `listPositionsAdmin` (blocks + reference
counts), `listGhostTitles` (shared with `roster/status.ts`). The write-side heart is
`positions/apply-change.ts` (plain server module, CLI-safe): `applyPositionChange(tx,
{email, from, to, source, changedBy})` runs inside the caller's transaction and does
four things, of which **the first two do not need a submission** (v1.29). It also
opens up weekend closes (v1.52, no submission needed): when the old position has
`picks_closes` and the new one does not (or there is none yet), the person's claims on
this term's closes dated today or later are deleted (`releaseUpcomingCloses`) and the
dates come back as `releasedCloses`. Earlier closes stay as the record.

1. Inserts a `position_changes` row. Keyed by email and accumulating, it is the
   permanent record; the `position_change` flag beside it is the transient marker,
   replaced each time and dismissable.
2. Deletes the student's `schedule_assignments` rows from the **current** run
   (`removeCurrentRunShifts`). Shifts never transfer between positions, and a shift
   stranded on the old position's block is worse than none: `scheduledMinutesByStudent`,
   `loadScheduleForRun` and `loadStudentCurrentAssignments` all join assignments to
   `shift_blocks` on **block id alone** and count it, while every grid renders the
   student's POSITION's blocks and cannot draw it. That gap is what put a student on
   10.5 scheduled hours over an empty schedule. Superseded runs and pinned snapshots are
   deliberately untouched: they record what was generated when the student really did
   hold that position.
3. Runs the carry-over (source blocks come from the selection rows' own block ids, so a
   deferred ghost move still carries picks when resolved) and clears
   `submissions.scheduled`. Since 1.29 the carry-over **preserves** what it cannot move:
   `carryOverSelections` returns `consumed` (the originals it re-pointed, plus the loser
   of a same-time collapse) and `unmatched`, and only `consumed` is deleted, row by row
   rather than by source block id. An unmatched pick stays on the old position's block
   and thereby becomes an orphan, which is precisely what makes it visible to the admin.
4. Calls `syncRevalidationFlag(tx, submissionId)` and `syncOrphanedSelectionFlag`.

`syncRevalidationFlag` is the **generic revalidation seam** any future feature can reuse
(mirrors the finalize gate: hard rules + desired-hours; upserts/deletes the
`revalidation_failed` flag). Since 1.29 it judges the **effective** availability, not the
student's rows: the internal copy when one exists, since that is the layer that actually
gets scheduled and the layer an admin can break. A Google Form response whose effective
layer is empty skips the availability rules and keeps the desired-hours check (1.63,
`availabilityNotCollected`). Reading the copy is allowed here because
the flag is admin-only; student-facing surfaces still never read it. It is called from
`saveAvailabilityFor`, `revertInternalAvailability` and `writeSelectionAndFlags` too, so
an admin saving an invalid copy through `overrideInvalid` no longer passes unreported.

Callers of `applyPositionChange`: the importer (`roster_import`), `changeStudentPosition`
(`admin`), `setAlias` (`alias`), and both ghost resolutions (`ghost_resolution`).
`changeStudentPosition` (v1.29) is the per-student flow the app previously lacked
entirely: before it, a position could only change as a side effect of an import, an alias
switch, or a ghost resolution, so a scheduler handling a job change had nowhere to record
it. Its island is `StudentPositionChanger`, in the Student details card next to the
position history the same card now lists. Mutations are `positions/actions.ts` (admin-gated,
`ActionResult`): position create/deactivate/delete with reference guards (see
**Position delete and its foreign keys** below),
`setAlias`/`clearAlias` (write-time canonicalization: students re-pointed, then
`mergedIntoId` set; the position whose holders pick closes is delete- and
alias-protected by its `picksCloses` flag), **`savePosition`** (0.99 — one batched save per position:
the details fields plus every dirty block edit, validated up front, written in a
single transaction with a single revalidate; it replaced the per-row
`updateBlock`/`updatePosition`, and time edits that touch picked shifts confirm once,
aggregated client-side; toggling weekend exemption and removing an alias confirm too,
alongside the existing block-remove and make-alias confirms — 1.02), block add/remove
(`validateBlockTimes`; referenced blocks refuse delete), and ghost resolution
(`createPositionForTitle`/`mapTitleToPosition` — mapping row + assign + carry-over).
**Roster titles are editable per position** (1.30): `setRosterTitles` diffs the card's
one-per-line box against the stored rows via the pure `diffTitleList`
(`roster/position-mapping.ts`), deletes what was dropped, upserts what was added (the
title is the PK, so taking one from another position is an update of that row), and runs
`moveStudentsWithTitle` per added title — the generalized `assignStudentsForTitle` both
ghost resolutions now call, which skips students already in the target and records the
move under the `roster_title_map` change source. **The two halves are deliberately
asymmetric:** an added title moves its students immediately, a removed one only stops
steering later imports (students keep the position until an import moves them, the same
trade `clearAlias` makes). Alias and inactive targets are refused, mirroring the
ghost-resolution guards. The page derives a `titleOwners` map from
`AdminPositionItem.rosterTitles` so a card's save confirm can name the position a title
is being taken from.
The UI is `/admin/positions` (server page → islands `GhostTitleCard`, `PositionCard`,
`BlockEditor`, `AddPositionForm`); the block editor parses HH:MM live, re-derives
Open/Close tags + warnings per keystroke from the pure helpers, and lifts row edits
into `PositionCard`'s single dirty model behind the one Save button. The per-block pick
count shown to the admin excludes test accounts (a `realPickCount` from a join to the
owning student that drops the `dev-test` group, alongside the all-inclusive
`selectionCount` the FK delete guards still count — 1.02). It also renders
`positionCapacityCheck` (`domain/config-validation.ts`, 0.99): weekly seat-hours from
staffing targets (the sum is the extracted pure `seatHoursPerWeek`, 1.02; null targets
count zero; weekday blocks staff five days, weekend blocks two — both rotation weeks are
worked, and both sides of the comparison are weekly averages) against on-roster
headcount × the position's minimum hours, rendered as an amber shortfall card when
demand outstrips supply, otherwise a plain seat-hours line so every position with
targets shows what it can seat (1.02), a quiet set-targets notice when no targets exist,
and the hub's `position-capacity-<id>` warning alert (the snapshot's `PositionConfig`
already carried blocks and `onRosterCount`; `positions/data.ts` grew its own
`onRosterCount` for the page). Flag read-side: `FLAG_LABELS`/filters in
`admin/response-filters.ts`, pills in `ResponseList`, per-student flag alerts with
the `position_change` dismiss (`clearPositionChangeFlag` in `admin/actions.ts` +
`ClearPositionChangeButton`), and the derived no-position pill on
`/admin/non-responses`. Flags self-heal on save because `writeSelectionAndFlags`
rewrites the submission's flags wholesale (`orphaned_selection` excepted — see below).
Seeding is insert-only-when-empty
(`db/seed.ts`) for positions/blocks and title mappings; `config/positions.ts` and
`TITLE_TO_POSITION` are initial fixtures only.

### Position delete and its foreign keys (v1.10)

Four tables point at a position or its blocks, and each needs a different answer,
because the FK behavior differs and so does what the row means:

- `term_members.position_id` and the two selection tables (through `shift_blocks`) —
  **refuse**. These are real student data; the admin is told to deactivate instead.
- `schedule_assignments.shift_block_id` — **refuse**. This one is easy to miss: it
  cascades off `shift_blocks`, so deleting the position's blocks would strip shifts out
  of a saved run with no error and no warning. It is reachable even when the checks
  above pass, because a run outlives the picks behind it (an alias move carries
  selections to the new position but leaves the old run's rows). Same hazard as
  `deleteBlock`'s, which counts assignments for the same reason.
- `roster_title_mappings.position_id` — **delete alongside**. No `onDelete`, so the
  delete would fail on the FK otherwise, and the next roster import or ghost resolution
  recreates the mapping anyway.
- `w2w_position_map.muster_position_id` — **delete alongside**, but say so first. Also
  no `onDelete` (before v1.10 this raised an unhandled FK error out of the server
  action rather than any of the friendly refusals above).

  Worth being precise about the recovery story, because it differs from every other row
  here. Each plan import **does** re-verify the mapping — `matchPlan` runs against the
  live map and blocks on every upload, and the plan page lists what it could not place
  under "Shifts with no matching block". What it does not do is re-create a mapping:
  `importShiftPlanFromUpload` seeds `W2W_POSITION_MAP_SEED` only when the map is
  **entirely empty** (the first-import-on-a-fresh-prod-DB case), and it filters that
  seed to positions this DB actually has. Deleting one position's mappings leaves the
  rest of the map populated, so the seed never fires again — and there is no admin
  screen for editing the map, so nothing in the app can put the row back.

  The consequence is bounded and safe rather than destructive: those plan rows stop
  matching, so `fillPlan` leaves their seats open (`""`) and the export ships them with
  no names. Nothing is overwritten; Muster just contributes no recommendation for those
  shifts. That is what the delete confirm says, via a `w2wMappingCount` on
  `listPositionsAdmin`. It is deliberately **not** reported afterwards: a successful
  delete unmounts the card, taking any message with it.

  Since v1.11 the map **has** an editor (`/admin/w2w`), so this is recoverable in-app:
  the delete still takes the mappings, but the admin can add them back. The confirm
  still names the count, because the cost is real between the delete and the re-map.

Every one of those checks runs **inside** the delete transaction, behind two locking
reads (the position row, then its blocks, both `FOR UPDATE`). Counted outside it they
only describe a moment that has passed: a schedule generation committing between the
count and the delete lands assignments the cascade then strips away, which is the exact
hazard the checks exist to close. The parent-row locks are what make the counts hold,
since InnoDB takes a shared lock on the parent row for every child insert's FK check, so
nothing can move a student onto the position or land a pick or an assignment on its
blocks until the delete commits. A refusal aborts the transaction (`DeleteRefused`,
caught outside and turned back into the `fail(...)` result), so no partial delete is
ever left behind. `deleteBlock` does the same, off the one locking read of the block
row it already needed.

### Block retirement & orphaned picks (PLAN §6.2a, v1.10)

Selections point at a block **id**, so the two block edits diverge. A **time edit** is
still an in-place `UPDATE`: picks follow the block to its new hours (the confirm spells
that out), and `savePosition` now diffs the old times to find the genuinely `retimed`
blocks and re-runs `syncRevalidationFlag` for everyone holding them. A **removal** of a
picked block can't delete the row (the FK is `RESTRICT`, and the times are the only
record of what the student chose), so `deleteBlock` stamps `shift_blocks.retired_at`
instead; `restoreBlock` is the undo. An unreferenced block is still hard-deleted, where
"referenced" counts `shift_selections`, `internal_selections`, **and**
`schedule_assignments` (that last one cascades, so a hard delete would silently strip
shifts out of a saved run).

The invariant is **every live block read filters `isNull(retiredAt)`** —
`loadPositionWithBlocks`, `loadHighDemandCells` (both the targets *and* the count query,
which needs its own join to `shift_blocks`), `loadStudentDetail`, `loadCoverage`, the
dashboard snapshot, `export-data`, `generateSchedule`, `loadScheduleBoard`, manual
assignment, `syncRevalidationFlag`, and `applyPositionChange`'s target set. Deliberately
**un**filtered: `listPositionsAdmin` (the config page is the one place a retired block
shows, so it can be put back), `orphans.ts` (it needs the retired row to know the time),
the `scheduleAssignments → shiftBlocks` joins (historical runs), and carry-over's
source-block lookup by id.

Picks on a non-live block are **orphaned**. The pure seam is `domain/orphans.ts`
(`partitionSelection`/`knownSelection`): every calculation consumes `.known`, which is
also what stops `computeCapacity`'s `throw new Error("Selection references unknown
block")` from 500ing a page. Server side is `positions/orphans.ts` (plain module, CLI-safe
like `apply-change.ts`): `loadOrphanedCells` merges the student's rows and the internal
copy per `(block, day)` and resolves each back to its times; `syncOrphanedSelectionFlag`
is the single idempotent owner of the `orphaned_selection` flag (delete-then-insert, so
it can never stack); `syncOrphanFlagsForBlocks` fans that out over everyone holding a
given block. Both `loadOrphanedCells` and `applyPositionChange` treat "no live blocks at
all" as **not** orphaned — a ghost resolution creates a position before its shifts exist,
and calling every row dead there would invite an admin to delete a whole real
availability. `createBlock` closes that loop: adding the first live block to a blockless
position runs `resolveDeferredCarryOver`, the pending carry-over a deferred move left.

Two write-path subtleties keep orphans stable. `replaceSelectionCells` deletes only rows
whose block is in the **live** set, so a student save (which can't see orphans) preserves
them; and because `writeSelectionAndFlags` still wipes flags wholesale, it re-runs
`syncOrphanedSelectionFlag` at the end. Carry-over only moves picks off **live** source
blocks — it matches on time, so an orphan sharing hours with a target block would
otherwise return as a real pick the student never re-offered.

Read side: `admin/data.ts` returns `orphaned: OrphanedCell[]` alongside the partitioned
selection; `PrefGridCalculator` renders one greyed, struck-through row per dead shift
under the live rows (hatched fill, red ✓, `removed` tag), every cell `disabled` except a
picked one, which clears via `removeOrphanedSelection` (`admin/actions.ts`, admin-gated,
re-checks orphan status **inside** the transaction against a concurrent restore, deletes
from both tables, re-syncs both flags). Flag surfacing follows the `revalidation_failed`
precedent exactly: `FLAG_LABELS` ("Shift removed"), `ALERT_FLAGS` in `ResponseList`, the
`storedAlerts` filter on the per-student page, and an `orphaned-selections` **danger**
alert in `buildAlerts`. It is deliberately **not** in `DismissableFlag`: the only way it
clears is clearing the data.

**Interaction with the generator and the W2W round-trip (v1.10).** Retirement was built
in parallel with non-responder fill-ins (1.08) and the W2W round-trip (1.09), so the
seams where they meet are worth naming:

- `generateSchedule` filters its block query, but the *selection* queries do not, so it
  drops dead cells itself (`liveBlockIds`) before building `engineStudents` — and does
  the same to each internal copy, since an override replaces a selection wholesale. The
  engine skipping unknown blocks is **not** sufficient cover: repair seeding
  (`w2w/repair.ts` → `domain/w2w-plan/repair-seeds.ts`) tests a plan row against a
  student's selection without consulting the engine's block map, so a dead cell left in
  there freezes a student onto a shift that no longer runs, and frozen students are
  never re-solved.
- A fill-in's availability goes through the pure `fillInSelection`
  (`domain/scheduling/availability.ts`), which drops dead draft cells **before** the
  "did they tell us anything?" test. Otherwise a stale draft surviving only as orphans
  reads as an answer and leaves the student schedulable nowhere, absent from every
  warning list — the exact case the full-availability fallback exists for.
- `w2w/plan-data.ts` `loadPlanMatchInputs` is the single block read behind plan
  matching, the plan page, the staffing-target write, the filled export, and repair
  seeding, so it is the one place the retired filter belongs. It matters more here than
  elsewhere because `domain/w2w-plan/match.ts` matches on **shape** (position, day-type,
  start, end) rather than id: after the ordinary "remove a shift, add a corrected one"
  edit, an unfiltered read would let the dead original answer for its own hours and win
  over its live replacement.

## Schedule coverage (roadmap 5.1, docs/schedule-generation-plan.md Phase A, v0.79)

The first slice of the schedule-generation plan: per-block target staffing plus a
coverage view, no generator yet. Standard layering:

- **Pure domain** `domain/scheduling/coverage.ts` (TDD): `buildCoverageRows(blocks, counts)`
  produces one row per block (weekday rows first, then by start) with one cell per
  applicable day; `coverageStatus` grades a cell against the block target (`ok` /
  `short` / `severe` = under half / `none` when no target), `latenessTier` tiers a
  block by its end time (`night` >= 8p, `evening` >= 5p) so late shifts stand out the
  way the future generator will prioritize them, and `summarizeCoverage` totals
  targeted/short cells and missing people. Close tags reuse `deriveOpenClose`; cell
  keys reuse `demandCellKey`.
- **Target staffing** rides the existing positions config path: nullable
  `shift_blocks.desired_capacity` (migration 0015), mapped by `toDomainBlock` into the
  optional `ShiftBlock.desiredCapacity`, threaded through `AdminBlockItem`, validated
  by `validateDesiredCapacity` (`domain/config-validation.ts`, 1..99 or null) in both
  `createBlock`/`updateBlock` and the `BlockEditor` island (which grew a number input
  per row; a capacity-only save skips the picked-shift time confirm because times did
  not move).
- **Loader** `schedule/data.ts` `loadCoverage(positionId?)`: active non-alias positions,
  all blocks, on-roster/responder counts, and per-cell distinct-submission counts filtered
  to submitted + on-roster. Deliberate difference from `loadHighDemandCells`: coverage
  **includes** `autoAssigned` cells, because it asks who *can* work a cell, while
  demand ranks what students *chose*. Passing a position id narrows every query behind it
  (v1.25, for the per-student card) and **replaces** the active/non-alias filter: naming a
  position is itself the filter, so a student holding a merged or retired one still gets
  a grid.
- **The grid component** `components/admin/CoverageGrid.tsx` (v1.25): one table per
  day-type, `SlotCell` per cell, plus `CoverageLegend`. Rendered by `/admin/schedule` for
  every position and by the per-student page for that student's position, so the cell
  grading exists once. `assignedCells` picks which number a cell shows: a run's seats
  (`demandCellKey` → `AssignedCellCounts`, weekend as `A·B`), or null for the
  availability supply. The per-student page fills it from `loadPositionAssignedCells(runId,
  positionId)` rather than a whole `loadCurrentSchedule`; both that and the whole-run
  loader tally rows through the same `tallyAssignedCells`. The per-student page also
  passes `compact` (v1.38), which drops the Target column and the Night/Evening/Close
  pills and tightens cell padding; `/admin/schedule` doesn't set it, so its grid is
  unchanged.
- **UI** `/admin/schedule` (server page, `force-dynamic`, in the rail under Schedule):
  a summary row of figures (`StatTile` then, a `StatStrip` since 1.67), then
  per-position panels with weekday/weekend tables,
  status-tinted cells (`count/target`), Night/Evening/Close tags, and a per-position
  "N people short" readout. Read-only when this section was written; the page has
  since gained client islands (`GenerateScheduleButton`, `ScheduleParamsForm`,
  `RestoreRunButton`, `PinRunButton`, `SaveRunButton`, `ScheduleHealth`) — see the
  Phase C and 1.19 sections below.
- **Roster membership (1.26).** `onRosterStudent(termId)` in `lib/terms/scope.ts` (1.51; it was in `lib/roster/lookup.ts`) is the one
  definition of "still on the roster", and `eligibleSubmittedFilter()` composes from it
  rather than repeating the clause (first slice of module item A1). The supply side was
  always filtered; 1.26 filtered the assignment side too, which is where a departed
  student used to keep counting: the slot dialog's assigned half, `loadPositionAssignedCells`,
  and `loadScheduleForRun`'s assignment rows **and** its report student list, which must
  move together or a departed student keeps a row whose display name falls back to their
  email while their cells stay. `loadScheduleForRun` returns `offRosterStudents`, and
  `/admin/schedule` renders one line saying how many are hidden, so a seat never simply
  disappears. Two deliberate exceptions: `listScheduleRuns` still counts **stored** rows,
  so run history stays reproducible and will legitimately differ from the filtered run
  view; and the name lookup behind the report is left unfiltered, because the existing
  "N left the roster and were dropped" warning has to keep naming those people. The
  write path, `schedule/manual.ts`, refuses instead of filtering (1.47): a batch that
  adds a shift for a student `onRosterStudent()` does not match fails with a message and
  writes nothing. Removals stay allowed, so a departed student's leftover rows can still
  be cleared. Synthetic-domain test accounts are exempt (see the test-account manager).

## Schedule generation (docs/schedule-generation-plan.md Phase B, v0.84-0.85)

The generator itself, layered exactly like the rest of the app:

- **Pure domain** `domain/scheduling/` (TDD; no I/O): `params.ts` (the
  admin-tunable `SchedulingParams`: max hours per day, night/evening priority
  0..100, the repeat-start penalty, the labor bounds that feed `labor.ts` (rest,
  consecutive days, days per week), and the stats-only cross-coverage pool, with
  cross-field validation and a never-throwing parse that backfills missing
  fields from the defaults and falls back wholesale when the result is
  incoherent), `types.ts` (engine
  input/output including the run report, which snapshots the params used),
  `seats.ts` (the shared `SeatLedger` counting seats per cell **per weekend
  rotation week** so capacity binds where it is worked, plus `need` = unmet
  share of target, `tierBonus` = priority/100, and `averagedAssignedMinutes`
  mirroring `computeCapacity`'s union/averaging math), `engine.ts`
  (`generateAssignments`: FCFS by `submittedAt`, freeze carry-forward for
  students marked scheduled, weekend-first seeding to the position's minimum
  day span, open-days-first filling under the tunable day cap, targeted-first
  cell choice ranked by pull = need + tier bonus for a targeted cell and the
  tier bonus alone for an untargeted one, minus the repeat-start penalty
  (`repeatStartPenalty`/100 times the cells the student already holds at that
  start time), so late cells run ahead instead of soaking up every seat and a
  week of identical start times stops being the cheapest thing to build;
  cohort balancing by assigned weekend
  load), and `improve.ts` (bounded same-day relocation accepted when the
  destination's pull beats the vacated cell's, evaluated with the seat lifted
  out; never drops hours, never grows a day count, never touches frozen
  students). Everything is deterministically ordered; no randomness anywhere.
- **Fill-in students and deferred cells** (v1.08). Two optional inputs steer the
  engine without teaching it any roster or close-claim concepts:
  - `ScheduleStudent.fillIn` marks someone the run schedules only into what
    everyone else left (the non-responders, below). Fill-ins are placed in a
    **second pass, after `improveAssignments` has settled everyone else**, against
    the ledger those final rows leave behind (`ImproveResult.ledger`). That
    ordering is the guarantee: adding fill-ins can never change another student's
    schedule, which placing them merely last in FCFS order does **not** achieve,
    because the improvement pass would otherwise find their seats already taken.
    A fill-in the run finds no room for is left out of the report entirely, so
    they never inflate "short of hours" or the per-student table. Report rows
    carry `fillIn`, and the next run passes those emails back as
    `EngineInput.previousFillIns`: their rows disappear the moment the option is
    switched off, and that is the option changing, not a departure, so they are
    never counted in `droppedStudents` (which the UI renders as "left the
    roster").
  - `EngineInput.deferredBlockIds` marks cells to fill **only as a last resort**:
    they rank below every other candidate in `bestCandidate`, and `improve.ts`
    never relocates into one (relocation is an optimization, never what lets a
    student reach a minimum, so a last-resort seat stays put and none move in).
    `schedule/actions.ts` passes the **Shift Lead weekend closing block**
    (`deriveOpenClose` over the SL weekend blocks), because Shift Leads claim
    weekend closes by hand (§18a) and those claims never reach the generator. The
    engine stays generic: it knows only that these cells come last.
- **Persistence** (migration 0017; `summary_json` widened to `mediumtext` in 0025,
  since the report holds ~140 bytes per student and `text` capped out around 458):
  append-only `schedule_runs`
  (current/superseded + `summaryJson` = the engine report, retention 10) and
  fully-cascading `schedule_assignments` keyed `(runId, studentEmail,
  shiftBlockId, day)` with a `cohort` column. Recommendations are derived data;
  a deleted block simply takes its assignment rows with it (the block editor's
  selection-reference guard is unchanged).
- **Action** `schedule/actions.ts` `generateSchedule()`: admin-gated; loads
  eligible students (`eligibleSubmittedFilter`, shared with the coverage
  loader) with their selections, the current run's rows as the freeze source,
  runs the pure engine, then transactionally supersedes the old run, inserts
  the new one plus chunked assignment rows, and prunes beyond retention. Its one
  option, `includeNonResponders` (default off, chosen per run on the page), adds
  on-roster students with no submitted response as **fill-ins**. Their availability
  is resolved from the best record held, in order: the admin's **internal copy**
  (§10a, via the same `applyInternalOverrides` seam), then the student's own
  **draft** answers where a draft submission exists (its cells, `desiredHours` and
  weekend opt-in), and only for someone who left no record at all the stand-in
  `fullAvailability()` (`domain/scheduling/availability.ts` — every block their
  position runs, on every day of that block's day-type) with a null `desiredHours`
  aiming at the position floor. Opting a run into non-responders therefore never
  overwrites what somebody actually said. Someone with no position drops out rather
  than landing in `skippedNoPosition`, which is about responses. The previous run's
  fill-ins are read back out of its stored report by `readFillIns`, which swallows
  an unreadable report rather than blocking the regeneration an admin uses to
  recover from a bad run.
- **Loaders** `schedule/data.ts`: `loadCurrentRunRow` (shared by action and
  page) and `loadCurrentSchedule` (parsed report, per-cell assigned counts
  split A/B, and per-student rows joining live names/positions/scheduled onto
  the run report). `domain/scheduling/coverage.ts` grew `assignedCellCount` (weekend cells
  grade on the needier week) and `summarizeAssignedCoverage` so the page's
  totals switch from selection supply to assigned seats once a run exists
  (since 1.15 the `?grid=` switch can put the grids and those two totals back on
  supply; everything else on the page keeps reading the run).
- **UI** `/admin/schedule`: the run panel (`GenerateScheduleButton`, a small
  client island with a two-step confirm), the coverage grid re-used with
  assigned counts (weekend `A·B`, supply in the tooltip), the per-student
  table (hours vs target, rotation, shifts, "kept" chip on frozen rows), and
  the CSV route `/admin/schedule/export` (reuses `toCsv` and its formula-
  injection guard).
- **Tunable params** ride `app_settings` (`schedule_params`, one JSON row):
  `getSchedulingParams` in `lib/settings.ts`, the admin-gated
  `saveScheduleParams` action, and the `ScheduleParamsForm` island on
  `/admin/schedule`. Saved values apply from the next update; each run's
  stored report records what it actually used.
- **Dev tooling** `src/scripts/generate-availability.ts`
  (`npm run dev:generate-availability`): seeded, deterministic synthetic
  students + submitted selections that pass the real `validateAvailability`;
  `--clean` removes exactly the `synthetic-` rows; refuses production.

- **Manual overrides** (0.99, ahead of Phase C): `schedule_assignments.source`
  (`engine`|`manual`, migration 0021). `schedule/manual.ts` exposes one
  admin-gated action, `applyScheduleEdits(email, removes, adds)` (1.15; it
  replaced the per-click `setManualAssignment`/`removeManualAssignment` pair
  when the grid moved to trial + Save, and the grid was their only caller):
  current run only (refuse cleanly when none exists), then ONE transaction that
  loads the student's rows, applies the removals (a missing row is a no-op),
  and applies the additions in calendar order, each one re-validated against
  the EVOLVING row set. Any addition that fails aborts the whole batch and
  comes back naming its cell ("Sat 8a to 12p: ..."), so the admin never lands
  half a save. Same-day conflicts are refused via the pure
  `domain/scheduling/manual.ts` (`findDayConflict` — every shift must add
  unique coverage, 1.04: a block already covered by the student's other shifts
  refuses, as does one whose arrival would leave an existing shift covering
  nothing of its own; staggered overlaps and touching are allowed, so handoff
  doubles are schedulable, and the same `redundantRangeIndex` predicate drives
  the engine's candidate filter and the improvement pass; `dayConflictMessage`
  turns a conflict into the admin's sentence, so the grid's client-side cue and
  this refusal cannot drift apart — `manualWeekendCohort` — reuse the student's
  current-run cohort, else `every` for opt-ins, else `a`), cells outside the
  student's picks allowed (the scheduler owns the schedule; the grid renders
  the mismatch). A batch can also carry **the rotation week the admin picked**
  (1.24, the optional fourth argument and `EditPlanContext.weekendCohort`): the
  plan moves every weekend row the batch leaves standing to it (`retarget`,
  applied as UPDATEs in the same transaction, `source` untouched since only the
  week moved) and lands the batch's new weekend rows there instead of asking
  `manualWeekendCohort`. Sent only when the admin moved the control, so an
  ordinary batch of cell edits cannot normalize rows that carry a mix of A and
  B. Labor and over-cap warnings are computed once on the state the
  batch landed on (`laborWarningsForRows`, `weekMinutesForRows`), still warning
  and never blocking. Edits mutate the current run in place and never create a run.
  `generateSchedule`'s carry-forward preserves `source` on frozen students'
  rows; a non-frozen student's manual rows are superseded by the next update by
  design. The per-student grid (PLAN §10a) is the UI.

- **Phase C — regeneration ergonomics** (1.00): migration 0022 adds
  `schedule_runs.restoredAt`/`restoredBy`. `restoreScheduleRun` flips a
  superseded run back to current in place (one transaction, stamps the audit
  columns), and pruning ranks by `COALESCE(restoredAt, generatedAt)` desc while
  never touching the current run, so a restored run earns another full
  retention window. `domain/scheduling/diff.ts` (pure, TDD) owns `diffRuns`
  (added/removed/cohort-moved cells + per-student roll-ups, deterministic
  ordering), `frozenSelectionMismatches` (a frozen student's current-run rows
  outside their selections; auto-assigned cells count as selections), and
  `stalenessMessage` (shared verbatim by the page banner and the hub's
  `schedule-stale` warning; counts new submissions and post-submit edits,
  because `submittedAt` is write-once). `schedule/data.ts` grew
  `loadScheduleForRun` (extracted from `loadCurrentSchedule`, which now
  delegates), `listScheduleRuns`, `loadRunAssignments`, `loadRunDiff`,
  `loadFrozenMismatches`, and `loadScheduleStaleness`. The `Muster Schedule`
  sheet is the third `SheetTarget`, sharing the pure `buildScheduleMatrix`
  (`schedule/export.ts`) with the shrunken CSV route; generate and restore end
  with a forced `trySyncSheet` (swallowed when Drive is disconnected) and the
  page carries a manual rebuild with a short cooldown. UI on `/admin/schedule`:
  the staleness banner beside the run stamp, the run history table with the
  two-step `RestoreRunButton`, and the diff section (a `searchParams`-driven
  GET form defaulting current vs previous, per-student `<details>` roll-ups,
  the mismatch list — rendered standalone when only one run exists).

**Pinning and manual snapshots (v1.19).** Migration 0030 adds
`schedule_runs.pinned` (boolean, default false). `domain/scheduling/retention.ts`
(`staleRunIds`, pure, TDD) is the ranking logic: newest first by
`coalesce(restoredAt, generatedAt)`, tied by id descending, with the current
run always excluded and any pinned run excluded from the ranking pool
entirely (a pin removes a run from competition for a retention slot rather
than granting it a protected one, so pinning can never displace an unpinned
run's spot). `pruneStaleRuns(tx)` wraps the
select/delete plumbing around it and is called from both `generateSchedule`
and the new `saveScheduleRunSnapshot`, so the two never disagree about what's
stale. Since 1.26 it lives in `schedule/run-write.ts` beside
`writeRunAsCurrent(tx, {assignments, report, generatedBy, kind, scopeJson})`, the
**single** writer for "a new run becomes current": supersede, insert the run row,
chunk-insert assignments at 500, prune. `generateSchedule`, `clearScheduleRun` and the
W2W plan import all go through it, so none can drift on write order or skip retention.
The pair sits in its own module rather than in `actions.ts` because that file is
`"use server"`, where every export becomes a callable endpoint; a run writer taking
arbitrary assignments must not be one.

**Clearing (1.26).** `clearScheduleRun(alsoUnmarkScheduled)` empties the schedule by
**appending an empty current run**, never by deleting: earlier runs keep their rows and
stay restorable through the untouched `restoreScheduleRun`, and the still-current-run
guard `manual.ts` relies on keeps meaning something. It is stamped `kind: "snapshot"`
(a cleared run stamped `generated` with `scopeJson: null` would tell `loadScopeLedger`
every position had just been solved while holding nothing) and carries no `stats`, so
Schedule health falls back to its existing message instead of reporting zeros as
findings. `StoredRunReport.origin` (`cleared` | `w2w-plan`, optional so old runs still
parse) is what run history labels these with. The optional bulk clear of
`submissions.scheduled` runs in the same transaction: those marks are the generator's
freeze, and a frozen student with no rows to carry gets nothing from the next run. It
does not bump `submissions.updatedAt` (that column is deliberately not `onUpdateNow()`),
which is what stops a clear from making every student read as edited-since-the-run in
`loadScheduleStaleness`. `setRunPinned(runId, pinned)` is a plain status-independent toggle
(allowed on the current run too, so an admin can pin the moment it's
generated). `saveScheduleRunSnapshot()` copies the current run's row and its
`schedule_assignments` (source and cohort included, so manual edits keep
their `manual` tag) into a new `status: "superseded"` run, `summaryJson`/
`scopeJson` copied verbatim from the current row (same staleness contract the
current run's own report already has relative to hand edits, see 1.17
above) — it never touches the current run's id, so it cannot disturb what's
on screen or synced to the `Muster Schedule` sheet, and needs no `revalidatePath("/admin")`
or `trySyncSheet` call for that reason. `PinRunButton` (run history's new
Pinned column, every row including current) and `SaveRunButton` (next to
`GenerateScheduleButton` on the schedule panel) are the two new controls,
styled after `RestoreRunButton` and `GenerateScheduleButton` respectively —
neither needs a confirm step, since both actions are purely additive/
reversible and never touch the live current run.

**Clearing one student (1.39).** `clearStudentSchedule(studentEmail)` in `manual.ts` is
the per-student counterpart to `clearScheduleRun`: a last-resort `DELETE` scoped to
`(run_id = current, student_email)`, for when a student's rows are wrong in a way
editing the grid cell by cell is more trouble than it's worth. It deliberately skips
`applyScheduleEdits`/`planScheduleEdits` entirely: a removal alone can never trip the
day-conflict or labor rules that machinery exists to guard additions against, so there
is nothing to plan or lock for, and no new run is written (unlike `clearScheduleRun`,
which appends an empty one). Refuses the same `NO_RUN_MESSAGE` as a schedule edit when
no run exists. `ClearStudentScheduleButton` renders only when
`loadStudentCurrentAssignments` found the student holding rows, under the Student
details card, as a quiet two-step inline confirm (`RevertInternalButton`'s shape, not
`DeleteResponseButton`'s `window.confirm`) rather than a primary action, since the
student's own response and `shift_selections` are never touched: only their current-run
`schedule_assignments` rows are gone, and the next **Update schedule** can re-place them.

**The freeze model:** `submissions.scheduled` (PLAN §10a) is the only *persisted*
way to protect a **student** from regeneration. (`schedule_runs.pinned`, added in
1.19, is a separate concept: it protects a **run** from retention pruning.) Frozen students' rows carry forward verbatim
through every run and consume capacity first; marking scheduled still never
changes response status or the non-response list (both key on `confirmedAt`).
With Phase C above, `docs/schedule-generation-plan.md` is fully built.

### Scoped runs (v1.13)

**Scope is the freeze, applied per run.** `generateSchedule({ scope: {
positionIds } })` marks every out-of-scope student `scheduled: true` *in memory
for that run only* (`domain/scheduling/scope.ts`, `applyScopeFreeze`) and hands
the engine the unchanged whole-student list. The engine therefore needs no
knowledge of scoping at all: it already carries frozen students' rows forward
and already skips them in the improvement pass. Repair mode does the same
transform with W2W seeds as its predicate, and the two compose (scope first,
repair on top of it).

Three properties follow, and the tests in
`domain/scheduling/scope-runs.test.ts` pin all of them:

- **Never filter `input.students`.** The engine computes `droppedStudents` as
  previous-minus-input, so an omitted student is reported as having left the
  roster. Freezing is the only safe way to exclude someone from a pass.
- **Chained scoped runs accumulate.** A run scoped to Culinary Assistant keeps
  a previous Shift-Lead-scoped run's rows verbatim, with no one marked
  scheduled. The durability gap is the *unscoped* run, which unfreezes
  everybody; `submissions.scheduled` is what protects a slice from that.
- **The first scoped run of a cycle really is partial.** Out-of-scope students
  have no previous rows to carry, and a frozen student with no rows gets none
  generated.

**Positions are the scope unit** because they never share a shift block, so a
scoped run cannot disturb another position's coverage. Students with no position
are deliberately left unfrozen, so they keep landing in the run report's
"no position" warning instead of disappearing into its frozen list.

**`schedule_runs.scope_json`** stores the scope (NULL = whole roster, which is
what every pre-v1.13 run reads as). It is provenance, not content: a scoped run
still holds everybody. Two read-layer features derive from it, with nothing new
persisted:

- **The frozen split** (`FrozenReason` in `schedule/data.ts`). The engine reports
  one `frozen` boolean for three different situations, which made the old "kept"
  chip misleading under scoping. `loadScheduleForRun` splits it into `marked`
  (admin toggle, the durable one, and it wins when both apply), `out-of-scope`,
  and `kept` (repair seed, or unmarked since the run).
- **The scope ledger** (`loadScopeLedger`). Per position: the newest **generated**
  run that was unscoped or named it, plus how many eligible responses are new or
  edited since. Aggregated in JS over one flat query rather than a per-position
  subquery, since each position needs a different cutoff.
  `schedule_runs.kind` is what keeps `Save run` out of it (1.23): a snapshot is
  stamped now and copies the current run's scope, so before the column existed it
  read as a fresh solve of exactly that slice. Clicking Save run silently cleared
  the whole panel and backdated every "Last updated" to the moment of the click,
  while nothing had been re-solved.

**Known gap:** the staleness banner stays global, so new Barista responses still
make a Shift-Lead-scoped run look stale. The ledger is the per-slice answer.

**Open issue: a count on a scoped-away slice never clears.** `newSubmissions` is
`submittedAt > lastSolvedAt`, so it stands until a run *covers that position*
again. Generate only for Shift Lead and every other position keeps its old date
and an accumulating "N new", in the warning colour, with no way to acknowledge it;
an unscoped run is the only thing that clears it. The number is true (that slice
really has not been re-solved since those people answered) but it reads as a
fault, and it is easy to misread as the generator refusing to schedule someone,
which is unrelated: nothing in this panel looks at who got assigned. Left as is on
2026-08-21 pending a decision on what it should say instead. Two smaller things sit
with it: the comparison is a strict `>` on second-precision columns, so a response
landing in the same second as a run reads as older; and `loadScopeLedger` selects
positions with no `active`/`mergedIntoId` filter, unlike `loadCoverage` beside it,
so a deactivated or merged-away position holding old responders would show a
permanent row here and nowhere else in the app.

### Returner-first ordering (v1.13)

Student order in the engine is **cohort, then FCFS**: returners are placed
before new students, and `submittedAt` still decides everything inside each
cohort (`cohortRank` then `fcfsTime` in `engine.ts`). This is how experience
gets spread across shifts; the owner explicitly ruled out a per-cell
"N experienced required" constraint, on the grounds that it could not be
guaranteed anyway.

The cohort term must come **before** the timestamp. As a tiebreak it would do
nothing, since two responses never share a millisecond.

**The engine stays clockless.** `isReturningStudent(hiredOn, now)`
(`flow/returner.ts`, hired before the most recent June 1) needs a clock, so
`schedule/actions.ts` resolves it once per run and passes a plain
`returner` boolean on `ScheduleStudent`, the same way `fillIn` is handled. The
cutoff is captured once so every student is judged against one boundary.

**Reproducibility.** Returner status flips on June 1, so each run snapshots
`report.returners = { cutoff, count, unknownHireDate }`. Without the stored
cutoff, two runs with identical inputs either side of that date would order
differently and "same inputs reproduce same outputs" would quietly stop holding.

**Silent-degradation guard.** An unknown hire date reads as a new student, so a
roster imported without dates turns the ordering back into plain FCFS with no
visible symptom. `unknownHireDate` counts those students and the run panel warns
when it is non-zero.

**Data source, verified 2026-08-08:** the hire date lives in the **PCPL**
workbook's `People Coming` sheet as `Start Date` (column F), and the importer's
existing matchers read it: 258/258 rows in `PCPL F26.08.06.xlsx` parse to a
usable date. The **PC & Training Tracker** sheet has no date column at all, so a
roster imported from the tracker leaves `hired_on` NULL for everyone and trips
the guard above. `docs/roadmap.md` records the underlying importer defect (the
column is optional, and the upsert writes NULL over stored values).

### Slot availability dialog (v1.13)

Coverage grid cells are buttons (`components/admin/SlotCell.tsx`) that open the
people behind the cell's number, fetched per cell on demand through
`fetchCellAvailability`. `loadCellAvailability` deliberately mirrors
`loadCoverage`'s cell query exactly, same seam and same eligibility filter, so
the list and the number it explains cannot disagree. That grid counts
auto-assigned weekend cells, so the dialog returns those people too and flags
them rather than filtering them out. Any change to one query belongs in the
other.

Each person the current run places here also carries that assignment's `cohort`,
and the dialog tags it **week A** / **week B** / **every weekend** (1.31;
`rotationTagStyles` + `ROTATION_TAG_LABEL` in `components/admin/ui.tsx`, colored
apart because a weekend cell mixes both weeks and its own count already reads
`a·b`). Only an assignment has a rotation, so somebody who merely offered the
shift is untagged, and a `weekday` cohort renders nothing.

### Labor rules, validation, and schedule health (v1.15)

Five modules, added by the overhaul in
`docs/generator-constraints-fairness-plan.md`. Each file's header is the long
version; this is the seam map.

- **`domain/scheduling/labor.ts`** owns the canonical fortnight calendar and the
  six labor rules on it. `slotIndices(day, cohort)` maps a template day to slots
  in 0..13 = [Sun₁, Mon₁..Fri₁, Sat₁, Sun₂, Mon₂..Fri₂, Sat₂]; `laborLimits`
  derives the numeric bounds from params (with `WEEK_CAP_MINUTES`, the 40h
  payroll ceiling, a constant here and never a knob); `laborViolations` returns
  typed hard and soft findings, and the hot-path `candidateAllowed` answers
  yes-or-no at a given `LaborMode`. O(days) per call: it builds at most 14 slots
  from at most 7 map entries and never a minute timeline. Its header carries the
  symmetry proof that lets a null cohort evaluate canonically as `"a"`, so the
  predicate never depends on the ledger's later cohort-balance choice. Shared by
  the engine, the improvement pass, and manual edits; PLAN §7a records the same
  calendar as the authoritative reading.
- **`domain/scheduling/validate.ts`** is the independent read-time validator and
  a **deliberate second derivation**, written from the spec by an author who did
  not read `labor.ts`, re-implementing the interval merging and the fortnight
  mapping on purpose. A divergence between the two is the safety net working;
  the header says not to fold them together. `validateRunLabor(rows, limits)`
  returns per-student findings with frozen and manual attribution, judges every
  row it is given (frozen and manual rows are the point, not an exception), and
  maps each row by that row's **own** cohort, so a mixed-cohort student from
  manual editing is judged correctly. Same-person overlaps are deliberately not
  flagged: staggered doubles merge, and the shared minutes count once.
- **`domain/scheduling/stats.ts`** computes the versioned `RunStats` each run
  stores as `report.stats`: fairness (weekly-minutes distribution, realized-week
  maxima, over-cap counts, modal-start share and `welded`, `lockstep`,
  alphabetical-rank against hours correlation), stretch (cyclic consecutive-days
  and days-per-fortnight histograms, per-cohort split), per-position load, 14
  `perDay` entries, coverage fragility, and `shifts` (instances nobody works at
  all: one per weekday block per weekday, four per weekend block). Since
  version 3 `shifts` also sits on each per-position row, and that IS the
  enumeration: a block carries one `positionId`, so the rows partition the
  instances and the run-wide figure is their sum. It imports
  `slotIndices` rather than mapping the fortnight a third time; the validator is
  the one sanctioned duplicate. Two denominators differ on purpose: per-day
  figures run over all 14 slots, fragility over the 9 distinct staffing pictures
  (one per weekday, one per weekend day per rotation week). Each fragility group
  measures `openMinutes` over those same pictures off its blocks' spans, so its
  `coverageShare` is the staffed share of scheduled open time. Everything is a
  count, share, or
  distribution except `stretch.overLimit`, which is judged against the run's own
  `maxConsecutiveDays` and stores it as `overLimitAt`.
- **`domain/scheduling/run-warnings.ts`** is the pure seam between the stored run and its
  warnings, kept out of the I/O in `data.ts` and `actions.ts`. `lateStartWarnings`
  compares `students.hired_on` against `positions.return_date` as `yyyy-mm-dd`
  **strings**, never as Dates: the return date is stored as a string and stays
  one, while the hire date arrives as a Date pinned to LOCAL midnight and so is
  read with `localDay`'s local getters (`toISOString` would read the UTC frame
  and land a day early east of UTC). The rest wires the validator to a stored
  run, assignment rows in and display-ready findings out, and never throws: a run
  whose report or blocks are unreadable must still render its page.
- **`admin/schedule-health-view.ts`** builds the Schedule health section on
  `/admin/schedule` from the stored snapshot, following the `analytics-view.ts`
  precedent so the component holds layout and nothing else (bar widths as whole
  percents, every figure already a string). `isReadableRunStats` gates on
  `RUN_STATS_VERSION`, so an older or newer snapshot costs the section and not
  the page. Tones: a floor over `SOLO_SHARE_DANGER` (20%) of its staffed time
  with no returner is danger, over `SOLO_SHARE_WARNING` (10%) is a warning, and
  any `newLeadSolo` minute at all is danger. A Cover row shows `coverageShare` as
  its figure and bar, always in the neutral color since a bar whose width means
  coverage cannot also mean alarm, and carries the returner share beside it as
  the detail the tone and pill are read from. Hand-rolled div bars, no chart
  library. Three of them: days-in-a-row, days-worked and weekly hours, the first
  two through one `histogramBars` helper differing only in tone. Below them the
  `perDay` fortnight reads as a seven-column, two-row **Day by day** table
  ("N · Xh" a cell, a dash where nobody is on), keyed by slot so the rotation
  weeks cannot transpose, and `stretch.byCohort` as one line per rotation on the
  run. The By position table's **Empty shifts** column is the per-floor form of
  the Uncovered shifts tile, and the only figure that speaks about a floor
  nobody is on at all.

Wiring: `engine.ts` filters candidates through `candidateAllowed` and climbs the
`strict` then `relax-rest` then `relax-days` ladder inside the existing deferred
double pass (deferred exclusion stays outermost), applies the
`repeatStartPenalty` against a per-student map of starts already held, and orders
final ties by `byHashedEmail`; `improve.ts` uses the same predicate as a filter
and never as a score; `schedule/manual.ts` warns and never blocks;
`domain/scheduling/problems.ts` gained a `below-min-hours` group mirroring the
engine counter, and an `over-max-hours` group with no counter behind it that
deliberately includes frozen students, since a hand edit to a kept row is the
likeliest way somebody passes their hour cap; `data.ts` `loadScheduleForRun` runs
the validator against the run's snapshotted params and extends
`ScheduleStudentRow` with `belowMinHours`, `overMaxHours` and `lateStart`;
`components/admin/ScheduleHealth.tsx` renders the view model, as a native `<details>`
panel that starts closed on every load (no saved state) with "Schedule health" as its
`<summary>` (1.61).
Every new stored-report field is optional so pre-overhaul runs keep parsing.

### The annealing pass (docs/generator-anneal-plan.md, v1.20)

**A third pass, not a replacement.** `domain/scheduling/anneal.ts` runs inside
`generateAssignments` between `improveAssignments` and the fill-in placement, and
the fill-in pass now places against **its** ledger. The ordering is the same
guarantee as before: fill-ins still only take what everyone else left.

**What it does that no earlier pass could.** `improve.ts` relocates one student
within one day. This pass exchanges seats **between** students: it can move A off
a cell so B can take it. That is the difference between the two, and it is the
whole reason the pass exists, since no reordering of the greedy pass reaches
those trades (measured: ordering heuristics and random restarts plateau near 67%
of target seats, the pass reaches 75%).

**It ships off.** `annealIterations` defaults to 0. A run generated with it off
is byte-identical to one generated before the pass existed (pinned by a test),
and setting the knob back to 0 is the kill switch.

**Reading the module, the load-bearing choices are:**

- **The objective is `stats.ts`'s `filledOfTarget`, not a copy of it.**
  `SeatLedger.gradedFill` (new, in `seats.ts`) imports `assignedCellCount` from
  `domain/scheduling/coverage.ts`, so weekend cells grade on the needier rotation week
  exactly as every other surface grades them. A test pins the pass's own
  `gainedSeats` to an independent recomputation. An early prototype optimized a
  laxer week-seat count and quietly disagreed with the admin views; that is the
  failure this seam exists to prevent.
- **The feasibility oracle is `labor.ts`, deliberately not `validate.ts`.** The
  independent validator's value is that it was written blind to the engine side;
  wiring it into generation would spend that. It keeps judging annealed rows at
  read time, and the pass's own tests assert against it, which is where a bug in
  the pass would surface.
- **The FCFS floor is the fairness model.** Each student carries
  `floorMinutes = min(seed minutes, target)`, plus a day floor, plus "keeps a
  weekend day if the seed gave them one". Since greedy serves earlier responders
  first, protecting the seed's hours protects early responders by construction,
  with no ordering bookkeeping. An FCFS weight on hours-toward-target breaks
  remaining ties toward earlier submitters. Which *cells* someone holds is no
  longer an FCFS entitlement.
- **Determinism comes from a fixed iteration count**, never a time budget
  (`mulberry32`, seed and rounds both snapshotted into `report.anneal`). Wall
  time may vary by machine; the schedule may not, or the diff view, restore, and
  the tuning harness lose their footing.
- **Rotations are half open.** A student greedy already placed on a weekend keeps
  that rotation for the whole search. A student greedy left off the weekend has
  no rotation, and so could take no weekend cell at all; the pass hands those
  students one the first time it places them on a weekend, always the emptier
  week of that cell (`SeatLedger.emptierWeek`). Which week never changes what
  `labor.ts` says, by its own symmetry lemma, so the choice is purely about
  capacity. The best-seen snapshot carries each student's rotation alongside
  their cells, since the two can now disagree with wherever the walk ended.
  Re-rotating a student greedy already placed is the deferred half (plan §8);
  it holds an 18-seat upper bound on the current run, where the half that
  shipped measured at zero seats and instead cut the students with no weekend
  at all from 9.2 to 5.2.
- **The run report's per-student rotation is read off the final rows**, not the
  greedy pass's own state, which the pass can now leave stale. Same reason the
  report already rebuilds per-student coverage from the final rows.
- **`targetMinutes` moved from `engine.ts` to `seats.ts`** (re-exported, so
  callers are unchanged): the passes that run after placement need a student's
  target without importing the engine that calls them.

`labor.ts` is judged against the seed's violation counts rather than absolutely.
For every student the pass may touch, engine output is hard-clean, so that reads
as "no hard violations, ever"; phrasing it as a baseline keeps it true without
assuming it, and makes the bar fixed rather than drifting.

## W2W shift-plan round-trip (roadmap 5.3, `docs/w2w-shift-plan-roundtrip.md`, v1.09)

The scheduler's W2W week export is the budgeted seat plan; Muster fills it and
hands it back. File-based and human-carried in both directions (PLAN §17's
boundary is untouched).

**Layering.** Pure domain in `src/lib/domain/w2w-plan/`: `parse` (the W2W
export dialect: day derived from Date with a numeric fallback, refusal on
anything unplaceable and on multi-week files), `match` (position map + exact
(position, day-type, start, end) block matching; description is not part of
the key), `fill` (project run assignments onto plan seats per week file:
weekday + cohort a/every vs b/every, fillOrder-then-seq seat order, byEmail
student order, overflow accounting), `serialize` (same column set back, Date
blanked, full day names), `identity` (Employee Details parse + the
`Last, First` to `First Last` derivation). The shared cp1252 codec lives in
`src/lib/text/cp1252.ts` (extracted from the roster reader; encode added,
`isCp1252Lossy` drives an export warning). Server layer in `src/lib/w2w/`:
`plan-data` (current plan + live match report), `export-data` (fill both week
files + warnings), `actions` (plan import with the capacity checkbox, employee
mapping refresh), `repair` (repair-mode seeds), `upload-validation`. UI:
`/admin/schedule/plan` (import panels, export card with warnings, report
sections) and the export route `/admin/schedule/plan/export?week=a|b`
(windows-1252 bytes).

**Invariants.** Row count in equals row count out per week file; Muster writes
only the employee identity columns; everything else passes through verbatim
(whitespace-trimmed). Only raw rows are stored (`shift_plans`,
`shift_plan_rows`); block matching and name resolution are recomputed live on
every read so `/admin/positions` edits and mapping refreshes reflect
immediately and nothing stale persists. `w2w_position_map` seeds itself on
first import when `db:seed` never ran (prod runs only migrations); `db:seed`
backfills missing entries without touching existing rows.

**Two-phase import (1.26).** `w2w/plan-import.ts`'s `analyzePlanUpload(bytes, rotationWeek)`
does the parse, match, name resolution and run build and **writes nothing**; the
position-map self-seed above is returned as data for the commit to persist rather than
performed during analysis, so a cancelled preview leaves the database untouched. One
action serves both phases behind a `confirm` flag: without it the panel renders the delta,
with it the same file is re-read and re-analysed and then written. Assignments are never
taken from the browser, which holds only the `File` between the two calls.

That action lives in **`src/lib/admin/plan-import-actions.ts`**, not in `lib/w2w`: it
composes W2W with the generator (it calls `writeRunAsCurrent`), and W2W and the generator
may not import each other, so only the console can own it. Moving it rather than adding a
console wrapper kept a single import path and needed no new eslint allowlist entry;
`closes/admin-actions.ts` is the existing precedent for console code outside `app/admin`.

**Template as schedule (1.26).** `domain/w2w-plan/repair-seeds.ts` now holds two builders
over one shared `resolvePlanCells` (name to email, cohort, per-cell dedupe):
`buildRepairSeeds`, which seeds the generator and must stay feasible, and
`buildPlanRunAssignments`, a **literal transcription** of the template with none of the
feasibility refusals, because those rows are the scheduler's stated intent rather than a
proposal. Only rows with a matched block become assignments (`source: "manual"`), so a
template time that equals no existing block is reported and never becomes config; off-roster
names are skipped. The delta the confirmation screen renders is the existing
`PlanMatchReport.unmatched`/`unknownPositions` plus the builder's own three buckets, not a
second matching pass.

The transcribed run's report is **measured, not stubbed**: hours come from the generator's
own `weekMinutesForRows` (the covered-hours union with weekend cycle-averaging, so two
overlapping shifts credit their combined span once) and goals from its `targetMinutes`, so
"short of hours" means the same thing on an imported run as on a generated one and the
problems section names the students the W2W template under-books. Reporting zeros there
would have read as findings rather than as silence. `stats` stays absent and `origin`
stays `w2w-plan`: those are the honest markers that no engine ran. To let the console ask
for a target without holding an engine student, `targetMinutes` (`domain/scheduling/seats.ts`)
now takes only the three fields it actually reads; every existing caller passes full
objects unchanged.

Weekend rotation on a transcribed run comes from the **effective** every-weekend flag
(`effectiveRotation`, PLAN §10a), so an admin's internal copy overrides the student's own
answer **in both directions**: a copy set to alternating beats a student who asked for
every weekend, which is what the copy's literal semantics require. Only when no copy
exists does the student's submission decide, and a student on alternating still falls to
the rotation week picked at upload. `effectiveRotation` rather than
`applyInternalOverrides`, because the transcription reads no selections at all.

### The position map surface (`/admin/w2w`, v1.11)

The map is the only link between a W2W position and a Muster one, and every way it can
be wrong is quiet. `matchPlan` resolves a row, `fillPlan` zips students onto seats by
`(blockId, day)` alone, and the file ships: **nothing downstream re-checks that the
students landing on a W2W shift hold the position that shift belongs to.** So a mapping
pointing at the wrong position writes the wrong people onto real shifts with every
screen reporting success. That is why the checks are up front rather than after the
fact, and why each message says what the admin will see in the exported file.

**Layering.** Pure `domain/w2w-plan/map-health.ts` owns every rule (`mapHealthIssues`);
`w2w/map-data.ts` loads the inputs once for both consumers (`getW2wMapPageModel` for the
page, `getW2wMapIssues` for the hub alert) and `w2w/map-actions.ts` holds the three
mutations. `domain/w2w-plan/match.ts` exports `buildMapResolver`, which both matching
and the health checks resolve through, so "unmapped" on the page can never disagree with
what matching actually did.

**The checks**, all derived live: a W2W position in the plan with no mapping; a mapping
whose target no longer exists, is an **alias**, is inactive, or has **no live blocks**;
two mappings sharing a Muster position *and* a fill order; and a mapping the current
plan never uses. Dangers mean shifts export nameless and reach the hub as one
`w2w-map-broken` alert plus a nav count; warnings stay on the page.

The **alias** case is the sharp one. `setAlias` moves students to the target but the
source keeps its blocks, so plan rows go on matching them and the plan report still
counts them as *matched* while nobody can ever be assigned there. v1.11 fixes the cause
(`repointW2wMappings` follows the students inside the same transaction; since 1.58 it
matches the source position as well as the W2W id, because every term holds the same
W2W ids) and keeps the
check for maps that drifted before it, or via a route that does not go through
`setAlias`. Aliases are never offered in the target picker and are refused server-side.

**Plan reads are aggregates.** `map-data.ts` groups `shift_plan_rows` by
`w2w_position_id` rather than loading the plan (a week is ~1000 rows) and reads plan meta
with `ORDER BY imported_at DESC LIMIT 1`, since nothing constrains `status` to one
`current` row. This matters because the hub calls it on every load.

**Also on the surface:** the plan's A/B `rotation_week`, editable via
`setPlanRotationWeek` (it is chosen once at upload, decides which cohort a weekend name
resolves to in repair mode, and previously needed a full re-upload to correct), and W2W
name coverage over the roster (the export's fallback warning only covers students the
current run happened to place).

**Export loss warning (v1.11).** The export is a full refill: `fillPlan` ignores
`row.employeeName`, so an imported name the run does not reproduce is simply gone and its
seat ships open. `export-data.ts` now diffs the imported names against the emails filled
across **both** week files (a weekend student appears in only one) and reports
`droppedNames`, splitting names it can resolve from ones it cannot. Correct when the
schedule really moved someone; silent data loss when the plan was uploaded to be repaired
and repair mode was never turned on.

**Seed fixture.** `W2W_POSITION_MAP_SEED`'s `GDEC - R&C TM` row named
`retail-and-cafe-team-member`, a position id that never existed, so **both** seed paths
filtered it out in silence and those shifts could never be filled. Fixed to `barista`,
matching `TITLE_TO_POSITION`, and `w2w/position-map-seed.test.ts` now asserts every
seed row targets a real position, that the two fixtures agree, and that shared-position
rows carry distinct fill orders. Note this only helps a **fresh** database: the importer
self-seeds only into an entirely empty map and deploys run migrations without `db:seed`,
so on an existing box the row has to be added on `/admin/w2w`. Barista is weekend exempt,
so a weekend `R&C TM` row would match nothing; `target_no_weekend_blocks` catches exactly
that rather than letting it pass as healthy.

**Identity.** `w2w_employees` (email PK, name, number; refreshed by uploading
the Employee Details export; address/phone never ingested). Export writes the
mapped W2W name, or falls back to the roster-derived name and lists every such
student in the export warnings, because a name W2W does not recognize silently
imports the shift as unassigned. Non-representable (non-cp1252) names get
their own warning.

**Repair mode.** `generateSchedule({ repairFromPlan: true })` resolves the
names riding on the imported plan (mapping first, roster-derived fallback; a
name claimed twice on either side is ambiguous and resolves to nobody) and
validates placements in the pure `domain/w2w-plan/repair-seeds.ts`: eligible
submitted student, matched block, cell inside their effective selection, plus
the engine's own same-day rules (unique coverage, day cap). Weekend cells take
their rotation from the plan's `rotation_week` (the A/B specifier chosen at
upload, since the exported week is one specific rotation); every-weekend
opt-ins stay "every". Keeping is **all or nothing per student**: one broken placement
drops the whole student back to a full re-solve, because freezing someone on
a surviving subset would strand them under their hour floor with the
shortfall warnings suppressed (frozen students are excluded from the problems
panel). Survivors ride the frozen carry seam as virtually-scheduled for that
run only; admin-frozen students always keep their current-run rows instead,
and seeds matching a current manual cell keep their manual provenance. The
run's stored report carries a `repaired.students` stamp so the panel
distinguishes plan-kept from admin-frozen; hour caps (30/20) are not
re-checked on kept placements.
