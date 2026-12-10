/**
 * Native GoodData look & feel for the interactions of the app: the drill picker and the drill dialog are built from
 * the same GoodData UI kit components and CSS classes the GoodData dashboard uses (gd-drill-modal-picker-*,
 * gd-drill-modal-dialog*), and drill down re-renders the SAME visualization one level lower in the hierarchy –
 * exactly like drilling on a GoodData dashboard.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DialogBase, Dropdown, Overlay, UiButton, UiIcon, UiMenu, type IUiMenuItem } from "@gooddata/sdk-ui-kit";
import { IntlWrapper, useBackendStrict, type IDrillEvent, type IExportFunction } from "@gooddata/sdk-ui";
import { InsightRenderer, InsightView, convertInsightToTableDefinition } from "@gooddata/sdk-ui-ext";
import {
  attributeDisplayFormRef,
  idRef,
  insightFilters,
  insightModifyItems,
  insightSetFilters,
  isAttribute,
  modifyAttribute,
  type IColorPalette,
  type IFilter,
  type IInsight,
  type IInsightDefinition,
  type ObjRef,
} from "@gooddata/sdk-model";
import { WORKSPACE } from "./gd";

export type DrillKind = "keyDrivers" | "drillDown" | "drillInto" | "crossFilter" | "drillToUrl";
export type DrillAction = { kind: DrillKind; title: string; run: () => void };

const GROUPS: { kind: DrillKind; title: string; icon: "explainai" | "trendDown" | "drillTo" | "filter" | "link" }[] = [
  { kind: "keyDrivers", title: "Key driver analysis", icon: "explainai" },
  { kind: "drillDown", title: "Drill down", icon: "trendDown" },
  { kind: "drillInto", title: "Drill into", icon: "drillTo" },
  { kind: "crossFilter", title: "Filter by", icon: "filter" },
  { kind: "drillToUrl", title: "Drill to URL", icon: "link" },
];

type MenuData = { interactive: { run: () => void }; group: string };

/** the native drill picker (same component and styling as on a GoodData dashboard), opened at the clicked point */
export function DrillPicker({ x, y, actions, onClose }: { x: number; y: number; actions: DrillAction[]; onClose: () => void }) {
  const items: IUiMenuItem<MenuData>[] = GROUPS.filter((g) => actions.some((a) => a.kind === g.kind)).map((g) => ({
    type: "group",
    id: g.kind,
    stringTitle: g.title,
    data: g.title,
    subItems: actions.filter((a) => a.kind === g.kind).map((a, i) => ({
      type: "interactive",
      id: `${g.kind}-${i}`,
      stringTitle: a.title,
      iconLeft: <UiIcon type={g.icon} size={16} color="complementary-5" />,
      data: { run: a.run },
    })),
  }));
  return (
    <IntlWrapper locale="en-US">
      <span className="dv-drill-anchor" style={{ position: "fixed", left: x, top: y, width: 1, height: 1 }} />
      <div className="gd-drill-modal-picker-overlay-mask">
        <Overlay closeOnOutsideClick closeOnEscape alignTo=".dv-drill-anchor" onClose={onClose}
          alignPoints={[{ align: "tl tl" }, { align: "tr tr" }, { align: "bl bl" }, { align: "br br" }]}>
          <div className="gd-drill-modal-picker-dropdown s-drill-item-selector-dropdown">
            <UiMenu<MenuData>
              items={items}
              onSelect={(item) => { onClose(); item.data.run(); }}
              ariaAttributes={{ id: "drill-select-menu", "aria-labelledby": "" } as any}
              shouldCloseOnSelect
              onClose={onClose}
            />
          </div>
        </Overlay>
      </div>
    </IntlWrapper>
  );
}

// ------------------------------------------------------------------ drill dialog
export type DialogStep =
  | { kind: "insight"; ref: ObjRef; filters: IFilter[]; title?: string }
  | { kind: "definition"; insight: IInsightDefinition; filters: IFilter[]; title: string }
  | { kind: "node"; node: ReactNode; title: string };

