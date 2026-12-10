import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import VectorMapViewer from "../VectorMapViewer";

jest.mock("maplibre-gl/dist/maplibre-gl.css", () => ({}), { virtual: true });
jest.mock("maplibre-gl", () => ({ addProtocol: jest.fn() }), { virtual: true });
jest.mock(
  "react-map-gl/maplibre",
  () => {
    const React = require("react");
    return {
      Map: ({ children }) => <div data-testid="map">{children}</div>,
      Source: ({ children, id, tiles }) => (
        <div data-testid={`source-${id}`} data-tiles={tiles ? tiles[0] : ""}>
          {children}
        </div>
      ),
      Layer: ({ id, layout, beforeId }) => (
        <span
          data-testid={`layer-${id}`}
          data-visibility={layout ? layout.visibility : "visible"}
          data-before={beforeId || ""}
        />
      ),
    };
  },
  { virtual: true }
);
jest.mock(
  "flatgeobuf",
  () => ({
    geojson: {
      deserialize: async function* deserialize() {
        yield { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [77.6, 12.9] } };
      },
    },
  }),
  { virtual: true }
);

const TITILER = "/titiler/cog";

// bbox and wucs are vector layers; multi-file is a raster table, as in a real GeoPackage.
const layers = [
  { name: "bbox", kind: "vector", format: "flatgeobuf", feature_count: 1, access_url: "https://s/1.fgb" },
  { name: "wucs", kind: "vector", format: "flatgeobuf", feature_count: 1250, access_url: "https://s/2.fgb" },
  { name: "multi-file", kind: "raster", format: "cog", feature_count: null, access_url: "https://s/3.tif" },
];

function json(body, ok = true) {
  return Promise.resolve({
    ok,
    status: ok ? 200 : 500,
    json: async () => body,
    headers: { get: () => "application/json" },
  });
}

beforeEach(() => {
  jest.spyOn(global, "fetch").mockImplementation((url) => {
    if (url.startsWith(`${TITILER}/WebMercatorQuad/tilejson.json`)) {
      return json({ bounds: [77.1, 16.2, 77.2, 16.3], maxzoom: 14 });
    }
    if (url.startsWith(`${TITILER}/info`)) return json({ count: 1, dtype: "uint8", colorinterp: ["gray"] });
    if (url.startsWith(`${TITILER}/statistics`)) {
      return json({ b1: { min: 0, max: 10, percentile_2: 1, percentile_98: 9, valid_pixels: 100 } });
    }
    if (url.endsWith("broken.fgb")) return Promise.resolve({ ok: false, status: 403 });
    return Promise.resolve({ ok: true, status: 200, body: null, arrayBuffer: async () => new ArrayBuffer(0) });
  });
});

afterEach(() => jest.restoreAllMocks());

test("base maps are radio buttons and every layer, raster included, is a checkbox", async () => {
  render(<VectorMapViewer layers={layers} titilerUrl={TITILER} />);
  const map = await screen.findByTestId("map");

  // Base maps: one at a time, like Leaflet's base layers.
  const osm = screen.getByRole("radio", { name: "OpenStreetMap" });
  const topo = screen.getByRole("radio", { name: "OpenTopoMap" });
  expect(osm).toBeChecked();
  expect(screen.getByTestId("layer-base-osm-layer")).toHaveAttribute("data-visibility", "visible");
  fireEvent.click(topo);
  expect(topo).toBeChecked();
  expect(screen.getByTestId("layer-base-topo-layer")).toHaveAttribute("data-visibility", "visible");
  expect(screen.getByTestId("layer-base-osm-layer")).toHaveAttribute("data-visibility", "none");

  // Layers: each on its own checkbox.
  expect(screen.getByText("Layers")).toBeInTheDocument();
  expect(screen.getByText("(3 of 3 shown)")).toBeInTheDocument();
  const raster = screen.getByRole("checkbox", { name: /multi-file/ });
  expect(raster).toBeChecked();
  expect(screen.getByText("Raster")).toBeInTheDocument();
  expect(screen.getByText("1,250")).toBeInTheDocument();
  const tiles = within(map).getByTestId("source-viz-2-raster").getAttribute("data-tiles");
  expect(tiles).toContain(`${TITILER}/tiles/WebMercatorQuad/{z}/{x}/{y}.png?url=`);
  expect(tiles).toContain("colormap_name=viridis");

  fireEvent.click(raster);
  expect(screen.getByTestId("layer-viz-2-raster-layer")).toHaveAttribute("data-visibility", "none");
  expect(screen.getByText("(2 of 3 shown)")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: /bbox/ }));
  expect(screen.getByTestId("layer-viz-0-fill")).toHaveAttribute("data-visibility", "none");

  fireEvent.click(screen.getByRole("button", { name: "Hide all" }));
  expect(screen.getByTestId("layer-viz-1-circle")).toHaveAttribute("data-visibility", "none");
  fireEvent.click(screen.getByRole("button", { name: "Show all" }));
  expect(screen.getByRole("checkbox", { name: /bbox/ })).toBeChecked();
});

test("rasters draw under vectors whatever order they load in", async () => {
  render(<VectorMapViewer layers={layers} titilerUrl={TITILER} />);
  await screen.findByTestId("map");
  expect(screen.getByTestId("layer-viz-2-raster-layer")).toHaveAttribute("data-before", "z-raster-top");
  expect(screen.getByTestId("layer-viz-0-fill")).toHaveAttribute("data-before", "z-vector-top");
  expect(screen.getByTestId("layer-base-osm-layer")).toHaveAttribute("data-before", "z-base-top");
});

test("the control folds into a layers button and opens again", async () => {
  render(<VectorMapViewer layers={layers} titilerUrl={TITILER} />);
  await screen.findByTestId("map");
  fireEvent.click(screen.getByRole("button", { name: "Hide the layers list" }));
  expect(screen.queryByRole("radio", { name: "OpenStreetMap" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Layers (3 of 3 shown)" }));
  expect(screen.getByRole("radio", { name: "OpenStreetMap" })).toBeInTheDocument();
});

test("a layer that fails is shown as unavailable and the rest still draw", async () => {
  const withBroken = [...layers.slice(0, 2), { name: "broken", kind: "vector", format: "flatgeobuf", access_url: "https://s/broken.fgb" }];
  render(<VectorMapViewer layers={withBroken} titilerUrl={TITILER} layersNotShown={["attrs"]} />);
  await screen.findByTestId("map");
  expect(screen.getByRole("checkbox", { name: /broken/ })).toBeDisabled();
  expect(screen.getByText("Could not load")).toBeInTheDocument();
  expect(screen.getByText(/Not shown: attrs/)).toBeInTheDocument();
});

test("a single-layer file still gets the base map choice", async () => {
  render(<VectorMapViewer url="https://s/1.fgb" format="flatgeobuf" />);
  await screen.findByTestId("map");
  expect(screen.getByRole("radio", { name: "OpenStreetMap.HOT" })).toBeInTheDocument();
  expect(screen.getByRole("checkbox", { name: /This file/ })).toBeChecked();
  expect(screen.queryByRole("button", { name: "Show all" })).not.toBeInTheDocument();
});

test("an error is shown when no layer loads", async () => {
  const broken = { name: "broken", kind: "vector", format: "flatgeobuf", access_url: "https://s/broken.fgb" };
  render(<VectorMapViewer layers={[broken, { ...broken, name: "also broken" }]} />);
  await waitFor(() =>
    expect(screen.getByText("None of this file's layers could be loaded.")).toBeInTheDocument()
  );
});
