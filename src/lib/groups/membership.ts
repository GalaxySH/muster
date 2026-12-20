/**
 * Group membership for a term (PLAN.md §13, docs/semester-domains-plan.md §2.5).
 *
 * A student's group lives on their `term_members` row, one row per person per
 * term, so a new semester starts with nobody in a group and every form closed.
 * This file is the one reader and the one writer of the group on that row. The
 * roster place on the same row (position, roster flag) is written by
 * lib/terms/members.ts, and joined through `memberOf` in lib/terms/scope.ts.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { appSettings, termMembers, groups, students } from "@/lib/db/schema";
import { getCurrentTermId, type DbOrTx } from "@/lib/terms/term-id";
import { isTestAccountEmail } from "@/lib/test-accounts/email";
import { SETTING_DEFAULT_GROUP_AUTO_ASSIGN } from "./constants";

/**
 * Whether someone may be put in a group of this kind. A test account belongs in
 * the test-accounts group and nowhere else, and only test accounts go in it, so
 * a real student never lands in its always-open window and a test account never
 * leaves the group /admin/test-users finds it by. The test-account manager and
 * the semester rollover place test accounts themselves, within this rule.
 */
export function canJoinGroup(email: string, kind: string | null): boolean {
  return isTestAccountEmail(email) === (kind === "test");
}

/** WHERE test: the student is in the term's test-accounts group. */
export function inTestGroup(termId: string) {
  return sql`exists (select 1 from ${termMembers} inner join ${groups} on ${groups.id} = ${termMembers.groupId} where ${termMembers.studentEmail} = ${students.email} and ${termMembers.termId} = ${termId} and ${groups.kind} = 'test')`;
}

/** WHERE test: the student is in no group this term. */
export function inNoGroup(termId: string) {
  return sql`not exists (select 1 from ${termMembers} where ${termMembers.studentEmail} = ${students.email} and ${termMembers.termId} = ${termId} and ${termMembers.groupId} is not null)`;
}

/** WHERE test: the student is in this group. The group's own term scopes it. */
export function inGroup(groupId: string) {
  return sql`exists (select 1 from ${termMembers} where ${termMembers.studentEmail} = ${students.email} and ${termMembers.groupId} = ${groupId})`;
}

/** One student's group in the term, or null when they are in none. */
export async function groupOf(
  db: DbOrTx,
  email: string,
  termId: string,
): Promise<typeof groups.$inferSelect | null> {
  const [row] = await db
    .select({ group: groups })
    .from(termMembers)
    .innerJoin(groups, eq(groups.id, termMembers.groupId))
    .where(and(eq(termMembers.studentEmail, email), eq(termMembers.termId, termId)))
    .limit(1);
  return row?.group ?? null;
}

/**
 * Put students in a group for the term. `assignedAuto` says who did it: false
 * for an admin's manual assignment (which clears the sticky marker), true for
 * the default sweep and placeNewMembers.
 */
export async function assignMembers(
  db: DbOrTx,
  termId: string,
  emails: string[],
  groupId: string,
  assignedAuto: boolean,
): Promise<void> {
  if (emails.length === 0) return;
  await db
    .insert(termMembers)
    .values(emails.map((studentEmail) => ({ termId, studentEmail, groupId, assignedAuto })))
    .onDuplicateKeyUpdate({ set: { groupId, assignedAuto } });
}

/**
 * Take students out of their group for the term. Their row stays, so a student
 * the sweep once placed keeps the marker and is not swept straight back in.
 */
export async function unassignMembers(db: DbOrTx, termId: string, emails: string[]): Promise<void> {
  if (emails.length === 0) return;
  await db
    .update(termMembers)
    .set({ groupId: null })
    .where(and(eq(termMembers.termId, termId), inArray(termMembers.studentEmail, emails)));
}

/**
 * Who the default sweep should place: everyone who belongs to the term, has no
 * group in it and was never auto-assigned in it. Someone with no place in the
 * term is not swept: they are not one of its students.
 */
export async function listUnsweptEmails(db: DbOrTx, termId: string): Promise<string[]> {
  const rows = await db
    .select({ email: termMembers.studentEmail })
    .from(termMembers)
    .where(
      and(
        eq(termMembers.termId, termId),
        isNull(termMembers.groupId),
        eq(termMembers.assignedAuto, false),
      ),
    );
  return rows.map((r) => r.email);
}

/**
 * Put people who just joined the term in its default group, as the default
 * sweep would, so a new hire's form opens without an admin running the sweep.
 * Only in the current term: an import into any other term places nobody, and
 * a term being set up for later is filled in by hand. Does nothing when the
 * default-assignment toggle is off or the term has no default group. Test
 * accounts are never placed. Returns who was placed.
 *
 * Plain like the rest of this file, because the roster import runs from the CLI.
 */
export async function placeNewMembers(
  db: DbOrTx,
  termId: string,
  emails: string[],
): Promise<string[]> {
  if (emails.length === 0) return [];
  if ((await getCurrentTermId(db)) !== termId) return [];
  const [toggle] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, SETTING_DEFAULT_GROUP_AUTO_ASSIGN))
    .limit(1);
  if (toggle?.value !== "1") return [];
  const [target] = await db
    .select({ id: groups.id, kind: groups.kind })
    .from(groups)
    .where(and(eq(groups.termId, termId), eq(groups.isDefault, true)))
    .limit(1);
  if (!target) return [];
  const placed = [...new Set(emails)].filter((e) => canJoinGroup(e, target.kind));
  await assignMembers(db, termId, placed, target.id, true);
  return placed;
}
