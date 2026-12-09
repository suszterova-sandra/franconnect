/**
 * 9.5 Panel stack: ONE container with several panels; each panel has its own layout and number of visualizations
 * (native InsightViews of the workspace), and they share the container's filters.
 */
import { useMemo, useState } from "react";
import { InsightView } from "@gooddata/sdk-ui-ext";
import { AttributeFilterButton } from "@gooddata/sdk-ui-filters";
import { idRef, newNegativeAttributeFilter, type IAttributeFilter, type IFilter } from "@gooddata/sdk-model";
import { YEAR_OPTIONS, pnlYear } from "./gd";

type Item = { id: string; w: number; h: number };
const PANELS: { id: string; title: string; items: Item[] }[] = [
  { id: "overview", title: "Overview", items: [
    { id: "pnl_kpi_revenue", w: 4, h: 150 }, { id: "pnl_kpi_total_costs", w: 4, h: 150 }, { id: "pnl_kpi_ebitda", w: 4, h: 150 },
    { id: "pnl_kpi_gross_profit", w: 4, h: 150 }, { id: "pnl_kpi_operating_income", w: 4, h: 150 }, { id: "pnl_kpi_net_profit", w: 4, h: 150 },
    { id: "pnl_kpi_gross_profit_margin", w: 3, h: 140 }, { id: "pnl_kpi_ebitda_margin", w: 3, h: 140 },
    { id: "pnl_kpi_operating_income_margin", w: 3, h: 140 }, { id: "pnl_kpi_net_profit_margin", w: 3, h: 140 },
    { id: "pnl_bridge", w: 8, h: 380 }, { id: "pnl_revenue_mix", w: 4, h: 380 },
    { id: "pnl_revenue_costs_ebitda_trend", w: 6, h: 360 }, { id: "pnl_margin_trends", w: 6, h: 360 },
  ] },
  { id: "cost", title: "Cost analysis", items: [
    { id: "pnl_kpi_total_costs", w: 3, h: 170 }, { id: "pnl_cost_structure", w: 9, h: 320 },
    { id: "pnl_cards_costs_categories", w: 12, h: 420 },
    { id: "pnl_costs_by_category_monthly", w: 6, h: 360 }, { id: "pnl_costs_lines_summary", w: 6, h: 360 },
  ] },
  { id: "location", title: "Location details", items: [
    { id: "pnl_cards_segments", w: 12, h: 420 },
    { id: "pnl_top10_units_revenue", w: 6, h: 380 }, { id: "pnl_revenue_ebitda_by_segment", w: 6, h: 380 },
    { id: "pnl_grid_region_revenue_cost_yoy", w: 12, h: 360 },
  ] },
];
const TITLES: Record<string, string> = {
  pnl_kpi_revenue: "Total Revenue", pnl_kpi_total_costs: "Total Costs", pnl_kpi_ebitda: "EBITDA", pnl_kpi_gross_profit: "Gross Profit",
  pnl_kpi_operating_income: "Operating Income", pnl_kpi_net_profit: "Net Profit", pnl_kpi_gross_profit_margin: "GP Margin",
  pnl_kpi_ebitda_margin: "EBITDA Margin", pnl_kpi_operating_income_margin: "Operating Margin", pnl_kpi_net_profit_margin: "Net Margin",
  pnl_bridge: "P&L Bridge – Revenue to Net Profit", pnl_revenue_mix: "Revenue Mix", pnl_revenue_costs_ebitda_trend: "Revenue vs Costs vs EBITDA",
  pnl_margin_trends: "Margin Trends", pnl_cost_structure: "Cost Structure", pnl_cards_costs_categories: "Cost Categories",
  pnl_costs_by_category_monthly: "Costs by Category (Monthly)", pnl_costs_lines_summary: "Cost Lines – Total, YOY, Share",
  pnl_cards_segments: "All Segments", pnl_top10_units_revenue: "Top 10 Units by Revenue", pnl_revenue_ebitda_by_segment: "Revenue & EBITDA by Segment",
  pnl_grid_region_revenue_cost_yoy: "Revenue & Cost – Current vs Prior Year by Region",
};

const all = (label: string): IAttributeFilter => newNegativeAttributeFilter(idRef(label, "displayForm"), []);

export function Panels({ filters: dash, embedded }: { filters?: IFilter[]; embedded?: boolean } = {}) {
  const [panel, setPanel] = useState(PANELS[0].id);
  const [year, setYear] = useState(0);
  const [region, setRegion] = useState<IAttributeFilter>(all("pnl_region"));
  const [segment, setSegment] = useState<IAttributeFilter>(all("pnl_segment_name"));
  const filters: IFilter[] = useMemo(() => dash ?? [pnlYear(year), region, segment], [dash, year, region, segment]);
  const p = PANELS.find((x) => x.id === panel)!;

  return (
    <section className={embedded ? "req-body" : "page"}>
      {!embedded && <>
      <h1>Panel Stack</h1>
      <p className="sub">
        One container, several panels – each with its own layout and number of native GoodData visualizations (14, 5 and 4
        here). Switching panels keeps the page and the container's filters in place.
      </p></>}
      <div className={embedded ? "" : "card"}>
        {!dash && <div className="toolbar flat">
          <label>Year<select value={year} onChange={(e) => setYear(+e.target.value)}>
            {YEAR_OPTIONS.map((y) => <option key={y.offset} value={y.offset}>{y.label}</option>)}</select></label>
          <AttributeFilterButton filter={region} onApply={(f) => setRegion(f as IAttributeFilter)} title="Region" />
          <AttributeFilterButton filter={segment} onApply={(f) => setSegment(f as IAttributeFilter)} title="Segment" />
        </div>}
        <div className="tabs">
          {PANELS.map((x) => (
            <button key={x.id} className={x.id === panel ? "on" : ""} onClick={() => setPanel(x.id)}>
              {x.title} <span className="count">{x.items.length}</span>
            </button>
          ))}
        </div>
        <div className="grid12" key={panel + JSON.stringify(dash ?? null)}>
          {p.items.map((it) => (
            <div key={it.id} className="viz" style={{ gridColumn: `span ${it.w}`, height: it.h }}>
              <div className="viz-title">{TITLES[it.id] ?? it.id}</div>
              <div className="viz-body"><InsightView insight={it.id} filters={filters} /></div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
