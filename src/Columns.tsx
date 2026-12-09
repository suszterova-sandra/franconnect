/**
 * 9.6 Dynamic column selection: Lead is mandatory; the viewer adds or removes predefined columns and the native
 * GoodData PivotTable re-queries with exactly those attributes (no Analytical Designer needed).
 */
import { useMemo, useState } from "react";
import { PivotTable } from "@gooddata/sdk-ui-pivot";
import { AttributeFilterButton } from "@gooddata/sdk-ui-filters";
import { idRef, newNegativeAttributeFilter, type IAttributeFilter, type IFilter } from "@gooddata/sdk-model";
import { attr, metric } from "./gd";

const COLS: [string, string, boolean?][] = [
  ["la_lead_owner", "Lead Owner", true], ["la_inquiry_date.day", "Inquiry Date", true], ["la_lead_source", "Lead Source", true],
  ["la_division", "Division"], ["la_lead_status", "Lead Status"], ["la_status_category", "Status Category"],
  ["la_lead_rating", "Lead Rating"], ["la_deal_type", "Deal Type"], ["la_country", "Country"], ["la_state", "State"],
  ["la_city", "City"], ["la_email", "Email"], ["la_mobile", "Mobile"], ["la_work_phone", "Work Phone"],
  ["la_lead_source_detail", "Lead Source Detail"], ["la_region", "Region"],
];
const MEASURES: [string, string][] = [["la_forecast_revenue", "Forecast Revenue"], ["la_days_to_close_lead", "Days to Close"],
  ["la_days_in_current_status", "Days in Current Status"]];

export function Columns({ filters, embedded }: { filters?: IFilter[]; embedded?: boolean } = {}) {
  const [on, setOn] = useState<Set<string>>(new Set(COLS.filter((c) => c[2]).map((c) => c[0])));
  const [mOn, setMOn] = useState<Set<string>>(new Set());
  const [status, setStatus] = useState<IAttributeFilter>(newNegativeAttributeFilter(idRef("la_lead_status", "displayForm"), []));
  const toggle = (s: Set<string>, set: (x: Set<string>) => void, id: string) => {
    const n = new Set(s);
    n.has(id) ? n.delete(id) : n.add(id);
    set(n);
  };
  const rows = useMemo(() => [attr("la_lead_name", "Lead"), ...COLS.filter((c) => on.has(c[0])).map(([id, t]) => attr(id, t))], [on]);
  const measures = useMemo(() => MEASURES.filter((m) => mOn.has(m[0])).map(([id, t]) => metric(id, t)), [mOn]);

  return (
    <section className={embedded ? "req-body" : "page"}>
      {!embedded && <>
      <h1>Lead List – Column Selection</h1>
      <p className="sub">Lead is always shown; viewers choose the other columns from a predefined list. The native GoodData
        table re-runs with exactly the selected columns.</p></>}
      <div className={embedded ? "" : "card"}>
        <div className="chips">
          <span className="chip fixed">Lead (mandatory)</span>
          {COLS.map(([id, t]) => (
            <span key={id} className={`chip ${on.has(id) ? "on" : ""}`} onClick={() => toggle(on, setOn, id)}>{t}</span>
          ))}
        </div>
        <div className="chips" style={{ marginTop: 8 }}>
          <span className="note" style={{ marginRight: 6 }}>Measures:</span>
          {MEASURES.map(([id, t]) => (
            <span key={id} className={`chip ${mOn.has(id) ? "on" : ""}`} onClick={() => toggle(mOn, setMOn, id)}>{t}</span>
          ))}
          {!filters && <AttributeFilterButton filter={status} onApply={(f) => setStatus(f as IAttributeFilter)} title="Lead Status" />}
        </div>
      </div>
      <div className={embedded ? "" : "card"} style={{ height: embedded ? 540 : 620, marginTop: 14 }}>
        <PivotTable key={[...on, ...mOn].join("|") + JSON.stringify(filters ?? null)} rows={rows} measures={measures} filters={filters ?? [status]}
          config={{ columnSizing: { defaultWidth: "autoresizeAll" } }} />
      </div>
    </section>
  );
}
