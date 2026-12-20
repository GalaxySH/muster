# Muster — PLAN.md

> **What it is:** A special-purpose web app that collects employee scheduling
> information from student dining-services workers in a uniform way, displays it
> back to the scheduler in an organized, decision-ready form, and generates
> **recommended** schedules from it (admin-only, advisory — §17).
>
> **What it is *not*:** It does **not** integrate with WhenToWork (W2W) — no API,
> no credentials, no push, in either direction. The human scheduler still enters
> the schedule in W2W. The **ceiling** on that side is an importable document
> Muster produces and the scheduler uploads by hand — built as the file-based
> shift-plan round-trip (1.09, §17, `docs/w2w-shift-plan-roundtrip.md`).

- **Status:** Phase 1 done; Phase 2 built (incl. proof uploads via the Drive relay,
  grant + Shared Drive write confirmed live); Phase 3 done; Phase 4 done (response list,
  per-student view §10a, non-response tracking, CSV + running Drive-sheet export). Roster
  imports the per-unit **PC & Training Tracker** (listed = on roster, plus the
  all-or-nothing absence guard, §4.2); student schedule-notes field added.
  **Edit-window enforcement done** (admin-configured groups + windows; two-gate access).
  **Magic-link fallback done** (auth-only; Resend on `re.hauge.rocks`). **Guided student
  form-flow done** (§4.1): `/me` hub → intro → course-schedule → availability → travel →
  exit; status flips to submitted only at the exit step (§13.1). **Test accounts are now a
  production admin feature** (`/admin/test-users`, §18b): create/sign-in-as/delete throwaway
  students in any position for training walkthroughs (`/dev-login` keeps only the dev-only
  OAuth bypass); `/admin/non-responses` can copy outstanding emails. **SL weekend-close
  picking done** (§18a): the dated Fri/Sat close inventory, atomic per-slot claims, the
  SL-only `/closes` wizard step, the `/admin/closes` dashboard, and the closes backup
  sheet. **Schedule change requests done** (roadmap 3.1, §4.1): the always-available
  `/change-requests` mini-flow, admin review on the per-student page, and the daily
  digest email via the in-app scheduler (0.75; the token route stays as a manual
  fallback). **Positions & shift blocks admin
  done** (roadmap 3.3, §6): `/admin/positions` CRUD with alias-mode consolidation,
  ghost-title resolution, the position-change carry-over rule + flags, and the
  insert-only seed. **Roster-wide student pages done** (§10, §10a): every student on
  the roster has a working admin page whether or not they ever filled the form in, the
  scheduler can enter course-schedule and travel details on their behalf, and
  `submissions.confirmed_at` (§9, §13.1) keeps those admin-created rows out of the
  response counts. **Launch-readiness UX fixes done** (§18c): the `/me` window-copy
  contradiction, the SL close-claims card on the per-student view, and 44px grid touch
  targets on phones; `README.md` carries the pre-send operational checklist.
  **Live in production and released to employees** (see §15) — treat further changes
  as high-stakes. **Schedule generation is in scope** (§17, 0.98) and **complete
  through Phase C** (1.00): target staffing + coverage, the recommendation engine,
  per-cell manual overrides (0.99), and regeneration ergonomics — run history +
  restore, the run diff, the staleness banner, and the `Muster Schedule` sheet —
  all ship on `/admin/schedule`; see `docs/schedule-generation-plan.md`. Ops is
  complete (the nightly backup cron is installed). The batch schedule email is
  removed (0.99, roadmap 6.1); a per-student, button-only schedule email replaces it
  (1.34), and since 1.70 the same previewed email can go to a selection on the
  response list, one email per student. Next: the "Still open" loose ends.
- **Version:** 1.74
- **Last updated:** 2026-12-20
- **Owner:** Student Supervisor (scheduler) @ GDEC

---

## 1. Overview & Goals

Most employees onboard at the very start of the academic year (~400 schedules
written in a ~1.5-week window). Today, availability is collected through a mix of
Google Forms + W2W's availability grid + manual Google Sheets formulas. Muster's
job is to make that collection **uniform, validated at the point of entry, and
immediately readable**, leaving only the actual schedule-writing to the human.

**Primary goal:** Collect structured availability + required info from each
student, validate it against scheduling policy *as they enter it*, and surface it
to the scheduler in an organized admin view (including who hasn't responded yet).

**Design principles:** clean, modular, extensible, data-driven (positions, shift
blocks, and form windows are configuration, not hardcoded), and privacy-minimizing.

---

## 2. Glossary

- **Shift block** — a named, fixed time range a student can be scheduled into
  (e.g. `6:15am–10am`). Blocks **overlap/stagger**; selection is per-block, not a
  time grid.
- **Open / Close** — the *first* shift of a day is an opening shift; the *last* is
  a closing shift. Derived automatically per position per day-type.
- **Day-type** — `weekend` template (the "Sunday" layout, applies to **Sat + Sun**)
  vs `weekday` template (the "Monday" layout, applies to **Mon–Fri**).
- **A/B weekend rotation** — students work a weekend shift *every other* weekend.
  Hour minimums/maximums are evaluated as the **average across the two-week cycle**.
- **Every-weekend opt-in** — a student may request to work *every* weekend (same
  shift both weeks) in exchange for fewer weekday shifts.
- **Roster (tracker)** — the "PC & Training Tracker" Excel workbook, one sheet per
  dining unit (Muster reads **Gordon**). Appearing on the sheet is what puts someone on
  the roster; its Status column is administrative and is not read (§4.2). Supersedes the
  old PCPL "People Coming / People Leaving" two-sheet workbook, which still imports.
- **Feasible hours range** — given a student's selected availability + constraints,
  the min/max weekly hours (cycle-averaged) that could be scheduled from it.

---

## 3. Users & Roles

| Role | Auth | Capabilities |
|---|---|---|
| **Student** | Google SSO (`@wisc.edu`) | Complete/edit their own submission; view their own saved response |
| **Admin (Scheduler)** | Google SSO + allowlist | All student data (expanded view + stats), roster import, flags, non-response tracking, position/shift-block/form-window config |

---

## 4. Core Flows

### 4.1 Student onboarding flow

**Built as a guided, Google-Forms-style wizard** with `/me` as the hub. Each step is its
own page; `/me` always knows where the student is and offers a single "continue where you
left off" (resume is **inferred from persisted data** — no progress column). The status
flip to **submitted** happens exactly once, at the final exit step (§13).

1. **Sign in** with Google (`@wisc.edu` enforced) → redirected to **`/me`**.
2. **`/me` hub** branches on the two access gates (§13) then on flow state:
   - **Not on roster / no group** → access notice (no flow). An **admin** who is not on the
     roster (the normal case for staff) instead gets a card pointing at the admin
     dashboard, in the same page shell.
   - **Done** (status submitted) → review links to every step (editable until the window
     closes).
   - **In progress** → "Pick up where you left off" → deep-links to the first incomplete
     step.
   - **Not started** → a highlighted box showing the roster info we have (name, position),
     with a **Confirm** *button* (not a link). Confirming records a draft submission row
     (so `/me` resumes the flow next time) and sends them to the intro.
3. **`/intro`** — concise, bullet-pointed scheduling-policy reminders + what they'll fill
   out. "Get started →".
4. **`/course-schedule`** — upload course schedule (required; photo/PDF — students are
   *not* trusted to self-transcribe) + optional mandatory extracurriculars. Drive relay
   (§7b/§12). **Next is gated on the course-schedule upload.**
5. **`/availability`** — binary yes/no per shift block × per day (§7) + every-weekend
   opt-in (A/B education; Barista exempt) + desired hours, with live validation (§8).
   **Save draft** persists without gating; **Save and continue →** re-validates (hard
   rules + desired hours) and, on success, advances to travel as a **draft** (no status
   change yet). Leaving with unsaved edits warns first: a native beforeunload prompt
   on tab close/refresh plus a confirm() on same-tab link clicks (breadcrumb/Home),
   via `useUnsavedChangesWarning`.
6. **`/travel`** — optional, repeatable travel entries (proof + date range; excused only
   if added **before the cutoff** — default 9/1, admin-configurable, §7b #8). Once the
   cutoff passes, the step shows a "deadline has passed" notice instead of the add form
   and the existing entries lock (server-refused too) — unless the admin's accept-late
   toggle is on (§7b #8): then the form stays and new entries store late/unexcused.
   Since travel is optional, **Next is gated
   on an explicit acknowledgement** ("I've added all my travel, or I have none").
7. **`/exit`** — sets expectations (these are *preferences*, not a schedule; expect the
   schedule in a couple of weeks, by end of August) and holds the single **Submit** that
   **finalizes** (§13): re-validate as authority, require the course schedule, flip to
   submitted, weekend auto-assign, raise flags, refresh the Drive sheet → back to `/me`.
8. *(Shift Lead only)* **`/closes`** — claim exactly 3 Fri/Sat closes from the dated,
   finite-capacity inventory (§18a). Appears between travel and exit only for Shift
   Leads once an admin has generated the inventory; `/exit` refuses to finalize an SL
   with fewer than 3 claims, and `/me` shows a red warning card until the picks are done.

**Always-available mini-flow — schedule change requests (roadmap 3.1):** separate from
the wizard and NOT window-gated: any known student can send a request all semester from
`/me` → **`/change-requests`** (day, or **Multiple** (the default, 1.33), + shift time in
their own words, with quick-insert pills for their position's shift spans plus a
**Multiple** pill every position gets (1.40), + comment, since
the actual W2W schedule isn't modeled here; a **permanent vs one-time** checkbox; and up to
3 optional **supporting-proof files**, relayed to Drive like all evidence — the form
states that changes due to events/extracurriculars must include proof). Pure validation
+ a rolling 3-per-24h rate cap in `domain/change-requests.ts`; open requests are
withdrawable by the student. Requests
render on the admin per-student page (§10) and are batched into a **daily digest email**
of the current semester's new requests (1.61) to the admin-configured recipients (0.47), sent by the **in-app scheduler** (0.75: due
daily at 7:00 America/Chicago, atomic claim on the last-run stamp, downtime catch-up;
no host setup). The token-authenticated `POST /api/cron/change-digest` (`CRON_SECRET`)
remains as a manual fallback trigger (docs/deploy.md, Server prerequisites step 7). An admin toggle on
`/admin/change-requests` (1.12, on by default) controls only whether it's advertised
to students: off drops the `/me` card and points the `/intro` copy at email instead,
but `/change-requests` itself and the admin queue stay reachable.

### 4.2 Admin flow
- **Roster import** — upload the roster tracker on **`/admin/roster`** (file upload →
  the same idempotent importer; the CLI `npm run roster:import` remains for scripted
  use). One sheet is read: the one named on the upload form, else the first of
  **Gordon**, **People Coming** that exists. Both the **.xlsx** workbook and a **.csv**
  export of a single sheet are accepted; the file bytes are parsed in memory and never
  stored. Columns are located by header text (the tracker puts a merged section banner
  above the real header row, and column order differs between unit sheets), so only
  the minimized fields are ever read (§9, §12).
  **Being listed in the sheet is what puts someone on the roster**, and dropping out of
  the sheet is what takes them off. The tracker's **Status** column (Active/Inactive) is
  an **administrative marker that says nothing about roster membership**, so it is
  deliberately **not ingested at all** (§9, §12): every listed person is imported
  `onRoster: true` regardless of it.
  A promotion into a **supervisor/admin title** flips any active student row of theirs
  off-roster (`reconcileAdmins` in `roster/parse.ts`; the admin_users upsert alone would
  leave the stale student row active), reported in the summary as moved to admin. People
  taken off the roster drop out of listed/required responses; their submission, name and
  position are retained in the DB. The import never deletes, except leavers' SL close
  claims (below) and the closes of a lead it moves to a position that picks none
  (1.52: from today on, without asking).
- **Leavers' weekend closes (§18a, 1.36)** — a Shift Lead the import takes off the roster
  gives their closes back to the pool. When the workbook has a **People Leaving** sheet
  (the PCPL workbook; the Gordon tracker never has one), its **Resignation Effective
  Date** decides: closes strictly after that date are released automatically. Only that
  column and Email are read, in memory, and never stored (§9, §12). When there is no date
  for a leaver (no sheet, no row, blank or "N/A") and they hold closes from today on, the
  import **stops before writing anything** and asks the admin whether to take them off
  those closes (panel buttons, or `--release-closes` / `--keep-closes` on the CLI), then
  re-runs with the answer. Only people this import takes off the roster are considered,
  never someone already off it. Past closes are kept.
- **Absence guard** — since a departure is *inferred* from an absence, a partial or
  wrong-sheet upload could retire most of the roster in one go. The guard is therefore
  **all-or-nothing**: if more than **20%** of the current roster would be taken off, the
  **entire import is refused** (`RosterGuardError`, thrown before the transaction, so
  nothing is written and no audit row is recorded) rather than partly applied. The admin
  sees who would have gone and re-runs with the override (a checkbox on `/admin/roster`,
  `--allow-mass-deactivation` on the CLI) once they've checked the file. There is no
  small-roster floor: on a roster of four, one departure is already over the share and
  needs the override. Pure seam: `evaluateAbsenceGuard` in `roster/parse.ts`.
  Rows whose position title is on the **excluded titles** list (e.g. Dining Advisory
  Board members) are skipped outright, neither student nor admin. The list is
  admin-editable config in `app_settings` (`excluded_roster_titles`, one title per
  line, compared case-insensitively), shown and edited on `/admin/roster`; until it is
  first saved the importer falls back to the hardcoded `SKIP_TITLES` fixture in
  `roster/position-mapping.ts` (initial default only). Both entry points (upload +
  CLI) read the stored list — the importer loads it like the title map and injects
  the set into the pure `parseRoster` — so a new non-worker title never requires a
  code change.
- **Response dashboard** — full response list, fast navigation, search/sort, plus
  **group + position + flag filters carried in the URL** so they follow the admin into
  the per-student view and drive its prev/next walk (roadmap 2.2). A **submission-state
  select** (`status`) widens the list to the whole roster, badging everyone who never
  started (§10).
- **Per-student detail** — expanded view + computed stats (§10). The name is a
  **jump-to dropdown** over the filtered list for direct hops. The page opens for **any
  student on the roster**, responder or not, and the scheduler can record notes and
  enter the student's course schedule / travel for them (§10a).
- **Flags** — soft-requirement violations (e.g. auto-assigned weekend) are surfaced by
  the **flag filter on the response list** (roadmap 2.2), not a separate page. With
  `travel_late` retired (§8), that filter is effectively the auto-assigned-weekend queue.
- **Upcoming travel** (`/admin/travel`, roadmap 2.3) — on-roster students traveling now
  through the next three weeks, grouped by week, so the scheduler plans around them. Each
  entry carries a **resolved** checkbox the scheduler ticks once the trip is worked into
  the schedule (also on the per-student page's travel card); this review marker is
  independent of the cutoff-derived `excused` flag. The overview's "Needs attention" panel
  warns about any unresolved trip **starting within two days** (§10b).
- **Schedule-ready email** — **removed (0.99, roadmap 6.1; decided 2026-07-30)**. The
  `/admin/schedule-email` batch send (pick a group, preview the on-roster + submitted +
  marked-scheduled recipients, send once each) could only announce that a schedule
  exists, since the final schedule lives in W2W and Muster holds a recommendation the
  scheduler may have edited away from. The generic `sendEmail` core and
  `submissions.scheduled` stay. Its `scheduleEmailSentAt` column is reused by the
  per-student schedule email below instead of being dropped (1.34).
- **Schedule email (per student, 1.34)** — once a student's schedule is in W2W, the
  scheduler sends the "your schedule is posted" email from the per-student page:
  **Send schedule email…** in the menu beside **Mark scheduled** opens a confirmation
  dialog with a live preview. It never goes out on its own or in bulk. The dialog takes
  the start date (default: the next Sunday after today) and an optional first-shift time
  (suggestable from the current run's weekday rows), and has **Preview** and **Edit**
  tabs: Edit holds a copy of the saved subject and text for this one email, so a
  one-off paragraph (such as a cross-over shift, which a run can't represent) is typed
  there and the saved template is untouched. The server validates and renders the
  edited copy the same way as the saved one. The student's **current-run shifts**
  are available as `schedule_table` (two columns, Day and Shift times, one row per day
  with overlapping shifts merged) and `schedule_list` (one line per day); weekend
  shifts carry their rotation letter (A, B, or E for every weekend) with no
  explanation, and nothing carries a date. They are shown in the dialog preview, so each send is the
  scheduler confirming those shifts for that student. The template is **Liquid**
  (`liquidjs`, no file access, strict variables, `outputEscape` so every value is
  HTML-escaped, checked on save) and may use `<b> <i> <u> <mark>` (plus `<strong>`,
  `<em>`); `sanitize-html` strips any other markup and turns `<mark>` into a background
  color. A **font** can be picked for the body from a fixed list of email-safe stacks
  (default: none, so the mail app decides). It is edited on `/admin/email-settings` with
  a variables key and preview, along with the **cc
  email** (default `gdec_h-o@g-groups.wisc.edu`; default-on per send; always the
  reply-to), the sender name and local part (the domain stays EMAIL_FROM's verified
  one), and **Mark the student scheduled when you send it** (default on). A send that
  actually goes out stamps `scheduleEmailSentAt`, shown in Student details once set (one
  only logged, with no email service, records nothing; test accounts are refused). Outside production,
  `sendEmail` only delivers to `EMAIL_TEST_RECIPIENTS`. See
  `docs/scheduler-automation.md`.
- **Non-response tracking** — roster − responders (with gaps noted for off-roster
  students); every name links straight to that student's page.
- **Config** — **positions & shift blocks on `/admin/positions`** (roadmap 3.3):
  add/edit/deactivate positions (min hours/days, weekend-exempt), lay out block times
  per day-type with a live derived open/close preview and warnings (empty weekend set,
  unreachable min hours), alias mode for consolidations, and ghost-title resolution
  (create a position or map the title to an existing one). Lifecycle guards: referenced
  positions/blocks deactivate rather than delete; Shift Lead can never be deleted or
  aliased (the §18a close-claims gating keys on its id). Form windows on
  `/admin/groups` (§13).

---

## 5. Scheduling Policies (rules engine)

Encoded as configurable, per-position parameters. **Hard** = blocks submission;
**Soft** = allowed but flagged.

| # | Policy | Type | Parameters |
|---|---|---|---|
| 1 | Shifts cannot conflict with course schedule | (manual review for now — see §12) | course evidence required |
| 2 | Selection must be able to reach **min hours** | **Hard** | covered hours of selected shifts (union per day; overlaps counted once) ≥ min (10h; SL 15h), cycle-averaged |
| 3 | **Max hours** = scheduler-side cap, **not** an entry constraint | context at entry, **hard at generation** since v1.15 | 30h domestic / 20h international; students may select **more** than their cap as preferences — over-selection is allowed; the cap is applied only when the schedule is written. Since 1.15 the engine treats it as a hard ceiling on the cycle-averaged week and refuses any placement or relocation past it, rather than merely clamping the target it aims for. Manual edits still only **warn**, and the read-time over-max flag keeps whoever the scheduler pushes over it visible; the labor validator deliberately does not check it, since it is policy and not law (`docs/schedule-generation-plan.md` §3.6) |
| 4 | Honor shift preferences when availability allows | informational | — |
| 5 | Must work a weekend shift; A/B rotation, cycle-averaged hours | **Soft** | missing → auto-assign + flag. **Barista exempt** (weekday-only) |
| 6 | Must work at least one **open OR one close** | **Hard** | ≥1 opening or ≥1 closing block selected |
| 7 | Shifts must span ≥2 days (≥3 for Shift Lead) | **Hard** | min distinct days available to satisfy |
| 8 | Travel excused only if submitted **before the cutoff** (default 9/1, admin-configurable; all positions) | rule | entries on/after the cutoff are **refused** by default — the form stops accepting them; the admin's accept-late toggle stores them late/unexcused instead (§7b) |
| 9 | Excuse around course schedules **and mandatory extracurriculars** | informational | evidence pages (§7b); manual review |
| 10 | **Desired hours** must be stated and reach the position floor | **Hard** | `desiredHours` entered + finite + ≥ position `minHours` (v0.34; §7). The 20/30h cap is still not applied at entry — see #3 |
| 11 | **Labor rules** on the written schedule (v1.15) | **scheduler-side**, like #3 | Six rules the generator enforces and an independent validator re-checks at read time, evaluated on the canonical fortnight of §7. Never an entry constraint: a student may select anything, and these bind only when the schedule is written. **Hard:** merged day span ≤ `dayCapHours` (default 8); ≤ 40h per W2W week (payroll law, a constant in `domain/scheduling/labor.ts`, deliberately not a knob); longest cyclic run of working days ≤ `maxConsecutiveDays` (default 5); days per W2W week ≤ `maxDaysPerWeek` (default 6); rest from one day's close to the next day's open ≥ `minRestHours` (default 8, the clopen floor); one contiguous span per worked day (no split shifts, though staggered handoff doubles merge and stay legal). **Soft**, relaxed one at a time by the engine's ladder and flagged rather than blocked: days per week ≤ `preferredDaysPerWeek` (default 5), rest ≥ `preferredRestHours` (default 10). Knobs live in `schedule_params` (§9) and are snapshotted per run. Design in `docs/generator-constraints-fairness-plan.md`, behavior in `docs/schedule-generation-plan.md` §3.6 |

> Notes: **Selection = preferences, not a proposed schedule.** Students may mark as
> many shifts as they want; the two hours hard-blocks are #2 (min reachable via the
> covered union of selected shifts) and #10 (the number they ask for). #5 soft for v1
> (auto-pick + flag); Barista exempt. #2/#6/#7/#10 hard at entry. #8 travel cutoff = **default 9/1, admin-configurable, all
> positions**; on/after it, new travel is refused outright unless the admin's
> accept-late toggle is on (then stored late/unexcused).

---

## 6. Positions & Shift Blocks (data-driven config)

### 6.1 Position taxonomy
Six **selectable availability positions** (the unit a student picks; a block set
attaches to each). Editable config so they can be merged further later.

| Muster position | Notes |
|---|---|
| Shift Lead (SL) | min 15h, ≥3 days |
| Culinary Assistant (CA) | |
| Barista | **weekday only — no weekend shifts; exempt from the weekend rule** (§5) |
| Cashier | **Market Cash + Flamingo Cash** — one position, two venues; blocks shown **merged** |
| Dishwasher | |
| Stocker | **Dock Stocker + Stocker** — one position; blocks shown **merged** |

> **Venue** (Market vs. Flamingo cash; dock vs. floor stocker) is **not** modeled in
> Muster's preference grid — students give one merged "Cashier"/"Stocker" availability,
> and venue assignment happens scheduler-side in W2W.

> **Return date (built — v1.13):** each position carries an admin-editable return-to-work
> date (`/admin/positions`), shown on `/travel`. Unset means no return-date card at all
> for students in that position, rather than a guessed date.

> **Consolidation (built — roadmap 3.3):** positions and block sets are admin-editable
> data on **`/admin/positions`**. The PCPL roster stays the source of truth for who
> holds which position; consolidations happen via **alias mode**: marking position A an
> alias of B (`mergedIntoId`) migrates A's students and their selections to B (the
> carry-over rule below) and future imports resolve A's titles to B. Writes are
> canonicalized — no student or selection ever references an alias. **Carry-over rule:**
> on any position change (roster promotion, alias switch, ghost resolution), selections
> whose block times match a target block exactly (same day-type, identical start/end)
> are kept and re-pointed; the rest are dropped; the submission is revalidated and
> flagged (`position_change`, plus `revalidation_failed` when it no longer passes —
> §9). A PCPL title with no mapping is a **ghost**: the student keeps `positionId:
> null` (form locked), and the title surfaces on `/admin/roster` and `/admin/positions`
> for resolution (create a position or map the title to an existing one). Shift Lead is
> protected: never deletable or aliasable (§18a keys on its id). The supervisor titles
> (`ADMIN_TITLES`) stay code-side, so admin classification can't be edited away.

### 6.2 Shift-block model
- Blocks are **named time ranges**, defined **per position** and **per day-type**.
- `weekend` template = the "Sunday" layout, **applies to Saturday + Sunday**.
- `weekday` template = the "Monday" layout, **applies to Monday–Friday**.
- Blocks **overlap/stagger** → the selection UI is a **per-block checklist**, not a
  15-minute time grid.
- **Open/close are derived:** earliest-starting block of a day-type = opening;
  latest-ending = closing.
- **Block sets differ by day-type**, and a position may have **no weekend set**
  (Barista is weekday-only). Open/close are derived **per position per day-type**.
- **High-demand indicator (§7):** **computed** from live selection counts (roadmap 2.5),
  not an admin-set flag; the selection UI marks each most-picked **(block × day) cell**
  (per day) with a red mark plus a short steering hint, advisory only. (The old
  `shift_blocks.high_demand` column was retired.)

### 6.2a Block lifecycle & orphaned picks
Selections reference a block **by id**, so what an admin does to a block decides what
happens to every pick already on it. The two edits differ on purpose:

- **Changing a block's times** keeps the picks. The row is updated in place, so the
  students who chose it now offer the **new** hours. The editor confirms this before
  saving, and the save re-runs every affected student's checks, so anyone the new hours
  drop under their floor surfaces as `revalidation_failed` instead of changing silently.
- **Removing a block** that has picks (the students' own or an internal copy's, §10a)
  **retires** it rather than deleting it: `shift_blocks.retired_at` is stamped and the
  row survives, purely so those picks keep a time to display. A block nothing references
  is still deleted outright. Retiring is reversible ("Put back").

Every live read filters retired blocks out, so a retired block is **gone** from the
student grid, the rules engine, capacity, coverage, high-demand, the export, and the
generator. The picks left behind are **orphaned**: dead data that counts toward nothing.

Orphans are **admin-only**. Students never see one and so can never clear one; a student
save preserves them untouched. The admin sees each orphaned shift as its own disabled,
struck-through row on the per-student grid (§10a) showing the hours originally picked —
cells that were never picked can't be selected, and a picked cell is clickable **only**
to clear it, which removes it from the student's rows and the internal copy alike. The
submission carries an `orphaned_selection` flag ("Shift removed") naming the dead shifts,
which raises a **danger** alert on the overview and a red pill on the response list.

A position with **no live blocks at all** (a ghost resolution creates one before its
shifts exist) is *not* treated as orphaning everything: the carry-over is still pending,
and calling every row dead would invite an admin to delete a whole real availability.
Adding that position's first block runs the deferred carry-over instead.

### 6.3 Canonical block table
**Initial** per-position blocks (provided 2026-06) — this is the seed fixture
(`config/positions.ts`), inserted only into an empty database; once seeded, the DB is
authoritative and admins edit blocks on `/admin/positions` (roadmap 3.3). **Open** =
earliest-starting block of the day-type; **Close** = latest-ending block. Notation:
`a`=am, `p`=pm.

**Culinary Assistant**
| Weekday | Weekend |
|---|---|
| 6:30a–10:15a · **open** | 8:30a–11a · **open** |
| 10a–12:45p | 10:30a–2:15p |
| 12:30p–2:30p | 2p–5p |
| 2:15p–5p | 4:45p–8p |
| 4:45p–8p | 7:45p–11:30p · **close** |
| 7:45p–11:30p · **close** | — |

**Barista** *(weekday only)*
| Weekday | Weekend |
|---|---|
| 6:15a–10a · **open** | *(none)* |
| 9:45a–12:45p | |
| 12:30p–2:45p | |
| 2:30p–5p · **close** | |

**Cashier** *(Market Cash + Flamingo Cash, merged)*
| Weekday | Weekend |
|---|---|
| 6:45a–10a · **open** | 8:45a–12:30p · **open** |
| 9:45a–12:45p | 9:45a–12:45p |
| 10:45a–12:45p | 10:45a–12:45p |
| 12:30p–2:30p | 12:30p–2:30p |
| 2:30p–5:15p | 2:30p–5:15p |
| 5p–8:30p | 5p–8:30p |
| 8p–11:30p · **close** | 8p–11:30p · **close** |

**Dishwasher**
| Weekday | Weekend |
|---|---|
| 7a–10:15a · **open** | 8:30a–11a · **open** |
| 10a–12:45p | 10:30a–2:15p |
| 12:30p–2:30p | 2p–5p |
| 2p–5p | 4:45p–8p |
| 4:30p–8p | 7:45p–11:30p · **close** |
| 7:45p–11:30p · **close** | — |

**Shift Lead**
| Weekday | Weekend |
|---|---|
| 6a–9:30a · **open** | 8a–12p · **open** |
| 7a–11:30a | 11a–3p |
| 10a–12:45p | 2p–6p |
| 10a–2p | 5p–10p |
| 12:30p–3p | 6p–11:30p · **close** |
| 2p–5p | — |
| 3:30p–7p | — |
| 5p–10p | — |
| 7p–11:30p · **close** | — |

**Stocker** *(Dock Stocker + Stocker, merged)*
| Weekday | Weekend |
|---|---|
| 8:30a–10:15a · **open** | 8:30a–11a · **open** |
| 10a–12:45p | 10:30a–2:15p |
| 12:30p–2:30p | 2p–5p |
| 2:15p–5p | 4:45p–8p |
| 4:45p–8p | 7:45p–11:30p · **close** |
| 7:45p–11:30p · **close** | — |

> **Weekend = Saturday + Sat/Sun template; Weekday = Mon–Fri.** The open/close
> requirement (policy #6) is satisfied by selecting the open **or** close block of
> the relevant day-type. Barista has no weekend block because it is **weekend-exempt**
> (§5 #5): the weekend requirement never applies to it, so the empty weekend column is
> the config saying so, not a gap.

---

## 7. Availability & Preference Model

- **Selection:** binary **yes/no** per (shift block × day). No tiers, no half-shifts.
- **Weekend:** student is *told* they'll be placed on an A/B rotation; **does not**
  choose A vs B. Optional **every-weekend opt-in** (same shift both weekends) which
  permits requesting fewer weekday shifts.
- **Selection = preferences, not a schedule:** students mark every shift they'd be
  willing to work; selecting **more than** their hour cap is allowed and expected.
- **Feasibility engine:** the only hard hours check is the **minimum** — the hours the
  selected blocks **cover** (union per day; cycle-averaged) must reach the position floor.
  Shifts assign into designated blocks and an overlapping shift **extends** the block:
  overlapping/contiguous shifts merge into one continuous span and the shared time is
  counted **once** (no double-count), so two adjacent shifts credit their full combined
  length. The cap (20/30) is **not** enforced here; it's scheduler-side context
  (§10). A required **`desiredHours`** field helps the scheduler aim within the cap;
  it must be **≥ the position's minimum hours** (hard check `desired_hours`,
  `checkDesiredHours` in the rules engine) but is never capped at the top end.
- **High-demand indicator (red mark):** a small **red mark** renders on each high-demand
  **(block × day) cell** (per day, not on the whole block row) in the selection grid,
  with a short **steering hint** ("a lot of students picked that shift; choosing less
  busy ones can help you get the hours you want"). The underlying counts and ranking stay
  hidden (avoid gaming). Purely **advisory** — the student can still select them;
  selection isn't blocked. **Computed** (roadmap 2.5): a (block × day) cell is flagged
  when it clears two floors and ranks near the top of its day-type. Floors: it has at
  least its block's **target staffing** (`desiredCapacity`) in takers, and at least an
  **absolute minimum** (`DEMAND_MIN_CELL_COUNT`, 3) so a thin cohort or a tiny target
  can't flag a shift off one or two picks. Ranking: among the cells that clear both
  floors, the **busiest ~25%** (`DEMAND_TOP_SHARE`) of each **day-type** (weekday vs
  weekend, so weekend shifts aren't buried) by **contention** (takers ÷ target, not raw
  popularity: a shift that needs 2 people when 6 want it is harder to get than one that
  needs 6 and 6 want it); cells tied at the cutoff are all included. There is **no
  cohort-size floor**, so a small position (e.g. ~34 Shift Leads) shows a signal instead
  of waiting for a large number of submissions, and the mark never steers students off
  an **under-staffed** cell (below its target), only off ones that already have enough
  people. Supersedes the old admin-set flag (the
  `shift_blocks.high_demand` column was dropped). Pure model: `domain/demand.ts`
  (`DEMAND_TOP_SHARE`, `DEMAND_MIN_CELL_COUNT`); computed at grid load in
  `availability/data.ts` (`loadHighDemandCells`, which also loads each block's target).
  A graded-intensity view, if ever wanted, stays admin-side. **Admin-switchable (1.25):**
  a toggle on `/admin/groups` (`high_demand_marks`, on by default,
  `getHighDemandMarksEnabled` in `lib/settings.ts`) decides whether students see the
  marks at all; off, the student grid loads no demand set, so the bars and their legend
  drop out. The admin grids are unaffected either way, since the same signal is
  scheduler context there rather than a nudge.
- **Weekend Sun/Sat separation:** the weekend grids render **Sun then Sat**, because
  the scheduling week **starts on Sunday**: Sunday opens the week and Saturday closes
  it, so the two days sit at **opposite ends of the week** (a Sun + Sat pick is two
  separate week-edge days, not a continuous block). Column order follows
  `WEEKEND_DAYS` (`domain/types.ts`), the single source for weekend column order;
  `ALL_DAYS` is the matching Sunday-start week (Sun, Mon..Fri, Sat) used for day
  pickers and export ordering. Both weekend grids additionally draw a **wider gap plus
  a thin vertical rule between the two columns** — the student selection grid
  (`AvailabilityForm` `Grid`) and the admin per-student grid (§10a
  `PrefGridCalculator`, which absorbed the old `PrefTable`) — so the non-adjacency is
  evident at a glance. Expressed in each grid's own styling
  convention: the student grid takes an `sf-grid--weekend` table variant whose
  column rules sit with the other grid classes in `student.css` (positional
  selectors, so they follow the column order), the admin grid a per-column class
  (`weekSplitClass` gives `ad-gr-sun` / `ad-gr-sat`, styled in `admin-grid.css`); both
  amount to extra padding on the Sun side plus a left border on the Sat column, in
  that grid's border colour.
  No copy, no model change, and the weekday grid is untouched. (Roadmap 1.8.)

### 7a. The canonical fortnight calendar (v1.15, authoritative)

Until v1.15 this repo never pinned **which Saturday pairs with which Sunday**.
`domain/types.ts` treated Sun and Sat as opposite week-edge days for the pick
grid, and `domain/capacity.ts` spoke of a contiguous "on-weekend", but no
document said how the two W2W weeks line up against the A/B rotation. The labor
rules needed that answer to exist, so the overhaul settled it. **This is now the
authoritative reading**, and `domain/scheduling/labor.ts`'s header comment is its
implementation and proof:

```
Fortnight indices 0..13 = [Sun₁, Mon₁..Fri₁, Sat₁, Sun₂, Mon₂..Fri₂, Sat₂].
W2W week 1 = 0..6, week 2 = 7..13. Index 13 is cyclically adjacent to index 0.
Rotation A's on-weekend is the contiguous pair (Sat₁ = 6, Sun₂ = 7).
Rotation B's on-weekend is the contiguous pair (Sat₂ = 13, Sun₁ = 0).
Weekday rows occupy both halves (d and d + 7). "Every" rows occupy all four
weekend slots. Weekday-only students degenerate to a 7-day-periodic pattern.
```

Four consequences, none of them obvious, all of them load-bearing:

- A calendar weekend **straddles** the W2W Sun-to-Sat boundary: Saturday ends one
  W2W week and Sunday starts the next. So an A/B student structurally tops out at
  **6 days per W2W week**; only an "every" student can reach 7.
- The longest possible run for an A/B student is **12 consecutive days**
  (Mon₁ through Fri₁, Sat₁, Sun₂, Mon₂ through Fri₂), not 7, because weekday rows
  repeat in both halves. An "every" student can occupy all 14. This is why the
  consecutive-days rule (§5 #11) is the one that bites dense availabilities.
- **Rotation is symmetric.** The "b" slot table is the "a" table rotated by +7
  mod 14, and every labor rule is invariant under that rotation (cyclic runs and
  cyclically adjacent rest pairs rotate whole; per-half totals just swap between
  two halves checked against identical limits). So an A verdict and a B verdict
  agree for **every** availability, and a student whose rotation is not chosen yet
  is evaluated canonically as "a" without prejudging the ledger's cohort balance.
- A student **can clopen against their own on-weekend**: Sat close into Sun open
  is an adjacent pair inside the on-weekend, and Sun close into Mon open wraps
  into the weekday template.

Nothing student-facing changed. The pick grid still renders Sun then Sat as
opposite week edges (above), which this model agrees with: those two columns
really do sit at opposite ends of a W2W week.

### 7b. Evidence & excusal pages
All three upload through the **`drive.file` relay** (§12); the app stores only Drive
`fileId`s, never image bytes. All are **advisory input for manual review** by the
scheduler (not auto-parsed).

- **Course schedule (required):** screenshot/PDF upload. Source of truth for the
  no-conflict rule (#1); students are not trusted to self-transcribe times.
- **Extracurriculars (optional page):** evidence upload(s) + a free-text details box,
  **at most 10 files** (`MAX_EXTRACURRICULAR_FILES`). Helper text states that shifts are
  scheduled around course schedules **and mandatory extracurriculars**. Only *mandatory*
  activities are excused; the scheduler judges from the evidence + notes.
- **Travel excusal (repeatable entries):** each entry = a **mandatory** proof-of-travel
  upload + an **inclusive start–end date range** (+ optional note). Multiple entries
  allowed, **at most 20** (`MAX_TRAVEL_REQUESTS`). **Policy #8:** only travel submitted **before the cutoff** (default 9/1,
  admin-configurable; same cutoff for all positions) is excused. What happens on/after
  the cutoff is the **admin-set late policy** (the "Accept late travel" toggle beside the
  cutoff on the Semester page, `/admin/terms`, stored on the term, read via
  `getLateTravelPolicy` in `lib/settings.ts`). Off (the default, decided 2026-07-09): the step **refuses new
  entries** and locks existing ones, so every stored entry is excused by construction.
  On (`"accept-and-flag"`): the step keeps accepting entries (removal stays open with
  them), but they are stored `excused: false` and render red "not excused (late)"
  badges with a red outline (student list, upcoming-travel list, per-student card);
  submit raises the `travel_late` flag. The pure seam is
  `decideTravelSubmission`/`LATE_TRAVEL_POLICY` in `domain/travel.ts`.
  **Travel past the form's close (1.65):** a second per-term toggle on the Semester
  page, "Keep travel open after the form closes" (`terms.travel_after_close`, default
  off), keeps the travel step alone editable after a student's group window closes,
  until the cutoff, but only when the cutoff is after that group's close. The rest of
  the form stays closed, and the post-submit lock still applies. Pure seam:
  `travelOpenPastClose` in `domain/window.ts`.

**Admin entry on a student's behalf (§10).** Travel entries and extracurriculars can also
be added by an admin from the per-student response page (an *Add* link in each card
header). Same actions, same relay, same caps; only the gate differs: the admin is the
scheduler, so the student's form window doesn't bind them and the travel cutoff doesn't
refuse them — an admin adding a travel entry *is* the excusal decision, so the entry is
stored `excused: true`. This covers what a student hands over in person or after their
window closes.

**Proof is optional on that path (1.26).** A student is still required to upload one; the
admin form is not, and an entry added without a file stores `proofFileId: null` and relays
nothing. The same decision that already exempts an admin from the window and the cutoff
exempts them from the proof: the scheduler was told about the trip, and forcing a
placeholder image into Drive to record it served nobody. Everything downstream reads the
column as nullable rather than through an empty-string stand-in, so the CSV and Sheet
travel cells simply omit the Drive link and the per-student and student-facing cards show
a plain "No proof" in place of the thumbnail.

**Date entry (1.26).** Both travel forms share one control (`TravelDateRange`): Start
defaults to the viewer's local today, read after mount so an evening entry does not land
on tomorrow via the server's clock, and End follows Start whenever it is empty or would
fall before it. An End the user set is never overridden, and server-side validation stays
the authority on the range.

**Upload limits (all three pages).** Each proof file is **≤ 15 MB**
(`MAX_EVIDENCE_BYTES`, `drive/upload-validation.ts`); images and PDFs only. The Next
server-action body cap is **20 MB** (`next.config.ts`), which has to clear both the
proof cap and the 10 MB roster workbook (§4.2). The per-page counts are above; change
requests carry their own ≤ 3 files (§9).

---

## 8. Entry-time Validation

| Rule | Type | Behavior |
|---|---|---|
| Covered hours of selected shifts (union per day; cycle avg) ≥ min hours | **Hard** | block submit; prompt to select more shifts |
| Desired hours entered and ≥ min hours (§5 #10) | **Hard** | block submit; the field is required, not a hint |
| Max hours (20/30) | *not checked at entry* | over-selection allowed; cap applied scheduler-side (§5 #3, §10) — first actually enforced by the generator (§17) |
| ≥1 opening **or** ≥1 closing block selected | **Hard** | block submit |
| Available across ≥2 days (≥3 for Shift Lead) | **Hard** | block submit |
| A weekend shift selected (**Barista exempt**) | **Soft** | auto-assign a weekend shift + raise Flag; show *"I randomly chose this shift for you."* |
| Travel entry created on/after the cutoff | **Refused** (default) | the travel step stops accepting entries (server + UI); with the admin's accept-late toggle on it accepts them as late/unexcused instead (§7b) |

> **Cycle-averaging (decided):** weekday blocks count every week; **both** weekend
> days are summed and then weighted ×0.5 under A/B (×1.0 with the every-weekend
> opt-in). Implemented in `src/lib/domain/capacity.ts`.

---

## 9. Data Model (entities — draft)

Minimal-by-default. **Do not ingest** Campus ID, phone, or onboarding-tracking
columns from the roster.

**Terms (1.48).** The app runs in one **term** (a semester) at a time, and the data
below is split by it. `submissions`, `close_slots`, `schedule_runs`, `shift_plans`,
`change_requests`, `groups`, `term_members`, `positions`, `shift_blocks`,
`roster_title_mappings`, `w2w_position_map` and `roster_imports` each carry a `termId`.
Everything hanging off a submission (picks, the internal copy, proofs, travel, flags)
is scoped through it, close claims through their slot, and run and plan rows through
their run and plan. **`students` is the person** (email, name, international, hire
date, last seen); **`term_members` is their place in one term** (1.51): the position
they hold in it, whether they are on its roster, the tracker title they were imported
under, and their form-window group. Someone with no row in a term is not part of it.
Students only ever see the current term. Admins will be able to select and edit an
earlier one (`docs/semester-domains-plan.md` §2.9, not built yet).
Design and phases: `docs/semester-domains-plan.md`.

- **Term**: `id` (a slug fixed at creation, so a rename never moves rows; the first is
  `2026-fall`), `name` (unique), `startsOn` (also the late-start threshold for a
  position with no return date), `endsOn` (with `startsOn`, the default close inventory
  range), `travelCutoff` (§8; defaults to midnight Central the day before `startsOn`),
  `lateTravelAccept: bool` (§8), `newHireCutoff` (hired on or after it counts as new,
  §13; `2026-06-01` for fall), `scheduleNote` (the exit page's sentence about when to
  expect a schedule), `systemMessage` (shown at the top of `/me`; empty means none),
  `systemMessageTone` (`info` | `success` | `warning` | `danger`, the card's colour),
  `rosterConfig?` (JSON: how this term's tracker is read, see
  RosterImport), `activatedAt?`, `createdAt`, `createdBy?`.
  The current term is the `current_term_id` row in `app_settings`. A missing pointer
  fails closed: every page errors instead of reading every term.
- **Student**: the person only. `email` (PK and lookup key; must equal the Google
  sign-in email), `displayName`, `international` (from roster or self-report), `hiredOn?`
  (date, from People Coming; drives the welcome-back greeting, §4.1, roadmap 2.1),
  `lastSeenAt?`. Their position, roster flag, tracker title and group are per term, on
  **GroupMember** (the `term_members` table). The old `positionId`, `rosterTitle`,
  `onRoster`, `groupId` and `groupAssignedAuto` columns were dropped in 1.57.
- **Position**: `id`, `termId`, `name` (unique within its term), `minHours`, `minDays`,
  `weekendExempt: bool` (Barista), `picksCloses: bool` (holders pick weekend closes,
  §18a; this flag is what "Shift Lead" means to the code, so no id carries meaning),
  `active` (inactive = hidden from pickers/new assignment; still resolves for existing
  data), `mergedIntoId?` (alias mode — §6.1: writes are canonicalized so no student or
  selection ever references an alias).
- **RosterTitleMapping**: (`termId`, `title`) PK, `title` a normalized PCPL title →
  `positionId`. The
  importer's title map, seeded once from the code fixture
  (`roster/position-mapping.ts`); ghost resolution on `/admin/positions` inserts rows,
  so new roster titles never require a code change.
- **ShiftBlock**: `id`, `termId` (its position's), `positionId`, `dayType`
  (`weekday`|`weekend`), `start`,
  `end`, `desiredCapacity?` (admin-set target headcount per day the block runs; null =
  no target; feeds the coverage view and, later, the generator — roadmap 5.1).
  Open/close derived; high-demand is **computed** from selections (§7, roadmap
  2.5), no longer a stored column.
- **Submission**: `id`, `studentEmail`, `termId` (**one per student per term**:
  unique on the pair), `submittedAt`, `confirmedAt?` (the engagement
  signal: stamped **only** when the student clicks "Yes, that's me" on `/me`, since an
  admin can create the row before the student ever signs in; §13.1),
  `everyWeekendOptIn: bool`,
  - **The two timestamps** (both shown in the §10a header): `submittedAt` is
    **write-once** — the instant of the **first** submit, so re-submitting after an edit
    never moves it (null until they submit; a draft has no submit time, and every
    submitted row has one). `updatedAt` is **when the student last changed their own
    answers**, and only student-side writes move it: their availability save, finalize,
    their evidence uploads/removals, and their `/me` confirm. **Admin writes never touch
    it** — scheduler notes, the scheduled mark, and anything
    saved on the student's behalf (§10a) all leave it where the student left it, so it
    can never imply a student came back to a form they haven't. The column is therefore
    **not** `ON UPDATE CURRENT_TIMESTAMP`; every student-side write sets it explicitly.
  `courseScheduleFileId?` (Drive `fileId` via `drive.file` relay — §12),
  `extracurricularFileIds?` (Drive `fileId`s), `extracurricularNotes?`,
  `desiredHours?`, `studentNotes?`, `scheduled: bool` + `schedulerNotes?` (admin-side —
  §10a), `scheduleEmailSentAt?` (when an admin last sent the per-student schedule email,
  1.34; the column dates from the removed batch email and was reused, not dropped), `status` (`draft`|`submitted`),
  `submittedVia` (`muster`|`google_form`, 1.46: `google_form` marks a Google Form response
  an admin pasted in, `docs/form-paste.md`; its `submittedAt` is the form's timestamp). *No image bytes stored in-app.*
- **ShiftSelection**: `submissionId`, `shiftBlockId`, `day`, `available: bool`.
  **The student's own record, and only theirs** (1.07): admin edits never write this
  table, so what the student submitted is always preserved verbatim.
- **InternalAvailability** (1.07 — the admin's working copy, §10a): `submissionId`
  (PK, cascades with the submission), `everyWeekendOptIn` (internal rotation
  override), `editedBy` (admin email), `editedAt`. The row's existence is the
  "an internal copy exists" switch: scheduling surfaces (the generator first of
  all) read the internal copy when present and the student's own rows otherwise;
  student-facing surfaces never read it. Dropped whole by the revert action.
- **InternalSelection** (1.07): `submissionId` (FK → InternalAvailability, cascade),
  `shiftBlockId`, `day`, `autoAssigned` (always false — the copy is saved
  **literally**, no weekend auto-assign ever runs on it; an admin leaving the
  weekend empty means no weekend shift, weekend-exempt in effect). Same shape as
  ShiftSelection so the position-change carry-over and the shared cell writer
  serve both tables.
- **TravelRequest** (repeatable per submission — §7b): `id`, `submissionId`,
  `proofFileId` (Drive relay; **required of students, nullable since 1.26** so an admin
  can record a trip they were told about in person — §7b), `startDate`, `endDate` (**inclusive**),
  `note?`, `createdAt`, `excused: bool` (always true under the default "refuse" late
  policy; false = late, stored when the admin's accept-late toggle is on — §7b),
  `resolved: bool` (admin review marker — §10a).
- **Flag**: `submissionId`, `type` (`auto_assigned_weekend`, `travel_late`,
  `position_change`, `revalidation_failed`, `student_changed_after_internal_edit`,
  `orphaned_selection`),
  `detail`. `position_change` is written on
  any position modification of a student holding a submission (import, admin edit, alias
  switch, ghost resolution; detail carries old/new position, picks moved, picks left
  behind, and shifts removed) and clears on
  admin dismiss or the student's next save; `revalidation_failed` is owned by the
  generic revalidation seam (`positions/apply-change.ts`) — written whenever a re-run
  of `validateAvailability` fails against the **effective** availability (1.29: the
  internal copy when one exists, the student's own rows otherwise, since the effective
  layer is the one that gets scheduled; 1.63: a Google Form response with no
  availability on file is judged on desired hours only), deleted the moment a validation run passes,
  never manually dismissed. It is re-synced on an internal save, an internal revert, and
  a student save alike. `student_changed_after_internal_edit` (1.07) is raised by every
  student save/finalize while an internal copy exists (drafts included) and cleared
  when the admin re-saves or reverts the internal copy — the reconcile signal that the
  ground truth moved under the scheduler's adjustments. `orphaned_selection` (1.10) is
  owned by the orphan seam (`positions/orphans.ts`) — written whenever a submission holds
  a pick on a shift that is no longer in the student's live block set (§6.2a), deleted
  the moment the last one is cleared, never manually dismissed. It survives a student
  save, because a student can neither see nor clear an orphaned pick. Two causes, one
  flag: the admin retired the block, or a position change left the pick on the position
  the student used to hold (1.29). The grid row says which; the flag copy stays neutral,
  since only the first of the two is really "gone".
- **PositionChange** (1.29 — the permanent record of a student's moves): `studentEmail`,
  `fromPositionId?`/`toPositionId?` with `fromPositionName?`/`toPositionName?` snapshotted
  beside them, `changedAt`, `changedBy?` (the admin, or whoever ran the import),
  `source` (`roster_import` | `admin` | `alias` | `ghost_resolution`). Keyed by **email,
  not submission**, because a position belongs to the person and outlives any one
  response (a deleted-and-recreated submission must not erase the fact that they moved),
  and it **accumulates** rather than replacing, unlike the `position_change` flag beside
  it. The position ids carry **no foreign key** and the names are stored alongside them
  on purpose: a position can be renamed or deleted later and the history still has to
  read "Dishwasher to Culinary Assistant", and an FK would add a fifth way for a
  position delete to refuse (see the FK register in `docs/architecture.md`).
- **Group** (form-window owner — §13; supersedes the old per-position `FormWindow`):
  `id`, `termId`, `name` (unique within its term), `kind?` (`default` | `test`: the two
  groups every term is given; null for one an admin made. The test-accounts group is
  found by this, never by its id), `opensAt?`, `closesAt?` (both null = unconfigured →
  locked),
  `isDefault: bool` (exactly one; seeded as "New Student", re-pointable by the admin —
  the flag holder can't be deleted), `lockAfterSubmit: bool` (the optional third access
  gate — §13 #3: once on, a submitted member can no longer edit even inside an open
  window). Students join through **GroupMember**. (The
  **travel-excusal cutoff** is separate global config in `app_settings` — default 9/1,
  admin-set — not window-derived.)
- **GroupMember** (1.48; the `term_members` table since 1.51): (`termId`,
  `studentEmail`) PK, `positionId?` (from roster), `onRoster: bool`, `rosterTitle?`
  (raw PCPL position title, stored at import; surfaces "ghost" titles that map to no
  position, §6.1), `groupId?`, `assignedAuto: bool`. A person's place in one term.
  No row, or a row with no group, means no form access, so a new term starts with
  every form closed. `assignedAuto` is the sticky
  marker (set by the default-assignment sweep / `placeNewMembers`, cleared by a manual
  assignment): taking a swept student out keeps their row with a null group, so the
  sweep does not put them straight back. `lib/terms/members.ts` writes the roster
  place and `lib/groups/membership.ts` the group.
- **AdminUser**: `email`, allowlist.
- **AdminGoogleGrant**: `drive.file` refresh token (encrypted) for the image relay
  (§12) — admin-only; one row.
- **RosterImport**: `id`, `termId`, `importedAt`, `rowCount`, `importedBy`, `skippedNonWisc`
  (rows dropped for a non-`wisc.edu` email — neither auth path accepts one, so the admin
  hub flags them rather than losing a real worker silently; §4.2, 0.91). **How the
  tracker is read is the term's own** (`Term.rosterConfig`, 1.48): the sheets tried
  (default `Gordon`, then `People Coming`), the leavers sheet (`People Leaving`), the
  titles that mean admin, the excluded titles, and (1.49) the header names of the
  Name, Email, Title, International and Start Date columns. Each field falls back to
  its built-in default on its own; a blank column name means the built-in header
  matching. All of it is edited on `/admin/roster`. Excluded titles also fall back to the pre-term
  `excluded_roster_titles` setting until the term saves a list.
- **AppSetting**: `key` (PK) → `value` (string; JSON where a key needs structure). The
  one global key/value store for admin-set config that isn't per-student or per-group,
  read through named accessors in `lib/settings.ts` (never ad-hoc). Current keys:
  `current_term_id` (which term the app runs in; read through `lib/terms`), the
  Drive/proofs folder id, the responses and SL-closes sheet ids + their last-sync
  stamps, `drive_last_ok_at` / `drive_last_error_at` (integration health — §10b), the
  travel cutoff + `late_travel_accept` (§7b), `excluded_roster_titles` (§4.2),
  `default_group_auto_assign` (§13), the email master switch + change-digest
  enabled/recipients/last-run (§11), and `schedule_params` (the tunable generation
  knobs — §17; since 1.15 also the labor bounds of §5 #11, the repeat-start penalty,
  and the stats-only cross-coverage pool. A stored value missing the newer fields
  backfills them from the coded defaults, and a value that fails cross-field
  validation falls back **wholesale** rather than field by field, because judging a
  run against half-validated knobs produces findings nobody can act on). Rows are
  created on first write, so an unset key means "use the coded
  default", never "broken". The schedule email's template, cc, sender and
  marks-scheduled toggle live under one JSON key, `schedule_email` (1.34).
- **MagicLink** (fallback auth — §11): `id`, `studentEmail` (bound identity),
  `tokenHash`, `requestedAt`, `expiresAt` (**as built: 1 day from issue** — 1.16, up
  from 30 minutes — not the form-window close the original design proposed),
  `redeemedAt?`, `redeemedFrom?`, `revokedAt?`. Issued self-service, or by an admin
  from the per-student page (0.92).
  Redemption establishes the **standard JWT `AppSession`** — the window-scoped session
  cookie stays deferred (§11). Store hash only.
- **ChangeRequest** (schedule change mini-flow — roadmap 3.1, §4.1): `id`,
  `studentEmail`, `day`, `shiftText` (the student's own words), `comment`,
  `permanent: bool` (false = one-time change), `status`
  (`open`|`withdrawn`|`resolved`), `createdAt`, `digestSentAt?` (daily-digest
  idempotency marker). Independent of Submission; cascades with the student.
- **ChangeRequestFile** (optional supporting proof — §4.1): `id`, `changeRequestId`,
  `fileId` (Drive relay, ≤3 per request). Cascades with the request; *no image bytes
  stored in-app*.
- **CloseSlot** (SL weekend closes — §18a): `id`, `date` (unique, YYYY-MM-DD),
  `kind` (`fri`|`sat`), `startMinutes`, `endMinutes`, `capacity`. A real dated
  inventory generated by the admin (semester range + capacity), not templated config.
- **CloseClaim** (§18a): `closeSlotId` + `studentEmail` (composite PK — the
  double-claim guard), `claimedAt`. Cascades on slot or student deletion.
- **CloseRequirement** (§18a, 1.53): `termId` + `studentEmail` (composite PK),
  `required`, `setBy` (null when made automatically), `setAt`. One lead's own number
  of closes for one term. The term's default is `Term.closeRequirement`.
- **ScheduleRun** (recommended schedule — `docs/schedule-generation-plan.md` §2.2):
  `id`, `generatedAt`, `generatedBy` (admin email), `status` (`current`|`superseded`),
  `summaryJson` (the engine's run report), `restoredAt` + `restoredBy` (1.00 — stamped
  when an admin restores the run; also its retention rank). The report grew in 1.15
  with **no schema change at all**, since it is one JSON column: `belowMinHours`,
  `laborRelaxed`, `lateStarts`, and `stats` (the versioned per-run statistics
  snapshot behind the Schedule health section). Every one of those fields is
  **optional**, so runs generated before the overhaul still parse and simply render
  without the new sections. **Append-only:** generating
  writes a new run and flips the old one to superseded (retention 10, ranked by
  restore-or-generate time so a restored run moves to the front of the queue; the
  current run is never pruned), so any generation can be restored and nothing is ever
  erased. **Clearing the schedule uses that same append (1.26):** the Clear schedule
  control on `/admin/schedule` writes an empty `snapshot` run and makes it current, so a
  clear is an ordinary history entry and the schedule it replaced is restorable like any
  other. It optionally clears every `submissions.scheduled` mark in the same transaction,
  since those are the generator's freeze and a frozen student with no rows would be left
  empty by the next run. The report carries an optional `origin` (`cleared` |
  `w2w-plan`), which is how run history labels a run that no engine produced; it is
  optional like every other report field, so older runs still parse. One writer
  (`writeRunAsCurrent`, `lib/schedule/run-write.ts`) performs every "this run becomes
  current" write: generate, clear, and the W2W plan import.
- **ScheduleAssignment** (plan §2.3): `runId` + `studentEmail` + `shiftBlockId` +
  `day` (composite PK), `cohort` (`weekday`|`a`|`b`|`every` — the A/B weekend
  rotation made concrete; every-weekend opt-ins count in both weeks), `source`
  (`engine`|`manual`, 0.99 — engine output vs the admin's per-cell override on
  §10a's grid; frozen students' carried rows keep it across runs). Engine rows are
  always drawn from the student's **effective** selections (1.07: the internal copy
  when one exists, their own otherwise); a manual row may deliberately sit
  outside them and the grid renders the mismatch. Deliberately separate from
  ShiftSelection because preferences (input) and recommendations (output) never
  share a table. Fully cascading — derived, regenerable data.

---

## 10. Admin View / Outputs

- **Student finder:** ✅ for admins, the top bar of every page carries a search box
  (`/` to focus) that filters the on-roster names and emails client-side and jumps
  to the student's page. Students never receive the roster (1.37).
- **Response list:** all submissions, sortable/searchable, **fast prev/next
  navigation** between students and back to the full list (hard requirement). **Group +
  flag filters live in the URL** (roadmap 2.2) so they survive the hop into the
  per-student view; prev/next walks the filtered list, and the per-student name is a
  jump-to dropdown over it. One canonical `listResponses(filters)` backs both the list
  and the neighbor computation. A **show-off-roster switch** (`roster=all`, same URL
  mechanism) reveals retained submissions from off-roster responders (People Leaving,
  test accounts), badged "off roster"; default stays on-roster only. The list is
  **roster-wide** underneath (students LEFT JOIN submissions), and a **submission-state
  select** decides who that surfaces: `status` = `submitted` | `draft` | `missing` |
  `all`, plus the empty default that keeps the dashboard a list of responses (submitted
  and draft, never-started hidden). Choosing `missing` or `all` brings in everyone who
  never started, badged red **"missing"**, submission-only cells empty. The old `all=1`
  link still **parses** as an alias for `status=all` so saved filter links survive, but it
  is never serialized back. The per-student prev/next walk widens the **off-roster** switch
  unconditionally, so whoever is open is always reachable that way; it widens the
  submission state **only when none was chosen**, so a student outside an explicitly
  chosen state gets no arrows, exactly as the review filter already behaves.
  **What a row shows (1.27):** name (with the open-change-request pill and the off-roster
  badge), the student's **group name** or **"no group" in red**, position, submission
  status, **hours as `scheduled/requested`**, flags, the scheduled mark, and last
  activity. The scheduled figure is the current run's cycle-averaged weekly hours for
  that student and appears whenever the run holds shifts for them, independently of the
  **scheduled mark** — which is now a solid green pill rather than a tick, so the column
  reads down at a glance. A **calendar icon beside each name** opens the same current-run
  shift popup the schedule page's shift count opens. Columns are ruled, the row under the
  cursor dims, and the URL filters share **one panel** with the search box above the
  table.
- **Per-student summary:** position, international status + **hour cap (20/30)**,
  selected preferences, **preference capacity** (covered hours their selection
  supports) vs. the floor, days covered, open/close coverage, A/B +
  every-weekend opt-in, flags. (Scheduler picks within [floor, cap] from preferences.)
- **Flags:** soft-requirement violations (e.g. auto-assigned weekend) are surfaced by
  the response-list **flag filter** (roadmap 2.2), not a dedicated page.
- **Non-response tracking:** roster (PC) − responders; rows for off-roster
  responders shown with gaps/missing fields noted. Every name links to that student's
  page, and the buckets key off the same three-way status as the response list
  (submitted / draft / missing; §13.1), so a row an admin created for someone who
  never showed up keeps them on the chase list.
- **Export:** ✅ one comprehensive row per submission, available as an **in-app CSV
  download** and as the **running `Muster Responses` Google Sheet** in the Drive folder
  (§12) — the latter readable by folder members without the app and serving as a
  recovery copy. Both come from the same export matrix. Since 1.27 both are driven from
  the **Responses card on `/admin/drive`** (download, open the sheet, rebuild it, last
  sync), next to the Drive grant they depend on; the response list links across to it.
- **Schedule change requests:** ✅ render on the per-student page (independent of the
  submission, each anchored as `#change-request-<id>`; every row is an outline box,
  resolved ones additionally green-tinted with a check-icon badge) and in the queue at
  `/admin/change-requests` (open requests oldest first, each row showing name **and
  email** plus **permanent/one time**; an off-by-default **Show resolved** toggle mixes
  resolved rows back in, marked the same way; a row deep-links to the anchored request
  on the student's page). Supporting-proof files render **only** on the per-student
  page, small and inline like travel proofs (thumbnail → lightbox); to keep the page
  light, only the newest 3 file-bearing requests get thumbnails and older ones fall
  back to plain proof links. A **resolved checkbox** appears wherever a request is
  shown (withdrawn ones show no control); new requests arrive via the daily digest
  email, whose every line links straight to its request and carries the
  permanent/one-time kind (roadmap 3.1, §4.1).
- **Delete response:** ✅ admins can permanently delete a submission from the response
  list (per-row) or the per-student header. The submission row is removed (cascading its
  selections, flags, extracurricular-file rows, and travel requests), every relayed proof
  file is best-effort moved to the Drive trash (1.42), and the running sheet is
  rebuilt so the row drops out. The **roster record stays** — only the response is gone.
- **Sign-in analytics:** ✅ `/admin/analytics` (in the rail under Tools) reports who on the
  roster has logged in, who has not, and how recently, from a **`students.last_seen_at`**
  stamp written on any authenticated activity (see §11). Login is distinct from a form
  submission: a null stamp means the person has never signed in at all. The surface shows
  the signed-in count and share, a three-stage funnel (never signed in → signed in, no
  submission → submitted), last-active recency buckets, and a copy-emails list of the
  never-signed-in for follow-up. Derivation is pure (`admin/analytics-view.ts`).

### 10a. Per-student view (the primary admin surface)
The view the scheduler works from. It opens for **every student on the roster**, not just
responders: with no submission the cards simply render empty (hour cards, the grid +
hours calculator against the position's own blocks, scheduler notes, empty evidence
cards), so the scheduler can record details for someone who has yet to answer. Notes, the
scheduled mark, and any evidence entered on the student's behalf **create the draft row on
demand**; it stays "missing" everywhere until the student confirms (§13.1). A student
with no position gets a notice instead of the calculator. Layout (see wireframe):
- **Identity header:** name, email, position; **prev/next** nav
  + full-list jump; a **draft** / **missing** badge with the header ringed
  red until the response is submitted; **both timestamps** (§9) side by side in one
  panel — **Submitted** (the first submit, or "not yet") and **Last updated** (the
  student's own last edit) — legible rather than fine print, and kept to two tight lines
  so the bar doesn't grow; a **"mark scheduled ✓" toggle** (mirrors the
  roster's "W2W schedule created" column — track progress across ~400 without leaving
  Muster; since 0.84 it is also the generator's **freeze switch**: a scheduled
  student's recommended assignments carry forward verbatim through every later run,
  while the toggle still never affects response status or non-response tracking,
  which key on `confirmedAt` — §13.1); a **"delete response"** button (confirm → removes the submission + its Drive
  proofs, then returns to the list; the roster record is kept — see §10).
- **Hour summary cards:** hour **cap** (20/30 + intl), **requested** (`desiredHours`),
  **preference capacity** (covered hours) vs. floor, **days covered**.
- **Flags & checks (auto-computed):** min reachable; which **open/close** was selected
  (or "none → auto-assign"); days span; **weekend** (or auto-assigned + which);
  **late travel** (post-9/1); **off-roster** banner if position/intl were self-reported.
  Hidden until the student has started, since against an empty selection every check
  would read as failing.
- **Preferences grid:** the quick-read centerpiece — **separate weekday and weekend
  sub-grids** (different block rows per day-type, §6.2), selected cells filled,
  open/close rows tagged, a **high-demand** red mark on each flagged (block × day) cell,
  any **auto-assigned** weekend cell marked distinctly.
  - **Editable — saves an INTERNAL copy, never the student's answers (1.07):** the
    grid doubles as the hours calculator — the scheduler clicks cells (and the rotation
    pill) to try a schedule and the readout recomputes live. A trial is local until they
    **Save** it (the button joins Reset/Clear once anything differs, and runs Save →
    Saving → Saved). Saving writes the **internal copy** (InternalAvailability +
    InternalSelection, §9): the student's own submission row, selections, and flags are
    never modified, so what they submitted is always preserved verbatim. Scheduling
    surfaces read the internal copy in the student's place (the generator, the manual
    weekend cohort); the grid loads it back for further editing, with a note naming who
    adjusted it and when plus a one-line diff summary, per-cell **diff rings** against
    the student's own answers (amber dashed: not one the student picked; blue dotted:
    a student cell missing from the trial, live so re-adding it clears the ring), and a
    **"Use student availability"** revert that drops the
    copy entirely. The copy is saved **literally**: no weekend auto-assign runs on it —
    an empty weekend means no weekend shift. When the **student** later edits or
    re-submits, their own copy updates, the internal copy stands untouched, and the
    `student_changed_after_internal_edit` flag asks the scheduler to reconcile (an admin
    re-save or revert clears it, and a **"Keep this copy"** dismiss on the flag row
    clears it while keeping the copy as is). The hard-rule gate stays **soft**
    (0.99): a save that fails the finalize checks warns with the failing rules and needs
    an explicit **Save anyway**; no flag is raised for the override (1.07 — the internal
    copy is the scheduler's own working state; `revalidation_failed` keeps describing
    the student's stored answers only). An unstarted response still gets the stub draft
    row on demand and stays "missing" (§13.1).
  - **The schedule shares the grid (0.99):** once a run exists, each cell splits
    diagonally — lower left the student's pick, upper right the current run's assigned
    shift, with engine and manual rows colored apart and a legend beneath. An **Edit
    mode** toggle picks the click target: **Edit preferences** is the trial/save above;
    **Edit schedule** (disabled until a run exists) toggles per-cell **manual
    overrides** on the current run. A same-day shift refuses when it adds no time
    the student's other shifts don't already cover, or when it would leave an
    existing shift adding none (1.04); staggered overlaps are allowed and merge into
    one continuous double; a cell outside
    the student's picks is allowed (the scheduler owns the schedule) and renders as the
    visible mismatch; regeneration replaces a non-frozen student's manual rows, and the
    grid says so. The weekend header's rotation control follows the mode (1.24): in
    Edit preferences it is the student's own A/B ↔ every-weekend answer, in Edit
    schedule it is **the run's** rotation, moving every weekend row they hold, with an
    **A / B** pair beside it while the plan is alternating. See §17 and
    `docs/schedule-generation-plan.md`.
- **Course schedule:** rendered beside the grid for **visual** conflict-checking —
  *not auto-detected* (image only, §12). Clickable → lightbox.
- **Evidence (all three the same pattern):** course schedule, **extracurricular
  proofs**, and **travel proofs** are each shown as a **list of clickable image
  thumbnails that open a popup/lightbox** of the full image. Extracurriculars =
  proof image(s) + the optional **details text** (no structured parsing). Travel also
  shows each entry's inclusive date range + excused / "not excused (late)" state.
  - **PDF handling (decided — "option A"):** images get a real thumbnail + image
    lightbox; **PDFs** open in the lightbox via an `<iframe>` of the auth proxy (native
    browser PDF view). Served through `/api/evidence/[fileId]`. Since 1.61 every
    thumbnail is **Drive's own preview** (`?size=thumb`), which for a PDF is its first
    page, so a PDF thumbnails like an image with no render dependency here; a file with
    no preview shows a plain file box. The lightbox tries the original as an image and
    switches to the `<iframe>` if it won't load.
  - Uploads are restricted to **PNG/JPEG/WebP/PDF** (HEIC dropped — won't render in
    `<img>`); the student hint says "PNG/JPEG images only". *Future:* may restrict the
    **course schedule** specifically to images so it always thumbnails beside the grid.
- **Entering evidence for a student:** each evidence card carries a quick link into the
  student's **own** form page in admin mode (`/course-schedule?student=<email>`,
  `/travel?student=<email>`): a banner names the student, the wizard breadcrumb is gone,
  and the group / form-window / post-submit gates are skipped (an admin must be able to
  enter details outside the window). The **travel cutoff (§8) still applies**, and the
  Drive relay is unchanged (still no image bytes stored, §12). Same on-behalf pattern as
  the admin-filed change request (§4.1).
  - **In-place from the card:** Course schedule, Travel, and Extracurriculars each also
    carry an **Add** control that opens a modal on the response page itself, so the common
    case (a student handed the scheduler a screenshot) never leaves the view. A course
    schedule is one file, not a list, so once one is on file the control reads **Replace**
    and the upload swaps it (the old Drive file is deleted, §12).
- **Position coverage (1.25):** once a schedule run exists, a full-width card under the
  dashboard shows the **same coverage grid as `/admin/schedule`**, narrowed to this
  student's position: seats the current run fills per (block × day) against the target
  staffing, weekend cells as `A·B`, cells clickable for who could work them. One shared
  component (`components/admin/CoverageGrid.tsx`) renders it in both places, so the two
  readings can never drift. Absent before any run, since the numbers on it are that
  run's own seats. Since 1.26 the seats it counts are on-roster students only, so
  somebody who has left cannot make a shift look covered.
- **Scheduler notes:** free-text per student (e.g. "A weekend + Tue close").
- **Last seen:** a small card kept **last** in the card order, showing when the student
  was last authenticated (the `students.last_seen_at` stamp, §11) as a plain timestamp,
  or a red **"Never logged in"**. It is distinct from the response timestamps: it tracks
  whether they have signed in at all, not what they did in the form.

### 10b. The admin console: overview, navigation, and where settings live (1.67)
- **One shell.** Every admin page renders in the same frame: a section rail on the
  left, a top bar that stays in view (student finder, semester switcher, the signed-in
  email and Sign out), then the page with one heading. The rail groups every admin
  page under **Daily** (Overview, Responses, Missing responses, Change requests,
  Upcoming travel, Weekend closes), **Schedule** (Schedule, W2W plan, W2W positions),
  **Setup** (Groups and windows, Positions and shifts, Roster import), **Settings**
  (Semester, Email, Google Drive) and **Tools** (Sign-in analytics, Test accounts),
  with a link to the student home at its foot. A student's page counts as Responses.
  Under 960px the rail is a drawer behind a Menu button; on a wide screen it can fold
  to icons (a student's page starts folded). The laptop (1280px) is the leading
  viewport; phones stay usable (tables stack, the drawer).
- **The overview (`/admin`)** answers "what needs me today?" first. **Needs
  attention** lists only what is wrong, most urgent first (six shown, the rest under
  "Show N more"), beside **Response progress** (the submitted / draft / not started
  bar, the per-group table, and **Students to follow up** with copy-emails buttons).
  Under them the daily queues are one strip of linked figures (To review, Change
  requests, Flagged, Travel, and Shift lead closes once an inventory exists). **Least
  staffed shifts**, **Recent submissions** and **System status** sit closed under
  "More". The rail shows live counts on this page only. What counts as a problem, its
  severity and its order are unchanged from 0.71 to 0.93 (see `docs/architecture.md`,
  "Admin overview").
- **Where settings live.** A filter that changes what a table shows is in that
  table's toolbar. A page's own settings are in one closed section named **Settings**
  above the page's content, with a one-line summary of the current values (change
  requests, weekend closes, groups, schedule, upcoming travel). An action sits beside
  the thing it acts on. A page links to a setting that lives on another page rather
  than repeating it. The pages that are nothing but settings (Semester, Email, Google
  Drive, Roster import, Test accounts) are open panels of setting rows.
- **Accessibility:** WCAG 2.2 AA by construction, the same approach as the student
  pages (1.64): tested colour pairs, one focus ring, a skip link, a title and one
  heading per page, state never by colour alone, dialogs that hold focus and give it
  back.

---

## 11. Authentication & Identity

### Findings
- UW–Madison runs **Google Workspace**; accounts auth via **NetID/Shibboleth**
  (SAML). **Gmail is disabled** — student *email* is Microsoft 365, but the Google
  *identity* (`netid@wisc.edu`) exists and is what "Sign in with Google" uses.
- **Third-party app block — did NOT occur (Phase 0).** The throwaway app was never
  allowlisted by DoIT, yet sign-in worked, and even full restricted `drive` scope was
  *granted* (behind a clickable "unverified app" warning). The tenant is permissive;
  the warning attaches only to Drive/restricted scopes, not to sign-in.
- **Sign-in-only scopes are exempt** from both the unverified-app warning **and** the
  7-day refresh-token expiry that otherwise hits an External app in Testing mode.
- **✅ Published as an Internal app inside the UW Google Cloud org.** This hits the
  "internal use within an organization" verification exception → **no warning, no
  verification, no CASA audit** (even for Drive scopes), and **no Testing-mode 7-day
  refresh-token expiry**. The admin Drive grant (§12) is therefore durable with none
  of the earlier workarounds. (Internal = only wisc.edu org users can sign in, which
  is exactly the intended audience.) *Minor: confirm UW won't reap individually-created
  internal Cloud projects.*
- **Under-18 block — test deferred by decision.** Not tested; under-18 users are
  routed to the magic-link fallback instead. (An Internal app may not even trigger the
  under-18 *third-party*-app block, since it's no longer "unconfigured third-party" to
  those users — but we don't rely on that; the fallback is the safe default.)

### Decision (v1)
- **Student path: Google OAuth, sign-in scopes only** (`openid email profile`),
  **`hd=wisc.edu`** enforced, via **Auth.js (NextAuth)** with a domain-check callback.
  No Drive/restricted scopes on the student path → no warning, no verification.
- **Admin path may additionally hold a `drive.file` grant** for image relay (§12) —
  granted by the admin account only, never by students.

### Phase 0 results (✅ Issue #11)
- **✅ Adult `@wisc.edu`, sign-in-only: verified working.** Google → Shibboleth →
  token completes; no allowlist needed.
- **✅ Internal-app publishing: warning/verification/audit all removed**, tokens
  durable. Full `drive` read-back of existing files succeeded on the admin account.
- **⚠️ `drive.file` not yet directly tested.** Expected to work for the relay (it's a
  subset of the granted access *for app-created files*), but its access model is
  **per-file**, so confirm `files.create` + read-back specifically (§12).
- **▫️ Under-18: test deferred by decision** → routed to magic-link fallback.
- POC note: it stashed the raw token in the session cookie for convenience — **not a
  v1 pattern; keep tokens server-side.**

### Fallback auth — self-service magic link (✅ implemented, v0.18)

For users the Google flow rejects (predominantly under-18). **Self-service**, no DoIT
allowlist, no manual admin step. Identity proof = the link is only ever delivered to
the `@wisc.edu` mailbox the user enters (only the mailbox owner can get in).

> **As built (auth-only):** `/signin` has a "Email me a sign-in link" disclosure →
> `requestMagicLink` issues a hashed, single-use, 1-day token (`magic_links` table) and
> sends it via **Resend** (verified domain `re.hauge.rocks`; no `RESEND_API_KEY` ⇒ the link
> is logged to the server console for local dev). **Eligibility = the email is already a
> known student or admin** (neutral "if eligible, we've sent a link" either way — no
> enumeration), **rate-limited** 60 s/email. The form collects **only the email**; the
> recipient's name is **inferred from the roster** (`inferRosterName`), kept as a separate
> function from `isEligibleForMagicLink` so a future self-add can broaden eligibility
> without coupling to name resolution. Redemption (`/magic/redeem`) re-asks for the
> email (anti-preview), then a **`magic-link` Credentials provider** atomically consumes the
> token (single `UPDATE … WHERE redeemed_at IS NULL AND not expired/revoked AND email
> matches`) and establishes the same `AppSession` (`method: "magic-link"`). **Access still
> requires the roster + group gates (§13)** — magic-link only authenticates; creating a
> `students` row for a brand-new non-roster person (self-add) remains deferred. Deferred
> too: window-scoped/short session cookies, an admin link-revoke UI (the `revokedAt` column
> is honored on redeem), and per-IP rate limiting.

**Flow:**
1. Landing page: **"Sign in with wisc.edu email"** button. Below it: *"Didn't work?
   Click here ▾"* → a link-request form.
2. User enters **their wisc email** → "Send link." (Name is **inferred from the roster**,
   not collected — see "As built".)
3. The **app** generates a unique link bound to that email, stores it (hashed), and
   **sends it via a transactional email provider** (see "Email transport" below).
   *App owns the token; the provider is only the courier.*
4. On-screen response is always neutral: *"If that address is eligible, we've sent a
   link."* (Never display the link; never confirm whether the email exists — avoids
   roster probing.) **Rate-limit** requests per address/IP.
5. The user clicks the link → lands on a **"Confirm it's you" page** (re-enter email)
   → on submit, a session is set and they're a normal logged-in student. *(As built it
   is the standard JWT `AppSession`; the **form-window-scoped cookie** described in the
   next paragraph stays **deferred** — see "As built" above.)*
6. **Expired link** → the page shows a **"Request a new link"** button that re-sends to
   the same email (re-proving mailbox control in one click). No admin involvement.

**Why a session cookie, not a permanent link:** a never-expiring bearer URL is a
password the user didn't choose and won't treat as secret (it lives in inboxes,
history, forwarded chats). Instead, redemption drops a window-scoped session cookie →
on their own device they just revisit the site; a new device requests a fresh link
(re-proving the mailbox, ~10s). If a literally reusable URL is still wanted, scope its
lifetime to the **form window** (not "forever") — bounded for free by the close date.

**The "re-enter email" step does double duty:** light "is this you" check **and** it
prevents mail-scanner / link-preview bots from consuming a one-time link on a bare
`GET` before the human clicks. (Email isn't a real secret, so it stops casual misuse,
not a targeted attacker — sufficient given the low stakes.)

**Token properties:** bound to one student email; high-entropy; stored **hashed**;
expires (**as built: 1 day** — 1.16, up from the 30 minutes it launched with — not the
form-window close proposed here); issuance + redemption audited. **Deferred:** an
admin **revoke UI** — the `revokedAt` column exists and *is* honored on redeem, but
nothing writes it yet, so until it exists an unredeemed leaked link cannot be killed
before its day runs out — and per-IP rate limiting (the 60 s per-address cooldown and
the global send budget ship; nothing is keyed to IP). Blast radius of a leaked
**student** link = that one student's availability prefs (no other student, no admin
view, no records). An **admin's own** link redeems to a full admin session — the
allowlists gate on identity, not on how the session was established.

**Email transport (decided): app sends directly via a transactional email provider.**
Power Automate is **ruled out** — its "When a HTTP request is received" trigger is
**premium**, which this account doesn't have. Instead the app's backend sends the magic
link itself via a provider (**decided: Resend**, v0.18), from an address on the owned
domain — **as built, the verified sending domain is `re.hauge.rocks`**, not the
`sched@hauge.rocks` originally sketched here. Configure **SPF/DKIM/DMARC** on
hauge.rocks for reliable delivery into M365 inboxes. The app still **generates and
owns the token**; the provider is only the wire. Losing the wisc.edu-from trust signal
matters little here — the student requested the link seconds earlier, so it's expected;
a clear from-name ("GDEC Scheduling") on a domain-authenticated message suffices.
*Fallbacks if a wisc.edu sender becomes a hard requirement:* **Microsoft Graph
`sendMail`** (needs an Entra app registration + likely admin consent for `Mail.Send` —
the DoIT dependency we avoid; test self-consent first), or a **non-premium** Power
Automate flow that polls a mailbox the app emails into and re-sends from wisc.edu
(adds latency/fragility — last resort).

**Invariant:** this bypass is acceptable *because* the app is low-stakes (employment
availability; sensitive images live in Drive, not the app — §12). Revisit if data
sensitivity ever increases.

### Implementation note
Keep auth modular: Google sign-in and magic-link redemption both resolve to the **same
session abstraction** (a session bound to a student email). The rest of the app is
auth-method-agnostic.

### Third path: the dev-login bypass (non-production only)
`/dev-login` signs in as any `@wisc.edu` address without OAuth, via a Credentials
provider, so local work and Playwright runs don't need Google. It is **triple-gated**:
`isDevLoginEnabled(flag, nodeEnv)` in `auth/policy.ts` returns false whenever
`NODE_ENV=production` regardless of the flag, the `DEV_LOGIN_ENABLED` env var must be
set, and `env-guard.ts` refuses a production boot that tries to enable it. It resolves
to the same `AppSession` as the other two paths. The **production** equivalent for
training walkthroughs is `/admin/test-users` (§18b), which is a different mechanism
(admin-minted magic-link tokens on a synthetic domain), not this bypass.

### Roster-key risk — ✅ confirmed (v0.9), still an operational check
- The roster `Email` column **must equal the Google sign-in email** (`netid@wisc.edu`
  form), not a `first.last@wisc.edu` alias, or the lookup silently misses. **Confirmed:
  PC stores the NetID form.** Import lowercases and trims but cannot repair an alias, so
  this stays a per-import check, not a solved problem: the admin overview warns on
  alias-looking and non-`wisc.edu` roster emails (§10b, 0.89/0.91), and it leads the
  pre-send checklist in `README.md`.

---

## 12. Privacy, FERPA & Security

> Not legal advice — confirm specifics with UW–Madison data governance / the
> registrar / IT security policy.

- **Reframing:** A student voluntarily giving their own schedule to their employing
  department for work scheduling is generally **not** a FERPA disclosure violation,
  so there isn't a baseline violation to "exacerbate." The real concern is **data
  custody**: holding FERPA-adjacent records on a **self-administered** server is a
  different risk/policy posture than university-managed Drive.
- **Recommended (v1) — Drive relay via `drive.file`:** the student uploads in-app; the
  server relays the bytes into a folder in **UW-managed Google Workspace** using an
  **admin-only `drive.file` grant**; the app stores only the returned **Drive
  `fileId`**. The sensitive blob never lands on the personal server, and the student
  never leaves the UI. This is strictly better than app-side storage and matches/
  improves current practice (schedule screenshots already live in university Drive).
  - **Scope = `drive.file` (non-sensitive)**, *not* full `drive` (restricted). It is
    **per-file**: the app can only access files **it created** (or that a user hands it
    via the Google picker) — so it can store the images and read those same images
    back, but it can *not* browse the rest of the Drive. That's the point: a server
    compromise can't read anything but app-created images. (Note: this differs from the
    full-`drive` Phase 0 test, which *could* list pre-existing files — `drive.file`
    won't, and shouldn't.)
  - **Internal-app status (§11) already removed** the warning, verification, and CASA
    audit for *all* scopes here, so `drive.file` is chosen purely for **least
    privilege / blast radius**, not to dodge verification.
  - **Only the admin grants it, once** — students never grant Drive.
  - **Refresh token is durable** under Internal publishing (no Testing-mode 7-day
    expiry). Store it **encrypted server-side**; touch it periodically (6-month idle
    rule). **The periodic touch is not built** — nothing exercises the grant over an
    idle summer, so a long quiet stretch could expire it. Failure *detection* does ship
    (`drive_last_error_at` vs `drive_last_ok_at` raises the `drive-failing` alert on the
    admin overview — §10b), but that fires after the fact; a keepalive ping is still open.
  - **Destination = a department-owned Shared Drive** folder if possible, so the
    pipeline survives staff turnover instead of dying with the admin's account.
  - **Folder layout (`DRIVE_FOLDER_ID` = root):** the **root holds the running
    responses spreadsheet** (below); **all proof files live in a single `proofs/`
    subfolder**, named `{studentEmail}__{kind}__{timestamp}.{ext}`. The app stores
    only the `fileId`; the admin view renders inline via the same grant, and
    thumbnails on both sides are Drive's own preview images (1.61: the grant reads
    each file's preview link, which is then fetched without the token and only from
    a `*.googleusercontent.com` host), never cached or stored by the app (the viewer's browser keeps a served
    thumbnail for 5 minutes, as it does an original). (The
    `proofs/` folder id is discovered/created lazily and cached in `app_settings`.)
    **Per term since 1.55:** that layout is fall 2026's, which keeps its files at
    the root. Every later term gets its own folder under the root, named after the
    term, with its own `proofs/` and its own sheets, and each cached id is stored
    under a key ending in the term id.
  - **Running responses spreadsheet (recovery + non-admin view):** a single
    **`Muster Responses` Google Sheet** in the root, rebuilt from the same export
    matrix the in-app CSV uses (one comprehensive row per submission; timestamp
    columns show full `h:m:s`; proof columns are `drive.google.com/file/d/<id>/view`
    links). It lets **folder members read all responses without the app**, and
    **duplicates the data so it survives app failure/retirement**. Written via the
    **Google Sheets API v4** (clear → RAW values → freeze/bold header) within the
    `drive.file` grant (the Sheets API is enabled on the Cloud project). Only
    `onRoster` students are included (people who drop off the tracker drop out).
    Rebuilt best-effort after each submit **and** by an admin button, behind a **split
    cooldown: 30 s for the manual rebuild, 10 min for the automatic post-submit
    resync**. The sheet id + last-sync time live in `app_settings`. **Self-healing:** a
    cached sheet id that returns **404** (someone deleted the sheet out of the folder)
    makes the writer recreate the sheet and retry once, rather than failing forever on a
    dead id (`drive/relay.ts`). The same target machinery backs the second **`Muster SL
    Closes`** sheet (§18a).
  - **Retention:** purge images after schedules are written. **Not built** — no purge
    job exists and every relayed `fileId` is still live in Drive. The scheduled mark
    (§10a) gives a purge job its "schedules are written" signal (the batch
    schedule-ready email that previously marked it was removed in 0.99, roadmap 6.1).
- **Alternative (fallback):** if the Drive relay is unavailable, app-side storage with
  isolated, access-controlled, encrypted-at-rest blobs and a short retention window.
  Documented as a fallback, not the default.
- **General:** data minimization (no Campus ID/phone/tracking columns), HTTPS
  everywhere, secure sessions, admin allowlist for all student data, audit of roster
  imports, and extra care for any under-18 users.

---

## 13. Form Lifecycle / Windows

Windows are **admin-configured** and attach to **student groups**, not positions
(groups can mirror roles, but also cut across them — "returning staff", staggered
cohorts). Two gates decide a student's form access (availability **and** evidence):

1. **Membership gate (security):** a student must have a *persisted* `groupId`.
   **No group ⇒ denied** the form entirely. Nothing is inferred at read time.
2. **Window gate:** their group's window must be **open now** to edit. Otherwise the
   form is read-only with a banner. States (pure `domain/window.ts`):
   `before` (opens later), `open` (editable), `closed`, `unconfigured` (no dates set).
   **Only `open` permits edits**; `unconfigured` is **locked** (the secure default — a
   freshly-seeded group isn't open by accident).
3. **Post-submit lock (optional, per group):** a `lockAfterSubmit` flag on the group.
   When **on**, the group still **accepts new submissions** while its window is open, but
   a student who has **finalized** (`status = submitted`) becomes **read-only** — they
   can't edit after submitting (contact the scheduler to change anything). Drafts are
   unaffected, so the wizard still works up to and including the single finalize. Pure
   composition: `canEditSubmission(state, lockAfterSubmit, submitted)` =
   `open ∧ ¬(lockAfterSubmit ∧ submitted)`; `isLockedAfterSubmit` distinguishes the
   "already submitted" banner from the window (opens-soon / closed) banner. Default
   **off** preserves edit-until-close. Toggled per group in the admin groups surface.

- **Default group:** exactly one group holds `isDefault` — seeded as **"New Student"**,
  and the admin can **re-point** it to any group (`setDefaultGroup`; transactional flip;
  the test group refused). The flag holder can't be deleted; catches ungrouped and
  **non-roster self-added** students *when the default-assignment toggle is on* (the
  sweep and `placeNewMembers` resolve the flag, never a hardcoded id).
- **Default-assignment toggle** (admin, in the groups surface): controls *only* default
  auto-assignment. **OFF ⇒** ungrouped roster students + self-adds get no group ⇒ denied.
  **ON ⇒** they get the default group. Assignment is written to the DB: on the admin
  **sweep** button, "Assign ungrouped students now" (a batch that assigns the default group to every
  `groupId IS NULL AND groupAssignedAuto = false` student, marking them auto — sticky, so
  already-auto-assigned students are skipped and an admin's later unassign isn't undone),
  and at **roster import into the current term** for everyone new to that term
  (`placeNewMembers`, 1.74; also the entry point for a future self-add flow). An import
  into any other term places nobody. Turning the toggle off never un-assigns anyone.
- **Assignment surfaces:** a filterable picker (position / roster / group / hire date /
  name) with multi-select, plus a **paste-delimited-emails** path (reports matched vs.
  unknown). The hire-date filter is a before/after/on compare against a chosen date
  (roadmap 2.2), matching the response dashboard's start-date filter.
- **Travel-excusal cutoff:** a **single global instant** (default Sep 1), independent of
  windows — a form window open past the cutoff still stops accepting travel. Stored in
  `app_settings` (`travel_cutoff`), editable on the admin groups surface (clear ⇒ 9/1
  default). After the cutoff the travel step refuses new entries and locks existing ones
  (§7b late policy).
- **Non-response:** computed from roster PC at any time.

### 13.1 Submission status & the single finalize

A submission is **`draft`** until the student clicks **Submit** on the final wizard step
(`/exit`), which is the **one and only** place it flips to **`submitted`** — the completion
signal `/me`, the admin dashboard, and non-response tracking all key off. Concretely:

- **`saveAvailability({ mode })`** never promotes status. `"draft"` saves without gating;
  `"continue"` re-validates (hard rules + desired hours) and refuses to advance on failure,
  but still saves as a draft. A submission that is **already** `submitted` (a student
  editing after finishing) stays submitted and has its finalize artifacts re-applied on
  each save, so the scheduler's view never goes stale.
- **`finalizeSubmission()`** (the exit Submit) is the authority: it re-validates the saved
  availability, **requires the course schedule**, then flips to `submitted`, performs the
  weekend auto-assign (§5 #5), raises the soft-rule flags (§8), stamps `submittedAt`, and
  refreshes the running Drive sheet. A student who fills availability but never reaches the
  exit step is therefore (correctly) still a **non-responder** until they finish.
- **A submission row does not mean the student started.** Admins work roster-wide (§10a)
  and can create a student's row before that student has ever signed in (scheduler notes,
  the scheduled mark, an uploaded course schedule). `submissions.confirmedAt` is stamped
  **only** when the student clicks "Yes, that's me" on `/me`, so it, not row existence, is
  the engagement signal. Every admin surface therefore reports one of three states:
  **submitted**, **draft** (confirmed, not yet submitted), or **missing** (no row at all,
  or a row the student never confirmed). That is what keeps an admin's note from quietly
  dropping someone off the non-response chase list.

---

## 14. Tech Stack & Architecture (proposed)

- **Runtime/Language:** TypeScript.
- **Framework:** **Next.js (App Router)** — full-stack (server actions/route
  handlers), SSR, single deployable, Docker-friendly.
- **UI:** React (Next.js).
- **Auth:** **Auth.js (NextAuth)**, Google provider, `hd=wisc.edu` (student path,
  sign-in scopes only). Separate admin-only **`drive.file`** grant for image relay.
- **Email (fallback links + digests):** **Resend** (decided v0.18), sending from the
  verified domain **`re.hauge.rocks`** with SPF/DKIM/DMARC. App generates the link; the
  provider only delivers. (Power Automate ruled out — premium.)
- **Image storage:** Google Drive (UW Workspace) via `drive.file`; app stores `fileId`
  only (§12).
- **DB:** **MariaDB** — ✅ implemented as originally intended: production uses the
  **host's central instance** (app/migrate run host-networked → `127.0.0.1:3306` as
  the localhost-only `musteru` account; no db container, no MariaDB config changes).
  Local dev keeps the throwaway container in `compose.dev.yaml`.
- **ORM:** **Drizzle** (decided v0.8 — TS-native and light; Prisma was the alternative).
  Migrations via `drizzle-kit`, committed in `drizzle/`.
- **Reverse proxy / TLS:** the box-wide **host Apache** (it already fronts every
  site on the server) terminates HTTPS for `muster.hauge.rocks` and proxies to the
  app's loopback-only port — vhost in `apache/muster.conf`, cert via certbot.
  (Originally planned as a bundled Caddy container; dropped since Apache owns
  80/443 on the host.)
- **Container:** Docker with `restart: unless-stopped` for uptime/auto-restart.

---

## 15. Deployment & Ops

- **Status:** ✅ **live in production, released to employees** (`muster.hauge.rocks`,
  since 2026-07-29). Real students and the scheduler depend on it day to day, so
  changes from here on must be careful and non-destructive: small, well-tested diffs;
  no destructive migrations or mass rewrites; extra scrutiny on auth, the DB schema,
  the roster import, and performance-sensitive paths (see the v0.96 launch-day
  outage in the Changelog).
- **Host:** Ubuntu server (existing box).
- **Domain:** custom subdomain (e.g. `muster.hauge.rocks`).
- **Resilience:** containerized app, restart-on-crash policy.
- **Backups:** ✅ scripted **and installed** (`ops/backup/backup-mariadb.sh` →
  `/usr/local/sbin/backup-mariadb`, root crontab `17 3 * * *`) — nightly root-cron
  `mariadb-dump --all-databases --single-transaction` of the central host instance
  (Muster rides along with the box's other apps), gzip + integrity check, 14-day
  rotation, root-only dir; unix_socket auth so no password is stored (no
  schedule-image blobs stored, per §12). Install steps: script header +
  `docs/deploy.md`.
- **CI/CD:** ✅ built (see `docs/deploy.md`). GitHub Actions: quality gate (lint/
  typecheck/tests/build) on PRs and `main`, a Docker build check when image inputs
  change (1.34: both cache the ~166 MB Font Awesome kit, whose registry bills by
  bandwidth; see `docs/deploy.md`); deploy on `v*` tag (1.72: the tag must match
  `package.json`, and the build shows it in the page footer) via
  SSH — the server checks out the tagged commit and rebuilds the compose stack, then
  the workflow verifies `/api/health` (DB round-trip probe, also used as the compose
  `app` healthcheck and for external uptime monitoring) over SSH on the box's loopback
  bind, since Cloudflare Bot Fight Mode 403s the runner on the public URL.
  Separate prod vs test OAuth clients (register both redirect URIs on the prod
  client — see docs/deploy.md).
- **Monitoring:** ✅ `GET /api/health` (unauthenticated DB round-trip probe) is both the
  compose healthcheck and the external monitor's target. A live **UptimeRobot** status
  page watches it; the admin overview's System status panel links to it, and
  `README.md` carries its badge.
- **Ops backlog: empty.** The last outstanding item (the backup cron) was installed
  2026-07-30; verification commands are in `docs/deploy.md` § Backups.

---

## 16. Open Questions / To Confirm

1. **Roster email key** — ✅ *resolved (v0.9):* the tracker's `Email` column stores the
   `netid@wisc.edu` form, which is what Google returns at sign-in. Aliases remain an
   **operational** risk per import (a hand-typed `first.last@wisc.edu` silently never
   matches), so the admin overview warns on alias-shaped and non-`wisc.edu` roster emails and
   the check leads the `README.md` pre-send list — §11.
2. **Position ↔ title mapping** — ✅ *resolved (v0.63):* the mapping lives in the
   `roster_title_mappings` table, seeded once from the code fixture; unmapped titles
   surface as ghosts and are resolved by the admin on `/admin/positions` (§6.1). No
   code change needed for new titles. Since 1.30 a resolved mapping is also **editable
   there**: each position card lists the roster titles that map to it, and saving that
   list re-points a title (moving its students) or drops it.
3. **`drive.file` spike** — ✅ *resolved (confirmed live).* `files.create` + read-back +
   delete work under the per-file scope, **including writing into a pre-existing Shared
   Drive folder by id** — so no app-creates-its-own-folder workaround is needed (§12).
4. **Shared Drive destination** — ✅ confirmed: uploads land in the Shared Drive folder
   set via `DRIVE_FOLDER_ID` (verified via `/admin/drive` Test connection) — §12.
5. **Email provider + domain auth** — ✅ *resolved (v0.18):* **Resend**, sending from the
   verified domain `re.hauge.rocks` with SPF/DKIM/DMARC in place; delivery into M365
   confirmed in production (§11).
6. **Admin export format** — ✅ *resolved (1.09):* the W2W-importable document exists.
   The shift-plan round-trip (`docs/w2w-shift-plan-roundtrip.md`) imports the W2W week
   export as the budgeted seat plan and re-exports it filled from the current run as two
   dateless day-of-week files (week A/B), in W2W's own upload dialect. The responses
   export matrix and the schedule CSV stand unchanged for human reading.

**Recently resolved:** ORM = Drizzle · test stack = Vitest + Playwright · reverse
proxy = host Apache (vhost `apache/muster.conf`; bundled Caddy dropped) ·
cycle-averaging = both weekend days summed ×0.5 under A/B (§8) ·
email transport = provider-direct (Power Automate ruled out —
premium; §11) · per-student admin view spec + wireframe (§10a) · max-hours model
(preferences; over-selection allowed, only the floor is hard-checked) · Cashier/Stocker
= one position each, two merged venues (§6.1) · travel cutoff = 9/1 global (§13) ·
canonical shift blocks (§6.3) · Barista weekend exemption (§5) · min-hours rule
(covered union of selected shifts ≥ floor) · app verification/audit (Internal app, §11) · image
storage (`drive.file` relay, §12) · temporary links + "request new link" (§11) ·
under-18 test (deferred → fallback, §11).

---

## 17. Out of Scope / Non-Goals

- ~~Writing schedules.~~ **Removed as a non-goal (0.98): schedule generation is in
  scope.** It is a first-class feature, not a grudging exception — the engine, the
  coverage grid, tunable parameters, and per-run history all ship per
  `docs/schedule-generation-plan.md` (Phase A target staffing + coverage in 0.79; Phase
  B generation engine + run view in 0.84–0.85; per-cell manual overrides in 0.99; Phase
  C regeneration ergonomics — run history + restore, diffs, staleness, the schedule
  sheet — in 1.00; scheduling non-responders on operational need, opt-in per run, plus
  the Shift-Lead weekend-close bias in 1.08; position-scoped runs in 1.14; and in 1.15
  the six labor rules on the canonical fortnight of §7a, the independent read-time
  validator, below-min-hours and late-start warnings, and the per-run statistics behind
  the Schedule health section). Two limits are permanent, and they are
  what keep the boundary meaningful:
  output is **advisory** (the scheduler may ignore any of it, and nothing student-facing
  is gated on it), and it is **admin-only** (recommendations are never shown to
  students).
- **Any programmatic integration with WhenToWork** — no API, no credentials, no push or
  pull, in either direction. The **ceiling** here is a **document Muster produces and a
  human uploads**: an export in whatever format W2W's importer accepts. That ceiling is
  now **built (1.09, roadmap 5.3)**: the file-based round-trip in
  `docs/w2w-shift-plan-roundtrip.md` — the scheduler exports the W2W week by hand,
  uploads it to Muster as the seat budget, and downloads the filled week A/B files to
  upload back into W2W by hand. It changes nothing about this bullet: Muster still
  never talks to W2W, it just hands the human a better piece of paper.
- Storing FERPA-protected records on the app server (by design — see §12).
- Replacing the roster workbook (Muster *imports* it; it isn't the system of record).

---

## 18. Suggested Roadmap

- **Phase 0 — Auth spike:** ✅ done (sign-in verified; Internal app; under-18 deferred
  to fallback). `drive.file` relay ✅ confirmed live (grant + Shared Drive write/read-back
  verified via `/admin/drive`).
- **Phase 1 — Skeleton:** Next.js + MariaDB + Auth.js; roster import; position/block
  config; student stub.
- **Phase 2 — Collection:** ✅ availability grid, weekend opt-in, evidence pages (course
  schedule + extracurricular + travel via Drive relay) built; review/submit + edit window.
  **Edit-window enforcement ✅** (group-based windows + two-gate access — §13).
- **Phase 3 — Validation:** feasibility engine + hard/soft rules ✅; weekend auto-assign
  + flag persistence ✅; travel-cutoff flagging ✅ (`travel_late` flag on submit).
- **Phase 4 — Admin:** ✅ response dashboard (search/sort, fast prev/next) + per-student
  view (identity header with "mark scheduled" toggle, hour cards, auto-computed flags,
  weekday/weekend preferences grid with the auto-assigned cell marked, proof
  thumbnails → lightbox, scheduler notes) + non-response tracking + export (CSV download
  and the running Drive responses spreadsheet, §10/§12).
- **Phase 5 — Ops:** ✅ Docker, host-Apache reverse proxy/TLS, CI/CD (quality gate +
  tag deploy), central-MariaDB move, health endpoint + external monitoring, backup
  script (v0.25–0.30). **Live in production since 2026-07-29** (§15), with the nightly
  backup cron installed 2026-07-30. Nothing outstanding.
- **Phase 6 — Schedule generation:** ✅ complete. Target staffing + coverage (0.79),
  the recommendation engine + run view (0.84–0.85), per-cell manual overrides on the
  per-student grid (0.99), and Phase C regeneration ergonomics (1.00): run history +
  restore, the run diff, the staleness banner, the `Muster Schedule` sheet
  (`docs/schedule-generation-plan.md`; roadmap 5.2).
- **Phase 7+ — Future:** dynamic high-demand flags (✅ roadmap 2.5); position
  consolidation. The **W2W-importable schedule document** (roadmap 5.3), the ceiling on
  W2W interop per §17, shipped in 1.09 — see §17 and
  `docs/w2w-shift-plan-roundtrip.md`.

### 18a. Shift-Lead weekend-close pickup — ✅ DONE (0.46)
A **claim/inventory subsystem**, architecturally distinct from the rest of Muster
(which is templated availability with no contention). Runs at the end of the SL form.

- **Rules:** every Shift Lead claims **their own number** of weekend closes to hold
  for the semester (1.53; it was a fixed 3); **Friday/Saturday closes only**; each close
  slot has **finite capacity**.
  - *The number.* The term has a default (`terms.close_requirement`, on the Semester
    page). Each lead has a row in `close_requirements`, made with the default as it
    stood when they became a lead and never following it afterwards, so an admin can
    give a lead promoted mid-semester a smaller number. A lead with no row reads as
    the default.
  - A lead may hold up to their number and no more, and can submit once they hold
    **at least** it. A number of 0 hides the step from that lead. Lowering a number
    releases nothing (the lead shows as over); raising one leaves a submitted lead
    short until they or an admin add a close.
  - A lead who moves to a position that picks no closes gives theirs back from today
    on (1.52), and keeps their number in case they return in the same term.
  Backend-enforced SL-only; students see only whether a slot is **open or full** —
  **never counts, never names**. Capacity and claim counts are admin-only (the SL
  board's view model carries a `full` boolean; the numbers never reach the client).
- **Inventory:** a real **semester-weekend calendar** of dated Fri/Sat close slots
  (6p–11:30p) with per-slot capacity — admin data, not templated like §6.3. Generated on
  **`/admin/closes`** from a range + capacity (defaults: first September weekend →
  second December weekend, 3 spots); regeneration is idempotent — missing slots are
  created, in-range capacities updated, out-of-range slots removed **only when
  unclaimed** (claimed ones are kept and reported). The claims table additionally lets
  the admin **remove a single shift outright** (e.g. the Friday of a holiday weekend,
  v0.57): unlike regeneration this deletes the slot even when claimed — the claims
  cascade away after a confirm that names the affected leads. Pure
  calendar/feasibility rules in `domain/close-claims.ts` (TDD).
- **Concurrency:** claims are **atomic per slot** (no global pick lock): one
  transaction locks the student row then the slot row (fixed order, no deadlocks),
  re-counts, and inserts; the composite PK `(closeSlotId, studentEmail)` backstops
  double-claims. A lost race returns a friendly "that shift just filled" plus the
  refreshed board; the client also polls slot open/full status every 10 s. Released claims
  return capacity. (`closes/actions.ts`.)
- **Flow placement (§4.1 step 8):** the `/closes` wizard step sits between travel and
  exit, appears only for SLs **and** only once an inventory exists (the feature is
  dormant until the admin generates slots), unlocks with travel (needs course schedule +
  complete availability), and gates `/exit`: `finalizeSubmission` refuses an SL
  holding fewer than their number. `/me` shows a red warning card for any SL short of
  it.
- **Admin:** `/admin/closes` — per-slot claims with names, per-lead progress against
  each lead's own number, a **feasibility warning** when the inventory holds fewer
  spots than the active leads' numbers add up to, the inventory editor, and a
  second backup Google Sheet (`Muster SL Closes`); `sheet-sync.ts` is parametrized by
  target (name + cached id + matrix builder) rather than copy-pasted. The claims table
  also has **direct assign/remove controls** (v0.53): the admin can put any active
  Shift Lead on a slot or take them off without the lead touching the form. Assignment
  goes through the **same locking insert** as student claims (`closes/claim-write.ts`,
  shared by `actions.ts` and `admin-actions.ts`), so capacity and the lead's own limit
  hold even against a concurrent student pick; removal returns the seat to the pool.
- **Leavers (1.36):** a roster import that takes a lead off the roster releases their
  closes after their resignation date, or asks the admin when there is no date (§4.2).
- **Entities:** `CloseSlot` / `CloseClaim` (§9). Claimed counts are derived (COUNT),
  never stored.
- **Boundary:** this is *student self-service claiming* of a constrained pool — still
  **not** the scheduler writing schedules (§17), but it is the one feature that places
  leads on specific dated shifts, so it's called out explicitly.

### 18b. Backlog (smaller enhancements)
- **Form-flow refinement — DONE (§4.1).** The student form is now a guided wizard
  (intro → course schedule → availability → travel → exit) with `/me` as the hub:
  confirm-your-info for new students, "continue where you left off" mid-flow, and review
  links once submitted. Status flips to submitted only at the exit step (§13.1).
- **Non-response: copy emails to clipboard — DONE.** A button on `/admin/non-responses`
  copies all outstanding (no-response + draft-only) emails, comma-separated, to the
  clipboard for a quick reminder mail-merge.
- **Test-account manager — DONE, now a production admin feature (0.33).** Originally the
  dev-only `/dev-login` manager (which had replaced the removed `/admin/preview`
  form-preview page); promoted to **`/admin/test-users`** so admins can create/
  sign-in-as/delete throwaway students in any position in production (e.g. to train
  admins). The create form covers every roster-ingested field: name, position,
  international, and hire date (default today, blank ⇒ null; 0.61). Accounts live in the test group (id `dev-test`; seeded wide-open, window
  editable on `/admin/groups` like any group since 0.39) under the synthetic
  domain `test.muster.invalid`, stay off-roster (invisible in responses/export/sheet/
  non-response tracking), and are reachable **only** via an admin-minted magic-link token —
  the synthetic domain fails `isWiscEmail`, so the public magic-link request and Google
  sign-in can never reach them. Two ways in (0.65): **Sign in as** redeems the token
  immediately (replacing the admin's session), and **Get link** shows the redeem URL
  for the admin to open in a private window, keeping their admin session alongside.
  `/dev-login` retains only the dev-only OAuth bypass.

### 18c. Launch-readiness UX fixes (pre-send evaluation, 2026-07-14)

Findings from walking the student flow on a phone viewport and measuring the admin
surfaces before the semester send-out. The three items below are code; the operational
risks that came out of the same pass (roster email/netid mismatch, the Drive grant as a
single point of failure, the window defaulting to closed) are **not** code changes and
live in `README.md` § "Before you start" as a pre-send checklist.

- **Window copy contradiction (§13) — ✅ DONE (0.70).** When a group's window is
  `unconfigured` (either bound null, the seeded default), `/me` shows the banner "Your
  availability window hasn't been scheduled yet" **and**, directly beneath it, "Check back
  during the window shown above" — pointing at a window that is not shown. The read-only
  line must be derived from `windowState` rather than hardcoded, so it never references a
  window that isn't displayed. For `before`/`closed` the banner does show a real date and
  the existing framing is fine; for `unconfigured` the line is both wrong and redundant.

- **SL close claims on the per-student page (§10a, §18a) — ✅ DONE (0.70).** `/admin/students/
  [email]` is specified as the scheduler's single decision-ready view, but it carries no
  close-claim data at all. Shift Leads must hold exactly 3 weekend closes (§18a), which is
  the one extra hard requirement any position carries, and today the scheduler has to leave
  the page for `/admin/closes` and search by name. Add a compact card (SL-only, and only
  once an inventory exists, mirroring the `/closes` step's own dormancy rule) showing the
  dated slots held and progress toward 3, short-of-3 in red, linking to `/admin/closes`.
  The card must stay small: the page currently fits 1920×1080 with no overflow and the
  whole point of §10a is that it does not scroll.

- **Availability grid touch targets (§7) — ✅ DONE (0.70).** The student grid renders 49 toggle
  cells at **30×26 CSS px**. That clears the WCAG 2.5.8 floor (24px) but sits well under
  Apple HIG (44pt) and Material (48dp), and most students fill this form on a phone. A
  mis-tap silently flips a shift preference with no undo, and the wrong preference then
  reaches the scheduler as if it were deliberate, so this is a data-quality bug and not
  only an accessibility one. Raise the cells to ≥44×44 px on touch pointers without
  introducing horizontal overflow at 390px (or 360px), and without inflating the
  desktop layout. The admin `PrefGridCalculator` grid is out of scope: it is a
  mouse-driven desktop tool.

---

## Changelog
- **1.74 (2026-12-20)** — **New hires go straight into the default group.** A roster
  import into the **current** term now puts everyone new to that term (no
  `term_members` row there before) into its default group in the same transaction,
  marked auto, when the default-assignment toggle is on. Before, they sat ungrouped,
  with their form closed, until an admin ran the sweep. An import into any
  other term places nobody, and test accounts are never placed. People already in the
  term keep whatever group they have, or none. `placeNewMembers`
  (`lib/groups/membership.ts`, plain so the CLI import can call it) does the work and
  replaces the dormant `applyDefaultGroupOnSelfAdd` hook, which a future self-add flow
  would call instead. The import summary (`placedInDefaultGroup`) shows the count on
  `/admin/roster` and in the CLI. The toggle's settings key moved to
  `lib/groups/constants.ts` for the same reason. While another semester is selected,
  `/admin/roster` warns that new students there need assigning by hand, and the
  toggle on `/admin/groups` is locked with a short warning; `setDefaultAutoAssign`
  now takes the rendered term and refuses unless it is the current one. The sweep
  button, relabeled from "Save (run default assignment)" to "Assign ungrouped
  students now", still sweeps the selected semester.
- **1.73 (2026-12-20)** — **Admin-editable welcome screen text.** The paragraph
  under "Welcome to Muster" on `/` comes from one site-wide setting,
  `welcome_text` in `app_settings` (not per term), edited in a new **Welcome
  screen** panel on the Semester page with a live preview and **Reset to
  default**. Unset means the built-in text, so nothing changes until an admin
  edits it. It is written like the schedule email's text (blank lines split
  paragraphs) and allows minimal HTML: paragraphs, line breaks, bold, italics,
  underline, links (http, https, mailto or relative) and lists. The same
  `sanitize-html` the email uses strips everything else, on save and again on
  render (`domain/welcome-text.ts`, tested): scripts and styles with their
  contents, every attribute but a link's address, and a `javascript:` or `data:`
  link's address (the link becomes its text). `/` is now `force-dynamic` and falls
  back to the default text if the read fails. The actions gate with
  `requireAdmin`, since the setting names no term. The heading and the sign-in
  and Continue buttons are unchanged. `package.json` moves to `1.73.0`. No
  migration.
- **1.72.1 (2026-12-20)** — **A version bump alone keeps the image's install cached.**
  The Dockerfile's new `manifest` stage writes copies of `package.json` and the
  lockfile with `version` set to `0.0.0`, and the `deps` stage installs from them, so a
  release that only bumps the version reuses the cached `npm ci` layer. v1.72, the first
  release to bump `package.json`, re-ran the install and took a 13-minute deploy. This
  release still re-runs it once, since the install's input changes; later bumps don't.
  The builder's `COPY . .` restores the real files before `next build`. No app change.
- **1.72 (2026-12-20)** — **The app version, in one place and in the footer.**
  - *One version, three places.* `package.json` now carries the release
    (`1.72.0`, was the scaffold's `0.1.0`), alongside PLAN.md's Version line (`1.72`)
    and the release tag (`v1.72`). A bump moves all three together
    (`docs/deploy.md`, "Releasing"; a line in CLAUDE.md §8). `src/lib/version.test.ts`
    fails CI when PLAN.md and package.json differ, and the Deploy workflow fails a tag
    push whose tag doesn't match package.json at that commit, before anything reaches
    the server (a manual run, such as a rollback, skips it).
  - *Footer.* Every student page (`.sf-footer` in `StudentPage`) and every console
    page (`.ms-footer` in `AdminPage`) ends with a quiet "Muster v1.72". Neither shell
    had a footer before; each is one rule in its own design system.
  - *Where the shown version comes from.* `resolveAppVersion` (`src/lib/version.ts`,
    pure, tested) shows a well-formed release tag (`vX.Y` or `vX.Y.Z`) as it is and
    otherwise falls back to package.json, `.0` patch dropped. The tag reaches the
    build as `APP_RELEASE_TAG`: `ops/deploy/muster-deploy.sh` reads the newest such tag
    on the commit it checked out, compose passes it as a build arg (to both `migrate`
    and `app`, so the shared builder stage builds once), and `next.config.ts` inlines
    it through `env`. Nothing reads git or GitHub at runtime. **The deploy script must
    be reinstalled on the server** for the tag to come through (`docs/deploy.md`,
    "Deploy key"); until then the footer shows package.json's version, which the tag
    check keeps equal to the tag. Docs: `docs/architecture.md`, "App version".
- **1.70 (2026-12-01)** — **Console batch: select and email, default filters, help.**
  - *Responses, select mode.* A Select toggle in the list's toolbar adds a checkbox
    to each row (and "select all shown" in the header); a row click then picks
    instead of opening. A bar above the table shows the count and the batch actions,
    which are entries in `RESPONSE_BATCH_ACTIONS` (`response-batch-actions.tsx`,
    rendered by the generic `SelectionBar`), so a new action is one entry. The one
    action is **Send schedule email**: the same `SendScheduleEmailDialog` as the
    per-student menu, now taking a list of recipients, with a picker to preview any
    recipient's own email and the same Edit tab. Every send goes through one action,
    `sendScheduleEmails` (the per-student path is a list of one): the gate,
    validation and config load happen once, recipients come from
    `loadScheduleEmailRecipients` in four queries whatever the count, each student
    gets their own rendered email with send id `requestId:email` (a retry never
    sends twice), and only a real send stamps `schedule_email_sent_at` and the
    scheduled mark. Test accounts and unknown addresses are skipped without
    stopping the batch. The dialog sends 10 per request (the server caps at 25) to
    stay under the proxy timeout, and sends are spaced 550 ms apart for Resend's
    rate limit; it ends with a summary of who was sent, logged or missed. While it
    sends it cannot be dismissed; Stop ends it after the current part, and a part
    whose call fails is reported as "may not have gone out" rather than lost.
    Students who already got the email are left out unless the admin ticks them back
    in, and the cc box starts unticked for a batch. This is
    not the batch announcement 6.1 removed: each student still gets their own
    previewed, confirmed email.
  - *Responses, default filters.* "Save as default" stores the current filters in
    the admin's own preferences (`responseFilters`, normalized through the filter
    parser; no migration). A visit with no filters in the URL redirects to the saved
    ones (sort params alone do not count as filters), any filter in the URL wins
    (so the overview's links still land where they point), and "Reset filters"
    returns to the default. Choosing no filters while a default is saved is
    `filters=none`, which row links carry through the per-student walk. A saved
    group or position the working term does not have is dropped before the
    redirect (`usableDefaultFilters`), so a new semester opens on a working list.
  - *Overview.* The submitted and draft counts under Response progress open the
    list filtered to submitted or drafts; not started still opens Missing
    responses. "Copy all" under Students to follow up copies every student listed
    there (stalled drafts, never started, drafts with no course schedule), each
    once; it copied only the never-started before. All three counts, and so the
    copied list, keep to students whose group's window is open (the course
    schedule count used to include closed windows). The More disclosure is gone:
    Least staffed shifts, Recent submissions and System status always show, in a
    grid at the bottom.
  - *Help.* `/admin/help` walks an admin through a routine session, the daily loop
    and the once-a-semester setup, one short section per task, each linked to its
    page. It opens from a question-mark icon at the foot of the rail, not the NAV
    list.
  - *Mobile.* Under 960px the semester picker moves from the top bar into the menu
    drawer (`AdminNav` takes the terms from `AdminPage`; CSS shows one picker at
    each width).
  - *Change requests.* While the request form is off, a second settings row on
    `/admin/change-requests` ("Email note on student home") can hide the Schedule
    changes card on `/me` that tells students to email instead
    (`change_requests_off_card` in `app_settings`, shown by default, so nothing
    changes until an admin unticks it). `/intro` keeps its email line. Both this and
    the form switch itself (`change_requests_enabled`) are now per term: the admin
    sets the working term's, students read the current term's, a new semester copies
    both, and a term with no value of its own reads the site-wide value stored
    before, so the current term keeps its setting with no data change.
  - *Weekend closes.* The Shift Lead progress card always starts collapsed (it used
    to open itself when a lead was short or over, 1.54).
  - *Student page.* Proof images (course schedule, extracurriculars, travel, change
    requests) preload their full-size original at low priority once the thumbnail
    has loaded and the browser is idle, from the same URL the lightbox opens, so the
    lightbox shows it at once (`EvidenceThumb`'s `preload`).
  - *Groups.* Test accounts are locked to the test-accounts group, and only test
    accounts can be in it (`canJoinGroup` in `groups/membership.ts`). The assign
    students card does not list them, the group actions and the default-group sweep
    skip them silently, and a test account's page has no group control. Nothing on
    the page mentions it.
  - *Dark mode.* Highlighted text in the schedule email previews (an email's
    `<mark>` becomes a light yellow span) inherited the dark theme's light ink and
    vanished; text on it now uses `--ms-on-highlight`. The theme button in the top
    bar was named "Dark mode" in both themes; its name and tooltip now say what a
    click does ("Switch to light mode" / "Switch to dark mode"), with a moon or a
    plain sun (`faSunBright`; `faSun` read as a gear), and no `aria-pressed`.
  - *Docs.* The `docs/deploy.md` "§5"/"§7" references (that file has no numbered
    sections) now name "Server prerequisites" step 5 or 7, and two stale paths in
    `docs/semester-domains-plan.md` point at the current files.
- **1.69 (2026-11-30)** — **A message per group on `/me`.** Each row of the groups
  table on `/admin/groups` has an "add message" link ("edit message" once one is
  set) that opens a dialog with the text, the color and a preview, the same three
  controls the Semester page has for the term's system message
  (`SystemMessageFields`, now shared by both). `setGroupMessage` saves it. A
  student in the group sees it on `/me` right under the term's system message, in
  its own color; a student in no group sees only the term's. Empty text shows
  nothing. Groups are not copied to a new semester, so neither are their messages.
  The colors, the 1000 character limit and the check moved from `domain/terms.ts`
  to `domain/system-message.ts`, which the term and the group both use. Migration
  `0057` adds `groups.message` (varchar 1000, default empty) and
  `groups.message_tone` (default `info`); additive, no data change.
- **1.68 (2026-11-29)** — **The admin console works with an ad blocker on.** The 1.67
  console named its classes `ad-` (`ad-main`, `ad-body`, `ad-panel`...), and EasyList, the
  list uBlock Origin and most other blockers use, hides about twenty of those names on
  every site, so every admin page was blank for an admin with a blocker on (in Firefox the
  console also showed React error 418). The prefix is now `ms-`: classes `ms-*`, the root
  `.ms`, tokens `--ms-*`. A mechanical rename, no behaviour change. Checked against the
  generic rules of EasyList, EasyPrivacy and uBlock filters (none match any class or id the
  app uses); `app/no-ad-classes.test.ts` fails on an `ad`, `ads`, `advert` or `sponsor`
  name from now on.
- **1.67 (2026-11-25)** — **The admin console has a new look and one layout.**
  Presentation only: no loader, query, existing server action, form field name, auth
  check or stored data changed, and there is no migration. The one new write is an
  admin's own console preferences (below), one `app_settings` row per admin. Every admin page renders in a new
  shell, `components/admin/AdminPage.tsx`: the section rail (`AdminNav`, grouped
  Daily / Schedule / Setup / Settings / Tools, a drawer under 960px, foldable to icons
  on a wide screen), a top bar that stays in view, and the page's one heading. The
  breadcrumb header `AppHeader` became `components/AdminTools.tsx` (student finder,
  semester switcher, the other-semester banner, and in the console the signed-in
  email and Sign out). The styles are `app/admin.css` plus one file per area, scoped
  to the shell's `.ad` root, in the same family as the student pages at tighter
  metrics with the laptop (1280px) leading; `components/admin/ui.tsx` is now
  class-based primitives, and `components/ui.tsx` and the old `globals.css` layout
  classes are gone. Accessibility is WCAG 2.2 AA by construction (tested colour
  pairs, one focus ring, a skip link, a title and one heading per page, state never by
  colour alone), and the shared `Modal` now moves focus in, keeps Tab inside and
  returns focus to what opened it, on the student pages too. What a scheduler will
  notice beyond the styling: **settings are in one place per page** (view filters in
  the table's toolbar, a closed "Settings" section with a one-line summary above the
  content, actions beside what they act on); the overview leads with Needs attention
  (six shown, the rest behind "Show N more") beside Response progress, the queues are
  one strip, and Least staffed shifts, Recent submissions and System status are
  closed under "More"; the lists share one toolbar-and-table pattern and Missing
  responses is a table with a section per bucket; a student's page is three columns
  with the legend closed and the rail folded; coverage and Student details start open
  and stay the way the admin last left them (saved to their account); and from 1200px
  the pen button in the rail ("Arrange cards") lets an admin drag the cards between
  columns and resize the columns (each 20% to 60%), saved to their account; the console has a **dark mode**
  (the moon button in the top bar, saved to the admin's account, following the device
  until set); a stored flag on a student's page shows a short line (what the grid or
  the check lines already show is left out; the stored detail is unchanged); the
  coverage card sizes its tables to their numbers instead of stretching them; the
  coverage cell dialog is restyled as an aligned list; the schedule page uses the full width with its settings, run history
  and compare closed; a position is a closed card that opens when it has warnings.
  Every admin tab now has its own title, and page headings were aligned with the rail:
  "Admin" is "Overview", "Non-responses" is "Missing responses", "SL weekend closes"
  is "Weekend closes", "Google Drive connection" is "Google Drive", "Groups & form
  windows" is "Groups and windows", "Positions and shift blocks" is "Positions and
  shifts". On a student's page the hours readout over the grid says "available", not
  "preferred": it totals every shift the student would accept. The system-message preview on the Semester page now shows the notice
  students actually see. See §10b and "Admin design system" in
  `docs/architecture.md`.
- **1.66 (2026-11-25)** — **Switching semesters no longer flashes an error, and a
  crash shows a friendly page.** The header's semester control selected through a
  server action that set the selection cookie and revalidated the layout, so Next
  re-rendered the open page in place with the other semester's data before the
  reload ran; a client component still holding the old semester's state could throw
  there, which showed "a client-side exception has occurred" for a moment. The
  selection is now a route handler, `POST /api/term` (`app/api/term/route.ts`,
  replacing `lib/terms/select-action.ts`, same rules: admins only, the current term
  clears the cookie, an unknown term is refused), and the page reloads only after it
  answers. Separately, the app now has error boundaries (`app/error.tsx`,
  `app/global-error.tsx`, both rendering `components/ErrorScreen.tsx`): any page that
  throws shows "Something went wrong" with Try again (a full reload) and a link home,
  instead of Next's bare error text. The error still goes to the browser console.
- **1.65 (2026-11-25)** — **Travel can stay open after the form closes.** A new
  per-term toggle on the Semester page (`/admin/terms`), "Keep travel open after the
  form closes" (`terms.travel_after_close`, migration `0056`, default off). With it on,
  a student whose group window has closed can still add, edit and remove travel until
  the travel cutoff, but only when the cutoff is after their group's close; every
  other step stays closed, the travel page shows no Continue, and a group's
  post-submit lock still holds its submitted students. The rule is the pure
  `travelOpenPastClose` (`domain/window.ts`); `resolveStudentAccess` returns it as
  `travelOpenUntil`, and `requireEditableStudent(..., "travel")` (the travel actions
  only) lets it through. `/me` shows a "Travel is still open" notice with a link.
  New semesters start with it off.
- **1.64 (2026-11-25)** — **The student form has a new look, built for phones.**
  Presentation only: no rule, route, step order, server action or stored data
  changed. Every student page (`/`, `/signin`, `/me`, `/intro`, `/course-schedule`,
  `/availability`, `/travel`, `/closes`, `/exit`, `/change-requests`, `/dev-login`,
  the magic-link page and the 404) renders in a new shell, `components/student/StudentPage.tsx`: a
  top bar, a numbered step indicator (`StepProgress`, replacing the `WizardSteps`
  breadcrumb, same unlock gate), and each step's main action in a bar that stays at
  the bottom of the screen. The styles live in `app/student.css` and three per-area
  files, all scoped under `.sf`, so **the admin console is unchanged**; admins see
  the new look only on the student pages they open on a student's behalf.
  Accessibility is WCAG 2.2 AA by construction (tested colour pairs, one focus ring,
  44px controls, a label on every field, state never by colour alone, a title and one
  heading per page, errors announced). What a student will notice beyond the styling:
  `/availability` has a legend, each cell state has its own mark, and pressing
  Continue with requirements unmet takes them to the Requirements list instead of
  being a dead button (the server still refuses an invalid save); the upload fields
  are large tap tiles; `/closes` is a list grouped by weekend instead of a two-column
  table; `/intro` and the change-request policy are split into short headed cards with
  the same content; the travel deadline, trips and close slots are written with the
  month ("Jan 15, 2027"), while the return date keeps its short form ("8/17"). The
  system message on `/me` is in the new look; its preview on the Semester page keeps
  the console's card style. Some headings
  and button labels were shortened ("Course schedule", "Travel", "Add trip", "Add
  proof", "Mandatory activities"). See "Student design system" in
  `docs/architecture.md`.
- **1.63 (2026-11-25)** — **Google Form responses skip the availability checks.** The
  form paste import (`docs/form-paste.md`) never brings shift picks over, so a response
  counted as `submitted_via = google_form` was always raising `revalidation_failed`
  for minimum hours, an opening or closing shift, and days spanned. While such a
  response has no availability on file (`availabilityNotCollected` in
  `domain/validation.ts`), `syncRevalidationFlag` now skips those rules and keeps only
  the desired-hours check, which the form does carry. Once availability exists (an
  admin's internal copy, or the student picking shifts in Muster), the rules apply as
  usual. `recordFormResponse` now re-syncs the flag, since the paste's earlier steps
  check the row while it still reads as a Muster response. The per-student Flags card
  shows one neutral "No availability on file from the Google Form" line in place of
  the availability and weekend lines. No schema change. Flags already stored on such
  responses clear the next time the flag is re-synced (re-pasting the response, or
  editing its desired hours or weekend answer).
  - **The travel cutoff moves into the Semester details card.** `/admin/terms` showed
    the travel excusal cutoff and the "Accept late travel" toggle in a card of their
    own, which read as if they applied to every semester. They were already per term
    (`terms.travel_cutoff`, `terms.late_travel_accept`); they now sit in the details
    card with the term's other settings and save with its Save details button, which
    runs `saveTermDetails` and then the existing cutoff and late-travel actions for
    whatever changed. `TravelCutoffPanel` is removed.
- **1.62 (2026-11-25)** — **A system message on `/me`, set per semester.** The
  Semester page (`/admin/terms`) has a System message field and a Message color
  (blue, green, yellow or red) in its details form, saved with the rest by
  `saveTermDetails`. When the current term has a message, students on its roster
  see it as the first card on `/me`, in that colour, with line breaks kept
  (`SystemMessage` in `components/ui.tsx`, which the form also shows as a live
  preview). An empty message shows nothing, which is how it is turned off. A new
  semester starts with no message; it is not copied from the one before.
  Migration `0055` adds `terms.system_message` (varchar 1000, default empty) and
  `terms.system_message_tone` (default `info`); additive, no data change.
- **1.61 (2026-11-25)** — **Two admin page changes, and preview thumbnails.** No
  schema change.
  - **Schedule health starts collapsed.** The Schedule health section on
    `/admin/schedule` (`components/admin/ScheduleHealth.tsx`) is a native
    `<details>` panel that is closed on every load and opens from its heading.
    Nothing about what the page loads changed.
  - **Upcoming travel shows the note and the proof.** Each entry on
    `/admin/travel` (`components/admin/UpcomingTravelRow.tsx`) shows the trip's
    note, clamped to two lines with the full text on hover, and its proof as the
    same click-to-enlarge `EvidenceThumb` the per-student page uses, on the right
    of the entry beside the dates and the resolved checkbox. An entry an admin
    recorded with no proof shows no thumbnail.
  - **Evidence thumbnails are Drive's previews and lazy load.** `?size=thumb` on
    `/api/evidence/[fileId]` (same access check) relays Drive's own preview image
    (`thumbnailLink`, read with the admin grant, then fetched without the token and
    only from `*.googleusercontent.com`, never stored) instead of the
    original, and `?size=preview` a larger one (1200px) for the course schedule on
    the per-student page. The small image is `loading="lazy"`, so a long list only
    fetches the previews scrolled into view, and never an original. A PDF's preview
    is its first page, so the old "PDF" card is gone; the lightbox tries the
    original as an image and opens the PDF viewer if that fails. A file with no
    preview shows a plain file box. One `EvidenceThumb`
    (`components/evidence/`) now serves every admin view and the student evidence
    pages, which keep opening the file in a new tab; their only changes are the
    preview image and the lazy load. A file with no preview there (one just
    uploaded, before Drive has made it) loads the original as before, and shows the
    file box only if that won't load as an image either, as a PDF did before.
  - **A long travel note no longer overflows the per-student Travel card**, and its
    proof thumbnail no longer shrinks.
  - **Layout fixes found in the browser checks.** On `/admin/travel` the proof
    thumbnails line up in one column (the dates column has a minimum width on
    desktop), and at phone width the position drops to its own line under the
    name. A long unbroken URL in a travel note now wraps on the student `/travel`
    page instead of making the page scroll sideways. A long unbroken name on
    `/admin/travel` breaks inside its row instead of pushing every row of its week
    past the card at phone width (the week's grid column has a zero minimum).
  - **The daily digest covers only the current semester.** `runChangeDigest` reads
    the current term once, before it stamps anything, and `loadPendingDigestRequests`
    selects only that term's open, unreported requests. A broken pointer throws, so
    the run stamps and sends nothing (the scheduler logs it). An earlier semester's
    open requests the digest never reported are not emailed after a new semester
    starts; they stay in that semester's queue, and the runbook's first step says so.
    The per-student page still says which semester a linked request is from, since
    the admin following a digest link may have an earlier one selected.
- **1.60 (2026-11-25)** — **The rest of the review's open items (issue #40).**
  Migration 0054, additive.
  - **Sign-ins are counted per semester.** `students.last_seen_at` is one stamp per
    person, so analytics for an earlier semester counted a visit made after a later
    one had started. `term_members.last_seen_at` (migration 0054, nullable) is
    stamped with it for the current term (`auth/last-seen.ts`), and
    `/admin/analytics` reads that. 0054 fills the current term from the stamps
    people already have. The per-student Last seen card is still the person's own.
  - **A person's own form is always the current semester's.** An admin who is also
    on the roster, with another semester selected, was shown and saved their own
    form in the selected one. `requireEditableStudent` and the change-request
    target resolve `currentTermId()` when no one is named, the student pages pass
    the current term to their loaders (`loadStudentForm`, `loadEvidence`,
    `loadFlowState`, `loadWizardNav` and `loadHighDemandCells` now take the term),
    and `?student=` on a student page keeps the selected one. Naming yourself
    (`?student=<own email>`, or picking yourself on the change-request form) is on
    behalf like anyone else, so it is the selected one too. The change-request
    panel's reads follow the same rule as its write: the panel sends no email when
    nobody is picked, and the server then reads the session's own requests and
    shift times in the current term. Nothing changes for a student, whose working
    term already was the current one.
  - **A retried send is one email.** `sendEmail` now gives every email an
    `Idempotency-Key` made from the message itself (recipient, sender, subject,
    text, html, cc and reply-to as sent), so a send that timed out after Resend took
    it and is sent again within about a day (Resend keeps keys 24 hours) is one
    email, for every feature. Past that it is a new email; nothing guarantees
    against a duplicate beyond the key's lifetime. A caller
    that means to send the same message again passes a `sendId`: the schedule email
    passes the dialog's request id (a double click is one email, reopening the
    dialog is a new one) and the test send a fresh one each press. The digest and
    magic links pass none, so a retry of the identical digest batch within a day
    is one email. The digest still tries every recipient when one fails, and
    stamps the requests reported once at least one recipient was sent it, even if
    another send failed: a recipient whose send failed misses that digest, and the
    requests stay in the admin queue. Holding the batch back instead would send
    everyone else the whole growing list every day for as long as one address
    kept failing. Only a run that reached nobody leaves the batch for the next
    run (`changes/digest.ts`).
  - **`updateSubmission` cannot be reached without the gate.** It takes the
    result of `requireAdminIn` (`AdminInTerm`, which only that gate makes) and
    works in the term it proved.
  - **`assignCloseClaim`** takes the page's term and gates with `requireAdminIn`,
    as do the change-request panel's two reads when someone is picked.
  - **Row-id admin actions.** All of them in groups, positions, schedule, closes
    and W2W were checked and already look their row up inside the working term.
    `dismissFlag` and `setTravelResolved` did not, and now do. So do the three
    change-request row actions: the admin queue, its counts and the per-student
    list show only the selected semester's requests, and starting a new semester
    does not carry open requests into it, so they stay in the earlier semester's
    queue. The row actions also take the page's term and gate with
    `requireAdminIn`, so a tab left on another semester is told to reload rather
    than that the request no longer exists. The daily digest still reports every
    semester's.
  - **A digest link to another semester's request says so.** `changeRequestAdminPath`
    adds `?request=<id>` (the `#` anchor stays), and when it names one of the
    student's requests from a semester other than the selected one, the per-student
    page shows "This request is from <semester>." with a button to switch to it
    (`requestInOtherTerm` in `changes/data.ts`, looked up within that student).
  - **The last managed-sheet race.** A sync replacing a deleted sheet shared one
    in-flight resolution with plain lookups, so it could join a lookup that had
    already read the dead id, get it back and fail. Replacing now has its own
    flight per dead id (`upsertManagedSheet` in `drive/relay.ts`), shared only with
    other syncs replacing that same id: it re-reads the cached id, uses it if
    another sync already replaced the sheet, and otherwise creates one and caches it
    before writing. It never searches Drive by name, and a second 404 fails the sync
    rather than looping. The retry that papered over this is gone.
- **1.59 (2026-11-25)** — **What the 1.58 review left open (issue #40).** No schema
  change and no migration.
  - **Calls out of the app have a time limit.** No call to Drive, Sheets or Resend
    had one, so a hung call held its request open, and with it every upload or
    sync sharing its folder or sheet resolution. `driveFetch` (`drive/api.ts`)
    gives each Drive and Sheets call 30 seconds, 120 for one carrying file bytes;
    the access-token refresh gets the same 30 through the auth client's
    `transporterOptions`; a Resend send gets 30. A call that runs out throws, and
    the caller's existing failure path handles it.
  - **Duplicate sheets.** A managed sheet's id was cached only after its first
    write, so a sync starting in between searched Drive by name and could miss a
    sheet made a moment earlier. The id is now cached inside the shared
    resolution, before any write. A sheet found deleted is replaced through the
    same shared step: two syncs that find it gone together make one replacement,
    and one that arrives later uses it (`upsertManagedSheet`, `drive/relay.ts`).
  - **Calendar days read a day early west of UTC.** Drizzle's `date` column reads
    the stored day as midnight UTC, while the app writes and reads these days in
    the local frame, so `students.hired_on` showed the day before on a host west
    of UTC. Production runs in UTC and was never affected. `hired_on` and the
    travel `start_date` and `end_date` now use a `calendarDay` column type
    (`db/schema.ts`) that is local midnight in both directions, and the three
    copies of the travel readers' `toIsoDate` are `localDay`. Checked on a real
    MariaDB in UTC, Los Angeles, Tokyo and Kiritimati; the old type failed the
    same check in Los Angeles.
  - **`startNewTerm` has a unit test** (`admin/start-term.test.ts`): the four
    refusals, the id choice, what is copied under new ids, aliases followed to
    their target in mappings, the W2W map, the params and the roster, the two
    groups, and who is carried into which group.
  - The roster import summary already lists every close it freed, including those
    of a Shift Lead the sheet moved to another position, which are freed without
    a prompt. The `closesReleased` comment now says so.
- **1.58 (2026-11-25)** — **Semester domains: review fixes before release (issue #40;
  `docs/semester-domains-plan.md` §18).** A security and correctness review of the
  branch before its first deploy. What it found, and what the code does now:
  - **Aliases and the W2W map.** Making a position an alias re-pointed the W2W
    mapping of the same W2W id in every term, because every term holds the same W2W
    ids. `repointW2wMappings` (`positions/actions.ts`) now also matches the source
    position, so only that term's mapping moves.
  - **One term per action.** React `cache` memoizes only during a render, so inside
    a server action every `workingTermId()` call read the pointer again. An action
    in flight while a semester started could gate in one term and write in the
    other, and several actions awaited that pooled read inside an open transaction:
    a request holding one connection while it waits for a second, which can starve
    the 10-connection pool. The rule now: an action or route handler resolves the
    term once, before any transaction, and passes it down; a transaction body never
    resolves it (`terms/working.ts`, `positions/actions.ts`, `persistAvailability`).
  - **Whole-term actions check the page's term.** `createPosition`,
    `createPositionForTitle`, `createGroup`, `runDefaultAssignmentSweep`,
    `saveScheduleParams`, `saveScheduleRunSnapshot` and `deleteW2wMapping` named no
    row of the term, so a stale tab could act in the other one. They now take the
    rendered term and gate with `requireAdminIn`. Hand edits to a schedule only
    accept shift blocks of the run's term.
  - **Position ids are random.** A new position got a slug of its name as its id,
    which had to be unique across every term. It gets a random id now, so a name is
    only compared within its term. `slugifyPositionId` is deleted.
  - **Test accounts.** Deleting one deletes the person in every term, so it is
    refused unless the address is a synthetic test address. The per-term schedule
    check that guarded real addresses goes with it. Starting a semester carries only
    synthetic test addresses into the new test group; a real student in the old one
    carries over only if on the roster, with no group, like everyone else.
  - **Drive.** A term's folder was found by name before it was created, so a
    semester restarted under a reused name adopted the earlier one's folder and
    sheets. Folders are now created on first use and cached, never looked up by
    name, and concurrent first writes in a new term share one in-flight creation
    (`drive/relay.ts`).
  - **`/api/health`** reads the current-term pointer, so a broken pointer fails the
    deploy check instead of passing on a bare connection.
  - **Close dates are unique per term** (migration **0053**,
    `close_slots_term_date_unique`), not across all terms. Generating closes for a
    restarted or overlapping semester used to fail on a duplicate key. Migration
    **0052**'s fill now also covers a term whose config holds an explicit JSON null
    for the excluded titles. That cannot occur when 0037 to 0053 run in one deploy;
    it protects databases where the newer code ran first, such as dev databases.
  - **Deploy and rollback docs corrected** (`docs/deploy.md`). The old image never
    serves a migrated database: compose stops it before `migrate` runs, so the site
    is down until the new container answers (about 15 seconds for this release).
    After 0051 no image from before 1.57 works, so v1.47 is the only rollback
    target; the rollback and roll-forward SQL is written out and was rehearsed on a
    migrated copy of production. New: a runbook for a failed or hung `migrate`, and
    the backup restore limited to Muster's database (`--one-database`).
- **1.57 (2026-11-25)** — **Semester domains, Phase 7: contract (issue #40;
  `docs/semester-domains-plan.md` §4, §17).** Everything that was kept only so the
  release before terms could still run is removed. No behavior changes.
  - **`students` is only the person.** Its `position_id`, `on_roster`,
    `roster_title`, `group_id` and `group_assigned_auto` columns are dropped
    (migration **0051**). They moved to `term_members` in 1.48 and 1.51 and nothing
    has read them since; the writes that kept them in step are gone
    (`terms/members.ts`, `groups/membership.ts`, `syncRetiredRosterColumns`,
    `isCurrentTermSql`).
  - **Retired settings** (migration **0052**, data only). A term with no excluded
    titles of its own used to fall back to the pre-term `excluded_roster_titles`
    setting; each such term now has that list saved on it, so every term excludes
    exactly what it did, and the fallback is gone. Then the rows nothing reads are
    deleted: `travel_cutoff`, `late_travel_accept`, `excluded_roster_titles`, and
    the Drive ids and engine params that 0046 and 0047 copied to per-term keys.
  - **Rollback.** After this release no image from before 1.57 runs against the
    database: v1.47 and 1.48 to 1.50 read the dropped columns, and 1.51 to 1.56
    still write them, so their roster, position and group writes fail. v1.47 is
    the only rollback target, with the rehearsed steps in `docs/deploy.md` (1.58).
    (This bullet first said the old image keeps serving for a few seconds after
    `migrate`. That was wrong: the old container is stopped before `migrate`
    runs, so the site is down instead.)
- **1.56 (2026-11-24)** — **Semester domains, Phase 6: starting a new semester
  (issue #40; `docs/semester-domains-plan.md` §2.4, §2.5, §2.9, §16;
  runbook `docs/semester-rollover.md`).** The Semester page gains **Start a new
  semester**: a name, a first and last day, the name typed again, and one
  action (`startSemester` over the plain `startNewTerm` in
  `lib/admin/start-term.ts`). In one transaction it creates the term (id a slug
  of the name, travel cutoff the day before the first day, new hire date three
  months before it), copies the current term's configuration as new rows with
  new ids (positions, live shift blocks, title mappings, how the tracker is
  read, the W2W position map, the engine params), copies
  everyone on the roster into it with their position and **no group**, creates
  its Default and Test accounts groups and carries the test accounts over, gives
  its Shift Leads a close requirement, and makes it current. **Nothing of the
  earlier term changes.** Students move at once and their form is closed until
  an admin opens a group. It always acts on the current term, whichever one the
  admin is working in, and a second start from a stale page is refused.
  - **Not copied:** responses, proofs, travel, groups and windows, closes,
    schedules, plans, position return dates, retired blocks and aliases (what
    pointed at an alias follows it to its target).
  - **Making an earlier semester current again** (`makeSemesterCurrent`), shown on
    the Semester page while working in a term that is not current. It undoes a
    start made by mistake. Only the pointer moves. It asks first when the term
    being left already has responses.
  - **Engine params are per term** (migration **0047**, data only: the saved value
    is copied to `schedule_params:<term>`; the old key is kept for a rollback).
  - **Closes per Shift Lead carries forward.** The number is a setting (the
    Semester page), and a new term takes it from the term before; every lead
    starts the new term on it. A number an admin gave one lead does not carry
    over. No code holds the number: migration **0050** drops the column default
    of 3 that 0045 used to seed fall's setting, so the 3 exists only as fall's
    saved value.
  - **Analytics:** "signed in" counts visits since the term was started. The
    first term was never started from the app, so migration **0048** clears the
    start stamp 0037 gave it and every visit counts there, as before.
  - **Switching semesters reloads the page**, so no form keeps the other
    semester's values. (1.55 refreshed in place, which left the Semester page's
    form showing the previous semester.)
  - **Also in this release:** every admin write that names a person by email
    carries the semester check from 1.55 (listed there).
  - **The `term_id` column defaults are dropped** (migration **0049**, metadata
    only). An insert that forgot its term now fails instead of being filed under
    fall. From this release on, an image older than 1.48 cannot insert into the
    term-scoped tables, so a rollback to one needs the defaults put back first
    (`docs/deploy.md`). A deploy is not affected: the old container is stopped
    before `migrate` runs (corrected in 1.58).
- **1.55 (2026-11-24)** — **Semester domains, Phase 5: working in a selected semester
  (issue #40; `docs/semester-domains-plan.md` §2.6, §2.9, §15).** Until now every
  page and action read "the current term". Two terms are now named apart. The
  **current term** is the one students fill in (`app_settings.current_term_id`). The
  **working term** is the one a request reads and writes: always the current term
  for a student, and for an admin the term they selected in the header, or the
  current one when they selected none. One resolver decides it
  (`workingTermId()` in `lib/terms/working.ts`, which replaces `lib/terms/current.ts`);
  every loader and action that called `currentTermId()` now calls it, and nothing
  else changed in them. **With one term in the database nothing looks or behaves
  differently**: the header shows the term's name as plain text, as before.
  - **Selecting.** With two or more terms the name in the admin header becomes a
    control. The choice is an httpOnly cookie holding a term id, written only by
    `selectTerm` (admin-gated, the term must exist), lasting 30 days. It is only a
    request: it is honoured for an admin and for a term that exists, and ignored
    for everyone else, so a student who sends it still gets the current term.
    Admin status is recomputed per request as before. Selecting the current term
    clears the cookie. Work with no request behind it (the digest scheduler, the
    scripts) follows the current term.
  - **Every term is fully editable by an admin who has selected it**, the roster
    import included. A banner runs across the top of every page while the working
    term is not the current one, naming both, with one click back.
  - **A tab left on another semester cannot write to the wrong one.** Tabs of one
    browser follow each other (a tab that sees the selection change reloads). The
    server is the authority: a row id from the client is already looked up inside
    the working term, and the actions that act on a whole term and name no row
    now send the term their page was rendered for and are refused when it is not
    the working term (`requireAdminIn`): the roster import, the W2W plan import,
    generating and clearing a schedule, generating the close inventory, setting
    close requirements, and saving the semester's details, travel cutoff,
    late-travel switch, excluded titles and tracker reading. So does every admin
    write that names a **person by email**, because the same person is in every
    term: marking scheduled, notes, requested hours, the admin's copy of
    availability, evidence and travel added for someone, a change request sent
    for an employee, a position or group change, schedule edits, deleting a
    response and the schedule email.
  - **Confirmations name the semester**: generating and clearing a schedule, the
    roster import's result and its absence-guard override.
  - **An import into an earlier term changes only that term's roster.** Names, the
    international flag, hire dates and the admin list follow the current term, so
    an old tracker cannot overwrite them; a person not seen before is still added.
    The retired `students` roster and group columns mirror the current term only.
  - **Drive per term (§12).** Each term has its own folder under the Drive root,
    named after the term, holding its own `proofs/` folder and its own three
    sheets; sheet sync and proof uploads act on the working term. The cached ids
    are stored per term (`responses_sheet_id:2026-fall`). Migration **0046** (data
    only) copies fall's ids to its own keys and records that fall's files stay at
    the root, so **nothing in Drive moves or is renamed**. The old keys are kept
    for a rollback.
  - **Not in this phase:** creating a second term (Phase 6), so on production the
    control does not appear yet. A term's Drive folder is not renamed when the
    term is.
- **1.54 (2026-11-24)** — **Semester domains, Phase 4 (second part): the Closes page
  rebuilt (§18a; `docs/semester-domains-plan.md` §2.8, §14;
  `docs/wireframes/admin_closes_v2.html`).** This is where a lead's own number is
  edited. **Shift Lead progress** is now a collapsible table: required, picked and a
  status pill ("Short by 2", "Done", "Over by 1") per lead, a number box that saves
  when you leave it, checkboxes with "Set closes to" for several leads at once, and
  All / Short / Over filters. Its one-line summary stays visible when collapsed, and it
  opens expanded only when someone is short or over. **Closes** are grouped by weekend
  under a month heading that carries the year, Friday beside Saturday. Each assigned
  lead is a chip with its own remove control, each open spot a dashed placeholder, and
  the first open spot is the "Add a lead" picker, which assigns on select. A pill
  shows a close as full, with room, or over. Removing a close moved into a row menu,
  behind the same confirmation. The inventory form and the Google Sheet controls sit
  behind "Inventory and Google Sheet" once an inventory exists. The old seven-column
  `CloseClaimsTable` is deleted. No rule changed and there is no migration.
- **1.53 (2026-11-24)** — **Semester domains, Phase 4 (first part): a close requirement
  per Shift Lead (§9, §18a; issue #40, `docs/semester-domains-plan.md` §2.8, §14).** Every
  lead owed exactly 3 weekend closes, a constant in a dozen places, with no way to say a
  lead promoted in November owes fewer. Now the **term carries a default**
  (`terms.close_requirement`, 3 for fall, edited on the Semester page as "Closes per
  Shift Lead") and **each lead has their own number** (`close_requirements`, one row
  per lead per term). A row is made with the default as it stands at that moment and
  never follows it afterwards. The constant `REQUIRED_CLOSE_CLAIMS` is gone; the claim
  limit, the submit gate, the closes step, the `/me` card, the per-student page, the
  feasibility warning and the lead list all read the lead's number. **Rules:** a lead
  may hold up to their number and no more; they can submit once they hold **at least**
  it (it was "exactly 3", and "at least" is what makes lowering a number safe); a
  number of 0 hides the closes step from that lead; lowering a number releases
  nothing. A lead with no row yet reads as the term default, never as owing nothing.
  Rows are made by one idempotent statement (`ensureCloseRequirements`) at the end of
  a roster import, on a position change into a closes position, when a test account
  is created, and when the inventory is generated. Migration **0045** adds the column
  and the table and gives every current lead a row of 3, so **nothing changes for
  anyone** until an admin edits a number. The `Muster SL Closes` sheet gains a second
  table, one row per lead with required, picked and status. **Not in this part:** the
  rebuilt Closes page, which is where an admin edits one lead's number or several
  together. The action behind it (`setCloseRequirements`) is written; the page waits
  on its mockup (`docs/wireframes/admin_closes_v2.html`) being agreed.
- **1.52 (2026-11-24)** — **A lead who changes position gives their closes back (§4.2,
  §18a).** Until now only leaving the roster released weekend closes: a Shift Lead moved
  to another position kept claims on closes they would never work, and those seats read
  as taken. Now a move from a position that picks closes to one that does not **opens up
  that person's closes from today on**, in the same transaction as the move. Closes
  already worked stay as the record, the same line a departure with no leaving date
  draws. It lives in the shared position-change routine (`applyPositionChange`), so it
  holds for every way a position changes: the roster import, a move by hand on the
  per-student page, a title mapping and a ghost resolution. Unlike a departure with no
  date it does not stop to ask, since the sheet (or the admin) has said outright that
  the person is no longer a lead. The import summary lists the closes under "Closes
  opened up", the per-student move reports the count, and the `position_change` flag
  says how many were opened up. A move into a lead position, or between two positions
  that both pick closes, touches nothing.
- **1.51 (2026-11-24)** — **Semester domains, Phase 3: the roster per term (§4.2, §9,
  §13; issue #40, `docs/semester-domains-plan.md` §2.3, §13).** Still one term, and with
  one term nothing changes for anyone. A person's **position, roster flag and tracker
  title move off `students`** onto their row in `term_members`, the table that already
  held their group (it was `group_members`; migration `0044` renames it, adds the three
  columns and gives every person a row). This is what lets an earlier semester keep its
  own roster while a new one is collected, and take a roster import of its own.
  (1) **Readers.** Every query that asked who is on the roster or what job someone
  holds now goes through `lib/terms/scope.ts`: `memberOf(termId)` (the join),
  `memberOfSubmission()`, `rosterOf(termId)` and `onRosterStudent(termId)` (moved from
  `roster/lookup.ts`, now term-aware). `findStudentByEmail` returns the person with
  their place in the current term. Lists of a term's people use an inner join, so
  someone who was never part of a term does not appear in it. (2) **Writers.**
  `lib/terms/members.ts` is the one writer (`enrollMember`, `setMemberPosition`,
  `takeOffRoster`), used by the roster import, the three position-change paths, test
  accounts and the dev scripts. The roster import reads and changes only the roster of
  the term it runs in. (3) **Rollback.** `students.position_id`, `on_roster` and
  `roster_title` stay and are written in step, so the release before the terms work
  still runs against the migrated schema. In code they are named `legacy*`, so a new
  read of them does not compile. The contract migration drops them. (4) **Sign-in**
  reads the person only (`findPersonName`), never the term. Verified by running every
  loader on a real MariaDB before and after (identical), exercising each writer, and a
  two-term check; the record is §13 of the plan.
- **1.50 (2026-11-23)** — **Hire dates are calendar days in every timezone (§9, §13).**
  A fix, no migration and no data change. `students.hired_on` is a `date` column the
  driver writes and reads as LOCAL midnight, but three places treated it as a UTC
  instant. (1) **The per-student page showed every hire date one day early** in
  production: the server runs in UTC and the page converted the value to Central.
  It now shows the stored calendar day. (2) **`isReturningStudent`** compared instants
  against a UTC-midnight cutoff; it now compares the hire date's `localDay` to the
  term's `new_hire_cutoff` string, so someone hired exactly on the cutoff reads as a
  new hire under any server clock (the deferred item in
  `docs/generator-constraints-fairness-plan.md` §9.2). (3) **`parseHireDate`** built
  UTC midnight, so an import run in a process west of UTC (the CLI on a Central
  machine) stored the day before the sheet's date; it now builds local midnight. The
  leavers' Resignation Effective Date is read the same way. In a UTC process (the
  production container) only (1) changes anything. A roster imported from a Central
  machine before this holds dates a day early, and the next import corrects them.
- **1.49 (2026-11-23)** — **Semester domains, Phase 2: the Semester page, and fall
  leaves the copy (§8, §9, §10a; issue #40, `docs/semester-domains-plan.md`).** Still
  one term. No migration. (1) **`/admin/terms` ("Semester").** Edits the current
  term's name, first and last day, new-hire date and schedule note
  (`saveTermDetails` in `lib/admin/term-actions.ts`, checked by the pure
  `domain/terms.ts`). The travel cutoff panel and the late-travel switch moved here
  from `/admin/groups`. Changing the first day never moves the cutoff; it stays
  where it was set until an admin changes or resets it. A name another term already has is refused. Like
  every write, it resolves the current term itself. (2) **The admin hub's
  "Configuration" and "Email" groups became "This semester" and "All semesters"**,
  and the current term's name shows beside the student finder on every page an admin
  opens. (3) **Roster settings on `/admin/roster`.** The sheets to read, the leavers
  sheet, the titles that mean admin and optional column names are edited there and
  stored in `terms.roster_config` (`setRosterReading`). A named column is matched
  exactly and must be present, including a named start date; a blank one is found as
  before. With nothing saved the import reads exactly as it did. (4) **Schedule
  email: `{{term}}`.** The default subject and body use it instead of "Fall 2026",
  and the preview, the test send and the real send fill in the current term's name. A
  saved custom template is not rewritten; the Semester page warns when the saved
  subject or body contains another term's name. (5) **Form paste:** a pasted travel
  date takes its year from the current term's start date (`termYearFor`) instead of
  the year the form was answered. For a September start the result is the same:
  August through December is that year, January through July the next. (6) **Close
  dates show the year** ("Fri Sep 4, 2026"), which closes that part of roadmap 7.3.
  (7) **CSV download names carry the term**: `muster-responses-<term>-<date>.csv`,
  `muster-schedule-<term>-<date>.csv` and `muster-w2w-<term>-week-a.csv`. (8) Copy:
  the change-request placeholder and the cutoff alert no longer say "9/1" or point at
  Groups. **Still to come:** close requirements per Shift Lead (Phase 3) and starting
  a new semester (Phase 4).
- **1.48 (2026-11-23)** — **Semester domains, Phase 1: everything is scoped to a term,
  with no change in behavior (§9, §13, §18a; issue #40,
  `docs/semester-domains-plan.md`).** Muster was built for one cycle. This release puts
  the **term** under the data so a later release can start a new semester; with the one
  term that exists (`2026-fall`, "Fall 2026") the app reads and writes exactly as
  before. (1) **`terms` and the pointer.** A `terms` table and one `app_settings` row,
  `current_term_id`. `lib/terms` resolves it: `getCurrentTermId(db)` for code that
  holds a handle (the roster import, the position-change path, the scripts) and a
  per-request `currentTermId()` for loaders and actions. No server action takes a term
  from the client, so nothing can write to another term, and a missing pointer throws
  rather than reading every term. (2) **One submission per student per term.**
  `submissions` gains `term_id` and its unique key becomes (student, term). Every
  submissions query goes through three predicates in `lib/terms/scope.ts`
  (`submissionOf`, `submissionOfStudent` for the roster left-join, `submissionInTerm`);
  a source-scanning test fails on any statement that uses none. (3) **Closes, runs,
  plans, change requests.** `close_slots`, `schedule_runs`, `shift_plans` and
  `change_requests` carry the term. Claims scope through their slot, so only this
  term's closes count toward a lead's limit; "the current run", "the current plan" and
  the ten-run retention are per term. The request form lists the current term; the
  admin queue and the per-student page still show every term, so an open request is
  never lost. (4) **Groups.** `groups` carry the term (name unique within it) and a
  `kind` (`default`, `test`), and membership moves from `students.group_id` to
  `group_members`. The test-accounts group is found by its kind, not the `dev-test` id.
  (5) **Positions and roster handling.** `positions`, `shift_blocks`,
  `roster_title_mappings`, `w2w_position_map` and `roster_imports` carry the term.
  `positions.picks_closes` replaces the hardcoded `shift-lead` id everywhere (closes
  step, claim gate, lead list, delete and alias guards, the generator's deferred
  weekend close, the statistics), which also closes the roadmap 7.5 double-booking
  note. The roster import reads its sheet names, admin titles and excluded titles from
  `terms.roster_config`, with today's values as the defaults. The cross-coverage
  pool's code default is now empty and the stored engine settings name the two fall
  positions, so the statistics are unchanged. **Migrations 0037 to 0043 are
  expand-only:** every new `term_id` has a database default of `2026-fall` (the Drizzle
  schema declares none, so an insert that forgets the term does not compile), new
  unique keys are added before old ones are dropped, and the retired
  `students.group_id` / `group_assigned_auto` columns and `excluded_roster_titles`
  setting are still written. The previous release therefore runs unchanged against the
  migrated schema, which was verified by running both versions' loaders against the
  same MariaDB data. (6) **The fall dates and rules are the term's.** Migration 0043
  moves the travel cutoff and the late-travel switch from `app_settings` onto the term
  (the two old keys are still written, never read), and adds the new-hire cutoff and
  the schedule note. `getTravelCutoff` / `getLateTravelPolicy` read the term;
  `isReturningStudent` takes the term's cutoff instead of deriving June 1 from the
  clock; the generator's late-start threshold is the term's start date
  (`DEFAULT_SEMESTER_START` is gone); the close inventory form defaults to the term's
  start and end (`defaultCloseSemesterRange` is gone); and the exit page shows the
  term's note. For fall every value is what it was. One deliberate difference: the
  cutoff default no longer follows the calendar year, so it stays September 1, 2026
  after New Year instead of sliding to September 2027. The cutoff panel on
  `/admin/groups` still edits it; its copy no longer says "September 1". **Deferred to
  later phases:** a screen to edit the term's name, dates, new-hire cutoff and note
  (the Semester tab), per-term engine settings and Drive folders (with "start a new
  semester"), and dropping the defaults and the retired columns and keys (the contract
  release).
- **1.47 (2026-11-22)** — **Missing email config stops a production boot, and the grid
  won't place a departed student (§14, §10a; issues #10, #18).** (1) `env-guard.ts` now
  refuses to start production when `RESEND_API_KEY` is empty or `EMAIL_FROM` is not a
  sender address (`addr@domain` or `Name <addr@domain>`). `EMAIL_FROM` loses its
  baked-in `re.hauge.rocks` default, so the sender is always deploy configuration. The
  hub's `email-no-key` danger could only fire in production, which can no longer boot
  that way, so it and the snapshot's `resendConfigured` / `isProduction` fields are
  removed. (2) `runChangeDigest` counts a recipient as reached only on a `sent` outcome:
  when every message was only logged (no key) or blocked by the test-recipient guard,
  the requests stay unstamped and the run returns `not-delivered`. The last-run stamp
  still lands, since it proves the scheduler fired. (3) `applyScheduleEdits` refuses a
  batch that adds a shift for a student who is not on the roster (`onRosterStudent()`, in `lib/terms/scope.ts` since 1.51),
  closing the hole 1.26 named. Removals and the clear-schedule button stay allowed.
  **Test accounts** (the synthetic domain, `isTestAccountEmail`) are exempt and can be
  placed on purpose: the same on-roster filter keeps their rows off the schedule page,
  coverage, the sheet and the W2W export, so they show only on the account's own page.
  Generation leaves them out of the previous run's rows, so a regenerate clears them
  rather than reporting the account as having left the roster, and deleting a
  synthetic-domain account no longer refuses over its shifts (they cascade; other
  test-group members keep the guard). (4) The per-student schedule email stamps
  `scheduleEmailSentAt` (and the scheduled mark) only on a `sent` outcome: a send that
  was only logged says so and records nothing. It also refuses a test account, whose
  address can't be delivered to.
- **1.46 (2026-11-21)** — **Google Form paste import (`docs/form-paste.md`).** Students who
  answer the Google Form instead of Muster can be brought in by copy and paste, with no
  link between the sheet and the app. A bound Apps Script on the response sheet
  (`integrations/form-sheet/`, **Muster > Copy response for Muster**) copies one row as
  `MUSTER-FORM v1` plus JSON, keyed by developer metadata on each column, with the uploads
  embedded (originals, or Drive's 2400 px render for large images and HEIC). On
  `/admin/students/[email]`, **Paste form response** checks the paste (version, and that
  the email is this student's), previews every change next to what's on file with a
  checkbox each (matching answers, already-imported files, and travel already on file
  start unchecked), and Apply runs the checked steps through the existing on-behalf
  actions, reporting each result. Pure parsing and planning live in
  `lib/admin/form-paste.ts`, the step runner in `lib/admin/form-paste-apply.ts`. A pasted
  response **counts as a response**: the new additive column `submissions.submitted_via`
  (`muster` default | `google_form`, migration 0036) is set with status submitted and the
  form's timestamp as `submitted_at` (`recordFormResponse`; refused when the student
  already submitted in Muster), shown as a "via Google Form" tag in the response list and
  the student header. Preferred name, opening/closing preference, unkeyed questions, and
  uploads that couldn't be copied go into the **scheduling notes** as plain lines, and
  each imported upload leaves a footer line `form-file: <form driveId> -> <muster fileId>`
  so a re-paste skips files still attached. Travel ranges (`MM/DD-MM/DD`, year from the
  form timestamp) become entries, with proofs paired **in order, best effort**; a range
  with no proof is stored **not excused** (`addTravelRequest` takes `excused=0` on behalf).
  Those entries read "not excused (no proof)" rather than late everywhere (new
  `travelStanding` in `domain/travel.ts`: unexcused with proof is late, without proof is
  unproven) and don't count toward `travel_late`. The upload actions now return the new
  `fileId`. The roster position is never written; a mismatch with the form's answer is a
  warning.
- **1.43 (2026-11-01)** — **Dependency security update + full-app security audit.** All 57
  open Dependabot alerts (5 critical, 27 high) are resolved in the lockfile: `next`
  15.5.19 → **15.5.28** (staying on the 15.5 backport line; the image-optimizer and
  Windows RCEs, Server Action SSRF/DoS, and cache-confusion fixes), `next-auth`
  beta.31 → **beta.32** (`@auth/core` 0.41.3: the homoglyph-`@` email check, fail-open
  config errors, provider-bound OAuth check cookies), **zod 3 → 4** (only `lib/env.ts`
  uses it: `z.url()` and `refine({ error })`; validation still fails closed),
  `sanitize-html` 2.18.1, `mysql2` 3.24.6, `vitest` 4.1.12 / `vite` 8.3.5, `sharp`
  0.35.5, and in-range bumps of `nanoid`, `js-yaml`, and `brace-expansion`. Four
  transitive pins are lifted through `package.json` `overrides`: `postcss` under `next`
  (Next pins 8.4.31), `uuid` 11 under `exceljs` (it only calls `v4`), `esbuild` 0.25
  under the unused `@esbuild-kit` loader drizzle-kit still lists, and `brace-expansion@1`.
  Left as is: npm audit's one moderate `minimatch` globparts DoS (GHSA-g3hv-75wg-m249,
  not a Dependabot alert), reached only through eslint and exceljs's zip writer with
  fixed patterns; its fix is an API-breaking major for those consumers. A **full-app
  security sweep** (the `security-review` method over the whole codebase plus the 0.26
  checklist) found **no HIGH or MEDIUM issues**. Re-verified: server-side
  `hd=wisc.edu`, per-request admin recompute, atomic single-use hashed magic links,
  the dev-login triple gate + production env guard, a server-side admin or ownership
  gate on every server action and route handler, the evidence proxy's ownership check
  + type allowlist + `nosniff`, CSV formula-prefixing and RAW Sheets writes, Liquid
  `outputEscape` + the sanitize-html allowlist on the schedule email, parameterized SQL
  only, AES-256-GCM with random IVs, constant-time cron auth, Drive OAuth state checks,
  and the Apache headers / container hardening.
- **1.42 (2026-11-01)** — **Drive deletes go to the trash (§12).** Every Drive delete
  the app makes (replaced or removed proofs, deleted responses, change-request proofs,
  test-account cleanup, the connection test's file) used to be a permanent `DELETE`.
  `deleteFile` (`drive/api.ts`) now sets `trashed: true` instead, so a file can be
  restored from the Drive trash until Drive empties it (30 days). It stays within the
  `drive.file` grant. A restored file does not reappear in the app, since its row is
  still gone.
- **1.41 (2026-11-01)** — **Ctrl+Enter saves the text dialogs on `/admin/students/[email]`
  (§10a).** The Scheduling notes and Student notes editors, the extracurricular details
  dialog, and the change-request Edit dialog save on Ctrl+Enter (Cmd+Enter on a Mac) as
  well as the Save button; a plain Enter still adds a line. The shared
  `submitOnCtrlEnter` (`components/ui.tsx`) clicks the form's submit button, so a save
  already in flight (button disabled) is never sent twice. The schedule email dialog is
  left out on purpose: a keystroke should not send an email.
- **1.40 (2026-11-01)** — **A "Multiple" shift-time quick insert on `/change-requests`
  (§3.1).** The pills under the shift-time box offered only the targeted person's own
  block spans, so a request about several shifts had to be typed out. `shiftTimeOptions`
  now always ends with `MULTIPLE_SHIFT_TIMES` ("Multiple"), whatever the position, and
  it is the only pill for someone without a position. It inserts like any other pill.
- **1.39 (2026-10-22)** — **A last-resort "Clear from schedule" button on
  `/admin/students/[email]` (§10a).** The per-student grid's schedule mode has always
  refused a one-click Clear (wiping a schedule should not be one click inside the grid),
  but a student's rows sometimes need to be gone in a way removing them cell by cell
  isn't worth. `clearStudentSchedule(studentEmail)` (`src/lib/schedule/manual.ts`)
  deletes every `schedule_assignments` row the current run holds for that student in one
  `DELETE`, skipping the `applyScheduleEdits` batch machinery entirely since a pure
  removal can never trip the day-conflict or labor rules that exist to guard additions.
  `ClearStudentScheduleButton` shows only when the student actually holds current-run
  rows, as a quiet two-step inline confirm under the Student details card. Their
  availability response and `shift_selections` are untouched; only the current
  schedule's rows for them are gone, and the next Update schedule can re-place them.
- **1.38 (2026-10-22)** — **The per-student coverage card is condensed (§10a).** The
  card on `/admin/students/[email]` sits in a narrow column, so it drops the Target
  column and the Night/Evening/Close pills and tightens cell padding, needing less
  horizontal scrolling for a single position's shifts. `CoverageGrid` takes an opt-in
  `compact` prop alongside the existing `stacked` one; `/admin/schedule` doesn't set it
  and is unchanged.
- **1.37 (2026-10-20)** — **The student finder moves into the page header (§10).** The
  hub's quick-search now lives in the shared `AppHeader`, on the right of the breadcrumb
  row, so an admin can jump to any student from every page that has the header,
  student-facing pages included (an admin walking the form sees it too). `AppHeader`
  becomes an async server component: it resolves the session and reads the on-roster
  names (`listRosterNames` in `roster/lookup.ts`) only for an admin, so the roster never
  ships to a student's page. The component moves from `components/admin` to
  `components/StudentQuickSearch.tsx`, since the header is form-core code and may not
  import the console. The landing page `/` renders the header for admins only, so
  students see it unchanged, and the form pages' dead-end notices (not on the roster, no
  group, no position on `/availability`, `/course-schedule`, `/travel`, `/closes`) gain
  the header they were missing. Mobile: under 640px the finder takes its own full-width row,
  and on touch screens the input is 16px (no iOS zoom on focus), results are taller tap
  targets, and the `/` hint is hidden. Layout moved from inline styles to
  `globals.css` (`.app-header`, `.student-search-*`) for the media queries.
  **Same release: admins are forwarded from `/me` to the dashboard.** For an admin with
  no roster row, `/me` only leads to `/admin`, so its button now takes them there after
  4 seconds, shown as a darker fill wiping across the button (`AdminHomeRedirect`); the
  redirect fires when the wipe ends. Any click, key press or focus elsewhere on the page
  (sign out, the student finder) cancels it, and `/me` is replaced in history so Back
  from the dashboard doesn't bounce. Admins who are also students are not redirected.
- **1.36 (2026-10-20)** — **Leavers give their weekend closes back (§4.2, §18a).** Before,
  a Shift Lead taken off the roster kept every close claim, so those spots stayed taken on
  `/admin/closes`. The roster import now releases them: when the workbook has a People
  Leaving sheet, closes strictly after the leaver's **Resignation Effective Date** go back
  to the pool automatically (the sheet is optional and read only for Email + that date,
  never stored); when there is no date and the leaver holds closes from today on, the
  import stops before writing anything and asks the admin whether to take them off
  (`RosterClosesPrompt`, the same refuse-then-resend shape as the absence guard; CLI
  `--release-closes` / `--keep-closes`). Only people this import takes off the roster are
  considered. Pure seams in `roster/parse.ts` (`extractResignationDates`,
  `planCloseReleases`); `chicagoToday` moved from `email/schedule-email.ts` to
  `domain/time.ts` so the importer and the email dialog share it. No migration. Known gap:
  the closes backup sheet catches up on the next claim change or a manual Rebuild.
- **1.35 (2026-10-20)** — **A rehired student stayed frozen on their old schedule
  (§4.2, §10a).** Leaving the roster only ever flipped `onRoster` off; it never touched
  `submissions.scheduled` or that student's rows in the current run. Since `scheduled`
  is the generator's whole freeze model, a student who came back later (re-listed in a
  later import) was still read as frozen and the next generated run carried their
  pre-departure shifts forward verbatim instead of rebuilding them. `importRoster` now
  runs the same release `applyPositionChange` already runs on a position change,
  batched over the whole deactivated set: unmark `scheduled` and drop their rows from
  the CURRENT run (never superseded or pinned runs). No migration; existing columns.
- **1.34 (2026-09-28)** — **Per-student schedule email (§10a).** The scheduler sends a
  new student the "your schedule is posted" email from their page instead of by hand.
  **Mark scheduled** becomes a split button whose menu opens **Send schedule email…**: a
  confirmation dialog with the start date (default: the next Sunday after today), an
  optional first-shift time (suggested from the current run's weekday rows), Preview and
  Edit tabs (the email can be edited for that one send, starting from the saved
  template), and a default-on **Also send to** the cc email. The template can show the student's
  current-run shifts through `schedule_table` (Day and Shift times) or `schedule_list`,
  built by the app and inserted after sanitizing, with weekend rotation letters (A/B/E)
  and no dates. Sending stamps `submissions.schedule_email_sent_at` (reused, not dropped, so
  roadmap 6.1 step two is cancelled; no migration) and, with the setting on, marks the
  student scheduled. `/admin/email-settings` gains a **Schedule email** card: a Liquid
  template (`liquidjs`; no file includes; strict variables and filters; every value
  HTML-escaped by `outputEscape`; render limits; checked on save) that may use `<b> <i>
  <u> <mark>`, with `sanitize-html` enforcing that allowlist and `entities` decoding the
  plain-text part, a variables key, a body font (email-safe stacks, default none), a
  preview, **Reset to default** (confirmation-gated; restores the subject, text and font
  and keeps the cc, sender and toggle), the cc email (always the reply-to), the
  sender name and local part on EMAIL_FROM's domain, the marks-scheduled toggle, and
  **Send a test to me** (the signed-in admin only, never the cc). `sendEmail` gains cc,
  reply-to, sender, an `Idempotency-Key`, and a returned outcome, and outside production
  it only delivers to the new `EMAIL_TEST_RECIPIENTS` allowlist (everything else is
  logged). This reverses 6.1's "more email is the wrong direction" in part: the email is
  per student and sent by hand after the schedule is in W2W, and the run's shifts it can
  carry are previewed and confirmed on every send. The dialog loads on demand, so the
  per-student page doesn't grow. `updateSubmission` moves out of the `"use server"` actions file into
  `lib/admin/update-submission.ts`. See `docs/scheduler-automation.md`.
  **Ops, same release:** the Font Awesome registry (metered by bandwidth) cut off
  installs after about 30 cold downloads of the 166 MB kit. CI now runs on PRs and
  `main` only, its npm cache falls back to the newest older cache on a lockfile change,
  the Docker build check runs only when image inputs change and seeds the image's npm
  cache from that same cache, the Dockerfile's `npm ci` keeps a BuildKit cache mount, and only
  `@awesome.me` resolves from the Font Awesome registry (the free `@fortawesome`
  packages come from public npm, same tarballs).
- **1.33 (2026-09-27)** — **The scheduler can edit every answer on the per-student page
  (§4.1, §10a).** The page showed the student's form but only some of it could be changed
  there, and several edits still demanded an upload. Now every field is editable and none
  needs an image:
  1. **Change requests** take a **Multiple** day (migration 0035 adds `multiple` to
     `change_requests.day`; additive), which is the form's default. Quick-insert **shift
     time pills** under the text box offer the targeted person's position spans, filtered
     by day type. On the per-student page each request can be **edited** (day, shift,
     comment, permanent) or **deleted** for good (its Drive proofs go too), and the row
     is two compact lines instead of a wrapping header.
  2. **Evidence:** extracurricular details save without a file, each proof and the course
     schedule get a **Remove** (course-schedule removal is admin-only; the schedule stays
     required of students and image-only), and travel stays proof-optional for admins.
  3. **Requested hours** edit in place by clicking the number in the REQUESTED tile. By the
     owner's call this **overwrites** `submissions.desired_hours` rather than joining the
     1.07 internal copy; it keeps the student form's floor and never moves `updated_at`.
     **Student notes** and **scheduling notes** share one card: the full note as readable
     text (scheduling notes lose their always-open text box), edited in a modal from the
     header's Edit or a double-click on the text. The details card gains a **Group** select
     under Change position.
  4. **Layout:** the coverage grid is now a card in the dashboard (weekday and weekend
     tables stacked) instead of a full-width strip under it. The availability card opens on
     **Edit schedule** when a run exists, and Edit preferences shows a read-only
     **Sched A/B/E** chip beside the rotation pill so the scheduled weekend is visible
     without switching tabs. No scheduling behavior changes.
- **1.32 (2026-09-27)** — **The CLI tools read `.env.local` on their own (§14).** Every
  command that runs outside Next (`drizzle-kit` via `db:migrate`/`generate`/`push`/`studio`,
  `db:seed`, the roster import CLI, and the dev scripts) read `DATABASE_URL` straight from
  the process environment, so each needed it exported by hand first, and `drizzle-kit
  migrate` exited 0 when it was missing, which made a skipped migration easy to miss.
  `drizzle.config.ts` now loads `.env.local` with Node's `process.loadEnvFile` when the file
  exists, and the scripts share `cliDatabaseUrl()` in `db/client.ts`, which does the same
  and replaces the read-or-throw each of them carried. Anything already in the environment
  wins over the file, and the prod migrate image has no `.env` files (`.dockerignore`) and
  gets its URL from compose, so deploys are unchanged. Dev tooling only; no app behavior
  changes.
- **1.31 (2026-09-11)** — **A weekend cell says who works which rotation week (§10a).** The
  coverage grid reads `a·b` on a weekend cell, so two people in it are working different
  fortnights, but clicking through to the list of names dropped the distinction entirely:
  the scheduler could see the split existed and not who was on either side of it. The
  cell's assignment `cohort` now rides along on `CellPerson` and the dialog tags each
  assigned person **week A**, **week B**, or **every weekend**, colored apart so a long
  list is scannable the same way the count is. Only an assignment carries a rotation, so
  somebody who merely offered the shift gets no tag, and a weekday cell (cohort
  `weekday`) shows none at all.
- **1.30 (2026-09-11)** — **A roster title's position is editable, not a one-way door
  (§6.1, §16.2).** Resolving a ghost title wrote a `roster_title_mappings` row that
  steered every later import, and nothing in the app could then read or change it: the
  ghost card was the only writer and it only appears while position-less students exist,
  so the mapping vanished from view the moment it worked. The only way out was deleting
  the position, which takes its blocks and W2W mappings with it. Two changes:
  1. **The ghost card's confirms say what they are doing.** Both "Create position" and
     "Map" now state that every later import follows the mapping too, and name where to
     change it.
  2. **Each position card carries its roster titles**, one per line, with its own Save.
     Adding a title takes it over from whatever position held it and moves those students
     through the shared position-change routine (carry-over, history row, revalidation),
     recorded under the new `roster_title_map` change source. Removing one only stops
     steering later imports: students already placed keep the position until an import
     moves them, the same trade `clearAlias` makes. Alias and inactive targets are
     refused, mirroring the ghost-resolution guards. `assignStudentsForTitle` generalized
     into `moveStudentsWithTitle` (both ghost resolutions now call it), and the pure diff
     seam is `diffTitleList` in `roster/position-mapping.ts`, where
     `normalizeExcludedTitles` became the purpose-neutral `normalizeTitleList` it always
     was.
- **1.29 (2026-09-11)** — **A position change is now an event, not a side effect (§6.2a, §9,
  §10a).** A student moved from Dishwasher to Culinary Assistant kept her three
  dishwasher shifts in the current run, because `applyPositionChange` never touched
  `schedule_assignments`. Nothing read them together: every hours total joins assignments
  to `shift_blocks` on block id alone and counted them, while every grid renders the
  student's POSITION's blocks and could not draw them. She read as scheduled for 10.5
  hours over a visibly empty schedule. The routine also returned early for a student with
  no submission row, which is exactly what she was at the time (her position changed on a
  roster import hours before an admin created her submission by writing a note), so not
  even a flag was raised. Five changes:
  1. **Shifts are removed, never transferred.** A position change deletes the student's
     rows from the **current** run only; superseded runs and pinned snapshots stay as the
     record of what was generated while they held the old position. `submissions.scheduled`
     is cleared with them, so a marker saying a schedule was built can't outlive it.
  2. **The history write and the shift removal run for every student**, submission or not.
     Position and schedule rows hang off the email, so gating them on a submission loses
     precisely the case that hurts.
  3. **Picks are preserved, never deleted.** Carry-over still moves a pick onto a
     time-identical block in the new position; a pick with no counterpart now **stays where
     it is** instead of being deleted, which makes it an orphan (§6.2a) the admin sees as a
     read-only struck-through row tagged "old position" and clears deliberately. Only the
     carry-over's own leftovers go: the originals it re-pointed, and the loser of a
     same-time collapse (redundant, not orphaned — its hours carried over on another row).
     `carryOverSelections` reports these as `consumed` and `unmatched` in place of `dropped`.
  4. **A real flow.** `changeStudentPosition` plus a picker in the Student details card:
     until now a position could only change as a side effect of a roster import, an alias
     switch, or a ghost resolution. The card also lists every past move, from the new
     `position_changes` table.
  5. **Revalidation judges the effective layer.** `syncRevalidationFlag` now validates the
     internal copy when one exists (it is what gets scheduled) and fires on internal save,
     revert, and student save. Previously an admin could save a copy that fails the hard
     rules via `overrideInvalid` and nothing reported it.
- **1.28 (2026-09-11)** — **The contact address is configuration, not source (§14).** The
  address student-facing copy names ("If you have questions, contact ...") was a constant
  in `components/evidence/shared.tsx`, which put a real mailbox in every clone of the
  repo. It now comes from a `CONTACT_EMAIL` env var, read through the validated `env.ts`
  as `contactLabel`. `shared.tsx` is a client module, so the server pages (`/intro`,
  `/me`, `/travel`) read the label and `TravelForm` takes it as a `contactEmail` prop.
  When the var is unset the copy says **"the scheduler"**, so an unconfigured deploy shows
  a sensible phrase rather than a blank or a placeholder address. Set `CONTACT_EMAIL` in
  the production `.env` (it is passed through in `compose.yaml`) to name a real mailbox.
- **1.27 (2026-09-07)** — **The response list says more, and says it faster (§10).** The
  dashboard was a wall of similar-looking text with a jumble of controls over it, so
  reading it took longer than the data in it warranted. Rows now carry the student's
  **group** (or **"no group" in red**, because ungrouped is a gap somebody has to close)
  and their hours as **`scheduled/requested`** rather than requested alone. The scheduled
  figure comes from the **current run**, measured with the generator's own
  `weekMinutesForRows`, which is the measure `/admin/schedule` and the one-student popup
  already quote, so the three surfaces can never disagree about one student's hours. It
  shows whenever the run holds shifts for them, which is deliberately **not** the same
  question as the **scheduled mark**: the mark is the scheduler's own bookkeeping, the run
  is what says how many hours somebody has. That mark is now a **solid green pill**
  instead of a tick, which was too small to scan a column of. A **calendar icon beside
  each name** opens the current-run shift popup that until now only the schedule page's
  shift count opened; the trigger and the modal's overlay both stop their click reaching
  the row, so neither opening nor dismissing it navigates. Columns are **ruled** and the
  row under the cursor **dims** (opt-in `.ruled-table` / `.hover-table` in globals.css),
  so a wide row reads as a grid and the full-width click target is unmistakable. The URL
  filters and the search box now share **one panel** above the table instead of stacking
  as two loose rows: filtering and searching are one job. The list renders even when the
  filter matches nobody, so the filter that emptied it is still there to change. Finally,
  **Download CSV / Open Google Sheet / Rebuild + last sync moved to `/admin/drive`** as
  their own Responses card, next to the grant they depend on; the two pages link to each
  other. No schema change.
- **1.26 (2026-09-05)** — **Four things the scheduler asked for: travel without a photo, a
  way back to a blank schedule, the W2W template as a schedule, and nobody who quit in the
  numbers (§7b, §9, §10, §17).** (1) **Travel proof is optional on the admin path.** A trip
  the scheduler is told about in person had no way into the app: the column was NOT NULL,
  so recording it meant uploading a placeholder image to Drive. `proof_file_id` is now
  nullable (migration 0032) and the admin form no longer requires a file. Students still
  must upload one. The rule is the same one that already exempts an admin from the form
  window and the travel cutoff: an admin adding an entry *is* the excusal decision. Null is
  carried as null rather than an empty string, so the export cell drops the Drive link
  instead of emitting a broken one and the cards show "No proof" where the thumbnail was.
  Both travel forms also now share one date control: Start opens on today (read after
  mount, so the server's clock cannot push an evening entry to tomorrow) and End follows
  Start when it is empty or would fall earlier, without ever overriding a date the user
  chose. (2) **`/admin/schedule` can be cleared.** Runs are append-only and "current" is a
  status flag, so clearing appends an **empty** run rather than deleting anything: every
  earlier run keeps its rows and stays restorable, and the run-id guard manual edits rely
  on keeps meaning what it meant. It is stamped `kind: "snapshot"` so the scope ledger
  never reads a clear as a re-solve, and carries no `stats`, so the health panel falls back
  instead of reporting zeros as fact. The confirm offers to drop the **scheduled** marks at
  the same time, ticked by default: those marks are the generator's freeze, and a frozen
  student with no rows to carry is one the next run would leave empty, which is a trap
  worth one checkbox. Restoring a run does not bring the marks back, which is why the
  choice is the scheduler's. Writing a run is now **one** function (`writeRunAsCurrent` in
  `schedule/run-write.ts`): generate, clear and the plan import all go through it, so none
  of them can drift on write order or quietly skip retention. (3) **A W2W template can
  become the schedule.** The plan import gained a checkbox that transcribes the assigned
  names on the uploaded week into a new current run. It is not the generator: nothing is
  solved, none of repair mode's feasibility refusals apply, and a shift outside a student's
  stated availability is imported because the scheduler put it there. It maps **only** onto
  blocks Muster already has, so a template time that matches nothing is reported rather
  than turned into config, and no block is ever created or edited. Rows for people who have
  left the roster are skipped. Weekend rows take their rotation from the **effective**
  every-weekend flag, so an admin's internal copy beats the student's own answer in both
  directions (§10a) and only an untouched student decides their own; with neither asking
  for every weekend, the week picked at upload settles it. The same upload now shows a
  **confirmation screen first**,
  for every import and not just this option, which is what §10 of the round-trip doc always
  described and the code never did: it committed on upload and rendered the report
  afterwards. The preview reports rows parsed, seats that would become assignments,
  students covered, names with no Muster match (unknown and ambiguous kept apart), roster
  students the plan gives nothing, and unmapped shift shapes with their counts; cancelling
  writes nothing at all, including the position-map self-seed, which became data the commit
  persists rather than a write the preview performed. The import action moved to
  `lib/admin/plan-import-actions.ts`, since composing W2W with the generator is the
  console's job and neither peer may import the other. (4) **Off-roster students are out of
  the scheduling numbers.** Somebody who leaves drops off the roster sheet, but their old
  assignments kept counting: the supply side was already filtered, the assignment side was
  not. The coverage grid, the slot dialog, the per-student coverage card, the run's student
  list and both W2W auto-fill reads now filter on roster membership, through **one** shared
  predicate (`onRosterStudent()` in `lib/roster/lookup.ts`, which `eligibleSubmittedFilter`
  now composes from) rather than a fourteenth inline copy; this is the first slice of module
  item A1. Cells and student rows drop together so the numbers stay self-consistent, and the
  page says how many are hidden rather than letting a seat vanish silently. Run history
  still counts stored rows on purpose, so an old run stays reproducible. One hole is left
  open and named: `schedule/manual.ts` can still hand-place a departed student, which needs
  a refusal rather than a filter.
- **1.25 (2026-09-04)** — **The coverage grid follows the student, and the red bar is a
  setting (§7, §10).** Two small things the scheduler asked for. (1) The per-student page
  ends in a **Position coverage** card: the same grid `/admin/schedule` draws, narrowed
  to the position the student holds, so the question the page always raised ("they want
  Tuesday close, is Tuesday close full?") is answered on the page rather than in a second
  tab. It reads the current run's seats against the block targets, weekend cells as
  `A·B`, and every cell opens the same who-could-work-it dialog. It renders only once a
  run exists, because the numbers on it are that run's own seats. The grid itself was
  lifted out of the schedule page into `components/admin/CoverageGrid.tsx` and both pages
  now render that one component: the alternative was a second copy of the cell grading,
  which is exactly the drift a scheduler would not notice. The per-student page loads
  only what it shows (`loadCoverage(positionId)` narrows every query behind it, and
  `loadPositionAssignedCells` reads one run's seats for one position instead of a whole
  run's students); naming a position is itself the filter there, so a merged or retired
  position still reports coverage rather than coming up empty. The tally that turns
  assignment rows into per-cell seats is now one function both loaders share. Two table
  styles the schedule page kept to itself moved into the admin kit as `tableThStyle` /
  `tableTdStyle`. (2) The **popular-shift red bar is now admin-switchable** on
  `/admin/groups` (`high_demand_marks`, on by default). It is a nudge, and a nudge is
  worth turning off in a cycle where the scheduler would rather see uncoloured
  preferences; off, the availability page loads no demand set at all, so the bars and the
  legend that explains them both drop out and two queries stop running. The admin grids
  keep the marks either way: there the same signal is context for the scheduler rather
  than steering for the student.
- **1.24 (2026-08-23)** — **The weekend rotation is editable in the schedule, not only
  in the availability behind it (§10a).** The per-student grid's weekend pill only ever
  moved the *preference* rotation and the preferred hours with it, in Edit schedule mode
  as well, so an admin who wanted somebody working every weekend in the run they were
  looking at had no way to say so: the pill changed an answer the engine reads on the
  next generation, and left the run's own rows on the A/B week they were already in.
  There was also no way at all to move somebody between week A and week B by hand.
  In schedule mode the pill now edits **the plan**: it moves every weekend row the
  student holds in the current run, and while the plan is alternating a small **A / B**
  pair beside it picks which week. It is part of the schedule trial like everything else
  in that mode, so nothing is written until Save, Reset drops it, and the amber dashed
  ring marks it pending; Save carries the rotation in the same batch as the cell edits
  (`applyScheduleEdits`, `planScheduleEdits`), so the rows and the week they land in
  move in one transaction or not at all. New weekend rows in the same batch land in the
  chosen week. A batch that never touched the control sends no rotation and every
  standing row keeps the one it has, which is what stops ordinary cell edits from
  quietly normalizing rows that carry a mix of A and B. The row's `source` is left
  alone: which week a shift falls in moved, not who put the student on that shift.
  **Scheduled hours now read the rotation off the rows** (`weekMinutesForRows`) instead
  of off the student's rotation flag, since those rows *are* the schedule and moving
  somebody onto every weekend has to show up in what the schedule comes to. Nothing the
  engine generated reads differently for it, because the engine only ever writes "every"
  for an every-weekend opt-in and a student with no weekend row has no weekend minutes
  to weight. The schedule page's **Rotation** column is measured off the live rows for
  the same reason its hours already were, so a hand-moved rotation shows there rather
  than staying frozen at generation time. Two reads got simpler on the way: neither the
  student-table load nor the schedule popup needs to join the internal availability copy
  any more.
- **1.23 (2026-08-21)** — **Travel entries are editable, the sort follows you, and
  `Save run` stops lying to the scope ledger (§8, §10, §10a).** Travel entries on the
  per-student page now carry **Edit** and **Remove** beside the resolved checkbox,
  through the same on-behalf evidence seam the **Add** link already used. Editing covers
  the dates and the note; the proof and the `excused` standing are left alone, since one
  is the evidence for the trip and the other records how the entry arrived relative to
  the cutoff. Removal was already written but the cutoff locked it for *everyone*,
  admins included, so after 9/1 nobody could fix a wrong entry; the deadline is a rule
  for students, and it no longer binds an admin acting for one (adding already worked
  that way). Fixing this surfaced a **date bug on the way in**: `new Date("2026-09-10")`
  is midnight UTC, so west of UTC the `date` column stored the day *before* the one
  typed, on adds as well as edits. `domain/calendar-day.ts` gains `calendarDate`, the
  inverse of the `localDay` it already owned, and both write paths use it. **No stored
  data is wrong and no backfill is needed:** the bug needs Node itself to be west of
  UTC, and the app container is not. The box is CDT but `node:22-alpine` carries no
  tzdata and nothing sets `TZ` or mounts `/etc/localtime`, so the container reports UTC
  (`network_mode: host` shares the network namespace, not the environment). It only ever
  reproduced on a developer machine. The fix removes the dependency on the container's
  timezone rather than relying on it staying UTC.
  The response list's **sort now travels with its filters** (`admin/response-sort.ts`).
  It was client-only state inside the table, so it stopped at the row you clicked: the
  per-student prev/next walk and the jump dropdown were always in name order, which made
  "next" a student nowhere near the one under the cursor in the list actually on screen.
  The order rides in the URL and the server walks it with the *same* comparator the table
  sorts by, rather than a second copy kept in step by hand.
  Finally, `schedule_runs.kind` (`generated` | `snapshot`, defaulting to `generated`, one
  additive migration) tells a real generation from a **Save run** checkpoint. A snapshot
  is stamped *now* and copies the current run's scope, and the scope ledger read every
  run row, so clicking Save run silently cleared the whole "Updated by position" panel
  and backdated every "Last updated" to the moment of the click while nothing had been
  re-solved. The ledger now counts generated runs only. The related **open issue** is
  recorded, not fixed: a slice that later runs are scoped away from keeps an
  accumulating "N new" until an unscoped run covers it again, which is true but reads as
  a fault (`docs/architecture.md`, scope ledger).
- **1.22 (2026-08-21)** — **Six admin-surface bugs, mostly about hours meaning what
  they say (§10a, §17).** The per-student readout judged the **preferences** figure
  against the 30h cap and painted it red, but selecting past the cap is expected and
  allowed (§5 #3), so it was reporting a rule that does not exist and doing it on the
  figure that lands first on the page. The cap now belongs to the **scheduled** figure
  alone, together with the below-floor verdict, both on the same predicates as the
  student-table pills on `/admin/schedule` (`isOverMaxHours`, `isBelowMinHours`) so the
  two surfaces cannot disagree about somebody; a verdict now also survives the miniature
  form, so leaving schedule mode is not what silences an over-cap schedule. The
  preferred figure keeps the floor, which is genuinely its rule. The two figures also
  stop swapping sides when the mode toggle is clicked: order is fixed, and only the
  emphasis moves. The one-student schedule card gained the week it comes to, measured
  through the same `weekMinutesForRows` as everything else. Before those: the coverage
  cell dialog listed only who **offered** a shift, so a hand placement or a fill-in who
  never responded was missing from the list of people actually working it; they now
  appear under their own heading, outside the count the header explains, and hand
  placements carry a `manual` pill. The hover card could be laid over the name being
  hovered when it fitted neither below nor above, eating the click on it; placement is
  now the pure `components/admin/hover-placement.ts`, whose one invariant is that the
  card never overlaps its anchor (it goes beside it when it must). And `Save run` moved
  out of the current-run panel, where it read as another way to change the schedule,
  into the `Run history` heading it writes to.
- **1.21 (2026-08-21)** — **Module boundaries, written down and enforced.** Three
  separability audits over commits `6c88001`..`af97ca8` found the same thing each
  time: the schema had the architecture right (all three cross-boundary foreign keys
  point outward from the generator and W2W into form and config, and always have)
  while imports drifted the other way for 48 commits, because nothing ever stated a
  direction and no rule ever checked one. `eslint.config.mjs` now enforces the
  layering — form core imports neither the generator nor W2W, those two do not import
  each other, and neither imports upward into the admin console — with a shrinking
  allowlist of seven pre-existing edges that each name the plan item removing them.
  The form core turned out to have **zero** import-path violations, so the rule is a
  guard on a property the codebase already has. `CLAUDE.md` and
  `docs/architecture.md` carry the rule and the register of *deliberate* duplication
  that must not be collapsed (chiefly `scheduling/validate.ts`, written blind from
  the spec so a divergence from `labor.ts` reports a bug). Documentation
  contradictions fixed: roadmap 5.3 shipped in 1.09 but four places still called it
  unbuilt, including §18 contradicting §17 thirty-six lines away; the W2W round-trip
  doc listed "the generator never reads the plan" as an invariant while repair mode
  does exactly that; and three descriptions had drifted from their code. Bug fixes:
  the annealing pass could silently drop deferred cells when reconstructing its best
  state, breaking its own "never worse than the seed" guarantee; the position-delete
  cascade guards ran outside their transaction; and test-account deletion had no
  saved-run guard. Then the four cheapest separability items: the engine's coverage
  and warning rules move out of the shared domain root and the generator's I/O shell
  into `domain/scheduling/` where their callers already were; the generator's
  vocabulary (`FROZEN_LABEL`, `Bar`, the health tones) comes out of the shared admin
  UI kit into `components/admin/schedule-ui.tsx`, so a travel or responses page can
  import a pill without taking the engine's type graph with it; `parseCsv` moves down
  to `domain/csv.ts`, ending the W2W plan parser's import of a form module for a
  string function; and the **admin console is named as a module the lint can see**,
  which also moved the one-student popup seam to `lib/admin` and forbade the form core
  from importing the console. Naming it surfaced the one genuine cycle left:
  `admin/sheet-sync.ts` is called by the form core after a student submits and reaches
  down into `lib/schedule` for the schedule matrix, so the form core depends on the
  generator through the console. It wants a matrix-builder registry and its own
  branch. One more duplicated rule fell on the way: the local-calendar-day read of
  `students.hired_on` had been written out three times, and is now `domain/calendar-day.ts`.
  Two smaller separability items followed: W2W's position-map seed moves out of
  shared config into `lib/w2w`, and the W2W plan import stops writing
  `shift_blocks.desired_capacity` straight into the table. That second one was not
  only a layering fix. Target staffing is position config and the admin form
  validates every value it writes there, while the plan import validated nothing, so
  a plan could put a number in config that the form itself would have refused. Both
  writers now agree on what a legal target is, and W2W no longer references the
  `shift_blocks` table at all. Full backlog and sequencing in
  `docs/module-separation-plan.md`.
- **1.20 (2026-08-20)** — **An optimizer that trades seats between students,
  shipped switched off.** The greedy engine places students one at a time and
  never revisits a placement, so a seat taken early by somebody who did not need
  it stays taken; no amount of reordering who goes first fixes that (measured:
  every ordering heuristic tried, and 40 random restarts, plateau near 67% of
  target seats). `domain/scheduling/anneal.ts` adds a third pass that can move
  one student off a cell so another can take it, running after the improvement
  pass and before fill-ins. On the 2026-08-20 production snapshot it took graded
  fill from **704 of 1094 target seats to 824** (64.35% to 75.32%) while cutting
  students left under their position's hour floor from **34 to 22**, students
  short of target from 69 to 58, students with no weekend day at all from 11 to
  6, and unworked shift instances from 52 to 46, with zero hard labor violations
  either way and under a second of wall time.

  **Weekend rotations, half opened.** A student the greedy pass never puts on a
  weekend has no A/B rotation, and without one could take no weekend cell at
  all, so the optimizer now hands those students a rotation the first time it
  places them on a weekend, always the emptier of the two weeks. A student
  greedy already placed keeps the rotation greedy chose. Measured on its own
  across six seeds this moves the seat count not at all (a weekend cell is
  graded on its needier week, so one added person rarely raises it) but cuts
  the students with no weekend from 9.2 to 5.2 on average and those under their
  hour floor from 23.8 to 21.8, on every seed. The run report's per-student
  rotation is now read off the final rows rather than the greedy pass's own
  state, so `/admin/schedule` shows the rotation a student actually ended on.

  **What early responders keep.** FCFS no longer decides which cells someone
  holds. It decides that they are served first and therefore reach their hours:
  the pass may never drop anyone below `min(the hours greedy secured them, their
  target)`, and every cell still comes from the student's own selections. Since
  greedy serves earlier responders first, their hours are protected by
  construction, which is what keeps them off the scheduler's manual-fixup list.
  Where only one of two short students can be lifted toward target, an FCFS
  weight in the objective lifts the earlier one.

  **Determinism is unchanged.** A seeded PRNG runs a fixed iteration count,
  never a time budget, and the seed is snapshotted per run beside the other
  knobs, so the diff view, restore, and the tuning harness all keep their footing.
  **It ships dark**: `annealIterations` defaults to 0, a run made with it off is
  byte-identical to one generated before it existed, and returning the knob to 0
  is the kill switch. The feasibility oracle is the engine-side `labor.ts`, never
  the independent `validate.ts`, which keeps judging the pass's output at read
  time as a genuine cross-check. `targetMinutes` and the graded-fill measure moved
  into `seats.ts` (`SeatLedger.gradedFill`, sharing `assignedCellCount`) so the
  pass optimizes exactly the number `stats.ts` reports rather than a private
  approximation. Design record and the measured acceptance run:
  `docs/generator-anneal-plan.md`.
- **1.19 (2026-08-20)** — **Pinnable runs and manual snapshots.** Run history
  on `/admin/schedule` gained two admin controls. **Pin** (`schedule_runs.pinned`,
  migration 0030) excludes a run from the 10-run retention count entirely, so
  a run worth keeping forever (a scoped whole-roster generation, a run that
  matched what actually got written into W2W) survives being superseded and
  aged out; unpinning returns it to the normal count on the next prune. **Save
  run** copies the current run's rows, hand edits included, into a new
  non-current history entry without invoking the generator, so an admin can
  checkpoint progress on the live schedule at any point without disturbing
  it. The shared ranking/pin/current-exclusion logic
  (`domain/scheduling/retention.ts`, `staleRunIds`) is now the single source
  both generation and saving prune against.
- **1.18 (2026-08-20)** — **Popup polish and zebra tables.** The student
  schedule popup's grids shrink-wrap again: as flex items (in the card and
  again in the modal panel) they were being stretched across the full width,
  spreading the columns apart. The hover card is now fixed-positioned off its
  anchor's viewport rect, because both of its hosts, the cell dialog's
  scrolling panel and the students table's overflow wrapper, clip
  absolutely-positioned children; a scroll or resize closes it rather than
  letting it drift off its anchor. Its placement is measured, not guessed:
  the card's real size is read after render and the position clamps fully
  inside the viewport, flush below the name when it fits (so the pointer can
  travel into it), else flush above, else pinned within and scrolling
  itself, so no edge of it can leave the page. Hovering a name in the
  students table now
  floats the same card the cell dialog shows. And the two widest admin
  lists, the schedule students table and the response list, take alternate
  row shading (`.zebra-table`) so a row can be followed across its columns.
- **1.17 (2026-08-20)** — **A one-student schedule popup, and the honest
  numbers an adversarial review demanded (§5 #11, §7a, §10a).** The students
  table's shift enumeration is now a count that opens the familiar
  blocks-by-days grid in a popup, filled with that student's current-run
  shifts: engine placements green, hand edits violet, weekend cells lettered
  with their rotation, retired blocks kept and tagged so carried shifts stay
  visible. Hovering a name in a coverage cell's dialog floats the same card;
  both triggers fetch on demand and keep the result. The cell dialog also
  gained the per-person mark-scheduled check, and its old "scheduled" label,
  which meant "placed on this cell", became "on this shift" so the word means
  one thing everywhere.
  The adversarial pass over the six commits after AR5 confirmed real defects,
  all fixed here. The biggest: the over-maximum flag read the run **as
  generated**, so the hand edits it exists to catch never moved it. The
  student table's hours, both hour flags and their warning groups now
  re-measure the live rows on every load, through the same
  `weekMinutesForRows` the editor's Save warning uses and the same effective
  weekend-rotation seam the engine reads, so every surface judges the same
  week. Schedule health's coverage arithmetic flattered itself twice: a floor
  with blocks and nobody on it fell out of the denominators entirely, and the
  building-wide bar divided non-lead time by every block including the
  lead's, so it could never reach 100%. Both are re-based, and the fairness
  week now uses the student-flag measure the engine caps against, judged
  through `isOverMaxHours`, epsilon included. Those fixes change what stored
  figures mean, so `RUN_STATS_VERSION` is **4** and older snapshots fall to
  the regenerate note. The schedule editor's Save is hardened: the
  transaction re-reads the current run and takes a locking read of the
  student's rows, so two admins saving at once or a Save racing a
  regeneration refuse instead of committing a conflicting union; a thrown
  Save restores the button instead of dead-ending on "Saving"; and the
  batch's ordering, validation and blame logic is a pure, tested
  `planScheduleEdits`. One cap definition survives (`domain/caps.ts`; the
  `admin/summary.ts` duplicate is deleted), the positions page warns when a
  minimum exceeds the 20h international cap, a contradiction no generation
  can satisfy, and the grid-mode choice now survives the Compare runs form.
  Also recorded here: the dev database handle now caches on `globalThis`,
  because HMR re-evaluation leaked one pool per reload until MariaDB refused
  connections at its default 151 cap.
- **1.16 (2026-08-20)** — **Magic links now expire after 1 day, up from the 30
  minutes they launched with (§9, §11).** A sign-in link should still work when
  the student opens the email hours after asking for it; the old window forced a
  re-request more often than it stopped anything. What protects a link already
  sitting in a mailbox is unchanged: it works exactly once (one atomic UPDATE),
  only for the typed email, and only its hash is at rest. The issuance limits
  (per-email cooldown, global send budget) never bounded that window, and the
  admin and test-account mint paths skip them anyway. Two things the longer
  life makes worth stating plainly: re-issuing never invalidates earlier links,
  so several unredeemed links can now be live for one address at once; and
  until the deferred admin revoke UI (§11) exists, nothing can kill a leaked
  link before its day runs out — that deferral is more load-bearing than it was
  at 30 minutes. Historical changelog mentions of the 30-minute token (0.98's
  reconciliation, 0.18's launch entry) describe what was true then and stand as
  written.
- **1.15 (2026-08-20)** — **The generator now knows labor law, and every run
  reports its own health (roadmap 5.5, §5 #11, §7a,
  `docs/generator-constraints-fairness-plan.md`).** The engine bounded exactly one
  thing about a student's time: merged hours in a single day. Everything else that
  makes a schedule legal or humane lived in the scheduler's head. Six rules now
  bind the whole two-week cycle: the day cap, the 40h W2W week (payroll law, so a
  constant in `domain/scheduling/labor.ts` rather than a knob anyone can raise),
  at most 5 consecutive working days, at most 6 days per W2W week, at least 8
  hours of rest between a day's close and the next day's open, and one contiguous
  span per worked day. Soft preferences (5 days, 10 hours of rest) give way one at
  a time through a `strict` then `relax-rest` then `relax-days` ladder composed
  inside the existing deferred-cells pass, so a relaxed ordinary cell is still
  taken before any last-resort Shift Lead weekend close. Hard rules never relax.
  Manual edits **warn and never block**: the schedule belongs to the scheduler.
  Getting here required settling something the repo had **never written down**,
  which Saturday pairs with which Sunday. **§7a is now the authoritative reading**
  and `labor.ts`'s header is its proof. Two consequences justify the whole
  exercise: a calendar weekend straddles the W2W Sun-to-Sat boundary, so an A/B
  student structurally tops out at 6 days a week, and the longest run an A/B
  student can work is **12 consecutive days**, not 7, because weekday rows repeat
  in both halves of the fortnight. That 12-day run is the violation the old engine
  produced most and nobody had a name for.
  A second, **independent validator** (`domain/scheduling/validate.ts`) re-checks
  every stored run at read time. It was written from the spec by an author who did
  not read the engine-side module, and it re-implements the interval merging and
  the calendar mapping deliberately, so a disagreement between the two surfaces a
  bug instead of being duplication to delete. It judges frozen and manual rows
  too, which is the entire point: it sees hand edits made after a run was
  generated, and the as-generated snapshot never will.
  Also shipped: **below-min-hours** flags and a matching problem group for
  students the engine could not bring to their position floor; **late-start
  warnings** for anyone hired after their position went back to work (compared as
  date strings, never as Dates, so no timezone can roll the day); a config-time
  warning on `/admin/positions` naming any block longer than the day cap, since
  such a block is now never assignable and the admin should learn that there
  rather than from a silent shortfall; and a **Schedule health** section on
  `/admin/schedule` built from a versioned statistics snapshot stored with each
  run: hours fairness, how long people's stretches run, per-position load, and
  **coverage fragility**, the share of each floor's operating time covered only by
  new hires with no returner overlapping. A new shift lead working alone reads as
  an alarm at any share above zero.
  **Two honest warnings for the first run after this deploys.** (1) The final
  ordering tie-break is now a **hashed** email rather than the alphabet, so that a
  static list cannot quietly act as a seniority list. That decides only genuinely
  equal timestamps, which in practice is the fill-in pass, so **fill-in placement
  reshuffles once**, at rollout, and then stays put. (2) More importantly, **the
  labor rules will move a lot of students on the first regeneration.** Schedules
  that were legal under the old single-rule engine can violate the consecutive-days
  or rest rules, and re-solving them is the correct behavior, not a regression.
  **Operator guidance: generate, inspect the diff view, then mark students
  scheduled.** The diff is what turns a large reshuffle into something reviewable,
  and the scheduled mark is what freezes each student once you are satisfied.
  Runs generated before this release still parse and simply render without the new
  sections; every added report field is optional. **No migration:** the run report
  is one JSON column and the knobs are one `app_settings` row.
  **The repeat-start penalty now ships at 20, up from 0.** It subtracts
  `(penalty/100) x the number of cells the student already holds at this start
  time` from a candidate cell's pull, so a schedule of five identical 8am shifts
  stops being the cheapest thing for the engine to build. The value was chosen by
  sweeping `npm run dev:tune-params` against a read-only production availability
  snapshot (2026-08-19: 172 eligible students, 69 live blocks, 7 positions, 3
  internal copies, nobody frozen). Every penalty ran twice and both runs matched
  exactly, so the table is reproducible rather than merely observed. `spread` is
  the gap in weekly minutes between the best and worst off; `lockPpl` counts
  people whose entire set of shifts is shared with somebody else:

  ```
  penalty   seats   short  belowMin  modalStart  welded  lockGrp  lockPpl   spread   pstdev      ms
  -------  ------  ------  --------  ----------  ------  -------  -------  -------  -------  ------
        0     832      69        34      0.5159       5        1        2   1755.0    282.7      23
        2     834      66        31      0.5196       4        1        2   1755.0    283.5      20
        5     830      66        33      0.5194       5        1        2   1867.5    284.2      19
       10     834      67        34      0.5118       5        0        0   1800.0    279.7      21
       20     837      67        34      0.5102       5        0        0   1695.0    283.2      17
  ```

  The rule applied was fixed before the numbers were read: take the **smallest on
  the swept ladder {0, 2, 5, 10, 20}** penalty improving at least two of
  {modal-start share, welded, lockstep people, spread} by more than 2% relative
  (or by more than one person where the metric counts people), provided seats
  filled drop by no more than 0.5% and neither shortfall counter rises. "Smallest"
  is a claim about that ladder and nothing else: nothing between 11 and 19 was
  ever measured. Only **20** qualifies. It clears two metrics outright
  (lockstep people 2 to 0, spread 1755 to 1695, a 3.4% tightening) and costs
  nothing anywhere else: seats went **up**, 832 to 837, and students short of
  target fell from 69 to 67. Penalty 2 improves only `welded`; 5 improves nothing
  and widens the spread; 10 clears only lockstep. Nothing here is a large effect
  at this roster size, which is the honest reading: the penalty is a tie-breaker
  that stops the engine defaulting to identical days, not a leveling mechanism.
  The synthetic 400-student population (`npm run dev:tune-params` with no
  snapshot, the CI-safe path) qualifies 20 but does **not** choose it. Under the
  same rule 5, 10 and 20 all qualify there, so its own smallest-wins tie-break
  lands on **5**, which is what the script's final line prints. Twenty shows the
  effect far more strongly on that population (modal-start share 0.516 to 0.443,
  welded 22 to 8, since a larger roster produces far more welding to break up),
  but it also **widens** the spread there, to 1725 against 1665 at both 5 and 10
  and 1680 at the baseline, and leaves lockstep people at 6 against 4 at both 5
  and 10. **Production selects 20 and production governs**, because it is the real
  roster and the real availability shape.
  **Two admin-side changes rode along on this release.** (1) The response list's
  show-unsubmitted checkbox became a five-option **submission-state select**
  (Responses, Submitted, Drafts, No submission, Everyone), so the three-way status
  the list already computed is finally filterable in its own right rather than
  through one all-or-nothing switch. The old `all=1` URL still parses as a legacy
  alias for `status=all`, so saved filter links keep working, and the **default view
  is unchanged**. (2) A **local-midnight timezone bug in the responses started-date
  filter** (`matchesStarted`) is fixed: it read the hire date's calendar day through
  `toISOString`, the UTC frame, while the driver hands that `date` column back at
  LOCAL midnight, so on a UTC-positive host the comparison could match a day early.
  It now reads the day with local getters, the same shape as the late-start fix
  above and the `localDay` fix in `run-warnings.ts`.
  **Six follow-ups on the schedule surfaces shipped with it.** (1) The Cover
  table's **bars now draw total coverage**, the staffed share of each floor's
  scheduled open time, with the no-returner share beside them as the right-hand
  column: a bar whose width means "alarm" cannot also mean "staffed", and the
  first question about a floor is whether anybody is on it at all. The tones and
  pills still read the returner share alone, so none of the alarm rules moved.
  `FragilityGroup` gained `openMinutes` and `coverageShare`, which took
  `RUN_STATS_VERSION` to 2 (item 5 below takes it to its shipped **3**): a run
  stamped under an older number shows the quiet "update the schedule" line until
  it is regenerated, which is exactly what the version gate is for.
  A new **Uncovered shifts** tile counts shift instances
  nobody works (a weekday block is five, a weekend block is four, one per weekend
  day per rotation week), which is the measure the fragility shares structurally
  cannot express: a floor nobody is on has no operating time to take a share of.
  (2) The coverage grid's two data modes are now an explicit **Scheduled /
  Availability switch** on the legend line (`?grid=`) instead of being chosen for
  the reader by whether a run exists. Scheduled stays the default once one does,
  availability is all there is before, and the two grid tiles follow the switch
  while "Responses in" does not. (3) An **over maximum** flag mirrors
  below-minimum for students scheduled past their weekly hour cap (20h
  international, 30h otherwise). The cap binds the engine hard as of this same
  release (below), so the flag can only mean a hand edit or a carried row, never
  a fresh placement; unlike every other problem group this one **includes frozen
  students**, because an edit to a kept row is the likeliest way somebody lands
  over it. The flag reads the run's live rows rather than the stored report, so
  the edit that goes over raises it and the edit that undoes it clears it.
  (4) The per-student grid's
  hours readout is now **two figures**, preferred and scheduled, with the edit mode
  deciding which is full size and which shrinks to a labelled miniature beside it
  ("12.5h scheduled", "10h preferred"). Editing preferences asks what the student
  offered; editing the schedule asks what they actually hold, and the answer to the
  other question stays worth a glance either way. The scheduled figure is
  server-computed with the same `averagedAssignedMinutes` the schedule page's
  student table reads, off the run's own rows rather than the grid cells, so a row
  carried on a retired shift still counts and every refresh after a schedule edit
  moves it. Its status line reads "scheduled", "nothing scheduled" at zero, or
  "over Nh cap" in the danger accent. (5) **Schedule health renders the three
  figures it had been computing and storing without showing anybody**, and gains
  a fourth. `stretch.daysPerFortnight` becomes a third bars column, **Days
  worked**, beside Days in a row and Weekly hours, untoned because working nine
  days out of fourteen breaks no rule. `perDay` becomes a **Day by day** table,
  seven columns and two rows, each cell "N · Xh" with a quiet dash where nobody
  is on, read by fortnight slot so the two rotation weeks cannot transpose.
  `stretch.byCohort` becomes one short line per rotation anyone is on ("A
  rotation: 41 people, longest 6 days"), which answers whether the two rotation
  weeks carry comparable loads without four more histograms. The new figure is
  per-position **Empty shifts** in the By position table ("12 of 48", or
  "none"): the Uncovered shifts tile counts the run, and this says which floor.
  It uses the same instance definition, and there is still only one enumeration
  of it, since a block belongs to exactly one position and the run-wide figure
  is now the sum of the rows. `RUN_STATS_VERSION` is **3** accordingly. (6) The
  per-student grid's **Edit schedule mode becomes trial + Save**, the shape Edit
  preferences already had. Every click used to write to the live run, so a
  scheduler rearranging somebody's week walked the schedule through states they
  never meant to create, one refresh at a time, and a cell that could only be
  added after another was removed had to be done in exactly that order. Clicks
  now build a local trial and Save sends the whole diff to one new action,
  `applyScheduleEdits`, which applies every removal and addition inside a single
  transaction: all of it lands or none of it does, and a failing cell comes back
  named ("Sat 8a to 12p: ...") with the trial still on screen to fix. The
  per-click actions are gone, folded into it; the grid was their only caller.
  The scheduled hours figure follows the trial while it is dirty and reads
  "trial schedule", pending cells carry the amber dashed ring the grid already
  uses for cells that deviate, and there is deliberately **no Clear** in
  schedule mode, since wiping a whole schedule should not be one click. Adds
  that break the unique-coverage rule are refused at the click, in the sentence
  the server would have used, while removals are always allowed in a trial: a
  removal that orphans another row can be legal in a batch where a later add
  covers it, and the save-time check on the final state is the truth. One honest
  cost: **labor warnings now arrive once at Save, describing the state the batch
  landed on, instead of per click**, so the admin no longer sees a clopen the
  moment they create it, only when they commit the week that contains it.
  **The 20h/30h weekly hour cap is now a hard generation rule** (§5 #3). It was
  only ever a clamp on the target the engine aimed for, which stopped the fill
  loop *aiming* past a student's cap but let it overshoot by a whole block, and
  left seeding unbounded entirely: a Shift Lead's three-day minimum could seed an
  international student to 24h without anything objecting. The check now sits in
  the same `bestCandidate` filter family as the labor rules, so one test binds
  the weekend seed, the min-days seeds, every fill step, every rung of the relax
  ladder and every deferred cell; hard rules never relax, and this one is hard.
  `improve.ts` re-checks the after-state of a relocation, since a move swaps one
  block for another and the minutes can grow. The boundary is `isOverMaxHours`
  itself, imported rather than restated, so the engine and the read-time over-max
  flag can never disagree about it and sitting exactly on the cap is fine.
  Manual edits keep the house paradigm and only **warn** ("This puts them over
  their 20h weekly cap."), and the validator deliberately does not check the cap
  at all: it is a policy target rather than payroll law, and the over-max flag
  owns read-time visibility. Re-running the tuning sweep on the same production
  snapshot, the decision is unchanged (20 still the only qualifying penalty) and
  the cap costs **one seat** at that setting, 837 to 836, with two more students
  short of target (67 to 69), `belowMinHours` flat at 34, and the hours spread
  tightening from 1695 to 1650. Those two students are precisely the ones the old
  fill loop used to carry past their own ceiling, so the counter is now measuring
  a bound that is actually enforced. The pre-cap tables in
  `docs/generator-constraints-fairness-plan.md` §9.1 are labelled as such, with
  the post-cap sweep as an addendum beneath them.
  Still not modeled, deliberately: **events and cohort blackouts** (roadmap 5.6).
  A freshman event that removes every first-year student for part of one specific
  day cannot constrain a dateless weekly template, and deciding how a dated
  blackout should project onto that template is unfinished design, not an
  oversight. The scheduler handles those in W2W, as with travel.
- **1.14 (2026-08-10)** — **Schedule generation can be run one position at a time,
  and coverage cells now say who they are counting (roadmap 5.1,
  `docs/architecture.md`).** The generator was whole-roster or nothing, which did
  not match how the scheduler works: they want to settle Shift Leads, look at the
  result, then move on. Scoping needed no engine change, because the engine
  already has the mechanism. `generateSchedule({ scope: { positionIds } })` marks
  everyone outside the scope `scheduled: true` for that run only
  (`domain/scheduling/scope.ts`), which is the transform repair mode already used
  with W2W seeds; the whole student list still reaches the engine, so nobody is
  mistaken for having left the roster. Positions are the unit because they never
  share a shift block, so a scoped run cannot disturb another position's coverage.
  Scoped runs chain: a Culinary Assistant run keeps a previous Shift Lead run's
  rows verbatim with nobody marked scheduled. The gap is the *unscoped* run, which
  unfreezes everyone, and `submissions.scheduled` is still what protects a slice
  from that. Migration **0029** adds `schedule_runs.scope_json` (NULL = whole
  roster). Two read-layer features derive from it with nothing else persisted: the
  run report's single `frozen` flag is split into **marked / not in this update /
  kept**, since one chip for three situations had become misleading, and an
  **Updated by position** panel shows when each position was last re-solved and how
  many responses are new or edited since. Separately, coverage grid cells are now
  clickable and list the people behind the number; that list runs the same query as
  the count, including auto-assigned weekend cells (flagged, not hidden), so the
  two can never disagree.
  Also: **returners are now scheduled before new students.** Student order is
  cohort first, then first come first served inside each cohort, which spreads
  experienced staff across shifts without a per-cell "N experienced" rule that
  could never have been guaranteed. Returner means hired before the current
  cycle's June 1 (`flow/returner.ts`, which already existed and was rendered
  nowhere). The engine stays clockless: `schedule/actions.ts` resolves the flag
  once per run and passes a plain boolean, and each run snapshots the cutoff it
  used, so a re-run either side of June 1 still reproduces. An unknown hire date
  counts as a new student, so the run panel warns when any eligible student has
  no start date; without that the ordering would silently fall back to plain
  first come first served. The hire date comes from the **PCPL** workbook's
  `People Coming` sheet (`Start Date`); a roster imported from the PC & Training
  Tracker has no date column at all and will trip that warning.
  Known gap: the staleness banner is still global, so a response in one position
  makes a run scoped to another look stale.
- **1.13 (2026-08-08)** — **A return-date card on `/travel`, with the date editable per
  position (§6.1, `/admin/positions`).** The card tells a student their expected
  return-to-work date and points them at the excusal form below if they will not make
  it back in time. `positions.return_date` (nullable, stored as a plain "YYYY-MM-DD"
  string rather than a `date`-mode `Date` — mysql2 serializes JS `Date` params using
  the server's local timezone, which was silently rolling the saved date back a day)
  holds the admin-set value; when unset, the card is left off `/travel` entirely
  rather than showing a guessed date.
- **1.12 (2026-08-05)** — **An admin switch to stop advertising the change-request form
  (§4.1, roadmap 3.1), plus two `/me` copy cleanups.** There was no way to steer
  students toward email instead of the form without editing code. Now a settings card
  at the top of `/admin/change-requests` (`change_requests_enabled` in `app_settings`,
  on by default) toggles it: off keeps the "Schedule changes" card on `/me` but swaps
  its body (and the `/intro` line) from "submit a change request" / "send a change
  request" to "send us an email" (the "and these are the only requests we will also
  accept over email" aside is dropped outright, regardless of the toggle, since it read
  oddly once email became a normal path). The `/change-requests` route and the admin
  queue are unaffected either way, so an admin can still log a request on a student's
  behalf. Separately: `/me` no longer shows a "Profile" heading, the returning-student
  "Welcome back to Gordon" greeting, or the admin "Hi {name}" greeting — all three read
  as clutter above the actual hub content and are removed outright rather than hidden.
  `students.hiredOn` and the returning-student check (`flow/returner.ts`) still exist
  and are still computed into `FlowState`, just unconsumed by any UI now.
- **1.11 (2026-08-04)** — **The W2W position map is editable, and its failures are no
  longer silent (`/admin/w2w`, `docs/w2w-shift-plan-roundtrip.md` §4).** The map decides
  which Muster position staffs each W2W position. It was seeded once, in code, with no
  screen to see or change it: the plan page could *name* a W2W position nothing mapped
  and then offer no way to map it, and deleting a Muster position took its mappings with
  it for good. Nothing downstream re-checks the map either, since filling zips students
  onto seats by block and day alone, so a mapping pointing at the wrong position writes
  the wrong people onto real shifts with every screen reporting success. Now: full
  add/edit/remove, with **fill order** on every row (it decides who lands on which shift
  when two W2W positions share one Muster shift, and was previously invisible), an add
  form prefilled from the current plan's unmapped positions, and live health checks in
  the pure `domain/w2w-plan/map-health.ts` — target missing, **alias**, inactive, no live
  blocks, duplicate fill order, unused mapping — surfaced on the page and as one hub
  alert. Matching and the checks now share one resolver, so the page can never disagree
  with what matching did. Four related fixes: **making a position an alias now re-points
  its W2W mappings** (the source keeps its blocks, so its shifts stayed *matched* while
  nobody could be assigned to them, and every one exported nameless); the plan's **A/B
  rotation is editable** instead of needing a full re-upload; the export **warns about
  imported names it drops** (a full refill silently erases any name the run does not
  reproduce, which is the whole reason repair mode exists); and the seed's `GDEC - R&C TM`
  row, which named a position id that never existed and was therefore dropped in silence
  by both seed paths, now maps to Barista like the roster title map. **That last one is a
  fixture fix only:** the importer re-seeds solely when the map is entirely empty and
  deploys run migrations without `db:seed`, so an existing database still has no `R&C TM`
  row and an admin has to add it on the new page. No schema change.
- **1.10 (2026-08-04)** — **Removing a shift block no longer loses or hides the picks
  on it (§6.2a).** A block with picks could not be removed at all (the action refused
  and the button was disabled), and a block whose *times* were edited silently moved
  every pick with it, with no revalidation. Now: a picked block is **retired**
  (`shift_blocks.retired_at`, migration `0027`) instead of deleted, and every live read
  filters retired blocks out, so the shift leaves the student grid, the rules, capacity,
  coverage, high-demand, the export, and the generator together. The picks left behind
  are **orphaned** and surface to the admin only: their own greyed, struck-through row
  on the §10a grid showing the hours originally picked, un-pickable except to clear a
  cell, plus an `orphaned_selection` flag ("Shift removed") with a hub danger alert, a
  response-list pill, and a filter. Retiring is reversible ("Put back"). A time edit
  keeps its old carry-the-picks behavior by design, but now warns concretely and re-runs
  every affected student's checks so a new floor failure shows up as
  `revalidation_failed`. Also fixed alongside: the per-student admin page **500'd**
  whenever a selection referenced a block outside the student's position, since
  `computeCapacity` throws on an unknown block — a new pure `domain/orphans.ts`
  (`partitionSelection`) is now the single seam every calculation reads through, on the
  admin page, the student form loader (which crashed **every** wizard page the same way),
  and the export (which took the CSV route and the running Drive sheet down with it).
  Orphaned picks no longer skew high-demand counts, no longer come back to life through
  a position change's time-matched carry-over, and no longer vanish when the student
  saves. Adding the first block to a blockless position now runs the carry-over a ghost
  resolution deferred, and a block referenced only by a saved schedule run is retired
  rather than hard-deleted (its assignments would have cascaded away silently).
  Position deletion got the same treatment: it now clears `w2w_position_map` (whose FK
  has no `onDelete`, so deleting a mapped position raised an unhandled FK error instead
  of a friendly refusal) and refuses outright while a saved schedule run still holds
  shifts on the position's blocks. The delete confirm names the W2W positions that map
  to it and says their shifts will export with no names: a plan import re-checks the
  mapping every time, but it only re-seeds one when the map is entirely empty, and
  there is no screen for editing it, so losing a row is one-way in practice.
- **1.09 (2026-08-03)** — **W2W shift-plan round-trip (roadmap 5.3;
  `docs/w2w-shift-plan-roundtrip.md`).** The scheduler's W2W week export becomes the
  budgeted seat plan: upload it on **`/admin/schedule/plan`** (parsed in memory, cp1252,
  refuses multi-week files; live matched report against the position map + blocks; an
  optional **"Set staffing targets from this plan"** checkbox writes per-block
  `desired_capacity` from the plan's seat counts; a required **weekend-rotation
  specifier (week A or B)** records which rotation the exported week is, deciding how
  names on weekend rows are read), refresh the **email-keyed W2W name
  mapping** from the Employee Details export (name/email/number only), and download the
  **filled week A/B files** — the current run projected onto the plan's exact rows
  (full refill; row count preserved; Date blanked, day names emitted; cohort a+every /
  b+every split on weekends) with export-time warnings for overflow students,
  roster-derived names, non-cp1252 names, unmatched rows, and a plan-newer-than-run
  banner. The Update confirm gains a **repair-only** option that keeps every
  still-valid placement the imported plan carries (virtually frozen through the
  engine's carry seam) and re-solves the rest. New tables `shift_plans`,
  `shift_plan_rows` (raw passthrough only; matching and identity always recomputed
  live), `w2w_employees`, `w2w_position_map` (self-seeding on first import), migration
  0025. Domain in `src/lib/domain/w2w-plan/`; shared cp1252 codec extracted to
  `src/lib/text/`. Closes §16 q6; §17's ceiling bullet marked built. Boundary
  unchanged: file-based, human-carried, no W2W API.
- **1.08 (2026-08-03)** — **Scheduling non-responders on operational need, and a
  Shift-Lead weekend-close bias (§17).** Two independent changes to the generator, no
  migration. (1) An opt-in **"Also schedule people who did not respond"** checkbox on
  `/admin/schedule`, **off by default and chosen per run**, lets the engine staff
  shifts with on-roster students who never submitted. They enter as **fill-ins**
  (`ScheduleStudent.fillIn`) with a stand-in availability covering every cell their
  position runs (`domain/scheduling/availability.ts`) and a null `desiredHours`, so
  they aim at their position's hour floor and still obey the weekend rule, the
  minimum day span, and every capacity target. Fill-ins are placed in a second pass
  **after the improvement pass has settled everyone else**, so adding them provably
  cannot change a responder's schedule; verified on 353 roster students where 51
  fill-ins took 213 leftover seats and **not one** of the 120 responders' rows moved.
  (Placing them merely last in FCFS order was not enough: the improvement pass then
  found their seats taken and 11 responders lost hours.) A fill-in the run finds no
  room for is left out of the report, so the short-of-hours count stays about people
  the run actually scheduled; the per-student table tags the rest **"no response"**
  and the CSV/Drive sheet gain a **Responded** column, so nobody is typed into W2W
  as though they picked those shifts. Report rows carry `fillIn`, which is the
  single source of truth for all of that: the next run reads it back as
  `previousFillIns` so switching the option off drops those rows quietly instead
  of reporting the people as having left the roster, and a fill-in who submits
  later still reads as one on the run that placed them. **Availability comes from
  the best record held, never the reverse:** an admin's internal copy wins, then
  the student's own draft answers (hours and weekend opt-in included), and only
  someone who told us nothing at all is treated as available across their
  position. Migration **0025** widens `schedule_runs.summary_json` from `text` to
  `mediumtext`: the report carries ~140 bytes per student, so the 64KB ceiling sat
  about 458 students away and an over-length insert would abort a whole run.
  An admin's internal copy (§10a) still wins over the stand-in grid. This only
  partially closes the non-responder gap: writing one specific non-responder's real
  availability by hand is still not possible for someone with no submission row at
  all. (2) The engine gained **`deferredBlockIds`**, cells it fills only as a last
  resort (ranked below every other candidate, and never a relocation destination);
  `schedule/actions.ts` passes the **Shift Lead weekend closing block**, since Shift
  Leads claim weekend closes by hand (§18a) and those claims never reach the
  generator. On the same data this cut SL close pre-commitments from 9 to 6, moving
  them to earlier weekend blocks, at the cost of one more Shift Lead short of target.

- **1.07 (2026-08-02)** — **Internal availability separated from the student's
  submission.** The §10a grid's save used to overwrite `shift_selections` in place,
  destroying the student's original picks and feeding the edited rows straight back
  into the generator. Admin edits now land on a dedicated **internal copy**
  (`internal_availability` header + `internal_selections` cells, §9) and the student's
  own rows are never modified by an admin again. Scheduling surfaces read the
  **effective** availability — internal when present, student otherwise
  (`availability/effective.ts` + `availability/internal.ts`): the generator's problem
  builder and the manual weekend-cohort pick resolve in JS, while the aggregate
  readers — schedule coverage counts, the dashboard's least-staffed cells, and the
  frozen-mismatch check — group over a SQL `UNION ALL` seam
  (`effectiveSelections()` in `availability/internal.ts`), so what the admin sees
  staffed always matches what the generator would schedule. The copy is saved **literally** (no
  weekend auto-assign; an empty weekend means none), an override-save no longer raises
  `revalidation_failed` (that flag keeps describing the student's stored answers), and
  the per-student page names who adjusted the copy and when, with a "Use student
  availability" revert, a one-line diff summary (cells added, removed, rotation
  changed), and per-cell rings in the grid: amber dashed on cells the student never
  picked, blue dotted on student cells missing from the trial. A student edit or
  re-submit while a copy exists updates only
  their own rows and raises the new `student_changed_after_internal_edit` flag; an
  admin re-save or revert clears it, as does an explicit "Keep this copy" dismiss on
  the flag row (the dismiss action is shared with `position_change`). The responses export and running sheet keep
  showing the student's answers plus a new "Adjusted internally" marker column. The
  position-change carry-over remaps internal cells alongside the student's, and the
  position/block delete guards count them. Additive migration (two tables + one enum
  value), no backfill: no internal row means exactly the pre-1.07 behavior. Selections
  an admin overwrote before this release are not recoverable; separation protects
  originals from here on.
- **1.06 (2026-08-01)** — **Sign-in tracking + analytics (§10, §10a, §11).** The app now
  records **when each person was last authenticated**, distinct from whether they
  submitted the form. A nullable **`students.last_seen_at`** column (migration 0023) is
  stamped from `getAppSession` — the one method-agnostic session seam (Google /
  magic-link / dev-login) — on any signed-in request, so a null value means the person
  has **never logged in**. The write is throttled in-process (`lib/auth/last-seen.ts` +
  the pure `last-seen-throttle.ts`: at most one write per person per 10 min, best-effort,
  a single PK UPDATE that no-ops for a signed-in email with no roster row) so it stays off
  the hot path and can never fail a session resolve. Two surfaces read it: the per-student
  view shows a **Last seen** card (kept last in the card order) with the timestamp or a red
  **"Never logged in"**, and a new **`/admin/analytics`**
  (linked from the hub nav rail) reports the signed-in count and share, a
  never→signed-in→submitted funnel, last-active recency buckets, and a copy-emails list of
  the never-signed-in. All derivation is pure (`admin/analytics-view.ts`, tested); the
  loader is `admin/analytics.ts`. No behavior change to auth, response status, or
  non-response tracking (all still key on `confirmedAt`, §13.1).
- **1.05 (2026-07-31)** — **High-demand mark: per-cell target gating + contention
  ranking, and a bolder bar (§7, roadmap 2.5).** The student availability picker's red
  high-demand mark is recomputed. (1) The cohort-wide **≥ 20 submitted-responder floor
  is removed** — it locked small positions out entirely (only ~34 Shift Leads, so the
  signal never showed). (2) Each cell is gated on **its own block target**: it flags
  only once it has at least its `desiredCapacity` in takers, plus an absolute floor
  `DEMAND_MIN_CELL_COUNT` (3) so a thin cohort or a tiny target can't fire on one or two
  picks. (3) Eligible cells rank by **contention** (takers ÷ target) within their
  day-type, not raw pick count, so a shift with fewer takers but tighter capacity
  outranks a well-supplied popular one; the mark never falls on an under-staffed cell.
  (4) `DEMAND_TOP_SHARE` **0.15 → 0.25**. Pure-model signature is now
  `highDemandCells(counts, { targets, topShare, minCellCount })` (dropped the
  `responderCount` arg); `loadHighDemandCells` loads per-block targets and no longer
  counts responders, so both the student grid and the admin per-student grid pick up the
  change. UI (availability picker only): intro copy "These are preferences" → "This is
  your **availability**", the red-bar legend enlarged to match the intro paragraph, and
  the mark is now a **full-height bar down the cell's right edge** (`.avail-hot`) instead
  of a small corner tick. No schema change (`desiredCapacity` already existed). Rewrote
  `demand.test.ts` (8 tests); retired `DEMAND_MIN_RESPONDERS`.
- **1.04 (2026-07-31)** — **Conflict rule generalized: every same-day shift must
  add unique coverage.** 1.03's pairwise containment test left a merged-span
  gap: a shift fully covered by the *union* of a legal staggered double (12p–3p
  plus 2:45p–6p already cover all of 1p–5p) slipped through, as did a new shift
  whose arrival made an existing one redundant. Now a candidate refuses when
  any member of the day's resulting set would be fully covered by the union of
  the others (the pure `redundantRangeIndex` in `domain/intervals.ts`), which
  subsumes identical times and both containment directions. The union is a
  covered set of minutes, not a hull: a shift between two disjoint ones adds
  real time and stays legal, and staggered doubles remain schedulable. The
  engine's candidate filter, the improvement pass (the day set checked with the
  vacated cell excluded), and manual edits all share the predicate;
  `findDayConflict` now reports which side is redundant and the manual refusal
  copy names it ("already cover" vs "covering nothing new"); a day whose stored
  rows already break the rule on their own (possible when block times change
  under a live run) refuses with its own message naming the redundant shift
  instead of blaming the new one, and the reported shift is deterministic
  regardless of row order. Frozen students'
  rows still carry forward verbatim even where history predates the rule.
  `eitherContains` was deleted as subsumed.
- **1.03 (2026-07-31)** — **Doubles: same-day assignments conflict only on
  containment, not overlap.** Students often work a "double": two adjacent blocks
  as one continuous shift, and most adjacent blocks in the real config overlap by
  15 minutes for handoff coverage (e.g. Cashier weekday 2:30p–5:15p then
  5p–8:30p), which the old any-overlap refusal made unschedulable. New rule
  everywhere assignments are constrained: two same-day blocks may overlap by any
  amount provided neither contains the other, inclusively — identical times, and
  containment sharing an endpoint, still refuse, because the pair adds no time
  beyond the larger shift. The pure `eitherContains` (`domain/time.ts`) carries
  the rule; the engine's candidate filter, the improvement pass, and manual
  edits (`findDayConflict`, renamed from `findDayOverlap`, with refusal copy
  naming the covering shift) all consume it. The hours math was already right:
  capacity and the engine's assigned-minutes both union overlapping spans with
  shared time counted once (§5 #2), and the max-hours-per-day cap already binds
  on the merged span, so a staggered double stretching past the cap still
  refuses. The one exception was the weekend cohort-balance accumulator, which
  summed raw block lengths; it now credits merged-span deltas so a double's
  handoff overlap counts once there too.
- **1.02 (2026-07-31)** — **Positions config surface (`/admin/positions`).** Three
  changes. The per-block pick count now excludes test accounts (a `realPickCount` from
  a join to the owning student that drops the `dev-test` group, the same convention the
  response surfaces use), so the number reflects real students; the FK delete guards
  keep counting every selection. Each position shows the weekly seat hours its shift
  targets provide (`seat = target x length x days`, extracted as the pure
  `seatHoursPerWeek` and reused by the capacity check): a plain line when supply is fine
  or there is no roster to compare against, folded into the existing shortfall warning
  when demand outstrips it. Toggling weekend exemption and removing an alias now confirm
  before they act, joining the block-remove and make-alias confirmations. Verified: 672
  tests across 56 files, plus live checks against the F26-roster verify DB (a seeded
  test-account pick excluded from the count, seat hours rendered, and each confirmation
  dialog).
- **1.01 (2026-07-31)** — **Per-student response viewer cosmetics.** Five fixes to
  `/admin/students/[email]`. The POSITION quick-reference card now fills its blank
  subtext line with the student's form-window group (`Group: <name>`, or `Group:
  none` when ungrouped), resolved by `loadStudentDetail`. The availability grid only
  splits a cell into
  preference-vs-schedule halves when *this* student has a generated shift (or the
  admin is in schedule-edit mode); with no schedule to compare against, the
  preference fills the whole square, and the legend drops the split explainer and the
  scheduled swatches (`PrefGridCalculator`, driven by a new `hasSchedule` prop). A
  shift the student picked but that has been dropped from the trial now reads as a
  clear mid-blue instead of a near-white tint. The student-name jump menu closes on
  an outside click or Escape (extracted to a `JumpMenu` client component around the
  native `<details>`). The identity/action header wraps within each group so the
  buttons stay inside the card on a narrow screen (`response-identity` /
  `response-actionbar` classes). Verified: 670 tests across 56 files, plus live
  screenshots at desktop and phone widths.
- **1.00 (2026-07-30)** — **Schedule generation Phase C: regeneration ergonomics
  (roadmap 5.2; `docs/schedule-generation-plan.md`).** The **run history** table on
  `/admin/schedule` with one-click **Restore**: a superseded run flips back to
  current in place, stamping the new `restoredAt`/`restoredBy` columns (migration
  0022, §9); retention now ranks runs by restore-or-generate time
  (`COALESCE(restoredAt, generatedAt)`) so a restored run moves to the front of the
  queue, and the current run is never pruned. A **diff view** compares any two runs
  through a picker defaulting to current vs previous: per-student hour/day/rotation
  roll-ups with expandable per-shift added/removed/moved detail, plus the
  frozen-rows-vs-edited-selections **mismatch list** (auto-assigned weekend cells
  count as selections), all built on the new pure `domain/scheduling/diff.ts`
  (`diffRuns`, `frozenSelectionMismatches`, `stalenessMessage`). A **staleness
  banner** counts both new submissions and post-submit edits since the current run
  (`submittedAt` is write-once, so `updatedAt` catches editors), mirrored by a
  `schedule-stale` warning in the hub's Needs attention panel. The **`Muster
  Schedule` Drive sheet** joins the responses and SL-closes sheets as a third
  `SheetTarget`, sharing the new `buildScheduleMatrix` (`schedule/export.ts`) with
  the shrunken CSV route; generate and restore end with a forced sync (swallowed
  when Drive is disconnected) and the page carries a manual rebuild with a short
  cooldown. Verified: 663 tests across 55 files, plus live restore/diff/prune
  round-trips against an F26-roster dev DB. The run panel's warning lines (dropped
  or skipped students, short of hours, below minimum days) now expand to the
  affected students, each linking to their per-student page (pure
  `domain/scheduling/problems.ts`, mirroring the engine's counters exactly).
- **0.99 (2026-07-30)** — **Admin UX pass: native schedule buttons, one Save per
  position, the position capacity warning, and the per-student schedule editor.**
  Five owner-directed changes, verified end to end against the imported F26 roster
  (353 on roster) plus 120 synthetic submissions. **(1)** The `/admin/schedule`
  action buttons (Update schedule, its confirm step, Save settings) drop their
  local chip styles for the default browser button look `/admin/positions` already
  uses. **(2)** Each position card on `/admin/positions` gets a single **Save
  changes** button writing the details fields and every edited block in one
  transaction (new batched `savePosition` action; the per-row saves and
  `updatePosition`/`updateBlock` are deleted), with one aggregate confirm when time
  edits touch picked shifts. **(3)** New pure `positionCapacityCheck`
  (`domain/config-validation.ts`): weekly seat-hours from staffing targets (null
  targets count zero; weekday blocks staff five days, weekend blocks two, both
  rotation weeks) against on-roster headcount × position minimum hours — an amber
  shortfall card in the block editor, a quiet set-targets notice when a position
  has no targets, and a `position-capacity-<id>` warning in the hub's Needs
  attention panel. **(4)** The per-student availability card becomes
  **Availability and schedule** (§10a): cells split diagonally between the
  student's pick and the current run's assigned shift, and an Edit mode toggle
  adds **Edit schedule** — per-cell manual overrides on the current run, backed by
  the new `schedule_assignments.source` column (`engine`|`manual`, migration
  0021, §9). Admin preference saves that fail hard rules now warn and require an
  explicit Save anyway, raising `revalidation_failed` through the generic
  revalidation seam (previously such saves landed silently). Carry-forward for
  frozen students preserves `source` (fixed in `generateSchedule`, which would
  have reset every carried row to engine). **(5)** The **batch schedule-created
  email is removed** (roadmap 2.4, per the 6.1 decision): the
  `/admin/schedule-email` page, its send action, the recipient preview and
  throttle path (`loadScheduleEmailPreview`, `schedule-email-actions.ts`,
  `ScheduleEmailPanel`), the `sendScheduleCreatedEmail` template caller, and
  the hub's nav card are deleted. The generic
  `sendEmail` core (the magic-link mail and the change digest sit on it) and
  `submissions.scheduled` (the generation freeze unit and To-review filter)
  stay. `submissions.schedule_email_sent_at` remains in the schema but is dead —
  nothing reads or writes it; the physical drop is deferred to a later release
  once a schedule cycle has passed (no migration in this change). Docs: §9,
  §10, §10a, §12, §17, §18, `CLAUDE.md`, `docs/architecture.md`,
  `docs/schedule-generation-plan.md`, `docs/roadmap.md`.
- **0.98 (2026-07-30)** — **Schedule generation is in scope; W2W tops out at an
  importable document; stale spec text reconciled (docs only, no code).** Two changes,
  both to what the documentation *claims*. **(1) Scope.** §17 stops listing schedule
  writing as a non-goal that generation is an exception to, and states it plainly:
  generation is a first-class feature, permanently bounded by being advisory and
  admin-only. The W2W bullet gains its ceiling — **no programmatic integration ever**,
  but a **document Muster produces and a human uploads into W2W** is allowed and
  recorded as a possible future feature (roadmap 5.3), not built and not scheduled. The
  header block, §18's phase list, `docs/roadmap.md` (new Tier 4/5, rewritten Parked),
  `docs/schedule-generation-plan.md` (whose "no W2W integration, **ever**" now reads as
  the API boundary it meant), `CLAUDE.md`, and `README.md` all say the same thing.
  **(2) Reconciliation** of the drift the 2026-07-08 audit logged and nothing folded in:
  §5/§8 rule tables gain the `desired_hours` hard check (v0.34, previously documented
  only in §7) as **#10** — appended, not inserted, so the many "§5 #8"-style references
  stay valid; §9 gains `Group.lockAfterSubmit` and an **AppSetting** entity (the
  key/value store was undocumented despite holding ~15 keys), corrects `MagicLink` to
  the as-built 30-minute token + standard JWT, and records `RosterImport.skippedNonWisc`;
  §11 annotates the window-scoped cookie and admin revoke UI as deferred where the prose
  read as current, fixes `sched@` → the verified `re.hauge.rocks`, documents the
  dev-login bypass as the third auth path, and marks the roster-key question resolved
  while keeping it as a per-import operational check; §7b/§12 state the caps that were
  changelog-only (10 extracurricular files, 20 travel entries, 15 MB proof, 10 MB
  roster, 20 MB action body) plus the responses sheet's 404 self-healing recreate, and
  flag the two §12 promises that were never built (image retention purge, Drive refresh
  token idle touch); §14 records Drizzle as decided (v0.8) instead of "decision
  pending"; §15 adds the UptimeRobot status page; §16 marks #1 and #5 resolved and
  widens #6; §6.3 drops a cross-reference to a §16 item that no longer exists.
  **(3) Ops closed out.** The nightly backup **cron is installed** on the box
  (`/usr/local/sbin/backup-mariadb`, root crontab `17 3 * * *`) and the one-time v0.63
  production seed of `roster_title_mappings` has been run, so both drop off the
  open-items lists; `docs/deploy.md` swaps the stale one-time note for a **Backups**
  section carrying the commands that confirm the cron actually fires (a schedule line
  that never runs looks identical to one that does until you check for dumps). The ops
  backlog is now empty. **(4) Decided: remove the batch schedule-ready email**
  (roadmap **6.1**). All it can say is that a schedule exists — the final schedule lives
  in W2W, and what Muster holds is a recommendation the scheduler may have edited away
  from — so it carries an admin surface, a preview/throttle path, and a DB column to
  deliver one line the scheduler could send by hand. §10a and §9 are marked accordingly;
  the generic `sendEmail` core and `submissions.scheduled` (the generation freeze unit)
  stay. The standing wish — mail students their **actual shifts plus reminders**, which
  first needs Muster to hold the final schedule — is recorded in `CLAUDE.md`. No
  behavior, schema, or code changed in this entry; 6.1 is a queued task, not a removal.
- **0.97 (2026-07-29)** — **Record production go-live (§15); `/admin/closes` full-width
  + no horizontal scroll.** Muster is live in production and released to employees;
  §15 and CLAUDE.md now say so up front, since changes from here on need to be careful
  and non-destructive. Separately: the Close Shifts table on `/admin/closes` overflowed
  its page and showed a horizontal scrollbar once claims started populating the
  "Claimed by" column. Two fixes: the page is now `Page width="full"` (matching the
  other wide admin tables) instead of the 1000px-capped `wide`, so it uses the full
  window on desktop; and `CloseClaimsTable` now renders as a `.stack-table` (the
  existing responsive-table convention from `ResponseList`/`GroupWindowsTable`) so it
  stacks into labeled cards under 720px with no scrolling. The actual overflow cause
  was subtler than the page cap: multiple claimants rendered as adjacent
  `white-space: nowrap` `<span>`s with no text node between them, so the browser had
  no line-break opportunity between names and the whole claimant list became one
  unbreakable run. Moved the ", " separator outside the per-claimant nowrap span so
  names can wrap onto their own lines while each name stays glued to its own remove
  button.
- **0.96 (2026-07-29)** — **Roster workbook read made linear (§4.2); fixes the
  launch-day outage.** `worksheetGrid` in `roster/read-workbook.ts` looped to
  `ws.rowCount`/`ws.columnCount`; both are O(rows) getters in ExcelJS (columnCount
  walks every row per access) and `getRow` materializes each index it touches, so a
  sheet whose used range is polluted far below the roster (a stray value or
  formatting near the sheet bottom, which the real tracker has) made the read
  quadratic. The 2026-07-29 12:48 tracker upload pinned the Node event loop at 100%
  CPU; the app stopped accepting connections and every request 502'd until the
  container restart at 15:15. The grid is now built with `eachRow` over populated
  rows only, bounded per row by `row.cellCount` (blank rows still read as empty
  rows; header scan and mid-sheet blank handling unchanged; grid rows are now ragged
  rather than padded to a uniform width, which the parse layer already tolerated).
  Regression test: a stray cell 20,000 rows down must parse in milliseconds, so the
  test times out if the quadratic read ever returns. Root-caused live via
  `SIGUSR1` + inspector `Debugger.pause` on the wedged process.
- **0.95 (2026-07-28)** — **Per-student dashboard: pin the availability group to the front
  of the flow (§10a).** The scheduler reads the availability grid, its automatic flags, and
  the course schedule together, so the three are pinned to the front of the card flow as a
  group: **availability preferences** first (item #1, always top of the left column), then
  the **flags** card, then **course schedule**. The dashboard is a CSS multi-column masonry
  that fills column-by-column, so a contiguous front group stays contiguous (flags is short
  and packs under preferences or at the top of the next column, with course schedule right
  after). Before, course schedule was the fourth card and the flags card sat below it, so
  the variable-height Close-claims card and the flags card scattered them across columns.
  The flags card is submission-gated, so an unstarted response simply drops it and course
  schedule becomes item #2. Pure reorder in `/admin/students/[email]` (plus dropping a
  redundant single-child fragment on the flags card); no other card is ordered.
- **0.94 (2026-07-27)** — **Admin toggle for late travel (§5 #8, §7b, §8).** The
  late-travel policy is now runtime config instead of a code constant: an **"Accept late
  travel"** checkbox beside the cutoff on `/admin/groups` (`setLateTravelAccepted`,
  `SETTING_LATE_TRAVEL_ACCEPT`, read via `getLateTravelPolicy` in `lib/settings.ts`;
  `LATE_TRAVEL_POLICY` in `domain/travel.ts` stays the "refuse" default). With it on,
  the travel step keeps accepting entries past the cutoff (removal stays open with
  them), the entries store `excused: false`, and finalize raises `travel_late` — the
  dormant accept-and-flag paths now live. Every cutoff gate reads the setting
  (`addTravelRequest`, `removeTravelRequest`, the `/travel` page state); an admin
  on-behalf entry still stores excused. Late entries render a **red outline + red
  "late"/"not excused (late)" pill** on the student's `/travel` list, the
  upcoming-travel list, and the per-student travel card, and the student form shows a
  marked-late notice instead of the closed notice. The hub's `travel-cutoff-past`
  warning is suppressed while the toggle is on (there is no wall to warn about). +1
  test, 617 pass.
- **0.93 (2026-07-27)** — **Travel resolved marker + imminent-travel alert (§10a, §10b).**
  Travel entries gained a **`resolved`** boolean (migration `0020`), an admin review marker
  the scheduler ticks once a trip is worked into the W2W schedule; it is separate from the
  cutoff-derived `excused` flag (which stays always-true under the "refuse" policy). A
  `TravelResolvedCheckbox` (mirroring `ChangeRequestResolvedCheckbox`) renders on the
  **Upcoming travel** list (`/admin/travel`) and the per-student travel card, both green-tinting
  a resolved row; the admin-gated `setTravelResolved` action persists it. The hub's **"Needs
  attention"** panel now raises a **warning** (`travel-imminent-unresolved`) for any unresolved
  trip **starting within `IMMINENT_TRAVEL_DAYS` (2) days**, naming up to three students. All
  policy stays in the pure `dashboard-view.ts`: the snapshot's `travelCount: number` was
  replaced by a single de-duped `travel[]` list that drives both the travel tile count and the
  alert (retiring `loadTravelCount`). +6 tests.
- **0.92 (2026-07-27)** — **Generate a sign-in link for a student from the per-student
  view (§11).** The per-student header (`/admin/students/[email]`) gains a **Sign-in link**
  control that mints a single-use magic-link token on demand and shows it in a modal with a
  copy field, so an admin can send the link to someone Google won't let in without leaving
  the response. New admin action `generateStudentMagicLink` (`admin/actions.ts`) reuses
  `issueMagicLink`; it is admin-gated, checks the target is a known student, and assembles
  the `/magic/redeem` URL from `env.NEXTAUTH_URL` (never a caller-supplied one). Unlike the
  self-service `requestMagicLink` there is no cooldown (explicit admin action, not
  roster-probing input) and no email is sent. The email is **not embedded** in the URL
  (redemption stays bound to token+email); the modal shows it separately as the reminder the
  student needs to activate the link. New client control
  `components/admin/GenerateMagicLinkButton.tsx` reuses the shared `Modal` +
  `MagicLinkCopy`.
- **0.91 (2026-07-27)** — **Flag the last roster import's non-wisc.edu skips (§4.2, §10b).**
  The importer already drops non-wisc.edu rows (they can sign in through neither Google nor
  magic-link, both gated on `isWiscEmail`), so a real worker entered with a wrong email
  silently never lands on the roster. A new `roster_imports.skipped_non_wisc` column
  (migration 0019) records the per-import count, `getRosterStatus` carries it, and the admin
  hub's "Needs attention" panel flags **the last import's** non-wisc skips as a warning
  (`import-skipped-non-wisc`), which clears on a clean re-import. The on-roster
  `non-wisc-emails` warning from 0.89 stays as defence in depth (it can only fire if such an
  address reaches the roster another way). +2 tests.
- **0.90 (2026-07-27)** — **Admin hub: the Test accounts group no longer shows in
  Response progress (§10b).** It is not a real cohort to track submissions against, so
  `buildDashboardView` filters it out of the group-progress table; it still appears and
  is manageable on `/admin/groups`.
- **0.89 (2026-07-27)** — **The admin hub's "Needs attention" surfaces config and
  integration errors (§10b).** The alert list was blind to the positions/shift-blocks
  configuration and to several env/settings misconfigurations; each is now surfaced by
  reusing an existing pure seam rather than re-deriving. **Positions:** every active
  position with on-roster students runs through the same `blockSetWarnings`
  (`domain/config-validation.ts`) the `/admin/positions` editor shows. A block set that
  can never reach the hour or day floor (the extreme being **no blocks at all**) is a
  `danger` (those students can never submit); a missing weekday or weekend layout is a
  `warning`. `blockSetWarnings` gained two kinds for this: `no_weekday_blocks` and
  `min_days_unreachable` (a day floor no selection can span, e.g. a Shift Lead whose config
  is weekend-only maxes out at 2 distinct days, under its 3). **Assignment/roster:**
  on-roster students left on a **deactivated or merged** position (a warning; also the
  `nonassignable-position-students` count), roster emails that are **not `wisc.edu`** or
  that **look like a name alias** rather than the NetID Google returns at sign-in, and the
  ghost-title alert now leads with the **affected student count** instead of the number of
  titles. **Env/settings:** email on with **no Resend key** in prod (`danger`),
  `DRIVE_FOLDER_ID` unset, the **travel cutoff already past** while a window is open, a
  **recently closed window** that left members unsubmitted, and the running **responses /
  SL-closes sheets that have never synced**. **Integration health:** a new
  `drive_last_error_at` stamp (set in `relayUpload` / `upsertManagedSheet` on any throw)
  drives a **`drive-failing`** danger when it is newer than `drive_last_ok_at`, catching a
  revoked grant the row-existence "connected" check cannot see; it clears itself on the
  next success. The **digest-scheduler** alert is no longer gated on the open queue: it
  calls `digestRunHealth()` directly, so a dead scheduler surfaces even on a quiet day.
  **Nudge lists** are scoped to open windows (a reminder cannot help a student whose window
  has not opened or has closed). **Boot guard:** `env-guard.ts` now refuses to start prod
  with empty `GOOGLE_CLIENT_ID`/`SECRET` or a localhost `NEXTAUTH_URL`. All policy stays in
  the pure `dashboard-view.ts` / `config-validation.ts` / `env-guard.ts`; +34 tests, 602 pass.
- **0.88 (2026-07-27)** — **Hire-date filter on the group-assignment picker** (§13,
  roadmap 2.2). "Assign students" on `/admin/groups` gained a before/after/on hire-date
  compare, alongside position/roster/group, resolving the "optional follow-up" noted in
  §13; it reuses the response dashboard's `matchesStarted` comparator against the same
  `hiredOn` field.
- **0.87 (2026-07-27)** — **Position filter on the response dashboard** (roadmap 2.2).
  `/admin/responses` gained a Position dropdown alongside Group, filtering to a
  position (or "No position") the same way the group filter works; it lives in the
  URL so it follows the admin into the per-student prev/next walk.
- **0.86 (2026-07-27)** — **Roster import reads the PC & Training Tracker (§4.2, §9,
  §16.2).** The workbook changed shape for the new year: one sheet per dining unit
  (Muster reads **Gordon**) with a **Status** column, and no People Coming / People
  Leaving split. The importer now reads a single sheet, in either **.xlsx** or a
  **.csv** export of one sheet, chosen by name on the upload form (else the first of
  Gordon / People Coming present), so older PCPL workbooks still import.
  **Being listed in the sheet is what puts someone on the roster**, and dropping out of
  it is what takes them off. The sheet's **Status** column is an administrative marker
  that says nothing about roster membership, so it is **not ingested at all** — every
  listed person imports `onRoster: true`. Removed with the split: `readPeopleLeaving`,
  `parseLeaving`, `reconcileLeaving`, `RawLeavingRow`, `LeavingStudent` and the
  both-sheets "moved within workbook" reconciliation, which only existed because a
  promotion wrote a person into both sheets (the 0.37 defect). `reconcileAdmins` stays.
  New **absence guard** (§4.2), an **all-or-nothing gate**: if more than **20%** of the
  roster would be taken off, the **whole import is refused** (`RosterGuardError`, thrown
  before the transaction, so nothing is written and no audit row is recorded) rather
  than partly applied. The admin sees who would have gone and re-runs with the override
  (checkbox on `/admin/roster`, `--allow-mass-deactivation` on the CLI). No small-roster
  floor. Format handling: two-row headers, per-sheet column
  order, exact-before-fuzzy header matching (the tracker has both "Email" and "Welcome
  Email"), `yyyy/mm/dd` start dates, and **CP1252 decoding** for CSV exports, without
  which "Retail and Café Team Member" (47 rows) became an unmapped ghost title;
  `normalizeTitle` now strips accents and that title maps to Barista in the seed
  fixture. New pure seams, all TDD: `roster/csv.ts` (`parseCsv`), `extractRosterRows`,
  `evaluateAbsenceGuard`, `RosterFormatError`, `RosterGuardError`; `read-workbook.ts` is
  now a thin source adapter returning a `string[][]` grid. Verified against the real
  Gordon sheet and its CSV export (identical results: 192 students, 6 admins, zero
  unmapped titles) plus the Carson/Catering sheets and the old PCPL workbook; a
  wrong-sheet upload was confirmed to leave the database completely untouched.
  +35 roster tests; 568 pass.
- **0.85 (2026-07-26)** — **Tunable scheduling parameters.** New
  `domain/scheduling/params.ts`: `SchedulingParams` = max hours per day (1 to
  16, default 8) plus night and evening priorities (0 to 100, defaults 50/25),
  admin-edited in a Generation settings panel on `/admin/schedule`, stored as
  one JSON `app_settings` row (`schedule_params`), applied at the next update,
  and snapshotted into each run's stored report (shown in the run panel). The
  cell choice changed from tier-first lexicographic (which filled nights to
  capacity before mornings saw a single seat) to a **blended pull**: targeted
  cells rank by their unmet share of target plus the tier's priority/100, so
  100 reproduces fill-nights-first, 0 fills targeted cells evenly, and the
  default keeps nights running about half a target ahead while mornings still
  get coverage; untargeted cells rank after every targeted one. The
  improvement pass uses the same pull (destination must beat the vacated
  cell's, evaluated with the seat lifted out), and the day cap everywhere is
  the tunable value. Verified live: at priority 50 the synthetic-cohort Shift
  Lead mornings went from mostly 0/5 to covered while nights stayed at or near
  target, and at a 6h cap no non-frozen student's day exceeded 6h (frozen rows
  stay verbatim by design). (Numbered 0.81 on its branch; renumbered at merge
  because main had claimed 0.80 through 0.83.)
- **0.84 (2026-07-26)** — **Recommended schedule generation (Phase B of
  `docs/schedule-generation-plan.md`; roadmap 5.1).** New pure engine in
  `domain/scheduling/` (engine, improve, seats): deterministic first-come-first-serve
  by `submittedAt` (tie: email) over submitted on-roster students. Per student it
  clamps desired hours to the floor and the 20/30h cap (that cap's first actual
  enforcement — §5 #3), seeds one weekend cell (non-exempt positions) plus the
  position's minimum day span (2, SL 3), then fills already-worked days before
  opening another, holding every day's merged span to **at most 8h**, preferring
  later-ending (Night ≥ 8p, then Evening ≥ 5p) and scarcer cells against
  `desiredCapacity`; weekend capacity binds per rotation week (cohort + every-weekend
  opt-ins). Cohorts a/b balance by assigned weekend load; opt-ins land in both weeks.
  A bounded same-day improvement pass then relocates seats into scarcer, later cells
  without dropping anyone's hours or day count. **`submissions.scheduled` is the
  freeze switch:** a scheduled student's rows carry forward verbatim through every
  later run (dropped only when they leave the roster, and reported), which replaces
  the planned per-assignment pin concept and collapses the incremental/full mode
  split to one "Update schedule" action (two-step confirm, no typed phrase needed).
  Runs are **append-only**: `schedule_runs` (current/superseded, run report in
  `summaryJson`, retention 10) + `schedule_assignments` (cohort per row), migration
  0018. `/admin/schedule` gains the run panel, assigned-vs-target grid cells (weekend
  shown as A·B, selection supply in the tooltip), a per-student assignment table, and
  a CSV export; recommendations stay admin-only. New seeded dev script
  `npm run dev:generate-availability` (`--seed/--students/--fill/--bias`, `--clean`)
  creates synthetic-NNN@wisc.edu students whose submissions pass the real
  `validateAvailability`, refusing production. §9 entities, §10a, §17 and
  `docs/architecture.md` updated; the plan doc reflects what shipped. (Numbered
  0.80 on its branch, with migration 0017; renumbered at merge because main had
  claimed both.)
- **0.83 (2026-07-26)** — **The admin hub's nav rail fits one screen (§10b).** The rail ran
  past the fold on a desktop window, so reaching Email settings meant scrolling the page. Each
  `NavCard` loses its description line and becomes a single 30px row of icon, label, and count;
  the group headers shrink to small caps; the rail narrows to 236px and hugs its links instead
  of stretching to the body's height. That takes it to 536px for all 13 links, which clears a
  660px viewport (the smallest common laptop) with room to spare. A count that needed a word of
  explanation ("27 short", "124 ungrouped") now carries it as a tooltip and `aria-label` rather
  than widening the pill, and long labels ellipsize rather than wrap so every row is the same
  height. **Sign out moves out of the rail** to a text link beside the admin email in the page
  header (`SignOutLink`, sharing the pending-state convention via a new `SubmitTextLink`). The
  `align-self: start` that makes the rail hug has to live inside the desktop media query: the
  under-960px drawer is `position: fixed` and would otherwise stop short of the viewport foot.
  Verified in the browser at 1512x860, 1280x660, and as the mobile drawer at 760px; 496 tests
  still pass.
- **0.82 (2026-07-26)** — **Submitted / last-updated timestamps mean what they say (§9, §10a;
  migration `0017`).** `updated_at` was `ON UPDATE CURRENT_TIMESTAMP`, so **every** write to
  the row moved it — including admin ones. A scheduler adding a note, ticking "scheduled", or
  saving availability on a student's behalf made the response look like the student had just
  edited it. The column is no longer auto-updating (migration `0017` drops the clause); every
  **student-side** write now sets it explicitly (availability save, finalize, their evidence
  uploads/removals, the `/me` confirm), and admin writes deliberately leave it alone. Evidence
  actions get an `editStamp`/`touchSubmission` seam keyed on the same `onBehalf` flag the gate
  already resolves, which also fixes a gap: adding or removing a travel entry or a proof file
  only wrote child rows, so it never moved the parent's stamp at all. `submitted_at` becomes
  **write-once** — `finalizeSubmission` sets it only when null, so a student who finishes the
  wizard again keeps their original submit time (it used to be overwritten), and `0017`
  backfills any submitted row missing one. Two knock-on improvements: the hub's stalled-draft
  detection no longer counts an admin note as student activity, and "recent submissions" no
  longer re-sorts a re-submitter to the top. The §10a header now shows **both** stamps in one
  bordered panel, labelled and in primary text instead of 12px light-grey fine print, on two
  tight lines so the bar keeps its original height (verified: the panel is 38px against the
  40px avatar, and hiding it leaves the header at the same 69px). Drafts read "not yet" for
  Submitted rather than borrowing `updated_at`, which the old header did, mislabelling an edit
  time as a submit time. No new tests: this is schema + action behaviour with no pure seam, so
  it was verified end-to-end against a live DB instead (478 existing tests still pass).
- **0.81 (2026-07-16)** — **Availability + course schedule on the student's behalf (§10a).**
  The response page's grid was a calculator that could never commit: a scheduler could try a
  schedule but not record it. It now **saves**. Once a trial differs from the student's
  picks a **Save** joins Reset/Clear (Save → Saving → Saved, then it retires itself), calling
  the new `saveAvailabilityFor(student, …)`. That action gates through
  `requireEditableStudent(student)` like the evidence actions, and shares a new private
  `persistAvailability` with the student's own `saveAvailability`, so an admin edit lands
  **exactly** how a student's save would: an already-submitted response stays submitted and
  gets its weekend auto-assign + flags re-applied, an unstarted one gets a draft row and
  stays "missing" until the student confirms. Two deliberate differences, both because the
  admin is the authority rather than the window: **no hard-rule gate** (a below-floor
  selection can be recorded on purpose, as travel can be added past the cutoff), and it
  writes **selection + rotation only** — the student's requested hours and their note are
  never touched, since the grid doesn't edit them. The **course schedule** gains the same
  in-place **Add** the Travel/Extracurricular cards have: `uploadCourseSchedule` already
  took an on-behalf `student` field, so this is `AddEvidenceButton` learning a third kind,
  not a new path. With one on file the control reads **Replace** (a schedule is one column,
  not a list; the old Drive file is relay-deleted as before). No schema change, and the
  privacy invariant is untouched (no image bytes, still the admin `drive.file` grant).
  +5 tests (478 total); the save was verified end-to-end against a live DB, including the
  submitted-response auto-assign path.
- **0.80 (2026-07-16)** — **Weekend columns run Sun then Sat (§7).** The weekend grids
  ordered their columns Sat | Sun, which reads as one contiguous Sat+Sun weekend — the
  exact misreading 0.42's divider was added to prevent. The scheduling week starts on
  Sunday, so the columns now run **Sun | Sat**: Sunday opens the week, Saturday closes
  it, and the divider between them lands on the real week boundary. `WEEKEND_DAYS`
  (`domain/types.ts`) flips to `["sun", "sat"]` and is now the single source for weekend
  column order — the student grid, the admin `PrefGridCalculator`, and the admin hub's
  coverage cells all follow it (the hub's private `WEEKDAYS`/`WEEKEND` copies were
  deleted in favour of the domain constants). `ALL_DAYS` becomes a coherent Sunday-start
  week (`Sun, Mon..Fri, Sat`) instead of the incoherent `Mon..Fri, Sun, Sat` the flip
  would otherwise have produced, so the change-request day picker and the responses
  export both sort Sun→Sat. `weekSplit` and the `avail-grid--weekend` CSS keep the rule
  between the two columns (the CSS selectors are positional and needed no change).
  Visual + ordering only: no schema, no copy, no model change. Weekend auto-assign is
  unaffected (it picks uniformly at random over the same candidate set; only the
  enumeration order moved). 473 tests pass.
- **0.79 (2026-07-16)** — **Target staffing + schedule coverage (roadmap 5.1; Phase A of
  `docs/schedule-generation-plan.md`).** Shift blocks gain an optional `desiredCapacity`
  (target headcount per day the block runs), edited inline on `/admin/positions` (a
  number field per block row; `validateDesiredCapacity` allows 1–99 or blank = no
  target; a capacity-only save skips the picked-shift time confirm). New
  `/admin/schedule` (hub nav: Review) shows supply vs target per (block × day) cell
  from submitted on-roster availability: pure `domain/scheduling/coverage.ts` (ok/short/severe
  grading against the target, severe = under half; lateness tiers Night ≥ 8p /
  Evening ≥ 5p off the block end; derived Close tag; shortfall summaries) + loader
  `schedule/data.ts`. Coverage counts **include** the auto-assigned weekend cell,
  unlike the demand ranking (§7): coverage asks who *can* work a cell, not who chose
  it. §17 narrowed accordingly: recommendation-only generation is planned; writing
  schedules and any W2W integration stay out of scope. (Numbered 0.77 on its branch;
  renumbered here because main's merge of phase-2 had already claimed 0.77 and 0.78.)
- **0.78 (2026-07-16)** — **Roster-wide student pages (§9, §10, §10a, §13.1).** Landed on
  `main` as 0.68 and renumbered here: phase-2 had independently used 0.68–0.77, and this
  merge brings the two lines together. The
  scheduler can now open the page of **any** student on the roster and record scheduling
  details, whether or not that student ever filled the form in. New
  `submissions.confirmed_at` (migration `0015`, backfilled from `created_at` for existing
  rows) is stamped **only** by the "Yes, that's me" confirm on `/me`, so it, not the
  existence of a row, is the "student engaged" signal: one shared `responseStatus()` rule
  derives **submitted / draft / missing** for the response list, non-response tracking,
  and the per-student header, and an admin-created stub therefore never drops someone off
  the chase list. `/admin/responses` goes roster-wide (students LEFT JOIN submissions)
  behind a **Show all students** switch (`all=1`, default off, so the view is unchanged),
  badging never-started students red "missing"; the prev/next walk always includes whoever
  is open, and the search box is more visible. `/admin/non-responses` links every name to
  the student's page. The per-student page renders **without a submission**: hour cards,
  the hours calculator over an empty grid, scheduler notes, and empty evidence cards, each
  with a quick link to add entries (the Flags panel stays hidden until the student starts,
  since every check would read as failing against an empty selection; no position ⇒ a
  notice instead of the calculator), and the header rings red with a draft/missing badge
  until it's submitted. Scheduler notes and the scheduled mark **create the draft on
  demand** (`ensureSubmissionId`, roster-gated; delete still refuses when there is nothing
  to delete). **Admin-on-behalf evidence entry:** `/course-schedule?student=<email>` and
  `/travel?student=<email>` render for an admin acting for a student (banner, no wizard
  breadcrumb); `requireEditableStudent(onBehalfOf?)` admin-gates it and skips the group /
  window / post-submit gates, the travel cutoff (§8) still applies, and the Drive relay +
  the no-image-bytes invariant are untouched.
- **0.77 (2026-07-16)** — **Weekend grids: Sat visually separated from Sun (§7, §10a;
  roadmap 1.8).** The scheduling week starts on Sunday, so Sat and Sun sit at opposite
  ends of the week — yet both weekend grids drew them as adjacent columns, reading as
  one contiguous Saturday→Sunday weekend. The two columns are now split by a wider gap
  plus a thin vertical rule: the student selection grid (`AvailabilityForm` `Grid`)
  gains an `avail-grid--weekend` table variant whose column rules live with the other
  grid classes in `globals.css`, and the admin per-student calculator
  (`PrefGridCalculator` `CalcTable`, which had absorbed the roadmap note's `PrefTable`)
  gets a small `weekSplit` per-column style matching that component's inline-style
  convention. Purely visual — extra padding on the Sat/Sun sides plus a `borderLeft`
  on the Sun column, in each grid's own border colour — with no copy, no model change,
  and the weekday grid untouched.
- **0.76 (2026-07-16)** — **Configurable excluded roster titles (§4.2; roadmap 1.7).**
  The import's skip list moves from code to admin config: `excluded_roster_titles` in
  `app_settings` (one title per line, normalized + de-duplicated via `normalizeTitle`,
  so comparison is case-insensitive), edited in a new panel on `/admin/roster`
  (`ExcludedTitlesPanel` + admin action `setExcludedRosterTitles`; accessor
  `getExcludedRosterTitles` in `settings.ts`). Until first saved the importer falls
  back to the hardcoded `SKIP_TITLES` fixture, now the initial default only; saving an
  empty list excludes nothing. `parseRoster` stays pure and takes the excluded set as
  a parameter; `importRoster` reads the stored value through its own db handle
  (CLI-safe, like the title map), so the `/admin/roster` upload and
  `npm run roster:import` both honor it. The pure seams (`normalizeExcludedTitles`,
  `effectiveExcludedTitles`) and the setting key live in `roster/position-mapping.ts`,
  tested there. No schema change.
- **0.75 (2026-07-16)** — **Digest goes in-app: scheduler replaces host cron (roadmap
  3.1).** The daily change-request digest no longer needs a crontab on the box — the
  exact setup step that was still uninstalled in prod. `src/instrumentation.ts` (Next
  server-start hook, Node runtime only) starts a **tick loop** in
  `changes/scheduler.ts` (5-minute interval plus a boot tick): each tick asks the pure
  `isDigestDue` in `changes/digest-schedule.ts` (TDD) whether the **7:00
  America/Chicago** send instant — DST-correct zone math, unlike the fixed-UTC
  crontab — has passed without a recorded run (never-ran ⇒ due, so the scheduler
  **catches up after downtime** instead of skipping the day), then takes an **atomic
  compare-and-set claim** on `change_digest_last_run` (`claimChangeDigestRun`; 0
  affected rows = lost race) before `runChangeDigest`, so two processes on one DB
  cannot double-send. Gated by `digestSchedulerEnabled`: **always on in production**,
  off elsewhere unless `DIGEST_SCHEDULER_DEV=1`, so dev servers and Playwright runs
  never send spontaneously. The token route `POST /api/cron/change-digest` stays as a
  **manual fallback trigger** (bypasses due-check + claim; `CRON_SECRET` now optional).
  The 0.74 health surface adapts: `digestRunHealth` (`disabled` | `starting` |
  `never-ran` | `stale` | `ok`, with a 15-min startup grace fed by `process.uptime()`)
  replaces `digestCronHealth`, the `no-secret` state and the crontab setup card are
  gone, and the panel/hub copy points at the app logs instead of the crontab.
- **0.74 (2026-07-15)** — **Digest cron health on /admin/email-settings.** The digest
  panel no longer claims a bare "on" from the DB toggle alone: the page computes
  **cron health** server-side (pure `digestCronHealth` in `changes/digest-health.ts`:
  `no-secret` when `CRON_SECRET` is unset so the endpoint refuses every run,
  `never-ran` when no run is recorded, `stale` past `DIGEST_STALE_HOURS`, else `ok`)
  from the v0.71 `change_digest_last_run` stamp. While enabled but unhealthy the card
  goes danger-toned, titles the specific failure ("the daily job has not run yet" /
  "has stopped running" / "the server cannot send it"), and shows the **crontab setup
  steps** (verbatim from docs/deploy.md, Server prerequisites step 7) until the job's first recorded run; a
  **"Last run"** line renders always. `DIGEST_STALE_HOURS` moved out of
  `dashboard-view.ts` into the new module so the hub and the settings page share one
  staleness threshold.
- **0.73 (2026-07-15)** — **Admin hub: sign out moves into the nav rail (§10b).** The
  button leaves the page bottom and pins to the rail's foot (drawer bottom on a
  phone), so the rail is the one place for every leave-the-page action.
- **0.72 (2026-07-15)** — **Admin hub: nav rail beside the status body (§10b).** The
  three navigation groups (Review / Configuration / Email) no longer float in the
  masonry as separate cards; they join into **one page-height rail on the left**
  (same destinations, same headers, same count pills), and the status content
  (progress + alerts, the tile strip, the panels) becomes the body on the right
  (`.admin-shell` in `globals.css`). Under 960px the rail becomes a **slide-out
  drawer** behind a floating menu button (`AdminNav`, a thin client shell; the nav
  content stays server-rendered), so the status content owns a phone screen.
  Mobile no longer scrolls the page sideways: the hero grid floors its columns at
  `min(420px, 100%)` instead of a hard 420px, and the group-progress table opts
  out of the generic 680px stack-table width (`.stack-table--fit`) to fit the
  narrower hero panel.
- **0.71 (2026-07-14)** — **Admin hub: a dashboard that carries state (§10b).**
  `/admin` was 13 bare links and loaded no data. It is now the daily entry point.
  **Response progress** (submitted / draft / never-started against the on-roster
  count, overall and per group, each group's window state and days remaining).
  **Needs attention**: an alert list that renders only what is actually wrong,
  most urgent first, and collapses to "Nothing needs attention" otherwise. It
  surfaces three states that were previously **invisible** — students in **no
  group** and groups whose window is **unconfigured** (both silently lock the form
  shut; `resolveStudentAccess` / `windowState` already knew, nothing ever told a
  human), and **`revalidation_failed`** submissions (stored data that stopped being
  valid when the blocks changed under it). **Tiles**: To review (submitted, not yet
  marked scheduled), change requests + age of the oldest, flags by type, travel in
  the next three weeks, SL closes short. **Panels**: Least staffed shifts, Recent submissions +
  a 14-day submissions sparkline, Students to follow up (stalled drafts / never-started /
  missing course schedule, with copy-emails), System status, and the original 13
  destinations grouped by job. **Every count links to the list it came from.**
  A **student quick-search** (`/` to focus) filters the roster client-side.
  New: **`review` filter** (`todo` | `done`) on the response list, so the To-review
  tile has a destination. New state, so the hub can be honest rather than guess:
  **`change_digest_last_run`** (stamped on *every* digest run, including the no-ops,
  so a never-installed cron stops looking like a quiet week) and
  **`drive_last_ok_at`** (stamped on any successful Drive write, since no token
  expiry is stored and the only real probe uploads a live file). **Least staffed shifts**
  ranks (block, day) cells by how many students picked them *themselves*
  (machine-assigned weekend cells excluded, or they would mask the very weekend
  thinness it exists to show); it **ranks, it does not alarm**, because no per-block
  headcount target is modeled. Layering: `admin/dashboard.ts` fetches (aggregates
  only; one thin row per on-roster student so the splits stay consistent with
  `/admin/non-responses`), the **pure** `admin/dashboard-view.ts` owns all policy
  (TDD), the page renders. The per-student view's private card/tile primitives moved
  to `components/admin/ui.tsx` and both surfaces now share them.
- **0.70 (2026-07-14)** — **Launch-readiness UX fixes (§18c) + README.** A pre-send pass
  over the flow students will actually see (walked on a 390px phone viewport) and the admin
  surfaces, ahead of the semester send-out. Three code fixes:
  **(1) Window copy contradiction.** `/me` told a student to "check back during the window
  shown above" while showing no window, which is exactly what the seeded default group
  (both bounds null ⇒ `unconfigured`) produces. The read-only line is now the pure
  `readOnlyNotice(state)` in `groups/window-message.ts`, returning `null` for
  `unconfigured` (the banner above already states the situation and the action), so the
  line can only appear where a real date backs it. `/me` shrank; no branch was added
  alongside the old one. New co-located test pins all four states, including a guard that
  the `unconfigured` copy can never again mention a window "above".
  **(2) SL close claims on the per-student page (§10a).** The page is specified as the
  scheduler's single decision-ready view but held no close data at all, so a Shift Lead's
  3 mandatory closes (§18a) meant leaving for `/admin/closes` and searching by name. A
  compact **`Weekend closes`** card now shows the dated slots held and progress toward 3
  (green `✓ 3 of 3`, red when short) with a link through. `loadStudentCloseClaims` joins
  claims ⋈ slots and loads in parallel with the evidence; visibility reuses
  `isCloseStepRequired` (the *same* predicate gating the student `/closes` step), so the
  card can't drift from the student side, non-leads short-circuit before any query, and it
  stays dormant until an inventory exists. It also renders standalone for a lead with
  claims but no submission (admins can assign closes before a lead opens the form).
  Measured: the page still fits 1920×1080 with **0px overflow**.
  **(3) Availability grid touch targets (§7).** The 49 student grid cells were 30×26 CSS
  px, under Apple HIG (44pt) and Material (48dp). Most students fill this on a phone, and a
  mis-tap silently flips a preference that reaches the scheduler as if deliberate, so this
  was a data-quality bug and not only an accessibility one. Cells are now **44×44** under
  `@media (pointer: coarse), (max-width: 640px)`, desktop unchanged. The row-label column
  was the real constraint, so on touch the ` · open` / ` · close` tag drops to its own line
  and the label may wrap, making horizontal overflow structurally impossible (verified
  44×44, zero overflow, at 390px and 360px). The four nested style ternaries collapsed into
  one `state` value driving one class; the component shed 64 lines of inline styles.
  Also adds **`README.md`**: a status pill, what Muster is, and a **"Before you start"**
  pre-send checklist for the operational risks the same pass surfaced, which are *not* code
  and must not be treated as such: the roster `Email` column must equal the netid Google
  address or the student dead-ends on "We don't recognize this account" (import only
  lowercases/trims, so a `first.last@wisc.edu` alias never matches, and the magic-link
  fallback refuses them silently too); the Drive grant is a single point of failure that
  blocks the *required* first step for everyone; and a group window with either bound unset
  is closed, which is the state a fresh group starts in.
- **0.69 (2026-07-14)** — **Admin-added travel + extracurriculars (§7b, §10).** The Travel
  and Extracurriculars cards on `/admin/students/[email]` each gain an **Add** link in the
  card header, opening a modal with the same fields the student's own form has. No new
  write path: the modal calls the existing `addTravelRequest` / `addExtracurricularFile` /
  `saveExtracurricularNotes` actions with the student named in a hidden `student` field,
  and `requireStudent(onBehalfOf)` in `evidence/actions.ts` grows the same on-behalf seam
  `createChangeRequest` already uses — admin session + a known student, in place of the
  roster/group/window gate. The travel cutoff refuses **students** only: an admin adding an
  entry is the excusal call, so it stores `excused: true` past the cutoff. The add form
  holds one size whatever happens inside it, so an error never shifts the buttons under the
  pointer. The lightbox overlay is extracted out of `EvidenceThumb` into a shared
  `components/Modal.tsx` (backdrop, Escape, click-outside), reused by both: the panel now
  spends the full width it is given (capped per caller) and runs **edge to edge under
  720px**, so a phone wastes no width on either the lightbox or the form.
- **0.68 (2026-07-14)** — **Response page: change requests join the card layout (§10a).**
  The schedule change requests panel was a full-width block *below* the dashboard, so a
  student with requests always cost the admin a scroll to the bottom of the page. It is
  now a card inside the same balanced-column packing as the rest, kept last in DOM order
  so it still packs into the final slot, and its request list scrolls **inside the card**
  (capped at 48vh) rather than stretching the card past every other column. The card is a
  child of the dashboard container in all cases, so it still renders for a student with no
  submission (as does the position-change flag panel, which moves in with it). Deep links
  (`#change-request-<id>` from the queue and the digest email) still land on the right row:
  fragment navigation scrolls the card's own list.
- **0.67 (2026-07-14)** — **Response page: click-to-mock hours calculator (§10a).**
  The per-student availability card is now interactive: the admin clicks grid cells
  to try out a schedule and a readout in the card's upper corner shows the live hours,
  computed by the same `computeCapacity` (cycle-averaged, weekend ×0.5 under A/B, or
  full with the every-weekend opt-in) that drives preference capacity. It opens on the
  student's own picks, so the readout starts at their pref. capacity, and keeps the
  persisted picks/auto overlay (`buildAdminGrid`) as a reference layer — a trimmed pick
  reads as "picked, not in trial", an added cell the student never offered gets an amber
  ring. The **weekend rotation pill is a toggle**: clicking it flips A/B ↔ every-weekend
  and re-weights the weekend (×0.5 ↔ ×1.0) in the live math, so the admin can price a
  rotation change without touching the student's answer. The pill keeps its submitted
  look (filled blue for an every-weekend opt-in, quiet for A/B) and gains the grid's
  amber dashed ring once flipped, so a trial rotation never reads as their answer. While the trial's weekend holds
  **only the auto-assigned shift**, the readout is a **range** (`15.3–16.5h`) whose upper
  bound folds that shift in at the current rotation and renders in
  `--color-text-auto` — hours the student never offered but would work anyway, so they
  sit outside preference capacity. Picking any weekend shift replaces the auto one and
  the range collapses to a single number. Reset (restores their picks *and* their real
  rotation) / Clear controls, below-floor/over-cap cues; pure client state, nothing
  persists. New island `PrefGridCalculator` (co-located test); the static `PrefTable` and
  `Legend` on the page are retired into it.
- **0.66 (2026-07-13)** — **Admin landing on `/me` (§4.1).** Admins are staff, so they have
  no roster row, and `/me` used to greet them with the off-roster "We don't recognize this
  account" notice. They now get a greeting (`Hi <first name>`) and a single card, "You're
  signed in as an admin", with a primary link to the dashboard. Same page shell, same
  components, same queries: one `session.isAdmin && !flow.onRoster` branch on the existing
  notice, the student contact line hidden for that case, and the old bottom "Admin access"
  card kept only for admins who *are* on the roster (it would otherwise duplicate the new
  one). Off-roster non-admins still see the original notice.
- **0.65 (2026-07-13)** — **Test accounts: Get link (§18b).** Next to **Sign in as**,
  each test account gains a **Get link** button that mints the same single-use
  magic-link token but skips redemption: the manager page shows the `/magic/redeem`
  URL (assembled server-side from `NEXTAUTH_URL`, never from the query) with a copy
  button, for the admin to open in a private/incognito window — walking the student
  flow while keeping their admin session. The minted URL carries `&email=`, which
  `/magic/redeem` now accepts as a cosmetic form prefill (emailed links never include
  it; redemption stays token+email-bound). Both actions share one gate
  (`requireImpersonableTestAccount`: test-group membership AND the synthetic domain).
- **0.64 (2026-07-13)** — **Response list: full-bleed responsive table, richer flags,
  change-request pills, start-date filter (§10).** `/admin/responses` goes
  `width="full"` and the table becomes a `.stack-table` like the groups table (rows
  stack into labeled blocks under 720px; sortable headers kept). The **Flags** column
  is width-adaptive: at ≥1100px (and in stacked mobile rows) each flag renders as its
  own red pill; on mid-width screens it collapses to the compact count with the
  alert-flag pills (CSS-only, `.flags-expanded`/`.flags-count` in globals.css). A blue
  **count pill next to the name** shows the student's open change requests (absent at
  zero; `listResponses` counts `change_requests.status = "open"` in one grouped
  query). New **Started** filter in the pure seam (`response-filters.ts`:
  `started`/`startedDate` URL params, before/after strictly or on a calendar day,
  matched against `students.hiredOn`; rows with no hire date never match) — like the
  other filters it follows the admin into the per-student view. Export/sheet untouched.
- **0.63 (2026-07-12)** — **Admin-configurable positions & shift blocks (roadmap 3.3;
  §4.2, §6, §9, §16.2).** New `/admin/positions`: create/edit/deactivate positions,
  per-day-type block editor with live derived open/close tags and warnings (empty
  weekend set on a non-exempt position, unreachable min hours), delete guards
  (referenced positions/blocks deactivate or refuse; Shift Lead never deletable or
  aliasable), **alias mode** (`mergedIntoId`) as the consolidation path — students and
  time-matching selections migrate to the target, writes are canonicalized — and
  **ghost-title resolution** (create position / map to existing). The PCPL roster is
  the source of truth for who holds which position: the importer now reads the title
  map from the new `roster_title_mappings` table (seeded once from the code fixture),
  resolves alias chains, stores each student's raw `rosterTitle`, and **detects
  position changes**, running the shared carry-over routine
  (`positions/apply-change.ts`): selections with a time-identical block in the new
  position are kept and re-pointed, the rest dropped, the submission revalidated. Two
  new flags with red pills + response-list filters: `position_change` (any modified
  responder; cleared by admin dismiss or the student's next save) and
  `revalidation_failed` (generic revalidation seam; auto-clears when validation
  passes). Non-response list shows a "No position" pill with the roster title.
  `db:seed` is now **insert-only-when-empty** for positions/blocks and title mappings
  (admin edits are never clobbered; `config/positions.ts` + `TITLE_TO_POSITION` are
  initial fixtures). Static `POSITIONS` consumers converged onto DB reads
  (`positions/data.ts`). Migration 0014; **run `db:seed` once after deploying** so the
  mappings table gets its fixture rows.
- **0.62 (2026-07-11)** — **Response list: show-off-roster switch (§10).** The
  `/admin/responses` filter bar gains a **Show off-roster** checkbox that reveals
  retained submissions from off-roster responders (People Leaving movers and admin
  test accounts), each badged "off roster" next to the name. Roster visibility moved
  from the `listResponses` SQL into the pure filter seam (`response-filters.ts`:
  `includeOffRoster`, URL param `roster=all`), so like the group/flag filters it
  follows the admin into the per-student view and the prev/next walk stays in
  lockstep. Default unchanged: on-roster only; the CSV export and running sheet are
  untouched.
- **0.61 (2026-07-11)** — **Test accounts: hire date (§18b).** The `/admin/test-users`
  create form gains a **Hire date** field (defaults to today, America/Chicago) written to
  `students.hiredOn`, so a test account can exercise the `/me` returner greeting (date
  before the cycle's June 1) or, cleared, the workbook-omitted case. Parsing reuses the
  importer's `parseHireDate` (blank/unparseable ⇒ null). With name, position, and
  international already on the form, every roster-ingested PCPL field is now settable
  at create; the remaining PCPL columns (Campus ID, phone, onboarding tracking) are
  excluded by data minimization (§9) and stay out of the app entirely.
- **0.60 (2026-07-11)** — **App-wide 404 page.** New `src/app/not-found.tsx` (the
  Next.js `not-found` convention) renders unmatched routes in the standard page
  format: the `Page` shell, the `AppHeader` Home crumb, a short message, and a
  primary-button link to `/me`. Static and session-free, so it serves signed-in
  and signed-out visitors alike.
- **0.59 (2026-07-11)** — **Resolve-on-submission change requests (§4.1).** The
  `/change-requests` form gains an admin-only **Mark as resolved on submission**
  checkbox (default off): the request is created with `status: "resolved"`, for logging
  a change the admin already applied in W2W. Server-side the FormData `resolved` flag
  is honored only for admin sessions (a student sending it is ignored), and since the
  digest batch selects `open` rows only, such requests never hit the daily digest.
- **0.58 (2026-07-11)** — **Roster import: promotion-to-admin flip (§4.2).** A People
  Coming row with a supervisor title used to only upsert `admin_users`, leaving any
  existing student row on-roster with a stale position, so the person kept appearing in
  responses/non-responses as a student. New pure `reconcileAdmins(parsed, onRosterEmails)`
  (roster/parse.ts, TDD) computes which admins hold an active student row; the importer
  flips those rows `onRoster: false` in the same transaction (onRoster only, mirroring
  markLeft: name/position history and any submission stay). Skipped when the workbook
  also lists the person under a student title. Reported as `movedToAdmin` in the
  `ImportSummary`, the `/admin/roster` panel, and the CLI output. Also: the response
  list's Updated column now shows date plus time with seconds (was date only), and the
  `/admin/test-users` account list is now a proper table (account / position / status /
  actions columns in the response-dashboard style, horizontal scroll on narrow screens)
  with trimmed page copy.
- **0.57 (2026-07-10)** — **Per-shift inventory removal + root sign-in button (§18a).**
  The `/admin/closes` claims table gains a per-row **Remove** button: new
  `removeCloseSlot` admin action deletes that one close shift from the inventory even
  when leads hold claims on it (claims cascade; the confirm dialog names the affected
  leads), so the admin can drop e.g. the Friday of a holiday weekend after generating.
  Regeneration semantics are unchanged. The site root's sign-in link becomes the
  standard primary button with the shared pending style (form action → `/signin`).
- **0.56 (2026-07-10)** — **Admin on-behalf change requests (§4.1).** Admins get an
  **Employee** field on the `/change-requests` form: a type-to-search picker (reusing the
  admin-gated `searchStudentsForPicker` seam) that sends the request **on that student's
  behalf** — `createChangeRequest` accepts an optional `employee` field (admin-only,
  target must be a known student; the rolling rate cap is skipped, since it bounds
  student abuse), the request list below the form follows whoever the form targets
  (new admin-gated `adminListChangeRequests` read), and admins can withdraw **any** open
  request (to undo an on-behalf mistake); students still withdraw only their own. The
  page now also renders for admins without a roster row (employee required in that
  case). The per-student admin page header gains a **New change request** quick link
  (next to Mark scheduled / Delete response) that opens the form with the employee
  field pre-seeded via `?student=email`.
- **0.55 (2026-07-10)** — **Excusal policy box, responsive groups admin, copy pass.**
  `/change-requests` opens with a tinted info card ("Send an email if you are requesting
  an excusal"): the excusal policy, will/won't-excuse lists, and the W2W trade-board
  warning, so the form below is clearly for schedule changes; the **permanent** checkbox
  now defaults to **checked** (UI default only; the DB column default is unchanged), and
  the intro step links to `/change-requests` instead of "email or come into the office".
  `/admin/groups` goes **full-bleed** (`Page width="full"`), and the groups table moves
  its inline styles to a shared `.stack-table` class (globals.css): a normal table on
  wide screens, and below 720px the header row hides and each row stacks into a
  `data-label`-labeled block, so the Group column and the "No edit" checkbox are never
  cut off on mobile. Shorter admin copy on the closes page, the change-request queue,
  the travel list, and the default-assignment / travel-cutoff / email-settings panels;
  the `/me` weekend-closes warning card now only shows once the form status is
  done/continue.
  assign picker placeholder ("Pick SL"); the claims table note now reads "Changes made
  here will be immediately visible to employees."
- **0.53 (2026-07-10)** — **Admin assign/unassign for weekend closes (§18a).** The
  claims-by-shift table on `/admin/closes` gains an "Add a lead" picker per slot and a
  remove button per claimant, so the admin can place or pull Shift Leads without any
  lead interacting with the form. New `assignCloseClaim`/`unassignCloseClaim` server
  actions (admin-gated; assignment validates the target is an active Shift Lead); the
  concurrency-critical claim insert is extracted to `closes/claim-write.ts` and shared
  with the student claim action, so both enforce capacity and the 3-claim limit under
  the same student → slot lock order. Changes revalidate both surfaces and back up the
  closes sheet, and the SL board reflects them on its next poll.
- **0.52 (2026-07-10)** — **Close-slot counts are admin-only (§18a).** The SL `/closes`
  board no longer shows how many spots a close has left; each slot reads just **Open**
  or **Full**. `CloseSlotView` drops `capacity`/`claimedCount` for a server-computed
  `full` boolean, so the numbers never reach the student client at all (not even in the
  poll payload). `/admin/closes` and the closes sheet/export keep the full counts.
  Board cells are compact single rows (date, time, and the status/claim control on
  one line) instead of three stacked lines.
- **0.51 (2026-07-10)** — **Change-request kind + supporting proof (§4.1, §9, §10).**
  The form gains a **permanent vs one-time** checkbox (new `change_requests.permanent`
  column, default one-time; shown on the student list, the queue, the per-student page,
  and in every digest line) and an optional **supporting-docs upload** (up to 3
  image/PDF files, same validation and Drive relay as all evidence; new
  `change_request_files` table holds only fileIds; migration `0013`), with a form note
  that changes due to events/extracurriculars must include proof.
  `createChangeRequest` now takes FormData, validates every file before relaying, and
  removes already-relayed files if one fails. Proofs render only on the per-student
  page, small and inline like travel proofs; only the newest 3 file-bearing requests
  get thumbnails (older ones show plain links) to keep the page light. Unresolved and
  withdrawn rows there became untinted outline boxes, aligned with the resolved ones.
  Test-account deletion now also best-effort deletes change-request proofs from Drive
  (they hang off the student, not the submission).
- **0.50 (2026-07-10)** — **Change-request review polish (§10).** The queue shows the
  student's **email next to the name**, and gains an off-by-default **Show resolved**
  toggle (`?resolved=1`, so the view survives refresh; withdrawn rows never appear).
  Resolved requests are marked wherever they render — green-tinted row + a
  check-icon badge (shared `ChangeStatusBadge`, replacing the per-student page's local
  badge) — on both the queue and the per-student section, which lists all of a
  student's requests as before. On the per-student header the email is now a
  **click-to-select** span (`SelectableEmail`): one click selects the whole address
  for copying.
- **0.49 (2026-07-10)** — **Change-request queue + per-request deep links (§10).** New
  admin page **`/admin/change-requests`**: every unresolved (open) request, oldest
  first; a row links to the student's response page **anchored at the request**
  (`#change-request-<id>`; pure `changes/links.ts`), and a **resolved checkbox** works
  the queue down in place. The per-student section uses the same checkbox
  (`ChangeRequestResolvedCheckbox`, replacing the 0.48 button; withdrawn requests still
  show no control) and anchors each request. The digest email now carries an **inline
  deep link on every request line** (text + html), replacing the per-student review
  link. Resolved/unresolved state is the existing `status` column (`open` = unresolved,
  the default); no schema change.
- **0.48 (2026-07-10)** — **Schedule change requests (roadmap 3.1; §4.1, §9, §10).** An
  always-available mini-flow outside the wizard and its window gates: any known student
  can send requests at **`/change-requests`** (linked from a `/me` card) — day + shift
  time + comment, validated by pure `domain/change-requests.ts` with a rolling
  **3-per-24h rate cap**; open requests are withdrawable. New `change_requests` table
  (migration `0012`; status `open`|`withdrawn`|`resolved`, `digestSentAt`). Requests
  render on the admin per-student page (independent of the submission) with
  mark-resolved/reopen (`changes/admin-actions.ts`). The **daily digest email** goes only
  to the 0.47 admin-configured recipients, honoring the digest toggle AND the master
  email switch: pure builder `changes/digest-email.ts`, idempotent `runChangeDigest`
  (stamps `digestSentAt` only after a successful send; every skip leaves rows unstamped
  so requests are never silently lost), triggered by host cron via the
  token-authenticated `POST /api/cron/change-digest` (new `CRON_SECRET` env; unset ⇒ the
  route always refuses; crontab example in docs/deploy.md, Server prerequisites step 7). Refactor while touching:
  the `DAY_LABEL` map moved to `domain/types.ts`, replacing four identical copies.
- **0.47 (2026-07-10)** — **Schedule-change digest settings (roadmap 3.1 prep).**
  `/admin/email-settings` gains a second panel (`DigestSettingsPanel`): an on/off toggle
  for the daily schedule-change digest plus its **admin-configured recipient list**, both
  in `app_settings` (`change_digest_enabled`, `change_digest_recipients`; accessors in
  `settings.ts`). This replaces the earlier decision to send the digest to the
  `ADMIN_EMAILS` env allowlist — the env var now plays no part in digest delivery. Any
  well-formed address is accepted (`isEmailShaped` in `auth/policy.ts`;
  `parseEmailList` generalized to take a validity check); a save with malformed tokens is
  refused whole, and an empty list silences the digest. The digest sender itself ships
  with roadmap 3.1 and must honor both settings plus the master email switch.
- **0.46 (2026-07-10)** — **SL weekend-close picking (§18a, roadmap 3.2).** The full
  claim/inventory subsystem: `close_slots` + `close_claims` tables (migration `0011`;
  composite-PK claims, cascading deletes), pure calendar/claim rules in
  `domain/close-claims.ts` (default semester range, Fri/Sat slot generation, remaining
  capacity, feasibility, exactly-3 completeness), and atomic per-slot claims
  (student-row → slot-row lock order + PK backstop; losers get "that shift just filled"
  plus the refreshed board — no global pick lock). New SL-only **`/closes`** wizard step
  between travel and exit (weekend-grouped Fri/Sat board, live counts polled every 10 s,
  claim/release, dormant until an inventory exists); `finalizeSubmission` hard-gates SLs
  with ≠ 3 claims; `/me` warns SLs short of picks (red card) and adds a closes review
  link; the breadcrumb/step list is position-aware (`wizardSteps`, `loadWizardNav`).
  New **`/admin/closes`**: inventory generator (range + capacity; idempotent, keeps
  claimed slots), per-lead progress, per-slot claimants, feasibility warning, and a
  second backup Drive sheet (`Muster SL Closes`). Refactors while touching:
  `sheet-sync.ts`/`drive/relay.ts` parametrized by sheet target (responses + closes share
  one orchestration), the student-action access gate deduplicated into
  `groups/gate.ts` `requireEditableStudent` (availability/evidence/closes), and
  `ResponsesToolbar` folded into the shared `SheetControls`. Deleted the unused
  `stepNumber`/`prevHref` flow helpers.
- **0.45 (2026-07-09)** — **High-demand mark is now per (block × day) cell (§6.2, §7,
  §10a).** The red indicator previously rendered on the whole block row (all days) when
  any of the block's day cells qualified; it now renders on each **individual flagged
  cell** on both the student selection grid and the admin per-student grid. The cell-
  level data already existed (`domain/demand.ts` `highDemandCells`); the loader
  `loadHighDemandBlockIds` → **`loadHighDemandCells`** now returns the `demandCellKey`
  cell set instead of rolling up to block ids, and the grid view-model carries
  `BlockRow.highDemandDays[]` (one flag per day, aligned to the sub-grid's `days`) in
  place of `highDemand: boolean`. Deleted the now-dead `highDemandBlockIds` rollup. No
  schema change. Updated `demand.test.ts`, `summary.test.ts`, `AvailabilityForm.test.tsx`.
- **0.44 (2026-07-09)** — **High-demand indicator: steering hint + relative metric
  (§6.2, §7).** (1) The student availability grid now shows a short **hint** below the
  intro explaining the red bar ("a lot of students picked that shift; choosing less busy
  ones can help you get the hours you want"), rendered only when a bar is actually
  showing; the row tooltip changed from "high demand" to "A lot of students picked this
  shift." (2) The demand metric moved from an **absolute cohort share** (a cell needed
  ~60% of all responders, which almost never fired) to a **relative top share**: shifts
  are ranked by responder pick count **within each day-type** and the busiest **~15%**
  are flagged (`DEMAND_TOP_SHARE`; shifts tied at the cutoff all included). Self-
  calibrates to over-selection and surfaces genuine concentration. The ≥ 20 responder
  floor and the pure `domain/demand.ts` / `availability/data.ts` layering are unchanged.
  No schema change. Rewrote `demand.test.ts` (8 tests).
- **0.43 (2026-07-09)** — **Master email switch (§11).** A new admin
  **`/admin/email-settings`** page with a single toggle enables/disables all outbound
  email (a global kill-switch). Stored in `app_settings` (`email_sending_enabled`,
  enabled by default; `getEmailSendingEnabled`); enforced at the one choke point,
  `sendEmail`, so both sign-in links and the batch schedule-ready send obey it. When off,
  `sendEmail` suppresses and logs (like the no-API-key dev path); the batch send
  additionally refuses up front with a clear message so no one is marked notified. Admin
  action `setEmailSendingEnabled`; client `EmailSettingsPanel` (confirm on turning off).
- **0.42 (2026-07-09)** — **Tier 2 features (roadmap 2.1–2.5).** Five medium features
  landed together. (1) **Hire date + welcome-back (2.1; §4.1, §9):** the import now reads
  an optional Hire Date column from People Coming into `students.hiredOn` (migration
  `0008`; pure `parseHireDate`), and `/me` greets returners (hired before June of the
  current cycle — pure `flow/returner.ts`). Amends §13's hire-date deferral. (2)
  **Response-list filters that follow you (2.2; §4.2, §10):** group + flag-type filters on
  `/admin/responses` live in the URL (pure `admin/response-filters.ts`), so they survive
  the hop into the per-student view; `listResponses(filters)` is the one canonical source
  for the list AND the prev/next neighbor walk, and the per-student name is a jump-to
  dropdown over the filtered list. The flag filter stands in for the never-built flags
  window. (3) **Upcoming-travel tab (2.3):** `/admin/travel` groups on-roster students'
  travel (now through +3 weeks) by Sunday-week (pure `admin/upcoming-travel.ts`). (4)
  **Batch schedule-ready email (2.4):** `email/resend.ts` split into a generic `sendEmail`
  core + template callers; `/admin/schedule-email` picks a group, previews recipients
  (on-roster + submitted + scheduled, not yet emailed), and sends once each with a modest
  throttle and per-recipient failure report, stamping `submissions.scheduleEmailSentAt`
  (migration `0009`) for idempotent re-runs. (5) **Computed high-demand (2.5; §6.2, §7):**
  the red bar is now computed from live selection counts (pure `domain/demand.ts`: ≥ 20
  submitted responses, ~60% responder share per block×day cell), computed at grid load,
  reusing the existing per-block red-bar rendering. The manual `shift_blocks.high_demand`
  column + the `ShiftBlock.highDemand` field were retired (migration `0010`). +34 tests.
- **0.41 (2026-07-09)** — **Plan notes (spec only, no code change).** (1) **Configurable
  excluded roster titles (§4.2):** recorded the planned admin-configurable **excluded
  position titles** property on `/admin/roster` (e.g. Dining Advisory Board members) to
  replace the hardcoded `SKIP_TITLES` in `roster/position-mapping.ts`; queued as roadmap
  item 1.7. (2) **Weekend Sat/Sun separation (§7):** the weekend grids' adjacent Sat/Sun
  columns misread as a contiguous weekend when the scheduling week starts on Sunday —
  add a visual indicator between the two columns in both the student selection grid and
  the admin display grid; queued as roadmap item 1.8.
- **0.40 (2026-07-09)** — **Travel cutoff: admin-configurable + hard stop (roadmap 1.6;
  §5 #8, §7b, §8, §13).** The cutoff moves from a hardcoded 9/1 to `app_settings`
  (`travel_cutoff`; `getTravelCutoff` falls back to the 9/1 default), editable on
  `/admin/groups` (`TravelCutoffPanel` + admin action `setTravelCutoff`; clear ⇒
  default). **Behavior change (owner decision):** on/after the cutoff travel is **not
  submittable** — `addTravelRequest`/`removeTravelRequest` refuse server-side and the
  `/travel` step swaps the add form for a "deadline has passed" `InfoCard` (entries
  shown read-only; the acknowledgement → `/exit` flow is unaffected). No more
  "not excused (late)" entries. **Reversibility rail:** the decision is one pure seam —
  `LATE_TRAVEL_POLICY`/`decideTravelSubmission` in `domain/travel.ts` (TDD) — and the
  `travel_late` flag type, `travel_requests.excused` column, badge rendering, and the
  finalize-time flag block all stay wired, so flipping the policy to `"accept-and-flag"`
  restores late submissions + flagging. `/intro` and `/travel` copy now render the
  configured cutoff.
- **0.39 (2026-07-09)** — **Groups manager: re-pointable default group, per-group email
  copy, editable test-group window (roadmap 1.4–1.5; §13).** New admin action
  `setDefaultGroup` (transactional exactly-one `isDefault` flip; test group refused) with
  a "make default" control; **which group catches swept/self-added students is now the
  flag, not the hardcoded id** — `getDefaultGroup()`, the sweep, and
  `applyDefaultGroupOnSelfAdd` all resolve `isDefault`, delete-protection follows the
  flag holder, and the seed only marks "New Student" default when no group holds the
  flag (re-seeding never steals an admin's choice or clobbers the row). Each group row
  gains a **copy member emails** button (shared `CopyEmailsButton`; `listGroups` now
  returns member emails and derives the count from them). The **test group's window is
  admin-editable** like any other group: the ensure-group upsert in `createTestAccount`
  no longer re-clobbers bounds (insert-if-absent no-op), the seeded 2000→2100 window is
  initial-only, and the groups table badges the test group (delete stays refused).
- **0.38 (2026-07-09)** — **UI polish batch (roadmap 1.1–1.3).** (1) `infoCardStyle`
  promoted to a reusable `<InfoCard>` (`components/ui.tsx`) with `info`/`success`/
  `danger` tones; converted the `/` greeting, the `/me` hub boxes, the `/me`
  not-known-employee notice, and the admin-dashboard link (now a card); `/signin`
  restyled to the shared button styles + `InfoCard` banners. The `/me` confirm-info card
  now always states residency (**"International student" or "Domestic student"** — the
  domestic case previously showed nothing). `/intro` gains the "you do **not** need to
  fill out WhenToWork availability preferences" bullet. (2) **Button pending states:**
  new `ActionButton` primitive (variant + uniform disabled/pending label swap) and
  `SubmitButton` (`useFormStatus`, for server-action forms); swept the sign-in/magic-link
  buttons, `/me` confirm, sign-out, `FinishButton`, availability Save buttons,
  `TravelContinue`, `MarkScheduledButton`, `RosterImportPanel`, and the evidence forms —
  `useEvidenceRunner` now exposes per-section `busy(where)` so only the running upload's
  button swaps to "Uploading…" (uploads are the laggiest actions). (3) The per-student
  admin view renders the weekend rotation as a **badge on the weekend grid** ("EVERY
  weekend" filled vs. "alternating (A/B)" quiet) instead of only card sub-text.
- **0.37 (2026-07-09)** — **Fix: PCPL import dropped people (two causes, §4.2).**
  (1) A **promotion** moves the old row to "People Leaving" and adds a fresh "People
  Coming" entry, so the person appears in **both** sheets — the importer's explicit
  "leaving wins" ordering then wrongly flipped them off-roster (e.g. a dishwasher
  promoted to shift lead vanished from the active surfaces). New pure
  `reconcileLeaving` (`roster/parse.ts`, TDD): **People Coming wins** — only people
  absent from People Coming are marked left; both-sheet people stay on-roster with
  their new classification and are reported in the summary/CLI as moved. (2) The
  workbook readers iterated rows to ExcelJS's `actualRowCount`, which counts only
  populated rows — a blank row mid-sheet shifted the bound and silently dropped
  everyone after it (the "summary counts don't match the workbook" symptom). Now
  `rowCount` (last row with content; blank rows are skipped in-loop), regression-
  tested against an in-memory workbook with a mid-sheet blank row. The import
  summary also gains per-sheet raw row counts (UI + CLI) so an import can be
  reconciled against the workbook at a glance.
- **0.36 (2026-07-06)** — **Signed-in greeting on `/` restyled as an info card.** The
  root page's plain "Signed in as … CONTINUE" text/link is now a blue info card with a
  `PrimaryLink` Continue button. The card style was promoted from a local const on `/me`
  to the shared `infoCardStyle` in `components/ui.tsx` (both pages now share one object;
  `/me`'s confirm button also reuses the central `primaryButtonStyle`). No visual change
  on `/me`.
- **0.35 (2026-07-06)** — **Unsaved-changes warning on the availability form (§4 step 5).**
  New `components/useUnsavedChangesWarning.ts` hook: while the form has unsaved edits it
  arms (1) a native `beforeunload` prompt (tab close / refresh / external navigation) and
  (2) a document-level capture-phase click listener that `confirm()`s before any same-tab
  link navigation — needed because the App Router has no route-change blocking API and
  the links that leave the page (AppHeader Home, the WizardSteps breadcrumb) render
  outside the form component. New-tab clicks (`target="_blank"`, modifier keys), download
  links, and same-page `#` anchors are exempt. `AvailabilityForm` tracks dirtiness against
  a snapshot of the four editable fields (selection / opt-in / desired hours / notes),
  reset on every successful save; preview and read-only modes never warn. Programmatic
  `router.push` after "Save and continue" is unaffected (the state was just saved).
- **0.34 (2026-07-06)** — **Fix: desired weekly hours below the position minimum was
  accepted (§5/§8).** Presence was checked everywhere but the value was never compared
  to the position floor, so e.g. 5h passed for a 10h-minimum position. New pure
  `checkDesiredHours(desiredHours, position)` in `domain/validation.ts` (TDD; hard check
  id `desired_hours`: entered + finite + ≥ `position.minHours`; the 20/30h cap remains
  unenforced) is now the single seam for all four consumers: the live client checklist
  in `AvailabilityForm` (which also raises the number input's `min` to the position
  floor), the `saveAvailability` `"continue"` gate, `finalizeSubmission` (re-validates
  the persisted value, so a stale below-min draft can't finalize), and
  `flow/data.ts` `computeFlowInputs` (the travel step / breadcrumb no longer unlocks on
  a below-min value). Drafts still save any value freely, matching the other hard rules.
- **0.33 (2026-07-06)** — **Test-account manager promoted to a production admin feature
  (§18b).** `src/lib/dev/` → `src/lib/test-accounts/`, gated by the new shared
  `requireAdmin` (`auth/require-admin.ts`, which also deduplicates the private copies in
  `admin/actions.ts` and `groups/actions.ts`) instead of `DEV_LOGIN_ENABLED` — the
  dev-login gates (`isDevLoginEnabled`, `env-guard`) are untouched. New **`/admin/test-users`**
  page: create by display name (email derived as `slug@test.muster.invalid` — pure,
  TDD-tested `test-accounts/email.ts`; no free-form email input), one-click **sign-in-as**
  (admin-gated action mints a token via `issueMagicLink` and redeems it through the
  existing `magic-link` Credentials provider — zero auth-config changes; replaces the
  admin's session, return via Google sign-in), and delete, which now also cleans up relayed
  Drive proofs via the new shared `collectSubmissionDriveFileIds` (`evidence/data.ts`, also
  used by `deleteResponse`). Safety rails: create **refuses** existing rows (the old dev
  upsert could hijack a real student row); sign-in-as requires test-group membership **and**
  the synthetic domain (a real student moved into the group via the picker can't be
  impersonated); the test group can't be deleted on `/admin/groups`; `listNonResponses`
  no longer surfaces test accounts in its off-roster bucket. `/dev-login` slims to the
  dev-only OAuth bypass.
- **0.32 (2026-07-06)** — **Roster import moved into the admin UI (§4.2).** New
  **`/admin/roster`** page (linked from the dashboard): upload the PCPL .xlsx and the
  same idempotent `importRoster` orchestrator runs server-side — no more scp + CLI on
  the box (the CLI remains for scripted use). `read-workbook.ts`/`importRoster` now
  accept an in-memory buffer as well as a file path; the workbook is parsed in memory,
  never written to disk. New pure `roster/upload-validation.ts` (TDD: .xlsx only, 10 MB
  cap, extension fallback for generic browser MIME types) runs on both client and the
  admin-gated `importRosterFromUpload` server action. The import summary (upserted /
  off-roster / by-position / unmapped titles / skipped rows) renders on the page, plus a
  new **drift report** in `ImportSummary` (`unlistedOnRoster`): on-roster students in
  neither sheet of the uploaded workbook are listed (never auto-removed) so the roster
  can be reconciled. The page also shows current roster counts + the last-import audit
  row. `serverActions.bodySizeLimit` raised to 20 MB (the 1 MB default would have
  rejected the workbook — and was already too small for the ≤15 MB evidence uploads).
- **0.31 (2026-07-06)** — **Fix: Drive-grant redirects built from `req.url` (§12).**
  Behind the reverse proxy the standalone Next server reports its own listen
  address in `req.url` (normalized to `localhost:3000`), so the post-consent
  redirect sent the admin's browser to `localhost:3000/admin/drive?connected=1`
  (the grant itself stored fine — the exchange happens server-side). The
  connect/callback routes now build all absolute redirects (and the state
  cookie's `secure` flag) from the canonical `env.NEXTAUTH_URL`, matching how
  the OAuth `redirect_uri` and magic-link URLs were already built. `req.url`
  remains in use only for reading query params (host-independent).
- **0.30 (2026-07-06)** — **Split DB accounts: DML-only runtime, DDL-only-for-migrations
  (§15).** Found during first boot: the deliberately DROP-less app account made
  migration `0006` (`DROP TABLE form_windows`) fail — silently, because
  `drizzle-kit migrate` swallows SQL errors (exit 1, no message; a troubleshooting
  note is now in `docs/deploy.md` (Server prerequisites, step 5)). Rather than granting DROP to the app, the
  compose `migrate` service now uses its own `MIGRATE_DATABASE_URL` (account
  `musterm`, ALL on `muster.*`) while the runtime `DATABASE_URL` account (`musteru`)
  is trimmed to `SELECT/INSERT/UPDATE/DELETE` — the internet-facing process can never
  run DDL. Local dev is unchanged (full-privilege dev-container user). Recovery needs
  no manual surgery: `0006` was never journaled, so the migrator self-heals on the
  next run with the new account.
- **0.29 (2026-07-05)** — **Prod DB = host MariaDB + central backup routine
  (§14/§15).** Production now uses the box's **central MariaDB** as §14 originally
  intended — the compose `db` service, `db_data` volume, and `MARIADB_*` env are
  removed, and `app`/`migrate` run with **`network_mode: host`** so `127.0.0.1:3306`
  reaches the host instance as the **localhost-only `musteru`** account. Chosen over
  a bridge-gateway setup deliberately: that would force the central MariaDB to also
  bind the Docker bridge and order its startup after Docker's — coupling every other
  app's database to dockerd. Host networking keeps MariaDB loopback-only and
  untouched; the app compensates for the shared network namespace with its existing
  sandbox (non-root, read-only rootfs, `cap_drop: ALL`, no-new-privileges) and a
  compose-pinned `HOSTNAME=127.0.0.1` so Next binds loopback (never a public :3000).
  Local dev is unchanged (`compose.dev.yaml` container). New
  `ops/backup/backup-mariadb.sh` (install: copy root-owned to `/usr/local/sbin` +
  root crontab — never run from the deploy-user-writable clone): nightly
  `--all-databases --single-transaction` dump via unix_socket auth, gzip with
  integrity check, `.part` staging against truncated dumps, 14-day rotation in
  root-only `/var/backups/mariadb`. `docs/deploy.md` gains the host-DB and backup
  sections (incl. the `skip_name_resolve` account-matching caveat).
- **0.28 (2026-07-05)** — **Proxy topology: host Apache replaces bundled Caddy
  (§14/§15).** The production box already fronts all sites with Apache on 80/443, so
  the compose `caddy` service (and `caddy/Caddyfile` + its volumes) is removed. The
  `app` service now publishes **loopback-only** `127.0.0.1:3000` — reachable solely
  by the host proxy, never from the network. New `apache/muster.conf` vhost:
  HTTP→HTTPS redirect, certbot cert paths, `ProxyPreserveHost On` +
  `X-Forwarded-Proto https` (required for Auth.js callbacks and Next server-action
  origin checks), and the v0.26 security headers (HSTS, nosniff, `X-Frame-Options`,
  Referrer-Policy, CSP `frame-ancestors 'self'`) moved to the Apache edge. Includes
  a `LimitRequestBody ≥ 16 MB` note for the 15 MB proof uploads. CI/CD and the
  health probe are unchanged (the deploy workflow's verify still goes through the
  public domain, now via Apache).
- **0.27 (2026-07-05)** — **CI/CD + health probe (§15).** Two GitHub Actions
  workflows (`docs/deploy.md` has the one-time secret/server setup): **CI** runs
  lint/typecheck/tests/`next build` on every push plus a Docker image build check on
  `main`/PRs; **Deploy** fires on a `v*` tag (or manual dispatch), SSHes to the box,
  checks out the exact tagged commit in the deploy clone, reruns
  `docker compose up -d --build`, prunes dangling images, and fails unless the new
  public `GET /api/health` endpoint (unauthenticated up/down probe doing a
  `select 1` DB round-trip) reports healthy within 5 minutes. The same endpoint
  backs a new compose `app` healthcheck (busybox `wget --spider`) and is the
  suggested target for external uptime monitoring during unattended operation.
  Deploys are serialized via workflow concurrency; the remote script pins the
  commit SHA rather than the (movable) tag.
- **0.26 (2026-07-05)** — **Pre-launch security hardening (audit remediation).** Seven
  invisible (no added user friction) fixes from a defensive audit, all test-covered:
  (1) **CSV formula/DDE injection** — `admin/export.ts` `csvCell` now prefixes any cell
  starting with `= + - @` / tab / CR with a `'` before RFC-4180 quoting, so
  student-controlled notes/names can't execute when the scheduler opens the CSV export
  (the Sheets path was already safe via RAW input). (2) **Per-submission upload caps** —
  new pure `evidence/limits.ts` (`MAX_EXTRACURRICULAR_FILES = 10`, `MAX_TRAVEL_REQUESTS =
  20`, `isAtEvidenceCap`); `evidence/actions.ts` enforces them **before** relaying so one
  student can't exhaust the shared Drive (checked pre-relay ⇒ no orphaned files). (3)
  **Admin status is now authoritative per-request** — `getAppSession` computes
  `isAdmin = adminEmails.has(email) || isAdminInDb(email)` on every request instead of
  trusting the stamped JWT `isAdmin` claim, so removing an admin takes effect immediately
  rather than at token expiry (~30 days). (4) **Global magic-link issuance budget** —
  pure `admitGlobalSend` (sliding window, 20 sends / rolling 60 s) in `auth/magic-link.ts`,
  wired as the last gate in `requestMagicLink` (in-memory, single-process) to cap
  roster-wide email-bombing / Resend-quota burn while keeping the always-neutral response;
  the residual timing side-channel is noted as deferred. (5) **Security headers at the
  edge** — `caddy/Caddyfile` sends HSTS, `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, CSP `frame-ancestors 'self'`, and
  strips `Server`; `next.config.ts` sets `poweredByHeader: false`. (6) **`nosniff` on the
  evidence proxy** response (`/api/evidence/[fileId]`). (7) **Container hardening** in
  `compose.yaml` — `no-new-privileges` on all services; `cap_drop: ALL` + read-only rootfs
  + tmpfs `/tmp` on app and Caddy (Caddy keeps `NET_BIND_SERVICE`); the DB keeps only the
  escalation guard (its init needs caps + a writable data dir). Audit also **verified safe**
  (no change needed): server-side `hd=wisc.edu` enforcement, admin gating on every
  mutation, the evidence proxy's no-IDOR ownership check, atomic single-use magic-link
  redemption, AES-256-GCM with per-call IVs, parameterized Drizzle (no raw SQL), and the
  triple-gated dev-login. **Operational note:** confirm the destination Shared Drive
  folder is **not** shared "Anyone with the link" — the responses sheet embeds
  Drive file view URLs that rely on folder-member-only visibility.
- **0.25 (2026-07-05)** — **Production env hardening (§15).** New pure `env-guard.ts`
  (TDD): at startup, production now **refuses to boot** if `AUTH_SECRET` or
  `ENCRYPTION_KEY` is still a committed dev default, or if `DEV_LOGIN_ENABLED` is set
  at all (called from `env.ts`; skipped during `next build` like the rest of env
  validation). `compose.yaml` now passes `ENCRYPTION_KEY` + `DRIVE_FOLDER_ID` to the
  app container — previously missing, so a prod deploy silently encrypted the Drive
  refresh token with the publicly-committed dev key and dropped proofs into the
  admin's My Drive root — and marks `DATABASE_URL`/`NEXTAUTH_URL`/`AUTH_SECRET`/
  `ENCRYPTION_KEY`/`DRIVE_FOLDER_ID` hard-required (`:?`). Also fixed the stale
  `defaultTravelCutoff` test: the cutoff is September 1, midnight **Central**
  (06:00 UTC), as implemented since the form-window date-input change.
- **0.24 (2026-06-23)** — **Unified navigation header + form-flow polish (§4).** Every
  page now renders a shared `AppHeader` with an always-present **🏠 Home** element; on the
  flow pages it wraps `WizardSteps`, which **becomes** the navigation — a clickable
  breadcrumb that replaces the old per-page backlinks. The breadcrumb **gates forward
  navigation** the same way the "Next" buttons do: a new pure `reachableStepKeys` (TDD) +
  `loadReachableSteps` lock Availability until a course schedule exists and Travel until
  availability is complete (everything opens for review once submitted). Form-flow bottom
  buttons are unified via centralized styles (`components/ui.tsx`): Availability keeps
  **Save draft** + **Save and continue** in the wizard and reverts to **Save changes**
  once submitted; the auto-saving pages (`/course-schedule`, `/travel`) hide their forward
  button once submitted (`EvidenceView.submitted`). Directional ASCII arrows were removed
  from buttons/backlinks. Admin pages gained the same Home element + an `Admin` crumb.
  **Fix:** after confirming roster info (which creates a draft row and routes to `/intro`),
  the `/me` "continue where you left off" now resumes at **`/intro`**, not mid-flow at
  `/course-schedule`.
- **0.23 (2026-06-22)** — **Per-group "lock editing after submit" (§13).** A new
  `groups.lockAfterSubmit` flag adds a **third access gate**: when on, the group keeps
  **accepting new submissions** while its window is open, but each student becomes
  **read-only the moment they finalize** (`status = submitted`) — drafts and the wizard
  up to the single finalize are unaffected. Pure helpers `canEditSubmission` /
  `isLockedAfterSubmit` (`domain/window.ts`, TDD) compose the window state with the lock;
  `resolveStudentAccess` now loads the submission status + group flag and returns
  `canEdit` + `lockedAfterSubmit`, consumed by the two server gates (availability +
  evidence), `flow/data.ts`, and the student pages (a new `SubmittedLockBanner` vs. the
  window banner). Admins toggle it per group via a checkbox in the groups table
  (`setGroupLockAfterSubmit`). Migration `0007` adds the column (default **false** =
  edit-until-close, the prior behavior).
- **0.22 (2026-06-22)** — **Delete responses from the admin UI (§10).** Admins can now
  permanently delete a submission from the response list (a per-row **Delete** button that
  stops row-navigation) or the **per-student header** (which confirms, then returns to the
  list). The new admin-gated `deleteResponse` action (`admin/actions.ts`) removes the
  submission row — cascading its selections, flags, extracurricular-file rows, and travel
  requests — then **best-effort deletes every relayed proof file from Drive** (course
  schedule + extracurriculars + travel, via `relayDelete`) so no orphaned bytes remain, and
  rebuilds the running sheet so the row drops out. The **student's roster record is kept** —
  only the response is deleted. Shared client island: `DeleteResponseButton` (full / icon
  variants, both confirm first).
- **0.21 (2026-06-22)** — **Dev test-account manager + non-responder copy button; preview
  page removed (§18b).** `/admin/preview` (the admin form-preview) is gone — previewing the
  student experience now goes through `/dev-login`, which gained a **dev-only test-account
  manager** (`src/lib/dev/`): create a throwaway student (off-roster, in an always-open
  `dev-test` group), one-click sign-in, and delete (cascades the submission; only removes
  `dev-test` members). `/admin/non-responses` gained a **Copy outstanding emails** button
  (`CopyEmailsButton`) that copies all no-response + draft-only emails comma-separated for a
  reminder mail-merge. All dev-account actions are `DEV_LOGIN_ENABLED`-gated (never prod).
- **0.20 (2026-06-22)** — **Guided student form-flow (§4.1, §13.1).** The disconnected
  student pages are now a Google-Forms-style wizard with `/me` as the hub:
  intro → course-schedule (Next gated on upload) → availability (Save draft / Save and
  continue) → travel (Next gated on an explicit acknowledgement) → exit (the single
  Submit). `/me` shows a **confirm-your-info** box for new students (a button that records
  a draft row + opens the intro), **"continue where you left off"** mid-flow (resume step
  inferred from data — no progress column), and **review links** once submitted.
  **Status now flips to `submitted` only at the exit step**: `saveAvailability` gained a
  `mode: "draft" | "continue"` (never promotes; "continue" is a validated gate), and a new
  `finalizeSubmission` is the single authority that validates, requires the course
  schedule, auto-assigns the weekend, raises flags, and refreshes the Drive sheet. Pure
  `lib/flow/steps.ts` (`flowStatus`, step nav) is TDD-tested (+9); 154 tests pass.
- **0.19 (2026-06-22)** — **Student evidence page split (§18b, form-flow step 1).** The
  combined `/evidence` page (course schedule + activities + travel) is now two focused
  pages: **`/course-schedule`** (required course schedule + optional mandatory
  extracurriculars) and **`/travel`** (travel excusals). `/evidence` redirects to
  `/course-schedule`; in-app links (`/me`, `/availability`) updated. The single
  `EvidenceForm` became `CourseScheduleForm` + `TravelForm` over a shared
  `components/evidence/shared.tsx` (the upload-runner hook, thumbnails, styling); the
  `evidence/` lib modules + `/api/evidence/[fileId]` proxy keep their names. First step
  toward the guided form-flow; 145 tests pass.
- **0.18 (2026-06-22)** — **Magic-link fallback auth (§11), auth-only.** Self-service
  email sign-in for users Google rejects (under-18): `/signin` "Email me a sign-in link"
  disclosure → `requestMagicLink` issues a high-entropy, **hashed**, single-use, 30-min
  token (existing `magic_links` table — no migration) and sends it via **Resend** on the
  verified `re.hauge.rocks` domain (console-log fallback when no key). Eligibility =
  known student/admin only; always-neutral response; 60 s/email rate limit. Redemption
  at `/magic/redeem` (re-enter email → anti-preview) hands token+email to a new
  **`magic-link` Credentials provider** that atomically consumes the token and resolves to
  the same `AppSession` (`method` now tracked on the JWT). Downstream **roster + group
  gates (§13) unchanged**; non-roster self-add still deferred. Pure token/validity/cooldown
  logic in `auth/magic-link.ts` (+8 tests; 145 pass). `EMAIL_FROM` moved to `re.hauge.rocks`.
- **0.17 (2026-06-22)** — **Edit-window enforcement via admin-configured student groups
  (§13).** Replaced the unused per-position `FormWindow` with a first-class **Group**
  (`groups` table; `students.groupId` + sticky `groupAssignedAuto`; migration `0005`,
  `form_windows` dropped in `0006`). Form access is now **two-gated**: a student must be
  in a group (else **denied**), and that group's window must be **open** to edit
  (otherwise read-only — pure `domain/window.ts` `windowState`/`canEditInWindow`, shared
  by server + UI). A seeded non-deletable **"New Student"** default group catches
  ungrouped/self-added students when an admin enables the **default-assignment toggle**;
  the batch **Save sweep** assigns it to never-auto-assigned ungrouped students (sticky),
  and a dormant `applyDefaultGroupOnSelfAdd` hook covers the future self-add flow.
  New **/admin/groups** surface: group CRUD + window scheduling, a filterable assignment
  picker, and a **paste-delimited-emails** path (reports matched/unknown). Gates wired
  into `saveAvailability` + all evidence actions; banners/denied screens on `/availability`
  + `/evidence`. Hire-date picker filter **deferred** (data minimization). +9 tests
  (`window`, `parse-emails`); 137 pass.
- **0.16 (2026-06-21)** — **Roster two-sheet split, student notes, sheet/export polish.**
  Roster import now reads both PCPL sheets — **People Coming** (active → `onRoster: true`)
  and **People Leaving** (resigned/fired → `onRoster: false`); the response list, export,
  and running sheet filter to `onRoster: true`, so people who left drop out of listed/
  required responses (submission retained). Added a **student schedule-notes** free-text
  field to the availability form (`submissions.student_notes`, migration `0004`), shown on
  the per-student view and added as a column to the export. Switched the running sheet from
  the Drive CSV→Sheet conversion to the **Google Sheets API v4** (now enabled on the Cloud
  project) for proper cell control (RAW values + frozen/bold header), still within
  `drive.file`. **Split the rebuild rate limit** — 30 s for the admin manual rebuild vs.
  10 min for the automatic post-submit resync (pure `cooldownRemainingMs`). Timestamp
  columns (Submitted / Last edited) now show full `h:m:s`. Removed the "conflicts aren't
  auto-detected" disclaimer under the course schedule on the per-student view.
- **0.15 (2026-06-21)** — **Phase 4 finish: non-response tracking + export + running
  Drive sheet.** Added `/admin/non-responses` (roster − responders, split into
  never-started vs. draft-only, plus off-roster responders). Added a **responses export**
  — one comprehensive row per submission (identity, status, capacity, days, selections,
  auto-assigned weekend, flags, scheduler notes, and proof files as Drive web links) — as
  both an **in-app CSV download** (`/admin/responses/export`) and a **running
  `Muster Responses` Google Sheet** in the Drive root, so folder members can read all
  responses without the app and the data survives app retirement (§10, §12). The sheet is
  built via the **Drive API's CSV→Sheet conversion** (no Sheets API needed — confirmed
  live with the existing `drive.file` grant), rebuilt best-effort after each submit and via
  an admin button, **rate-limited to ≥10 min between rebuilds**. **Drive folder layout
  reorganized:** the root now holds only the spreadsheet; **all proof files move to a single
  `proofs/` subfolder**. New pure `admin/export.ts` (matrix + CSV, test-first) + server
  `export-data.ts` (bulk loader) + `sheet-sync.ts` (rate-limited orchestration) +
  `lib/settings.ts` (app_settings k/v: proofs-folder id, sheet id, last-sync). **UI text:
  "evidence" → "proof"** (routes/code/DB names unchanged).
- **0.14 (2026-06-19)** — **Phase 4: admin views.** Built the response dashboard
  (`/admin/responses`): a searchable/sortable list of every submission (name, position,
  status, requested hours, flag count, scheduled marker) that links into the per-student
  view and defines the canonical order its prev/next nav walks (§10 fast prev/next, hard
  req). Built the **per-student view** (`/admin/students/[email]`, §10a) matching the
  wireframe: identity header with prev/next + a **"mark scheduled ✓"** progress toggle;
  four hour-summary cards (cap 20/30, requested, preference capacity vs. floor, days
  covered); an **auto-computed flags & checks** panel (min reachable, open/close, days
  span, weekend/auto-assigned, late travel); separate **weekday/weekend preferences
  grids** with selected cells filled, open/close + high-demand tagged, and the
  auto-assigned weekend cell marked distinctly; the **course schedule** beside the grid
  and **extracurricular/travel** evidence — all three as clickable thumbnails opening a
  **lightbox** (images inline; PDFs via `<iframe>`, option A) through the auth proxy; and
  free-text **scheduler notes**. New: pure `admin/summary.ts` (`hourCap`, `buildAdminGrid`
  overlaying selection/auto-assign onto the grid model, test-first); server `admin/data.ts`
  (`loadStudentDetail`, `listResponses`, `getResponseNeighbors`); admin-gated `admin/actions.ts`
  (`setScheduled`, `saveSchedulerNotes`). Schema: added `submissions.scheduled` +
  `submissions.scheduler_notes` (migration `0003`). Design tokens (`--color-*`,
  `--border-radius-*`) added to `globals.css` so the admin surfaces share the wireframes'
  vocabulary.
- **0.13 (2026-06-19)** — **Evidence format decisions.** Dropped HEIC from accepted
  uploads (it can't render in `<img>`); accepted set is now PNG/JPEG/WebP/PDF and the
  student hint reads "PNG/JPEG images only". Recorded the Phase 4 PDF approach ("option
  A": image thumbnail + image lightbox; PDFs via a placeholder card + `<iframe>` lightbox,
  no first-page render). Internal note: may later restrict the course-schedule upload to
  images only (§10a).
- **0.12 (2026-06-19)** — **Google Drive evidence relay + evidence pages.** Built the
  `drive.file` relay (§12): a separate admin-only OAuth grant (offline access, refresh
  token AES-256-GCM **encrypted at rest**, never in a cookie) via `/admin/drive`
  (connect / one-click self-cleaning test / disconnect), and the student `/evidence` page
  for course schedule (required), extracurricular proof + notes, and repeatable travel
  entries (proof + inclusive date range; `excused` computed against the 9/1 cutoff).
  Uploads relay bytes straight to Drive — **no image bytes ever touch the app**; only the
  returned `fileId` is stored. Images are served back through an authenticated proxy
  (`/api/evidence/[fileId]`, admin-or-owner) since `drive.file` files aren't browsable.
  Late-travel now raises a `travel_late` flag on submit (§8). Stack: `google-auth-library`
  + fetch; destination = Shared Drive via `DRIVE_FOLDER_ID`. Resolves §16.3 and §16.4 —
  confirmed live: the grant + `files.create`/read-back into a Shared Drive folder by id work.
- **0.11 (2026-06-19)** — **Min-hours rule = covered union, not non-overlapping packing.**
  Fixed a feasibility-calc bug: because blocks stagger with small handoff overlaps (e.g.
  CA `6:30a–10:15a` then `10a–12:45p` overlap 10:00–10:15a), the old non-overlapping
  packing credited only one of two adjacent shifts — selecting the second added ~0h. The
  hard min-hours check (§2/§5 #2, §8) now uses **covered hours** = the union of selected
  blocks per day (overlaps counted once, contiguous shifts merged), cycle-averaged. Two
  adjacent shifts now credit their full combined span (e.g. 6:30a–12:45p = 6.25h). New
  pure `domain/intervals.ts` (`mergeRanges`/`coveredMinutes`) backs both `capacity.ts`
  and the form's covered-cell hints; the unused `packing.ts` was removed.
- **0.10 (2026-06-18)** — **Phase 3: weekend auto-assign + flag persistence.** On submit,
  a non-exempt student who picked no weekend shift now gets one auto-assigned (PLAN §5 #5):
  the pure `auto-assign` domain module enumerates weekend candidate cells and picks one
  (injectable RNG; reuses a prior machine-pick so a re-submit is stable), and the save
  action persists it as a `shift_selections` row flagged `auto_assigned` (new column) plus
  an `auto_assigned_weekend` row in `flags`. Auto-assignment and flags are submit-time only
  (a draft clears both) and server-owned — the client renders the chosen cell distinctly
  (★) and shows the "we chose one for you" message, but never sends it back as a manual
  pick. The feasibility/hard-soft rules engine itself already shipped in 0.8. Travel-cutoff
  *flagging* waits on the travel-evidence flow (blocked on the Drive `drive.file` spike).
- **0.9 (2026-06-18)** — **Google auth + roster + availability form.** Wired Auth.js
  v5 Google sign-in (sign-in scopes only, `hd=wisc.edu` enforced; admin = env allowlist
  ∪ roster `admin_users`). Built the roster importer (PCPL "People Coming" → students +
  admins, data-minimized, idempotent) and sign-in linking — confirmed §16.1 (PCPL emails
  are netid@wisc.edu = the Google identity) and §16.2 (title→position map; Southeast Cafe
  Team Member → Barista; supervisors → admins; DAB skipped). Built the student
  availability form (`/availability`): weekday/weekend grid, every-weekend opt-in,
  desired-hours, live validation via the shared rules engine, draft/submit with
  server-side re-validation (one submission per student via a unique constraint).
- **0.8 (2026-06-18)** — **Phase 1 foundation built.** Scaffolded Next.js (App
  Router) + TypeScript + Drizzle/MariaDB + Auth.js-ready env, with a TDD toolchain
  (Vitest + Testing Library + Playwright), ESLint/Prettier, and Docker/Caddy deploy
  (compose for prod + local DB). Implemented the **pure domain rules engine** test-first
  (`src/lib/domain`): time parsing, open/close derivation, non-overlapping packing,
  cycle-averaged capacity, the hard/soft validation engine, and the travel cutoff.
  Encoded the **canonical position/block config** (§6.3) as data with a test verifying
  derived open/close. Resolved stack decisions: **ORM = Drizzle**, tests = Vitest +
  Playwright, proxy = Caddy, email = Resend. Resolved **cycle-averaging**: both weekend
  days summed ×0.5 under A/B (§8).
- **0.7 (2026-06-12)** — **Power Automate ruled out** (HTTP trigger is premium); email
  transport is now **provider-direct** (Resend/SendGrid/SES from `hauge.rocks` with
  SPF/DKIM/DMARC), app still owns the token (§11, §14). Added the **per-student admin
  view** spec + wireframe (§10a): identity header with prev/next + "mark scheduled"
  toggle, hour-summary cards, auto-flag panel, weekday/weekend preferences grid beside
  the course image, scheduler notes. Corrected **evidence presentation** — course,
  extracurricular, and travel proofs are all **clickable image lists with a lightbox**;
  extracurriculars are proof image(s) + details text, not structured (§7b, §10a).
- **0.6 (2026-06-12)** — **Re-merged** Cashier (Market + Flamingo) and Stocker (Dock +
  floor) into one position each, two venues, merged blocks → back to **six positions**
  (§6.1). Resolved the **max-hours model**: selection is *preferences*, over-selection
  allowed, **min is the only hours hard-block** — dropped max validation (§5 #3, §7,
  §8) and reframed the cap as scheduler-side context (§10). Set the **travel cutoff to
  9/1** for all positions as a global config value distinct from form windows (§5 #8,
  §7b, §13). Updated open questions accordingly.
- **0.5 (2026-06-12)** — Un-merged Cashier/Stocker into **eight distinct positions**
  (§6.1); **Barista exempt** from the weekend rule (§5). Encoded the **min-hours rule**
  as best non-overlapping packing ≥ floor and flagged the **max-hours model** as open
  (§8, §16). Added **extracurricular** and **repeatable travel-excusal** evidence pages
  + the **before-semester-cutoff** travel policy (§7b, policy #8, §9 `TravelRequest`).
  Added the **SL weekend-close pickup** future module with concurrency requirements
  (§18a). Updated flow (§4.1) and data model accordingly.
- **0.4 (2026-06-12)** — Added **canonical shift blocks** for all six positions (§6.3)
  and reworked the position taxonomy to the six selectable availability positions with
  W2W mapping (§6.1). Recorded **Internal-app publishing** (removes warning/
  verification/CASA + token expiry; §11–12) and clarified `drive.file` per-file
  semantics. Made fallback links **temporary with a "request new link"** path, and
  **decided the Power Automate transport** ("When a HTTP request is received" Request
  trigger, not HTTP Webhook). Added the **`highDemand` red-bar** preference indicator
  (§7, §9). Refreshed open questions (Barista weekend rule, Cashier/Stocker mapping).
- **0.3 (2026-06-12)** — Folded in Phase 0 findings (tenant permissive; full Drive
  granted behind warning; sign-in-only exempt from warning + 7-day expiry). Reworked
  fallback auth to **self-service magic link** (request form → app-generated link →
  Power Automate delivery from official `@wisc.edu`), with **window-scoped session
  cookies** instead of permanent links and a confirm-email step doubling as
  prefetch protection. Adopted **Drive relay via `drive.file`** (non-sensitive,
  admin-only, Production publishing, Shared-Drive destination) as the recommended
  image-storage path in §12. Added `AdminGoogleGrant`, renamed `AccessToken` →
  `MagicLink`, updated `Submission` to store a Drive `fileId`.
- **0.2 (2026-06-12)** — Auth spike: adult `@wisc.edu` sign-in verified working
  (sign-in-only scopes). Added fallback-auth design (admin-issued, identity-bound,
  single-use, expiring, hashed, audited access tokens) for under-18 / third-party
  blocked users, plus the `AccessToken` entity. Documented the GET-prefetch and
  "don't assert under-18" gotchas.
- **0.1 (2026-06-12)** — Initial scaffolding. Captured auth findings, FERPA/custody
  reframe, roster schema, draft Barista weekday blocks, policy/validation tables,
  data model, stack decision (Next.js + MariaDB + Auth.js).
