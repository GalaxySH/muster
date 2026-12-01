"use server";

/**
 * The "your schedule is posted" email (docs/scheduler-automation.md): saving
 * its settings, a test send to the signed-in admin, and the send itself, to
 * one student from the per-student page or to a selection on the response
 * list. Every send is an admin's button push; nothing here runs on a schedule.
 */
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireAdmin, requireAdminIn } from "@/lib/auth/require-admin";
import { env } from "@/lib/env";
import { sendEmail, type EmailOutcome } from "@/lib/email/resend";
import {
  DEFAULT_SCHEDULE_EMAIL,
  SAMPLE_SHIFTS,
  SAMPLE_VARS,
  buildFromAddress,
  buildScheduleEmailVars,
  renderScheduleEmail,
  validateScheduleEmailConfig,
  validateScheduleEmailInput,
  validateScheduleTemplate,
  type ScheduleEmailConfig,
  type ScheduleEmailInput,
  type ScheduleEmailTemplate,
  type ScheduleEmailVars,
} from "@/lib/email/schedule-email";
import type { ShiftSpan } from "@/lib/email/schedule-table";
import {
  getEmailSendingEnabled,
  getScheduleEmailConfig,
  setSetting,
  SETTING_SCHEDULE_EMAIL,
} from "@/lib/settings";
import type { AdminActionResult } from "./actions";
import { updateSubmission } from "./update-submission";
import { getDb } from "@/lib/db";
import { workingTerm } from "@/lib/terms/working";
import { getTerm } from "@/lib/terms/term-id";
import {
  loadScheduleEmailRecipients,
  type ScheduleEmailRecipient,
  type ScheduleEmailSkip,
} from "./schedule-email-data";

export interface ScheduleEmailSendResult extends AdminActionResult {
  /** What to tell the admin on success. */
  message?: string;
}

/** Save the template, cc, sender and the marks-scheduled toggle. */
export async function saveScheduleEmailConfig(
  config: ScheduleEmailConfig,
): Promise<AdminActionResult> {
  const gate = await requireAdmin();
  if (!gate.ok) return { ok: false, error: gate.error };

  const clean: ScheduleEmailConfig = {
    subject: String(config.subject ?? ""),
    body: String(config.body ?? ""),
    cc: String(config.cc ?? "").trim(),
    fromName: String(config.fromName ?? "").trim(),
    fromLocal: String(config.fromLocal ?? "").trim(),
    marksScheduled: config.marksScheduled === true,
    font: String(config.font ?? "default"),
  };
  const error = validateScheduleEmailConfig(clean);
  if (error) return { ok: false, error };

  await setSetting(SETTING_SCHEDULE_EMAIL, JSON.stringify(clean));
  revalidatePath("/admin/email-settings");
  return { ok: true };
}

/**
 * Put the email itself (subject, text, font) back to the built-in default.
 * The cc email, sender and marks-scheduled toggle are settings, not the
 * template, so they keep their saved values.
 */
export async function resetScheduleEmailTemplate(): Promise<AdminActionResult> {
  const gate = await requireAdmin();
  if (!gate.ok) return { ok: false, error: gate.error };

  const { subject, body, font } = DEFAULT_SCHEDULE_EMAIL;
  const saved = await getScheduleEmailConfig();
  await setSetting(SETTING_SCHEDULE_EMAIL, JSON.stringify({ ...saved, subject, body, font }));
  revalidatePath("/admin/email-settings");
  return { ok: true };
}

/**
 * Render the config's template and send it. The reply-to is always the cc email,
 * even when the cc box is unticked, so replies reach the team.
 */
