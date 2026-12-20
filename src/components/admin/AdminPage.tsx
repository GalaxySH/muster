import Link from "next/link";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faChevronLeft } from "@awesome.me/kit-925f6dce39/icons/classic/solid";
import { AdminTools } from "@/components/AdminTools";
import { getAppSession } from "@/lib/auth/session";
import { getAdminPrefsCached } from "@/lib/admin/preferences";
import type { AdminTheme } from "@/lib/admin/preferences-shape";
import { listTerms, workingTermId } from "@/lib/terms/working";
import { APP_VERSION } from "@/lib/version";
import { AdminNav, type NavCount } from "./AdminNav";
import { ThemeToggle } from "./ThemeToggle";

/** The signed-in admin's theme, or null to follow the device. A read that fails never breaks the page. */
async function ownTheme(email: string): Promise<AdminTheme | null> {
  try {
    return (await getAdminPrefsCached(email)).theme;
  } catch {
    return null;
  }
}

/**
 * What the shell reads for the signed-in admin: their theme, and the semesters
 * for the drawer's picker (the top bar's comes from AdminTools). Nothing for
 * anyone else.
 */
async function shellData() {
  const session = await getAppSession();
  if (!session?.isAdmin) return { theme: null, term: undefined };
  const [theme, terms, workingId] = await Promise.all([
    ownTheme(session.email),
    listTerms(),
    workingTermId(),
  ]);
  return { theme, term: { terms, workingId } };
}

/**
 * The shell every admin page renders in: the section rail, the top bar (student
 * finder, semester, who is signed in), a footer with the app version, and the
 * `.ms` scope the console's design system (app/admin.css) hangs off.
 *
 *   - `full`: tables, the overview, a student's page, the schedule
 *   - `form`: settings and other pages that are mostly fields
 *
 * `title` renders the page's one `<h1>`; a page that draws its own (a student's
 * page, whose heading is the student) leaves it out. `back` is the list a page
 * was opened from. `actions` sit on the title row, right-aligned. `rail="icons"`
 * starts the rail folded to its icons, for a page that needs the width.
 *
 * Each page still does its own sign-in and admin check before rendering this.
 *
 * The admin's saved theme is rendered as `data-theme` on the root, so the page
 * arrives in it with no flash; without one, admin.css follows the device.
 *
 * The semester picker is in the top bar on a wide screen and in the rail's
 * drawer under 960px; both are rendered and admin.css shows one.
 */
export async function AdminPage({
  title,
  description,
  back,
  actions,
  width = "full",
  navCounts,
  rail = "full",
  children,
}: {
  title?: React.ReactNode;
  /** One short line under the title. */
  description?: React.ReactNode;
  back?: { href: string; label: string };
  actions?: React.ReactNode;
  width?: "full" | "form";
  /** Counts for the rail. Only the overview loads them. */
  navCounts?: Record<string, NavCount>;
  rail?: "full" | "icons";
  children: React.ReactNode;
}) {
  const { theme, term } = await shellData();
  return (
    <div className="ms" data-theme={theme ?? undefined}>
      <a href="#main" className="ms-skip">
        Skip to content
      </a>
      <AdminNav counts={navCounts} icons={rail === "icons"} term={term} />
      <div className="ms-body">
        <header className="ms-topbar">
          <AdminTools account />
          <ThemeToggle theme={theme} />
        </header>
        <main
          id="main"
          className={width === "form" ? "ms-main ms-main--form" : "ms-main"}
          tabIndex={-1}
        >
          {back && (
            <Link href={back.href} className="ms-back">
              <FontAwesomeIcon icon={faChevronLeft} aria-hidden /> {back.label}
            </Link>
          )}
          {(title != null || actions) && (
            <div className="ms-pagehead">
              <div className="ms-pagehead-text">
                {title != null && <h1 className="ms-title">{title}</h1>}
                {description && <p className="ms-description">{description}</p>}
              </div>
              {actions && <div className="ms-pagehead-actions">{actions}</div>}
            </div>
          )}
          {children}
        </main>
        <footer className="ms-footer">Muster {APP_VERSION}</footer>
      </div>
    </div>
  );
}
