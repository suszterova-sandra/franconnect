/**
 * GoodData AI Assistant docked on the right – GoodData's own GenAIAssistant (@gooddata/sdk-ui-gen-ai) with a
 * collapsible conversation history and a new-chat button (same as conference_env/demo_app). The dashboard being
 * viewed is the ambient context; "Ask about this", "Summarize" and "Ask AI why" (key driver analysis) open the
 * assistant with the visualization attached and the filters on screen as user context.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { IUserWorkspaceSettings } from "@gooddata/sdk-backend-spi";
import { idRef, type IGenAIUserContext } from "@gooddata/sdk-model";
import { useBackendStrict } from "@gooddata/sdk-ui";
import { UiIcon } from "@gooddata/sdk-ui-kit";
import {
  GenAIAssistant,
  GenAIConversations,
  GenAiStore,
  makeUserItem,
  newMessageAction,
  setAmbientUserContextAction,
  setUserContextAction,
  startNewConversationAction,
  type TextContentObject,
} from "@gooddata/sdk-ui-gen-ai";
import { buildDashboardContext } from "@gooddata/sdk-ui-gen-ai/context";
import "@gooddata/sdk-ui-gen-ai/styles/css/main.css";
import { WORKSPACE } from "./gd";

type Dispatch = (action: any) => void;
type Pending = { text: string; objects: TextContentObject[]; userContext?: IGenAIUserContext };

interface ChatbotApi {
  isOpen: boolean;
  open: () => void;
  close: () => void;
  /** opens the assistant and asks `text` in a fresh conversation */
  ask: (text: string, objects?: TextContentObject[], userContext?: IGenAIUserContext) => void;
  /** ambient context attached to every message: the dashboard being viewed */
  setDashboard: (d: { id: string; title: string } | undefined) => void;
}
const Ctx = createContext<ChatbotApi>({ isOpen: false, open: () => {}, close: () => {}, ask: () => {}, setDashboard: () => {} });
export const useChatbot = () => useContext(Ctx);

const settingsP = new WeakMap<object, Promise<IUserWorkspaceSettings | undefined>>(); // per backend (user)

export function ChatbotProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const dispatchRef = useRef<Dispatch | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  const dashCtx = useRef<IGenAIUserContext | undefined>(undefined);

  const send = useCallback((dispatch: Dispatch, { text, objects, userContext }: Pending) => {
    if (userContext) dispatch(setUserContextAction({ userContext }));
    dispatch(newMessageAction(makeUserItem({ type: "text", text, objects } as any)));
  }, []);
  const startFresh = useCallback((dispatch: Dispatch) => {
    dispatch(startNewConversationAction());
    dispatch(setUserContextAction({ userContext: undefined, replaceUserContext: true }));
    dispatch(setAmbientUserContextAction({ userContext: dashCtx.current }));
  }, []);
  const onDispatcher = useCallback((dispatch: Dispatch) => {
    dispatchRef.current = dispatch;
    startFresh(dispatch);
    if (pendingRef.current) {
      const p = pendingRef.current;
      pendingRef.current = null;
      send(dispatch, p);
    }
  }, [send, startFresh]);
  const ask = useCallback((text: string, objects: TextContentObject[] = [], userContext?: IGenAIUserContext) => {
    const p = { text, objects, userContext };
    if (dispatchRef.current) { startFresh(dispatchRef.current); send(dispatchRef.current, p); } else pendingRef.current = p;
    setIsOpen(true);
  }, [send, startFresh]);
  const setDashboard = useCallback((d: { id: string; title: string } | undefined) => {
    dashCtx.current = d ? buildDashboardContext({ ref: idRef(d.id, "analyticalDashboard"), title: d.title, isNew: false, widgets: [] } as any) : undefined;
    dispatchRef.current?.(setAmbientUserContextAction({ userContext: dashCtx.current }));
  }, []);
  const close = useCallback(() => { dispatchRef.current = null; setIsOpen(false); }, []);

  // the app content makes room for the panel; charts re-measure on resize
  useEffect(() => {
    document.body.classList.toggle("chat-open", isOpen);
    const t = window.setTimeout(() => window.dispatchEvent(new Event("resize")), 220);
    return () => window.clearTimeout(t);
  }, [isOpen]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && isOpen && close();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isOpen, close]);

  const api = useMemo(() => ({ isOpen, open: () => setIsOpen(true), close, ask, setDashboard }), [isOpen, close, ask, setDashboard]);
  return (
    <Ctx.Provider value={api}>
      {children}
      {isOpen && <ChatbotPanel onClose={close} onDispatcher={onDispatcher} />}
      {!isOpen && (
        <button className="ask-ai-launcher" onClick={() => setIsOpen(true)} aria-label="Ask AI">
          <UiIcon type="aiFill" size={18} color="currentColor" /> Ask AI
        </button>
      )}
    </Ctx.Provider>
  );
}

