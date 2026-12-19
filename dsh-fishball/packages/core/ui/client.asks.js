/**
 * Fishball's ask cards, browser half (F-ASKCARD; R-FB-11, R-UI-12; Q-U2), redrawn as the question
 * deck of docs/design/question-card-redesign (v9, approved by the owner 2026-12-10). A package-local
 * chunk of fishball-ui's client, started by client.js as `asksPart`. The card store and its routes
 * stay core's (src/asks/); the drawing is fishball-ui's (R-FB-14).
 *
 * Everything needed to answer is on the card (the owner, 2026-12-10: "要求在卡片中包含所有回答所需的信息，
 * 还是以卡片为主要的沟通方式"); the answer is typed in DSH's own composer (the owner, 2026-12-11: no
 * second input on the card), whose send answers the expanded card instead of becoming a chat message.
 * It runs only where fishball-ui runs beside core, and draws in Fishball's owner conversations: main's
 * conversation shows and answers every card (Q10 all scope), a Project conversation its own Project's and
 * descendant Projects' cards (subtree scope); a task conversation has no deck.
 *
 * This entry loads its parts (package-local chunks, as the Task Board's entry does) in kit order, each
 * adding to one frozen kit: resources → model → motion → style → card → deck. It then
 * registers the deck in `conversation.input.dock`: the pile line while closed, the window while open,
 * DSH's composer staying visible below both.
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
        './client.asks-card.js', './client.asks-deck.js',
      ]),
      unavailable: 'fishball-ui: asks part unavailable',
      loading: 'fishball-ui: asks parts',
    })

    /** The parts, loaded together and composed in `ENTRY.parts` order over fishball-ui's kit. */
    const loadKit = async (base) => (await Promise.all(ENTRY.parts.map((chunk) => require.async(chunk))))
      .reduce((kit, module) => Object.freeze({ ...kit, ...module.part(kit) }), base)

    /**
     * The deck's one registration, in DSH's session-scoped dock above the composer (no composer takeover:
     * DSH's composer stays the one input). It owns the review rows' child slot, the only place they are drawn.
     */
    function applyDeck(kit, ctx) {
      const { ASKS_UI } = kit
      const deck = kit.createDeck({ ctx })
      const Pile = kit.makePile(deck)
      ctx.effect(() => kit.mountStyle(kit.DECK_CSS.id, kit.deckCss), 'fishball asks: styles')
      ctx.effect(() => ctx.slots.inject(ASKS_UI.dock.slot, () => ctx.slots.register({
        name: ASKS_UI.dock.slot, id: ASKS_UI.dock.id, order: ASKS_UI.dock.order, inject: (sessionId) => ({ sessionId }),
        children: { [ASKS_UI.rowSlot]: { kind: 'list', scope: 'session' } },
      }, Pile)), 'fishball asks: deck')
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
