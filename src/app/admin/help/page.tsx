import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Link from "next/link";
import { getAppSession } from "@/lib/auth/session";
import { Panel } from "@/components/admin/ui";
import { AdminPage } from "@/components/admin/AdminPage";

export const metadata: Metadata = { title: "Help" };

type Topic = {
  id: string;
  title: string;
  /** The page the topic is about. */
  href: string;
  linkLabel: string;
  body: React.ReactNode;
};

/**
 * A routine session in the console, in the order an admin works through it.
 * Every line describes the app as it is: when a page's behaviour changes, change
 * its topic here too.
 */
const DAILY: Topic[] = [
  {
    id: "overview",
    title: "Start on Overview",
    href: "/admin",
    linkLabel: "Open Overview",
    body: (
      <>
        <p>
          <strong>Needs attention</strong> lists what is wrong right now, most urgent first. A row
          goes away once it is fixed.
        </p>
        <p>
          <strong>Response progress</strong> shows who has submitted, group by group. The tiles
          below it count what is waiting: responses to review, change requests, flags, travel and
          Shift Lead closes. Click a tile to open its list.
        </p>
      </>
    ),
  },
  {
    id: "responses",
    title: "Review responses",
    href: "/admin/responses",
    linkLabel: "Open Responses",
    body: (
      <>
        <p>
          Narrow the list with the filters in its toolbar: group, position, flag, status and more.
          <strong>Save as default</strong> makes those filters the ones Responses opens with, and{" "}
          <strong>Reset filters</strong> goes back to them. Click a name to open that student&apos;s
          page.
        </p>
        <p>
          <Link href="/admin/non-responses">Missing responses</Link> lists who has not submitted,
          with a button to copy their email addresses.
        </p>
      </>
    ),
  },
  {
    id: "student",
    title: "Check a student's page",
    href: "/admin/responses",
    linkLabel: "Open Responses",
    body: (
      <>
        <p>
          A student&apos;s page has their availability grid, flags, course schedule,
          extracurriculars, travel, change requests and notes. Click a proof file to open it and
          compare it with the grid yourself.
        </p>
        <p>
          Changes you make to their grid are kept apart from the student&apos;s own answers, which
          stay as they sent them. <strong>Use student availability</strong> goes back to theirs.
        </p>
      </>
    ),
  },
  {
    id: "scheduled",
    title: "Mark scheduled",
    href: "/admin/responses?review=todo",
    linkLabel: "Open the ones to review",
    body: (
      <p>
        Once a student&apos;s shifts are in W2W, press <strong>mark scheduled</strong> on their
        page. The <strong>To review</strong> tile on Overview counts the students who submitted and
        are not marked scheduled yet. When you update the recommended schedule, students marked
        scheduled keep their shifts.
      </p>
    ),
  },
  {
    id: "change-requests",
    title: "Change requests",
    href: "/admin/change-requests",
    linkLabel: "Open Change requests",
    body: (
      <>
        <p>
          Students can ask for a schedule change whenever the request form is turned on, up to three
          a day. Change requests lists the ones still open. Click a name to see the request on the
          student&apos;s page, and tick its box once it is handled.
        </p>
        <p>
          With the change-request digest on, a summary goes out each morning at 7:00 to the people
          set on <Link href="/admin/email-settings">Email settings</Link>. To send a request for a
          student, use the <strong>Request form</strong> button on Change requests.
        </p>
      </>
    ),
  },
  {
    id: "travel",
    title: "Upcoming travel",
    href: "/admin/travel",
    linkLabel: "Open Upcoming travel",
    body: (
      <p>
        Upcoming travel lists trips in the next three weeks, by week. Tick <strong>Resolved</strong>{" "}
        once a trip is worked into the schedule. Overview warns about an unresolved trip that starts
        within two days. The travel cutoff and late travel are set on the{" "}
        <Link href="/admin/terms">Semester</Link> page.
      </p>
    ),
  },
  {
    id: "closes",
    title: "Weekend closes",
    href: "/admin/closes",
    linkLabel: "Open Weekend closes",
    body: (
      <p>
        Shift Leads pick their weekend closes in the form, once you have generated the close
        inventory under <strong>Settings</strong> on the Weekend closes page.{" "}
        <strong>Shift Lead progress</strong> there shows who still needs closes. You can change who
        has a close on the board below it, and leads see it right away. Each lead needs the default
        number from the Semester page unless you give them their own.
      </p>
    ),
  },
];

