/**
 * Slice C extension point (owner routes in a new route file; UI changes live in client files).
 * The index registers it beside registerRoutes with the same bound-service lookup. Returns a
 * disposer; currently registers nothing so existing routes and tests are unchanged. Slice C owns
 * POST WATCH_ROUTE.pause and WATCH_ROUTE.resume here and may not need to edit routes.js.
 */
export function registerWatchRoutes(_ctx, _dependencies) {
  return () => {}
}
