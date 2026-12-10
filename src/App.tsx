import { useEffect, useMemo, useState } from "react";
import tigerFactory, { ContextDeferredAuthProvider, TigerTokenAuthProvider, redirectToTigerAuthentication } from "@gooddata/sdk-backend-tiger";
import { BackendProvider, WorkspaceProvider } from "@gooddata/sdk-ui";
import { ThemeProvider } from "@gooddata/sdk-ui-theme-provider";
import { CHILD_WS, PARENT_WS, STATIC, WORKSPACE, loadConfig, setHost, setWorkspace, type AppConfig } from "./gd";
import { PermsProvider } from "./perms";
import { DashboardView } from "./DashboardView";
import { ChatbotProvider, useChatbot } from "./Chatbot";
import { NativeDashboard } from "./DashboardEditor";
import { Home } from "./Home";

type Persona = "admin" | "franchisee";
const PERSONAS: { id: Persona; name: string; sub: string; initials: string }[] = [
  { id: "admin", name: "Admin", sub: STATIC ? "Full access · sign in with GoodData" : "Full access · parent workspace", initials: "AD" },
  { id: "franchisee", name: "Demo Franchisee", sub: "Own units & region · view, export, AI", initials: "DF" },
];

const DASHES = [
  { id: "la_lead_activity", title: "Lead Activity", icon: "◎" },
  { id: "pnl_corporate_view", title: "P&L Corporate View", icon: "▤" },
];