async function deliver(
  to: string,
  config: ScheduleEmailConfig,
  vars: ScheduleEmailVars,
  shifts: readonly ShiftSpan[],
  includeCc: boolean,
  sendId: string,
): Promise<{ outcome: EmailOutcome; cc: string | null } | { error: string }> {
  if (!(await getEmailSendingEnabled())) {
    return { error: "Email sending is turned off. Turn it on in Email settings first." };
  }
  let rendered;
  try {
    rendered = renderScheduleEmail(config, vars, shifts);
  } catch (e) {
    return { error: `The template has a problem: ${e instanceof Error ? e.message : String(e)}` };
  }
  const cc = config.cc.trim();
  try {
    const { outcome, cc: copied } = await sendEmail({
      to,
      ...rendered,
      cc: includeCc && cc ? [cc] : [],
      replyTo: cc || undefined,
      from: buildFromAddress(config, env.EMAIL_FROM),
      sendId,
    });
    if (outcome === "blocked") {
      return {
        error: `Not sent. Outside production, email only goes to addresses in EMAIL_TEST_RECIPIENTS, and ${to} isn't one.`,
      };
    }
    if (outcome === "suppressed") {
      return { error: "Email sending is turned off. Turn it on in Email settings first." };
    }
    return { outcome, cc: copied[0] ?? null };
  } catch (e) {
    console.error("[schedule-email] send failed:", e);
    return { error: "The email service refused the message. Try again, or check the server log." };
  }
}

function sentMessage(outcome: EmailOutcome, to: string, cc: string | null): string {
  if (outcome === "logged")
    return "No email service is set up here, so the email went to the server log.";
  return cc ? `Sent to ${to}, with a copy to ${cc}.` : `Sent to ${to}.`;
}

/** Send the saved template, filled with sample values, to the signed-in admin only. */
export async function sendScheduleEmailTest(): Promise<ScheduleEmailSendResult> {
  const gate = await requireAdmin();
  if (!gate.ok) return { ok: false, error: gate.error };

  const config = await getScheduleEmailConfig();
  const vars = { ...SAMPLE_VARS, term: (await workingTerm()).name };
  // A new id each press, so an unchanged test still goes out every time.
  const res = await deliver(gate.email, config, vars, SAMPLE_SHIFTS, false, randomUUID());
  if ("error" in res) return { ok: false, error: res.error };
  return { ok: true, message: sentMessage(res.outcome, gate.email, res.cc) };
}

/** Resend takes about two requests a second, so a batch spaces its sends out. */
const SEND_GAP_MS = 550;
let nextSendAt = 0;

