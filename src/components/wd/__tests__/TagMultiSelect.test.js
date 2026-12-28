import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import TagMultiSelect from "../TagMultiSelect";
import { jsonResponse } from "../../../testUtils";

test("focusing the tag field suggests prepopulated tags with topics", async () => {
  global.fetch = jest.fn(() =>
    jsonResponse({
      suggestions: [
        { tag: "aeroponics", label: "aeroponics", topic: "Agriculture" },
        { tag: "water", label: "water", topic: "NA" },
      ],
    })
  );

  render(<TagMultiSelect value={[]} onChange={() => {}} />);
  fireEvent.focus(screen.getByPlaceholderText(/search tags or add a custom tag/i));

  expect(await screen.findByText("Suggested tags")).toBeInTheDocument();
  expect(screen.getByRole("option", { name: /aeroponics/i })).toBeInTheDocument();
  expect(screen.getByText("Agriculture")).toBeInTheDocument();
  expect(screen.getByRole("option", { name: /^water$/i })).toBeInTheDocument();
  expect(screen.queryByText("NA")).not.toBeInTheDocument();

  await waitFor(() => {
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining("/api/tags/suggest?q=&limit=12"),
      expect.objectContaining({ credentials: "include" })
    );
  });
});
