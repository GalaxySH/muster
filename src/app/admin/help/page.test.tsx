// @vitest-environment jsdom
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect ${to}`);
  }),
}));
vi.mock("@/lib/auth/session", () => ({
  getAppSession: vi.fn(async () => ({
    email: "me@wisc.edu",
    name: null,
    isAdmin: true,
    method: "google" as const,
  })),
}));
// The shell reads the session, theme and semesters; only the page body is under test.
vi.mock("@/components/admin/AdminPage", () => ({
  AdminPage: ({ title, children }: { title: string; children: React.ReactNode }) => (
    <div>
      <h1>{title}</h1>
      {children}
    </div>
  ),
}));

import AdminHelpPage, { metadata } from "./page";
import { getAppSession } from "@/lib/auth/session";

const ADMIN_APP = join(__dirname, "..");

describe("the help page", () => {
  it("is titled Help", () => {
    expect(metadata.title).toBe("Help");
  });

  it("sends a student to their own home", async () => {
    vi.mocked(getAppSession).mockResolvedValueOnce({
      email: "s@wisc.edu",
      name: null,
      isAdmin: false,
      method: "google",
    });
    await expect(AdminHelpPage()).rejects.toThrow("redirect /me");
  });

  it("links every contents entry to a section on the page", async () => {
    const { container } = render(await AdminHelpPage());
    const toc = screen.getByRole("navigation", { name: "On this page" });
    const anchors = [...toc.querySelectorAll("a")].map((a) => a.getAttribute("href")!);
    expect(anchors.length).toBeGreaterThan(10);
    for (const href of anchors) {
      expect(href.startsWith("#")).toBe(true);
      expect(container.querySelector(href)).not.toBeNull();
    }
  });

  it("links only to admin pages that exist", async () => {
    const { container } = render(await AdminHelpPage());
    const pages = [...container.querySelectorAll("a")]
      .map((a) => a.getAttribute("href")!)
      .filter((h) => h.startsWith("/"))
      .map((h) => h.split("?")[0]!);
    expect(pages.length).toBeGreaterThan(10);
    for (const path of new Set(pages)) {
      const dir = path.replace(/^\/admin\/?/, "");
      expect(existsSync(join(ADMIN_APP, dir, "page.tsx")), path).toBe(true);
    }
  });
});
