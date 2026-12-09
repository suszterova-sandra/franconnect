/**
 * Home – the welcome page (as in conference_env): what changed, live KPIs, the key drivers behind the change, an AI
 * briefing and a watch list. Everything is GoodData, run as the current user (admin or the demo franchisee):
 *  - KPIs:        executions of the governed metrics (this year vs last year, leads this year vs last year)
 *  - key drivers: key driver analysis of Total Revenue between the last two complete months (business attributes)
 *  - AI briefing: GoodData AI summary of the key P&L and lead visualizations with the same filters
 *  - Ask AI:      the docked AI Assistant with the headline as the question
 */
import { useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import { useBackendStrict } from "@gooddata/sdk-ui";
import { UiIcon } from "@gooddata/sdk-ui-kit";
import { ClientFormatterFacade } from "@gooddata/number-formatter";
import {
  MeasureGroupIdentifier,
  idRef,
  newAttribute,
  newDimension,
  newRelativeDateFilter,
  type IAttributeOrMeasure,
  type IFilter,
} from "@gooddata/sdk-model";
import type { IAnalyticalBackend } from "@gooddata/sdk-backend-spi";
import { WORKSPACE, metric } from "./gd";
import { useChatbot } from "./Chatbot";
import { KDA_ATTRIBUTES } from "./Ai";
import { usePerms } from "./perms";

type Kpi = { id: string; label: string; cur?: number; prev?: number; fmt: "money" | "pct" | "num" | "days"; goodUp: boolean; dash: string; tab?: string };
type Driver = { attr: string; value: string; from: number; to: number; delta: number };
type Data = { kpis: Kpi[]; watch: Kpi[]; drivers: Driver[]; period?: { from: string; to: string }; total?: { from: number; to: number } };

const PNL_YEAR = (o: number) => newRelativeDateFilter(idRef("pnl_month", "dataSet"), "GDC.time.year", o, o);
const LEAD_YEAR = (o: number) => newRelativeDateFilter(idRef("la_inquiry_date", "dataSet"), "GDC.time.year", o, o);
const MONEY = "[>=1000000000]$#,,,.0B;[>=1000000]$#,,.0M;[>=1000]$#,.0K;$#,##0";
const fmt = (v: number | undefined, f: Kpi["fmt"]) => v === undefined || v === null || Number.isNaN(v) ? "–"
  : f === "money" ? ClientFormatterFacade.formatValue(v, MONEY).formattedValue
  : f === "pct" ? `${(v * 100).toFixed(1)}%`
  : f === "days" ? `${Math.round(v)} days` : Math.round(v).toLocaleString("en-US");
const ATTR_TITLE: Record<string, string> = {
  pnl_category_name: "Category", pnl_kpi_name: "Sub-category", pnl_region: "Region", pnl_country: "Country",
  pnl_franchise_type: "Ownership type", pnl_unit_type: "Unit type", pnl_unit_name: "Unit", pnl_owner: "Owner",
};

/** measures only -> numbers */
async function values(b: IAnalyticalBackend, ids: string[], filters: IFilter[]): Promise<(number | undefined)[]> {
  const dv = await b.workspace(WORKSPACE).execution().forItems(ids.map((id) => metric(id)), filters)
    .withDimensions(newDimension([MeasureGroupIdentifier])).execute().then((r) => r.readAll());
  return (dv.data as any[]).map((x) => (x === null || x === undefined ? undefined : Number(x)));
}

async function load(b: IAnalyticalBackend): Promise<Data> {
  const pnlIds = ["pnl_revenue", "pnl_ebitda", "pnl_net_profit", "pnl_gross_profit_margin", "pnl_ebitda_margin", "pnl_net_profit_margin", "pnl_total_costs_margin"];
  const leadIds = ["la_total_leads", "la_closed_leads", "la_close_rate", "la_avg_days_to_close"];
  const [pc, pp, lc, lp] = await Promise.all([
    values(b, pnlIds, [PNL_YEAR(0)]), values(b, pnlIds, [PNL_YEAR(-1)]),
    values(b, leadIds, [LEAD_YEAR(0)]), values(b, leadIds, [LEAD_YEAR(-1)]),
  ]);
  const P = (i: number) => ({ cur: pc[i], prev: pp[i] }), L = (i: number) => ({ cur: lc[i], prev: lp[i] });
  const kpis: Kpi[] = [
    { id: "rev", label: "Total Revenue", ...P(0), fmt: "money", goodUp: true, dash: "pnl_corporate_view" },
    { id: "ebitda", label: "EBITDA", ...P(1), fmt: "money", goodUp: true, dash: "pnl_corporate_view" },
    { id: "np", label: "Net Profit", ...P(2), fmt: "money", goodUp: true, dash: "pnl_corporate_view" },
    { id: "leads", label: "New Leads", ...L(0), fmt: "num", goodUp: true, dash: "la_lead_activity" },
  ];
  const watch: Kpi[] = [
    { id: "gpm", label: "GP Margin", ...P(3), fmt: "pct", goodUp: true, dash: "pnl_corporate_view" },
    { id: "ebm", label: "EBITDA Margin", ...P(4), fmt: "pct", goodUp: true, dash: "pnl_corporate_view" },
    { id: "npm", label: "Net Margin", ...P(5), fmt: "pct", goodUp: true, dash: "pnl_corporate_view" },
    { id: "cost", label: "Costs % of Revenue", ...P(6), fmt: "pct", goodUp: false, dash: "pnl_corporate_view" },
    { id: "closed", label: "Closed Leads", ...L(1), fmt: "num", goodUp: true, dash: "la_lead_activity" },
    { id: "cr", label: "Close Rate", ...L(2), fmt: "pct", goodUp: true, dash: "la_lead_activity" },
    { id: "dtc", label: "Avg Days to Close", ...L(3), fmt: "days", goodUp: false, dash: "la_lead_activity" },
  ];

  // key drivers: revenue of the last two complete months of this year (months with a meaningful amount)
  let drivers: Driver[] = [], period: Data["period"], total: Data["total"];
  try {
    const dv = await b.workspace(WORKSPACE).execution()
      .forItems([newAttribute(idRef("pnl_month.month", "displayForm"), (a) => a.localId("month")), metric("pnl_revenue")] as IAttributeOrMeasure[], [PNL_YEAR(0)])
      .withDimensions(newDimension(["month"]), newDimension([MeasureGroupIdentifier])).execute().then((r) => r.readAll());
    const items = ((dv.headerItems?.[0]?.[0] ?? []) as any[]).map((h, i) => ({
      v: h.attributeHeaderItem?.normalizedValue ?? h.attributeHeaderItem?.uri, n: h.attributeHeaderItem?.name, rev: Number((dv.data as any[])[i]?.[0] ?? 0),
    })).filter((m) => m.v).sort((a, c) => (a.v < c.v ? -1 : 1));
    const avg = items.reduce((s, m) => s + m.rev, 0) / Math.max(1, items.length);
    const full = items.filter((m) => m.rev > avg * 0.2);
    if (full.length >= 2) {
      const [from, to] = full.slice(-2);
      const r = await b.workspace(WORKSPACE).keyDriverAnalysis().computeChangeAnalysis(
        { measure: metric("pnl_revenue"), attributes: KDA_ATTRIBUTES.pnl_corporate_view.map((l) => newAttribute(idRef(l, "displayForm"))) },
        { dateAttribute: newAttribute(idRef("pnl_month.month", "displayForm")), granularity: "GDC.time.month" as any, from: from.v, to: to.v },
      );
      const label = (v: string) => { const [y, m] = v.split("-").map(Number); return new Date(y, m - 1, 1).toLocaleString("en-US", { month: "long", year: "numeric" }); };
      period = { from: label(from.v), to: label(to.v) };
      total = { from: r.fromValue ?? 0, to: r.toValue ?? 0 };
      drivers = r.keyDrivers.filter((k) => k.isSignificantChange)
        .map((k) => ({ attr: ATTR_TITLE[(k.displayForm as any).identifier] ?? (k.displayForm as any).identifier, value: k.value || "(empty)",
          from: k.metricValue.from, to: k.metricValue.to, delta: k.metricValue.delta }))
        .sort((a, c) => Math.abs(c.delta) - Math.abs(a.delta)).slice(0, 5);
    }
  } catch { /* drivers stay empty */ }
  return { kpis, watch, drivers, period, total };
}

const cache = new WeakMap<object, Promise<Data>>();
const briefCache = new WeakMap<object, Promise<string>>();
const BRIEF_VIZ: { id: string; f: IFilter[] }[] = [
  ...["pnl_kpi_revenue", "pnl_kpi_ebitda", "pnl_kpi_net_profit", "pnl_kpi_margins", "pnl_revenue_costs_ebitda_trend", "pnl_revenue_mix"].map((id) => ({ id, f: [PNL_YEAR(0)] })),
  ...["la_kpi_total_leads", "la_kpi_close_rate", "la_volume_close_rate_by_src", "la_leads_by_status_category"].map((id) => ({ id, f: [] as IFilter[] })),
];

export function Home({ onOpen }: { onOpen: (dash: string, tab?: string) => void }) {
  const backend = useBackendStrict();
  const [userName, setUserName] = useState("");
  useEffect(() => { backend.currentUser().getUser().then((u) => setUserName(u.firstName || u.fullName || "")).catch(() => undefined); }, [backend]);
  const chat = useChatbot();
  const perms = usePerms();
  const [data, setData] = useState<Data>();
  const [err, setErr] = useState<string>();
  const [brief, setBrief] = useState<string>();
  const [briefErr, setBriefErr] = useState<string>();
  const [briefOpen, setBriefOpen] = useState(false);
  const [regen, setRegen] = useState(0);

  useEffect(() => {
    let live = true;
    if (!cache.has(backend)) cache.set(backend, load(backend));
    cache.get(backend)!.then((d) => live && setData(d)).catch((e) => { cache.delete(backend); if (live) setErr(String(e?.message ?? e)); });
    return () => { live = false; };
  }, [backend]);
  useEffect(() => {
    if (perms.loaded && !perms.canUseAiAssistant) return;
    let live = true;
    setBrief(undefined); setBriefErr(undefined);
    if (regen || !briefCache.has(backend)) briefCache.set(backend, backend.workspace(WORKSPACE).genAI().summarizeVisualizations({
      visualizations: BRIEF_VIZ.map((v) => ({ visualizationId: v.id, filters: v.f })), filters: [],
      formatHint: "A short executive briefing for the franchisor: 3-5 bullet points, the most important changes first, then what to look at. Do not mention which visualizations or filters were used.",
    }).then((r) => r.summary));
    briefCache.get(backend)!.then((t) => live && setBrief(t)).catch((e) => { briefCache.delete(backend); if (live) setBriefErr(String(e?.message ?? e)); });
    return () => { live = false; };
  }, [backend, regen, perms.loaded, perms.canUseAiAssistant]);

  const rev = data?.kpis[0];
  const chg = (k?: Kpi) => (k && k.cur !== undefined && k.prev ? (k.cur - k.prev) / Math.abs(k.prev) : undefined);
  const revChg = chg(rev);
  const headline = rev && revChg !== undefined
    ? `Revenue ${revChg >= 0 ? "grew" : "fell"} ${Math.abs(revChg * 100).toFixed(1)}% to ${fmt(rev.cur, "money")} this year`
    : undefined;
  const totalDelta = data?.total ? data.total.to - data.total.from : 0;
  const top = data?.drivers.find((d) => Math.sign(d.delta) === Math.sign(totalDelta)) ?? data?.drivers[0];
  const subline = top && data?.period
    ? `${data.period.to} vs ${data.period.from}: ${top.attr} ${top.value} ${top.delta >= 0 ? "added" : "took away"} ${fmt(Math.abs(top.delta), "money")}`
      + (totalDelta && Math.sign(top.delta) === Math.sign(totalDelta) ? ` – ${Math.round(Math.abs(top.delta / totalDelta) * 100)}% of the change.` : ".")
    : undefined;
  const h = new Date().getHours();
  const hello = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  const date = new Date().toLocaleDateString("en-US", { weekday: "long", day: "numeric", month: "long" });
  const maxBar = useMemo(() => Math.max(1, ...(data?.drivers ?? []).map((d) => Math.max(Math.abs(d.from), Math.abs(d.to)))), [data]);
  const ai = !perms.loaded || !!perms.canUseAiAssistant;

  return (
    <div className="home">
      <section className="home-hero">
        <div className="hh-date">{date} · FranConnect network</div>
        <div className="hh-hello">{hello}{userName ? `, ${userName}` : ""}</div>
        <h1>{headline ?? (err ? "Your franchise network at a glance" : <span className="sk sk-title" />)}</h1>
        <p className="hh-sub">{subline ?? (data || err ? "" : <span className="sk sk-line" />)}</p>
        <div className="hh-actions">
          <button className="hbtn primary" onClick={() => onOpen("pnl_corporate_view")}>Open P&amp;L →</button>
          <button className="hbtn glass" onClick={() => onOpen("la_lead_activity")}>Lead Activity →</button>
          {ai && <button className="hbtn glass" onClick={() => chat.ask(headline ? `${headline}. ${subline ?? ""} What drove it and what should I look at?` : "What changed in my franchise network this year?")}>
            <UiIcon type="aiFill" size={14} color="currentColor" /> Ask AI about this</button>}
        </div>
      </section>
      {err && <div className="error">{err}</div>}

      <section className="home-kpis">
        {(data?.kpis ?? [null, null, null, null]).map((k, i) => k ? (
          <button key={k.id} className="hk" onClick={() => onOpen(k.dash)}>
            <span className="hk-l">{k.label}</span>
            <span className="hk-v">{fmt(k.cur, k.fmt)}</span>
            <span className="hk-f"><Delta k={k} /> <span className="muted">vs {fmt(k.prev, k.fmt)} last year</span></span>
          </button>
        ) : <div key={i} className="hk sk-tile" />)}
      </section>

      <section className="home-grid">
        <div className="hcard">
          <div className="hcard-h">
            <h3><UiIcon type="explainai" size={16} color="primary" /> Key drivers</h3>
            <span className="muted">{data?.period ? `Total Revenue · ${data.period.to} vs ${data.period.from} · key driver analysis` : "Key driver analysis of Total Revenue"}</span>
          </div>
          <div className="drivers">
            {!data && [0, 1, 2].map((i) => <div key={i} className="drv sk-tile" />)}
            {data?.drivers.map((d, i) => (
              <button key={i} className="drv" onClick={() => onOpen("pnl_corporate_view")}>
                <span className="drv-main">
                  <small>{d.attr}</small><b>{d.value}</b>
                  <span className="drv-bars"><i className="prev" style={{ width: `${(Math.abs(d.from) / maxBar) * 100}%` }} />
                    <i className={`cur ${d.delta >= 0 ? "up" : "down"}`} style={{ width: `${(Math.abs(d.to) / maxBar) * 100}%` }} /></span>
                </span>
                <span className={`drv-d ${d.delta >= 0 ? "up" : "down"}`}>{d.delta >= 0 ? "+" : "−"}{fmt(Math.abs(d.delta), "money")}
                  {d.from ? <small>{d.delta >= 0 ? "+" : "−"}{Math.abs((d.delta / Math.abs(d.from)) * 100).toFixed(0)}%</small> : null}</span>
              </button>
            ))}
            {data && !data.drivers.length && <div className="muted" style={{ padding: 14 }}>No significant driver found for the last two months.</div>}
          </div>
        </div>

        <div className="hcard briefing">
          <div className="hcard-h">
            <h3><UiIcon type="aiFill" size={16} color="primary" /> AI briefing</h3>
            <span className="muted">GoodData AI summary of the key P&amp;L and lead visualizations · this year</span>
          </div>
          {!ai ? <div className="muted" style={{ padding: 14 }}>AI is not available for this user.</div> : (
            <>
              <div className={`brief ${briefOpen ? "" : "clamped"}`}>
                {brief ? <ReactMarkdown>{brief}</ReactMarkdown>
                  : briefErr ? <div className="muted">The AI briefing is not available right now. <button className="linkbtn" onClick={() => setRegen((r) => r + 1)}>Try again</button></div>
                  : <><div className="thinking"><span className="ai-dots"><i /><i /><i /></span> Reading the dashboards…</div><span className="sk sk-line" /><span className="sk sk-line" /><span className="sk sk-line short" /></>}
              </div>
              {brief && (
                <div className="brief-foot">
                  <button className="linkbtn" onClick={() => setRegen((r) => r + 1)}>Regenerate</button>
                  <button className="linkbtn" onClick={() => setBriefOpen((o) => !o)}>{briefOpen ? "Show less" : "Read the full briefing"}</button>
                </div>
              )}
            </>
          )}
        </div>
      </section>

      <section className="home-watch">
        <div className="hw-title"><h2>Watch list</h2><span className="muted">this year vs last year</span></div>
        <div className="hw-row">
          {(data?.watch ?? [null, null, null, null, null, null, null]).map((k, i) => k ? (
            <button key={k.id} className="hw" onClick={() => onOpen(k.dash)}>
              <span className="hk-l">{k.label}</span><span className="hw-v">{fmt(k.cur, k.fmt)}</span><Delta k={k} />
            </button>
          ) : <div key={i} className="hw sk-tile" />)}
        </div>
      </section>
    </div>
  );
}

function Delta({ k }: { k: Kpi }) {
  if (k.cur === undefined || k.prev === undefined || !k.prev) return null;
  // percentages change in points, days in days, amounts and counts in %
  const pp = k.fmt === "pct", days = k.fmt === "days";
  const d = pp ? (k.cur - k.prev) * 100 : days ? k.cur - k.prev : ((k.cur - k.prev) / Math.abs(k.prev)) * 100;
  const up = d >= 0;
  return <span className={`hd ${up === k.goodUp ? "good" : "bad"}`}>{up ? "▲" : "▼"} {days ? Math.round(Math.abs(d)) : Math.abs(d).toFixed(1)}{pp ? " pp" : days ? " days" : "%"}</span>;
}
