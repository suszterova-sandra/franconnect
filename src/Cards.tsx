/**
 * 9.2 Dynamic KPI cards: the designer picks ONE metric and ONE dimension; the app asks GoodData which values of the
 * dimension have data (in this workspace / tenant, with its data filters) in one execution and renders one card per value.
 * 9.4 Information window: clicking a card opens the records behind it (native InsightView / PivotTable).
 */
import { useMemo, useState } from "react";
import { useExecutionDataView } from "@gooddata/sdk-ui";
import { PivotTable } from "@gooddata/sdk-ui-pivot";
import { InsightView } from "@gooddata/sdk-ui-ext";
import type { IFilter } from "@gooddata/sdk-model";
import { DrillDialog } from "./Interactions";
import { YEAR_OPTIONS, attr, inFilter, metric, pnlYear } from "./gd";

type Domain = "pnl" | "lead";
const METRICS = [
  { k: "rev", t: "P&L amount – revenue lines", m: "pnl_amount_sum", py: "pnl_amount_py", f: [inFilter("pnl_is_revenue", ["Y"])], d: "pnl" as Domain },
  { k: "cost", t: "P&L amount – cost lines", m: "pnl_amount_sum", py: "pnl_amount_py", f: [inFilter("pnl_is_expense", ["Y"])], d: "pnl" as Domain },
  { k: "revenue", t: "Total Revenue", m: "pnl_revenue", py: "pnl_revenue_py", f: [], d: "pnl" as Domain },
  { k: "ebitda", t: "EBITDA", m: "pnl_ebitda", py: "pnl_ebitda_py", f: [], d: "pnl" as Domain },
  { k: "leads", t: "Total Leads", m: "la_total_leads", f: [], d: "lead" as Domain },
  { k: "fr", t: "Forecast Revenue", m: "la_forecast_revenue", f: [], d: "lead" as Domain },
  { k: "cr", t: "Close Rate", m: "la_close_rate", f: [], d: "lead" as Domain },
];
const DIMS: Record<Domain, [string, string][]> = {
  pnl: [["pnl_category_name", "P&L Category"], ["pnl_pl_group", "P&L Group"], ["pnl_kpi_name", "P&L Sub-category"],
        ["pnl_segment_name", "Segment"], ["pnl_region", "Region"], ["pnl_month.month", "Month"]],
  lead: [["la_status_category", "Status Category"], ["la_lead_status", "Lead Status (lifecycle stage)"],
         ["la_lead_source", "Lead Source"], ["la_division", "Division"], ["la_deal_type", "Deal Type"]],
};

export interface CardsProps {
  /** dashboard filters (date + attribute filters of the hosting tab); when set, the own year picker is hidden */
  filters?: IFilter[];
  domain?: Domain;
  initialMetric?: string;
  initialDim?: string;
  embedded?: boolean;
}

