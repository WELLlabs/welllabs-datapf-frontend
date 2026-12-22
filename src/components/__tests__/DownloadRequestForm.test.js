import { render, screen, fireEvent } from "@testing-library/react";
import {
  DownloadRequestModal,
  resetDownloadFormMemory,
} from "../DownloadRequestForm";
import { jsonResponse } from "../../testUtils";

const target = { datasetId: "ds-1", fileId: "f-1", title: "rainfall.csv" };

function fill() {
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: " Meera N " } });
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "meera@example.org" } });
  fireEvent.change(screen.getByLabelText("Organisation"), { target: { value: "River Trust" } });
  fireEvent.change(screen.getByLabelText("Purpose"), { target: { value: "Flood study" } });
}

beforeEach(() => {
  resetDownloadFormMemory();
  window.localStorage.clear();
});

afterEach(() => {
  jest.restoreAllMocks();
});

test("every field is required and the email is checked", () => {
  const fetchMock = jest.spyOn(global, "fetch");
  render(<DownloadRequestModal target={target} onDone={jest.fn()} onCancel={jest.fn()} />);
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "meera" } });
  fireEvent.click(screen.getByRole("button", { name: /Continue to download/ }));
  expect(screen.getByText("Enter your name.")).toBeInTheDocument();
  expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument();
  expect(screen.getByLabelText("Purpose")).toHaveAttribute("aria-invalid", "true");
  expect(fetchMock).not.toHaveBeenCalled();
});

test("sends the form and hands back its ID", async () => {
  const fetchMock = jest
    .spyOn(global, "fetch")
    .mockImplementation(() => jsonResponse({ download_request_id: "req-1" }, { status: 201 }));
  const onDone = jest.fn();
  render(<DownloadRequestModal target={target} onDone={onDone} onCancel={jest.fn()} />);
  fill();
  fireEvent.click(screen.getByRole("button", { name: /Continue to download/ }));
  await screen.findByRole("button", { name: /Saving/ }).catch(() => {});
  await new Promise((r) => setTimeout(r, 0));
  expect(onDone).toHaveBeenCalledWith("req-1");
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("/api/download_request");
  expect(JSON.parse(init.body)).toEqual({
    name: "Meera N",
    email: "meera@example.org",
    organisation: "River Trust",
    purpose: "Flood study",
    dataset_id: "ds-1",
    file_id: "f-1",
  });
  // Not remembered on the device unless asked.
  expect(window.localStorage.getItem("odp.downloadForm")).toBeNull();
});

test("a second download on the page starts filled in", async () => {
  jest.spyOn(global, "fetch").mockImplementation(() => jsonResponse({ download_request_id: "req-1" }));
  const { unmount } = render(
    <DownloadRequestModal target={target} onDone={jest.fn()} onCancel={jest.fn()} />
  );
  fill();
  fireEvent.click(screen.getByLabelText("Remember my details on this device"));
  fireEvent.click(screen.getByRole("button", { name: /Continue to download/ }));
  await new Promise((r) => setTimeout(r, 0));
  unmount();
  expect(JSON.parse(window.localStorage.getItem("odp.downloadForm")).organisation).toBe("River Trust");

  render(<DownloadRequestModal target={target} onDone={jest.fn()} onCancel={jest.fn()} />);
  expect(screen.getByLabelText("Organisation")).toHaveValue("River Trust");
});

test("shows the server's message and Escape cancels", async () => {
  jest
    .spyOn(global, "fetch")
    .mockImplementation(() => jsonResponse({ detail: "Dataset not found" }, { ok: false, status: 404 }));
  const onCancel = jest.fn();
  render(<DownloadRequestModal target={target} onDone={jest.fn()} onCancel={onCancel} />);
  fill();
  fireEvent.click(screen.getByRole("button", { name: /Continue to download/ }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Dataset not found");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(onCancel).toHaveBeenCalled();
});

test("people with an account can sign in instead and come back here", () => {
  window.history.pushState({}, "", "/dataset-info?dataset_id=ds-1");
  render(<DownloadRequestModal target={target} onDone={jest.fn()} onCancel={jest.fn()} />);
  expect(screen.getByText(/Already have an account\?/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
    "href",
    `/signin?next=${encodeURIComponent("/dataset-info?dataset_id=ds-1")}`
  );
});
