/**
 * GoodData AI in the app:
 *  - "Ask about this", "Summarize", "Summarize this tab" and "Ask AI why" open GoodData's AI Assistant docked on the
 *    right (Chatbot.tsx) with the visualization / dashboard attached and the filters on screen as user context
 *  - KDA: backend.keyDriverAnalysis().computeChangeAnalysis() – which attribute values drove the change between two
 *    periods ("Explain change" in the drill menu; requires "share data with AI" = ENABLE_AI_ON_DATA on the workspace)
 */
import { useEffect, useState } from "react";
import { DialogBase, Overlay, UiIcon } from "@gooddata/sdk-ui-kit";
import { IntlWrapper, useBackendStrict } from "@gooddata/sdk-ui";
import { ClientFormatterFacade } from "@gooddata/number-formatter";
import {
  idRef,
  newAttribute,
  type IFilter,
  type IMeasure,
  type ObjRef,
} from "@gooddata/sdk-model";
import { WORKSPACE } from "./gd";
import { useChatbot } from "./Chatbot";

export type AiRequest = {
  kind: "ask" | "summary";
  /** what the panel is about (visualization or page title) */
  title: string;
  /** active object for the agent */
  object: { id: string; type: "visualization" | "dashboard" };
  /** summary: visualizations (with their filters) to summarize */
  visualizations?: { visualizationId: string; filters: IFilter[] }[];
  /** ask: question to send right away */
  question?: string;
  /** what the user sees: dashboard, its visualizations and the active filters (GoodData user context "view") */
  view?: any;
};
/** the app's AI actions go to GoodData's AI Assistant docked on the right (Chatbot.tsx) */
export function useAi() {
  const chat = useChatbot();
  return (r: AiRequest) => {
    const objects = [{ id: r.object.id, type: r.object.type, title: r.title }];
    const userContext = { activeObject: { ref: idRef(r.object.id), workspaceId: WORKSPACE, type: r.object.type }, ...(r.view ? { view: r.view } : {}) } as any;
    if (r.kind === "summary")
      return chat.ask(r.object.type === "dashboard" ? `Summarize the key takeaways of "${r.title}" with the current filters.`
        : `Summarize "${r.title}" with the current filters.`, objects, userContext);
    chat.ask(r.question ?? `Tell me about "${r.title}" – what stands out?`, objects, userContext);
  };
}

// ------------------------------------------------------------------ key driver analysis
export type KdaRequest = {
  measure: IMeasure;
  measureTitle: string;
  format?: string;
  dateLabel: string;
  granularity: string;
  from: { value: string; label: string };
  to: { value: string; label: string };
  filters: IFilter[];
  /** for "Ask AI" */
  insightId?: string;
  /** business attributes (labels) to analyze – without them the backend picks attributes itself, incl. technical ones */
  attributes?: string[];
};
type Driver = { attr: string; value: string; from: number; to: number; delta: number; significant: boolean };

const fmt = (v: number | undefined, f?: string) =>
  v === undefined || v === null ? "–" : ClientFormatterFacade.formatValue(v, f ?? "#,##0.00").formattedValue ?? String(v);
const fmtDelta = (v: number, f?: string) => (v > 0 ? "+" : "") + fmt(v, f);

