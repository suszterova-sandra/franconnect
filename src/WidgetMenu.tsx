/**
 * Native GoodData widget chrome for the app's tiles: the "?" description bubble and the "…" options menu
 * (Explore from here · Export ▸ XLSX / CSV / raw CSV · Schedule export · Alert), built from the GoodData UI kit like
 * on a GoodData dashboard. Schedule export and Alert create real GoodData automations (same objects the dashboard
 * creates – they show in the dashboard's automation list and send e-mails through the org's notification channel).
 */
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Bubble, BubbleHoverTrigger, DialogBase, Overlay, OverlayController, OverlayControllerProvider, UiIcon, UiMenu, type IUiMenuItem } from "@gooddata/sdk-ui-kit";
import { IntlWrapper, useBackendStrict, type IExportFunction } from "@gooddata/sdk-ui";
import {
  idRef,
  insightFilters,
  insightMeasures,
  insightSetFilters,
  measureAlias,
  measureFormat,
  measureLocalId,
  measureTitle,
  type IFilter,
  type IInsight,
} from "@gooddata/sdk-model";
import { WORKSPACE } from "./gd";
import { useAi } from "./Ai";
import { usePerms } from "./perms";

export type WidgetInfo = {
  title: string;
  description?: string;
  insightId: string;
  widgetId?: string;
  dashboardId: string;
  tabId?: string;
  filters: IFilter[];
  insight?: IInsight;
  exportFn?: IExportFunction;
  /** GoodData AI user context of the dashboard the visualization is on */
  aiView?: any;
  dateDataSet?: string;
};

const AdEmbed = lazy(() => import("./AdEmbed"));
// AD's own pop-ups (dropdowns, color pickers) render at z-index 5001 – the editor overlay stays at that level too
const AD_OVERLAY = OverlayController.getInstance(5000);

type Action = "explore" | "summarize" | "ask" | "xlsx" | "csv" | "raw" | "schedule" | "alert";
type MenuData = { interactive: Action };

const download = (url: string, name: string) => {
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
};

