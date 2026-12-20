import { describe, expect, it } from "vitest";
import { getTableName, type SQL, type Table } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import {
  assignMembers,
  canJoinGroup,
  inGroup,
  inNoGroup,
  inTestGroup,
  placeNewMembers,
  unassignMembers,
} from "./membership";

const render = (clause: SQL | undefined) => new MySqlDialect().sqlToQuery(clause!);
const nameOf = (table: unknown) => getTableName(table as Table);

/** Records every write, in order, with the values it carried. */
function fakeDb() {
  const writes: { op: string; table: string; values?: unknown; set?: unknown }[] = [];
  const db = {
    insert: (t: unknown) => ({
      values: (values: unknown) => ({
        onDuplicateKeyUpdate: async ({ set }: { set: unknown }) => {
          writes.push({ op: "upsert", table: nameOf(t), values, set });
        },
      }),
    }),
    update: (t: unknown) => ({
      set: (set: unknown) => ({
        where: async () => {
          writes.push({ op: "update", table: nameOf(t), set });
        },
      }),
    }),
  };
  return { db: db as never, writes };
}

describe("canJoinGroup", () => {
  it("keeps test accounts in the test-accounts group and real students out of it", () => {
    expect(canJoinGroup("tester@test.muster.invalid", "test")).toBe(true);
    expect(canJoinGroup("tester@test.muster.invalid", "default")).toBe(false);
    expect(canJoinGroup("tester@test.muster.invalid", null)).toBe(false);
    expect(canJoinGroup("bucky@wisc.edu", "test")).toBe(false);
    expect(canJoinGroup("bucky@wisc.edu", "default")).toBe(true);
    expect(canJoinGroup("bucky@wisc.edu", null)).toBe(true);
  });
});

describe("membership predicates", () => {
  // Found by the group's kind, never its id: each term has its own test group.
  it("finds test accounts by the group's kind, inside the term", () => {
    const q = render(inTestGroup("2026-fall"));
    expect(q.sql).toContain("`term_members`.`term_id` = ?");
    expect(q.sql).toContain("`groups`.`kind` = 'test'");
    expect(q.params).toEqual(["2026-fall"]);
  });

  it("treats a row with no group the same as no row", () => {
    const q = render(inNoGroup("2026-fall"));
    expect(q.sql).toMatch(/^not exists/);
    expect(q.sql).toContain("`term_members`.`group_id` is not null");
  });

  it("matches members of one group", () => {
    expect(render(inGroup("g1")).params).toEqual(["g1"]);
  });
});

describe("assignMembers", () => {
  it("writes the membership row", async () => {
    const { db, writes } = fakeDb();
    await assignMembers(db, "2026-fall", ["a@wisc.edu", "b@wisc.edu"], "g1", false);
    expect(writes).toEqual([
      {
        op: "upsert",
        table: "term_members",
        values: [
          { termId: "2026-fall", studentEmail: "a@wisc.edu", groupId: "g1", assignedAuto: false },
          { termId: "2026-fall", studentEmail: "b@wisc.edu", groupId: "g1", assignedAuto: false },
        ],
        set: { groupId: "g1", assignedAuto: false },
      },
    ]);
  });

  it("marks a sweep's assignment as automatic", async () => {
    const { db, writes } = fakeDb();
    await assignMembers(db, "2026-fall", ["a@wisc.edu"], "g1", true);
    expect(writes[0]?.set).toEqual({ groupId: "g1", assignedAuto: true });
  });

  it("writes nothing for an empty list", async () => {
    const { db, writes } = fakeDb();
    await assignMembers(db, "2026-fall", [], "g1", false);
    expect(writes).toEqual([]);
  });
});

describe("unassignMembers", () => {
  // The row stays with a null group, so the sticky marker survives and the
  // sweep does not put a removed student straight back.
  it("clears the group and leaves the auto marker alone", async () => {
    const { db, writes } = fakeDb();
    await unassignMembers(db, "2026-fall", ["a@wisc.edu"]);
    expect(writes).toEqual([{ op: "update", table: "term_members", set: { groupId: null } }]);
  });
});

describe("placeNewMembers", () => {
  /**
   * Answers each select by the table it reads: the current-term pointer
   * (app_settings joined to terms), the toggle (app_settings) and the default
   * group (groups), in the order placeNewMembers asks.
   */
  function placingDb(opts: {
    currentTerm: string;
    toggle: string | null;
    defaultGroup: { id: string; kind: string } | null;
  }) {
    const { db, writes } = fakeDb();
    const answers = [
      [{ id: opts.currentTerm }],
      opts.toggle === null ? [] : [{ value: opts.toggle }],
      opts.defaultGroup ? [opts.defaultGroup] : [],
    ];
    const reads: string[] = [];
    const select = () => {
      const chain = {
        from: (t: unknown) => {
          reads.push(nameOf(t));
          return chain;
        },
        innerJoin: () => chain,
        where: () => chain,
        limit: async () => answers.shift() ?? [],
      };
      return chain;
    };
    return { db: Object.assign(db as object, { select }) as never, writes, reads };
  }

  const on = {
    currentTerm: "spring-2027",
    toggle: "1",
    defaultGroup: { id: "g1", kind: "default" },
  };

  it("puts new people in the current term's default group, marked automatic", async () => {
    const { db, writes } = placingDb(on);
    const placed = await placeNewMembers(db, "spring-2027", [
      "a@wisc.edu",
      "a@wisc.edu",
      "b@wisc.edu",
    ]);
    expect(placed).toEqual(["a@wisc.edu", "b@wisc.edu"]);
    expect(writes).toEqual([
      {
        op: "upsert",
        table: "term_members",
        values: [
          { termId: "spring-2027", studentEmail: "a@wisc.edu", groupId: "g1", assignedAuto: true },
          { termId: "spring-2027", studentEmail: "b@wisc.edu", groupId: "g1", assignedAuto: true },
        ],
        set: { groupId: "g1", assignedAuto: true },
      },
    ]);
  });

  it("places nobody when the import is into a term that is not current", async () => {
    const { db, writes, reads } = placingDb(on);
    expect(await placeNewMembers(db, "2026-fall", ["a@wisc.edu"])).toEqual([]);
    expect(writes).toEqual([]);
    // It stops at the pointer: no other term's settings or groups are read.
    expect(reads).toEqual(["app_settings"]);
  });

  it("places nobody when the toggle is off or was never set", async () => {
    for (const toggle of ["0", null]) {
      const { db, writes } = placingDb({ ...on, toggle });
      expect(await placeNewMembers(db, "spring-2027", ["a@wisc.edu"])).toEqual([]);
      expect(writes).toEqual([]);
    }
  });

  it("places nobody when the term has no default group", async () => {
    const { db, writes } = placingDb({ ...on, defaultGroup: null });
    expect(await placeNewMembers(db, "spring-2027", ["a@wisc.edu"])).toEqual([]);
    expect(writes).toEqual([]);
  });

  it("never puts a test account in the default group", async () => {
    const { db } = placingDb(on);
    const placed = await placeNewMembers(db, "spring-2027", [
      "tester@test.muster.invalid",
      "a@wisc.edu",
    ]);
    expect(placed).toEqual(["a@wisc.edu"]);
  });

  it("reads nothing for an empty list", async () => {
    const { db, reads } = placingDb(on);
    expect(await placeNewMembers(db, "spring-2027", [])).toEqual([]);
    expect(reads).toEqual([]);
  });
});