export default function App() {
  const [cfg, setCfg] = useState<AppConfig>();
  const [err, setErr] = useState<string>();
  // Home page on / off (sidebar switch, remembered in the browser); off = the app opens on the first dashboard
  const [homeOn, setHomeOn] = useState(() => { try { return localStorage.getItem("fc.home") !== "0"; } catch { return true; } });
  const [dash, setDash] = useState(() => (homeOn ? "home" : DASHES[0].id));
  const toggleHome = () => {
    const on = !homeOn;
    try { localStorage.setItem("fc.home", on ? "1" : "0"); } catch { /* private mode */ }
    setHomeOn(on);
    if (!on && dash === "home") setDash(DASHES[0].id);
    if (on) { setCreating(false); setDash("home"); }
  };
  const [tabHint, setTabHint] = useState<string>();
  const [collapsed, setCollapsed] = useState(false);
  // new dashboard: empty native dashboard in edit mode (AI prompt or drag & drop)
  const [creating, setCreating] = useState(false);
  const [rev, setRev] = useState(0);
  // all dashboards of the workspace (the two migrated ones first, then the ones created in the app / GoodData)
  const [list, setList] = useState<{ id: string; title: string; icon: string }[]>(DASHES);
  // "View as": admin of the parent workspace, or the demo franchisee of the child (view only + export + AI)
  // published page: visitors start as the demo franchisee (no sign-in); Admin needs a GoodData sign-in
  const [persona, setPersona] = useState<Persona>(() => { try { return (localStorage.getItem("fc.persona") as Persona) || (STATIC ? "franchisee" : "admin"); } catch { return STATIC ? "franchisee" : "admin"; } });

  useEffect(() => { loadConfig().then((c) => { setHost(c.host); setCfg(c); }).catch((e) => setErr(String(e))); }, []);
  const p: Persona = cfg && persona === "franchisee" && cfg.franchiseeToken ? "franchisee" : "admin";
  const backend = useMemo(() => {
    if (!cfg) return undefined;
    setWorkspace(p === "franchisee" ? CHILD_WS : PARENT_WS);
    if (p === "franchisee") return tigerFactory().onHostname(cfg.host).withAuthentication(new TigerTokenAuthProvider(cfg.franchiseeToken!));
    // Admin on the published page: GoodData session (sign-in redirect when not signed in)
    if (cfg.signIn) return tigerFactory().onHostname(cfg.host).withAuthentication(new ContextDeferredAuthProvider(redirectToTigerAuthentication));
    return tigerFactory().onHostname(cfg.host).withAuthentication(new TigerTokenAuthProvider(cfg.token));
  }, [cfg, p]);
  const switchTo = (x: Persona) => {
    try { localStorage.setItem("fc.persona", x); } catch { /* private mode */ }
    setCreating(false); setTabHint(undefined); setPersona(x);
    if (dash !== "home" && !DASHES.some((d) => d.id === dash)) setDash(homeOn ? "home" : DASHES[0].id);
  };
  const open = (id: string, tab?: string) => { setCreating(false); setDash(id); setTabHint(tab); };
  useEffect(() => {
    if (!backend) return;
    backend.workspace(WORKSPACE).dashboards().getDashboards().then((ds) => {
      const extra = ds.filter((d) => !DASHES.some((k) => k.id === d.identifier))
        .sort((x, y) => x.title.localeCompare(y.title))
        .map((d) => ({ id: d.identifier, title: d.title, icon: "▦" }));
      setList([...DASHES, ...extra]);
    }).catch(() => undefined);
  }, [backend, rev]);
  const canCreate = p === "admin"; // the franchisee has no create-dashboard permission (checked again in NewDashboardButton)
  const created = (id: string) => {
    setCreating(false);
    setRev((r) => r + 1); // reload the list
    setDash(id);
    setTabHint(undefined);
  };
  const migrated = DASHES.some((d) => d.id === dash);

  return (
    <div className={`shell2 ${collapsed ? "collapsed" : ""}`}>
      <aside className="lp">
        <div className="lp-head">
          {collapsed
            ? <img className="brand-mark" src={`${import.meta.env.BASE_URL}franconnect-mark-dark.png`} alt="FranConnect" />
            : <div className="brand"><img src={`${import.meta.env.BASE_URL}franconnect-logo-dark.png`} alt="FranConnect" /><small>Analytics</small></div>}
          <button className="lp-toggle" onClick={() => setCollapsed(!collapsed)} title={collapsed ? "Expand" : "Collapse"}>
            {collapsed ? "»" : "«"}
          </button>
        </div>
        {homeOn && (
          <button className={`lp-item ${dash === "home" && !creating ? "on" : ""}`} onClick={() => open("home")} title="Home">
            <span className="ic">⌂</span>{!collapsed && <span className="tx">Home</span>}
          </button>
        )}
        {!collapsed && <div className="lp-lbl">Dashboards</div>}
        {list.map((d) => (
          <button key={d.id} className={`lp-item ${d.id === dash && !creating ? "on" : ""}`} onClick={() => open(d.id)} title={d.title}>
            <span className="ic">{d.icon}</span>
            {!collapsed && <span className="tx">{d.title}</span>}
          </button>
        ))}
        {canCreate && (
          <button className={`lp-new ${creating ? "on" : ""}`} onClick={() => setCreating(true)} title="New dashboard">
            <span className="ic">+</span>{!collapsed && <span>New dashboard</span>}
          </button>
        )}
        <div className="lp-bottom">
        {!collapsed && (
          <label className="lp-switch" title="Show the Home page (welcome page with KPIs, key drivers and the AI briefing)">
            <span>Home page</span>
            <input type="checkbox" checked={homeOn} onChange={toggleHome} />
            <i aria-hidden />
          </label>
        )}
        {cfg?.franchiseeToken && (
          <div className="lp-persona">
            {!collapsed && <div className="lp-lbl">View as</div>}
            {PERSONAS.map((x) => (
              <button key={x.id} className={`lp-pers ${p === x.id ? "on" : ""}`} onClick={() => switchTo(x.id)} title={`${x.name} – ${x.sub}`}>
                <span className="av">{x.initials}</span>
                {!collapsed && <span className="tx">{x.name}<small>{x.sub}</small></span>}
              </button>
            ))}
          </div>
        )}
        </div>
      </aside>
      <main className="mainpane">
        {err && <div className="error">{err}</div>}
        {backend && (
          <BackendProvider key={p} backend={backend}>
            <WorkspaceProvider workspace={WORKSPACE}>
              <ThemeProvider>
                <PermsProvider>
                <ChatbotProvider>
                  {p === "franchisee" && <div className="viewas-bar">Viewing as <b>Demo Franchisee</b> · only the units co-owned by Jane Franchisee and the leads in Virginia (user data filters) · view only, export and AI</div>}
                  <AmbientDashboard id={creating || dash === "home" ? undefined : dash} title={list.find((d) => d.id === dash)?.title} />
                {dash === "home" && homeOn && !creating ? (
                  <Home onOpen={open} />
                ) : creating ? (
                  <NativeDashboard key={`new${rev}`} onSaved={created} />
                ) : migrated ? (
                  <DashboardView key={dash + (tabHint ?? "") + rev} id={dash} tabHint={tabHint} onOpenDashboard={open} />
                ) : (
                  <NativeDashboard key={dash + rev} id={dash} onSaved={created} />
                )}
                </ChatbotProvider>
                </PermsProvider>
              </ThemeProvider>
            </WorkspaceProvider>
          </BackendProvider>
        )}
      </main>
    </div>
  );
}

/** the dashboard being viewed is the AI Assistant's ambient context */
function AmbientDashboard({ id, title }: { id?: string; title?: string }) {
  const { setDashboard } = useChatbot();
  useEffect(() => { setDashboard(id ? { id, title: title ?? id } : undefined); }, [id, title, setDashboard]);
  return null;
}
