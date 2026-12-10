/**
 * Dashboard rendered by the app, visualization by visualization.
 *
 * The dashboard definition (tabs, sections, sizes, filters, parameters, interactions) is read from GoodData, but every
 * tile is a separate native <InsightView>, so the app owns the look and feel, the filter bar and the interactions,
 * and can mix in its own components (the custom components, see requirements.tsx).
 *
 * Interactions on every chart / table / KPI:
 *  - the interactions defined on the dashboard widget (open visualization → pop-up, open dashboard tab, open URL)
 *  - click-to-filter (cross-filtering) on any attribute value
 *  - drill-down along the attribute hierarchies of the model (e.g. Region → Country → State → City)
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import { HeaderPredicates, useBackendStrict, type IDrillEvent, type ExplicitDrill } from "@gooddata/sdk-ui";
import { InsightView } from "@gooddata/sdk-ui-ext";
import { AttributeFilterButton } from "@gooddata/sdk-ui-filters";
import { UiIcon } from "@gooddata/sdk-ui-kit";
import {
  idRef,
  isDateFilter,
  newNegativeAttributeFilter,
  newPositiveAttributeFilter,
  newRelativeDateFilter,
  type DateFilterGranularity,
  type IAttributeFilter,
  type IDashboard,
  type IFilter,
  type IInsight,
  type ObjRef,
} from "@gooddata/sdk-model";
import { DrillDialog, DrillPicker, drillDownInsight, type DialogStep, type DrillAction } from "./Interactions";
import { DashboardActions, WidgetActions, type WidgetInfo } from "./WidgetMenu";
import { usePerms } from "./perms";
import { KdaDialog, KDA_ATTRIBUTES, kdaGranularity, type KdaRequest } from "./Ai";
import type { IExportFunction } from "@gooddata/sdk-ui";
import { WORKSPACE, attr } from "./gd";
import { PLACEMENT, type Req } from "./requirements";

const ROW = 18; // px per grid row of the GoodData layout

// ------------------------------------------------------------------ model helpers
const rid = (r: any): string => r?.identifier ?? r?.localIdentifier ?? r?.uri ?? "";
// PoC reviewer notes (build_aac.py NOTES): rich-text widgets that only belong in the GoodData UI
const isPocNote = (w: any): boolean =>
  w?.type === "richText" && (String(w.localIdentifier ?? "").startsWith("poc_note") || String(w.content ?? "").startsWith("📝 **PoC note**"));
/** attribute → label used one level lower in the model's attribute hierarchies */
const HIER: Record<string, { label: string; title: string }> = {
  la_region: { label: "la_country", title: "Country" },
  la_country: { label: "la_state", title: "State" },
  la_state: { label: "la_city", title: "City" },
  la_status_category: { label: "la_lead_status", title: "Lead Status" },
  la_lead_source: { label: "la_lead_source_detail", title: "Lead Source Detail" },
  la_pipeline_status_category: { label: "la_pipeline_status", title: "Pipeline Status" },
  pnl_country: { label: "pnl_region", title: "Region" },
  pnl_region: { label: "pnl_unit_name", title: "Unit" },
  pnl_pl_group: { label: "pnl_category_name", title: "Category" },
  pnl_category: { label: "pnl_kpi_name", title: "Sub-category" },
};
/** next level of a date (Year → Quarter → Month → Day); datasets with monthly / weekly data stop at their grain */
const DATE_NEXT: Record<string, [string, string]> = { year: ["quarter", "Quarter"], quarter: ["month", "Month"], month: ["day", "Day"], week: ["day", "Day"] };
const DATE_GRAIN: Record<string, string> = { pnl_month: "month", pnl_bench_month: "month", pnl_i19_period: "month", la_snapshot_month: "month", la_snapshot_week: "week" };
/** drill-down target of a clicked attribute header: the model hierarchy, or the next date granularity */
function downOf(a: any): { label: string; title: string } | undefined {
  const h = HIER[a.formOf?.identifier];
  if (h) return h;
  const m = /^(.+)\.(year|quarter|month|week|day)$/.exec(a.identifier ?? "");
  if (!m) return undefined;
  const [, ds, g] = m;
  const next = DATE_NEXT[g];
  const order = ["year", "quarter", "month", "week", "day"];
  if (!next || (DATE_GRAIN[ds] && order.indexOf(next[0]) > order.indexOf(DATE_GRAIN[ds]))) return undefined;
  return { label: `${ds}.${next[0]}`, title: next[1] };
}
/** filter on the clicked value (dates by their normalized value, e.g. "2026-03") */
const clickedFilter = (h: any): IFilter => (h.attributeHeader.granularity && h.attributeHeaderItem.uri
  ? newPositiveAttributeFilter(idRef(h.attributeHeader.identifier, "displayForm"), { uris: [h.attributeHeaderItem.uri] })
  : valueFilter(h.attributeHeader.identifier, h.attributeHeaderItem.name));
const PARAM_TITLES: Record<string, string> = { la_measure: "Measure", pnl_measure: "Measure", pnl_rank_by: "Rank by" };
const PARAM_VALUES: Record<string, string[]> = {
  la_measure: ["Total Leads", "Closed Leads", "Qualified Leads", "Close Rate", "Forecast Revenue", "Average Days to Close"],
  pnl_measure: ["Revenue", "Total Costs", "Gross Profit", "EBITDA", "Operating Income", "Net Profit"],
  pnl_rank_by: ["Revenue", "Gross Profit", "Operating Income", "Net Profit", "EBITDA", "EBITDA Margin"],
};

type DatePreset = { key: string; label: string; gran?: DateFilterGranularity; from?: number; to?: number };
const DATE_PRESETS: DatePreset[] = [
  { key: "all", label: "All time" },
  { key: "y0", label: "This year", gran: "GDC.time.year", from: 0, to: 0 },
  { key: "y-1", label: "Last year", gran: "GDC.time.year", from: -1, to: -1 },
  { key: "y-2", label: "2 years ago", gran: "GDC.time.year", from: -2, to: -2 },
  { key: "m12", label: "Last 12 months", gran: "GDC.time.month", from: -11, to: 0 },
  { key: "q0", label: "This quarter", gran: "GDC.time.quarter", from: 0, to: 0 },
  { key: "q-1", label: "Last quarter", gran: "GDC.time.quarter", from: -1, to: -1 },
  { key: "d90", label: "Last 90 days", gran: "GDC.time.date", from: -89, to: 0 },
];

type AttrFilterDef = { localId: string; label: string; title?: string; initial: IAttributeFilter; single?: boolean; displayAs?: ObjRef;
  /** dependent filter: parents (local ids of the same tab) and the attributes the dependency goes over */
  parents?: { localId: string; over?: ObjRef }[]; tabId?: string };
