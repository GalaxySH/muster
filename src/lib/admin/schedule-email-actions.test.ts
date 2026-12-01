import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SCHEDULE_EMAIL, type ScheduleEmailConfig } from "@/lib/email/schedule-email";

// Every collaborator is I/O, so they're stubbed: sendEmail never runs for real.
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/env", () => ({
  env: { EMAIL_FROM: "GDEC Scheduling <no-reply@re.hauge.rocks>" },
}));
const requireAdmin = vi.fn();
vi.mock("@/lib/auth/require-admin", () => ({
  requireAdmin: () => requireAdmin(),
  // The semester check has its own test; here it is the same gate.
  requireAdminIn: async (termId: string) => {
    const gate = await requireAdmin();
    return gate.ok ? { ...gate, termId } : gate;
  },
}));
const sendEmail = vi.fn();
vi.mock("@/lib/email/resend", () => ({ sendEmail: (m: unknown) => sendEmail(m) }));
const positionOptions = vi.fn<(termId: string) => Promise<{ id: string; name: string }[]>>(
  async () => [{ id: "ca", name: "Culinary Assistant" }],
);
vi.mock("@/lib/positions/data", () => ({
  positionOptions: (t: string) => positionOptions(t),
}));
const loadCurrentRunRow = vi.fn();
vi.mock("@/lib/schedule/data", () => ({
  loadCurrentRunRow: (t: string) => loadCurrentRunRow(t),
}));
// The recipients loader runs for real over a stand-in database: the first
// select is the people, the one with an inner join is the run's shifts.
type Person = {
  email: string;
  displayName: string;
  positionId: string | null;
  sentAt?: Date | null;
};
type Cell = { email: string; day: string; cohort: string; start: number; end: number };
let people: Person[] = [];
let cells: Cell[] = [];
function query() {
  let rows: () => unknown[] = () => people;
  const q = {
    from: () => q,
    leftJoin: () => q,
    innerJoin: () => {
      rows = () => cells;
      return q;
    },
    where: () => q,
    then: (ok: (v: unknown[]) => unknown, err: (e: unknown) => unknown) =>
      Promise.resolve(rows()).then(ok, err),
  };
  return q;
}
vi.mock("@/lib/db", () => ({ getDb: () => ({ select: () => query() }) }));
const getTerm = vi.fn(async (_db: unknown, id: string) => ({ id, name: "Test Term" }));
vi.mock("@/lib/terms/term-id", () => ({
  getTerm: (db: unknown, id: string) => getTerm(db, id),
}));
let config: ScheduleEmailConfig = DEFAULT_SCHEDULE_EMAIL;
let emailEnabled = true;
const setSetting = vi.fn();
vi.mock("@/lib/settings", () => ({
  getEmailSendingEnabled: async () => emailEnabled,
  getScheduleEmailConfig: async () => config,
  setSetting: (k: string, v: string) => setSetting(k, v),
  SETTING_SCHEDULE_EMAIL: "schedule_email",
}));
const updateSubmission = vi.fn();
vi.mock("./update-submission", () => ({
  updateSubmission: (gate: unknown, e: string, patch: unknown) => updateSubmission(gate, e, patch),
}));
const { workingTermId } = await import("@/lib/terms/working");

const {
  loadScheduleEmailDialog,
  sendScheduleEmails,
  sendScheduleEmailTest,
  saveScheduleEmailConfig,
  resetScheduleEmailTemplate,
} = await import("./schedule-email-actions");

const input = {
  startDate: "2026-10-04",
  firstShiftTime: "",
  subject: DEFAULT_SCHEDULE_EMAIL.subject,
  body: DEFAULT_SCHEDULE_EMAIL.body,
  includeCc: true,
  requestId: "3f1c2d9e-aaaa-bbbb-cccc-1234567890ab",
};

const STEFAN = { email: "sfhauge@wisc.edu", displayName: "Stefan Hauge", positionId: "ca" };
const ALEX = { email: "alex@wisc.edu", displayName: "Alex Example", positionId: null };
const TRAINEE = { email: "trainee@test.muster.invalid", displayName: "Trainee", positionId: "ca" };

