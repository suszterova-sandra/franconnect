/** Workspace objects used by the app (all governed objects of franconnect_gooddata). */
import {
  idRef,
  newAttribute,
  newMeasure,
  newPositiveAttributeFilter,
  newRelativeDateFilter,
  type IAttribute,
  type IFilter,
  type IMeasure,
} from "@gooddata/sdk-model";

/** the workspace the app works in: the parent (full access) or the franchisee child (view only + export + AI) */
export let WORKSPACE = "franconnect_gooddata";
export const PARENT_WS = "franconnect_gooddata";
export const CHILD_WS = "franconnect_gooddata_franchisee";
export const setWorkspace = (ws: string) => { WORKSPACE = ws; };
/** GoodData host (set from /app/config) – for "Explore from here" links */
export let HOST = "";
export const setHost = (h: string) => { HOST = h.replace(/\/$/, "").startsWith("http") ? h.replace(/\/$/, "") : `https://${h}`; };

export interface AppConfig {
  host: string;
  token: string;
  franchiseeToken?: string;
  /** Admin signs in with GoodData (session cookies) instead of a token */
  signIn?: boolean;
}

/** static build (GitHub Pages): no server – Admin signs in with GoodData, the demo franchisee uses its hard-coded token */
export const STATIC = import.meta.env.VITE_STATIC === "1";
export const GD_HOST = "https://emotional-lion.trial.cloud.gooddata.com";

export async function loadConfig(): Promise<AppConfig> {
  if (STATIC) {
    const { FRANCHISEE_TOKEN } = await import("./demoUser");
    return { host: GD_HOST, token: "", franchiseeToken: FRANCHISEE_TOKEN, signIn: true };
  }
  const r = await fetch("/app/config").then((x) => x.json());
  if (r.error) throw new Error(r.error);
  return r;
}

export const metric = (id: string, alias?: string, localId?: string): IMeasure =>
  newMeasure(idRef(id, "measure"), (m) => {
    let x = m.localId(localId ?? id);
    if (alias) x = x.alias(alias);
    return x;
  });
export const attr = (label: string, alias?: string): IAttribute =>
  newAttribute(idRef(label, "displayForm"), (a) => (alias ? a.localId(label).alias(alias) : a.localId(label)));
export const inFilter = (label: string, values: string[]): IFilter =>
  newPositiveAttributeFilter(idRef(label, "displayForm"), values);

/** P&L year filter on the P&L month date dataset: 0 = this year, -1 = last year, … */
export const pnlYear = (offset: number): IFilter =>
  newRelativeDateFilter(idRef("pnl_month", "dataSet"), "GDC.time.year", offset, offset);
export const YEAR_OPTIONS = [
  { label: "This year", offset: 0 },
  { label: "Last year", offset: -1 },
  { label: "2 years ago", offset: -2 },
];

export const DASHBOARDS = [
  { id: "la_lead_activity", title: "Lead Activity" },
  { id: "pnl_corporate_view", title: "P&L Dashboard (Corporate View)" },
];
