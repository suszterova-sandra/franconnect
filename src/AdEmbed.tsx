/**
 * "Explore from here": Analytical Designer embedded on top of the app, like on a GoodData dashboard – the visualization
 * opens in AD with the filters the tile shows; the user can change it, save it as a new visualization, or cancel.
 * Loaded lazily (AD is large) – see Explore in WidgetMenu.tsx.
 */
import { useMemo, useRef } from "react";
import { AnalyticalDesigner, type AnalyticalDesignerEvent, type IAnalyticalDesignerApi } from "@gooddata/sdk-ui-analytical-designer";
import "@gooddata/sdk-ui-analytical-designer/styles/css/main.css";
import { useBackendStrict } from "@gooddata/sdk-ui";
import { idRef, type IFilter } from "@gooddata/sdk-model";
import { WORKSPACE } from "./gd";

const KEEP = "keepFilterContext";
const q = (r: any) => (r?.identifier ? { identifier: r.identifier } : r?.uri ? { uri: r.uri } : r);

/** the app's (sdk-model) filters -> AD filter context items */
function toAdFilters(filters: IFilter[]): any[] {
  return filters.flatMap((f: any): any[] => {
    if (f.relativeDateFilter) {
      const d = f.relativeDateFilter;
      return [{ relativeDateFilter: { dataSet: q(d.dataSet), granularity: d.granularity, from: d.from, to: d.to } }];
    }
    if (f.absoluteDateFilter) {
      const d = f.absoluteDateFilter;
      return [{ absoluteDateFilter: { dataSet: q(d.dataSet), from: d.from, to: d.to } }];
    }
    if (f.positiveAttributeFilter) {
      const a = f.positiveAttributeFilter;
      const vals = a.in?.values ?? a.in?.uris ?? [];
      return vals.length ? [{ positiveAttributeFilter: { displayForm: q(a.displayForm), in: vals, textFilter: !!a.in?.values } }] : [];
    }
    if (f.negativeAttributeFilter) {
      const a = f.negativeAttributeFilter;
      const vals = a.notIn?.values ?? a.notIn?.uris ?? [];
      return vals.length ? [{ negativeAttributeFilter: { displayForm: q(a.displayForm), notIn: vals, textFilter: !!a.notIn?.values } }] : [];
    }
    return [];
  });
}

export default function AdEmbed({ insightId, filters, onClose, onSaved }: {
  insightId: string; filters: IFilter[]; onClose: () => void; onSaved?: (id: string) => void;
}) {
  const backend = useBackendStrict();
  const api = useRef<IAnalyticalDesignerApi>(null);
  const transfer = useRef({ done: false, tries: 0 });
  const adFilters = useMemo(() => toAdFilters(filters), [filters]);
  const config = useMemo(() => ({ isEmbedded: true, hiddenActions: ["saveAs" as const], sourceInsight: idRef(insightId, "insight"),
    displayedActions: ["cancel" as const] }), [insightId]);
  const send = () => {
    if (transfer.current.done || !adFilters.length) return;
    transfer.current.tries++;
    api.current?.setFilterContext({ filters: adFilters }, KEEP);
  };
  const onEvent = (e: AnalyticalDesignerEvent) => {
    switch (e.type) {
      case "insightRendered": send(); break;
      case "setFilterContextFinished": transfer.current.done = true; break;
      case "appCommandFailed":
        if (e.contextId === KEEP && transfer.current.tries < 15) setTimeout(send, 300);
        break;
      case "visualizationSaved": onSaved?.((e.data as any)?.insight?.identifier); onClose(); break;
      case "insightEditingCancelled": onClose(); break;
      default: break;
    }
  };
  return (
    <AnalyticalDesigner backend={backend} workspace={WORKSPACE} config={config} onEvent={onEvent} apiRef={api}
      onError={() => onClose()} />
  );
}
