/**
 * The Redshift account behind the workspace allows only a few concurrent connections ("too many connections for user
 * gooddata_svc" / DATA_SOURCE_UNREACHABLE). A dashboard tab fires many executions at once, so every execution of the
 * app goes through a small queue, and a computation refused for the connection limit is retried with back-off.
 */
import { decoratedBackend, DecoratedExecutionFactory, DecoratedExecutionResult, DecoratedPreparedExecution } from "@gooddata/sdk-backend-base";
import type { IAnalyticalBackend, IDataView, IExecutionResult, IPreparedExecution } from "@gooddata/sdk-backend-spi";

const MAX_PARALLEL = 3;
let running = 0;
const queue: (() => void)[] = [];
const acquire = () => new Promise<void>((res) => { if (running < MAX_PARALLEL) { running++; res(); } else queue.push(() => { running++; res(); }); });
const release = () => { running--; queue.shift()?.(); };

const busy = (e: any): boolean => {
  const txt = [e?.message, e?.cause?.message, e?.cause?.response?.data && JSON.stringify(e.cause.response.data), e?.responseBody && JSON.stringify(e.responseBody)]
    .filter(Boolean).join(" ");
  return /too many connections|DATA_SOURCE_UNREACHABLE|connection limit|ECONNRESET|Too Many Requests/i.test(txt) || e?.cause?.response?.status === 429;
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function limited<T>(fn: () => Promise<T>, tries = 7): Promise<T> {
  for (let i = 0; ; i++) {
    await acquire();
    try { return await fn(); }
    catch (e) { if (i >= tries - 1 || !busy(e)) throw e; }
    finally { release(); }
    await wait(800 * (i + 1) + Math.random() * 400);
  }
}

class ThrottledResult extends DecoratedExecutionResult {
  constructor(d: IExecutionResult, private readonly exec: IPreparedExecution) { super(d, (x) => new ThrottledExecution(x)); }
  // a refused computation is not cached on the server, so the same result is simply read again
  readAll(): Promise<IDataView> { return limited(() => super.readAll()); }
  readWindow(offset: number[], size: number[]): Promise<IDataView> { return limited(() => super.readWindow(offset, size)); }
  protected createNew(d: IExecutionResult): IExecutionResult { return new ThrottledResult(d, this.exec); }
}
class ThrottledExecution extends DecoratedPreparedExecution {
  constructor(d: IPreparedExecution) { super(d); }
  execute(): Promise<IExecutionResult> { return limited(() => super.execute()).then((r) => new ThrottledResult(r, this)); }
  protected createNew(d: IPreparedExecution): IPreparedExecution { return new ThrottledExecution(d); }
}

export const throttled = (b: IAnalyticalBackend): IAnalyticalBackend =>
  decoratedBackend(b, { execution: (f) => new DecoratedExecutionFactory(f, (x) => new ThrottledExecution(x)) });
