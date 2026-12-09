/**
 * Dashboards created in the app are the native GoodData dashboard (sdk-ui-dashboard <Dashboard>, React) – view mode
 * with its own Edit button, and in edit mode drag & drop of visualizations, filters, containers, tabs and
 * "Visualization" (a new visualization in Analytical Designer embedded on top of the dashboard, enableInsightEditing).
 * The two migrated dashboards keep the app's own rendering (DashboardView) and are not editable here.
 *
 * "+ New dashboard" opens an empty native dashboard in edit mode. Its empty drop zone (EmptyLayoutDropZoneBodyComponent)
 * shows "Describe your dashboard here…" – the workspace's AI Assistant builds the dashboard; its visualizations and the
 * dashboard are saved and opened – "or" drag & drop, as in GoodData.
 */
import { createContext, useContext, useMemo, useRef, useState } from "react";
import { Dashboard, singleEventTypeHandler } from "@gooddata/sdk-ui-dashboard";
import { useBackendStrict } from "@gooddata/sdk-ui";
import type { IAnalyticalBackend } from "@gooddata/sdk-backend-spi";
import { UiIcon } from "@gooddata/sdk-ui-kit";
import { idRef, type IDashboard, type IInsight } from "@gooddata/sdk-model";
import { WORKSPACE } from "./gd";

const CONFIG = { enableInsightEditing: true, allowCreateInsightRequest: true };
const CreatedCtx = createContext<(id: string) => void>(() => undefined);

/** native GoodData dashboard (view or edit mode); without id = new dashboard */
export function NativeDashboard({ id, onSaved }: { id?: string; onSaved?: (id: string) => void }) {
  const saved = useRef(false);
  const handlers = useMemo(() => [
    singleEventTypeHandler("GDC.DASH/EVT.SAVED", (e: any) => {
      const d = e.payload?.dashboard;
      const sid = d?.identifier ?? d?.ref?.identifier;
      if (sid && !saved.current && (e.payload?.newDashboard || !id)) { saved.current = true; onSaved?.(sid); }
    }),
    singleEventTypeHandler("GDC.DASH/EVT.COPY_SAVED", (e: any) => {
      const d = e.payload?.dashboard;
      const sid = d?.identifier ?? d?.ref?.identifier;
      if (sid) onSaved?.(sid);
    }),
  ], [id]);
  return (
    <CreatedCtx.Provider value={(sid) => onSaved?.(sid)}>
      <div className="native-dash">
        <Dashboard dashboard={id ? idRef(id, "analyticalDashboard") : undefined}
          config={{ ...CONFIG, initialRenderMode: id ? "view" : "edit" }} eventHandlers={handlers}
          EmptyLayoutDropZoneBodyComponent={AiEmptyDropZone} />
      </div>
    </CreatedCtx.Provider>
  );
}

const EFFORT: { id: "LOW" | "MEDIUM" | "HIGH"; label: string }[] = [
  { id: "LOW", label: "Quick" }, { id: "MEDIUM", label: "Balanced" }, { id: "HIGH", label: "Thorough" },
];

/** empty dashboard: "Describe your dashboard here…" (AI) or drag & drop */
function AiEmptyDropZone() {
  const backend = useBackendStrict();
  const onCreated = useContext(CreatedCtx);
  const [prompt, setPrompt] = useState("");
  const [effort, setEffort] = useState<"LOW" | "MEDIUM" | "HIGH">("LOW");
  const [state, setState] = useState<{ busy?: string; err?: string }>({});
  const go = async () => {
    if (!prompt.trim() || state.busy) return;
    try {
      const id = await createWithAi(backend, prompt, effort, (busy) => setState({ busy }));
      onCreated(id);
    } catch (e: any) {
      setState({ err: e?.cause?.response?.data?.detail ?? e?.message ?? String(e) });
    }
  };
  return (
    <div className="aidz">
      <div className="aidz-box">
        <textarea rows={2} value={prompt} placeholder="Describe your dashboard here…" disabled={!!state.busy}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); go(); } }} />
        <div className="aidz-foot">
          {state.busy && <span className="aidz-busy"><span className="ai-dots"><i /><i /><i /></span> {state.busy}</span>}
          {state.err && <span className="aidz-err">{state.err}</span>}
          <span className="aidz-agent">Default AI Assistant</span>
          <select value={effort} onChange={(e) => setEffort(e.target.value as any)} disabled={!!state.busy}>
            {EFFORT.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
          <button className="aidz-send" disabled={!prompt.trim() || !!state.busy} onClick={go} aria-label="Create dashboard">
            <UiIcon type="arrowUp" size={16} color="currentColor" />
          </button>
        </div>
      </div>
      <div className="aidz-or">or</div>
      <div className="aidz-drag">
        Drag
        <UiIcon type="visualizationColumn" size={20} color="complementary-5" />,
        <UiIcon type="directionColumn" size={20} color="complementary-5" />,
        <UiIcon type="visualizationStack" size={20} color="complementary-5" />,
        <UiIcon type="richText" size={20} color="complementary-5" />
        here
      </div>
    </div>
  );
}

/** the AI Assistant builds a dashboard; its visualizations and the dashboard are saved -> dashboard id */
async function createWithAi(backend: IAnalyticalBackend, prompt: string, effort: "LOW" | "MEDIUM" | "HIGH",
  progress: (s: string) => void): Promise<string> {
  progress("The AI Assistant is designing the dashboard…");
  const ws = backend.workspace(WORKSPACE);
  const convs = ws.genAI().getChatConversations();
  const conv = await convs.create();
  const reader = convs.getConversationThread(conv.id)
    .query({ type: "text", text: `Create a new dashboard: ${prompt}` }).withEffort(effort).stream([]).getReader();
  let dash: { dashboard?: IDashboard | null; insights?: IInsight[] | null; saved?: string | null } | undefined;
  const texts: string[] = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const v: any = value;
    if (v.type === "error") throw new Error(v.message);
    if (v.type !== "item" || v.role !== "assistant") continue;
    const c = v.content;
    (c?.type === "multipart" ? c.parts : c ? [c] : []).forEach((p: any) => {
      if (p.type === "dashboard") dash = p;
      if (p.type === "text" && p.text) texts.push(p.text);
    });
    if (dash) progress("Saving the visualizations and the dashboard…");
  }
  if (dash?.saved) return dash.saved;
  if (!dash?.dashboard) throw new Error(texts.join(" ").slice(0, 400) || "The assistant did not return a dashboard.");
  // save the generated visualizations, then the dashboard pointing to them
  const map = new Map<string, string>();
  for (const ins of dash.insights ?? []) {
    const old = (ins as any).insight?.identifier;
    const s = await ws.insights().createInsight({ insight: { ...(ins as any).insight, identifier: undefined, ref: undefined, uri: undefined } } as any);
    if (old) map.set(old, s.insight.identifier);
  }
  const fix = (o: any): any => {
    if (Array.isArray(o)) return o.map(fix);
    if (o && typeof o === "object") {
      if (o.type === "insight" && typeof o.identifier === "string" && map.has(o.identifier)) return { ...o, identifier: map.get(o.identifier) };
      return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, fix(x)]));
    }
    return o;
  };
  const { ref: _r, uri: _u, identifier: _i, ...def } = fix(dash.dashboard) as any;
  const created = await ws.dashboards().createDashboard({ ...def, type: "IDashboard", title: def.title || "AI dashboard" } as any);
  await convs.getConversationThread(conv.id).resaveDashboard((dash.dashboard as any).identifier ?? "", created.identifier).catch(() => undefined);
  return created.identifier;
}