const CYCLE: Topic[] = [
  {
    id: "semester",
    title: "Start a new semester",
    href: "/admin/terms",
    linkLabel: "Open Semester",
    body: (
      <>
        <p>
          On the Semester page, open <strong>Start a new semester</strong>, give it a name and its
          first and last day, and type the name again to start it. Students move to it right away.
          Positions, shifts and the roster are copied; nobody is in a group, so every form is closed
          until you open a window. Then go through:
        </p>
        <ul>
          <li>the dates and messages on the Semester page</li>
          <li>positions and shifts</li>
          <li>the roster import</li>
          <li>groups and windows</li>
          <li>the weekend close inventory</li>
          <li>the schedule email, if it names the old semester</li>
        </ul>
        <p>
          The old semester stays editable. Pick it from the semester menu at the top of any admin
          page (under <strong>Menu</strong> on a phone). A yellow bar shows while you work in it.
        </p>
      </>
    ),
  },
  {
    id: "roster",
    title: "Import the roster",
    href: "/admin/roster",
    linkLabel: "Open Roster import",
    body: (
      <p>
        On Roster import, upload the PC &amp; Training Tracker, as .xlsx or a .csv of one sheet.
        Everyone on the sheet is on the roster, and anyone it no longer lists comes off. Their
        answers are kept. If more than a fifth of the roster would come off, the import stops and
        asks you first. Importing the same file twice is safe.
      </p>
    ),
  },
  {
    id: "positions",
    title: "Positions and shifts",
    href: "/admin/positions",
    linkLabel: "Open Positions and shifts",
    body: (
      <p>
        Positions and shifts holds the positions and shift blocks students pick from. Changes show
        on the form the next time it loads. The <strong>Open</strong> and <strong>Close</strong>{" "}
        tags follow the earliest and latest block of each day. Target staffing for each block is set
        there too.
      </p>
    ),
  },
  {
    id: "groups",
    title: "Groups and windows",
    href: "/admin/groups",
    linkLabel: "Open Groups and windows",
    body: (
      <p>
        A student can open the form only while their group&apos;s window is open. On Groups and
        windows, set each group&apos;s window, then assign students. Turn on{" "}
        <strong>Default assignment</strong> to put everyone without a group in the default group.
        New students from a roster import then join it right away. Overview lists anyone still
        without one.
      </p>
    ),
  },
  {
    id: "schedule",
    title: "Generate a recommended schedule",
    href: "/admin/schedule",
    linkLabel: "Open Schedule",
    body: (
      <p>
        On the Schedule page, each cell shows how many students could work that shift, next to its
        target if it has one. Click a cell to see who. <strong>Generate schedule</strong> builds a
        recommendation from the submitted responses, and <strong>Update schedule</strong> rebuilds
        it, for everyone or only some positions. Students never see it. Earlier runs are listed and
        can be restored.
      </p>
    ),
  },
  {
    id: "w2w",
    title: "Hand the schedule to W2W",
    href: "/admin/schedule/plan",
    linkLabel: "Open W2W shift plan",
    body: (
      <>
        <p>
          On the W2W shift plan page, import one week of shifts exported from W2W as a CSV, and the
          Employee Details export so names match. <Link href="/admin/w2w">W2W positions</Link> maps
          each W2W position to a Muster one.
        </p>
        <p>
          After you generate a schedule, download week A and week B from{" "}
          <strong>Export for W2W</strong> there. Upload each into an empty, unpublished W2W week,
          then copy the weeks forward in W2W, alternating A and B.
        </p>
      </>
    ),
  },
  {
    id: "emails",
    title: "Send schedule emails",
    href: "/admin/email-settings",
    linkLabel: "Open Email settings",
    body: (
      <p>
        On a student&apos;s page, open the arrow beside <strong>mark scheduled</strong> and choose{" "}
        <strong>Send schedule email…</strong>. Check the preview, change the text for that send if
        you need to, and send it. To email several students, press <strong>Select</strong> in the
        Responses toolbar, tick them, and choose <strong>Send schedule email…</strong>. The
        template, the cc, the switch for all outgoing email and the option to mark students
        scheduled on send are on Email settings.
      </p>
    ),
  },
  {
    id: "test-accounts",
    title: "Try the form as a student",
    href: "/admin/test-users",
    linkLabel: "Open Test accounts",
    body: (
      <p>
        Test accounts let you go through the form the way a student does. They stay in the Test
        accounts group, so open that group&apos;s window to use them. <strong>Sign in as</strong>{" "}
        replaces your admin session; <strong>Get link</strong> gives you a link to open in a private
        window instead.
      </p>
    ),
  },
];

const PARTS = [
  { id: "daily", title: "Every day", topics: DAILY },
  { id: "each-semester", title: "Each semester", topics: CYCLE },
];

/** How to use the console: a table of contents over one short section per task. */
export default async function AdminHelpPage() {
  const session = await getAppSession();
  if (!session) redirect("/signin?callbackUrl=/admin/help");
  if (!session.isAdmin) redirect("/me");

  return (
    <AdminPage
      title="Help"
      description="A routine session in Muster, one page at a time."
      width="form"
    >
      <div className="ms-stack">
        <Panel as="div">
          <nav aria-label="On this page" className="ms-hp-toc">
            {PARTS.map((part) => (
              <div key={part.id}>
                <h2 className="ms-minititle">{part.title}</h2>
                <ol>
                  {part.topics.map((t) => (
                    <li key={t.id}>
                      <a href={`#${t.id}`}>{t.title}</a>
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </nav>
        </Panel>

        {PARTS.map((part) => (
          <section key={part.id} className="ms-stack" aria-labelledby={part.id}>
            <h2 id={part.id} className="ms-minititle ms-hp-part">
              {part.title}
            </h2>
            {part.topics.map((t) => (
              <Panel
                key={t.id}
                id={t.id}
                title={t.title}
                aside={<Link href={t.href}>{t.linkLabel}</Link>}
              >
                <div className="ms-hp-body">{t.body}</div>
              </Panel>
            ))}
          </section>
        ))}
      </div>
    </AdminPage>
  );
}
