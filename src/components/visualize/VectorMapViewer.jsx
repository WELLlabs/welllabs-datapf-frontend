import React, { useEffect, useMemo, useState } from "react";
import { planRender } from "./RasterMapViewer";

const MAP_STYLE = {
  version: 8,
  sources: {},
  // Slots so base maps sit under rasters, and rasters sit under vectors.
  layers: [
    { id: "z-base-top", type: "background", paint: { "background-opacity": 0 } },
    { id: "z-raster-top", type: "background", paint: { "background-opacity": 0 } },
    { id: "z-vector-top", type: "background", paint: { "background-opacity": 0 } },
  ],
};

const BASE_MAPS = [
  {
    id: "osm",
    label: "OpenStreetMap",
    tiles: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  },
  {
    id: "topo",
    label: "OpenTopoMap",
    tiles: "https://tile.opentopomap.org/{z}/{x}/{y}.png",
  },
  {
    id: "hot",
    label: "OpenStreetMap.HOT",
    tiles: "https://tile.openstreetmap.fr/hot/{z}/{x}/{y}.png",
  },
];

function isRasterFormat(format) {
  const fmt = (format || "").toLowerCase();
  return fmt === "cog" || fmt === "tif" || fmt === "tiff" || fmt === "geotiff";
}

function layerEntries({ url, format, layers }) {
  if (Array.isArray(layers) && layers.length) return layers;
  if (!url) return [];
  const raster = isRasterFormat(format);
  return [
    {
      name: "This file",
      kind: raster ? "raster" : "vector",
      format: format || "flatgeobuf",
      access_url: url,
    },
  ];
}

function boundsFromHeader(header) {
  if (!header) return null;
  const { minLon, minLat, maxLon, maxLat } = header;
  const values = [minLon, minLat, maxLon, maxLat];
  if (!values.every((n) => Number.isFinite(n))) return null;
  if (minLon > maxLon || minLat > maxLat) return null;
  if (minLon === maxLon && minLat === maxLat) return null;
  return [
    [minLon, minLat],
    [maxLon, maxLat],
  ];
}

function bboxOf(geojson) {
  let minX = 180;
  let minY = 90;
  let maxX = -180;
  let maxY = -90;
  const walk = (coords) => {
    if (!Array.isArray(coords)) return;
    if (typeof coords[0] === "number") {
      const [x, y] = coords;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      return;
    }
    coords.forEach(walk);
  };
  (geojson.features || []).forEach((f) => {
    if (f.geometry && f.geometry.coordinates) walk(f.geometry.coordinates);
  });
  if (minX > maxX) return null;
  return [
    [minX, minY],
    [maxX, maxY],
  ];
}

function unionBounds(boxes) {
  const ready = boxes.filter(Boolean);
  if (!ready.length) return null;
  let minX = 180;
  let minY = 90;
  let maxX = -180;
  let maxY = -90;
  ready.forEach(([[w, s], [e, n]]) => {
    if (w < minX) minX = w;
    if (s < minY) minY = s;
    if (e > maxX) maxX = e;
    if (n > maxY) maxY = n;
  });
  if (minX > maxX) return null;
  return [
    [minX, minY],
    [maxX, maxY],
  ];
}

