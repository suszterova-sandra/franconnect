/**
 * #12 Dynamic compound grid – the MicroStrategy compound grid in ONE table, built by the user:
 *   rows    = any number of attributes (Category › Sub-category by default), subtotals on every level
 *   columns = Year › Month / Year › Quarter / Year / none, with the chosen measures per period
 *   then    = the chosen KPIs ONCE after the periods (Total · Prior Year · Variance · YoY % · % of total)
 * Two executions on the governed metrics (same filters and data permissions as the dashboard):
 *   1) amount (+ prior year) by rows × period   2) amount + prior year by rows.
 * Subtotals sum additive values (amount, prior year); variance, YoY % and share are recalculated from the sums.
 * Click a row header or a value for the units behind it; Export downloads the grid exactly as shown.
 */
import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useExecutionDataView } from "@gooddata/sdk-ui";
import { PivotTable } from "@gooddata/sdk-ui-pivot";
import type { IFilter } from "@gooddata/sdk-model";
import { DrillDialog } from "./Interactions";
import { attr, inFilter, metric } from "./gd";

type Side = "revenue" | "costs";
const SIDE = {
  revenue: { flag: "pnl_is_revenue", up: true },
  costs: { flag: "pnl_is_expense", up: false },
};
/** attributes a user can put in the rows */
const ROW_OPTS: [string, string][] = [
  ["pnl_category_name", "Category"], ["pnl_kpi_name", "Sub-category"], ["pnl_pl_group", "P&L Group"],
  ["pnl_region", "Region"], ["pnl_country", "Country"], ["pnl_segment_name", "Segment"], ["pnl_unit_type", "Unit Type"],
  ["pnl_franchise_type", "Ownership Type"], ["pnl_owner", "Owner"], ["pnl_unit_name", "Unit"],
];
const YEAR = "pnl_month.year";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
type Grain = "month" | "yearMonth" | "quarter" | "year" | "none";
const GRAINS: Record<Grain, { label: string; unit: string; inner?: string }> = {
  month: { label: "Month (Jan 2025)", unit: "months", inner: "pnl_month.monthOfYear" },
  yearMonth: { label: "Year › Month", unit: "months", inner: "pnl_month.monthOfYear" },
  quarter: { label: "Year › Quarter", unit: "quarters", inner: "pnl_month.quarterOfYear" },
  year: { label: "Year", unit: "years" },
  none: { label: "No periods (totals only)", unit: "" },
};
type PM = "amt" | "py" | "var" | "yoy";
type EK = "total" | "py" | "var" | "yoy" | "share";
const PM_T: Record<PM, string> = { amt: "Amount", py: "Prior Year", var: "Variance", yoy: "YoY %" };
const PMS = Object.keys(PM_T) as PM[];
const EKS: EK[] = ["total", "py", "var", "yoy", "share"];
const ekTitle = (side: Side, k: EK) =>
  ({ total: "Total", py: "Prior Year", var: "Variance", yoy: "YoY %", share: side === "revenue" ? "% of Revenue" : "% of Costs" })[k];

type Fmt = "compact" | "exact";
type Cfg = { rows: string[]; grain: Grain; per: PM[]; end: EK[]; fmt: Fmt };
/** the standard (MicroStrategy) layout */
const DEFAULT: Cfg = { rows: ["pnl_category_name", "pnl_kpi_name"], grain: "month", per: ["amt"], end: ["total", "yoy", "share"], fmt: "compact" };
const LS = (side: Side) => `fc.cg.${side}`;
const loadCfg = (side: Side): Cfg => {
  try { const c = JSON.parse(localStorage.getItem(LS(side)) ?? ""); if (c?.rows?.length) return { ...DEFAULT, ...c }; } catch { /* none saved */ }
  return DEFAULT;
};

type Pair = { amt: number; py: number | null };
type Agg = { cols: Record<string, Pair>; total: number; py: number | null };
type Col = { key: string; year: string; label: string; raw?: string };
type Line = { path: string[]; agg: Agg };
type Node = { path: string[]; agg: Agg; children?: Node[]; leaf?: boolean; showSub?: boolean };
type Head = { level: number; text: string; rowSpan: number; colSpan: number; path?: string[] };
type Row = { heads: Head[]; agg: Agg; path: string[]; kind: "line" | "sub" };

