/**
 * What the current user may do in the current workspace (GoodData workspace permissions). The app shows only the
 * actions the user is allowed: the demo franchisee (view only + export + AI) gets no Edit / New dashboard / Explore
 * (Analytical Designer) / Schedule export / Alert.
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useBackendStrict } from "@gooddata/sdk-ui";
import type { IWorkspacePermissions } from "@gooddata/sdk-model";
import { WORKSPACE } from "./gd";

type Perms = Partial<IWorkspacePermissions> & { loaded?: boolean };
const PermsCtx = createContext<Perms>({});
export const usePerms = () => useContext(PermsCtx);

export function PermsProvider({ children }: { children: ReactNode }) {
  const backend = useBackendStrict();
  const [perms, setPerms] = useState<Perms>({});
  useEffect(() => {
    let live = true;
    backend.workspace(WORKSPACE).permissions().getPermissionsForCurrentUser()
      .then((p) => live && setPerms({ ...p, loaded: true }))
      .catch(() => live && setPerms({ loaded: true }));
    return () => { live = false; };
  }, [backend]);
  return <PermsCtx.Provider value={perms}>{children}</PermsCtx.Provider>;
}