function ChatbotPanel({ onClose, onDispatcher }: { onClose: () => void; onDispatcher: (d: Dispatch) => void }) {
  const backend = useBackendStrict();
  const [settings, setSettings] = useState<{ ready: boolean; value?: IUserWorkspaceSettings }>({ ready: false });
  const [historyCollapsed, setHistoryCollapsed] = useState(true);
  const dispatchRef = useRef<Dispatch | null>(null);
  useEffect(() => {
    // the chat store ignores ambient context until its settings are loaded
    if (!settingsP.has(backend)) settingsP.set(backend, backend.workspace(WORKSPACE).settings().getSettingsForCurrentUser().catch(() => undefined));
    let live = true;
    settingsP.get(backend)!.then((value) => live && setSettings({ ready: true, value }));
    return () => { live = false; };
  }, [backend]);
  const handleDispatcher = useCallback((d: Dispatch) => { dispatchRef.current = d; onDispatcher(d); }, [onDispatcher]);

  return (
    <aside className="gd-chatbot-panel chatbot-dock" aria-label="AI Assistant">
      <div className="chatbot-header">
        <div>
          <h3 className="gd-chatbot-title"><UiIcon type="aiFill" size={16} color="currentColor" /> AI Assistant</h3>
          <div className="chatbot-sub">FranConnect analytics · governed metrics and dashboards</div>
        </div>
        <button onClick={onClose} title="Close AI Assistant" aria-label="Close AI Assistant" className="chatbot-close">✕</button>
      </div>
      <div className="chatbot-body">
        {!settings.ready ? (
          <div className="chatbot-loading"><span className="ai-dots"><i /><i /><i /></span> Connecting the assistant…</div>
        ) : (
          <GenAiStore backend={backend} workspace={WORKSPACE} onDispatcher={handleDispatcher} settings={settings.value}>
            <div className="chatbot-columns">
              <div className={`chatbot-history ${historyCollapsed ? "collapsed" : ""}`}>
                <div className="chatbot-history-head">
                  {!historyCollapsed && <span className="chatbot-history-title">History</span>}
                  <div className="chatbot-history-buttons">
                    <button className="ch-btn accent" title="New chat" aria-label="New chat" onClick={() => dispatchRef.current?.(startNewConversationAction())}>+</button>
                    <button className="ch-btn" title={historyCollapsed ? "Show history" : "Hide history"} onClick={() => setHistoryCollapsed((c) => !c)}>
                      {historyCollapsed ? "⟲" : "‹"}
                    </button>
                  </div>
                </div>
                {!historyCollapsed && <div className="chatbot-history-list"><GenAIConversations locale="en-US" /></div>}
              </div>
              <div className="chatbot-chat"><GenAIAssistant locale="en-US" disableFullControl={true} /></div>
            </div>
          </GenAiStore>
        )}
      </div>
    </aside>
  );
}
