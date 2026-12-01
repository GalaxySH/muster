import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAppSession } from "@/lib/auth/session";
import { listResponses } from "@/lib/admin/data";
import { listGroups } from "@/lib/groups/data";
import { listPositions } from "@/lib/positions/data";
import { workingTermId } from "@/lib/terms/working";
import { getAdminPrefsCached } from "@/lib/admin/preferences";
import {
  defaultFiltersRedirect,
  listFilterQuery,
  parseResponseFilters,
  serializeResponseFilters,
  usableDefaultFilters,
} from "@/lib/admin/response-filters";
import { parseResponseSort } from "@/lib/admin/response-sort";
import { ResponseList } from "@/components/admin/ResponseList";
import { ResponseFilterBar } from "@/components/admin/ResponseFilterBar";
import { AdminPage } from "@/components/admin/AdminPage";
import { ButtonLink } from "@/components/admin/ui";

export const metadata: Metadata = { title: "Responses" };

/**
 * The response dashboard (PLAN §10): the navigation hub into the per-student
 * view. Lists every submission, and the students who never started one once the
 * submission-state filter (`status`) asks for them; the per-student prev/next
 * walks this same order. The filters (roadmap 2.2) live in the URL so they
 * follow the admin into the per-student view. A visit with no filters in the
 * URL is sent on to the admin's saved defaults, so the URL stays the one place
 * the filters live.
 *
 * The CSV download and the Drive sheet controls live on /admin/drive, with the
 * rest of the Drive surfaces.
 */
export default async function ResponsesPage({
  searchParams,
}: {
  searchParams: Promise<{
    group?: string;
    position?: string;
    flag?: string;
    roster?: string;
    status?: string;
    /** The old show-everyone switch, still read so saved links keep working. */
    all?: string;
    started?: string;
    startedDate?: string;
    review?: string;
    /** "none": the admin chose no filters, so their defaults don't apply. */
    filters?: string;
    /** Sort order carried from the response list (see admin/response-sort.ts). */
    sort?: string;
    dir?: string;
  }>;
}) {
  const session = await getAppSession();
  if (!session) redirect("/signin?callbackUrl=/admin/responses");
  if (!session.isAdmin) redirect("/me");

  const sp = await searchParams;
  const [prefs, groups, positions] = await Promise.all([
    getAdminPrefsCached(session.email),
    listGroups(),
    listPositions(await workingTermId(), { includeInactive: true }),
  ]);
  // Saved in one semester, the defaults may name a group or position this one lacks.
  const saved = usableDefaultFilters(prefs.responseFilters, {
    groupIds: groups.map((g) => g.id),
    positionIds: positions.map((p) => p.position.id),
  });
  const defaults = defaultFiltersRedirect(sp, saved);
  if (defaults !== null) redirect(`/admin/responses?${defaults}`);

  const filters = parseResponseFilters(sp);
  const sort = parseResponseSort(sp);
  const current = serializeResponseFilters(filters);

  const rows = await listResponses(filters);
  const filtered = current !== "";

  const filterBar = (
    // Keyed because it crosses the server/client boundary as a prop: React
    // cannot tell a deserialized element was static JSX and warns without one.
    <ResponseFilterBar
      key="response-filters"
      groups={groups.map((g) => ({ id: g.id, name: g.name }))}
      group={sp.group}
      positions={positions.map((p) => ({ id: p.position.id, name: p.position.name }))}
      position={sp.position}
      flag={sp.flag}
      roster={sp.roster}
      status={filters.status}
      started={sp.started}
      startedDate={sp.startedDate}
      review={sp.review}
      current={current}
      saved={saved}
    />
  );

  return (
    <AdminPage
      title="Responses"
      actions={
        <>
          <ButtonLink href="/admin/non-responses">Missing responses</ButtonLink>
          <ButtonLink href="/admin/drive">Export and sheet</ButtonLink>
        </>
      }
    >
      {/* The list renders even when nothing matches, so the filter that emptied
          it is still there to change. */}
      <ResponseList
        rows={rows}
        filterQuery={listFilterQuery(sp)}
        initialSort={sort}
        filters={filterBar}
        emptyMessage={filtered ? "No one matches this filter." : "No submissions yet."}
      />
    </AdminPage>
  );
}
