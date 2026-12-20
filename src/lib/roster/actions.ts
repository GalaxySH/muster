"use server";

/**
 * Admin roster-import action (PLAN.md §4.2): upload the roster tracker from
 * /admin/roster instead of running the CLI on the box. Admin-gated; the file
 * is validated, read into memory, and handed to the same importRoster
 * orchestrator the CLI uses (idempotent upsert; being listed in the sheet is
 * what puts someone on the roster). The file bytes are never written to disk.
 */
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { requireAdminIn } from "@/lib/auth/require-admin";
import { validateRosterUpload } from "./upload-validation";
import { RosterClosesPrompt, RosterFormatError, RosterGuardError } from "./parse";
import { importRoster, type ImportSummary } from "./import";
import { currentTermId } from "@/lib/terms/working";

/** The refused-import detail the panel needs to offer the override. */
export interface RosterGuardBlock {
  absent: string[];
  limit: number;
  rosterCount: number;
}

export interface RosterImportResult {
  ok: boolean;
  error?: string;
  summary?: ImportSummary;
  /** Set when the absence guard refused the import; nothing was written. */
  guard?: RosterGuardBlock;
  /**
   * Set when undated leavers hold closes from today on and the admin must say
   * whether to free them; nothing was written.
   */
  closesPrompt?: { email: string; date: string }[];
}

export async function importRosterFromUpload(formData: FormData): Promise<RosterImportResult> {
  // The page names the semester it is showing, so a tab left on another one
  // cannot import into the wrong roster.
  const termId = String(formData.get("termId") ?? "");
  const gate = await requireAdminIn(termId);
  if (!gate.ok) return { ok: false, error: gate.error };

  const file = formData.get("file");
  if (!(file instanceof File)) return { ok: false, error: "No file was provided." };
  const check = validateRosterUpload({ name: file.name, type: file.type, size: file.size });
  if (!check.ok) return { ok: false, error: check.error ?? "Invalid file." };

  const sheetName = String(formData.get("sheetName") ?? "").trim();
  const allowMassDeactivation = formData.get("allowMassDeactivation") === "1";
  const closesAnswer = formData.get("releaseUndatedCloses");
  const releaseUndatedCloses = closesAnswer === null ? undefined : closesAnswer === "1";

  const workbook = Buffer.from(await file.arrayBuffer());
  try {
    const summary = await importRoster({
      db: getDb(),
      termId,
      updatePeople: termId === (await currentTermId()),
      workbook,
      importedBy: gate.email,
      sheetName: sheetName || undefined,
      allowMassDeactivation,
      releaseUndatedCloses,
    });
    // The roster feeds every active-student surface; refresh them all.
    revalidatePath("/admin/roster");
    revalidatePath("/admin/responses");
    revalidatePath("/admin/non-responses");
    if (summary.placedInDefaultGroup.length > 0) {
      revalidatePath("/admin/groups");
      revalidatePath("/availability");
    }
    if (summary.closesReleased.length > 0) {
      revalidatePath("/admin/closes");
      revalidatePath("/closes");
    }
    return { ok: true, summary };
  } catch (e) {
    // Not a failure: the panel asks the admin and re-sends the same file.
    if (e instanceof RosterClosesPrompt) return { ok: false, closesPrompt: e.claims };
    console.error("Roster import failed:", e);
    // The guard refused the whole import: hand back the detail so the panel can
    // list who would go and offer the override.
    if (e instanceof RosterGuardError) {
      return {
        ok: false,
        error: e.message,
        guard: { absent: e.absent, limit: e.limit, rosterCount: e.rosterCount },
      };
    }
    // Format problems name the sheet or the missing column, so they're worth
    // showing verbatim; anything else gets a generic line.
    const message =
      e instanceof RosterFormatError
        ? e.message
        : "Could not read the file. Make sure it's the roster tracker (.xlsx or .csv) and try again.";
    return { ok: false, error: message };
  }
}
