import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAppSession } from "@/lib/auth/session";
import { StudentPage } from "@/components/student/StudentPage";
import { ButtonLink, Card } from "@/components/student/ui";
import { FormSubmitButton } from "@/components/student/FormControls";
import { getWelcomeText } from "@/lib/settings";
import { DEFAULT_WELCOME_TEXT, welcomeTextToHtml } from "@/lib/domain/welcome-text";

export const metadata: Metadata = { title: "Welcome" };
// The welcome text is admin-edited, so never prerender it at build time.
export const dynamic = "force-dynamic";

export default async function Home() {
  const [session, welcome] = await Promise.all([
    getAppSession(),
    // The way in to sign-in: a failed settings read falls back to the built-in text.
    getWelcomeText().catch((e) => {
      console.error("Could not read the welcome text (showing the default):", e);
      return { text: DEFAULT_WELCOME_TEXT };
    }),
  ]);

  return (
    <StudentPage home="none">
      <h1>Welcome to Muster</h1>
      {/* Admin-written (Semester page), sanitized again here by welcomeTextToHtml. */}
      <div
        className="sf-muted sf-welcome"
        dangerouslySetInnerHTML={{ __html: welcomeTextToHtml(welcome.text) }}
      />
      {session ? (
        <Card>
          <h2>You&apos;re signed in</h2>
          <p className="sf-email">
            Signed in as <strong>{session.email}</strong>.
          </p>
          <ButtonLink href="/me" block>
            Continue
          </ButtonLink>
        </Card>
      ) : (
        <form
          action={async () => {
            "use server";
            redirect("/signin");
          }}
        >
          <FormSubmitButton block pendingLabel="Loading…">
            Sign in
          </FormSubmitButton>
        </form>
      )}
    </StudentPage>
  );
}
