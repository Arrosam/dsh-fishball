/**
 * Fishball's ask cards, browser half (F-ASKCARD; R-FB-11, R-UI-12; Q-U2), redrawn as the question
 * deck of docs/design/question-card-redesign (v9, approved by the owner 2026-12-10). A package-local
 * chunk of fishball-ui's client, started by client.js as `asksPart`. The card store and its routes
 * stay core's (src/asks/); the drawing is fishball-ui's (R-FB-14).
 *
 * The card is the primary answer channel (the owner, 2026-12-10: "要求在卡片中包含所有回答所需的信
 * 息，还是以卡片为主要的沟通方式"): everything needed to answer is on the card, and the answer is given
 * through the deck's own composer copy, never DSH's composer. It runs only where fishball-ui runs
 * beside core, and draws in the manager's conversation only.
 *
 * This entry loads its parts (package-local chunks, as the Task Board's entry does) in kit order, each
 * adding to one frozen kit: resources → model → motion → style → composer → card → deck. It then
 * registers the closed pile in `conversation.input.dock` and, while the deck is open, the window in
 * the `conversation.composer` chain.
 */
window.__ModuleLoader__.load({
  id: 'fishball-ui',
  chunk: 'client.asks.js',
  factory(require) {
    const React = require('react')
    const ENTRY = Object.freeze({
      name: 'fishball-ui: asks',
      inject: Object.freeze(['slots', 'locale']),
      parts: Object.freeze([
        './client.asks-resources.js', './client.asks-model.js', './client.asks-motion.js', './client.asks-style.js',
        './client.asks-composer.js', './client.asks-card.js', './client.asks-deck.js',
      ]),
      unavailable: 'fishball-ui: asks part unavailable',
      loading: 'fishball-ui: asks parts',
    })

    /** The parts, loaded together and composed in `ENTRY.parts` order over fishball-ui's kit. */
    const loadKit = async (base) => (await Promise.all(ENTRY.parts.map((chunk) => require.async(chunk))))
      .reduce((kit, module) => Object.freeze({ ...kit, ...module.part(kit) }), base)

    /**
     * The deck's two registrations. The window is registered only while the deck is open (as DSH's own
     * question card registers its takeover per request), for the manager's conversation only, and
     * owns the review rows' child slot, the only place they are drawn now.
     */
    function applyDeck(kit, ctx) {
      const { ASKS_UI } = kit
      const deck = kit.createDeck({ ctx })
      const Pile = kit.makePile(deck)
      const Seat = kit.makeSeat(deck)
      ctx.effect(() => kit.mountStyle(kit.DECK_CSS.id, kit.deckCss), 'fishball asks: styles')
      ctx.effect(() => ctx.slots.inject(ASKS_UI.dock.slot, () => ctx.slots.register({
        name: ASKS_UI.dock.slot, id: ASKS_UI.dock.id, order: ASKS_UI.dock.order, inject: (sessionId) => ({ sessionId }),
      }, Pile)), 'fishball asks: pile')
      ctx.effect(() => ctx.slots.inject(ASKS_UI.seat.slot, () => {
        let manager = null
        let dispose = null
        // Follows the deck's open state only: the manager's id is read from the last frame the opening view
        // drew (the page keeps its one Fishball connection only while a view reads it, never for this
        // watcher). A window whose manager changed closes itself (client.asks-deck.js).
        const sync = () => {
          const id = deck.stream.get().frame.managerSessionId
          const want = deck.store.get().open && typeof id === 'string' ? id : null
          if (want === manager) return
          dispose?.()
          dispose = null
          manager = want
          if (want === null) return
          dispose = ctx.slots.register({
            name: ASKS_UI.seat.slot, id: ASKS_UI.seat.id,
            select: (owner) => (owner.sessionId === want ? { sessionId: want } : null),
            children: { [ASKS_UI.rowSlot]: { kind: 'list', scope: 'session' } },
          }, Seat)
        }
        const offStore = deck.store.subscribe(sync)
        sync()
        return () => { offStore(); dispose?.() }
      }), 'fishball asks: deck')
    }

    /** The part as a client plugin over fishball-ui's kit (client.js `kit`). */
    function asksPart(fishballKit) {
      const base = Object.freeze({ ...fishballKit, React, h: React.createElement, ui: require('@deepseek-ai/dsh-client-ui-primitives') })
      function apply(ctx) {
        ctx.effect(() => {
          let live = true
          loadKit(base).then((kit) => { if (live) ctx.plugin({ name: ENTRY.name, inject: ENTRY.inject, apply: (inner) => applyDeck(kit, inner) }) })
            .catch((error) => { ctx.logger?.warn?.(ENTRY.unavailable, error) })
          return () => { live = false }
        }, ENTRY.loading)
      }
      return Object.freeze({ name: ENTRY.name, inject: ENTRY.inject, apply })
    }

    return { asksPart }
  },
})