/** filter state key: the label, shared by all tabs – except single-select filters (e.g. the benchmarked unit), which keep their own tab state */
const fkey = (tabId: string, af: any) => (af.selectionMode === "single" ? `${rid(af.displayForm)}@${tabId}` : rid(af.displayForm));
type Cross = { label: string; attrTitle: string; value: string; filter: IFilter; chip?: string };
/** an area picked on the map (MapSearch): a unit filter for the whole dashboard */
export type AreaSelection = { ids: string[]; label: string } | undefined;
const AREA = "__map_area";
type State = { date: DatePreset; attr: Record<string, IAttributeFilter>; params: Record<string, string>; cross: Cross[]; tab?: string; page?: string };
const STATE_CACHE = new Map<string, State>();
/** insights of the rendered tiles (for drill down) and titles of all insights (for the drill picker) */
const INSIGHTS = new Map<string, IInsight>();
const TITLES = new Map<string, string>();

function toAttrFilter(af: any): IAttributeFilter {
  return af.negativeSelection
    ? newNegativeAttributeFilter(af.displayForm, af.attributeElements)
    : newPositiveAttributeFilter(af.displayForm, af.attributeElements);
}
/** "2026-03" -> "Mar 2026" (KDA labels); other periods keep their chart label */
const periodLabel = (v: string, name: string) => {
  const m = /^(\d{4})-(\d{2})$/.exec(v ?? "");
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, 1).toLocaleString("en-US", { month: "short", year: "numeric" }) : name;
};
const valueFilter = (label: string, value: string): IFilter => newPositiveAttributeFilter(idRef(label, "displayForm"), [value]);

// ------------------------------------------------------------------ concurrency gate (Redshift user: 10 connections)
const MAX_RUNNING = 5;
let running = 0;
const waiting: (() => void)[] = [];
function acquire(): Promise<() => void> {
  return new Promise((resolve) => {
    const go = () => {
      running++;
      let done = false;
      resolve(() => {
        if (done) return;
        done = true;
        running--;
        waiting.shift()?.();
      });
    };
    running < MAX_RUNNING ? go() : waiting.push(go);
  });
}

// ------------------------------------------------------------------ context
type Ctx = {
  filtersFor: (w: { dateDataSet?: ObjRef; ignoreDashboardFilters?: any[] }) => IFilter[];
  execConfig: any;
  filterKey: string;
  onDrill: (w: any, filters: IFilter[], e: IDrillEvent) => void;
  dashboardId: string;
  tabId?: string;
  setArea: (a: AreaSelection) => void;
  /** GoodData AI user context: the dashboard, the given visualizations and the active filters */
  aiView: (ws: { title: string; widgetId?: string; insightId: string; dateDataSet?: string }[]) => any;
  filterContextItems: () => any[];
};
const DashCtx = createContext<Ctx>(null as unknown as Ctx);

// ------------------------------------------------------------------ guidance
/** One visible line per tile: what it shows (first sentence of the governed description) + what a click does
 *  (from the widget's own drill setup). Replaces the guidance that was only reachable through the ⓘ tooltip. */
function tileGuide(widget: any, insight?: IInsight): { what: string; how: string } {
  const desc = String(widget.description || insight?.insight.summary || "")
    .split("\n").map((l) => l.trim()).find((l) => l && !/^(Shows|Filtered to|Calculation|Unit|Synonyms|Note|Drill path):/i.test(l)) ?? "";
  const what = (desc.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? desc).replace(/\s*[-–]\s*$/, "");
  const types = new Set<string>((widget.drills ?? []).map((d: any) => d.type));
  const vis = insight?.insight.visualizationUrl ?? "";
  const how = types.has("drillToInsight") ? "Click a value for the records behind it"
    : types.has("drillToCustomUrl") || types.has("drillToAttributeUrl") ? "Click a value to open its link"
      : types.has("drillToDashboard") ? "Click a value to open the related dashboard"
        : /headline/.test(vis) ? "" : "Click a value to filter the dashboard or drill down";
  return { what, how: how && `${how}${/table/.test(vis) ? " · ⋯ to export" : ""}` };
}

// ------------------------------------------------------------------ tiles
function Tile({ widget, height, cols = 12, kpi, onLoaded }: { widget: any; height: number; cols?: number; kpi?: boolean; onLoaded?: (i: IInsight) => void }) {
  const ctx = useContext(DashCtx);
  const el = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [release, setRelease] = useState<() => void>();
  const filters = useMemo(() => ctx.filtersFor(widget), [ctx, widget]);
  const drillable: ExplicitDrill[] = useMemo(() => {
    const origins = (widget.drills ?? []).map((d: any) => rid(d.origin?.measure ?? d.origin?.attribute)).filter(Boolean);
    return [
      ...origins.map((id: string) => HeaderPredicates.localIdentifierMatch(id)),
      (h: any) => !!(h?.attributeHeader || h?.attributeHeaderItem), // click-to-filter / drill-down on attribute values
    ];
  }, [widget]);
  // narrow charts: legend below the plot so the chart keeps its width
  const [loaded, setLoaded] = useState<IInsight | undefined>(() => INSIGHTS.get(rid(widget.insight)));
  // headlines get the KPI look wherever they are placed (KPI row, KPI column or a stacked container)
  const head = kpi || loaded?.insight.visualizationUrl === "local:headline";
  const config = useMemo(() => (head ? { enableCompactSize: false } : cols <= 5 ? { legend: { position: "bottom" } } : undefined), [head, cols]);

  useEffect(() => {
    if (!el.current) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setVisible(true), { rootMargin: "300px" });
    io.observe(el.current);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    let rel: (() => void) | undefined;
    let cancelled = false;
    acquire().then((r) => {
      if (cancelled) return r();
      rel = r;
      setRelease(() => r);
      setTimeout(r, 30000); // safety
    });
    return () => { cancelled = true; rel?.(); };
  }, [visible]);

  const hideTitle = widget.configuration?.hideTitle;
  // the glossary definition lives in the visualization's description (GoodData context layer) -> ⓘ like on a GoodData dashboard
  const [exportFn, setExportFn] = useState<IExportFunction>();
  const [tries, setTries] = useState(0);
  const title = widget.title || loaded?.insight.title || "";
  return (
    <div ref={el} className={`tile ${head ? "tile-kpi" : ""}`} style={{ height }}>
      <WidgetActions info={{ title, description: widget.description || loaded?.insight.summary || undefined,
        insightId: rid(widget.insight), widgetId: widget.identifier ?? widget.localIdentifier ?? widget.ref?.identifier,
        dashboardId: ctx.dashboardId, tabId: ctx.tabId, filters, insight: loaded, exportFn,
        aiView: ctx.aiView([{ title, widgetId: widget.identifier ?? widget.localIdentifier, insightId: rid(widget.insight), dateDataSet: rid(widget.dateDataSet) }]) }} />
      {!hideTitle && widget.title && <div className="tile-title" title={widget.title}>{widget.title}</div>}
      {!head && (() => {
        const g = tileGuide(widget, loaded);
        const text = [g.what, g.how].filter(Boolean).join(" — ");
        return text ? <div className="tile-guide" title={text}><span className="tg-ico">💡</span>{g.what && <span>{g.what}</span>}{g.what && g.how && " "}{g.how && <b>{g.how}</b>}</div> : null;
      })()}
      <div className="tile-body">
        {release ? (
          <InsightView
            key={`try${tries}`}
            insight={widget.insight}
            filters={filters}
            execConfig={ctx.execConfig}
            config={config}
            drillableItems={drillable}
            onDrill={(e) => { ctx.onDrill(widget, filters, e); return true; }}
            onInsightLoaded={(i) => { INSIGHTS.set(rid(widget.insight), i); setLoaded(i); onLoaded?.(i); }}
            onExportReady={(fn) => setExportFn(() => fn)}
            onLoadingChanged={({ isLoading }) => { if (!isLoading) release(); }}
            onError={(e: any) => {
              release();
              // the Redshift source allows few connections: a query refused for that is retried a few times
              const msg = JSON.stringify(e?.cause?.response?.data ?? e?.message ?? e ?? "");
              // also a pooled Redshift connection left in an aborted transaction ("current transaction is aborted") –
              // transient: the next attempt runs on another connection, after the failed result has expired
              // The error reaching the component does not always carry the Redshift reason, so every execution error is
              // retried (governed visualizations do not fail permanently; a real error still shows after ~1 minute).
              void msg;
              if (tries < 6) setTimeout(() => setTries((t) => t + 1), 3000 * (tries + 1));
            }}
            showTitle={false}
          />
        ) : <div className="tile-wait" />}
      </div>
    </div>
  );
}

