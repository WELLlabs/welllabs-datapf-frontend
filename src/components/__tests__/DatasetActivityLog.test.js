import { render, screen, fireEvent, within, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import DatasetActivityLog, {
  ActivityLogDialog,
  dayStartIso,
  filterQuery,
  formatActivityTime,
  shortTime,
} from "../DatasetActivityLog";
import { jsonResponse } from "../../testUtils";

const page = (items, total) => ({ items, total, limit: 5, offset: 0 });

const row = (n, overrides = {}) => ({
  id: `row-${n}:1`,
  user_id: "u-1",
  user_name: "Asha Rao",
  signed_in: true,
  timestamp: "2026-11-26T09:15:00Z",
  action: "file.updated",
  action_label: "Edited file details",
  target_type: "file",
  target_name: `rainfall-${n}.csv`,
  changed: ["title", "licence"],
  requester: null,
  ...overrides,
});

const filtersBody = {
  actors: [
    { id: "u-1", name: "Asha Rao", count: 3 },
    { id: "anonymous", name: "Not signed in (download form)", count: 2 },
  ],
  actions: [
    { value: "file.downloaded", label: "Downloaded file" },
    { value: "owner.added", label: "Added owner" },
  ],
};

/** Answers activity and filter-choice requests; records every URL. */
function mockApi(activity) {
  const calls = [];
  jest.spyOn(global, "fetch").mockImplementation((url) => {
    calls.push(url);
    if (url.startsWith("/api/dataset_activity/filters")) return jsonResponse(filtersBody);
    return jsonResponse(typeof activity === "function" ? activity(url) : activity);
  });
  return calls;
}

function renderLog(props = {}) {
  return render(
    <MemoryRouter>
      <DatasetActivityLog datasetId="ds-1" refreshKey={0} {...props} />
    </MemoryRouter>
  );
}

function renderDialog(props = {}) {
  return render(
    <MemoryRouter>
      <ActivityLogDialog datasetId="ds-1" onClose={() => {}} {...props} />
    </MemoryRouter>
  );
}

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test("the card shows the latest entries, which expand to show details", async () => {
  const calls = mockApi(
    page([row(1), row(2, { action: "file.deleted", action_label: "Deleted file", changed: [] })], 2)
  );
  renderLog({ currentUserId: "u-1" });

  const first = await screen.findByRole("button", { name: /Edited file details/ });
  expect(first).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByText("rainfall-2.csv")).toHaveClass("is-gone");

  fireEvent.click(first);
  expect(first).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("link", { name: "Asha Rao" })).toHaveAttribute("href", "/profile?id=u-1");
  expect(screen.getByText("You")).toBeInTheDocument();
  expect(screen.getByText("title, licence")).toBeInTheDocument();

  const second = screen.getByRole("button", { name: /Deleted file/ });
  fireEvent.click(second);
  expect(first).toHaveAttribute("aria-expanded", "false");
  expect(calls[0]).toContain("limit=5");
  expect(calls[0]).toContain("kind=all");
});

