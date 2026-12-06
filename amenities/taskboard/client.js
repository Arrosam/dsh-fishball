/**
 * fishball-taskboard's browser half (docs/plugins/fishball-taskboard.md §4): the "Task board" tab of
 * DSH's right sidebar (a page type of `sidebarRightTabs`, opened by kind), a checklist entry in the
 * conversation header and one on the sidebar guide. There is one board, Fishball's own: the tab and
 * the entry show it only on the Fishball manager's conversation (the board's `managerSessionId`);
 * any other session's tab says the board belongs to Fishball and shows no data.
 *
 * Two screens share one frame (`Screen`): the board and the settings (auto-update model,
 * paused-by-Stop). The board is read-only (the user, 2026-11-30): no task detail, no edit mode; tasks
 * and statuses are Fishball's, through its tools. Tasks live in nested Projects (the approved design,
 * docs/design/taskboard-v3). Home is a cockpit (docs/design/taskboard-home): a sticky band with one
 * numeral per open status, then what needs the owner, what runs and what is stuck across Projects, and
 * the root Projects as tiles. A Project lists its child folders and the tasks directly in it, under one
 * sticky unit of breadcrumb and summary counts. No bar anywhere (the owner, 2026-12-05). Navigation is local, by Project ID. A task's card quotes it into Fishball's composer through DSH's own
 * quote action (`inputActions.insertQuote`, the one DSH's "Quote" selection pill calls), so the owner
 * tells Fishball what to do in chat. The owner's only writes are Drop (an open task), Approve (one
 * awaiting review, docs/proposals/taskboard-approve/: one click, done), Reopen (a done or dropped
 * one, with a required line for Fishball) and Delete project (after the server's preview). The server
 * is authoritative for every rule and its refusal is shown as it comes.
 *
 * The tab's parts are package-local chunks beside this file (DSH serves only flat `client.<name>.js`
 * siblings of a package's client.js), one per business area, listed in `ENTRY.parts`. Each chunk's
 * `part(kit)` takes the kit the parts before it built and adds its own members; this entry loads them
 * all, then starts the tab as one sub-plugin (the load-then-start pattern of fishball-ui's client.js).
 * Nothing is registered until every part is in, so the tab never draws a partial board; a part that
 * fails to load is logged once and the tab stays off, and parts that arrive after this row stopped
 * are not started.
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
        './client.resources.js',
        './client.kit.js',
        './client.style.js',
        './client.feed.js',
        './client.directory.js',
        './client.procedure.js',
        './client.review.js',
        './client.cards.js',
        './client.home.js',
        './client.settings.js',
        './client.board.js',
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
/* Side-chunk stamp (DSH revisions client.*.js by client.js alone; scripts/client-stamps.mjs): 8f578d3c43bc1d0e */
