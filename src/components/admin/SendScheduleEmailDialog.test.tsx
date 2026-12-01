// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  ScheduleEmailDialogData,
  ScheduleEmailOutcome,
} from "@/lib/admin/schedule-email-actions";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
const sendScheduleEmails = vi.fn();
vi.mock("@/lib/admin/schedule-email-actions", () => ({
  sendScheduleEmails: (emails: string[], input: unknown, termId: string) =>
    sendScheduleEmails(emails, input, termId),
}));

import { SendScheduleEmailDialog } from "./SendScheduleEmailDialog";

const student = (n: number) => ({
  studentEmail: `s${n}@wisc.edu`,
  displayName: `Student ${n}`,
  positionName: n === 2 ? "Barista" : "Cashier",
  shifts: [],
});

const data = (count: number): ScheduleEmailDialogData => ({
  termName: "Spring 2027",
  template: {
    subject: "Your schedule, {{ first_name }}",
    body: "Hi {{ full_name }}, you work as a {{ position }}.",
  },
  cc: "",
  from: "GDEC Scheduling <no-reply@re.hauge.rocks>",
  marksScheduled: true,
  emailEnabled: true,
  recipients: Array.from({ length: count }, (_, i) => student(i + 1)),
});

const sentAll = (emails: string[]): { ok: true; results: ScheduleEmailOutcome[] } => ({
  ok: true,
  results: emails.map((email) => ({ email, name: email, status: "sent", message: "Sent." })),
});

beforeEach(() => {
  sendScheduleEmails.mockReset();
});

describe("SendScheduleEmailDialog", () => {
  it("previews any picked student's own email and leaves out the first shift field", async () => {
    render(<SendScheduleEmailDialog {...data(3)} onClose={() => {}} />);
    expect(screen.getByText("To: 3 people, one email each")).toBeInTheDocument();
    expect(screen.queryByLabelText("First shift time")).not.toBeInTheDocument();
    expect(screen.getByText("Your schedule, Student")).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText(/Showing the email for/), "1");
    expect(screen.getByText("Hi Student 2, you work as a Barista.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send 3 emails" })).toBeEnabled();
  });

  it("keeps the first shift field for one student", () => {
    render(<SendScheduleEmailDialog {...data(1)} onClose={() => {}} />);
    expect(screen.getByLabelText("First shift time")).toBeInTheDocument();
    expect(screen.getByText("To: s1@wisc.edu")).toBeInTheDocument();
  });

  it("sends a big selection in parts with one request id, then sums it up", async () => {
    sendScheduleEmails.mockImplementation(async (emails: string[]) =>
      emails.includes("s12@wisc.edu")
        ? {
            ok: true,
            results: [
              ...sentAll(emails.filter((e) => e !== "s12@wisc.edu")).results,
              { email: "s12@wisc.edu", name: "Student 12", status: "failed", reason: "Bounced." },
            ],
          }
        : sentAll(emails),
    );
    render(<SendScheduleEmailDialog {...data(12)} onClose={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Send 12 emails" }));

    expect(await screen.findByText("Sent 11 emails.")).toBeInTheDocument();
    expect(screen.getByText("Student 12: Bounced.")).toBeInTheDocument();
    const calls = sendScheduleEmails.mock.calls;
    expect(calls.map(([emails]) => emails.length)).toEqual([10, 2]);
    expect(calls[0]![1].requestId).toBe(calls[1]![1].requestId);
  });

  it("lists who will be skipped before sending", () => {
    render(
      <SendScheduleEmailDialog
        {...data(2)}
        skipped={[
          {
            email: "t@test.muster.invalid",
            name: "Trainee",
            reason: "Test accounts can't get email.",
          },
        ]}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText("1 won't get this email")).toBeInTheDocument();
    expect(screen.getByText("Trainee: Test accounts can't get email.")).toBeInTheDocument();
  });

  it("stays on the form with the reason when one student's email fails", async () => {
    sendScheduleEmails.mockResolvedValue({
      ok: true,
      results: [{ email: "s1@wisc.edu", name: "Student 1", status: "failed", reason: "Bounced." }],
    });
    render(<SendScheduleEmailDialog {...data(1)} onClose={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Send email" }));
    expect(await screen.findByText("Bounced.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send email" })).toBeInTheDocument();
  });

  it("starts the cc unticked for several and ticked for one", () => {
    const { unmount } = render(
      <SendScheduleEmailDialog {...data(3)} cc="team@wisc.edu" onClose={() => {}} />,
    );
    expect(screen.getByRole("checkbox", { name: /Also send to/ })).not.toBeChecked();
    unmount();
    render(<SendScheduleEmailDialog {...data(1)} cc="team@wisc.edu" onClose={() => {}} />);
    expect(screen.getByRole("checkbox", { name: /Also send to/ })).toBeChecked();
  });

  it("leaves out who already got it unless ticked back in", async () => {
    sendScheduleEmails.mockImplementation(async (emails: string[]) => sentAll(emails));
    const d = data(3);
    d.recipients[0]!.sentAt = new Date("2026-11-20T15:00:00Z");
    render(<SendScheduleEmailDialog {...d} onClose={() => {}} />);
    expect(screen.getByText("1 person already got this email")).toBeInTheDocument();
    expect(screen.getByText("Student 1: sent Nov 20")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send 2 emails" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("checkbox", { name: "Send to them again" }));
    await userEvent.click(screen.getByRole("button", { name: "Send 3 emails" }));
    await screen.findByText("Sent 3 emails.");
    expect(sendScheduleEmails.mock.calls[0]![0]).toEqual([
      "s1@wisc.edu",
      "s2@wisc.edu",
      "s3@wisc.edu",
    ]);
  });

  it("can't be closed mid-send, and Stop ends it after the current part", async () => {
    let finish: (v: unknown) => void = () => {};
    sendScheduleEmails.mockImplementationOnce(
      (emails: string[]) => new Promise((ok) => (finish = () => ok(sentAll(emails)))),
    );
    const onClose = vi.fn();
    render(<SendScheduleEmailDialog {...data(12)} onClose={onClose} />);
    await userEvent.click(screen.getByRole("button", { name: "Send 12 emails" }));

    await userEvent.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    finish(undefined);

    expect(await screen.findByText("Sent 10 emails.")).toBeInTheDocument();
    expect(screen.getByText("Student 11: Stopped before sending.")).toBeInTheDocument();
    expect(sendScheduleEmails).toHaveBeenCalledTimes(1);
  });

  it("marks a part whose call broke as maybe sent, and stops", async () => {
    sendScheduleEmails
      .mockImplementationOnce(async (emails: string[]) => sentAll(emails))
      .mockRejectedValueOnce(new Error("Failed to fetch"));
    render(<SendScheduleEmailDialog {...data(22)} onClose={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Send 22 emails" }));

    expect(await screen.findByText("These may not have gone out")).toBeInTheDocument();
    expect(screen.getByText("Student 11")).toBeInTheDocument();
    expect(screen.getByText("Student 21: Not sent.")).toBeInTheDocument();
    expect(sendScheduleEmails).toHaveBeenCalledTimes(2);
  });

  it("stays on the form when one student's call breaks", async () => {
    sendScheduleEmails.mockRejectedValue(new Error("Failed to fetch"));
    render(<SendScheduleEmailDialog {...data(1)} onClose={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Send email" }));
    expect(await screen.findByText(/Couldn't tell if it went out/)).toBeInTheDocument();
  });
});
