import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import FileAccordionList from "../FileAccordionList";

const file = {
  key: "rainfall.csv-12-1",
  file: { name: "rainfall.csv", size: 12 },
  basename: "rainfall",
  extension: "csv",
  title: "rainfall.csv",
  description: "",
  format: "csv",
  provenance: "",
  source: "",
  permissions: "CC BY: Attribution",
  citeAs: "",
  groundtruthed: "no",
  temporalFrom: "",
  temporalTo: "",
  duration: 0,
  geography: "",
  errors: {},
  status: "",
};

test("permissions dropdown includes the government open data licence", () => {
  render(
    <MemoryRouter>
      <FileAccordionList
        files={[file]}
        openKeys={new Set([file.key])}
        onToggle={() => {}}
        onRemove={() => {}}
        onText={() => {}}
        onField={() => {}}
      />
    </MemoryRouter>
  );

  expect(
    screen.getByRole("option", { name: "GODL: Government Open Data License" })
  ).toBeInTheDocument();
});
