/**
 * 9.7 Dynamic attribute and metric selectors: the viewer picks dimensions (multi) and metrics (single or multi);
 * native GoodData PivotTable + BarChart re-aggregate on the governed metrics, down to record level if wanted.
 */
import { useMemo, useState } from "react";
import { PivotTable } from "@gooddata/sdk-ui-pivot";
import { BarChart } from "@gooddata/sdk-ui-charts";
import { newMeasureSort, type IFilter } from "@gooddata/sdk-model";
import { YEAR_OPTIONS, attr, metric, pnlYear } from "./gd";

const EX = {
  lead: {
    attrs: [["la_country", "Country"], ["la_state", "State"], ["la_city", "City"], ["la_division", "Division"], ["la_lead_status", "Status"],
      ["la_status_category", "Status Category"], ["la_lead_source", "Lead Source"], ["la_lead_source_detail", "Source Detail"],
      ["la_lead_owner", "Lead Owner"], ["la_deal_type", "Deal Type"], ["la_email", "Email"], ["la_mobile", "Mobile"],
      ["la_work_phone", "Work Phone"], ["la_lead_name", "Lead (record level)"]],
    metrics: [["la_total_leads", "Lead count"], ["la_closed_leads", "Closed leads"], ["la_close_rate", "Close rate"],
      ["la_avg_days_to_close", "Avg. days to close"], ["la_forecast_revenue", "Forecast revenue"]],
    defA: ["la_country"], defM: ["la_total_leads"],
  },
  pnl: {
    attrs: [["pnl_region", "Region"], ["pnl_country", "Country"], ["pnl_city", "City"], ["pnl_segment_name", "Segment"], ["pnl_owner", "Owner"],
      ["pnl_unit_type", "Unit Type"], ["pnl_franchise_type", "Ownership Type"], ["pnl_pl_group", "P&L Group"],
      ["pnl_category_name", "Category"], ["pnl_kpi_name", "Sub-category"], ["pnl_month.month", "Month"], ["pnl_unit_name", "Unit (record level)"]],
    metrics: [["pnl_revenue", "Revenue"], ["pnl_total_costs", "Total Costs"], ["pnl_gross_profit", "Gross Profit"], ["pnl_ebitda", "EBITDA"],
      ["pnl_operating_income", "Operating Income"], ["pnl_net_profit", "Net Profit"], ["pnl_amount_sum", "P&L Amount"], ["pnl_units", "Number of units"]],
    defA: ["pnl_region"], defM: ["pnl_revenue"],
  },
} as const;
type Dom = keyof typeof EX;

export function Explorer({ filters: dash, domain, embedded }: { filters?: IFilter[]; domain?: Dom; embedded?: boolean } = {}) {
  const [dom, setDom] = useState<Dom>(domain ?? "lead");
  const [a, setA] = useState<string[]>([...EX[domain ?? "lead"].defA]);
  const [m, setM] = useState<string[]>([...EX[domain ?? "lead"].defM]);
  const [year, setYear] = useState(0);
  const d = EX[dom];
  const switchDom = (x: Dom) => { setDom(x); setA([...EX[x].defA]); setM([...EX[x].defM]); };
  const flip = (list: string[], set: (v: string[]) => void, id: string, keepOne = false) => {
    const n = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
    set(keepOne && !n.length ? [id] : n);
  };
  const title = (id: string) => (d.attrs as readonly (readonly string[])[]).concat(d.metrics as readonly (readonly string[])[]).find((x) => x[0] === id)?.[1];
  const attrs = useMemo(() => a.map((id) => attr(id, title(id))), [a, dom]);
  const measures = useMemo(() => m.map((id) => metric(id, title(id))), [m, dom]);
  const filters = dash ?? (dom === "pnl" ? [pnlYear(year)] : []);
  const key = `${dom}|${a.join(",")}|${m.join(",")}|${year}|${JSON.stringify(dash ?? null)}`;

  return (
    <section className={embedded ? "req-body" : "page"}>
      {!embedded && <>
      <h1>Explorer – Attribute &amp; Metric Selectors</h1>
      <p className="sub">Choose the dimensions to group by and the metrics to show; the native GoodData table and chart
        re-aggregate on the governed metrics. Add the lead / unit to go down to record level.</p></>}
      {!domain && <div className="toolbar">
        <label>Subject<select value={dom} onChange={(e) => switchDom(e.target.value as Dom)}>
          <option value="lead">Leads</option><option value="pnl">P&amp;L</option></select></label>
        {dom === "pnl" && <label>Year<select value={year} onChange={(e) => setYear(+e.target.value)}>
          {YEAR_OPTIONS.map((y) => <option key={y.offset} value={y.offset}>{y.label}</option>)}</select></label>}
      </div>}
      <div className={embedded ? "xp-controls" : "card"}>
        <div className="lbl">Group results by</div>
        <div className="chips">{d.attrs.map(([id, t]) => (
          <span key={id} className={`chip ${a.includes(id) ? "on" : ""}`} onClick={() => flip(a, setA, id)}>{t}</span>))}</div>
        <div className="lbl" style={{ marginTop: 10 }}>Metrics</div>
        <div className="chips">{d.metrics.map(([id, t]) => (
          <span key={id} className={`chip ${m.includes(id) ? "on" : ""}`} onClick={() => flip(m, setM, id, true)}>{t}</span>))}</div>
      </div>
      {a.length === 0 ? <div className="note" style={{ marginTop: 14 }}>Pick at least one attribute.</div> : (
        <div className="row2 xp-results" style={{ marginTop: 14 }}>
          <div className="card" style={{ height: embedded ? 480 : 560 }}><PivotTable key={key} rows={attrs} measures={measures} filters={filters}
            sortBy={[newMeasureSort(measures[0], "desc")]} config={{ columnSizing: { defaultWidth: "autoresizeAll", growToFit: true } }} /></div>
          <div className="card" style={{ height: embedded ? 480 : 560 }}>
            <div className="viz-title">{m.map(title).join(", ")} by {title(a[0])}</div>
            <div style={{ height: embedded ? 420 : 500 }}><BarChart key={key} measures={measures} viewBy={attrs[0]} filters={filters}
              sortBy={[newMeasureSort(measures[0], "desc")]}
              config={{ legend: { enabled: m.length > 1, position: "top" },
                // rates / days / margins on their own axis so they stay readable next to counts and amounts
                secondary_xaxis: { measures: m.filter((id) => /rate|days|margin|pct|percent/i.test(id)) } }} /></div>
          </div>
        </div>
      )}
    </section>
  );
}
