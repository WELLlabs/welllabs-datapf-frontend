import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import Ic from "./wd/Icons";
import {
  dataset_activity_endpoint,
  dataset_activity_filters_endpoint,
} from "../api/endpoints";

/** Entries shown in the card on the dataset page; the rest are in the pop-up. */
export const PREVIEW_SIZE = 5;
/** Entries per page in the "All activity" pop-up. */
export const DIALOG_PAGE_SIZE = 20;
// The audit row is written just after the response, so wait briefly before
// re-reading after an action on this page.
const REFRESH_DELAY_MS = 1000;
const SEARCH_DELAY_MS = 350;

export const ACTIVITY_FILTERS = [
  { key: "all", label: "All activity" },
  { key: "edits", label: "Edits" },
  { key: "owners", label: "Owner changes" },
  { key: "downloads", label: "Downloads" },
];

// Used when the filter choices cannot be loaded; matches the server's list.
const FALLBACK_ACTIONS = [
  { value: "dataset.created", label: "Created dataset" },
  { value: "dataset.updated", label: "Edited dataset details" },
  { value: "dataset.approved", label: "Approved dataset" },
  { value: "dataset.rejected", label: "Rejected dataset" },
  { value: "dataset.deleted", label: "Deleted dataset" },
  { value: "dataset.downloaded", label: "Downloaded dataset" },
  { value: "file.added", label: "Added file" },
  { value: "file.updated", label: "Edited file details" },
  { value: "file.deleted", label: "Deleted file" },
  { value: "file.downloaded", label: "Downloaded file" },
  { value: "file.cloud_native_deleted", label: "Removed cloud-optimised copy" },
  { value: "owner.added", label: "Added owner" },
  { value: "owner.removed", label: "Removed owner" },
];

// Icon and colour per action. Tones: add (green), edit (blue),
// remove (rust), access (amber), neutral (slate).
const ACTION_STYLE = {
  "dataset.viewed": { icon: "eye", tone: "neutral" },
  "dataset.created": { icon: "folder", tone: "add" },
  "dataset.updated": { icon: "edit", tone: "edit" },
  "dataset.approved": { icon: "check", tone: "add" },
  "dataset.rejected": { icon: "close", tone: "remove" },
  "dataset.deleted": { icon: "trash", tone: "remove" },
  "dataset.downloaded": { icon: "dl", tone: "neutral" },
  "file.added": { icon: "plus", tone: "add" },
  "file.updated": { icon: "edit", tone: "edit" },
  "file.deleted": { icon: "trash", tone: "remove" },
  "file.downloaded": { icon: "dl", tone: "neutral" },
  "file.cloud_native_deleted": { icon: "trash", tone: "edit" },
  "owner.added": { icon: "user", tone: "access" },
  "owner.removed": { icon: "user", tone: "remove" },
};

const GONE_ACTIONS = new Set([
  "file.deleted",
  "dataset.deleted",
  "dataset.rejected",
  "owner.removed",
]);

const TARGET_KIND = { dataset: "Dataset", file: "File", owner: "Owner" };

function toDate(iso) {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
}

export function formatActivityTime(iso) {
  const d = toDate(iso);
  if (!d) return iso || "";
  return d.toLocaleString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Short time for the collapsed row: "Now", "5m", "3h", "Yesterday", "Nov 19". */
export function shortTime(iso, now = new Date()) {
  const d = toDate(iso);
  if (!d) return "";
  const mins = Math.floor((now - d) / 60000);
  if (mins < 1) return "Now";
  if (mins < 60) return `${mins}m`;
  const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(d)) / 86400000);
  if (days === 0) return `${Math.floor(mins / 60)}h`;
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

/** Start of a local calendar day ("2026-11-30") as an ISO time, or null. */
export function dayStartIso(value, addDays = 0) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || "");
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + addDays);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