beforeEach(() => {
  vi.clearAllMocks();
  config = DEFAULT_SCHEDULE_EMAIL;
  emailEnabled = true;
  requireAdmin.mockResolvedValue({ ok: true, email: "sfhauge@wisc.edu" });
  people = [STEFAN];
  cells = [{ email: "sfhauge@wisc.edu", day: "tue", cohort: "weekday", start: 390, end: 600 }];
  loadCurrentRunRow.mockResolvedValue({ id: "run-1" });
  sendEmail.mockImplementation(async (m: { cc: string[] }) => ({ outcome: "sent", cc: m.cc }));
  updateSubmission.mockResolvedValue({ ok: true });
});

const sendOne = (email = "sfhauge@wisc.edu", over: Partial<typeof input> = {}) =>
  sendScheduleEmails([email], { ...input, ...over }, "test-term");

describe("sendScheduleEmails, one student", () => {
  it("sends with the cc, reply-to, sender and a send id from the dialog's, then stamps and marks scheduled", async () => {
    const res = await sendOne("SFHauge@wisc.edu");
    expect(res).toEqual({
      ok: true,
      results: [
        {
          email: "sfhauge@wisc.edu",
          name: "Stefan Hauge",
          status: "sent",
          message: "Sent to sfhauge@wisc.edu, with a copy to gdec_h-o@g-groups.wisc.edu.",
        },
      ],
    });
    const msg = sendEmail.mock.calls[0]![0];
    expect(msg).toMatchObject({
      to: "sfhauge@wisc.edu",
      cc: ["gdec_h-o@g-groups.wisc.edu"],
      replyTo: "gdec_h-o@g-groups.wisc.edu",
      from: "GDEC Scheduling <no-reply@re.hauge.rocks>",
      sendId: `${input.requestId}:sfhauge@wisc.edu`,
    });
    expect(msg.text).toContain("Sunday, October 4");
    expect(msg.text).toContain("as a Culinary Assistant");
    expect(msg.text).toContain("Tuesday: 6:30 AM to 10:00 AM");
    expect(msg.html).toContain(">Tuesday</td>");
    expect(updateSubmission).toHaveBeenCalledWith(
      expect.objectContaining({ ok: true, termId: "test-term" }),
      "sfhauge@wisc.edu",
      { scheduleEmailSentAt: expect.any(Date), scheduled: true },
    );
  });

  // The gate already checked the page's semester is the working one, so every
  // read and the stamp use that id and nothing looks the term up again.
  it("uses the page's semester for every read and the stamp, resolving nothing again", async () => {
    await sendOne();
    expect(workingTermId).not.toHaveBeenCalled();
    expect(positionOptions).toHaveBeenCalledWith("test-term");
    expect(getTerm).toHaveBeenCalledWith(expect.anything(), "test-term");
    expect(loadCurrentRunRow).toHaveBeenCalledWith("test-term");
  });

  it("sends the dialog's edited subject and text with the saved font", async () => {
    config = { ...DEFAULT_SCHEDULE_EMAIL, font: "georgia" };
    await sendOne("sfhauge@wisc.edu", {
      subject: "Schedule for {{ first_name }}",
      body: "Hi {{ first_name }}, one shift is a <b>Dishwasher</b> shift.",
    });
    const msg = sendEmail.mock.calls[0]![0];
    expect(msg.subject).toBe("Schedule for Stefan");
    expect(msg.text).toBe("Hi Stefan, one shift is a Dishwasher shift.");
    expect(msg.html).toContain("<b>Dishwasher</b>");
    expect(msg.html).toContain("Georgia");
  });

  it("refuses an edited template that doesn't render, without sending", async () => {
    const res = await sendOne("sfhauge@wisc.edu", { body: "{{ nope }}" });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/problem/);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("leaves out the cc when unticked but keeps the reply-to", async () => {
    await sendOne("sfhauge@wisc.edu", { includeCc: false });
    expect(sendEmail.mock.calls[0]![0]).toMatchObject({
      cc: [],
      replyTo: "gdec_h-o@g-groups.wisc.edu",
    });
  });

  it("doesn't claim a copy went out when the cc was dropped", async () => {
    sendEmail.mockResolvedValue({ outcome: "sent", cc: [] });
    expect((await sendOne()).results?.[0]).toMatchObject({ message: "Sent to sfhauge@wisc.edu." });
  });

  it("only stamps the sent date when marking scheduled is off", async () => {
    config = { ...DEFAULT_SCHEDULE_EMAIL, marksScheduled: false };
    await sendOne();
    expect(updateSubmission).toHaveBeenCalledWith(
      expect.objectContaining({ termId: "test-term" }),
      "sfhauge@wisc.edu",
      { scheduleEmailSentAt: expect.any(Date) },
    );
  });

  it("says so when the sent date couldn't be saved", async () => {
    updateSubmission.mockResolvedValue({ ok: false, error: "Database is down." });
    expect((await sendOne()).results?.[0]).toMatchObject({
      status: "sent",
      message: expect.stringMatching(/couldn't be saved: Database is down/),
    });
  });

  it("refuses when email sending is off, without sending or stamping", async () => {
    emailEnabled = false;
    const res = await sendOne();
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/turned off/);
    expect(sendEmail).not.toHaveBeenCalled();
    expect(updateSubmission).not.toHaveBeenCalled();
  });

  it("doesn't stamp when sending is turned off between the check and the send", async () => {
    sendEmail.mockResolvedValue({ outcome: "suppressed", cc: [] });
    const res = await sendOne();
    expect(res.results?.[0]).toMatchObject({
      status: "failed",
      reason: expect.stringMatching(/turned off/),
    });
    expect(updateSubmission).not.toHaveBeenCalled();
  });

  it("doesn't stamp when the test guard blocks the message", async () => {
    sendEmail.mockResolvedValue({ outcome: "blocked", cc: [] });
    const res = await sendOne();
    expect(res.results?.[0]).toMatchObject({
      status: "failed",
      reason: expect.stringMatching(/EMAIL_TEST_RECIPIENTS/),
    });
    expect(updateSubmission).not.toHaveBeenCalled();
  });

  it("doesn't stamp or mark scheduled when there's no email service and it was only logged", async () => {
    sendEmail.mockResolvedValue({ outcome: "logged", cc: [] });
    const res = await sendOne();
    expect(res.results?.[0]).toMatchObject({ status: "logged" });
    expect(updateSubmission).not.toHaveBeenCalled();
  });

  it("skips a test account without sending or stamping", async () => {
    people = [TRAINEE];
    const res = await sendOne("trainee@test.muster.invalid");
    expect(res.results).toEqual([
      {
        email: "trainee@test.muster.invalid",
        name: "Trainee",
        status: "skipped",
        reason: expect.stringMatching(/test accounts/i),
      },
    ]);
    expect(sendEmail).not.toHaveBeenCalled();
    expect(updateSubmission).not.toHaveBeenCalled();
  });

  it("skips an address that isn't a known student", async () => {
    people = [];
    const res = await sendOne("nobody@wisc.edu");
    expect(res.results?.[0]).toMatchObject({ status: "skipped", reason: "Not a known student." });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("doesn't stamp when Resend refuses", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    sendEmail.mockRejectedValue(new Error("Resend send failed (422)"));
    expect((await sendOne()).results?.[0]?.status).toBe("failed");
    expect(updateSubmission).not.toHaveBeenCalled();
  });

  it("rejects bad input and non-admins before sending", async () => {
    expect((await sendOne("sfhauge@wisc.edu", { startDate: "" })).ok).toBe(false);
    expect((await sendOne("sfhauge@wisc.edu", { requestId: "x" })).ok).toBe(false);
    requireAdmin.mockResolvedValue({ ok: false, error: "Admins only." });
    expect(await sendOne()).toEqual({ ok: false, error: "Admins only." });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("sendScheduleEmails, a selection", () => {
  const everyone = ["sfhauge@wisc.edu", "trainee@test.muster.invalid", "alex@wisc.edu"];

  it("sends each student their own email, skips test accounts and reports each one", async () => {
    people = [STEFAN, TRAINEE, ALEX];
    const res = await sendScheduleEmails(everyone, input, "test-term");
    expect(res.ok).toBe(true);
    expect(res.results?.map((r) => [r.email, r.status])).toEqual([
      ["trainee@test.muster.invalid", "skipped"],
      ["sfhauge@wisc.edu", "sent"],
      ["alex@wisc.edu", "sent"],
    ]);
    const [toStefan, toAlex] = sendEmail.mock.calls.map(([m]) => m);
    expect(toStefan).toMatchObject({ to: "sfhauge@wisc.edu" });
    expect(toStefan.text).toContain("Tuesday: 6:30 AM");
    // Alex has no position and no shifts in the run.
    expect(toAlex).toMatchObject({ to: "alex@wisc.edu" });
    expect(toAlex.text).toContain("your position");
    expect(toAlex.text).not.toContain("Your shifts");
    // One send id per student, both made from the dialog's.
    expect(toStefan.sendId).not.toBe(toAlex.sendId);
    expect(updateSubmission).toHaveBeenCalledTimes(2);
  });

  it("keeps going after one student fails, and stamps only the real sends", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    people = [STEFAN, ALEX];
    sendEmail.mockImplementation(async (m: { to: string; cc: string[] }) => {
      if (m.to === "sfhauge@wisc.edu") throw new Error("Resend send failed (500)");
      return { outcome: "sent", cc: m.cc };
    });
    const res = await sendScheduleEmails(["sfhauge@wisc.edu", "alex@wisc.edu"], input, "test-term");
    expect(res.results?.map((r) => r.status)).toEqual(["failed", "sent"]);
    expect(updateSubmission).toHaveBeenCalledTimes(1);
    expect(updateSubmission.mock.calls[0]![1]).toBe("alex@wisc.edu");
  });

  it("stamps nobody when there's no email service", async () => {
    people = [STEFAN, ALEX];
    sendEmail.mockResolvedValue({ outcome: "logged", cc: [] });
    const res = await sendScheduleEmails(["sfhauge@wisc.edu", "alex@wisc.edu"], input, "test-term");
    expect(res.results?.map((r) => r.status)).toEqual(["logged", "logged"]);
    expect(updateSubmission).not.toHaveBeenCalled();
  });

  it("sends each student once when the same address is picked twice", async () => {
    await sendScheduleEmails(["sfhauge@wisc.edu", "SFHauge@wisc.edu"], input, "test-term");
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("refuses more than one call should send", async () => {
    const many = Array.from({ length: 26 }, (_, i) => `s${i}@wisc.edu`);
    expect((await sendScheduleEmails(many, input, "test-term")).ok).toBe(false);
    expect((await sendScheduleEmails([], input, "test-term")).ok).toBe(false);
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("loadScheduleEmailDialog", () => {
  it("returns the settings and each picked student's name, position and shifts", async () => {
    people = [STEFAN, TRAINEE];
    const res = await loadScheduleEmailDialog(
      ["sfhauge@wisc.edu", "trainee@test.muster.invalid"],
      "test-term",
    );
    expect(res).toEqual({
      ok: true,
      data: {
        termName: "Test Term",
        template: {
          subject: DEFAULT_SCHEDULE_EMAIL.subject,
          body: DEFAULT_SCHEDULE_EMAIL.body,
          font: DEFAULT_SCHEDULE_EMAIL.font,
        },
        cc: DEFAULT_SCHEDULE_EMAIL.cc,
        from: "GDEC Scheduling <no-reply@re.hauge.rocks>",
        marksScheduled: true,
        emailEnabled: true,
        recipients: [
          {
            studentEmail: "sfhauge@wisc.edu",
            displayName: "Stefan Hauge",
            positionName: "Culinary Assistant",
            shifts: [{ day: "tue", start: 390, end: 600, cohort: "weekday" }],
            sentAt: null,
          },
        ],
        skipped: [
          {
            email: "trainee@test.muster.invalid",
            name: "Trainee",
            reason: expect.stringMatching(/test accounts/i),
          },
        ],
      },
    });
  });

  it("says when each student last got the email", async () => {
    const sentAt = new Date("2026-11-20T15:00:00Z");
    people = [{ ...STEFAN, sentAt }, ALEX];
    const res = await loadScheduleEmailDialog(["sfhauge@wisc.edu", "alex@wisc.edu"], "test-term");
    expect(res.ok && res.data.recipients.map((r) => r.sentAt)).toEqual([sentAt, null]);
  });

  it("gives everyone no shifts before the first run", async () => {
    loadCurrentRunRow.mockResolvedValue(null);
    const res = await loadScheduleEmailDialog(["sfhauge@wisc.edu"], "test-term");
    expect(res.ok && res.data.recipients[0]!.shifts).toEqual([]);
  });

  it("refuses non-admins", async () => {
    requireAdmin.mockResolvedValue({ ok: false, error: "Admins only." });
    expect(await loadScheduleEmailDialog(["sfhauge@wisc.edu"], "test-term")).toEqual({
      ok: false,
      error: "Admins only.",
    });
  });
});

describe("sendScheduleEmailTest", () => {
  it("sends only to the signed-in admin, with no cc", async () => {
    const res = await sendScheduleEmailTest();
    expect(res.ok).toBe(true);
    expect(sendEmail.mock.calls[0]![0]).toMatchObject({ to: "sfhauge@wisc.edu", cc: [] });
    expect(updateSubmission).not.toHaveBeenCalled();
  });

  it("uses a new send id each time, so an unchanged test still goes out", async () => {
    await sendScheduleEmailTest();
    await sendScheduleEmailTest();
    const [first, second] = sendEmail.mock.calls.map(([m]) => (m as { sendId: string }).sendId);
    expect(first).toEqual(expect.any(String));
    expect(second).not.toBe(first);
  });

  it("refuses when email sending is off", async () => {
    emailEnabled = false;
    const res = await sendScheduleEmailTest();
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/turned off/);
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("saveScheduleEmailConfig", () => {
  it("stores a valid config", async () => {
    expect(await saveScheduleEmailConfig(DEFAULT_SCHEDULE_EMAIL)).toEqual({ ok: true });
    expect(JSON.parse(setSetting.mock.calls[0]![1])).toEqual(DEFAULT_SCHEDULE_EMAIL);
  });

  it("refuses a broken template", async () => {
    const res = await saveScheduleEmailConfig({ ...DEFAULT_SCHEDULE_EMAIL, body: "{{ nope }}" });
    expect(res.ok).toBe(false);
    expect(setSetting).not.toHaveBeenCalled();
  });
});

it("saves the chosen font", async () => {
  await saveScheduleEmailConfig({ ...DEFAULT_SCHEDULE_EMAIL, font: "arial" });
  expect(JSON.parse(setSetting.mock.calls[0]![1]).font).toBe("arial");
});

describe("resetScheduleEmailTemplate", () => {
  it("restores the subject, text and font but keeps the other settings", async () => {
    config = {
      ...DEFAULT_SCHEDULE_EMAIL,
      subject: "Custom",
      body: "Custom body",
      font: "georgia",
      cc: "team@wisc.edu",
      fromName: "Dining Team",
      marksScheduled: false,
    };
    expect(await resetScheduleEmailTemplate()).toEqual({ ok: true });
    expect(JSON.parse(setSetting.mock.calls[0]![1])).toEqual({
      ...DEFAULT_SCHEDULE_EMAIL,
      cc: "team@wisc.edu",
      fromName: "Dining Team",
      marksScheduled: false,
    });
  });

  it("refuses non-admins", async () => {
    requireAdmin.mockResolvedValue({ ok: false, error: "Admins only." });
    expect((await resetScheduleEmailTemplate()).ok).toBe(false);
    expect(setSetting).not.toHaveBeenCalled();
  });
});