export function Cards({ filters, domain, initialMetric = "cost", initialDim, embedded }: CardsProps = {}) {
  const metrics = domain ? METRICS.filter((x) => x.d === domain) : METRICS;
  const [mk, setMk] = useState(initialMetric);
  const m = METRICS.find((x) => x.k === mk)!;
  const [dim, setDim] = useState(initialDim ?? DIMS[m.d][0][0]);
  const [year, setYear] = useState(0);
  const [designer, setDesigner] = useState(false);
  const [open, setOpen] = useState<string>();
  const dimTitle = DIMS[m.d].find((d) => d[0] === dim)?.[1] ?? dim;

  const base: IFilter[] = useMemo(() => [...m.f, ...(filters ?? (m.d === "pnl" ? [pnlYear(year)] : []))], [m, year, filters]);
  // ONE query: the values of the dimension that have data (-> one card each, nothing hardcoded) with value + prior year
  const { result, status, error } = useExecutionDataView(
    { execution: { seriesBy: [metric(m.m, m.t), ...(m.py ? [metric(m.py, "Prior year")] : [])], slicesBy: [attr(dim)], filters: base } },
    [m.k, dim, year, JSON.stringify(filters ?? null)],
  );
  const cards = useMemo(() => {
    if (!result) return [];
    const rows = result.data().slices().toArray().map((sl) => {
      const dp = sl.dataPoints();
      const raw = (i: number) => (dp[i]?.rawValue == null ? null : Number(dp[i].rawValue));
      return { name: sl.sliceTitles()[0] ?? "", v: raw(0), py: raw(1), fmt: dp[0]?.formattedValue() ?? "" };
    }).filter((r) => r.v != null && r.v !== 0);
    const total = rows.reduce((a, r) => a + Math.abs(r.v!), 0) || 1;
    return rows.sort((x, y) => Math.abs(y.v!) - Math.abs(x.v!)).map((r) => ({ ...r, share: Math.abs(r.v!) / total }));
  }, [result]);
  const changeMetric = (k: string) => {
    const nm = metrics.find((x) => x.k === k)!;
    setMk(k);
    if (!DIMS[nm.d].some((d) => d[0] === dim)) setDim(DIMS[nm.d][0][0]);
  };

  return (
    <section className={embedded ? "req-body" : "page"}>
      {!embedded && <>
      <h1>Dynamic KPI Cards</h1>
      <p className="sub">
        The designer picks one metric and one dimension; GoodData returns the values that have data for this tenant and one
        card is rendered per value – 10 cost categories give 10 cards, 6 give 6. Click a card for the records behind it.
      </p></>}
      <div className="cards-bar">
        <span className="note">
          {status === "loading" ? "Loading…" : status === "error" ? String(error?.message) : <><b>{cards.length}</b> cards · {m.t} by {dimTitle}</>}
        </span>
        {designer && (
          <>
            <select className="mini" value={mk} onChange={(e) => changeMetric(e.target.value)} title="Metric">
              {metrics.map((x) => <option key={x.k} value={x.k}>{x.t}</option>)}</select>
            <select className="mini" value={dim} onChange={(e) => setDim(e.target.value)} title="Dimension">
              {DIMS[m.d].map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
          </>
        )}
        {m.d === "pnl" && !filters && (
          <select className="mini" value={year} onChange={(e) => setYear(+e.target.value)}>
            {YEAR_OPTIONS.map((y) => <option key={y.offset} value={y.offset}>{y.label}</option>)}</select>
        )}
        <button className={`ghost-btn ${designer ? "on" : ""}`} onClick={() => setDesigner(!designer)}>⚙ Customize</button>
      </div>
      <div className="kcards">
        {status === "loading" && !cards.length && [0, 1, 2, 3].map((i) => <div key={i} className="kcard tile-wait" />)}
        {cards.map((c) => {
          const pct = c.py ? (c.v! - c.py) / Math.abs(c.py) : null;
          const good = pct == null ? null : (m.k === "cost" ? pct <= 0 : pct >= 0);
          return (
            <button className="kcard" key={c.name} onClick={() => setOpen(c.name)} title="Open the records behind this card">
              <span className="kc-name">{c.name || "(empty)"}</span>
              <span className="kc-val">{compact(c.v!, c.fmt)}</span>
              <span className="kc-meta">
                {pct != null && <span className={`delta ${good ? "up" : "down"}`}>{pct >= 0 ? "▲" : "▼"} {Math.abs(pct * 100).toFixed(1)}%</span>}
                {c.py != null && <span className="kc-py">vs {compact(c.py, c.fmt)} PY</span>}
              </span>
              <span className="kc-bar"><i style={{ width: `${Math.max(2, c.share * 100)}%` }} /></span>
              <span className="kc-share">{(c.share * 100).toFixed(1)}% of total</span>
            </button>
          );
        })}
      </div>

      {!embedded && <>
      <h2 className="h2">The same cards with the GoodData Repeater</h2>
      <p className="sub">The P&amp;L dashboard's cost-category cards (native Repeater visualization), embedded as is.</p>
      <div className="card" style={{ height: 520 }}>
        <InsightView insight="pnl_cards_costs_categories" filters={[pnlYear(year)]} />
      </div></>}

      {open !== undefined && (
        <DrillDialog execConfig={undefined} onClose={() => setOpen(undefined)} onBack={() => undefined}
          steps={[{ kind: "node", title: `${m.t} › ${dimTitle} › ${open || "(empty)"}`, node: m.d === "pnl" ? (
            <PivotTable
              rows={[attr("pnl_unit_name", "Unit"), attr("pnl_center_name", "Center"), attr("pnl_region", "Region")]}
              measures={[metric(m.m, m.t), ...(m.py ? [metric(m.py, "Prior year")] : [])]}
              filters={[...base, inFilter(dim, [open])]}
            />
          ) : (
            <PivotTable
              rows={[attr("la_lead_name", "Lead"), attr("la_lead_owner", "Owner"), attr("la_lead_status", "Status"), attr("la_lead_source", "Source")]}
              measures={[metric("la_forecast_revenue", "Forecast revenue")]}
              filters={[...base, inFilter(dim, [open])]}
            />
          ) }]} />
      )}
    </section>
  );
}

/** $4,932,443 → $4.9M; keeps % / plain formats of the metric */
function compact(v: number, fmt: string): string {
  if (/%/.test(fmt)) return fmt;
  const cur = /^\s*-?\$/.test(fmt) || fmt.includes("$") ? "$" : "";
  const a = Math.abs(v);
  const [d, u] = a >= 1e9 ? [1e9, "B"] : a >= 1e6 ? [1e6, "M"] : a >= 1e3 ? [1e3, "K"] : [1, ""];
  const n = (a / d).toFixed(u && a / d < 100 ? 1 : 0);
  return `${v < 0 ? "-" : ""}${cur}${n}${u}`;
}