async function fetchActivity(datasetId, query) {
  const params = new URLSearchParams({ dataset_id: datasetId });
  Object.entries(query).forEach(([k, v]) => {
    if (v !== null && v !== undefined && v !== "") params.set(k, String(v));
  });
  const res = await fetch(`${dataset_activity_endpoint}?${params}`, {
    credentials: "include",
  });
  if (!res.ok) {
    let msg = "The server did not return the activity log.";
    try {
      const body = await res.json();
      if (typeof body?.detail === "string") msg = body.detail;
    } catch {
      // keep default message
    }
    throw new Error(msg);
  }
  return res.json();
}

function ActivityItem({ it, open, onToggle, currentUserId }) {
  const uid = useId();
  const style = ACTION_STYLE[it.action] || { icon: "info", tone: "neutral" };
  const isYou =
    currentUserId && it.user_id && String(currentUserId) === String(it.user_id);
  const gone = GONE_ACTIONS.has(it.action);
  const kind = TARGET_KIND[it.target_type];
  const req = it.requester;
  const notSignedIn = it.signed_in === false;

  return (
    <li className={"act-item" + (open ? " open" : "")}>
      <button
        type="button"
        className="act-sum"
        aria-expanded={open}
        aria-controls={`${uid}-detail`}
        onClick={onToggle}
      >
        <span className={`act-mark ${style.tone}`} aria-hidden="true">
          <Ic name={style.icon} size={13} sw={2} />
        </span>
        <span className="act-sum-text">
          <span className="act-label">{it.action_label || it.action}</span>
          <span className={"act-sum-target" + (gone ? " is-gone" : "")}>
            {it.target_name || "Untitled"}
          </span>
          <span className="act-sum-who">
            {it.user_name}
            {req?.organisation ? `, ${req.organisation}` : ""}
          </span>
        </span>
        <span className="act-sum-time">
          <time dateTime={it.timestamp} title={formatActivityTime(it.timestamp)}>
            {shortTime(it.timestamp)}
          </time>
        </span>
        <span className="act-chev" aria-hidden="true">
          <Ic name="chev" size={14} sw={2} />
        </span>
      </button>

      <div className="act-body" id={`${uid}-detail`} role="region" aria-label="Activity details">
        <div className="act-body-inner">
          {open && (
            <dl className="act-dl">
              <dt>Action</dt>
              <dd>{it.action_label || it.action}</dd>

              <dt>Action by</dt>
              <dd>
                {it.user_id ? (
                  <Link to={`/profile?id=${encodeURIComponent(it.user_id)}`}>{it.user_name}</Link>
                ) : (
                  <span className={notSignedIn && req ? undefined : "act-muted"}>{it.user_name}</span>
                )}
                {isYou && <span className="act-you">You</span>}
                {notSignedIn && <span className="act-you">Not signed in</span>}
              </dd>

              {req && (
                <>
                  {req.email && (
                    <>
                      <dt>Email</dt>
                      <dd>
                        <a href={`mailto:${req.email}`}>{req.email}</a>
                      </dd>
                    </>
                  )}
                  {req.organisation && (
                    <>
                      <dt>Organisation</dt>
                      <dd>{req.organisation}</dd>
                    </>
                  )}
                  {req.purpose && (
                    <>
                      <dt>Purpose</dt>
                      <dd className="act-purpose">{req.purpose}</dd>
                    </>
                  )}
                </>
              )}

              <dt>Action at</dt>
              <dd>
                <span className={it.target_type === "file" ? "act-file" : undefined}>
                  {it.target_name || "Untitled"}
                </span>
                {kind && (
                  <span className="act-muted">
                    {" "}
                    ({kind.toLowerCase()}
                    {gone ? ", no longer here" : ""})
                  </span>
                )}
              </dd>

              {it.changed && it.changed.length > 0 && (
                <>
                  <dt>Changed</dt>
                  <dd>{it.changed.join(", ")}</dd>
                </>
              )}

              <dt>Timestamp</dt>
              <dd>{formatActivityTime(it.timestamp)}</dd>
            </dl>
          )}
        </div>
      </div>
    </li>
  );
}