async function loadVector(layer) {
  const fmt = (layer.format || "").toLowerCase();
  if (fmt === "pmtiles") {
    const maplibre = await import("maplibre-gl");
    const pm = await import("pmtiles");
    const { Protocol, PMTiles } = pm;
    const ml = maplibre.default || maplibre;
    if (!window.__pmtilesProtocol) {
      const protocol = new Protocol();
      ml.addProtocol("pmtiles", protocol.tile);
      window.__pmtilesProtocol = true;
    }
    const archive = new PMTiles(layer.access_url);
    const header = await archive.getHeader();
    let layerName = "default";
    try {
      let meta = await archive.getMetadata();
      if (typeof meta === "string") meta = JSON.parse(meta);
      const vectorLayers = meta && (meta.vector_layers || meta.vectorLayers);
      const id = Array.isArray(vectorLayers) && vectorLayers[0] && (vectorLayers[0].id || vectorLayers[0].name);
      if (id) layerName = String(id);
    } catch {
      layerName = "default";
    }
    return {
      pmtilesUrl: `pmtiles://${layer.access_url}`,
      sourceLayer: layerName,
      bounds: boundsFromHeader(header),
    };
  }

  const fgb = await import("flatgeobuf");
  const resp = await fetch(layer.access_url);
  if (!resp.ok) throw new Error(`The file could not be read (HTTP ${resp.status}).`);
  const fc = { type: "FeatureCollection", features: [] };
  const iter = resp.body
    ? fgb.geojson.deserialize(resp.body)
    : fgb.geojson.deserialize(new Uint8Array(await resp.arrayBuffer()));
  for await (const feature of iter) {
    fc.features.push(feature);
    if (fc.features.length >= 100000) break;
  }
  if (!fc.features.length) throw new Error("This file has no features to draw.");
  return { geojson: fc, bounds: bboxOf(fc) };
}

async function loadRaster(layer, titilerUrl) {
  if (!titilerUrl) throw new Error("Raster preview needs TiTiler.");
  const getJson = async (path, extra) => {
    const params = new URLSearchParams({ url: layer.access_url });
    Object.entries(extra || {}).forEach(([k, v]) => {
      (Array.isArray(v) ? v : [v]).forEach((item) => params.append(k, String(item)));
    });
    const resp = await fetch(`${titilerUrl}/${path}?${params.toString()}`);
    if (!resp.ok) {
      const body = await resp.json().catch(() => null);
      const detail = body && typeof body.detail === "string" ? `: ${body.detail}` : "";
      throw new Error(`TiTiler ${path} returned ${resp.status}${detail}`);
    }
    const type = resp.headers && resp.headers.get ? resp.headers.get("content-type") || "" : "";
    if (type.includes("text/html")) {
      throw new Error(`${titilerUrl} is not routed to TiTiler (got an HTML page)`);
    }
    return resp.json();
  };

  const [tilejson, info] = await Promise.all([
    getJson("WebMercatorQuad/tilejson.json").catch(() => null),
    getJson("info").catch(() => null),
  ]);
  if (!tilejson && !info) throw new Error("TiTiler could not open this raster.");
  const plan = await planRender(info || {}, { bidx: 1, rescale: null, getJson });
  if (plan.empty) throw new Error("Nothing to draw.");
  const params = new URLSearchParams({ url: layer.access_url });
  (plan.bands || [1]).forEach((b) => params.append("bidx", String(b)));
  if (plan.rescale) params.set("rescale", plan.rescale);
  if (plan.ramp) params.set("colormap_name", "viridis");
  if (plan.nodata != null) params.set("nodata", String(plan.nodata));
  return {
    tiles: [`${titilerUrl}/tiles/WebMercatorQuad/{z}/{x}/{y}.png?${params.toString()}`],
    bounds: null,
  };
}

function formatCount(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "";
  return n.toLocaleString("en-US");
}

