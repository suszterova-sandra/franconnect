/**
 * Custom components placed INSIDE the dashboard tabs of the app (DashboardView renders them as extra
 * sections next to the GoodData visualizations of the tab). Each receives the tab's current filters.
 */
import type { ReactNode } from "react";
import type { IFilter } from "@gooddata/sdk-model";
import { Cards } from "./Cards";
import { Columns } from "./Columns";
import { CompoundGrid } from "./CompoundGrid";
import { Explorer } from "./Explorer";
import { MapSearch } from "./MapSearch";
import { Panels } from "./Panels";

export type Req = {
  key: string;
  dashboard: string;
  tab: string;
  /** page of the tab ("Page · Section" section titles in GoodData); omit for tabs without pages */
  page?: string;
  code: string;
  title: string;
  description: string;
  /** "top" = first section of the tab, "end" = last, or the index of the section it is inserted before */
  at: "top" | "end" | number;
  /** date dataset the dashboard date filter is applied to */
  date: string;
  /** the controls stay in the section card, the results (table, chart) are separate tiles below it */
  split?: boolean;
  /** GoodData widgets (visualization or widget ids) this requirement replaces – hidden in the app */
  replaces?: string[];
  render: (filters: IFilter[], api: { setArea?: (a: { ids: string[]; label: string } | undefined) => void }) => ReactNode;
};

export const PLACEMENT: Req[] = [
  // ---------------- Lead Activity
  {
    key: "la_cards", replaces: ["la_cards_status_category"], dashboard: "la_lead_activity", tab: "overview", code: "9.2 · 9.4", at: 1, date: "la_inquiry_date",
    title: "Dynamic KPI cards", description: "One card per value that has data in the chosen dimension – the designer picks the metric and the dimension, the number of cards follows the data. Click a card to open its information window.",
    render: (f) => <Cards embedded domain="lead" initialMetric="leads" initialDim="la_status_category" filters={f} />,
  },
  {
    key: "la_columns", replaces: ["la_lead_list"], dashboard: "la_lead_activity", tab: "self_service", page: "Lead List", code: "9.6", at: "top", date: "la_inquiry_date",
    title: "Lead list – choose your columns", description: "Lead is mandatory; tick the columns and measures to show. The table re-queries with exactly those columns and follows the dashboard filters.",
    render: (f) => <Columns embedded filters={f} />,
  },
  {
    key: "la_explorer", split: true, replaces: ["sw_la_explore"], dashboard: "la_lead_activity", tab: "self_service", page: "Explore", code: "9.7", at: "top", date: "la_inquiry_date",
    title: "Attribute & metric selectors", description: "Pick any dimensions to group by and any governed lead metrics – the table and chart re-aggregate. Add Lead to go down to record level.",
    render: (f) => <Explorer embedded domain="lead" filters={f} />,
  },
  // ---------------- P&L
  {
    key: "pnl_cards_rev", replaces: ["pnl_cards_revenue_categories"], dashboard: "pnl_corporate_view", tab: "pnl_overview", page: "Revenue", code: "9.2 · 9.4", at: 1, date: "pnl_month",
    title: "Dynamic revenue cards", description: "One card per revenue category that has data for this tenant (current vs prior year). Click a card for the units behind it.",
    render: (f) => <Cards embedded domain="pnl" initialMetric="rev" initialDim="pnl_category_name" filters={f} />,
  },
  {
    key: "pnl_cards_cost", replaces: ["pnl_cards_costs_categories"], dashboard: "pnl_corporate_view", tab: "pnl_overview", page: "Costs", code: "9.2 · 9.4", at: 1, date: "pnl_month",
    title: "Dynamic cost cards", description: "One card per cost category that has data – switch the dimension and the cards follow. Click a card for the units behind it.",
    render: (f) => <Cards embedded domain="pnl" initialMetric="cost" initialDim="pnl_category_name" filters={f} />,
  },
  {
    key: "pnl_cg_rev", replaces: ["pnl_cg_revenue"], dashboard: "pnl_corporate_view", tab: "pnl_overview", page: "Revenue", code: "12", at: "end", date: "pnl_month",
    title: "Compound grid – Revenue", description: "Dynamic compound grid: opens in the MicroStrategy layout (every revenue line by month, then Total, YoY % and % of revenue once at the end). ⚙ Customize grid adds or reorders row attributes, switches months / quarters / years and picks the measures per period and after the periods – subtotals on every level. Click a value for the units behind it.",
    render: (f) => <CompoundGrid side="revenue" filters={f} />,
  },
  {
    key: "pnl_cg_cost", replaces: ["pnl_cg_costs"], dashboard: "pnl_corporate_view", tab: "pnl_overview", page: "Costs", code: "12", at: "end", date: "pnl_month",
    title: "Compound grid – Costs", description: "Dynamic compound grid: opens in the MicroStrategy layout (every cost line by month, then Total, YoY % – red = costs up – and % of costs once at the end). ⚙ Customize grid adds or reorders row attributes, switches months / quarters / years and picks the measures per period and after the periods – subtotals on every level. Click a value for the units behind it.",
    render: (f) => <CompoundGrid side="costs" filters={f} />,
  },
  {
    key: "pnl_map", replaces: ["pnl_unit_map"], dashboard: "pnl_corporate_view", tab: "units", page: "Rankings", code: "9.1", at: "top", date: "pnl_month",
    title: "Location search – radius & drawn area", description: "Search a place, pick a radius or draw an area – the units inside filter the whole dashboard (every tab), and are listed here with their P&L.",
    render: (f, api) => <MapSearch embedded filters={f} onArea={api.setArea} />,
  },
  {
    key: "pnl_panels", dashboard: "pnl_corporate_view", tab: "units", page: "Segments", code: "9.5", at: "end", date: "pnl_month",
    title: "Panel stack", description: "One container with three panels (14, 5 and 4 visualizations, each with its own layout). Switching panels keeps the filters in place.",
    render: (f) => <Panels embedded filters={f} />,
  },
  {
    key: "pnl_explorer", split: true, replaces: ["sw_pnl_explore"], dashboard: "pnl_corporate_view", tab: "self_service", code: "9.7", at: "top", date: "pnl_month",
    title: "Attribute & metric selectors", description: "Pick any dimensions and governed P&L metrics – the table and chart re-aggregate. Add Unit to go down to record level.",
    render: (f) => <Explorer embedded domain="pnl" filters={f} />,
  },
];
