/**
 * fishball-taskboard's browser half (docs/plugins/fishball-taskboard.md §4): the "Task board" tab of DSH's
 * right sidebar (a page type opened by kind), a checklist entry in the conversation header and one on the
 * sidebar guide. There is one board, Fishball's own, shown on the manager's conversation (the board's
 * `managerSessionId`, rooted at Home) and on a Project's own Project session (rooted at that Project); any other
 * session's tab says it belongs to Fishball and shows no data. The board is
 * read-only (the user, 2026-11-30): tasks and statuses are Fishball's, through its tools; a card quotes its
 * task into Fishball's composer (`inputActions.insertQuote`, DSH's own Quote). The owner's only writes are
 * Drop, Approve, Send back, Reopen (with a required line), Delete project (after the server's preview) and
 * the procedure library; the server is authoritative and its refusal is shown as it comes.
 *
 * The parts are package-local chunks beside this file (DSH serves only flat `client.<name>.js` siblings),
 * one per area, in `ENTRY.parts`: each `part(kit)` adds its members to the kit the parts before it built.
 * The tab starts as one sub-plugin once every part is in (fishball-ui's load-then-start pattern), so it never
 * draws a partial board; a part that fails to load is logged once and the tab stays off.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  factory(require) {
    const React = require('react')
    const ENTRY = Object.freeze({
      name: 'fishball-taskboard',
      /** The client services the tab uses; the entry waits for them as the tab does. */
      inject: Object.freeze(['slots', 'locale', 'sidebarRight', 'sidebarRightTabs']),
      /** The parts in kit order: each may use what the ones before it added. */
      parts: Object.freeze([
        './client.resources.js', './client.kit.js', './client.style.js', './client.directory.js',
        './client.procedure.js', './client.watch.js', './client.cards.js', './client.project.js', './client.board.js',
      ]),
      unavailable: 'fishball-taskboard: part unavailable',
      loading: 'fishball-taskboard: parts',
    })

    /** What every part starts from: React and DSH's primitives (a chunk imports no module of its own). */
    const base = Object.freeze({ React, h: React.createElement, ui: require('@deepseek-ai/dsh-client-ui-primitives'), entry: ENTRY })
    /** Every part, loaded together and composed in `ENTRY.parts` order into one frozen kit. */
    const loadKit = async () => (await Promise.all(ENTRY.parts.map((chunk) => require.async(chunk))))
      .reduce((kit, module) => Object.freeze({ ...kit, ...module.part(kit) }), base)

    function apply(ctx) {
      ctx.effect(() => {
        let live = true
        loadKit().then((kit) => { if (live) ctx.plugin({ name: ENTRY.name, inject: ENTRY.inject, apply: kit.apply }) })
          .catch((error) => { ctx.logger?.warn?.(ENTRY.unavailable, error) })
        return () => { live = false }
      }, ENTRY.loading)
    }

    return { name: ENTRY.name, inject: ENTRY.inject, apply }
  },
})
/* Side-chunk stamp (DSH revisions client.*.js by client.js alone; scripts/client-stamps.mjs): d57970545a6c13be */