/** shortest distinguishing names for switcher options ("Revenue Growth (YOY Quarterly)" → "Revenue") */
function shortTitles(titles: string[]): string[] {
  if (titles.length < 2) return titles;
  // the same "by <dimension>" in every title (e.g. "… by Source") says nothing in the tabs – drop it
  const dims = titles.map((t) => / by ([^()]+?)\s*(\(|$)/.exec(t)?.[1]);
  if (dims[0] && dims.every((d) => d === dims[0])) titles = titles.map((t) => t.replace(` by ${dims[0]}`, ""));
  // "X" and "X (table)" -> "X" and "Table"
  titles = titles.map((t) => {
    const m = /^(.*?)\s*\(([^)]+)\)$/.exec(t);
    return m && titles.includes(m[1]) ? m[2].charAt(0).toUpperCase() + m[2].slice(1) : t;
  });
  const words = titles.map((t) => t.split(" "));
  let pre = 0, suf = 0;
  while (words.every((w) => w.length > pre + 1 && w[pre] === words[0][pre])) pre++;
  while (words.every((w) => w.length > pre + suf + 1 && w[w.length - 1 - suf] === words[0][words[0].length - 1 - suf])) suf++;
  return words.map((w) => w.slice(pre, w.length - suf).join(" ").replace(/^by /i, "").replace(/^[–-]\s*/, ""))
    .map((n) => n.replace(/^\((.+)\)$/, (_, x: string) => x.charAt(0).toUpperCase() + x.slice(1)));
}

function Switcher({ widget, height, cols }: { widget: any; height: number; cols: number }) {
  const [i, setI] = useState(0);
  const v = widget.visualizations?.[i];
  const names = shortTitles((widget.visualizations ?? []).map((x: any) => (x.title ?? "").replace(/^Explore by /, "")));
  const rest = (() => {
    const r = (v?.title ?? "").replace(names[i] ?? "", "").replace(/\s{2,}/g, " ").trim();
    return r.length > 3 && !/^by\b/i.test(r) && r !== v?.title ? r : "";
  })();
  return (
    <div className="switcher" style={{ height }}>
      <div className="sw-head">
        {/* the tabs name the visualizations; the title keeps only what the tabs do not say (e.g. "Growth (YOY Quarterly)") */}
        {rest && <div className="tile-title sw-title">{rest}</div>}
        <div className="seg sw-tabs">
          {names.map((n, k) => <button key={k} className={k === i ? "on" : ""} onClick={() => setI(k)} title={widget.visualizations[k].title}>{n}</button>)}
        </div>
      </div>
      {v && <Tile key={v.localIdentifier} widget={{ ...v, configuration: { hideTitle: true } }} height={height - 44} cols={cols} />}
    </div>
  );
}

/** Puts a requirement in the place (and size) of the GoodData widget it replaces; `placed` collects the requirements
 *  placed this way. Containers left without widgets and sections with only text disappear. */
function prune(sections: any[], repl: Map<string, Req>, placed: Set<string>): any[] {
  // reviewer notes are for the GoodData UI only – removed on every page, also where nothing else is replaced
  const noNotes = (secs: any[]): any[] => secs
    .map((s) => ({ ...s, items: s.items.filter((it: any) => !isPocNote(it.widget)).map((it: any) => (it.widget?.type === "IDashboardLayout"
      ? { ...it, widget: { ...it.widget, sections: noNotes(it.widget.sections) } } : it)) }))
    .filter((s) => s.items.length);
  if (!repl.size) return noNotes(sections);
  const hit = (w: any) => w && (repl.get(w.localIdentifier) ?? repl.get(w.identifier) ?? repl.get(w.insight?.identifier));
  return sections
    .map((s) => ({
      ...s,
      items: s.items
        .map((it: any) => {
          if (isPocNote(it.widget)) return null; // reviewer notes are for the GoodData UI only
          const r = hit(it.widget);
          if (r) {
            if (placed.has(r.key)) return null;
            placed.add(r.key);
            return { ...it, widget: { type: "req", req: r } };
          }
          return it.widget?.type === "IDashboardLayout"
            ? { ...it, widget: { ...it.widget, sections: prune(it.widget.sections, repl, placed) } } : it;
        })
        .filter((it: any) => it && (it.widget?.type !== "IDashboardLayout" || it.widget.sections.length)),
    }))
    .filter((s) => s.items.some((it: any) => it.widget && it.widget.type !== "richText"));
}

function ReqCard({ r, style }: { r: Req; style?: any }) {
  const ctx = useContext(DashCtx);
  return (
    <section className={`sec req ${r.split ? "split" : ""}`} style={style}>
      <header className="sec-head">
        <h3>{r.title}</h3>
        <p className="sec-guide">{r.description}</p>
      </header>
      <div className="req-box">{r.render(ctx.filtersFor({ dateDataSet: idRef(r.date, "dataSet") }), { setArea: ctx.setArea })}</div>
    </section>
  );
}

/** nested containers use the dashboard's absolute column widths – rescale them to the container's own 12 columns */
const rescale = (sections: any[], parentCols: number) => sections.map((sec) => ({
  ...sec,
  items: sec.items.map((it: any) => ({ ...it, size: { ...it.size, xl: { ...(it.size?.xl ?? {}),
    gridWidth: Math.min(12, Math.round(((it.size?.xl?.gridWidth ?? parentCols) * 12) / parentCols)) } } })),
}));

const KPI_H = 128; // KPI with a comparison (value + change + previous period)
const KPI_H_PLAIN = 104;

