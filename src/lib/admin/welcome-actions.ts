"use server";

/**
 * The welcome screen's text (`/`), edited on the Semester page. One site-wide
 * value, so the gate is `requireAdmin`, not a semester gate.
 */
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth/require-admin";
import { sanitizeWelcomeText, validateWelcomeText } from "@/lib/domain/welcome-text";
import { deleteSetting, setSetting, SETTING_WELCOME_TEXT } from "@/lib/settings";
import type { AdminActionResult } from "./actions";

export interface WelcomeTextResult extends AdminActionResult {
  /** The text as stored, after sanitizing, for the editor to show. */
  text?: string;
}

/** Save the welcome text, stripped down to the allowed formatting. */
export async function saveWelcomeText(text: string): Promise<WelcomeTextResult> {
  const gate = await requireAdmin();
  if (!gate.ok) return { ok: false, error: gate.error };

  const clean = sanitizeWelcomeText(String(text ?? ""));
  const error = validateWelcomeText(clean);
  if (error) return { ok: false, error };

  await setSetting(SETTING_WELCOME_TEXT, clean);
  revalidatePath("/");
  revalidatePath("/admin/terms");
  return { ok: true, text: clean };
}

/** Put the built-in welcome text back. */
export async function resetWelcomeText(): Promise<AdminActionResult> {
  const gate = await requireAdmin();
  if (!gate.ok) return { ok: false, error: gate.error };

  await deleteSetting(SETTING_WELCOME_TEXT);
  revalidatePath("/");
  revalidatePath("/admin/terms");
  return { ok: true };
}
