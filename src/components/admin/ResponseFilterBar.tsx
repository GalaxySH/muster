"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveResponseFilterDefaults } from "@/lib/admin/preferences-actions";
import { ActionMessage, Button } from "@/components/admin/ui";
import {
  FLAG_FILTER_OPTIONS,
  NO_FILTERS_QUERY,
  NO_POSITION,
  REVIEW_FILTER_OPTIONS,
  STARTED_MODE_OPTIONS,
  STATUS_FILTER_OPTIONS,
  UNGROUPED,
} from "@/lib/admin/response-filters";

/**
 * Group + position + flag + off-roster + submission-state + start-date filters for the
 * response dashboard (roadmap 2.2). These live in the URL (not client state) so they
 * survive navigation into the per-student view and drive its prev/next walk. Search +
 * sort stay client-side in the table.
 *
 * An admin can save the current filters as their default: a bare
 * /admin/responses then opens on them, and Reset filters returns to them.
 */
export function ResponseFilterBar({
  groups,
  group,
  positions,
  position,
  flag,
  roster,
  status,
  started,
  startedDate,
  review,
  current,
  saved,
}: {
  groups: { id: string; name: string }[];
  group?: string;
  positions: { id: string; name: string }[];
  position?: string;
  flag?: string;
  roster?: string;
  /** The parsed value, so an old `all=1` link still shows the right option. */
  status?: string;
  started?: string;
  startedDate?: string;
  review?: string;
  /** The active filters, normalized (`serializeResponseFilters`). */
  current: string;
  /** This admin's saved default filters, null when they have none. */
  saved: string | null;
}) {
  const router = useRouter();
  const [saving, startSaving] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const atDefaults = current === (saved ?? "");

  function saveAsDefault() {
    setError(null);
    startSaving(async () => {
      const result = await saveResponseFilterDefaults(current).catch(() => ({
        ok: false as const,
        error: "Those filters could not be saved.",
      }));
      if (result.ok) router.refresh();
      else setError(result.error);
    });
  }

  function navigate(next: {
    group?: string;
    position?: string;
    flag?: string;
    roster?: string;
    status?: string;
    started?: string;
    startedDate?: string;
    review?: string;
  }) {
    setError(null);
    const params = new URLSearchParams();
    const g = next.group ?? group ?? "";
    const p = next.position ?? position ?? "";
    const f = next.flag ?? flag ?? "";
    const r = next.roster ?? roster ?? "";
    const st = next.status ?? status ?? "";
    const sm = next.started ?? started ?? "";
    const sd = next.startedDate ?? startedDate ?? "";
    const rv = next.review ?? review ?? "";
    if (g && g !== "all") params.set("group", g);
    if (p && p !== "all") params.set("position", p);
    if (f) params.set("flag", f);
    if (r === "all") params.set("roster", r);
    if (st) params.set("status", st);
    if (rv) params.set("review", rv);
    // A mode with no date yet stays in the URL so the date picker shows up;
    // the parser ignores the half-set pair until both halves are present.
    if (sm) {
      params.set("started", sm);
      if (sd) params.set("startedDate", sd);
    }
    // With defaults saved, a bare URL would open on them, so "no filters" says so.
    const qs = params.toString() || (saved ? NO_FILTERS_QUERY : "");
    router.push(qs ? `/admin/responses?${qs}` : "/admin/responses");
  }

  return (
    // No box of its own: the response list renders these into its toolbar, and
    // each label flows as one of the toolbar's items.
    <div className="ms-ls-filters">
      <label>
        Group
        <select value={group ?? ""} onChange={(e) => navigate({ group: e.target.value })}>
          <option value="">All groups</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
          <option value={UNGROUPED}>No group</option>
        </select>
      </label>

      <label>
        Position
        <select value={position ?? ""} onChange={(e) => navigate({ position: e.target.value })}>
          <option value="">All positions</option>
          {positions.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
          <option value={NO_POSITION}>No position</option>
        </select>
      </label>

      <label>
        Flags
        <select value={flag ?? ""} onChange={(e) => navigate({ flag: e.target.value })}>
          {FLAG_FILTER_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>

      <label>
        Review
        <select value={review ?? ""} onChange={(e) => navigate({ review: e.target.value })}>
          {REVIEW_FILTER_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>

      <label>
        Started
        <select
          value={started ?? ""}
          onChange={(e) =>
            // Clearing the mode clears the date too, so no stale date lingers.
            navigate(
              e.target.value ? { started: e.target.value } : { started: "", startedDate: "" },
            )
          }
        >
          {STARTED_MODE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      {started && (
        <input
          type="date"
          aria-label="Started date"
          value={startedDate ?? ""}
          onChange={(e) => navigate({ startedDate: e.target.value })}
        />
      )}

      {/* "Submission", not "Show": the off-roster checkbox next door already
          leads with Show, and two controls opening the same way read as one. */}
      <label>
        Submission
        <select value={status ?? ""} onChange={(e) => navigate({ status: e.target.value })}>
          {STATUS_FILTER_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>

      <label>
        <input
          type="checkbox"
          checked={roster === "all"}
          onChange={(e) => navigate({ roster: e.target.checked ? "all" : "" })}
        />
        Show off-roster
      </label>

      {!atDefaults && (
        <>
          <Button onClick={saveAsDefault} pending={saving} pendingLabel="Saving…">
            Save as default
          </Button>
          <Button
            variant="quiet"
            onClick={() => router.push(saved ? `/admin/responses?${saved}` : "/admin/responses")}
          >
            Reset filters
          </Button>
        </>
      )}
      {error && <ActionMessage ok={false}>{error}</ActionMessage>}
    </div>
  );
}