export function KdaDialog({ req, onClose }: { req: KdaRequest; onClose: () => void }) {
  const backend = useBackendStrict();
  const ai = useAi();
  const [res, setRes] = useState<{ from?: number; to?: number; drivers: Driver[] }>();
  const [err, setErr] = useState<string>();
  const [all, setAll] = useState(false);

  useEffect(() => {
    const ws = backend.workspace(WORKSPACE);
    const kda = ws.keyDriverAnalysis();
    let live = true;
    (async () => {
      try {
        const r = await kda.computeChangeAnalysis(
          { measure: req.measure, filters: req.filters, attributes: req.attributes?.map((l) => newAttribute(idRef(l, "displayForm"))) },
          { dateAttribute: newAttribute(idRef(req.dateLabel, "displayForm")), granularity: req.granularity as any, from: req.from.value, to: req.to.value },
        );
        // attribute titles + element titles (drivers come back as primary label values)
        const byDf = new Map<string, { ref: ObjRef; values: string[] }>();
        r.keyDrivers.forEach((k) => {
          const id = (k.displayForm as any).identifier;
          if (!byDf.has(id)) byDf.set(id, { ref: k.displayForm, values: [] });
          byDf.get(id)!.values.push(k.value);
        });
        const names = new Map<string, { title: string; values: Map<string, string> }>();
        await Promise.all([...byDf.entries()].map(async ([id, { ref, values }]) => {
          try {
            const a = await ws.attributes().getAttributeByDisplayForm(ref);
            const df = (a.displayForms as any[]).find((d) => (d.ref as any).identifier === id);
            if (!df?.isPrimary || (a.displayForms as any[]).length < 2) { names.set(id, { title: a.title, values: new Map() }); return; }
            const dfl = ((a.displayForms as any[]).find((d) => d.isDefault && !d.isPrimary) ?? (a.displayForms as any[]).find((d) => !d.isPrimary)).ref;
            const els = await ws.attributes().elements().forDisplayForm(dfl)
              .withOptions({ elements: { primaryValues: values } } as any).withLimit(values.length + 5).query();
            names.set(id, { title: a.title, values: new Map(els.items.map((e) => [String(e.uri), String(e.title ?? "(empty)")])) });
          } catch {
            names.set(id, { title: id, values: new Map() });
          }
        }));
        const drivers: Driver[] = r.keyDrivers.map((k) => {
          const n = names.get((k.displayForm as any).identifier);
          return { attr: n?.title ?? "", value: n?.values.get(k.value) ?? (k.value || "(empty)"), from: k.metricValue.from, to: k.metricValue.to,
            delta: k.metricValue.delta, significant: k.isSignificantChange };
        }).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
        if (live) setRes({ from: r.fromValue, to: r.toValue, drivers });
      } catch (e: any) {
        console.warn("kda failed", e);
        if (live) setErr(e?.cause?.response?.data?.detail ?? e?.message ?? String(e));
      }
    })();
    return () => { live = false; };
  }, []);

  const delta = res && res.from !== undefined && res.to !== undefined ? res.to - res.from : undefined;
  const pct = delta !== undefined && res!.from ? delta / Math.abs(res!.from) : undefined;
  const sig = res?.drivers.filter((d) => d.significant) ?? [];
  const shown = (all || !sig.length ? res?.drivers ?? [] : sig).slice(0, all ? 40 : 10);
  const max = Math.max(1, ...shown.map((d) => Math.abs(d.delta)));
  const question = `Why did ${req.measureTitle} change from ${req.from.label} to ${req.to.label}?`;

  return (
    <IntlWrapper locale="en-US">
      <Overlay className="gd-drill-modal-overlay" isModal closeOnEscape closeOnOutsideClick positionType="fixed" onClose={onClose}>
        <DialogBase className="gd-drill-modal-dialog kda-dialog" onClose={onClose} displayCloseButton shouldCloseOnEscape submitOnEnterKey={false}>
          <div className="gd-dialog-header gd-dialog-header-with-border gd-drill-modal-dialog-header">
            <h3 className="gd-drill-title"><UiIcon type="explainai" size={16} color="primary" /> Key driver analysis · {req.measureTitle}</h3>
          </div>
          <div className="kda-body">
            <div className="kda-sum">
              <div><span>{req.from.label}</span><b>{fmt(res?.from, req.format)}</b></div>
              <div className="kda-arrow">→</div>
              <div><span>{req.to.label}</span><b>{fmt(res?.to, req.format)}</b></div>
              {delta !== undefined && (
                <div className={`kda-chg ${delta >= 0 ? "up" : "down"}`}>
                  {fmtDelta(delta, req.format)}{pct !== undefined && <small> ({pct >= 0 ? "+" : ""}{(pct * 100).toFixed(1)}%)</small>}
                </div>
              )}
            </div>
            {!res && !err && <div className="kda-wait"><div className="ai-dots"><i /><i /><i /></div> Analyzing which attribute values drove the change…</div>}
            {err && <div className="dv-auto-err">Key driver analysis failed: {err}</div>}
            {res && (
              <>
                <div className="kda-sub">
                  {sig.length ? `${sig.length} significant driver${sig.length > 1 ? "s" : ""}` : "No statistically significant driver – largest contributions"}
                  {" "}· sorted by impact
                </div>
                <div className="kda-list">
                  {shown.map((d, i) => (
                    <div key={i} className="kda-row">
                      <div className="kda-name"><small>{d.attr}</small><span title={d.value}>{d.value}</span></div>
                      <div className="kda-bar"><i className={d.delta >= 0 ? "up" : "down"} style={{ width: `${(Math.abs(d.delta) / max) * 100}%` }} /></div>
                      <div className={`kda-val ${d.delta >= 0 ? "up" : "down"}`}>{fmtDelta(d.delta, req.format)}
                        <small>{fmt(d.from, req.format)} → {fmt(d.to, req.format)}</small></div>
                    </div>
                  ))}
                </div>
                {(res.drivers.length > shown.length || all) && (
                  <button className="gd-button gd-button-link kda-more" onClick={() => setAll((a) => !a)}>
                    {all ? "Show top drivers" : `Show all ${res.drivers.length} contributors`}</button>
                )}
              </>
            )}
          </div>
          <div className="gd-drill-modal-dialog-footer gd-drill-modal-dialog-footer-with-border">
            <span className="kda-note">Compared: {req.from.label} vs {req.to.label} · current filters applied</span>
            {req.insightId && (
              <button className="gd-button gd-button-secondary" onClick={() => {
                onClose();
                ai({ kind: "ask", title: req.measureTitle, object: { id: req.insightId!, type: "visualization" }, question });
              }}><UiIcon type="ai" size={14} color="primary" /> Ask AI why</button>
            )}
          </div>
        </DialogBase>
      </Overlay>
    </IntlWrapper>
  );
}

/** date granularities KDA supports (headers come as "GDC.time.month" or "MONTH") -> catalog form */
const KDA_G: Record<string, string> = { year: "GDC.time.year", quarter: "GDC.time.quarter", month: "GDC.time.month", week: "GDC.time.week_us",
  week_us: "GDC.time.week_us", date: "GDC.time.date", day: "GDC.time.date" };
/** business attributes analyzed per dashboard (labels) */
export const KDA_ATTRIBUTES: Record<string, string[]> = {
  pnl_corporate_view: ["pnl_category_name", "pnl_kpi_name", "pnl_region", "pnl_country", "pnl_franchise_type", "pnl_unit_type", "pnl_unit_name", "pnl_owner"],
  la_lead_activity: ["la_lead_source", "la_lead_source_detail", "la_lead_owner", "la_deal_type", "la_division", "la_region", "la_country",
    "la_state", "la_status_category", "la_lead_rating"],
};
export const kdaGranularity = (g?: string) => (g ? KDA_G[g.replace(/^GDC\.time\./, "").toLowerCase()] : undefined);
