import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const requireAdmin = vi.fn();
vi.mock("@/lib/auth/require-admin", () => ({ requireAdmin: () => requireAdmin() }));
const setSetting = vi.fn<(key: string, value: string) => Promise<void>>(async () => {});
const deleteSetting = vi.fn<(key: string) => Promise<void>>(async () => {});
vi.mock("@/lib/settings", () => ({
  SETTING_WELCOME_TEXT: "welcome_text",
  setSetting: (k: string, v: string) => setSetting(k, v),
  deleteSetting: (k: string) => deleteSetting(k),
}));

const { saveWelcomeText, resetWelcomeText } = await import("./welcome-actions");

beforeEach(() => {
  vi.clearAllMocks();
  requireAdmin.mockResolvedValue({ ok: true, email: "admin@wisc.edu" });
});

describe("saveWelcomeText", () => {
  it("stores the sanitized text and hands it back", async () => {
    const res = await saveWelcomeText('Hi <b onclick="x">all</b>\n\n<script>alert(1)</script>Q&A');
    expect(res).toEqual({ ok: true, text: "Hi <b>all</b>\n\nQ&A" });
    expect(setSetting).toHaveBeenCalledWith("welcome_text", "Hi <b>all</b>\n\nQ&A");
  });

  it("refuses a non-admin and writes nothing", async () => {
    requireAdmin.mockResolvedValue({ ok: false, error: "Admins only." });
    expect(await saveWelcomeText("Hi")).toEqual({ ok: false, error: "Admins only." });
    expect(setSetting).not.toHaveBeenCalled();
  });

  it("refuses text with nothing left to show", async () => {
    const res = await saveWelcomeText("<script>alert(1)</script>");
    expect(res.ok).toBe(false);
    expect(setSetting).not.toHaveBeenCalled();
  });
});

describe("resetWelcomeText", () => {
  it("removes the stored text", async () => {
    expect(await resetWelcomeText()).toEqual({ ok: true });
    expect(deleteSetting).toHaveBeenCalledWith("welcome_text");
  });

  it("refuses a non-admin", async () => {
    requireAdmin.mockResolvedValue({ ok: false, error: "You are not signed in." });
    expect((await resetWelcomeText()).ok).toBe(false);
    expect(deleteSetting).not.toHaveBeenCalled();
  });
});