/** KPI tiles in balanced rows (10 KPIs → 4+3+3, 6 → 3+3 – no orphan tile); headlines with a comparison get more width */
function KpiRow({ kpis }: { kpis: any[] }) {
  const el = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(1100);
  const [compare, setCompare] = useState(false);
  useEffect(() => {
    if (!el.current) return;
    const ro = new ResizeObserver((es) => setW(es[0].contentRect.width));
    ro.observe(el.current);
    return () => ro.disconnect();
  }, []);
  const min = compare ? 265 : 160; // plain KPIs: up to 6–7 in one row
  const maxPer = Math.max(1, Math.floor((w + 12) / (min + 12)));
  const nRows = Math.ceil(kpis.length / maxPer);
  const base = Math.floor(kpis.length / nRows), extra = kpis.length % nRows;
  const rows: any[][] = [];
  let k = 0;
  for (let r = 0; r < nRows; r++) { const len = base + (r < extra ? 1 : 0); rows.push(kpis.slice(k, k + len)); k += len; }
  const [loadedN, setLoadedN] = useState(0);
  const onLoaded = (i: IInsight) => {
    setLoadedN((n) => n + 1);
    if ((i.insight.buckets ?? []).some((b: any) => b.localIdentifier === "secondary_measures" && b.items.length)) setCompare(true);
  };
  // plain KPIs get the compact height only once all are loaded and none has a comparison (a comparison headline
  // rendered at a small height would switch to a carousel)
  const h = compare || loadedN < kpis.length ? KPI_H : KPI_H_PLAIN;
  return (
    <div ref={el} className="kpirows">
      {rows.map((row, r) => (
        <div key={r} className="kpirow" style={{ gridTemplateColumns: `repeat(${row.length}, minmax(0, 1fr))` }}>
          {row.map((it: any, j: number) => <Tile key={j} widget={it.widget} height={h} kpi onLoaded={onLoaded} />)}
        </div>
      ))}
    </div>
  );
}
const isKpi = (it: any) => it.widget?.type === "insight" && (it.size?.xl?.gridHeight ?? 20) <= 10 && (it.size?.xl?.gridWidth ?? 12) <= 6;

/** packs widgets into rows of 12 columns; rows that are not full are stretched so no gap is left on the right,
 *  and every widget of a row gets the row's height */
function pack(items: any[]): { it: any; c: number; h: number }[] {
  const rows: { it: any; c: number; h: number }[][] = [];
  let row: { it: any; c: number; h: number }[] = [];
  let sum = 0;
  items.forEach((it) => {
    const c = Math.min(12, it.size?.xl?.gridWidth ?? 12);
    if (sum + c > 12 && row.length) { rows.push(row); row = []; sum = 0; }
    row.push({ it, c, h: (it.size?.xl?.gridHeight ?? 18) * ROW });
    sum += c;
  });
  if (row.length) rows.push(row);
  return rows.flatMap((r) => {
    const total = r.reduce((a, x) => a + x.c, 0);
    const h = Math.max(...r.map((x) => x.h));
    let acc = 0;
    return r.map((x, i) => {
      const c = total === 12 ? x.c : i === r.length - 1 ? 12 - acc : Math.max(1, Math.round((x.c * 12) / total));
      acc += c;
      return { ...x, c, h };
    });
  });
}

function Widget({ it, c, h }: { it: any; c: number; h: number }) {
  const w = it.widget;
  const style = { gridColumn: `span ${c}` };
  if (it.kpiGroup) return (
    <div style={{ ...style, height: h }} className="kpicol">
      {it.kpiGroup.map((k: any, i: number) => <Tile key={i} widget={k.widget} height={(h - 12 * (it.kpiGroup.length - 1)) / it.kpiGroup.length} kpi />)}
    </div>
  );
  if (w?.type === "insight") return <div style={style}><Tile widget={w} height={h} cols={c} /></div>;
  if (w?.type === "visualizationSwitcher") return <div style={style}><Switcher widget={w} height={h} cols={c} /></div>;
  if (w?.type === "richText") return <div style={style} className="rich"><ReactMarkdown>{w.content}</ReactMarkdown></div>;
  if (w?.type === "req") return <ReqCard r={w.req} style={{ ...style, minHeight: h, margin: 0 }} />;
  if (w?.type === "IDashboardLayout") {
    // a container without section headers is just a stacked column (e.g. KPIs next to a chart)
    const plain = !(w.sections ?? []).some((x: any) => x.header?.title);
    return <div style={{ ...style, height: plain ? h : undefined }} className={plain ? "stack" : "panel"}><Sections sections={rescale(w.sections, it.size?.xl?.gridWidth ?? 12)} nested /></div>;
  }
  return null;
}

function Sections({ sections: raw, reqs, nested }: { sections: any[]; reqs?: Req[]; nested?: boolean }) {
  const ctx = useContext(DashCtx);
  const placed = new Set<string>();
  const repl = new Map((reqs ?? []).flatMap((r) => (r.replaces ?? []).map((id) => [id, r] as [string, Req])));
  const sections = prune(raw, repl, placed);
  const nodes: ReactNode[] = sections.map((s, si) => {
    const kpis = s.items.filter(isKpi);
    const rest = s.items.filter((it: any) => !isKpi(it));
    // 1–2 KPIs next to charts: a KPI column on the left of the first row instead of a half-empty strip
    const kpiCol = !nested && kpis.length > 0 && kpis.length <= 2 && rest.length > 0;
    const packed = kpiCol ? pack([{ kpiGroup: kpis, size: { xl: { gridWidth: 3, gridHeight: kpis.length * 8 } } }, ...rest]) : pack(rest);
    return (
      <section key={`s${si}`} className={nested ? "sec nested-sec" : "sec"}>
        {s.header?.title && (
          <header className="sec-head">
            <h3>{s.header.title}</h3>
            {s.header.description && <p className="sec-guide">{s.header.description}</p>}
          </header>
        )}
        {kpis.length > 0 && !kpiCol && <KpiRow kpis={kpis} />}
        {packed.length > 0 && <div className="grid12">{packed.map((x, k) => <Widget key={k} {...x} />)}</div>}
      </section>
    );
  });
  (reqs ?? []).filter((r) => !placed.has(r.key)).forEach((r) => {
    const idx = r.at === "top" ? 0 : r.at === "end" ? nodes.length : Math.min(r.at, nodes.length);
    nodes.splice(idx, 0, <ReqCard key={r.key} r={r} />);
  });
  return <>{nodes}</>;
}