let renderCtx: Promise<{ settings: any; palette: IColorPalette }> | undefined;

/** drill down: the same insight with the clicked attribute replaced by the next level of its hierarchy */
export function drillDownInsight(insight: IInsight, fromLabel: string, toLabel: string): IInsightDefinition | undefined {
  let found = false;
  const out = insightModifyItems(insight, (item) => {
    if (isAttribute(item) && (attributeDisplayFormRef(item) as any).identifier === fromLabel) {
      found = true;
      return modifyAttribute(item, (m) => m.displayForm(idRef(toLabel, "displayForm")));
    }
    return item;
  });
  return found ? out : undefined;
}

type ExportFormat = "xlsx" | "csv" | "raw";
const EXPORTS: { id: ExportFormat; title: string; icon: "fileXlsx" | "fileCsvFormatted" | "fileCsvRaw" }[] = [
  { id: "xlsx", title: "XLSX", icon: "fileXlsx" },
  { id: "csv", title: "CSV (formatted)", icon: "fileCsvFormatted" },
  { id: "raw", title: "CSV (raw)", icon: "fileCsvRaw" },
];

/** the native drill dialog (header with back button + breadcrumbs, visualization, footer with Show as table + Export) */
export function DrillDialog({ steps, execConfig, onBack, onClose, onDrill }: {
  steps: DialogStep[];
  execConfig: any;
  onBack: () => void;
  onClose: () => void;
  onDrill?: (e: IDrillEvent, step: DialogStep, title: string) => void;
}) {
  const backend = useBackendStrict();
  const [ctx, setCtx] = useState<{ settings: any; palette: IColorPalette }>();
  const [loaded, setLoaded] = useState<Record<number, IInsight>>({});
  const [asTable, setAsTable] = useState(false);
  const [exportFn, setExportFn] = useState<IExportFunction>();
  const [exporting, setExporting] = useState(false);
  useEffect(() => {
    renderCtx ??= Promise.all([
      backend.workspace(WORKSPACE).settings().getSettingsForCurrentUser(),
      backend.workspace(WORKSPACE).styling().getColorPalette(),
    ]).then(([settings, palette]) => ({ settings, palette }));
    renderCtx.then(setCtx);
  }, [backend]);
  const i = steps.length - 1;
  const step = steps[i];
  useEffect(() => { setAsTable(false); setExportFn(undefined); }, [i]);
  const titleOf = (s: DialogStep, k: number) => s.title ?? (loaded[k] as any)?.insight.title ?? "";
  const crumb = steps.map(titleOf).filter(Boolean).join(" › ");
  // everything handed to the visualization must keep its identity between renders – a new insight / callback
  // object re-executes it, and the "export ready" state update after each load would loop (blinking pivot table)
  const drillable = useMemo(() => [(h: any) => !!(h?.attributeHeader || h?.attributeHeaderItem)], []);
  const ready = useCallback((fn: IExportFunction) => setExportFn(() => fn), []);
  const onDrillRef = useRef(onDrill); onDrillRef.current = onDrill;

  // the insight with the dialog's filters merged in (InsightRenderer ignores a separate filters prop)
  const loadedI = loaded[i];
  const def: IInsightDefinition | undefined = useMemo(() =>
    step.kind === "definition" ? insightSetFilters(step.insight, [...insightFilters(step.insight), ...step.filters])
      : step.kind === "insight" && loadedI ? insightSetFilters(loadedI, [...insightFilters(loadedI), ...step.filters])
        : undefined, [step, loadedI]);
  const tableDef = useMemo(() => (asTable && def ? convertInsightToTableDefinition(def as IInsight) : undefined), [asTable, def]);
  const onInsightLoaded = useCallback((ins: IInsight) => setLoaded((t) => (t[i] === ins ? t : { ...t, [i]: ins })), [i]);
  const onDrillViz = useCallback((e: IDrillEvent) => { onDrillRef.current?.(e, step, titleOf(step, i)); return true; }, [step, i, loaded]);

  let body: ReactNode;
  if (step.kind === "node") body = step.node;
  else if (tableDef && ctx)
    body = <InsightRenderer key={`t${i}`} insight={tableDef} execConfig={execConfig}
      locale="en-US" settings={ctx.settings} colorPalette={ctx.palette} onExportReady={ready} />;
  else if (step.kind === "insight")
    body = <InsightView key={i} insight={step.ref} filters={step.filters} execConfig={execConfig} showTitle={false}
      drillableItems={onDrill ? drillable : undefined}
      onDrill={onDrillViz}
      onExportReady={ready}
      onInsightLoaded={onInsightLoaded} />;
  else
    body = ctx && def ? <InsightRenderer key={i} insight={def} execConfig={execConfig}
      locale="en-US" settings={ctx.settings} colorPalette={ctx.palette} onExportReady={ready}
      drillableItems={onDrill ? drillable : undefined}
      onDrill={onDrillViz} /> : null;

  const doExport = async (f: ExportFormat) => {
    if (!exportFn) return;
    setExporting(true);
    try {
      const r = await exportFn({ format: f, title: crumb || "export", includeFilterContext: true, mergeHeaders: true });
      const a = document.createElement("a");
      a.href = r.objectUrl;
      a.download = r.fileName ?? `${crumb || "export"}.${f === "xlsx" ? "xlsx" : "csv"}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      setExporting(false);
    }
  };
  const exportItems: IUiMenuItem<{ interactive: ExportFormat }>[] = EXPORTS.map((x) => ({
    type: "interactive", id: x.id, stringTitle: x.title, data: x.id, iconLeft: <UiIcon type={x.icon} size={16} />,
  }));

  return (
    <IntlWrapper locale="en-US">
      <Overlay className="gd-drill-modal-overlay" isModal closeOnEscape closeOnOutsideClick positionType="fixed" onClose={onClose}>
        <DialogBase className="gd-drill-modal-dialog s-drill-modal-dialog" onClose={onClose} displayCloseButton shouldCloseOnEscape
          submitOnEnterKey={false}>
          <div className="gd-dialog-header gd-dialog-header-with-border gd-drill-modal-dialog-header">
            {steps.length > 1 && (
              <button className="gd-button gd-button-primary gd-button-icon-only gd-icon-navigateleft s-drill-reset-button gd-drill-reset-button"
                onClick={onBack} title="Back" />
            )}
            <h3 className="gd-drill-title s-drill-title">{crumb}</h3>
          </div>
          <div className="gd-drill-modal-dialog-content visualization">
            <div className="gd-drill-modal-dialog-content-base">{body}</div>
          </div>
          {step.kind !== "node" && (
            <div className="gd-drill-modal-dialog-footer gd-drill-modal-dialog-footer-with-border s-drill-modal-dialog-footer">
              <UiButton variant="tertiary" iconBefore={asTable ? "visualization" : "table"} isDisabled={!def}
                label={asTable ? "Show as original" : "Show as table"} onClick={() => { setExportFn(undefined); setAsTable((t) => !t); }} />
              <div className="s-export-drilled-insight export-drilled-insight">
                <Dropdown alignPoints={[{ align: "tc bc", offset: { x: -10, y: -5 } }]} autofocusOnOpen shouldTrapFocus={false}
                  renderButton={({ toggleDropdown, buttonRef }) => (
                    <UiButton ref={(r) => { buttonRef.current = r; }} variant="tertiary" iconBefore="download"
                      label={exporting ? "Exporting…" : "Export"} isDisabled={!exportFn || exporting} onClick={() => toggleDropdown()} />
                  )}
                  renderBody={({ closeDropdown, ariaAttributes }) => (
                    <div className="gd-drill-dialog-export">
                      <UiMenu<{ interactive: ExportFormat }> items={exportItems} ariaAttributes={ariaAttributes as any}
                        onClose={closeDropdown} onSelect={(it) => { closeDropdown(); doExport(it.data); }} />
                    </div>
                  )} />
              </div>
            </div>
          )}
        </DialogBase>
      </Overlay>
    </IntlWrapper>
  );
}