export default function VectorMapViewer({ url, format, layers, titilerUrl, layersNotShown }) {
  const entries = useMemo(() => layerEntries({ url, format, layers }), [url, format, layers]);
  const [mapMod, setMapMod] = useState(null);
  const [states, setStates] = useState([]);
  const [baseId, setBaseId] = useState("osm");
  const [hidden, setHidden] = useState(() => new Set());
  const [panelOpen, setPanelOpen] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const reactMap = await import("react-map-gl/maplibre");
        await import("maplibre-gl/dist/maplibre-gl.css");
        if (!cancelled) setMapMod(reactMap);
      } catch {
        if (!cancelled) setMapMod(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setStates(entries.map(() => ({ status: "loading" })));
    setHidden(new Set());
    (async () => {
      const next = await Promise.all(
        entries.map(async (layer) => {
          try {
            const raster = (layer.kind || "").toLowerCase() === "raster" || isRasterFormat(layer.format);
            const data = raster ? await loadRaster(layer, titilerUrl) : await loadVector(layer);
            return { status: "ready", ...data };
          } catch (e) {
            return { status: "error", message: e && e.message ? e.message : "Could not load" };
          }
        })
      );
      if (!cancelled) setStates(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [entries, titilerUrl]);

  const failedAll = entries.length > 0 && states.length === entries.length && states.every((s) => s.status === "error");
  const loading = entries.length > 0 && (states.length !== entries.length || states.some((s) => s.status === "loading"));
  const shown = states.filter((s, i) => s && s.status === "ready" && !hidden.has(i)).length;
  const several = entries.length > 1;
  const notShown = (Array.isArray(layersNotShown) ? layersNotShown : []).filter(Boolean);

  const bounds = useMemo(() => unionBounds(states.map((s) => s && s.bounds)), [states]);
  const initialView = useMemo(() => {
    if (!bounds) return { longitude: 78.96, latitude: 20.59, zoom: 4 };
    const [[w, s], [e, n]] = bounds;
    if (w === e && s === n) return { longitude: w, latitude: s, zoom: 12 };
    return { bounds, fitBoundsOptions: { padding: 32, maxZoom: 16 } };
  }, [bounds]);

  const hideAll = () => {
    setHidden(new Set(entries.map((_, i) => i).filter((i) => states[i] && states[i].status === "ready")));
  };
  const showAll = () => setHidden(new Set());
  const toggleLayer = (index) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  if (failedAll) {
    return (
      <div className="preview-empty">
        <h3 className="display">Map unavailable</h3>
        <p>None of this file&apos;s layers could be loaded.</p>
      </div>
    );
  }
  if (loading || !mapMod) {
    return (
      <div className="empty">
        <p>Loading map…</p>
      </div>
    );
  }

  const { Map, Source, Layer } = mapMod;
  const summary = `(${shown} of ${entries.length} shown)`;

  return (
    <div className="preview-map" style={{ position: "relative" }}>
      <Map
        mapLib={import("maplibre-gl")}
        mapStyle={MAP_STYLE}
        initialViewState={initialView}
        style={{ width: "100%", height: "70vh", borderRadius: 10 }}
      >
        {BASE_MAPS.map((base) => (
          <Source key={base.id} id={`base-${base.id}`} type="raster" tiles={[base.tiles]} tileSize={256}>
            <Layer
              id={`base-${base.id}-layer`}
              type="raster"
              beforeId="z-base-top"
              layout={{ visibility: baseId === base.id ? "visible" : "none" }}
            />
          </Source>
        ))}
        {entries.map((layer, i) => {
          const state = states[i];
          if (!state || state.status !== "ready") return null;
          const visibility = hidden.has(i) ? "none" : "visible";
          const raster = (layer.kind || "").toLowerCase() === "raster" || isRasterFormat(layer.format);
          if (raster) {
            return (
              <Source key={`raster-${i}`} id={`viz-${i}-raster`} type="raster" tiles={state.tiles} tileSize={256}>
                <Layer
                  id={`viz-${i}-raster-layer`}
                  type="raster"
                  beforeId="z-raster-top"
                  layout={{ visibility }}
                />
              </Source>
            );
          }
          if (state.pmtilesUrl) {
            return (
              <Source key={`pm-${i}`} id={`viz-${i}-vector`} type="vector" url={state.pmtilesUrl}>
                <Layer
                  id={`viz-${i}-fill`}
                  type="fill"
                  source-layer={state.sourceLayer}
                  beforeId="z-vector-top"
                  layout={{ visibility }}
                  filter={["match", ["geometry-type"], ["Polygon", "MultiPolygon"], true, false]}
                  paint={{ "fill-color": "#2563eb", "fill-opacity": 0.25 }}
                />
                <Layer
                  id={`viz-${i}-line`}
                  type="line"
                  source-layer={state.sourceLayer}
                  beforeId="z-vector-top"
                  layout={{ visibility }}
                  paint={{ "line-color": "#1d4ed8", "line-width": 1.5 }}
                />
                <Layer
                  id={`viz-${i}-circle`}
                  type="circle"
                  source-layer={state.sourceLayer}
                  beforeId="z-vector-top"
                  layout={{ visibility }}
                  filter={["match", ["geometry-type"], ["Point", "MultiPoint"], true, false]}
                  paint={{ "circle-radius": 4, "circle-color": "#1d4ed8" }}
                />
              </Source>
            );
          }
          return (
            <Source key={`gj-${i}`} id={`viz-${i}-vector`} type="geojson" data={state.geojson}>
              <Layer
                id={`viz-${i}-fill`}
                type="fill"
                beforeId="z-vector-top"
                layout={{ visibility }}
                filter={["match", ["geometry-type"], ["Polygon", "MultiPolygon"], true, false]}
                paint={{ "fill-color": "#2563eb", "fill-opacity": 0.25 }}
              />
              <Layer
                id={`viz-${i}-line`}
                type="line"
                beforeId="z-vector-top"
                layout={{ visibility }}
                filter={["match", ["geometry-type"], ["Point", "MultiPoint"], false, true]}
                paint={{ "line-color": "#1d4ed8", "line-width": 2 }}
              />
              <Layer
                id={`viz-${i}-circle`}
                type="circle"
                beforeId="z-vector-top"
                layout={{ visibility }}
                filter={["match", ["geometry-type"], ["Point", "MultiPoint"], true, false]}
                paint={{ "circle-radius": 4, "circle-color": "#1d4ed8" }}
              />
            </Source>
          );
        })}
      </Map>

      <div style={panelStyle}>
        {panelOpen ? (
          <>
            <div style={panelHeadStyle}>
              <strong>Layers</strong>
              <button type="button" aria-label="Hide the layers list" onClick={() => setPanelOpen(false)} style={quietBtn}>
                Hide
              </button>
            </div>
            <div>{summary}</div>
            <div style={{ marginTop: 8 }}>
              {BASE_MAPS.map((base) => (
                <label key={base.id} style={rowStyle}>
                  <input
                    type="radio"
                    name="vector-basemap"
                    checked={baseId === base.id}
                    onChange={() => setBaseId(base.id)}
                  />
                  {base.label}
                </label>
              ))}
            </div>
            <div style={{ marginTop: 8 }}>
              {entries.map((layer, i) => {
                const state = states[i];
                const failed = !state || state.status === "error";
                const raster = (layer.kind || "").toLowerCase() === "raster" || isRasterFormat(layer.format);
                const count = formatCount(layer.feature_count);
                return (
                  <label key={`${layer.name}-${i}`} style={rowStyle}>
                    <input
                      type="checkbox"
                      checked={!failed && !hidden.has(i)}
                      disabled={failed}
                      onChange={() => toggleLayer(i)}
                    />
                    <span>{layer.name || "Layer"}</span>
                    {raster && <span>Raster</span>}
                    {count && <span>{count}</span>}
                    {failed && <span>Could not load</span>}
                  </label>
                );
              })}
            </div>
            {several && (
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <button type="button" onClick={hideAll}>Hide all</button>
                <button type="button" onClick={showAll}>Show all</button>
              </div>
            )}
            {notShown.length > 0 && <p style={{ margin: "8px 0 0" }}>Not shown: {notShown.join(", ")}</p>}
          </>
        ) : (
          <button type="button" onClick={() => setPanelOpen(true)}>
            Layers {summary}
          </button>
        )}
      </div>
    </div>
  );
}

const panelStyle = {
  position: "absolute",
  top: 12,
  right: 12,
  zIndex: 2,
  maxWidth: 280,
  padding: 12,
  borderRadius: 8,
  background: "#fff",
  boxShadow: "0 1px 6px rgba(16, 24, 40, 0.16)",
  fontSize: 13,
  lineHeight: 1.4,
};

const panelHeadStyle = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: 8,
};

const rowStyle = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  marginTop: 4,
};

const quietBtn = {
  border: 0,
  background: "transparent",
  cursor: "pointer",
  color: "#475569",
};
