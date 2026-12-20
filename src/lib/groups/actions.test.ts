import { beforeEach, describe, expect, it, vi } from "vitest";

// actions.ts is a server-action module: the admin gate, the DB handle, the
// settings row and the membership writes are all I/O. Stub them so the two
// whole-term actions can be exercised in node.
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ getAppSession: vi.fn() }));
vi.mock("@/lib/auth/require-admin", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/auth/require-admin")>();
  const requireAdmin = vi.fn();
  // The admin check is stubbed, the semester check is the real one, against
  // the "test-term" vitest.setup.ts answers as the working term.
  const requireAdminIn = async (termId: string) => {
    const gate = await requireAdmin();
    if (!gate.ok || (await real.isWorkingTerm(termId))) return gate;
    return { ok: false, error: real.STALE_TERM_MESSAGE };
  };
  return { ...real, requireAdmin, requireAdminIn };
});
vi.mock("@/lib/settings", () => ({
  setSetting: vi.fn(),
}));
vi.mock("./data", () => ({
  getDefaultAutoAssignEnabled: vi.fn(),
  getDefaultGroup: vi.fn(),
  listStudentsForPicker: vi.fn(),
}));
// The writes are stubbed; canJoinGroup is the real, pure rule.
vi.mock("./membership", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./membership")>()),
  assignMembers: vi.fn(),
  listUnsweptEmails: vi.fn(),
  unassignMembers: vi.fn(),
}));

import { getTableName, type Table } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { setSetting } from "@/lib/settings";
import { currentTermId } from "@/lib/terms/working";
import { requireAdmin, STALE_TERM_MESSAGE } from "@/lib/auth/require-admin";
import { getDefaultAutoAssignEnabled, getDefaultGroup } from "./data";
import { assignMembers, listUnsweptEmails, unassignMembers } from "./membership";
import {
  assignByPaste,
  assignStudents,
  createGroup,
  runDefaultAssignmentSweep,
  setDefaultAutoAssign,
  setGroupMessage,
  unassignStudents,
} from "./actions";

const TESTER = "tester@test.muster.invalid";

/** Stand-in for the drizzle handle: logs each insert and the values it carried. */
function useDb() {
  const inserted: { table: string; values: unknown }[] = [];
  const db = {
    insert: (t: unknown) => ({
      values: async (values: unknown) => {
        inserted.push({ table: getTableName(t as Table), values });
      },
    }),
  };
  vi.mocked(getDb).mockReturnValue(db as unknown as ReturnType<typeof getDb>);
  return inserted;
}

/**
 * Stand-in for the reads before a move: the target group (with its kind) and
 * the students that exist, which is everyone asked for.
 */
function useGroupDb(group: { id: string; kind: "default" | "test" | null }) {
  let asked: string[] = [];
  const db = {
    select: () => ({
      from: (t: unknown) => ({
        where: () => {
          const rows =
            getTableName(t as Table) === "groups" ? [group] : asked.map((email) => ({ email }));
          return Object.assign(Promise.resolve(rows), { limit: async () => rows });
        },
      }),
    }),
  };
  vi.mocked(getDb).mockReturnValue(db as unknown as ReturnType<typeof getDb>);
  return (emails: string[]) => {
    asked = emails;
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireAdmin).mockResolvedValue({ ok: true, email: "boss@wisc.edu" });
  vi.mocked(getDefaultAutoAssignEnabled).mockResolvedValue(true);
  vi.mocked(getDefaultGroup).mockResolvedValue({ id: "g1" } as never);
  vi.mocked(listUnsweptEmails).mockResolvedValue(["a@wisc.edu", "b@wisc.edu"]);
});

describe("createGroup", () => {
  it("refuses a page rendered for another semester without touching the database", async () => {
    expect(await createGroup("2026-fall", "Late hires")).toEqual({
      ok: false,
      error: STALE_TERM_MESSAGE,
    });
    expect(getDb).not.toHaveBeenCalled();
  });

  it("creates the group in the page's own semester", async () => {
    const inserted = useDb();
    expect(await createGroup("test-term", " Late hires ")).toEqual({ ok: true });
    expect(inserted).toEqual([
      {
        table: "groups",
        values: expect.objectContaining({ termId: "test-term", name: "Late hires" }),
      },
    ]);
  });
});

describe("setGroupMessage", () => {
  /** Stand-in for the drizzle handle: logs what each update set. */
  function useUpdates() {
    const sets: unknown[] = [];
    const db = {
      update: () => ({
        set: (values: unknown) => {
          sets.push(values);
          return { where: async () => undefined };
        },
      }),
    };
    vi.mocked(getDb).mockReturnValue(db as unknown as ReturnType<typeof getDb>);
    return sets;
  }

  it("saves the trimmed text and its color", async () => {
    const sets = useUpdates();
    expect(await setGroupMessage("g1", "  Training is Friday.\n", "warning")).toEqual({ ok: true });
    expect(sets).toEqual([{ message: "Training is Friday.", messageTone: "warning" }]);
  });

  it("saves empty text, which turns the message off", async () => {
    const sets = useUpdates();
    expect(await setGroupMessage("g1", "   ", "info")).toEqual({ ok: true });
    expect(sets).toEqual([{ message: "", messageTone: "info" }]);
  });

  it("refuses long text and an unknown color without writing", async () => {
    const sets = useUpdates();
    expect((await setGroupMessage("g1", "x".repeat(1001), "info")).error).toMatch(/under 1000/);
    expect((await setGroupMessage("g1", "Hi", "purple")).error).toMatch(/color/);
    expect(sets).toEqual([]);
  });

  it("is admin only", async () => {
    const sets = useUpdates();
    vi.mocked(requireAdmin).mockResolvedValue({ ok: false, error: "Admins only." });
    expect((await setGroupMessage("g1", "Hi", "info")).ok).toBe(false);
    expect(sets).toEqual([]);
  });
});