function ActivityList({ items, currentUserId }) {
  const [openId, setOpenId] = useState(null);
  return (
    <ul className="act-list">
      {items.map((it) => (
        <ActivityItem
          key={it.id}
          it={it}
          open={openId === it.id}
          onToggle={() => setOpenId((cur) => (cur === it.id ? null : it.id))}
          currentUserId={currentUserId}
        />
      ))}
    </ul>
  );
}

function Skeleton({ rows = 3 }) {
  return (
    <ul className="act-list" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <li className="act-item act-skeleton" key={i}>
          <span className="act-mark neutral" />
          <span className="act-sum-text">
            <span className="sk" style={{ width: "75%" }} />
            <span className="sk" style={{ width: "50%" }} />
          </span>
        </li>
      ))}
    </ul>
  );
}

const NO_FILTERS = { type: "all", actor: "", from: "", to: "", q: "" };

/** Query parameters for the filter values in the pop-up. */
export function filterQuery(f) {
  const query = {};
  if (f.type.startsWith("action:")) query.action = f.type.slice(7);
  else query.kind = f.type || "all";
  if (!query.kind) query.kind = "all";
  if (f.actor) query.actor = f.actor;
  const since = dayStartIso(f.from);
  const until = dayStartIso(f.to, 1);
  if (since) query.since = since;
  if (until) query.until = until;
  if (f.q.trim()) query.q = f.q.trim();
  return query;
}

/**
 * Every entry in a dataset's log, in a pop-up with filters and pages.
 */