/** hover actions in the top-right corner of a tile */
export function WidgetActions({ info }: { info: WidgetInfo }) {
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<"schedule" | "alert">();
  const [busy, setBusy] = useState<string>();
  const [explore, setExplore] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const anchor = useRef(`dv-wm-${Math.random().toString(36).slice(2)}`).current;

  const perms = usePerms();
  const allowed = (id: string) => ({
    explore: !!perms.canCreateVisualization, summarize: !!perms.canUseAiAssistant, ask: !!perms.canUseAiAssistant,
    export: !!perms.canExportTabular, schedule: !!perms.canCreateAutomation, alert: !!perms.canCreateAutomation,
  } as Record<string, boolean>)[id] ?? true;
  const items: IUiMenuItem<MenuData>[] = ([
    { type: "interactive", id: "explore", stringTitle: "Explore from here", data: "explore",
      iconLeft: <UiIcon type="visualization" size={16} color="complementary-6" /> },
    { type: "interactive", id: "summarize", stringTitle: "Summarize", data: "summarize",
      iconLeft: <UiIcon type="ai" size={16} color="complementary-6" /> },
    { type: "interactive", id: "ask", stringTitle: "Ask about this", data: "ask",
      iconLeft: <UiIcon type="ai" size={16} color="complementary-6" /> },
    { type: "separator", id: "sep" } as any,
    { type: "interactive", id: "export", stringTitle: "Export", data: "xlsx", isDisabled: !info.exportFn,
      iconLeft: <UiIcon type="download" size={16} color="complementary-6" />,
      subItems: [
        { type: "interactive", id: "xlsx", stringTitle: "XLSX", data: "xlsx", iconLeft: <UiIcon type="fileXlsx" size={16} /> },
        { type: "interactive", id: "csv", stringTitle: "CSV (formatted)", data: "csv", iconLeft: <UiIcon type="fileCsvFormatted" size={16} /> },
        { type: "interactive", id: "raw", stringTitle: "CSV (raw)", data: "raw", iconLeft: <UiIcon type="fileCsvRaw" size={16} /> },
      ] },
    { type: "interactive", id: "schedule", stringTitle: "Schedule export", data: "schedule",
      iconLeft: <UiIcon type="clock" size={16} color="complementary-6" /> },
    { type: "interactive", id: "alert", stringTitle: "Alert", data: "alert", isDisabled: !info.insight,
      iconLeft: <UiIcon type="alert" size={16} color="complementary-6" /> },
  ] as IUiMenuItem<MenuData>[]).filter((it: any) => it.type !== "interactive" || allowed(it.id))
    .filter((it: any, i, arr) => it.type !== "separator" || (i > 0 && i < arr.length - 1));

  const ai = useAi();
  const run = async (a: Action) => {
    setOpen(false);
    if (a === "explore") return setExplore(true);
    const object = { id: info.insightId, type: "visualization" as const };
    if (a === "summarize") return ai({ kind: "summary", title: info.title, object, view: info.aiView, visualizations: [{ visualizationId: info.insightId, filters: info.filters }] });
    if (a === "ask") return ai({ kind: "ask", title: info.title, object, view: info.aiView });
    if (a === "schedule" || a === "alert") return setDialog(a);
    if (!info.exportFn) return;
    setBusy("Exporting…");
    try {
      const r = await info.exportFn({ format: a, title: info.title, includeFilterContext: true, mergeHeaders: true });
      download(r.objectUrl, r.fileName ?? `${info.title}.${a === "xlsx" ? "xlsx" : "csv"}`);
      setBusy(undefined);
    } catch (e: any) {
      setBusy(`Export failed: ${e?.message ?? e}`);
      setTimeout(() => setBusy(undefined), 4000);
    }
  };

  return (
    <IntlWrapper locale="en-US">
      <div className={`dv-actions ${open ? "on" : ""}`}>
        {info.description && (
          <BubbleHoverTrigger showDelay={150} hideDelay={100}>
            <button className="dv-act" aria-label="Description"><UiIcon type="question" size={14} color="complementary-6" /></button>
            <Bubble className="bubble-light dv-desc-bubble" alignPoints={[{ align: "bc tc" }, { align: "tc bc" }, { align: "cl cr" }]}>
              <div className="dv-desc-title">{info.title}</div>
              <Description text={info.description} />
            </Bubble>
          </BubbleHoverTrigger>
        )}
        <button ref={btn} className={`dv-act ${anchor}`} aria-label="Options" onClick={() => setOpen((o) => !o)}>
          <UiIcon type="ellipsis" size={14} color="complementary-6" />
        </button>
      </div>
      {busy && <div className="dv-toast">{busy}</div>}
      {open && (
        <Overlay closeOnOutsideClick closeOnEscape alignTo={`.${anchor}`} onClose={() => setOpen(false)}
          alignPoints={[{ align: "tr tl", offset: { x: 6, y: 0 } }, { align: "tl tr", offset: { x: -6, y: 0 } }]}>
          <div className="dv-menu">
            <div className="dv-menu-head"><span>{info.title}</span>
              <button className="dv-menu-x" onClick={() => setOpen(false)} aria-label="Close"><UiIcon type="cross" size={12} color="complementary-6" /></button>
            </div>
            <UiMenu<MenuData> items={items} onSelect={(i) => run(i.data)} shouldCloseOnSelect={false}
              ariaAttributes={{ id: `${anchor}-menu`, "aria-labelledby": anchor } as any} onClose={() => setOpen(false)} />
          </div>
        </Overlay>
      )}
      {dialog && <AutomationDialog kind={dialog} info={info} onClose={() => setDialog(undefined)} />}
      {explore && (
        // the same pop-up as "Explore from here" on a GoodData dashboard (classes and overlay level of sdk-ui-dashboard)
        <OverlayControllerProvider overlayController={AD_OVERLAY}>
          <Overlay containerClassName="gd-insight-editor-overlay" className="gd-edit-insight-modal-overlay" isModal
            closeOnOutsideClick closeOnEscape positionType="fixed" onClose={() => setExplore(false)}
            ignoreClicksOnByClass={[".s-sort-direction-arrow"]} shouldCloseOnClick={(e: any) => e.target !== document.body}>
            <div className="gd-edit-insight-overlay-content s-edit-insight-overlay-content overlay-move-left" role="dialog" aria-modal="true">
              <Suspense fallback={<div className="ad-loading"><div className="ai-dots"><i /><i /><i /></div> Opening Analytical Designer…</div>}>
                <AdEmbed insightId={info.insightId} filters={info.filters} onClose={() => setExplore(false)}
                  onSaved={() => { setBusy("Saved as a new visualization"); setTimeout(() => setBusy(undefined), 3000); }} />
              </Suspense>
            </div>
          </Overlay>
        </OverlayControllerProvider>
      )}
    </IntlWrapper>
  );
}