describe("setDefaultAutoAssign", () => {
  it("saves the toggle from the current semester", async () => {
    expect(await setDefaultAutoAssign(true, "test-term")).toEqual({ ok: true });
    expect(setSetting).toHaveBeenCalledWith("default_group_auto_assign", "1");
  });

  // New students are only auto-assigned in the current term, so the toggle is
  // not changed from another one (the page locks it there too).
  it("refuses while another semester is selected", async () => {
    vi.mocked(currentTermId).mockResolvedValueOnce("spring-2027");
    const res = await setDefaultAutoAssign(false, "test-term");
    expect(res.ok).toBe(false);
    expect(setSetting).not.toHaveBeenCalled();
  });

  it("refuses a page rendered for another semester", async () => {
    expect(await setDefaultAutoAssign(true, "2026-fall")).toEqual({
      ok: false,
      error: STALE_TERM_MESSAGE,
    });
    expect(setSetting).not.toHaveBeenCalled();
  });
});

describe("runDefaultAssignmentSweep", () => {
  it("refuses a page rendered for another semester and assigns nobody", async () => {
    expect(await runDefaultAssignmentSweep("2026-fall")).toEqual({
      ok: false,
      error: STALE_TERM_MESSAGE,
      enabled: false,
      swept: 0,
    });
    expect(listUnsweptEmails).not.toHaveBeenCalled();
    expect(assignMembers).not.toHaveBeenCalled();
  });

  it("sweeps the page's own semester", async () => {
    useDb();
    expect(await runDefaultAssignmentSweep("test-term")).toEqual({
      ok: true,
      enabled: true,
      swept: 2,
    });
    expect(listUnsweptEmails).toHaveBeenCalledWith(expect.anything(), "test-term");
    expect(assignMembers).toHaveBeenCalledWith(
      expect.anything(),
      "test-term",
      ["a@wisc.edu", "b@wisc.edu"],
      "g1",
      true,
    );
  });
});

describe("test accounts stay in the test-accounts group", () => {
  it("quietly skips test accounts moved to another group", async () => {
    useGroupDb({ id: "g1", kind: "default" })(["a@wisc.edu", TESTER]);
    expect(await assignStudents(["a@wisc.edu", TESTER], "g1")).toEqual({ ok: true });
    expect(assignMembers).toHaveBeenCalledWith(
      expect.anything(),
      "test-term",
      ["a@wisc.edu"],
      "g1",
      false,
    );
  });

  it("refuses a move of only test accounts without writing", async () => {
    useGroupDb({ id: "g1", kind: null })([TESTER]);
    expect(await assignStudents([TESTER], "g1")).toEqual({
      ok: false,
      error: "Test accounts stay in the test-accounts group.",
    });
    expect(assignMembers).not.toHaveBeenCalled();
  });

  it("never puts a real student in the test-accounts group", async () => {
    useGroupDb({ id: "tg", kind: "test" })(["a@wisc.edu"]);
    expect(await assignStudents(["a@wisc.edu"], "tg")).toEqual({
      ok: false,
      error: "Only test accounts can go in the test-accounts group.",
    });
    expect(assignMembers).not.toHaveBeenCalled();
  });

  it("still lets a test account into its own group", async () => {
    useGroupDb({ id: "tg", kind: "test" })([TESTER]);
    expect(await assignStudents([TESTER], "tg")).toEqual({ ok: true });
    expect(assignMembers).toHaveBeenCalledWith(
      expect.anything(),
      "test-term",
      [TESTER],
      "tg",
      false,
    );
  });

  it("refuses a pasted list for the test-accounts group", async () => {
    useGroupDb({ id: "tg", kind: "test" })(["a@wisc.edu"]);
    const res = await assignByPaste("a@wisc.edu", "tg");
    expect(res).toMatchObject({
      ok: false,
      error: "Only test accounts can go in the test-accounts group.",
      assigned: 0,
    });
    expect(assignMembers).not.toHaveBeenCalled();
  });

  it("quietly skips test accounts taken out of their group", async () => {
    useGroupDb({ id: "g1", kind: "default" });
    expect(await unassignStudents(["a@wisc.edu", TESTER], "test-term")).toEqual({ ok: true });
    expect(unassignMembers).toHaveBeenCalledWith(expect.anything(), "test-term", ["a@wisc.edu"]);
  });

  it("refuses to take only test accounts out without writing", async () => {
    expect(await unassignStudents([TESTER], "test-term")).toEqual({
      ok: false,
      error: "Test accounts stay in the test-accounts group.",
    });
    expect(unassignMembers).not.toHaveBeenCalled();
  });

  it("never sweeps a test account into the default group", async () => {
    useDb();
    vi.mocked(listUnsweptEmails).mockResolvedValue(["a@wisc.edu", TESTER]);
    vi.mocked(getDefaultGroup).mockResolvedValue({ id: "g1", kind: "default" } as never);
    expect(await runDefaultAssignmentSweep("test-term")).toMatchObject({ ok: true, swept: 1 });
    expect(assignMembers).toHaveBeenCalledWith(
      expect.anything(),
      "test-term",
      ["a@wisc.edu"],
      "g1",
      true,
    );
  });
});
