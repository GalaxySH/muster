"use server";

/**
 * Admin-only group + form-window mutations (PLAN.md §13). All admin-gated.
 *
 * Assignment is persisted per term through `./membership`. Manual assignments
 * (picker / pasted emails) clear the sticky auto-assigned marker; the
 * default-assignment sweep sets it. The sweep is the "Assign ungrouped students
 * now" button: it only runs when the toggle is on and only touches genuinely-ungrouped,
 * never-auto-assigned students, so an admin's manual choices are never undone.
 */
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { groups, students } from "@/lib/db/schema";
import { requireAdmin, requireAdminIn } from "@/lib/auth/require-admin";
import { normalizeEmail } from "@/lib/auth/policy";
import { setSetting } from "@/lib/settings";
import { SETTING_DEFAULT_GROUP_AUTO_ASSIGN } from "./constants";
import {
  getDefaultAutoAssignEnabled,
  getDefaultGroup,
  listStudentsForPicker,
  type PickerFilters,
  type PickerStudent,
} from "./data";
import { parseEmailList } from "./parse-emails";
import { validateSystemMessage } from "@/lib/domain/system-message";
import { currentTermId, workingTermId } from "@/lib/terms/working";
import { assignMembers, canJoinGroup, listUnsweptEmails, unassignMembers } from "./membership";

export interface ActionResult {
  ok: boolean;
  error?: string;
}

const TEST_ACCOUNTS_STAY = "Test accounts stay in the test-accounts group.";
const ONLY_TEST_ACCOUNTS = "Only test accounts can go in the test-accounts group.";

function revalidateGroups() {
  revalidatePath("/admin/groups");
}

/**
 * WHERE for a group id sent by the client: it only matches a group of the
 * working term, so no action here can change another semester's group.
 */
function thisTermsGroup(id: string, termId: string) {
  return and(eq(groups.id, id), eq(groups.termId, termId));
}

/**
 * Parse a window bound into a Date, or null. The client converts its local
 * `datetime-local` input into an ISO instant before sending, so the stored value
 * is timezone-unambiguous regardless of where the server runs.
 */