/** the dashboard's "…" menu: Summarize this tab · Export ▸ · Schedule export · Alert (as on a GoodData dashboard) */
export function DashboardActions({ dash, pageTitle, widgets, aiView }: {
  dash: DashTarget; pageTitle: string; widgets: WidgetInfo[]; aiView?: any;
}) {
  const backend = useBackendStrict();
  const ai = useAi();
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<"schedule" | "alert">();
  const [busy, setBusy] = useState<string>();
  const [full, setFull] = useState<WidgetInfo[]>([]);
  // the page's visualizations with their definitions (tiles that have not been scrolled into view yet are loaded here)
  const withInsights = (ws: WidgetInfo[]) => Promise.all(ws.map(async (w) => w.insight ? w : ({
    ...w, insight: await backend.workspace(WORKSPACE).insights().getInsight(idRef(w.insightId, "insight")).catch(() => undefined),
  }))).then((ws2) => ws2.filter((w) => w.insight));
  type D = { interactive: "summarize" | "xlsx" | "pdf" | "schedule" | "alert" };
  const perms = usePerms();
  const ok = (id: string) => ({ summarize: !!perms.canUseAiAssistant, export: !!perms.canExportTabular,
    schedule: !!perms.canCreateAutomation, alert: !!perms.canCreateAutomation } as Record<string, boolean>)[id] ?? true;
  const items: IUiMenuItem<D>[] = ([
    { type: "interactive", id: "summarize", stringTitle: "Summarize this tab", data: "summarize", isDisabled: !widgets.length,
      iconLeft: <UiIcon type="ai" size={16} color="complementary-6" /> },
    { type: "separator", id: "sep" } as any,
    { type: "interactive", id: "export", stringTitle: "Export", data: "xlsx", iconLeft: <UiIcon type="download" size={16} color="complementary-6" />,
      subItems: [
        { type: "interactive", id: "xlsx", stringTitle: "XLSX (each visualization)", data: "xlsx", iconLeft: <UiIcon type="fileXlsx" size={16} /> },
        { type: "interactive", id: "pdf", stringTitle: "PDF (each visualization)", data: "pdf", iconLeft: <UiIcon type="filePdf" size={16} /> },
      ] },
    { type: "interactive", id: "schedule", stringTitle: "Schedule export", data: "schedule", iconLeft: <UiIcon type="clock" size={16} color="complementary-6" /> },
    { type: "interactive", id: "alert", stringTitle: "Alert", data: "alert", isDisabled: !widgets.length,
      iconLeft: <UiIcon type="alert" size={16} color="complementary-6" /> },
  ] as IUiMenuItem<D>[]).filter((it: any) => it.type !== "interactive" || ok(it.id))
    .filter((it: any, i, arr) => it.type !== "separator" || (i > 0 && i < arr.length - 1));
  const run = async (a: D["interactive"]) => {
    setOpen(false);
    if (a === "summarize") return ai({ kind: "summary", title: pageTitle, object: { id: dash.id, type: "dashboard" }, view: aiView,
      visualizations: widgets.map((w) => ({ visualizationId: w.insightId, filters: w.filters })) });
    if (a === "schedule" || a === "alert") { setFull(await withInsights(widgets)); return setDialog(a); }
    // GoodData's dashboard-level exports reject dashboards with tabs ("Dashboard content is malformed"), so the page
    // is exported visualization by visualization, each with the filters the app applies
    const list = await withInsights(widgets);
    try {
      for (let i = 0; i < list.length; i++) {
        const w = list[i];
        setBusy(`Exporting ${i + 1} / ${list.length} · ${w.title}`);
        const ins = insightSetFilters(w.insight!, [...insightFilters(w.insight!), ...w.filters]);
        const res = await backend.workspace(WORKSPACE).execution().forInsight(ins).execute();
        const r = await res.export({ format: a === "pdf" ? "pdf" : "xlsx", title: w.title, mergeHeaders: true } as any);
        download(r.objectUrl, r.fileName ?? `${w.title}.${a === "pdf" ? "pdf" : "xlsx"}`);
      }
      setBusy(undefined);
    } catch (e: any) {
      setBusy(`Export failed: ${e?.cause?.response?.data?.detail ?? e?.message ?? e}`);
      setTimeout(() => setBusy(undefined), 5000);
    }
  };
  return (
    <IntlWrapper locale="en-US">
      <button className="ghost-btn dv-dash-more" aria-label="Dashboard options" onClick={() => setOpen((o) => !o)}>
        <UiIcon type="ellipsis" size={14} color="complementary-7" />
      </button>
      {busy && <div className="dv-toast">{busy}</div>}
      {open && (
        <Overlay closeOnOutsideClick closeOnEscape alignTo=".dv-dash-more" onClose={() => setOpen(false)}
          alignPoints={[{ align: "br tr", offset: { x: 0, y: 6 } }]}>
          <div className="dv-menu">
            <UiMenu<D> items={items} onSelect={(i) => run(i.data)} shouldCloseOnSelect={false}
              ariaAttributes={{ id: "dv-dash-menu", "aria-labelledby": "dv-dash-more" } as any} onClose={() => setOpen(false)} />
          </div>
        </Overlay>
      )}
      {dialog === "schedule" && <AutomationDialog kind="schedule" dash={{ ...dash, title: `${dash.title} · ${pageTitle}`, widgets: full }} onClose={() => setDialog(undefined)} />}
      {dialog === "alert" && <AutomationDialog kind="alert" choices={full.filter((w) => insightMeasures(w.insight!).length)}
        onClose={() => setDialog(undefined)} />}
    </IntlWrapper>
  );
}

