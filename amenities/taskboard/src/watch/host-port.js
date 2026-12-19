/**
 * Slice B extension point (Host watch service port implementation). Safe no-op until B implements
 * `ctx.provide('fishballWatch', port)` at Host scope, exposing finish/inspect/reconcile from
 * WATCH_SERVICE_PORT and delegating to slice A's bound service. The index calls this once per
 * row apply; return a disposer to withdraw the provided port.
 */
export function provideWatchHost(_ctx, _input) {}