function parseInstant(value: string | null): Date | null {
  const v = value?.trim();
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Admin-gated student search backing the assignment picker (PLAN §13). */
export async function searchStudentsForPicker(filters: PickerFilters): Promise<PickerStudent[]> {
  const gate = await requireAdmin();
  if (!gate.ok) return [];
  return listStudentsForPicker(filters, await workingTermId());
}

export async function createGroup(termId: string, name: string): Promise<ActionResult> {
  const gate = await requireAdminIn(termId);
  if (!gate.ok) return gate;
  const trimmed = name.trim();
  if (!trimmed) return { ok: false, error: "Enter a group name." };

  const db = getDb();
  try {
    await db.insert(groups).values({ id: randomUUID(), termId, name: trimmed, isDefault: false });
  } catch {
    return { ok: false, error: "A group with that name already exists." };
  }
  revalidateGroups();
  return { ok: true };
}

export async function renameGroup(id: string, name: string): Promise<ActionResult> {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;
  const trimmed = name.trim();
  if (!trimmed) return { ok: false, error: "Enter a group name." };

  const db = getDb();
  try {
    await db
      .update(groups)
      .set({ name: trimmed })
      .where(thisTermsGroup(id, await workingTermId()));
  } catch {
    return { ok: false, error: "A group with that name already exists." };
  }
  revalidateGroups();
  return { ok: true };
}

export async function setGroupWindow(
  id: string,
  opensAtRaw: string | null,
  closesAtRaw: string | null,
): Promise<ActionResult> {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;

  const opensAt = parseInstant(opensAtRaw);
  const closesAt = parseInstant(closesAtRaw);
  // A window needs both bounds (windowState locks on either-null). Both empty is
  // a deliberate clear; exactly one is a half-configured window; reject it so a
  // partial save can't silently persist an unconfigured (locked) window.
  if ((opensAt === null) !== (closesAt === null)) {
    return { ok: false, error: "Set both an open and a close date, or clear both." };
  }
  if (opensAt && closesAt && closesAt.getTime() <= opensAt.getTime()) {
    return { ok: false, error: "The close time must be after the open time." };
  }

  const db = getDb();
  await db
    .update(groups)
    .set({ opensAt, closesAt })
    .where(thisTermsGroup(id, await workingTermId()));
  revalidateGroups();
  revalidatePath("/availability");
  return { ok: true };
}

/**
 * Toggle a group's "lock editing after submit" setting (PLAN §13). When on, the
 * group still accepts new submissions while its window is open, but a student who
 * has finalized can no longer edit.
 */
export async function setGroupLockAfterSubmit(
  id: string,
  enabled: boolean,
): Promise<ActionResult> {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;

  const db = getDb();
  await db
    .update(groups)
    .set({ lockAfterSubmit: enabled })
    .where(thisTermsGroup(id, await workingTermId()));
  revalidateGroups();
  revalidatePath("/availability");
  return { ok: true };
}

/**
 * Set the message a group's members see at the top of /me, under the term's
 * own system message. Empty text turns it off.
 */
export async function setGroupMessage(
  id: string,
  textRaw: string,
  tone: string,
): Promise<ActionResult> {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;

  const message = String(textRaw ?? "").trim();
  const error = validateSystemMessage(message, tone, "message");
  if (error) return { ok: false, error };

  const db = getDb();
  await db
    .update(groups)
    .set({ message, messageTone: tone })
    .where(thisTermsGroup(id, await workingTermId()));
  revalidateGroups();
  revalidatePath("/me");
  return { ok: true };
}

/**
 * Re-point the default group: the one the sweep and placeNewMembers drop ungrouped
 * students into (PLAN §13). Exactly one group holds the flag; flipping it is
 * transactional so a crash can't leave zero or two defaults.
 */
export async function setDefaultGroup(id: string): Promise<ActionResult> {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;

  const db = getDb();
  const termId = await workingTermId();
  const [g] = await db
    .select({ id: groups.id, kind: groups.kind })
    .from(groups)
    .where(thisTermsGroup(id, termId))
    .limit(1);
  if (!g) return { ok: false, error: "Group not found." };
  if (g.kind === "test") {
    return { ok: false, error: "The test-accounts group can't be the default." };
  }

  await db.transaction(async (tx) => {
    await tx
      .update(groups)
      .set({ isDefault: false })
      .where(and(eq(groups.isDefault, true), eq(groups.termId, termId)));
    await tx.update(groups).set({ isDefault: true }).where(eq(groups.id, id));
  });
  revalidateGroups();
  return { ok: true };
}

export async function deleteGroup(id: string): Promise<ActionResult> {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;

  const db = getDb();
  const [g] = await db
    .select({ isDefault: groups.isDefault, kind: groups.kind })
    .from(groups)
    .where(thisTermsGroup(id, await workingTermId()))
    .limit(1);
  if (!g) return { ok: false, error: "Group not found." };
  if (g.kind === "test") {
    // Deleting it would empty its members' group, stranding test accounts the
    // /admin/test-users manager could no longer list or delete.
    return { ok: false, error: "The test-accounts group is managed on /admin/test-users and can't be deleted." };
  }
  if (g.isDefault) {
    return { ok: false, error: "The default group can't be deleted. Make another group the default first." };
  }

  // Members' group is set null by the FK (onDelete: set null) → they revert
  // to ungrouped (denied) until reassigned or swept.
  await db.delete(groups).where(eq(groups.id, id));
  revalidateGroups();
  revalidatePath("/availability");
  return { ok: true };
}

/**
 * Manually assign students to a group (clears the sticky auto marker). Anyone
 * `canJoinGroup` refuses is quietly skipped; the move fails only when that is
 * everyone.
 */
export async function assignStudents(emails: string[], groupId: string): Promise<ActionResult> {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;
  const normalized = [...new Set(emails.map(normalizeEmail).filter(Boolean))];
  if (normalized.length === 0) return { ok: false, error: "Select at least one student." };

  const db = getDb();
  const termId = await workingTermId();
  const [g] = await db
    .select({ id: groups.id, kind: groups.kind })
    .from(groups)
    .where(thisTermsGroup(groupId, termId))
    .limit(1);
  if (!g) return { ok: false, error: "Group not found." };

  // Only people who exist: a membership row needs a student behind it.
  const known = await db
    .select({ email: students.email })
    .from(students)
    .where(inArray(students.email, normalized));
  const allowed = known.map((s) => s.email).filter((e) => canJoinGroup(e, g.kind));
  if (known.length > 0 && allowed.length === 0) {
    return { ok: false, error: g.kind === "test" ? ONLY_TEST_ACCOUNTS : TEST_ACCOUNTS_STAY };
  }
  await assignMembers(db, termId, allowed, groupId, false);
  revalidateGroups();
  revalidatePath("/availability");
  return { ok: true };
}

export interface PasteAssignResult extends ActionResult {
  assigned: number;
  /** Valid @wisc.edu emails with no matching student row. */
  unmatched: string[];
  /** Tokens that weren't valid @wisc.edu addresses. */
  invalid: string[];
}

/** Assign by a pasted, delimited email list (PLAN §13). */
export async function assignByPaste(blob: string, groupId: string): Promise<PasteAssignResult> {
  const gate = await requireAdmin();
  if (!gate.ok) return { ok: false, error: gate.error, assigned: 0, unmatched: [], invalid: [] };

  const { valid, invalid } = parseEmailList(blob);
  if (valid.length === 0 && invalid.length === 0) {
    return { ok: false, error: "Paste at least one email.", assigned: 0, unmatched: [], invalid: [] };
  }

  const db = getDb();
  const termId = await workingTermId();
  const [g] = await db
    .select({ id: groups.id, kind: groups.kind })
    .from(groups)
    .where(thisTermsGroup(groupId, termId))
    .limit(1);
  if (!g) return { ok: false, error: "Group not found.", assigned: 0, unmatched: [], invalid };

  const matched = valid.length
    ? await db
        .select({ email: students.email })
        .from(students)
        .where(inArray(students.email, valid))
    : [];
  const matchedSet = new Set(matched.map((m) => m.email));
  const unmatched = valid.filter((e) => !matchedSet.has(e));
  // The list only takes @wisc.edu addresses, so this refuses the test-accounts
  // group rather than skipping anyone from another.
  const allowed = [...matchedSet].filter((e) => canJoinGroup(e, g.kind));
  if (allowed.length < matchedSet.size) {
    return { ok: false, error: ONLY_TEST_ACCOUNTS, assigned: 0, unmatched, invalid };
  }

  await assignMembers(db, termId, allowed, groupId, false);
  revalidateGroups();
  revalidatePath("/availability");
  return { ok: true, assigned: allowed.length, unmatched, invalid };
}

/**
 * Remove students from their group this term (keeps the sticky marker). Test
 * accounts are quietly skipped: they stay in the test-accounts group.
 */
export async function unassignStudents(emails: string[], termId: string): Promise<ActionResult> {
  const gate = await requireAdminIn(termId);
  if (!gate.ok) return gate;
  const normalized = [...new Set(emails.map(normalizeEmail).filter(Boolean))];
  if (normalized.length === 0) return { ok: false, error: "Select at least one student." };
  const allowed = normalized.filter((e) => canJoinGroup(e, null));
  if (allowed.length === 0) return { ok: false, error: TEST_ACCOUNTS_STAY };

  // The gate proved this is the working term, so it needs no second lookup.
  await unassignMembers(getDb(), termId, allowed);
  revalidateGroups();
  revalidatePath("/availability");
  return { ok: true };
}

/**
 * Persist the default-assignment toggle (PLAN §13). It is one global setting,
 * but new students are only auto-assigned in the current term
 * (`placeNewMembers`), so it is only changed from the current term's page.
 */
export async function setDefaultAutoAssign(
  enabled: boolean,
  termId: string,
): Promise<ActionResult> {
  const gate = await requireAdminIn(termId);
  if (!gate.ok) return gate;
  if (termId !== (await currentTermId())) {
    return { ok: false, error: "Switch to the current semester to change this." };
  }
  await setSetting(SETTING_DEFAULT_GROUP_AUTO_ASSIGN, enabled ? "1" : "0");
  revalidateGroups();
  return { ok: true };
}

export interface SweepResult extends ActionResult {
  enabled: boolean;
  swept: number;
}

/**
 * The "Assign ungrouped students now" button (PLAN §13): if the toggle is on,
 * assign the default group to every ungrouped, never-auto-assigned student and mark them auto
 * (sticky). A no-op when the toggle is off. Idempotent: already-grouped and
 * already-auto students are skipped.
 */
export async function runDefaultAssignmentSweep(termId: string): Promise<SweepResult> {
  const gate = await requireAdminIn(termId);
  if (!gate.ok) return { ok: false, error: gate.error, enabled: false, swept: 0 };

  const enabled = await getDefaultAutoAssignEnabled();
  if (!enabled) return { ok: true, enabled: false, swept: 0 };

  const target = await getDefaultGroup(termId);
  if (!target) return { ok: false, error: "No default group is set.", enabled: true, swept: 0 };

  const db = getDb();
  const targets = (await listUnsweptEmails(db, termId)).filter((e) => canJoinGroup(e, target.kind));
  await assignMembers(db, termId, targets, target.id, true);
  revalidateGroups();
  revalidatePath("/availability");
  return { ok: true, enabled: true, swept: targets.length };
}
