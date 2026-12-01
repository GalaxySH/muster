/**
 * Server-side state for the student hub (/me) and the guided wizard (PLAN §4, §18b).
 * Resolves the two access gates (group membership + window) and infers where the
 * student is in the flow from persisted data; there is no progress column.
 */
import "server-only";
import { getDb } from "@/lib/db";
import { submissions } from "@/lib/db/schema";
import { loadStudentForm } from "@/lib/availability/data";
import { resolveStudentAccess } from "@/lib/groups/data";
import { checkDesiredHours, validateAvailability } from "@/lib/domain/validation";
import { type WindowState } from "@/lib/domain/window";
import { countCloseClaims, loadCloseRequirement } from "@/lib/closes/data";
import { closeStepApplies } from "@/lib/domain/close-claims";
import {
  flowStatus,
  reachableStepKeys,
  wizardSteps,
  type FlowInputs,
  type FlowStatus,
  type WizardStep,
  type WizardStepKey,
} from "./steps";
import { isReturningStudent } from "./returner";
import { getTerm } from "@/lib/terms/term-id";
import type { SystemMessageTone } from "@/lib/domain/system-message";
import { submissionOf } from "@/lib/terms/scope";

export type FlowAccess =
  | { kind: "no-group" }
  | {
      kind: "windowed";
      state: WindowState;
      opensAt: Date | null;
      closesAt: Date | null;
      canEdit: boolean;
      /** Editing blocked because the student already submitted (group locks it). */
      lockedAfterSubmit: boolean;
      /** The travel cutoff while travel alone stays open past the close, else null. */
      travelOpenUntil: Date | null;
      /** The group's message for its members, shown on /me. Null when it has none. */
      message: { text: string; tone: SystemMessageTone } | null;
    };

export type FlowState =
  | { onRoster: false }
  | {
      onRoster: true;
      displayName: string;
      positionId: string | null;
      positionName: string | null;
      international: boolean;
      /** Hired before the current cycle (`flow/returner.ts`); not currently rendered anywhere. */
      returning: boolean;
      access: FlowAccess;
      status: FlowStatus;
      /** SL close picking (§18a): whether it applies and how many claims are held. */
      closes: CloseStepState;
    };

type LoadedForm = NonNullable<Awaited<ReturnType<typeof loadStudentForm>>>;

/** The submission columns the wizard reads but the availability form loader doesn't. */
interface SubmissionProgress {
  courseScheduleFileId: string | null;
  confirmedAt: Date | null;
}

/** SL close-step state (§18a). */
export interface CloseStepState {
  /** The step applies to this student. */
  required: boolean;
  /** Claims held. */
  count: number;
  /** How many they owe; 0 when the step does not apply. */
  needed: number;
}

/** Derive the wizard inputs from a loaded form, the submission progress, and closes state. */
function computeFlowInputs(
  form: LoadedForm,
  progress: SubmissionProgress,
  closes: CloseStepState,
): FlowInputs {
  let availabilityComplete = false;
  if (
    form.position &&
    form.submission &&
    checkDesiredHours(form.submission.desiredHours, form.position).passed
  ) {
    availabilityComplete = validateAvailability(form.selection, form.position, form.blocks, {
      everyWeekendOptIn: form.submission.everyWeekendOptIn,
    }).canSubmit;
  }
  return {
    submitted: form.submission?.status === "submitted",
    hasConfirmed: progress.confirmedAt !== null,
    hasCourseSchedule: Boolean(progress.courseScheduleFileId),
    availabilityComplete,
    closesRequired: closes.required,
    closeClaimCount: closes.count,
    closeClaimsNeeded: closes.needed,
  };
}

async function loadSubmissionProgress(email: string, termId: string): Promise<SubmissionProgress> {
  const [sub] = await getDb()
    .select({
      courseScheduleFileId: submissions.courseScheduleFileId,
      confirmedAt: submissions.confirmedAt,
    })
    .from(submissions)
    .where(submissionOf(email, termId))
    .limit(1);
  return {
    courseScheduleFileId: sub?.courseScheduleFileId ?? null,
    confirmedAt: sub?.confirmedAt ?? null,
  };
}

/** Does the closes step apply, how many claims are held, and how many are owed. */
async function loadCloses(
  positionId: string | null,
  email: string,
  termId: string,
): Promise<CloseStepState> {
  const requirement = await loadCloseRequirement(email, positionId, termId);
  if (!requirement || !closeStepApplies(requirement.required)) {
    return { required: false, count: 0, needed: 0 };
  }
  return {
    required: true,
    count: await countCloseClaims(email, termId),
    needed: requirement.required,
  };
}

export async function loadFlowState(email: string, termId: string): Promise<FlowState> {
  const form = await loadStudentForm(email, termId);
  if (!form) return { onRoster: false };

  const accessRaw = await resolveStudentAccess(email, termId);
  const access: FlowAccess =
    accessRaw.access === "no-group"
      ? { kind: "no-group" }
      : {
          kind: "windowed",
          state: accessRaw.state,
          opensAt: accessRaw.opensAt,
          closesAt: accessRaw.closesAt,
          canEdit: accessRaw.canEdit,
          lockedAfterSubmit: accessRaw.lockedAfterSubmit,
          travelOpenUntil: accessRaw.travelOpenUntil,
          message: accessRaw.message,
        };

  const closes = await loadCloses(form.student.positionId, email, termId);
  const inputs = computeFlowInputs(form, await loadSubmissionProgress(email, termId), closes);

  return {
    onRoster: true,
    displayName: form.student.displayName,
    positionId: form.student.positionId,
    positionName: form.position?.name ?? null,
    international: form.student.international,
    returning: isReturningStudent(
      form.student.hiredOn,
      (await getTerm(getDb(), termId)).newHireCutoff,
    ),
    access,
    status: flowStatus(inputs),
    closes,
  };
}

export interface WizardNav {
  /** The data steps this student walks (SLs get the closes step, §18a). */
  steps: WizardStep[];
  /** Which of those steps the step indicator may link to right now. */
  reachable: WizardStepKey[];
}

/**
 * The step indicator's state (PLAN §4): the student's step list plus the
 * forward gate, mirroring the per-step "Next" gates. Off-roster/no-form
 * students see the base steps with only the first reachable.
 */
export async function loadWizardNav(email: string, termId: string): Promise<WizardNav> {
  const form = await loadStudentForm(email, termId);
  if (!form) return { steps: wizardSteps(false), reachable: ["course-schedule"] };
  const closes = await loadCloses(form.student.positionId, email, termId);
  const inputs = computeFlowInputs(form, await loadSubmissionProgress(email, termId), closes);
  return { steps: wizardSteps(closes.required), reachable: reachableStepKeys(inputs) };
}
