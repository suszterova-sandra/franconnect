/**
 * 9.1 Location search: search a place, pick a radius or draw an area, list the units inside.
 * GoodData has no native radius / polygon selection, so the selection map is Leaflet (OpenStreetMap); the unit
 * coordinates come from GoodData (useExecutionDataView on the governed model) and the result is shown with native
 * GoodData components (PivotTable + BarChart) filtered to the selected units.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useExecutionDataView } from "@gooddata/sdk-ui";
import { BarChart } from "@gooddata/sdk-ui-charts";
import { isDateFilter, newMeasureSort, type IFilter } from "@gooddata/sdk-model";
import { YEAR_OPTIONS, attr, inFilter, metric, pnlYear } from "./gd";

const money = (v: number) => {
  const a = Math.abs(v);
  const sg = v < 0 ? "-" : "";
  const n = a >= 1e6 ? (a / 1e6).toFixed(1) + "M" : a >= 1e3 ? (a / 1e3).toFixed(1) + "K" : a.toFixed(0);
  return sg + "$" + n;
};
declare const L: any; // Leaflet + Leaflet.draw from index.html

type Unit = { id: string; name: string; center: string; city: string; lat: number; lng: number };
const toRad = (d: number) => (d * Math.PI) / 180;
const miles = (a: [number, number], b: [number, number]) => {
  const dLat = toRad(b[0] - a[0]), dLng = toRad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.sqrt(h));
};
const inPoly = (p: [number, number], poly: [number, number][]) => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i], [yj, xj] = poly[j];
    if (xi > p[1] !== xj > p[1] && p[0] < ((yj - yi) * (p[1] - xi)) / (xj - xi) + yi) inside = !inside;
  }
  return inside;
};

const isAreaFilter = (f: any) => f?.positiveAttributeFilter?.displayForm?.identifier === "pnl_unit";

export function MapSearch({ filters: dash0, embedded, onArea }: {
  filters?: IFilter[]; embedded?: boolean; onArea?: (a: { ids: string[]; label: string } | undefined) => void;
} = {}) {
  // the dashboard filters without the map area itself (the map always shows every unit)
  const dash = dash0?.filter((f) => !isAreaFilter(f));
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<any>();
  const layers = useRef<{ markers?: any; circle?: any; drawn?: any; fg?: any }>({});
  const [center, setCenter] = useState<[number, number]>([39.5, -98.35]);
  const [radius, setRadius] = useState(0); // 0 = all units until a place is searched / an area is drawn
  const [poly, setPoly] = useState<[number, number][]>();
  const [q, setQ] = useState("");
  const [year, setYear] = useState(0);
  const [msg, setMsg] = useState("");

  // unit coordinates from the governed model (all units with coordinates, any year)
  // the Redshift source allows few connections – a query refused for that is retried (DATA_SOURCE_UNREACHABLE)
  const [retry, setRetry] = useState(0);
  const { result, status } = useExecutionDataView({
    execution: { seriesBy: [metric("pnl_units", "Units")], slicesBy: [attr("pnl_unit"), attr("pnl_unit_name"), attr("pnl_center_name"),
      attr("pnl_city"), attr("pnl_unit_lat"), attr("pnl_unit_lng")], filters: (dash ?? []).filter((f) => !isDateFilter(f)) },
  }, [JSON.stringify(dash ?? null), retry]);
  const units: Unit[] = useMemo(() => !result ? [] : result.data().slices().toArray().map((s) => {
    const t = s.sliceTitles();
    return { id: t[0] ?? "", name: t[1] ?? "", center: t[2] ?? "", city: t[3] ?? "", lat: parseFloat(t[4] ?? ""), lng: parseFloat(t[5] ?? "") };
  }).filter((u) => isFinite(u.lat) && isFinite(u.lng) && (u.lat !== 0 || u.lng !== 0)), [result]);

  const inside = useMemo(() => units.filter((u) => poly ? inPoly([u.lat, u.lng], poly) : radius === 0 || miles(center, [u.lat, u.lng]) <= radius), [units, poly, center, radius]);
  // the picked area filters the whole dashboard (as a unit filter)
  useEffect(() => {
    if (!onArea || status === "loading" || !units.length) return;
    if (!poly && !radius) return onArea(undefined);
    onArea({ ids: inside.map((x) => x.id), label: `${inside.length} unit${inside.length === 1 ? "" : "s"} ${poly ? "in the drawn area" : `within ${radius} mi`}` });
  }, [inside, poly, radius, status]);

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current).setView(center, 4);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, attribution: "© OpenStreetMap" }).addTo(m);
    layers.current.markers = L.layerGroup().addTo(m);
    layers.current.circle = L.circle(center, { radius: radius * 1609.34, color: "#F29D38", weight: 2, fillOpacity: 0.08 }).addTo(m);
    const fg = new L.FeatureGroup().addTo(m);
    layers.current.fg = fg;
    m.addControl(new L.Control.Draw({ draw: { polygon: true, rectangle: true, circle: false, marker: false, polyline: false, circlemarker: false }, edit: { featureGroup: fg } }));
    m.on(L.Draw.Event.CREATED, (e: any) => {
      fg.clearLayers(); fg.addLayer(e.layer);
      setPoly(e.layer.getLatLngs()[0].map((p: any) => [p.lat, p.lng]));
      layers.current.circle.setStyle({ opacity: 0, fillOpacity: 0 });
    });
    m.on("click", (e: any) => { setCenter([e.latlng.lat, e.latlng.lng]); setRadius((r) => r || 50); });
    map.current = m;
    setTimeout(() => m.invalidateSize(), 300);
    return () => { m.remove(); map.current = undefined; layers.current = {}; };
  }, []);
  useEffect(() => {
    const c = layers.current.circle;
    if (c && !poly) { c.setLatLng(center).setRadius(radius * 1609.34).setStyle({ opacity: radius ? 1 : 0, fillOpacity: radius ? 0.08 : 0 }); }
  }, [center, radius, poly]);
  // a new radius zooms the map to the whole circle
  useEffect(() => {
    const c = layers.current.circle;
    if (c && !poly && radius && map.current) setTimeout(() => { try { map.current?.fitBounds(c.getBounds(), { padding: [16, 16] }); } catch { /* map not sized yet */ } }, 30);
  }, [radius]);

  // the area chip removed on the dashboard → the map selection is cleared too
  const hasArea = !!dash0?.some(isAreaFilter);
  const sawArea = useRef(false);
  useEffect(() => {
    if (hasArea) sawArea.current = true;
    else if (sawArea.current) { sawArea.current = false; resetAll(); }
  }, [hasArea]);

  const search = async () => {
    if (!q.trim()) return;
    const r = await (await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`)).json();
    if (!r.length) { setMsg(`"${q}" not found`); return; }
    setMsg(""); clearArea(); const c: [number, number] = [+r[0].lat, +r[0].lon]; setCenter(c); if (!radius) setRadius(50);
    setTimeout(() => map.current?.fitBounds(layers.current.circle.getBounds()), 50);
  };
  const clearArea = () => { layers.current.fg?.clearLayers(); setPoly(undefined); };
  // "Clear area": back to all units – no radius, no drawn shape, no searched place, no dashboard area filter
  const resetAll = () => {
    clearArea(); setRadius(0); setQ(""); setMsg(""); setCenter([39.5, -98.35]);
    const m = map.current;
    if (m && units.length) m.fitBounds(L.latLngBounds(units.map((u) => [u.lat, u.lng])), { padding: [20, 20] });
    else m?.setView([39.5, -98.35], 4);
  };
  const unitFilter = inFilter("pnl_unit", inside.length ? inside.map((u) => u.id) : ["__none__"]);
  const filters = [unitFilter, ...(dash ?? [pnlYear(year)])];
  // P&L of every unit inside (units without P&L in the period are listed too, with "–")
  const [plRetry, setPlRetry] = useState(0);
  // fetched once for all units (independent of the area) and matched by unit id, so moving the area never waits
  const plFilters = dash ?? [pnlYear(year)];
  const pl = useExecutionDataView({
    execution: { seriesBy: [metric("pnl_revenue", "Revenue"), metric("pnl_ebitda", "EBITDA"), metric("pnl_net_profit", "Net Profit")],
      slicesBy: [attr("pnl_unit")], filters: plFilters },
  }, [year, JSON.stringify(dash ?? null), plRetry]);
  useEffect(() => {
    if (status !== "error" || retry >= 8) return;
    const t = setTimeout(() => setRetry((r) => r + 1), 1500 * (retry + 1));
    return () => clearTimeout(t);
  }, [status, retry]);
  useEffect(() => {
    if (pl.status !== "error" || plRetry >= 8) return;
    const t = setTimeout(() => setPlRetry((r) => r + 1), 1500 * (plRetry + 1));
    return () => clearTimeout(t);
  }, [pl.status, plRetry]);
  const vals = useMemo(() => {
    const m = new Map<string, number[]>();
    if (pl.result) pl.result.data().slices().toArray().forEach((sl) =>
      m.set(sl.sliceTitles()[0] ?? "", sl.dataPoints().map((d) => Number(d.rawValue ?? 0))));
    return m;
  }, [pl.result]);
  const rows = useMemo(() => inside.map((u) => ({ u, v: vals.get(u.id) }))
    .sort((a, b) => (b.v?.[0] ?? -Infinity) - (a.v?.[0] ?? -Infinity) || a.u.name.localeCompare(b.u.name)), [inside, vals]);
  const withData = rows.filter((r) => r.v).length;
  // units that have P&L in the selected period (the map shows every unit with coordinates, any year)
  const hasPl = (id: string) => !!vals.get(id)?.some((x) => x !== 0);
  const plReady = pl.status === "success";
  useEffect(() => {
    const ly = layers.current;
    if (!ly.markers) return;
    ly.markers.clearLayers();
    const ids = new Set(inside.map((u) => u.id));
    // draw units without P&L first, so the ones with data stay on top
    [...units].sort((a, b) => Number(hasPl(a.id)) - Number(hasPl(b.id))).forEach((u) => {
      const inArea = (!!poly || radius > 0) && ids.has(u.id), data = !plReady || hasPl(u.id);
      const v = vals.get(u.id);
      L.circleMarker([u.lat, u.lng], data
        ? { radius: inArea ? 8 : 6, color: "#fff", weight: 1.5, fillColor: inArea ? "#F29D38" : "#0B5CAB", fillOpacity: 0.95 }
        : { radius: inArea ? 5 : 4, color: inArea ? "#F29D38" : "#8A9BB0", weight: 1.5, fillColor: "#fff", fillOpacity: 0.9 })
        .bindPopup(`<b>${u.name} · ${u.center}</b><br>${u.city}<br>${data && v ? `Revenue ${money(v[0])} · EBITDA ${money(v[1])}` : "No P&L in the selected period"}`)
        .addTo(ly.markers);
    });
  }, [units, inside, vals, plReady, poly, radius]); // eslint-disable-line react-hooks/exhaustive-deps
  // nothing with P&L in the area → point to the nearest unit that has P&L
  const nearest = useMemo(() => {
    if (!plReady || withData || !inside.length || poly) return undefined;
    const cands = units.filter((u) => hasPl(u.id));
    if (!cands.length) return undefined;
    const best = cands.reduce((a, b) => (miles(center, [a.lat, a.lng]) <= miles(center, [b.lat, b.lng]) ? a : b));
    return { u: best, d: miles(center, [best.lat, best.lng]) };
  }, [plReady, withData, inside, units, center, poly]); // eslint-disable-line react-hooks/exhaustive-deps
  const plNote = pl.status === "loading" || (pl.status === "error" && plRetry < 8) ? "loading P&L…"
    : pl.status === "error" ? "P&L could not be loaded – the data source is busy" : `${withData} with P&L in the selected period`;

  return (
    <section className={embedded ? "req-body" : "page"}>
      {!embedded && <>
      <h1>Location Search</h1>
      <p className="sub">Search a place, choose a radius (or click the map to move the centre) or draw an area. Unit
        coordinates come from the governed GoodData model; the units inside are shown with native GoodData components.</p></>}
      <div className={embedded ? "toolbar flat" : "toolbar"}>
        <label>Search location<input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && search()} placeholder="e.g. Raleigh, NC" /></label>
        <button className="btn" onClick={search}>Go</button>
        <label>Radius (miles)<select value={radius} onChange={(e) => { setRadius(+e.target.value); clearArea(); }}>
          {[0, 5, 10, 20, 50, 100, 250].map((r) => <option key={r} value={r}>{r || "All units"}</option>)}</select></label>
        {!dash && <label>Year<select value={year} onChange={(e) => setYear(+e.target.value)}>
          {YEAR_OPTIONS.map((y) => <option key={y.offset} value={y.offset}>{y.label}</option>)}</select></label>}
        <button className="btn ghost" onClick={resetAll} disabled={!poly && !radius && !q}>Clear area</button>
        <span className="note">{status === "loading" || (status === "error" && retry < 8) ? "Loading units…" : status === "error" ? "Units could not be loaded – the data source is busy, try again" : `${inside.length} of ${units.length} units ${poly ? "in the drawn area" : (radius ? `within ${radius} miles` : "– search a place, click the map or draw an area")}`} {msg}</span>
      </div>
      <div className="map-grid">
        <div className="card map-card">
          <div ref={el} className="map-el" />
          <div className="map-legend">
            <span><i className="ml-dot" /> P&amp;L in the selected period</span>
            <span><i className="ml-dot none" /> no P&amp;L in the period</span>
            <span><i className="ml-dot in" /> in the area</span>
          </div>
        </div>
        <div className="card map-panel">
          <div className="mp-head">
            <div className="viz-title">Units in the area</div>
            <div className="map-sub">{inside.length} unit{inside.length === 1 ? "" : "s"} · {plNote}</div>
          </div>
          <div className="mp-kpis">
            {["Revenue", "EBITDA", "Net Profit"].map((t, k) => (
              <div key={t} className="mp-kpi"><span>{t}</span><b>{pl.status === "success" ? money(rows.reduce((x, r) => x + (r.v?.[k] ?? 0), 0)) : "…"}</b></div>
            ))}
          </div>
          {nearest && (
            <div className="mp-hint">
              None of the {inside.length} unit{inside.length === 1 ? "" : "s"} in this area has P&amp;L for the selected period.
              The nearest unit with P&amp;L is <b>{nearest.u.name}</b> ({nearest.u.city}, {Math.round(nearest.d)} mi away).
              <button className="link" onClick={() => {
                setCenter([nearest.u.lat, nearest.u.lng]); setQ(nearest.u.city); setMsg("");
                setTimeout(() => { try { map.current?.fitBounds(layers.current.circle.getBounds(), { padding: [16, 16] }); } catch { /* not sized */ } }, 50);
              }}>Move the area there</button>
            </div>
          )}
          {inside.length ? (
            <div className="map-table">
              <table>
                <thead><tr><th>Unit</th><th>Revenue</th><th>EBITDA</th><th>Net Profit</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.u.id} className={r.v ? "" : "nodata"}>
                      <td><div className="mu-name">{r.u.name} <span>{r.u.center}</span></div><div className="mu-city">{r.u.city}{!r.v && pl.status === "success" ? " · no P&L in the period" : ""}</div></td>
                      {[0, 1, 2].map((k) => <td key={k} className={`num${r.v && r.v[k] < 0 ? " neg" : ""}`}>{r.v ? money(r.v[k]) : pl.status === "success" ? "–" : "…"}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <div className="mp-empty">No units in this area – widen the radius, click the map to move the centre or draw a larger area.</div>}
        </div>
      </div>
      <div className="card" style={{ height: 340, marginTop: 14 }}>
        <div className="viz-title">Revenue and EBITDA of the units in the area (units with P&amp;L in the period)</div>
        <div style={{ height: 280 }}>
          <BarChart key={`b${inside.length}|${year}|${center}|${poly?.length}|${JSON.stringify(dash ?? null)}`} measures={[metric("pnl_revenue", "Revenue"), metric("pnl_ebitda", "EBITDA")]}
            viewBy={attr("pnl_center_name", "Center")} filters={filters} sortBy={[newMeasureSort(metric("pnl_revenue", "Revenue"), "desc")]} />
        </div>
      </div>
    </section>
  );
}