test("the card never grows: older entries open in a pop-up", async () => {
  mockApi((url) => (url.includes("limit=5") ? page([row(1)], 42) : page([row(1), row(2)], 42)));
  renderLog();

  const seeAll = await screen.findByRole("button", { name: "See all activity (42)" });
  expect(screen.queryByText(/Show older/)).not.toBeInTheDocument();
  fireEvent.click(seeAll);

  const dialog = await screen.findByRole("dialog", { name: "Dataset activity" });
  expect(await within(dialog).findByText("1–20 of 42")).toBeInTheDocument();
  expect(within(dialog).getByText("Page 1 of 3")).toBeInTheDocument();

  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("pop-up filters and pages are sent to the server", async () => {
  const calls = mockApi(page([row(1)], 45));
  renderDialog();
  await screen.findByText("1–20 of 45");

  fireEvent.click(screen.getByRole("button", { name: "Older" }));
  await screen.findByText("21–40 of 45");
  expect(calls[calls.length - 1]).toContain("offset=20");

  await screen.findByRole("option", { name: "Not signed in (download form)" });
  fireEvent.change(screen.getByLabelText("Person"), { target: { value: "anonymous" } });
  fireEvent.change(screen.getByLabelText("Type"), { target: { value: "action:file.downloaded" } });
  await screen.findByText("1–20 of 45");
  const last = calls[calls.length - 1];
  expect(last).toContain("actor=anonymous");
  expect(last).toContain("action=file.downloaded");
  expect(last).toContain("offset=0");

  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  await screen.findByText("1–20 of 45");
  expect(calls[calls.length - 1]).not.toContain("actor=");
});

test("search waits for typing to stop", async () => {
  jest.useFakeTimers();
  const calls = mockApi(page([], 0));
  renderDialog();
  await act(async () => {});
  fireEvent.change(screen.getByLabelText("Search"), { target: { value: "trust" } });
  const before = calls.length;
  await act(async () => {
    jest.advanceTimersByTime(400);
  });
  expect(calls.length).toBeGreaterThan(before);
  expect(calls[calls.length - 1]).toContain("q=trust");
  expect(await screen.findByText("No activity matches these filters.")).toBeInTheDocument();
});

test("an end date before the start date is not sent", async () => {
  const calls = mockApi(page([row(1)], 1));
  renderDialog();
  await screen.findByText("1–1 of 1");
  const count = calls.filter((u) => !u.includes("/filters")).length;
  fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-11-20" } });
  await screen.findByText("1–1 of 1");
  fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-11-10" } });
  expect(await screen.findByText(/start date on or before the end date/)).toBeInTheDocument();
  expect(calls.filter((u) => !u.includes("/filters")).length).toBe(count + 1);
});

test("downloads through the public form show the form details", async () => {
  mockApi(
    page(
      [
        row(1, {
          user_id: null,
          user_name: "Meera N",
          signed_in: false,
          action: "file.downloaded",
          action_label: "Downloaded file",
          changed: [],
          requester: {
            name: "Meera N",
            email: "meera@example.org",
            organisation: "River Trust",
            purpose: "Flood study",
          },
        }),
      ],
      1
    )
  );
  renderLog();
  expect(await screen.findByText("Meera N, River Trust")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Downloaded file/ }));
  expect(screen.getByText("Not signed in")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "meera@example.org" })).toHaveAttribute(
    "href",
    "mailto:meera@example.org"
  );
  expect(screen.getByText("Flood study")).toBeInTheDocument();
});

test("shows the API error with a retry", async () => {
  jest
    .spyOn(global, "fetch")
    .mockImplementationOnce(() => jsonResponse({ detail: "No permission" }, { ok: false, status: 403 }))
    .mockImplementationOnce(() => jsonResponse(page([row(1)], 1)));
  renderLog();
  expect(await screen.findByRole("alert")).toHaveTextContent("No permission");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("rainfall-1.csv")).toBeInTheDocument();
});

test("shows an empty state", async () => {
  mockApi(page([], 0));
  renderLog();
  expect(await screen.findByText(/No activity yet/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /See all/ })).not.toBeInTheDocument();
});

test("filter values become query parameters", () => {
  expect(filterQuery({ type: "downloads", actor: "", from: "", to: "", q: " " })).toEqual({
    kind: "downloads",
  });
  const q = filterQuery({
    type: "action:owner.added",
    actor: "u-1",
    from: "2026-11-01",
    to: "2026-11-30",
    q: "rain",
  });
  expect(q.action).toBe("owner.added");
  expect(q.actor).toBe("u-1");
  expect(q.since).toBe(new Date(2026, 10, 1).toISOString());
  // The end date is inclusive: entries before the next day's start.
  expect(q.until).toBe(new Date(2026, 11, 1).toISOString());
  expect(dayStartIso("not a date")).toBeNull();
});

test("formats short and full times", () => {
  const now = new Date(2026, 10, 26, 15, 0);
  expect(shortTime(new Date(2026, 10, 26, 14, 59, 40).toISOString(), now)).toBe("Now");
  expect(shortTime(new Date(2026, 10, 26, 14, 45).toISOString(), now)).toBe("15m");
  expect(shortTime(new Date(2026, 10, 26, 12, 0).toISOString(), now)).toBe("3h");
  expect(shortTime(new Date(2026, 10, 25, 9, 0).toISOString(), now)).toBe("Yesterday");
  expect(shortTime(new Date(2026, 10, 19, 9, 0).toISOString(), now)).toBe("Nov 19");
  expect(shortTime(new Date(2025, 11, 3, 9, 0).toISOString(), now)).toBe("Dec 3, 2025");
  expect(formatActivityTime("2026-11-26T09:15:00Z")).toMatch(/^November 26, 2026/);
});