const num = (v: unknown) => (v == null || v === "" ? null : Number(v));
const fmtMoney = (v: number | null | undefined, fmt: Fmt) => {
  if (v == null) return "";
  const a = Math.abs(v);
  const s = fmt === "exact" ? Math.round(a).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })
    : a >= 1e9 ? `$${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `$${(a / 1e6).toFixed(2)}M` : a >= 1e3 ? `$${(a / 1e3).toFixed(2)}K` : `$${a.toFixed(0)}`;
  return v < 0 ? `(${s})` : s;
};
const fmtPct = (v: number | null | undefined) =>
  (v == null || !isFinite(v) ? "–" : v < 0 ? `(${(Math.abs(v) * 100).toFixed(2)}%)` : `${(v * 100).toFixed(2)}%`);
const yoyOf = (a: number, py: number | null) => (py ? (a - py) / Math.abs(py) : null);
const addPy = (a: number | null, b: number | null) => (a == null && b == null ? null : (a ?? 0) + (b ?? 0));
const emptyAgg = (): Agg => ({ cols: {}, total: 0, py: null });
function merge(into: Agg, x: Agg) {
  into.total += x.total;
  into.py = addPy(into.py, x.py);
  Object.entries(x.cols).forEach(([k, p]) => {
    const c = (into.cols[k] ??= { amt: 0, py: null });
    c.amt += p.amt;
    c.py = addPy(c.py, p.py);
  });
}

export function CompoundGrid({ side, filters }: { side: Side; filters?: IFilter[] }) {
  const s = SIDE[side];
  const [cfg, setCfgState] = useState<Cfg>(() => loadCfg(side));
  const setCfg = (c: Cfg) => { setCfgState(c); try { localStorage.setItem(LS(side), JSON.stringify(c)); } catch { /* private mode */ } };
  const [designer, setDesigner] = useState(false);
  const [drill, setDrill] = useState<{ title: string; f: IFilter[] }>();
  const g = GRAINS[cfg.grain];
  const timeAttrs = cfg.grain === "none" ? [] : [YEAR, ...(g.inner ? [g.inner] : [])];
  const needPy = cfg.per.some((p) => p !== "amt");
  const base = useMemo(() => [inFilter(s.flag, ["Y"]), ...(filters ?? [])], [s, filters]);
  const deps = [side, JSON.stringify(filters ?? null), cfg.rows.join(","), cfg.grain, needPy];

  const byPeriod = useExecutionDataView({
    execution: timeAttrs.length ? {
      seriesBy: [metric("pnl_amount_sum", "Amount"), ...(needPy ? [metric("pnl_amount_py", "Prior year")] : [])],
      slicesBy: [...cfg.rows, ...timeAttrs].map((a) => attr(a)), filters: base,
    } : undefined,
  }, deps);
  const byRow = useExecutionDataView({
    execution: { seriesBy: [metric("pnl_amount_sum", "Total"), metric("pnl_amount_py", "Prior year")], slicesBy: cfg.rows.map((a) => attr(a)), filters: base },
  }, deps);

  const L = cfg.rows.length;
  const grid = useMemo(() => {
    if (!byRow.result || (timeAttrs.length && !byPeriod.result)) return undefined;
    const lines = new Map<string, Line>();
    const id = (p: string[]) => p.join("\u0001");
    byRow.result.data().slices().toArray().forEach((sl) => {
      const path = sl.sliceTitles().slice(0, L) as string[];
      const dp = sl.dataPoints();
      lines.set(id(path), { path, agg: { cols: {}, total: num(dp[0]?.rawValue) ?? 0, py: num(dp[1]?.rawValue) } });
    });
    const cols = new Map<string, Col>();
    if (timeAttrs.length) byPeriod.result?.data().slices().toArray().forEach((sl) => {
      const t = sl.sliceTitles() as string[];
      const path = t.slice(0, L), year = t[L], raw = t[L + 1];
      let key = year, label = year;
      if (raw != null && g.inner) {
        // month / quarter of year come back as "01".."12" / "1".."4" (or "Jan" / "Q1" with formatted labels)
        const isQ = cfg.grain === "quarter";
        const i = /^\d+$/.test(raw) ? Number(raw) - 1 : isQ ? Number(raw.replace(/\D/g, "")) - 1 : MONTHS.findIndex((m) => raw.startsWith(m));
        key = `${year}-${String(i).padStart(2, "0")}`;
        label = isQ ? `Q${i + 1}` : `${MONTHS[i] ?? raw}${cfg.grain === "month" ? ` ${year}` : ""}`;
      }
      cols.set(key, { key, year, label, raw: g.inner ? raw : undefined });
      const l = lines.get(id(path)) ?? { path, agg: emptyAgg() };
      const dp = sl.dataPoints();
      l.agg.cols[key] = { amt: num(dp[0]?.rawValue) ?? 0, py: needPy ? num(dp[1]?.rawValue) : null };
      lines.set(id(path), l);
    });
    const grandAmt = (k: string) => [...lines.values()].reduce((a, l) => a + (l.agg.cols[k]?.amt ?? 0), 0);
    // periods that only exist through the prior year (e.g. future months when Prior Year is shown) are left out
    const colList = [...cols.values()].filter((c) => grandAmt(c.key) !== 0).sort((a, b) => a.key.localeCompare(b.key));
    const years = colList.reduce<{ year: string; n: number }[]>((a, c) => {
      if (a.length && a[a.length - 1].year === c.year) a[a.length - 1].n++; else a.push({ year: c.year, n: 1 });
      return a;
    }, []);
    // tree with a subtotal on every level that has more than one row under it
    const build = (ls: Line[], level: number): Node[] => {
      const groups = new Map<string, Line[]>();
      [...ls].sort((a, b) => (a.path[level] ?? "").localeCompare(b.path[level] ?? ""))
        .forEach((l) => groups.set(l.path[level], [...(groups.get(l.path[level]) ?? []), l]));
      return [...groups.values()].map((gl) => {
        if (level === L - 1) return { path: gl[0].path, agg: gl[0].agg, leaf: true };
        const agg = emptyAgg();
        gl.forEach((l) => merge(agg, l.agg));
        return { path: gl[0].path.slice(0, level + 1), agg, children: build(gl, level + 1), showSub: true };
      });
    };
    // like MicroStrategy: lines without any value in the period (and no prior year) are not listed
    const live = [...lines.values()].filter((l) => l.agg.total !== 0 || (l.agg.py ?? 0) !== 0
      || Object.values(l.agg.cols).some((c) => c.amt !== 0 || (c.py ?? 0) !== 0));
    const grand = emptyAgg();
    live.forEach((l) => merge(grand, l.agg));
    const rows: Row[] = [];
    const walk = (nodes: Node[], level: number) => nodes.forEach((n) => {
      const start = rows.length;
      if (n.leaf) rows.push({ heads: [], agg: n.agg, path: n.path, kind: "line" });
      else {
        walk(n.children!, level + 1);
        if (n.showSub) rows.push({ heads: [{ level: level + 1, text: "Total", rowSpan: 1, colSpan: L - 1 - level }], agg: n.agg, path: n.path, kind: "sub" });
      }
      rows[start].heads.unshift({ level, text: n.path[level] || "(empty)", rowSpan: rows.length - start, colSpan: 1, path: n.path.slice(0, level + 1) });
    });
    walk(build(live, 0), 0);
    return { cols: colList, years, rows, grand, lines: live.length };
  }, [byRow.result, byPeriod.result]); // eslint-disable-line react-hooks/exhaustive-deps

  const err = byRow.error ?? byPeriod.error;
  const full = (c: Col) => (cfg.grain === "yearMonth" || cfg.grain === "quarter" ? `${c.label} ${c.year}` : c.label);
  const status = err ? "error" : grid ? "ok" : "loading";
  const std = cfg.rows.join() === DEFAULT.rows.join();
  const rowTitle = (a: string) => ROW_OPTS.find((o) => o[0] === a)?.[1] ?? a;
  // fixed widths: sticky columns must not grow with their content, or the next one's left offset is wrong
  const W = (level: number) => (level === L - 1 ? 220 : 210);
  const left = (level: number) => Array.from({ length: level }, (_, i) => W(i)).reduce((a, b) => a + b, 0);
  const stick = (level: number, span = 1): CSSProperties => {
    const w = Array.from({ length: span }, (_, i) => W(level + i)).reduce((a, b) => a + b, 0);
    return { left: left(level), width: w, minWidth: w, maxWidth: w };
  };

  // ---------- values
  const perVal = (a: Agg, c: Col, m: PM): number | null => {
    const p = a.cols[c.key];
    const amt = p?.amt ?? 0, py = p?.py ?? null;
    return m === "amt" ? amt : m === "py" ? py : m === "var" ? (py == null ? null : amt - py) : yoyOf(amt, py);
  };
  const endVal = (a: Agg, k: EK): number | null =>
    k === "total" ? a.total : k === "py" ? a.py : k === "var" ? (a.py == null ? null : a.total - a.py)
      : k === "yoy" ? yoyOf(a.total, a.py) : grid && grid.grand.total ? a.total / grid.grand.total : null;
  const isPct = (k: string) => k === "yoy" || k === "share";
  const tone = (k: string, v: number | null) => {
    if (v == null || v === 0) return "";
    if (k === "var" || k === "yoy") return (s.up ? v > 0 : v < 0) ? "good" : "bad";
    return v < 0 && !isPct(k) ? "neg" : "";
  };
  const show = (k: string, v: number | null) => (isPct(k) ? fmtPct(v) : fmtMoney(v, cfg.fmt ?? "compact"));

  const open = (title: string, path: string[], col?: Col) => setDrill({
    title,
    f: [...base, ...path.map((v, i) => inFilter(cfg.rows[i], [v])),
      ...(col ? [inFilter(YEAR, [col.year]), ...(col.raw != null && g.inner ? [inFilter(g.inner, [col.raw])] : [])] : [])],
  });
  const cells = (r: Row): ReactNode => <>
    {grid!.cols.map((c) => cfg.per.map((m, i) => {
      const v = perVal(r.agg, c, m);
      return <td key={`${c.key}.${m}`} className={`n ${tone(m, v)} click ${i === 0 && cfg.per.length > 1 ? "pstart" : ""}`}
        onClick={() => open(`${r.path.length ? r.path.join(" › ") : "All"} › ${full(c)}`, r.path, c)}>{show(m, v)}</td>;
    }))}
    {cfg.end.map((k, i) => {
      const v = endVal(r.agg, k);
      return <td key={k} className={`n ${tone(k, v)} ${i === 0 && grid!.cols.length ? "tot" : ""}`}>{show(k, v)}</td>;
    })}
  </>;

  const exportCsv = () => {
    if (!grid) return;
    const q = (x: string) => `"${x.replace(/"/g, '""')}"`;
    const head = [...cfg.rows.map(rowTitle),
      ...grid.cols.flatMap((c) => cfg.per.map((m) => `${full(c)}${cfg.per.length > 1 ? ` ${PM_T[m]}` : ""}`)),
      ...cfg.end.map((k) => ekTitle(side, k))];
    const val = (k: string, v: number | null) => (v == null ? "" : isPct(k) ? v.toFixed(4) : v.toFixed(2));
    const line = (labels: string[], a: Agg) => [...labels.map(q),
      ...grid.cols.flatMap((c) => cfg.per.map((m) => val(m, perVal(a, c, m)))), ...cfg.end.map((k) => val(k, endVal(a, k)))].join(",");
    const out = [head.map(q).join(",")];
    grid.rows.forEach((r) => out.push(line(cfg.rows.map((_, i) =>
      (r.kind === "line" || i < r.path.length ? r.path[i] ?? "" : i === r.path.length ? "Total" : "")), r.agg)));
    out.push(line(["Total", ...cfg.rows.slice(1).map(() => "")], grid.grand));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + out.join("\r\n")], { type: "text/csv;charset=utf-8" }));
    a.download = `${side === "revenue" ? "Revenue" : "Cost"} compound grid.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  // ---------- header: [year groups] · periods · [measure per period]; the end KPIs sit under "Period" in the last row
  const hasPeriods = cfg.grain !== "none" && !!grid?.cols.length;
  const grouped = hasPeriods && (cfg.grain === "yearMonth" || cfg.grain === "quarter");
  const multi = hasPeriods && cfg.per.length > 1;
  const H = hasPeriods ? (grouped ? 1 : 0) + 1 + (multi ? 1 : 0) : 1;
  const top = (i: number): CSSProperties => ({ top: i * 31 });
  const endHeads = (rowIdx: number) => cfg.end.map((k, i) =>
    <th key={k} className={`n ${i === 0 && hasPeriods ? "tot" : ""}`} style={top(rowIdx)}>{ekTitle(side, k)}</th>);
  const periodHeads = (rowIdx: number) => grid!.cols.map((c) =>
    <th key={c.key} colSpan={cfg.per.length} className={multi ? "grp" : "n"} style={top(rowIdx)}>{c.label}</th>);

  const move = (i: number, d: number) => { const r = [...cfg.rows]; [r[i + d], r[i]] = [r[i], r[i + d]]; setCfg({ ...cfg, rows: r }); };
  const toggle = <T extends string>(list: T[], all: T[], x: T, min: number) => {
    const next = list.includes(x) ? list.filter((y) => y !== x) : all.filter((y) => y === x || list.includes(y));
    return next.length >= min ? next : list;
  };

  return (
    <div className="cg">
      <div className="cards-bar">
        <span className="note">
          {status === "loading" ? "Loading…" : status === "error" ? String(err?.message ?? "Error")
            : <><b>{grid!.lines}</b> rows · {cfg.rows.map(rowTitle).join(" › ")}{hasPeriods && <> × <b>{grid!.cols.length}</b> {g.unit}</>} · click a value for the units behind it</>}
        </span>
        <button className={`ghost-btn ${designer ? "on" : ""}`} onClick={() => setDesigner(!designer)}>⚙ Customize grid</button>
        <button className="ghost-btn" onClick={exportCsv} disabled={!grid} title="Download the grid as shown (opens in Excel)">⤓ Export</button>
      </div>

      {designer && (
        <div className="cg-designer">
          <div className="cg-field">
            <span>Rows</span>
            <div className="cg-chips">
              {cfg.rows.map((a, i) => (
                <span key={a} className="cg-chip">
                  {i > 0 && <button title="Move left" onClick={() => move(i, -1)}>‹</button>}
                  {rowTitle(a)}
                  {i < L - 1 && <button title="Move right" onClick={() => move(i, 1)}>›</button>}
                  {L > 1 && <button title="Remove" onClick={() => setCfg({ ...cfg, rows: cfg.rows.filter((x) => x !== a) })}>×</button>}
                </span>
              ))}
              <select className="mini" value="" onChange={(e) => e.target.value && setCfg({ ...cfg, rows: [...cfg.rows, e.target.value] })}>
                <option value="">+ Add attribute</option>
                {ROW_OPTS.filter((o) => !cfg.rows.includes(o[0])).map(([v, t]) => <option key={v} value={v}>{t}</option>)}
              </select>
            </div>
          </div>
          <div className="cg-field">
            <span>Columns</span>
            <select className="mini" value={cfg.grain}
              onChange={(e) => { const grain = e.target.value as Grain; setCfg({ ...cfg, grain, end: grain === "none" && !cfg.end.length ? ["total"] : cfg.end }); }}>
              {(Object.keys(GRAINS) as Grain[]).map((k) => <option key={k} value={k}>{GRAINS[k].label}</option>)}
            </select>
          </div>
          {cfg.grain !== "none" && (
            <div className="cg-field">
              <span>Per period</span>
              <div className="cg-chips">{PMS.map((m) => (
                <button key={m} className={`cg-tog ${cfg.per.includes(m) ? "on" : ""}`}
                  onClick={() => setCfg({ ...cfg, per: toggle(cfg.per, PMS, m, 1) })}>{PM_T[m]}</button>
              ))}</div>
            </div>
          )}
          <div className="cg-field">
            <span>{cfg.grain === "none" ? "Measures" : "After the periods"}</span>
            <div className="cg-chips">{EKS.map((k) => (
              <button key={k} className={`cg-tog ${cfg.end.includes(k) ? "on" : ""}`}
                onClick={() => setCfg({ ...cfg, end: toggle(cfg.end, EKS, k, cfg.grain === "none" ? 1 : 0) })}>{ekTitle(side, k)}</button>
            ))}</div>
          </div>
          <div className="cg-field">
            <span>Numbers</span>
            <div className="cg-chips">{(["compact", "exact"] as Fmt[]).map((f) => (
              <button key={f} className={`cg-tog ${(cfg.fmt ?? "compact") === f ? "on" : ""}`} onClick={() => setCfg({ ...cfg, fmt: f })}>
                {f === "compact" ? "$204.48K" : "$204,480"}</button>))}</div>
          </div>
          <button className="link" onClick={() => setCfg(DEFAULT)}>Reset to the standard layout</button>
        </div>
      )}

      {status === "loading" && <div className="tile-wait" style={{ height: 420 }} />}
      {grid && (
        <div className="cg-scroll">
          <table className="cg-table">
            <thead>
              <tr>
                {std ? <th className="sticky" colSpan={L} rowSpan={H} style={{ ...stick(0, L), ...top(0) }}>{side === "revenue" ? "Revenue line" : "Cost line"}</th>
                  : cfg.rows.map((a, i) => <th key={a} className="sticky" rowSpan={H} style={{ ...stick(i), ...top(0) }}>{rowTitle(a)}</th>)}
                {hasPeriods && (grouped
                  ? grid.years.map((y) => <th key={y.year} colSpan={y.n * cfg.per.length} className="grp year" style={top(0)}>{y.year}</th>)
                  : periodHeads(0))}
                {H > 1 && cfg.end.length > 0 && <th colSpan={cfg.end.length} rowSpan={H - 1} className="grp kpis" style={top(0)}>Period</th>}
                {H === 1 && endHeads(0)}
              </tr>
              {grouped && <tr>{periodHeads(1)}{!multi && endHeads(1)}</tr>}
              {multi && (
                <tr>
                  {grid.cols.flatMap((c) => cfg.per.map((m, i) =>
                    <th key={`${c.key}.${m}`} className={`n ${i === 0 ? "pstart" : ""}`} style={top(H - 1)}>{PM_T[m]}</th>))}
                  {endHeads(H - 1)}
                </tr>
              )}
            </thead>
            <tbody>
              {grid.rows.map((r, ri) => (
                <tr key={ri} className={r.kind === "sub" ? "sub" : ""}>
                  {r.heads.map((h) => (
                    <td key={h.level} rowSpan={h.rowSpan} colSpan={h.colSpan} style={stick(h.level, h.colSpan)}
                      className={`sticky ${h.path && h.level < L - 1 ? "cat" : ""} ${h.path ? "click" : ""}`}
                      onClick={h.path ? () => open(h.path!.join(" › "), h.path!) : undefined}>{h.text}</td>
                  ))}
                  {cells(r)}
                </tr>
              ))}
              <tr className="grand">
                <td className="sticky" colSpan={L} style={stick(0, L)}>Total</td>
                {cells({ heads: [], agg: grid.grand, path: [], kind: "sub" })}
              </tr>
            </tbody>
          </table>
        </div>
      )}
      {drill && (
        <DrillDialog execConfig={undefined} onClose={() => setDrill(undefined)} onBack={() => undefined}
          steps={[{ kind: "node", title: drill.title, node: (
            <PivotTable
              rows={[attr("pnl_unit_name", "Unit"), attr("pnl_center_name", "Center"), attr("pnl_region", "Region")]}
              measures={[metric("pnl_amount_sum", "Amount"), metric("pnl_amount_py", "Prior year")]}
              filters={drill.f}
            />) }]} />
      )}
    </div>
  );
}