/** Waits for this process's next free send slot. Only real sends need one. */
async function waitForSendSlot(): Promise<void> {
  if (!env.RESEND_API_KEY) return;
  const now = Date.now();
  const at = Math.max(now, nextSendAt);
  nextSendAt = at + SEND_GAP_MS;
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

/** The most students one call sends to. The dialog sends a big selection in parts. */
const MAX_PER_CALL = 25;

/** What the dialog sends with: its fields and its copy of the template. */
export type ScheduleEmailSendInput = ScheduleEmailInput & {
  subject: string;
  body: string;
  includeCc: boolean;
  /** Minted when the dialog opens; each student's send id is made from it. */
  requestId: string;
};

/** What happened for one student. */
export type ScheduleEmailOutcome = { email: string; name: string } & (
  | { status: "sent"; message: string }
  /** No email service here: it went to the server log and wasn't stamped. */
  | { status: "logged" }
  | { status: "skipped" | "failed"; reason: string }
);

export interface ScheduleEmailsResult extends AdminActionResult {
  results?: ScheduleEmailOutcome[];
}

/** What the send dialog shows: the saved settings and who it goes to. */
export type ScheduleEmailDialogData = {
  /** The working term's name, for `{{term}}`. */
  termName: string;
  template: ScheduleEmailTemplate;
  cc: string;
  from: string;
  marksScheduled: boolean;
  emailEnabled: boolean;
  recipients: ScheduleEmailRecipient[];
  /** Picked people who won't get it, and why. */
  skipped?: ScheduleEmailSkip[];
};

/**
 * The dialog's data for a selection on the response list, loaded when it
 * opens: the same recipients the send reads, so the preview is what goes out.
 */
export async function loadScheduleEmailDialog(
  studentEmails: string[],
  termId: string,
): Promise<{ ok: true; data: ScheduleEmailDialogData } | { ok: false; error: string }> {
  const gate = await requireAdminIn(termId);
  if (!gate.ok) return { ok: false, error: gate.error };
  if (!Array.isArray(studentEmails)) return { ok: false, error: "Pick someone to send to." };
  const [config, emailEnabled, term, picked] = await Promise.all([
    getScheduleEmailConfig(),
    getEmailSendingEnabled(),
    getTerm(getDb(), termId),
    loadScheduleEmailRecipients(studentEmails.map(String), termId),
  ]);
  return {
    ok: true,
    data: {
      termName: term.name,
      template: { subject: config.subject, body: config.body, font: config.font },
      cc: config.cc,
      from: buildFromAddress(config, env.EMAIL_FROM),
      marksScheduled: config.marksScheduled,
      emailEnabled,
      ...picked,
    },
  };
}

/**
 * Send each student their schedule email, then stamp `schedule_email_sent_at`
 * (and mark them scheduled when that setting is on). One student from the
 * per-student page, or a selection from the response list, which the dialog
 * sends a few at a time. The subject and text are the dialog's copy of the
 * template, edited for this send or not; the font, cc and sender come from the
 * saved settings. Each student's send id is made from the dialog's
 * `requestId`, so a double click or a retried part sends nobody twice. Test
 * accounts and unknown addresses are skipped, and one student's failure
 * doesn't stop the rest.
 */
export async function sendScheduleEmails(
  studentEmails: string[],
  input: ScheduleEmailSendInput,
  termId: string,
): Promise<ScheduleEmailsResult> {
  const gate = await requireAdminIn(termId);
  if (!gate.ok) return { ok: false, error: gate.error };

  const fields: ScheduleEmailInput = {
    startDate: String(input.startDate ?? ""),
    firstShiftTime: String(input.firstShiftTime ?? ""),
  };
  const template = { subject: String(input.subject ?? ""), body: String(input.body ?? "") };
  const inputError = validateScheduleEmailInput(fields) ?? validateScheduleTemplate(template);
  if (inputError) return { ok: false, error: inputError };
  const requestId = String(input.requestId ?? "");
  if (!/^[\w-]{8,100}$/.test(requestId)) {
    return { ok: false, error: "Close this window and try again." };
  }
  if (!Array.isArray(studentEmails) || studentEmails.length === 0) {
    return { ok: false, error: "Pick someone to send to." };
  }
  if (studentEmails.length > MAX_PER_CALL) {
    return { ok: false, error: "Too many at once. Close this window and try again." };
  }
  if (!(await getEmailSendingEnabled())) {
    return { ok: false, error: "Email sending is turned off. Turn it on in Email settings first." };
  }

  // The gate proved termId is the working term, so nothing below looks it up again.
  const config = { ...(await getScheduleEmailConfig()), ...template };
  const termName = (await getTerm(getDb(), termId)).name;
  const { recipients, skipped } = await loadScheduleEmailRecipients(
    studentEmails.map(String),
    termId,
  );

  const results: ScheduleEmailOutcome[] = skipped.map((s) => ({ ...s, status: "skipped" }));
  for (const r of recipients) {
    const who = { email: r.studentEmail, name: r.displayName };
    const vars = buildScheduleEmailVars(
      { displayName: r.displayName, position: r.positionName },
      fields,
      termName,
    );
    await waitForSendSlot();
    const res = await deliver(
      r.studentEmail,
      config,
      vars,
      r.shifts,
      input.includeCc === true,
      `${requestId}:${r.studentEmail}`,
    );
    if ("error" in res) {
      results.push({ ...who, status: "failed", reason: res.error });
      continue;
    }
    // Only a message that actually went out is recorded. A logged one (no email
    // service here) reached nobody, so the sent date and the scheduled mark stay
    // as they were.
    if (res.outcome !== "sent") {
      results.push({ ...who, status: "logged" });
      continue;
    }
    const stamped = await updateSubmission(gate, r.studentEmail, {
      scheduleEmailSentAt: new Date(),
      ...(config.marksScheduled ? { scheduled: true } : {}),
    });
    const message = sentMessage(res.outcome, r.studentEmail, res.cc);
    results.push({
      ...who,
      status: "sent",
      message: stamped.ok
        ? message
        : `${message} The sent date couldn't be saved: ${stamped.error}`,
    });
  }
  return { ok: true, results };
}
