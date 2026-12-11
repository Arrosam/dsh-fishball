/**
 * The ask deck's cards (design v3–v9): a card is a folder, a tab on a body. The front card shows its
 * whole message (chips, time, context with its images, the question's detail) and then, in the same
 * scroll area, the answer block (the question, its options, the Skip row). A card behind shows its tab
 * and the top edge of its body. A part of client.asks.js.
 */
window.__ModuleLoader__.load({
  id: 'fishball-ui',
  chunk: 'client.asks-card.js',
  factory() {
    const VIEWER_CLOSE_KEY = 'Escape'
    const SHIELD = 'M8 1.5l5.5 2v4.2c0 3.3-2.3 5.7-5.5 6.8C4.8 13.4 2.5 11 2.5 7.7V3.5z'
    function part({ React, h, ui, ASKS_UI, LAYOUT, DECK_CSS: C, DECK_ATTR: A, pickedOf, refusalOf, overLimitOf, contextPieces, ComposerCopy }) {
      const { MarkdownText } = ui
      const HOOK = ASKS_UI.hook
      const Shield = () => h('svg', { width: ASKS_UI.icon.shieldSize, height: ASKS_UI.icon.shieldSize, viewBox: '0 0 16 16', 'aria-hidden': true }, h('path', { d: SHIELD, fill: 'currentColor' }))
      /** "Title · 2/3" on a tab behind: a card of several questions says where this one sits. */
      const tabTitle = (entry, withPlace) => entry.title + (withPlace && entry.of > 1 ? ' · ' + (entry.index + 1) + '/' + entry.of : '')

      function Tab({ entry, copy, title, answered }) {
        return h('div', { className: C.tab },
          h('span', { className: C.tag }, copy['kind.' + entry.kind]),
          h('span', { className: C.title }, title),
          answered ? h('span', { className: C.ok, 'aria-label': copy.answered }, ASKS_UI.tick) : null)
      }

      /**
       * A card behind (v4 ①, v9 ①). Only its tab and its body take the pointer (the layer box itself
       * does not: client.asks-style.js); the window owns hover and click through `on` handlers. Hidden
       * from assistive technology: ‹ › in the head reach every card by keyboard.
       */
      function BackLayer({ entry, depth, geometry, copy, answered, on }) {
        return h('div', {
          className: C.layer + ' ' + C.back, 'data-key': entry.key, [A.kind]: entry.kind, [A.depth]: depth, [A.side]: geometry.sideOf(depth),
          [HOOK.card]: entry.key, 'aria-hidden': true,
          style: { '--fb-d': depth, '--fb-stagger': geometry.stagger + 'px', top: (geometry.reserve - depth * geometry.step) + 'px', left: depth * geometry.inset + 'px', right: depth * geometry.inset + 'px' },
          onPointerOver: on.over, onPointerOut: on.out, onClick: () => on.select(depth),
        }, h(Tab, { entry, copy, title: tabTitle(entry, true), answered }), h('div', { className: C.body }))
      }

      function Figure({ image, caption, onZoom }) {
        return h('figure', { className: C.figure },
          h('button', { type: 'button', onClick: () => onZoom({ url: image.url, caption }), 'aria-label': caption || undefined },
            // The box is reserved from the given size before the image loads (v9 ②: nothing jumps): its aspect,
            // and the width at which it meets the height cap, never wider than the card or the image.
            h('img', {
              src: image.url, width: image.width, height: image.height, alt: caption ?? '', loading: 'lazy', decoding: 'async',
              style: { aspectRatio: image.width + ' / ' + image.height, width: 'min(100%, ' + image.width + 'px, calc(var(--fb-img-max) * ' + image.width / image.height + '))' },
            })),
          caption ? h('figcaption', null, caption) : null)
      }

      /** The card's context (Markdown through DSH's own sanitising renderer) with its images in place. */
      function Context({ card, onZoom }) {
        const pieces = contextPieces(card.context, card.images)
        if (pieces.length === 0) return null
        return h('div', { className: C.context, [HOOK.context]: true }, pieces.map((piece, index) => (piece.image
          ? h(Figure, { key: 'image-' + index, image: piece.image, caption: piece.caption, onZoom })
          : h(MarkdownText, { key: 'text-' + index, text: piece.text }))))
      }

      function Message({ entry, copy, lang, onZoom, children }) {
        const { card, question } = entry
        const approval = entry.kind === ASKS_UI.kinds.approval
        const askedAt = card?.askedAt
        const chips = [
          ...(approval ? [h('span', { key: 'risk', className: C.chip + ' ' + C.shield }, h(Shield), copy.highRisk)] : []),
          ...(entry.kind === ASKS_UI.kinds.review ? [h('span', { key: 'review', className: C.chip }, copy.review)] : []),
        ]
        return h('div', { className: C.message },
          chips.length || askedAt ? h('div', { className: C.meta },
            h('div', { className: C.chips }, chips),
            askedAt ? h('time', { className: C.time, dateTime: new Date(askedAt).toISOString() }, new Date(askedAt).toLocaleString(ASKS_UI.timeLocale[lang])) : null) : null,
          card ? h(Context, { card, onZoom }) : null,
          question?.detail ? h('div', { className: C.detail, [HOOK.detail]: true }, h(MarkdownText, { text: question.detail })) : null,
          children)
      }

      /** A one-line notice above the answer field (a pick that would clear typing, text that does not approve, a refusal, a length bound). */
      const WarnLine = ({ hook, text }) => h('p', { className: C.pickWarning, role: 'status', [hook]: true }, text)
      /**
       * Whether the field's text is free text on an approval card (it picks no option): only the option marked `approve` approves
       * (core's rule: free text never does, high-risk.js), so typed text on an approval card is a reply
       * to Fishball, never a yes. The card says so instead of letting the owner believe it approved (lab,
       * 2026-12-11: "可以，只允许这一次" was sent, refused as unapproved, and Fishball asked again).
       */
      const notApproving = (entry, picked, text) => entry.kind === ASKS_UI.kinds.approval && text.trim() !== '' && !picked.some(Boolean)

      /**
       * The footer's status line for `status`, what the question's line in the composer block says
       * (blockAnswerOf): nothing, the skip token, or the answer text. Derived from the one source the tab's
       * ✓ and the composer block use, never from a confirmed snapshot: an answer edited after it was
       * confirmed shows its new text (F1, 2026-12-11: the footer said "Small" after a Large was sent).
       */
      const statusText = (copy, status) => {
        if (!status) return ''
        return ASKS_UI.tick + ' ' + (status === ASKS_UI.composerBlock.skip ? copy.skipped : copy.answered + ' · “' + status + '”')
      }

      /**
       * The answer block (v5 ②③): the question, its options, its answer field (a pick fills it; its arrow
       * or Enter confirms the answer, approach D: the card is the answer editor) and the Skip row.
       */
      function AnswerBlock({ entry, copy, text, status, locked, warned, onPick, onSkip, field }) {
        const { question, card } = entry
        const multi = question.multi_select === true
        const picked = pickedOf(question, text)
        const state = statusText(copy, status)
        const refused = refusalOf(entry)
        const limit = overLimitOf(question, text)
        return h('div', { className: C.answer },
          h('div', { className: C.qLine },
            h('p', { className: C.qText }, question.question),
            multi ? h('span', { className: C.qHint }, copy.pickAny) : null,
            entry.of > 1 ? h('span', { className: C.qHint }, (entry.index + 1) + '/' + entry.of) : null),
          (question.options ?? []).length ? h('div', { className: C.options, role: multi ? 'group' : 'radiogroup', 'aria-label': question.question },
            question.options.map((option, index) => h('button', {
              key: option.label, type: 'button', className: C.option, role: multi ? 'checkbox' : 'radio', 'aria-checked': picked[index],
              [A.multi]: multi || undefined, disabled: locked, onClick: () => onPick(index), [HOOK.option]: option.label,
            },
            h('span', { className: C.mark, 'aria-hidden': true }),
            h('span', { className: C.optBody },
              h('b', null, option.label),
              // The user must see that this choice authorises a high-risk request (the user, 2026-11-30).
              option[ASKS_UI.approveFlag] === true ? h('span', { className: C.approves }, h(Shield), copy.approves) : null,
              option.description ? h('span', null, option.description) : null)))) : null,
          // A pick that would clear the typed text waits for a second click (the owner, 2026-12-11).
          warned ? h(WarnLine, { hook: HOOK.pickWarning, text: copy.pickClears }) : null,
          notApproving(entry, picked, text) ? h(WarnLine, { hook: HOOK.notApproving, text: copy.notApproving }) : null,
          // Why the card is back: the reason its provider refused the last answer with (a worker still running…).
          refused ? h(WarnLine, { hook: HOOK.refused, text: refused }) : null,
          // Over the question's bound the answer is held back here (its provider would refuse it anyway).
          limit ? h(WarnLine, { hook: HOOK.tooLong, text: copy.tooLong(limit) }) : null,
          h(ComposerCopy, { ...field, kind: entry.kind, held: limit > 0 }),
          h('footer', { className: C.foot },
            h('span', { className: C.state, [A.ok]: status ? true : undefined }, state),
            card.requiresAnswer ? null : h('button', { type: 'button', className: C.ghostBtn, disabled: locked, onClick: onSkip, [HOOK.skip]: true }, copy.skip)))
      }

      /**
       * The front card. `scroll` is its scroll area's ref (the window marks "more below" and resets it
       * to the top on every switch, v5 ③); `renderRow` draws a contributed row's own decision UI.
       */
      function FrontCard({ entry, copy, lang, text, status, locked, warned, scroll, onScroll, onPick, onSkip, onZoom, renderRow, field }) {
        return h('article', { className: C.layer + ' ' + C.front, 'data-key': entry.key, [A.kind]: entry.kind, [A.side]: LAYOUT.side.left, [HOOK.card]: entry.key, [HOOK.front]: true },
          h(Tab, { entry, copy, title: entry.title }),
          h('div', { className: C.body },
            h('div', { className: C.scrollWrap },
              h('div', { ref: scroll, className: C.scroll, onScroll, [ASKS_UI.scrollHook]: true },
                h(Message, { entry, copy, lang, onZoom }, entry.row ? renderRow(entry.row) : null),
                entry.answerable ? h(AnswerBlock, { entry, copy, text, status, locked, warned, onPick, onSkip, field }) : null))))
      }

      /**
       * v9 ②: an image at full size over the window; a click on it or Esc closes it. No new buttons. It takes
       * the focus while open and gives it back to the image that opened it.
       */
      function ImageViewer({ image, onClose }) {
        const viewer = React.useRef(null)
        React.useEffect(() => {
          if (!image) return undefined
          const opener = document.activeElement
          viewer.current?.focus()
          const onKey = (event) => { if (event.key === VIEWER_CLOSE_KEY) { event.preventDefault(); event.stopPropagation(); onClose() } }
          document.addEventListener('keydown', onKey, true)
          return () => { document.removeEventListener('keydown', onKey, true); opener?.focus?.({ preventScroll: true }) }
        }, [image])
        if (!image) return null
        return h('button', { ref: viewer, type: 'button', className: C.viewer, onClick: onClose, 'aria-label': image.caption || undefined, [HOOK.viewer]: true },
          h('img', { src: image.url, alt: image.caption ?? '' }))
      }

      return { BackLayer, FrontCard, ImageViewer, tabTitle }
    }
    return { part }
  },
})
