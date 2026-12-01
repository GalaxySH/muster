// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

let pathname = "/admin";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

import { AdminNav } from "./AdminNav";

const rail = () => screen.getByRole("navigation", { name: "Admin sections" });

describe("AdminNav", () => {
  beforeEach(() => {
    pathname = "/admin";
  });

  it("links to the help page from the rail's foot", () => {
    render(<AdminNav />);
    const help = within(rail()).getByRole("link", { name: "Help" });
    expect(help.getAttribute("href")).toBe("/admin/help");
    expect(help.closest(".ms-rail-foot")).not.toBeNull();
    expect(help.getAttribute("aria-current")).toBeNull();
  });

  it("marks Help as the current page there, not Overview", () => {
    pathname = "/admin/help";
    render(<AdminNav />);
    expect(screen.getByRole("link", { name: "Help" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Overview" }).getAttribute("aria-current")).toBeNull();
  });

  it("keeps the help link's name when folded to icons", () => {
    render(<AdminNav icons />);
    expect(within(rail()).getByRole("link", { name: "Help" })).toBeTruthy();
  });

  it("holds the semester picker in the drawer", async () => {
    render(
      <AdminNav
        term={{
          terms: [
            { id: "spring", name: "Spring 2027" },
            { id: "fall", name: "Fall 2026" },
          ],
          workingId: "spring",
        }}
      />,
    );
    const picker = within(rail()).getByRole("combobox", { name: "Semester" });
    expect(picker.closest(".ms-rail-term")).not.toBeNull();
    expect((picker as HTMLSelectElement).value).toBe("spring");

    // It is reachable once the Menu button opens the drawer.
    await userEvent.setup().click(screen.getByRole("button", { name: "Menu" }));
    expect(rail().className).toContain("ms-rail--open");
    expect(within(rail()).getByRole("combobox", { name: "Semester" })).toBe(picker);
  });

  it("shows only the name while there is one semester", () => {
    render(
      <AdminNav term={{ terms: [{ id: "spring", name: "Spring 2027" }], workingId: "spring" }} />,
    );
    expect(within(rail()).getByText("Spring 2027")).toBeTruthy();
    expect(within(rail()).queryByRole("combobox")).toBeNull();
  });

  it("has no picker when it is given no semesters", () => {
    const { container } = render(<AdminNav />);
    expect(container.querySelector(".ms-rail-term")).toBeNull();
  });
});