export function ActivityLogDialog({ datasetId, currentUserId, onClose }) {
  const uid = useId();
  const [filters, setFilters] = useState(NO_FILTERS);
  const [searchText, setSearchText] = useState("");
  const [page, setPage] = useState(0);
  const [data, setData] = useState({ items: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [choices, setChoices] = useState({ actors: [], actions: FALLBACK_ACTIONS });
  const [reloadKey, setReloadKey] = useState(0);
  const seq = useRef(0);
  const firstRef = useRef(null);
  const listRef = useRef(null);
  const previousFocus = useRef(null);

  const badDates = Boolean(filters.from && filters.to && filters.from > filters.to);
  const active =
    filters.type !== "all" || filters.actor || filters.from || filters.to || filters.q;

  // Focus, Escape, and no page scroll behind the pop-up.
  useEffect(() => {
    previousFocus.current = document.activeElement;
    firstRef.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener("keydown", onKey);
      const el = previousFocus.current;
      if (el && typeof el.focus === "function") el.focus();
    };
  }, [onClose]);

  // Filter choices: the people in this log, and every action.
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const params = new URLSearchParams({ dataset_id: datasetId });
        const res = await fetch(`${dataset_activity_filters_endpoint}?${params}`, {
          credentials: "include",
        });
        if (!res.ok) return;
        const body = await res.json();
        if (!live) return;
        setChoices({
          actors: Array.isArray(body.actors) ? body.actors : [],
          actions:
            Array.isArray(body.actions) && body.actions.length ? body.actions : FALLBACK_ACTIONS,
        });
      } catch {
        // The filters still work without the list of people.
      }
    })();
    return () => {
      live = false;
    };
  }, [datasetId]);

  // Search is applied a moment after typing stops.
  useEffect(() => {
    if (searchText === filters.q) return undefined;
    const t = setTimeout(() => {
      setFilters((f) => ({ ...f, q: searchText }));
      setPage(0);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(t);
  }, [searchText, filters.q]);

  const query = useMemo(() => filterQuery(filters), [filters]);

  useEffect(() => {
    if (badDates) {
      setLoading(false);
      return;
    }
    const mine = ++seq.current;
    setLoading(true);
    setError("");
    fetchActivity(datasetId, {
      ...query,
      limit: DIALOG_PAGE_SIZE,
      offset: page * DIALOG_PAGE_SIZE,
    })
      .then((body) => {
        if (mine !== seq.current) return;
        setData({ items: body.items || [], total: body.total || 0 });
        if (listRef.current) listRef.current.scrollTop = 0;
      })
      .catch((e) => {
        if (mine === seq.current) setError(e.message);
      })
      .finally(() => {
        if (mine === seq.current) setLoading(false);
      });
  }, [datasetId, query, page, badDates, reloadKey]);

  const change = (field) => (e) => {
    setFilters((f) => ({ ...f, [field]: e.target.value }));
    setPage(0);
  };

  const clear = () => {
    setFilters(NO_FILTERS);
    setSearchText("");
    setPage(0);
  };

  const pages = Math.max(1, Math.ceil(data.total / DIALOG_PAGE_SIZE));
  const first = data.total === 0 ? 0 : page * DIALOG_PAGE_SIZE + 1;
  const last = Math.min(data.total, (page + 1) * DIALOG_PAGE_SIZE);

  return (
    <div
      className="cmdk-overlay show act-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${uid}-title`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card modal-lg act-dialog">
        <div className="modal-head">
          <div>
            <h3 id={`${uid}-title`}>Dataset activity</h3>
            <p>Who changed, downloaded, or managed this dataset, and when.</p>
          </div>
          <button type="button" className="act-refresh" onClick={onClose} aria-label="Close">
            <Ic name="close" size={15} sw={2} />
          </button>
        </div>

        <div className="act-filters" role="group" aria-label="Filter activity">
          <div className="field">
            <label htmlFor={`${uid}-type`}>Type</label>
            <select id={`${uid}-type`} ref={firstRef} value={filters.type} onChange={change("type")}>
              {ACTIVITY_FILTERS.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
              <optgroup label="One action">
                {choices.actions.map((a) => (
                  <option key={a.value} value={`action:${a.value}`}>
                    {a.label}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
          <div className="field">
            <label htmlFor={`${uid}-actor`}>Person</label>
            <select id={`${uid}-actor`} value={filters.actor} onChange={change("actor")}>
              <option value="">Everyone</option>
              {choices.actors.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor={`${uid}-from`}>From</label>
            <input
              id={`${uid}-from`}
              type="date"
              value={filters.from}
              max={filters.to || undefined}
              onChange={change("from")}
            />
          </div>
          <div className="field">
            <label htmlFor={`${uid}-to`}>To</label>
            <input
              id={`${uid}-to`}
              type="date"
              value={filters.to}
              min={filters.from || undefined}
              onChange={change("to")}
            />
          </div>
          <div className="field act-search">
            <label htmlFor={`${uid}-q`}>Search</label>
            <input
              id={`${uid}-q`}
              type="search"
              placeholder="File name, email, organisation or purpose"
              maxLength={200}
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />
          </div>
        </div>

        <div className="act-results-bar">
          <span className="act-total" aria-live="polite">
            {badDates
              ? "Choose a start date on or before the end date."
              : loading
                ? "Loading…"
                : data.total === 0
                  ? "No entries"
                  : `${first.toLocaleString("en-IN")}–${last.toLocaleString("en-IN")} of ${data.total.toLocaleString("en-IN")}`}
          </span>
          <span className="act-results-actions">
            {active && (
              <button type="button" className="btn btn-quiet" onClick={clear}>
                Clear filters
              </button>
            )}
            <button
              type="button"
              className="act-refresh"
              onClick={() => setReloadKey((k) => k + 1)}
              disabled={loading}
              aria-label="Refresh activity"
              title="Refresh"
            >
              <Ic name="refresh" size={14} sw={2} />
            </button>
          </span>
        </div>

        <div className="modal-body act-dialog-body" ref={listRef}>
          {error && (
            <div className="act-error" role="alert">
              <span>Activity did not load. {error}</span>
              <button type="button" className="btn btn-quiet" onClick={() => setReloadKey((k) => k + 1)}>
                Try again
              </button>
            </div>
          )}
          {loading && !badDates ? (
            <Skeleton rows={6} />
          ) : !error && data.items.length === 0 ? (
            <p className="act-empty">
              {active ? "No activity matches these filters." : "No activity yet."}
            </p>
          ) : (
            <ActivityList key={`${page}-${JSON.stringify(query)}`} items={data.items} currentUserId={currentUserId} />
          )}
        </div>

        <div className="modal-foot act-pager">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            disabled={loading || page === 0}
          >
            Newer
          </button>
          <span className="act-page-no">
            Page {Math.min(page + 1, pages)} of {pages}
          </span>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setPage((p) => p + 1)}
            disabled={loading || page + 1 >= pages}
          >
            Older
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Activity for a dataset, read from the audit log, as a card in the page's
 * right-hand rail. The card shows the newest few entries; "See all activity"
 * opens a pop-up with filters and pages, so the page never grows with the log.
 * Shown to any signed-in user (privileges.view_activity).
 * `refreshKey` changes when the page reloads the dataset after an action.
 */
export default function DatasetActivityLog({ datasetId, refreshKey, currentUserId }) {
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const firstLoad = useRef(true);
  const requestSeq = useRef(0);

  const reload = useCallback(async () => {
    if (!datasetId) return;
    const seq = ++requestSeq.current;
    setLoading(true);
    setError("");
    try {
      const data = await fetchActivity(datasetId, {
        limit: PREVIEW_SIZE,
        offset: 0,
        kind: "all",
      });
      if (seq !== requestSeq.current) return;
      setItems(data.items || []);
      setTotal(data.total || 0);
    } catch (e) {
      if (seq === requestSeq.current) setError(e.message);
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [datasetId]);

  useEffect(() => {
    if (firstLoad.current) {
      firstLoad.current = false;
      reload();
      return undefined;
    }
    const t = setTimeout(reload, REFRESH_DELAY_MS);
    return () => clearTimeout(t);
  }, [reload, refreshKey]);

  const closeDialog = useCallback(() => setDialogOpen(false), []);

  return (
    <section className="rail-card act-card" id="sec-activity" aria-labelledby="act-title">
      <div className="act-head">
        <h4 id="act-title">Activity</h4>
        <button
          type="button"
          className="act-refresh"
          onClick={reload}
          disabled={loading}
          aria-label="Refresh activity"
          title="Refresh"
        >
          <Ic name="refresh" size={14} sw={2} />
        </button>
      </div>

      <div className="act-filter">
        <span className="act-latest">Latest</span>
        {!loading && (
          <span className="act-total">
            {total.toLocaleString("en-IN")} {total === 1 ? "entry" : "entries"}
          </span>
        )}
      </div>

      {error && (
        <div className="act-error" role="alert">
          <span>Activity did not load. {error}</span>
          <button type="button" className="btn btn-quiet" onClick={reload}>
            Try again
          </button>
        </div>
      )}

      {loading ? (
        <Skeleton />
      ) : items.length === 0 && !error ? (
        <p className="act-empty">
          No activity yet. Edits, uploads, downloads, and owner changes will appear here.
        </p>
      ) : (
        <ActivityList items={items} currentUserId={currentUserId} />
      )}

      {!loading && total > 0 && (
        <button
          type="button"
          className="act-more"
          onClick={() => setDialogOpen(true)}
          aria-haspopup="dialog"
        >
          {total > items.length ? `See all activity (${total.toLocaleString("en-IN")})` : "Filter activity"}
        </button>
      )}

      {dialogOpen &&
        createPortal(
          <ActivityLogDialog
            datasetId={datasetId}
            currentUserId={currentUserId}
            onClose={closeDialog}
          />,
          document.body
        )}
    </section>
  );
}
