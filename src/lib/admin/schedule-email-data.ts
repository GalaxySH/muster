/**
 * Who a schedule email goes to (docs/scheduler-automation.md): each student's
 * name, position and current-run shifts, read the same way for the dialog's
 * preview and for the send, so what was previewed is what goes out. A fixed
 * number of queries whatever the count, so one student and a whole selection
 * cost the same.
 */
import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  scheduleAssignments,
  shiftBlocks,
  students,
  submissions,
  termMembers,
} from "@/lib/db/schema";
import type { Day } from "@/lib/domain/types";
import { normalizeEmail } from "@/lib/auth/policy";
import { positionOptions } from "@/lib/positions/data";
import { loadCurrentRunRow } from "@/lib/schedule/data";
import { isTestAccountEmail } from "@/lib/test-accounts/email";
import { memberOf, submissionOfStudent } from "@/lib/terms/scope";

/** One shift from the current run, as the schedule table and first-shift suggestion read it. */
export interface ScheduleEmailShift {
  day: Day;
  start: number;
  end: number;
  cohort: string;
}

export interface ScheduleEmailRecipient {
  studentEmail: string;
  displayName: string;
  positionName: string;
  shifts: ScheduleEmailShift[];
  /** When this term's schedule email last went to them, if it has. */
  sentAt?: Date | null;
}

/** Someone picked who can't get the email, and why. */
export interface ScheduleEmailSkip {
  email: string;
  /** Their name when they're a known student, otherwise the email. */
  name: string;
  reason: string;
}

export const TEST_ACCOUNT_SKIP = "Test accounts can't get email.";
export const UNKNOWN_STUDENT_SKIP = "Not a known student.";

/**
 * The recipients among `emails`, in the order given, and the ones skipped. A
 * test account's address is on a domain nothing can deliver to, so a send could
 * be accepted, bounce, and still be stamped as sent: it is always skipped.
 */
export async function loadScheduleEmailRecipients(
  emails: readonly string[],
  termId: string,
): Promise<{ recipients: ScheduleEmailRecipient[]; skipped: ScheduleEmailSkip[] }> {
  const wanted = [...new Set(emails.map(normalizeEmail))];
  if (wanted.length === 0) return { recipients: [], skipped: [] };
  const db = getDb();

  const [people, positions, run] = await Promise.all([
    db
      .select({
        email: students.email,
        displayName: students.displayName,
        positionId: termMembers.positionId,
        sentAt: submissions.scheduleEmailSentAt,
      })
      .from(students)
      .leftJoin(termMembers, memberOf(termId))
      .leftJoin(submissions, submissionOfStudent(termId))
      .where(inArray(students.email, wanted)),
    positionOptions(termId),
    loadCurrentRunRow(termId),
  ]);
  const cells = run
    ? await db
        .select({
          email: scheduleAssignments.studentEmail,
          day: scheduleAssignments.day,
          cohort: scheduleAssignments.cohort,
          start: shiftBlocks.startMinutes,
          end: shiftBlocks.endMinutes,
        })
        .from(scheduleAssignments)
        .innerJoin(shiftBlocks, eq(scheduleAssignments.shiftBlockId, shiftBlocks.id))
        .where(
          and(
            eq(scheduleAssignments.runId, run.id),
            inArray(scheduleAssignments.studentEmail, wanted),
          ),
        )
    : [];

  const byEmail = new Map(people.map((p) => [p.email, p]));
  const shiftsOf = new Map<string, ScheduleEmailShift[]>();
  for (const { email, day, start, end, cohort } of cells) {
    const list = shiftsOf.get(email) ?? [];
    list.push({ day: day as Day, start, end, cohort });
    shiftsOf.set(email, list);
  }
  const positionName = new Map(positions.map((p) => [p.id, p.name]));
  const recipients: ScheduleEmailRecipient[] = [];
  const skipped: ScheduleEmailSkip[] = [];
  for (const email of wanted) {
    const person = byEmail.get(email);
    if (isTestAccountEmail(email) || !person) {
      skipped.push({
        email,
        name: person?.displayName ?? email,
        reason: isTestAccountEmail(email) ? TEST_ACCOUNT_SKIP : UNKNOWN_STUDENT_SKIP,
      });
      continue;
    }
    recipients.push({
      studentEmail: email,
      displayName: person.displayName,
      positionName: (person.positionId && positionName.get(person.positionId)) || "your position",
      shifts: shiftsOf.get(email) ?? [],
      sentAt: person.sentAt ?? null,
    });
  }
  return { recipients, skipped };
}