/** description = business definition + "Label: value" lines (Calculation, Unit, Shows, …) – rendered as a small sheet */
const HIDDEN = new Set(["Synonyms", "Note"]);
export function Description({ text }: { text: string }) {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const kv = (l: string) => /^([A-Z][A-Za-z ]{1,18}):\s(.+)$/.exec(l);
  const lead = lines.filter((l) => !kv(l));
  const rows = lines.map(kv).filter((m): m is RegExpExecArray => !!m && !HIDDEN.has(m[1]));
  return (
    <div className="dv-desc">
      {lead.map((l, i) => <p key={i}>{l}</p>)}
      {rows.length > 0 && (
        <dl>{rows.map((m, i) => <div key={i}><dt>{m[1]}</dt><dd>{m[2]}</dd></div>)}</dl>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ schedule export / alert
const CRON: Record<string, { label: string; cron: (h: number) => string }> = {
  daily: { label: "Daily", cron: (h) => `0 0 ${h} * * *` },
  weekly: { label: "Weekly on Monday", cron: (h) => `0 0 ${h} * * MON` },
  monthly: { label: "Monthly on the 1st", cron: (h) => `0 0 ${h} 1 * *` },
};
const OPS = {
  GREATER_THAN: "is above",
  GREATER_THAN_OR_EQUAL_TO: "is above or equal to",
  LESS_THAN: "is below",
  LESS_THAN_OR_EQUAL_TO: "is below or equal to",
} as const;

let channel: Promise<string | undefined> | undefined;

type DashTarget = { id: string; title: string; tabId?: string; filterContext: any[]; widgets?: WidgetInfo[] };

function AutomationDialog({ kind, info: info0, choices, dash, onClose }: {
  kind: "schedule" | "alert"; info?: WidgetInfo; choices?: WidgetInfo[]; dash?: DashTarget; onClose: () => void;
}) {
  const backend = useBackendStrict();
  const [pick, setPick] = useState(0);
  const info: WidgetInfo = info0 ?? choices?.[pick] ?? { title: dash?.title ?? "", insightId: "", dashboardId: dash?.id ?? "", filters: [] };
  const measures = info.insight ? insightMeasures(info.insight) : [];
  const [title, setTitle] = useState(dash && kind === "schedule" ? dash.title : info.title);
  useEffect(() => { if (choices) { setTitle(info.title); setMeasure(measures[0] ? measureLocalId(measures[0]) : ""); } }, [pick]);
  const [freq, setFreq] = useState("weekly");
  const [hour, setHour] = useState(8);
  const [format, setFormat] = useState<"XLSX" | "CSV" | "PDF_TABULAR">("XLSX");
  const [measure, setMeasure] = useState(measures[0] ? measureLocalId(measures[0]) : "");
  const [op, setOp] = useState<keyof typeof OPS>("GREATER_THAN");
  const [value, setValue] = useState("");
  const [once, setOnce] = useState(false);
  const [user, setUser] = useState<{ login: string; email?: string }>();
  const [state, setState] = useState<{ err?: string; saving?: boolean; done?: boolean }>({});

  useEffect(() => {
    backend.currentUser().getUser().then((u) => setUser({ login: u.login, email: u.email }));
    channel ??= backend.organizations().getCurrentOrganization()
      .then((o) => o.notificationChannels().getNotificationChannelsQuery().withSize(100).query())
      .then((r: any) => (r.items.find((c: any) => c.destinationType !== "webhook" && c.destinationType !== "inPlatform") ?? r.items[0])?.id)
      .catch(() => undefined);
  }, [backend]);

  const save = async () => {
    const ch = await channel;
    if (!ch) return setState({ err: "No e-mail notification channel is set up in this GoodData organization." });
    if (!user) return;
    if (kind === "alert" && (value.trim() === "" || isNaN(Number(value)))) return setState({ err: "Enter a number as the threshold." });
    setState({ saving: true });
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const m = measures.find((x) => measureLocalId(x) === measure);
    const base: any = {
      type: "automation",
      title,
      description: "",
      notificationChannel: ch,
      recipients: [{ type: "user", id: user.login, email: user.email }],
      dashboard: { id: info.dashboardId },
      metadata: { widget: dash && kind === "schedule" ? undefined : info.widgetId, targetTabIdentifier: info.tabId ?? dash?.tabId },
      details: { subject: title, widgetName: dash && kind === "schedule" ? undefined : info.title, message: "" },
    };
    try {
      if (kind === "schedule") {
        await backend.workspace(WORKSPACE).automations().createAutomation({
          ...base,
          schedule: { cron: CRON[freq].cron(hour), timezone: tz },
          exportDefinitions: dash ? (dash.widgets ?? []).map((w) => ({
            type: "exportDefinition", title: w.title,
            requestPayload: {
              type: "visualizationObject", fileName: w.title, format: "XLSX",
              content: { visualizationObject: w.insightId, widget: w.widgetId, dashboard: dash.id, filters: w.filters },
            },
          })) : [{
            type: "exportDefinition", title,
            requestPayload: {
              type: "visualizationObject", fileName: title, format,
              content: { visualizationObject: info.insightId, widget: info.widgetId, dashboard: info.dashboardId, filters: info.filters },
            },
          }],
        });
      } else {
        await backend.workspace(WORKSPACE).automations().createAutomation({
          ...base,
          alert: {
            execution: { measures, attributes: [], filters: info.filters },
            condition: {
              type: "comparison", operator: op, right: Number(value),
              left: { id: measure, title: m ? measureAlias(m) ?? measureTitle(m) : undefined, format: m ? measureFormat(m) : undefined },
            },
            trigger: { state: "ACTIVE", mode: once ? "ONCE" : "ALWAYS" },
          },
        });
      }
      setState({ done: true });
      setTimeout(onClose, 1400);
    } catch (e: any) {
      setState({ err: e?.cause?.response?.data?.detail ?? e?.message ?? String(e) });
    }
  };

  return (
    <Overlay className="gd-drill-modal-overlay" isModal closeOnEscape positionType="fixed" onClose={onClose}>
      <DialogBase className="dv-auto-dialog" onClose={onClose} displayCloseButton shouldCloseOnEscape submitOnEnterKey={false}>
        <div className="gd-dialog-header"><h3>{kind === "schedule" ? "Schedule export" : "Create alert"}</h3></div>
        <div className="dv-auto-body">
          {choices && kind === "alert" && (
            <label>Visualization<select value={pick} onChange={(e) => setPick(Number(e.target.value))}>
              {choices.map((c, i) => <option key={i} value={i}>{c.title}</option>)}</select></label>
          )}
          <label>{kind === "schedule" ? "Subject" : "Name"}<input className="gd-input-field" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
          {kind === "schedule" ? (
            <>
              <div className="dv-auto-row">
                <label>Repeats<select value={freq} onChange={(e) => setFreq(e.target.value)}>
                  {Object.entries(CRON).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></label>
                <label>At<select value={hour} onChange={(e) => setHour(Number(e.target.value))}>
                  {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}</select></label>
              </div>
              {dash ? <div className="dv-auto-note">Attachments: one XLSX per visualization of this page ({dash.widgets?.length ?? 0})</div> : (
              <label>Attachment<select value={format} onChange={(e) => setFormat(e.target.value as any)}>
                <option value="XLSX">XLSX</option><option value="CSV">CSV</option><option value="PDF_TABULAR">PDF (table)</option></select></label>)}
            </>
          ) : (
            <>
              <label>When<select value={measure} onChange={(e) => setMeasure(e.target.value)}>
                {measures.map((x) => <option key={measureLocalId(x)} value={measureLocalId(x)}>{measureAlias(x) ?? measureTitle(x) ?? measureLocalId(x)}</option>)}</select></label>
              <div className="dv-auto-row">
                <label>Condition<select value={op} onChange={(e) => setOp(e.target.value as any)}>
                  {Object.entries(OPS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                <label>Value<input className="gd-input-field" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder="e.g. 1000" /></label>
              </div>
              <label className="dv-auto-check"><input type="checkbox" checked={once} onChange={(e) => setOnce(e.target.checked)} /> Trigger only once</label>
            </>
          )}
          <div className="dv-auto-note">Sent to you by e-mail · the current filters are applied</div>
          {state.err && <div className="dv-auto-err">{state.err}</div>}
        </div>
        <div className="gd-dialog-footer dv-auto-foot">
          <button className="gd-button gd-button-secondary" onClick={onClose}>Cancel</button>
          <button className="gd-button gd-button-action" disabled={state.saving || state.done} onClick={save}>
            {state.done ? "Saved ✓" : state.saving ? "Saving…" : kind === "schedule" ? "Schedule" : "Create"}</button>
        </div>
      </DialogBase>
    </Overlay>
  );
}
