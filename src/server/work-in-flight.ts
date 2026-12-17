/**
 * work-in-flight.ts – how many tool calls are running right now.
 *
 * The drain at shutdown (`shutdown.ts`) waits for the work in hand. A request
 * handler that has returned is not proof of that: with SSE on `/mcp`, the
 * handler ends when the response stream does, and a client that hangs up ends
 * the stream while its tool call — possibly a confirmed write the repository is
 * still carrying out — keeps running. Every tool call passes through one seam
 * (`apps/tool-defaults.ts`), which counts it here from start to settle.
 *
 * A leaf module: no project imports, so the seam and the shutdown can both use
 * it without a cycle.
 */

let running = 0;

/** Run `work`, counted as a tool call in flight until it settles (resolves or throws). */
export async function countedToolCall<T>(work: () => Promise<T>): Promise<T> {
  running++;
  try {
    return await work();
  } finally {
    running--;
  }
}

/** Tool calls started and not yet settled. */
export function toolCallsInFlight(): number {
  return running;
}