// ------------------------------------------------------------------ main
export const slug = (t: string) => t.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function DashboardView({ id, tabHint: hint0, onOpenDashboard, onTab }: {
  id: string; tabHint?: string; onOpenDashboard: (id: string, tab?: string) => void;
  /** the tab shown (for the URL): local id + title */
  onTab?: (tab: { id: string; title: string }) => void;
}) {
  const backend = useBackendStrict();
  const [dash, setDash] = useState<IDashboard>();
  const [err, setErr] = useState<string>();
  const [st, setSt] = useState<State>();
  const [menu, setMenu] = useState<{ x: number; y: number; actions: DrillAction[] }>();
  const [dialog, setDialog] = useState<DialogStep[]>();
  const [kda, setKda] = useState<KdaRequest>();
  const perms = usePerms();
  const permsRef = useRef(perms);
  permsRef.current = perms;
  const [groupOpen, setGroupOpen] = useState<string>();
  const click = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const h = (e: MouseEvent) => { click.current = { x: e.clientX, y: e.clientY }; };
    window.addEventListener("mousedown", h, true);
    return () => window.removeEventListener("mousedown", h, true);
  }, []);

  useEffect(() => {
    if (TITLES.size) return;
    backend.workspace(WORKSPACE).insights().getInsights({ limit: 500 } as any)
      .then((r: any) => r.items.forEach((i: any) => TITLES.set(i.insight.identifier, i.insight.title))).catch(() => undefined);
  }, [backend]);
  useEffect(() => {
    backend.workspace(WORKSPACE).dashboards().getDashboard(idRef(id, "analyticalDashboard"))
      .then(setDash).catch((e) => setErr(String(e?.message ?? e)));
  }, [backend, id]);

  const tabs: any[] = useMemo(() => {
    const d: any = dash;
    if (!d) return [];
    if (d.tabs?.length) return d.tabs;
    return [{ localIdentifier: "main", title: d.title, layout: d.layout, filterContext: d.filterContext, dateFilterConfig: d.dateFilterConfig }];
  }, [dash]);
  const filterCtx = (t: any) => (t?.filterContext ?? (dash as any)?.filterContext)?.filters ?? [];

  // all attribute filters of the dashboard (persistent across tabs, keyed by label)
  const attrDefs: Record<string, AttrFilterDef> = useMemo(() => {
    const out: Record<string, AttrFilterDef> = {};
    tabs.forEach((t) => filterCtx(t).forEach((f: any) => {
      if (!f.attributeFilter) return;
      const label = rid(f.attributeFilter.displayForm);
      out[fkey(t.localIdentifier, f.attributeFilter)] ??= { localId: f.attributeFilter.localIdentifier, label, title: f.attributeFilter.title,
        initial: toAttrFilter(f.attributeFilter), single: f.attributeFilter.selectionMode === "single", tabId: t.localIdentifier,
        parents: (f.attributeFilter.filterElementsBy ?? []).map((p: any) => ({ localId: p.filterLocalIdentifier, over: p.over?.attributes?.[0] })) };
    }));
    return out;
  }, [tabs]);

  // a tab hint can be the tab's local id or the slug of its title (from the URL)
  const tabHint = hint0 && (tabs.find((t) => t.localIdentifier === hint0 || slug(t.title ?? "") === hint0)?.localIdentifier ?? undefined);
  const curTab = st?.tab;
  useEffect(() => {
    const t = tabs.find((x) => x.localIdentifier === curTab);
    if (t && onTab) onTab({ id: t.localIdentifier, title: t.title ?? "" });
  }, [curTab, tabs]);

  // initial state (or the state the viewer left the dashboard with)
  useEffect(() => {
    if (!dash) return;
    const cached = STATE_CACHE.get(id);
    if (cached) { setSt({ ...cached, tab: tabHint ?? cached.tab }); return; }
    const df = filterCtx(tabs[0]).find((f: any) => f.dateFilter)?.dateFilter;
    const date = df?.granularity
      ? DATE_PRESETS.find((p) => p.gran === df.granularity && p.from === Number(df.from) && p.to === Number(df.to))
        ?? { key: "custom", label: "Custom", gran: df.granularity, from: Number(df.from), to: Number(df.to) }
      : DATE_PRESETS[0];
    const params: Record<string, string> = {};
    tabs.forEach((t) => (t.parameters ?? []).forEach((p: any) => { params[rid(p.ref)] ??= p.value != null ? String(p.value) : (PARAM_VALUES[rid(p.ref)]?.[0] ?? ""); }));
    const attr = Object.fromEntries(Object.entries(attrDefs).map(([k, d]) => [k, d.initial]));
    setSt({ date, attr, params, cross: [], tab: tabHint ?? tabs[0]?.localIdentifier });
    // preselected values stored by a non-primary label (e.g. Unit name "1017") -> primary label + key, so the filter
    // button shows the selection (the SDK filter migrates to the primary label and would show "None")
    Object.entries(attrDefs).forEach(async ([k, d]) => {
      const el: any = (d.initial as any).positiveAttributeFilter?.in;
      const vals: string[] = el?.values ?? el?.uris ?? [];
      if (!vals.length) return;
      try {
        const ws = backend.workspace(WORKSPACE);
        const ref = idRef(d.label, "displayForm");
        const [a, r] = await Promise.all([
          ws.attributes().getAttributeByDisplayForm(ref),
          ws.attributes().elements().forDisplayForm(ref).withOptions({ elements: { values: vals } }).query(),
        ]);
        const prim = (a.displayForms as any[]).find((x) => x.isPrimary)?.ref;
        let items = r.items;
        // a single-select preselection the user cannot see (user data filter, e.g. the benchmarked unit 1017 for a
        // franchisee) -> the first value the user can see
        if (items.length < vals.length && d.single) items = (await ws.attributes().elements().forDisplayForm(ref).withLimit(1).query()).items;
        const uris = items.map((x) => x.uri).filter((x): x is string => !!x);
        if (!prim || !uris.length || (rid(prim) === d.label && items === r.items) || (items === r.items && uris.length !== vals.length)) return;
        const onPrimary = rid(prim) !== d.label;
        const f = newPositiveAttributeFilter(onPrimary ? prim : ref, { uris });
        attrDefs[k] = { ...d, initial: f, displayAs: onPrimary ? ref : undefined };
        setSt((s) => (s && s.attr[k] === d.initial ? { ...s, attr: { ...s.attr, [k]: f } } : s));
      } catch { /* keep the stored filter */ }
    });
  }, [dash]);
  useEffect(() => { if (st) STATE_CACHE.set(id, st); }, [st, id]);

  const tab = tabs.find((t) => t.localIdentifier === st?.tab) ?? tabs[0];
  const tabFilters: any[] = filterCtx(tab);
  // a tab always has the dashboard date filter ("All time" is stored without an entry)
  const tabDate = tabFilters.find((f) => f.dateFilter) ?? { dateFilter: { type: "allTime" } };
  // attribute filters of the tab, by state key (see fkey)
  const tabLabels = useMemo(() => new Set(tabFilters.filter((f) => f.attributeFilter).map((f) => fkey(tab.localIdentifier, f.attributeFilter))), [tab]);
  const labelByLocalId: Record<string, string> = Object.fromEntries(tabFilters.filter((f) => f.attributeFilter)
    .map((f) => [f.attributeFilter.localIdentifier, fkey(tab.localIdentifier, f.attributeFilter)]));

  const ctx: Ctx | undefined = useMemo(() => {
    if (!st) return undefined;
    const filtersFor = (w: { dateDataSet?: ObjRef; ignoreDashboardFilters?: any[] }) => {
      const ignored = new Set((w.ignoreDashboardFilters ?? []).map((r: any) => rid(r.displayForm ?? r.dataSet)));
      const out: IFilter[] = [];
      if (tabDate && st.date.gran && w.dateDataSet && !ignored.has(rid(w.dateDataSet)))
        out.push(newRelativeDateFilter(w.dateDataSet, st.date.gran, st.date.from!, st.date.to!));
      tabLabels.forEach((k) => { if (!ignored.has(attrDefs[k]?.label ?? k) && st.attr[k]) out.push(st.attr[k]); });
      st.cross.forEach((c) => out.push(c.filter));
      return out;
    };
    const execConfig = { parameterValues: Object.entries(st.params).map(([p, v]) => ({ ref: idRef(p, "parameter" as any), value: v })) };
    // remount key of the page body; the map area is left out so the map keeps its state (tiles still get the new filters)
    const filterKey = JSON.stringify([st.date.key, st.attr, st.cross.filter((c) => c.label !== AREA).map((c) => c.label + c.value), st.params, tab?.localIdentifier]);

    const onDrill = (w: any, filters: IFilter[], e: IDrillEvent) => {
      const inter = (e.drillContext.intersection ?? []).map((x: any) => x.header);
      const attrItems = inter.filter((h: any) => h?.attributeHeader && h?.attributeHeaderItem);
      const localIds = new Set(inter.map((h: any) => h?.measureHeaderItem?.localIdentifier ?? h?.attributeHeader?.localIdentifier).filter(Boolean));
      const valueFilters = attrItems.map((h: any) => valueFilter(h.attributeHeader.identifier, h.attributeHeaderItem.name));
      const actions: DrillAction[] = [];
      // drill down along the model hierarchy: the same visualization one level lower (as on a GoodData dashboard)
      const insight = INSIGHTS.get(rid(w.insight));
      attrItems.forEach((h: any) => {
        const a = h.attributeHeader;
        const val = a.granularity ? periodLabel(h.attributeHeaderItem.uri ?? "", h.attributeHeaderItem.name ?? "") : h.attributeHeaderItem.name ?? "(empty)";
        const down = downOf(a);
        const def = down && insight && drillDownInsight(insight, a.identifier, down.label);
        if (def) actions.push({
          kind: "drillDown", title: `${down.title} (${val})`,
          run: () => setDialog([{ kind: "definition", insight: def, filters: [...filters, clickedFilter(h)], title: `${insight.insight.title} › ${val}` }]),
        });
      });
      (w.drills ?? []).forEach((d: any) => {
        if (!localIds.has(rid(d.origin?.measure ?? d.origin?.attribute))) return;
        if (d.type === "drillToInsight")
          actions.push({ kind: "drillInto", title: TITLES.get(rid(d.target)) ?? "Details",
            run: () => setDialog([{ kind: "insight", ref: d.target, filters: [...filters, ...valueFilters] }]) });
        if (d.type === "drillToDashboard") {
          const targetDash = rid(d.target);
          const targetTab = d.targetTabLocalIdentifier;
          const tTitle = targetDash === id || !targetDash ? tabs.find((t) => t.localIdentifier === targetTab)?.title : undefined;
          actions.push({
            kind: "drillInto", title: tTitle ?? "Dashboard",
            run: () => {
              if (targetDash && targetDash !== id) return onOpenDashboard(targetDash, targetTab);
              setSt((s) => s && ({ ...s, tab: targetTab ?? s.tab, page: undefined, cross: mergeCross(s.cross, attrItems) }));
              window.scrollTo({ top: 0 });
            },
          });
        }
        if (d.type === "drillToCustomUrl") {
          const url = String(d.target?.url ?? "").replace(/\{attribute_title\(([^)]+)\)\}/g, (_: string, a: string) => {
            const h = attrItems.find((x: any) => x.attributeHeader.formOf?.identifier === a || x.attributeHeader.identifier === a);
            return encodeURIComponent(h?.attributeHeaderItem?.name ?? "");
          });
          actions.push({ kind: "drillToUrl", title: url.startsWith("mailto:") ? "Send e-mail" : "Open link", run: () => window.open(url, "_blank") });
        }
      });
      // key driver analysis: a point of a chart sliced by date -> what drove the change against the previous point
      const dateH = attrItems.find((h: any) => kdaGranularity(h.attributeHeader.granularity));
      const mH = inter.find((h: any) => h?.measureHeaderItem);
      const dv: any = (e as any).dataView;
      if (dateH && mH && dv && permsRef.current.canUseAiAssistant) {
        const lid = dateH.attributeHeader.localIdentifier;
        let pts: { v: string; n: string }[] = [];
        (dv.result?.dimensions ?? []).forEach((dim: any, di: number) => (dim.headers ?? []).forEach((hd: any, hi: number) => {
          if (hd.attributeHeader?.localIdentifier === lid)
            pts = (dv.headerItems?.[di]?.[hi] ?? []).map((x: any) => ({ v: x.attributeHeaderItem?.normalizedValue, n: x.attributeHeaderItem?.name }));
        }));
        const uniq = [...new Map(pts.filter((p) => p.v).map((p) => [p.v, p])).values()].sort((a, b) => (a.v < b.v ? -1 : a.v > b.v ? 1 : 0));
        const cur = dateH.attributeHeaderItem.normalizedValue;
        const prev = uniq[uniq.findIndex((p) => p.v === cur) - 1];
        const measure = (dv.definition?.measures ?? []).find((m: any) => m.measure.localIdentifier === mH.measureHeaderItem.localIdentifier);
        if (prev && measure) {
          const other = attrItems.filter((h: any) => h !== dateH);
          const kf = [
            ...filters.filter((f) => !isDateFilter(f)),
            ...other.map((h: any) => valueFilter(h.attributeHeader.identifier, h.attributeHeaderItem.name)),
          ];
          actions.push({
            kind: "keyDrivers", title: `Explain change: ${periodLabel(prev.v, prev.n)} → ${periodLabel(cur, dateH.attributeHeaderItem.name)}`,
            run: () => setKda({
              measure, measureTitle: mH.measureHeaderItem.name, format: mH.measureHeaderItem.format,
              dateLabel: dateH.attributeHeader.identifier, granularity: kdaGranularity(dateH.attributeHeader.granularity)!,
              from: { value: prev.v, label: periodLabel(prev.v, prev.n) }, to: { value: cur, label: periodLabel(cur, dateH.attributeHeaderItem.name) },
              filters: kf, insightId: rid(w.insight), attributes: KDA_ATTRIBUTES[id],
            }),
          });
        }
      }
      // cross-filtering
      attrItems.forEach((h: any) => {
        const a = h.attributeHeader;
        actions.push({ kind: "crossFilter", title: `${a.formOf?.name ?? a.name} (${h.attributeHeaderItem.name ?? "(empty)"})`,
          run: () => setSt((s) => s && ({ ...s, cross: mergeCross(s.cross, [h]) })) });
      });
      if (!actions.length) return;
      if (actions.length === 1 && !attrItems.length) return actions[0].run();
      setMenu({ ...click.current, actions });
    };
    const setArea = (a: AreaSelection) => setSt((s) => {
      if (!s) return s;
      const cur = s.cross.find((c) => c.label === AREA);
      const key = a ? a.ids.join(",") : "";
      if ((cur ? (cur as any).ids : "") === key && (cur?.chip ?? "") === (a?.label ?? "")) return s;
      const rest = s.cross.filter((c) => c.label !== AREA);
      return { ...s, cross: a ? [...rest, { label: AREA, attrTitle: "Map area", value: key, chip: a.label, ids: key,
        filter: newPositiveAttributeFilter(idRef("pnl_unit", "displayForm"), a.ids.length ? a.ids : ["__none__"]) } as Cross] : rest };
    });
    const filterContextItems = () => {
      const out: any[] = [];
      if (st.date.gran && tabDate) out.push({ dateFilter: { type: "relative", granularity: st.date.gran, from: st.date.from, to: st.date.to } });
      tabLabels.forEach((k) => {
        const f: any = st.attr[k];
        const d = attrDefs[k];
        const x = f?.positiveAttributeFilter ?? f?.negativeAttributeFilter;
        if (!x || !d) return;
        out.push({ attributeFilter: { displayForm: x.displayForm, negativeSelection: !!f.negativeAttributeFilter,
          attributeElements: x.in ?? x.notIn, localIdentifier: d.localId } });
      });
      return out;
    };
    const GRAN: Record<string, string> = { "GDC.time.year": "YEAR", "GDC.time.quarter": "QUARTER", "GDC.time.month": "MONTH", "GDC.time.date": "DAY", "GDC.time.week_us": "WEEK_US" };
    const aiFilters = (dateDs?: string) => {
      const out: any[] = [];
      const ds = dateDs || rid((tabDate as any)?.dateFilter?.dataSet);
      if (st.date.gran) out.push({ type: "date_filter", ...(ds ? { using: ds } : {}), granularity: GRAN[st.date.gran] ?? "YEAR", from: st.date.from, to: st.date.to,
        title: tab?.dateFilterConfig?.filterName ?? "Date" });
      tabLabels.forEach((k) => {
        const f: any = st.attr[k];
        const d = attrDefs[k];
        const x = f?.positiveAttributeFilter ?? f?.negativeAttributeFilter;
        const vals = x?.in?.values ?? x?.notIn?.values ?? x?.in?.uris ?? x?.notIn?.uris ?? [];
        if (!d || !vals.length) return;
        out.push({ type: "attribute_filter", using: `label/${rid(x.displayForm)}`, title: d.title,
          state: f.positiveAttributeFilter ? { include: vals } : { exclude: vals } });
      });
      st.cross.forEach((c) => {
        const x: any = (c.filter as any).positiveAttributeFilter;
        if (x) out.push({ type: "attribute_filter", using: `label/${rid(x.displayForm)}`, title: c.attrTitle, state: { include: x.in?.values ?? x.in?.uris ?? [] } });
      });
      return out;
    };
    const aiView = (ws: { title: string; widgetId?: string; insightId: string; dateDataSet?: string }[]) => ({
      dashboard: {
        ref: idRef(id, "analyticalDashboard"), title: (dash as any)?.title, activeTabId: tab?.localIdentifier,
        definition: dash, liveFilters: tab ? { tabs: { [tab.localIdentifier]: filterContextItems() } } : { filters: filterContextItems() },
        filters: aiFilters(ws.find((w) => w.dateDataSet)?.dateDataSet),
        widgets: ws.map((w) => ({ title: w.title, widgetRef: idRef(w.widgetId ?? w.insightId), widgetType: "insight", insightRef: idRef(w.insightId, "insight") })),
      },
    });
    return { filtersFor, execConfig, filterKey, onDrill, dashboardId: id, tabId: tab?.localIdentifier, setArea, aiView, filterContextItems };
  }, [st, tab, tabLabels, tabDate]);

  if (err) return <div className="error">{err}</div>;
  if (!dash || !st || !ctx) return <div className="loading">Loading dashboard…</div>;

  const reqs = PLACEMENT.filter((r) => r.dashboard === id);
  const fgroups: any[] = tab?.filterGroupsConfig?.groups ?? [];
  const grouped = new Set(fgroups.flatMap((g) => g.filters.map((f: any) => labelByLocalId[f.filterLocalIdentifier])));
  // GoodData tabs = top-level sections; the pages of a tab are its "Page · Section" section titles (see build_aac.py)
  const navTabs = tabs;
  const allSections: any[] = tab?.layout?.sections ?? [];
  const pageOf = (sec: any) => (sec.header?.title ?? "").includes(" · ") ? sec.header.title.split(" · ")[0] : "";
  const pages = [...new Set(allSections.map(pageOf))].filter(Boolean);
  const page = pages.includes(st.page ?? "") ? st.page! : pages[0] ?? "";
  const pageSections = allSections.filter((sec) => pageOf(sec) === page)
    .map((sec) => (page ? { ...sec, header: { ...sec.header, title: sec.header.title.slice(page.length + 3) } } : sec));
  // filters every widget of the page ignores (e.g. Item 19 selectors on the Peer Benchmarking page) are not shown
  const pageWidgets: any[] = [];
  const walkW = (secs: any[]) => secs.forEach((sec) => sec.items.forEach((it: any) => {
    const w = it.widget;
    if (w?.type === "insight") pageWidgets.push(w);
    if (w?.type === "visualizationSwitcher") pageWidgets.push(...(w.visualizations ?? []));
    if (w?.type === "IDashboardLayout") walkW(w.sections);
  }));
  walkW(pageSections);
  const shown = (key: string) => !pageWidgets.length ||
    !pageWidgets.every((w) => (w.ignoreDashboardFilters ?? []).some((r: any) => rid(r.displayForm) === (attrDefs[key]?.label ?? key)));
  // the page as GoodData objects: visualizations with the filters the app applies, and the tab's filter context
  const pageInfos: WidgetInfo[] = pageWidgets.filter((w) => w.insight).map((w) => ({
    title: w.title || TITLES.get(rid(w.insight)) || rid(w.insight), insightId: rid(w.insight),
    widgetId: w.identifier ?? w.localIdentifier ?? w.ref?.identifier, dashboardId: id, tabId: tab?.localIdentifier,
    filters: ctx.filtersFor(w), insight: INSIGHTS.get(rid(w.insight)), dateDataSet: rid(w.dateDataSet),
  }));
  const goTab = (t: string, pg?: string) => { setGroupOpen(undefined); setSt((s) => s && ({ ...s, tab: t, page: pg })); window.scrollTo({ top: 0 }); };
  const setAttr = (label: string, f: IAttributeFilter) => setSt((s) => s && ({ ...s, attr: { ...s.attr, [label]: f } }));
  // dependent filters: the values offered follow the current selection of the parent filters of the tab
  const parentsOf = (key: string) => (attrDefs[key]?.parents ?? []).map((p) => {
    const pk = labelByLocalId[p.localId];
    const f = pk ? st.attr[pk] : undefined;
    return f && !isAll(f) ? { filter: f, over: p.over } : undefined;
  }).filter((x): x is { filter: IAttributeFilter; over: ObjRef | undefined } => !!x);
  const afButton = (label: string) => !(st.attr[label] ?? attrDefs[label]?.initial) ? null : (
    <AttributeFilterButton key={label} filter={st.attr[label] ?? attrDefs[label]!.initial} title={attrDefs[label]?.title} onApply={(f) => setAttr(label, f as IAttributeFilter)}
      selectionMode={attrDefs[label]?.single ? "single" : "multi"} displayAsLabel={attrDefs[label]?.displayAs}
      resetOnParentFilterChange={false}
      parentFilters={parentsOf(label).length ? parentsOf(label).map((p) => p.filter) : undefined}
      parentFilterOverAttribute={parentsOf(label).some((p) => p.over) ? (_f: any, i: number) => parentsOf(label)[i]?.over as ObjRef : undefined} />
  );

  return (
    <div className="dv">
      <header className="dv-head">
        <div className="dv-h1">
          <h1>{dash.title}</h1>
          {dash.description && <span className="info light" data-tip={dash.description}>i</span>}
          <div className="dv-head-actions">
            <button className="ghost-btn" onClick={() => { STATE_CACHE.delete(id); setSt(undefined); setDash({ ...dash }); }}>Reset filters</button>
            <DashboardActions dash={{ id, title: dash.title, tabId: tab?.localIdentifier, filterContext: ctx.filterContextItems() }}
              pageTitle={[tab?.title, page].filter(Boolean).join(" · ")} widgets={pageInfos} aiView={ctx.aiView(pageInfos)} />
          </div>
        </div>
        <nav className="dv-tabs">
          {navTabs.map((t) => (
            <button key={t.localIdentifier} className={t === tab ? "on" : ""} onClick={() => goTab(t.localIdentifier)}>
              {t.title}{reqs.some((r) => r.tab === t.localIdentifier) && <i className="dot" />}
            </button>
          ))}
        </nav>
      </header>
      <div className="dv-sticky">
        <div className="fbar">
          {pages.length > 1 && (
            <div className="seg sub">
              {pages.map((pg) => (
                <button key={pg} className={pg === page ? "on" : ""} onClick={() => goTab(tab.localIdentifier, pg)}>
                  {pg}{reqs.some((r) => r.tab === tab?.localIdentifier && r.page === pg) && <i className="dot" />}
                </button>
              ))}
            </div>
          )}
          {pages.length > 1 && <span className="fsep" />}
          {tabDate && (
            <label className="fpill">
              <span>{tab?.dateFilterConfig?.filterName ?? "Date"}</span>
              <select value={st.date.key} onChange={(e) => setSt((s) => s && ({ ...s, date: DATE_PRESETS.find((p) => p.key === e.target.value) ?? s.date }))}>
                {[...DATE_PRESETS, ...(st.date.key === "custom" ? [st.date] : [])].map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
              </select>
            </label>
          )}
          {[...tabLabels].filter((l) => !grouped.has(l) && shown(l)).map(afButton)}
          {fgroups.filter((g) => g.filters.some((f: any) => shown(labelByLocalId[f.filterLocalIdentifier]))).map((g) => (
            <div key={g.localIdentifier ?? g.title} className="fgroup">
              <button className={`fgroup-btn ${groupOpen === g.title ? "on" : ""}`} onClick={() => setGroupOpen(groupOpen === g.title ? undefined : g.title)}>
                {g.title} <span className="caret">▾</span>
              </button>
              {groupOpen === g.title && <div className="fgroup-pop">{g.filters.map((f: any) => labelByLocalId[f.filterLocalIdentifier]).filter(Boolean).map(afButton)}</div>}
            </div>
          ))}
          {(tab?.parameters ?? []).map((p: any) => {
            const pid = rid(p.ref);
            return (
              <label key={pid} className="fpill param">
                <span>{p.label ?? PARAM_TITLES[pid] ?? pid}</span>
                <select value={st.params[pid]} onChange={(e) => setSt((s) => s && ({ ...s, params: { ...s.params, [pid]: e.target.value } }))}>
                  {(PARAM_VALUES[pid] ?? [st.params[pid]]).map((v) => <option key={v}>{v}</option>)}
                </select>
              </label>
            );
          })}
          {st.cross.map((c) => c.chip ? (
            <span key={c.label} className="xfilter area" title="Units in the area picked on the map – applies to the whole dashboard">
              <span className="xarea"><UiIcon type="geoCollection" size={14} color="primary" /> {c.chip}</span>
              <button className="xremove" title="Remove the map area filter" onClick={() => setSt((s) => s && ({ ...s, cross: s.cross.filter((x) => x !== c) }))}>✕</button>
            </span>
          ) : (
            <span key={c.label} className="xfilter" title="Cross-filter from a click – applies to the whole dashboard">
              <AttributeFilterButton filter={c.filter as IAttributeFilter} title={c.attrTitle}
                onApply={(f) => setSt((s) => s && ({ ...s, cross: isAll(f) ? s.cross.filter((x) => x !== c) : s.cross.map((x) => x === c ? { ...x, filter: f } : x) }))} />
              <button className="xremove" title="Remove cross-filter" onClick={() => setSt((s) => s && ({ ...s, cross: s.cross.filter((x) => x !== c) }))}>✕</button>
            </span>
          ))}
        </div>
      </div>

      <DashCtx.Provider value={ctx}>
        <div className="dv-body" key={ctx.filterKey}>
          <Sections key={page} sections={pageSections} reqs={reqs.filter((r) => r.tab === tab?.localIdentifier && (r.page ?? "") === page)} />
        </div>
      </DashCtx.Provider>

      {menu && <DrillPicker x={menu.x} y={menu.y} actions={menu.actions} onClose={() => setMenu(undefined)} />}
      {kda && <KdaDialog req={kda} onClose={() => setKda(undefined)} />}
      {dialog && (
        <DrillDialog steps={dialog} execConfig={ctx.execConfig} onClose={() => setDialog(undefined)}
          onBack={() => setDialog((d) => d && d.slice(0, -1))}
          onDrill={(e, step, title) => {
            // drill down further inside the dialog (Region › Country › State …)
            if (step.kind !== "definition") return;
            const h: any = (e.drillContext.intersection ?? []).map((x: any) => x.header).find((x: any) => x?.attributeHeader && x?.attributeHeaderItem);
            const down = h && downOf(h.attributeHeader);
            const def = down && drillDownInsight(step.insight as IInsight, h.attributeHeader.identifier, down.label);
            if (def) setDialog((d) => d && [...d, { kind: "definition", insight: def,
              filters: [...step.filters, clickedFilter(h)], title: h.attributeHeaderItem.name }]);
            void title;
          }} />
      )}
    </div>
  );
}

const isAll = (f: any) => !!f?.negativeAttributeFilter && !((f.negativeAttributeFilter.notIn?.values ?? f.negativeAttributeFilter.notIn?.uris ?? []).length);

function mergeCross(cross: Cross[], items: any[]): Cross[] {
  let out = [...cross];
  items.forEach((h) => {
    const label = h.attributeHeader.identifier;
    const value = h.attributeHeaderItem.name;
    out = out.filter((c) => c.label !== label);
    out.push({ label, value, attrTitle: h.attributeHeader.formOf?.name ?? h.attributeHeader.name, filter: valueFilter(label, value) });
  });
  return out;
}
