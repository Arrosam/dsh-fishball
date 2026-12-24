/**
 * The ask deck's cards (design v3–v9): a card is a folder, a tab on a body. The front card shows its
 * whole message (chips, time, context with its images, the question's detail) and then, in the same
 * scroll area, the answer block (the question, its options, Skip). A card behind shows its tab
 * and the top edge of its body. A part of client.asks.js.
 */
window.__ModuleLoader__.load({
  id: 'fishball-ui',
  chunk: 'client.asks-card.js',
  factory() {
    const SHIELD = 'M8 1.5l5.5 2v4.2c0 3.3-2.3 5.7-5.5 6.8C4.8 13.4 2.5 11 2.5 7.7V3.5z'
    const ALERT = 'M8 1.8 15 14.4H1zM8 6.2v3.9m0 1.4v1.2'
    function part({ React, h, ui, ASKS_UI, LAYOUT, DECK_CSS: C, DECK_ATTR: A, pickedOf, refusalOf, heldOf, allowHeldOf, previewOf, piecesOf, contextPieces }) {
      const { MarkdownText } = ui
      const HOOK = ASKS_UI.hook
      const Shield = () => h('svg', { width: ASKS_UI.icon.shieldSize, height: ASKS_UI.icon.shieldSize, viewBox: '0 0 16 16', 'aria-hidden': true }, h('path', { d: SHIELD, fill: 'currentColor' }))
      /** "Title · 2/3" on a tab behind: a card of several questions says where this one sits. */
      const tabTitle = (entry, copy, withPlace) => {
        const title = entry.card?.approval ? copy.approval.title(entry.card.approval.toolName) : entry.title
        return title + (withPlace && entry.of > 1 ? ' · ' + (entry.index + 1) + '/' + entry.of : '')
      }

      function Tab({ entry, copy, title }) {
        return h('div', { className: C.tab },
          h('span', { className: C.tag }, copy['kind.' + entry.kind]),
          h('span', { className: C.title }, title))
      }

      /**
       * A card behind (v4 ①, v9 ①). Only its tab and its body take the pointer (the layer box itself
       * does not: client.asks-style.js); the window owns hover and click through `on` handlers. Hidden
       * from assistive technology. Since the head's ‹ › pager went (the owner, 2026-12-11), a card behind is reached
       * by pointer only: answering the front card brings the next one forward (the owner accepted this gap).
       */
      function BackLayer({ entry, depth, geometry, copy, on }) {
        const inset = depth * geometry.inset + 'px'
        return h('div', {
          className: C.layer + ' ' + C.back, 'data-key': entry.key, [A.kind]: entry.kind, [A.depth]: depth, [A.side]: geometry.sideOf(depth),
          [HOOK.card]: entry.key, 'aria-hidden': true,
          style: { '--fb-d': depth, '--fb-stagger': geometry.stagger + 'px', top: (geometry.reserve - depth * geometry.step) + 'px', '--fb-inset': inset, left: inset, right: inset },
          onPointerOver: on.over, onPointerOut: on.out, onClick: () => on.select(depth),
        }, h(Tab, { entry, copy, title: tabTitle(entry, copy, true) }), h('div', { className: C.body }))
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

      /**
       * The card's context (Markdown through DSH's own sanitising renderer) with its images in place. `labels`: the
       * renderer's required words (client.asks-deck.js markdownLabels); a fenced code block throws without them.
       */
      function Context({ card, labels, onZoom }) {
        const pieces = contextPieces(card.context, card.images)
        if (pieces.length === 0) return null
        return h('div', { className: C.context, [HOOK.context]: true }, pieces.map((piece, index) => (piece.image
          ? h(Figure, { key: 'image-' + index, image: piece.image, caption: piece.caption, onZoom })
          : h(MarkdownText, { key: 'text-' + index, text: piece.text, labels }))))
      }

      /**
       * PS1-WORKER (owner, 2026-12-20): a card of a Project's session or of one of its tasks names its Project by its live name and icon, never its id.
       * From another conversation than that Project's own (main, or a parent Project) the chip is a button that asks the
       * page to open that Project's session (`projects`, the deck's projectPort); in the Project's own conversation, or
       * while its session cannot be opened (archived meanwhile), it is the plain chip. It follows the records, which change with no new card.
       */
      function ProjectChip({ project, copy, projects }) {
        const [, redraw] = React.useReducer((count) => count + 1, 0)
        React.useEffect(() => projects?.follow?.(redraw), [projects])
        // An archive or unarchive swaps the element. If it had the keyboard focus, the new one takes it; no other focus is touched.
        const shown = React.useRef({ node: null, focused: false })
        const place = React.useCallback((node) => {
          const last = shown.current
          if (node === null) last.focused = document.hasFocus() && document.activeElement === last.node
          else if (last.focused) {
            last.focused = false
            if (node.tabIndex < 0) node.tabIndex = -1
            node.focus({ preventScroll: true })
          }
          last.node = node
        }, [])
        const live = projects?.record(project.id)
        const name = live?.name || project.name || copy.projectUnnamed
        const iconId = live?.icon || project.icon
        const icon = iconId ? projects?.icon({ id: project.id, icon: iconId }) : null
        const face = [h(React.Fragment, { key: 'icon' }, icon), h('span', { key: 'name' }, name)]
        const chip = { ref: place, className: C.chip + ' ' + C.project, [HOOK.project]: project.id }
        if (!project.openable || live?.archived === true || projects?.canOpen() !== true) return h('span', chip, face)
        const label = copy.openProject(name)
        return h('button', { ...chip, type: 'button', [HOOK.projectOpen]: true, 'aria-label': label, title: label, onClick: () => projects.open(project, live?.name || project.name, iconId) }, face)
      }

      const AP = ASKS_UI.approval
      /** The word of `map` for `key`, else `key` itself: a name this build does not know is shown as it came. */
      const wordOf = (map, key) => (Object.hasOwn(map, key) ? map[key] : key)
      /** Untrusted text, as text only, in its own direction: what hides or imitates is written out (piecesOf). */
      const Plain = ({ text, prose }) => h('bdi', null, piecesOf(String(text), prose).map((piece, index) => (piece.code === undefined ? piece.text
        : h('span', { key: index, className: C.code, [HOOK.code]: true }, piece.code))))
      const Parts = ({ parts, copy }) => parts.map((part, index) => (part.mark === AP.masked
        ? h('mark', { key: index, className: C.masked, [HOOK.masked]: true }, copy.approval.masked)
        : h('span', { key: index, ...(part.mark === AP.danger ? { className: C.danger, [HOOK.danger]: true } : {}) }, h(Plain, { text: part.text }))))
      /** A name the request is known by: its DSH's, its session's. */
      const Known = ({ name, value, prose }) => h('span', null, name, h('b', null, h(Plain, { text: value, prose })))
      const Fact = ({ name, children }) => h('div', { className: C.fact }, h('span', null, name), h('code', null, children))

      /** One argument of the call: whole, or its preview (previewOf) while `open` is false. */
      function Field({ field, open, copy }) {
        const cut = previewOf(field.parts)
        return h('div', { [HOOK.field]: field.name },
          h('div', { className: C.fact }, h('span', null, field.extra ? copy.approval.extra + ' ' : null,
            !field.extra && Object.hasOwn(copy.approval.fields, field.name) ? copy.approval.fields[field.name] : h('code', { className: C.code }, h(Plain, { text: '"' + field.name + '"' }))),
            cut ? h('small', null, copy.approval.shown(open ? cut.total : cut.shown, cut.total, cut.unit)) : null),
          h('pre', { className: C.call }, cut && !open
            ? [h(Parts, { key: 'head', parts: cut.head, copy }), '\n…\n', h(Parts, { key: 'tail', parts: cut.tail, copy })]
            : h(Parts, { parts: field.parts, copy })))
      }

      /**
       * What an approval card asks to allow (the owner, 2026-12-23): everything here is the system's reading of the live
       * request except the session's title and its reason, which is labelled as unverified. All of it is drawn as text. Long content must be
       * opened and ticked (`review`: {held, reviewed, onReviewed}) before Allow can be chosen.
       */
      function ApprovalFacts({ approval, copy, review }) {
        const [open, setOpen] = React.useState(false)
        const words = copy.approval
        const { risk, labels, mode, requestedMode, workdir, fields } = approval.assessment
        const ended = review.held === AP.held.ended
        // Over, except that a rejection which did not arrive still has to say what was rejected.
        const shown = !ended || approval.unavailable === AP.undelivered
        const long = shown && fields.some(({ parts }) => previewOf(parts) !== null)
        const toggle = () => { if (open) review.onReviewed(false); setOpen(!open) }
        const state = words.refused[approval.unavailable] ?? words.held[review.held]
        return h(React.Fragment, null,
          risk === AP.low ? null : h('div', { className: C.risk, [HOOK.risk]: risk },
            h('svg', { width: ASKS_UI.icon.size, height: ASKS_UI.icon.size, viewBox: '0 0 16 16', 'aria-hidden': true }, h('path', { d: ALERT, fill: 'none', stroke: 'currentColor', strokeWidth: ASKS_UI.icon.stroke, strokeLinejoin: 'round' })),
            h('b', null, words.highRisk), h('span', null, h(Plain, { text: labels.map((label) => wordOf(words.labels, label)).join(' · ') }))),
          h('div', { className: C.facts, [HOOK.approval]: true },
            // The session by its title, never its id (the owner, 2026-12-24); one without a title is not named at all.
            h('div', { className: C.ids }, h(Known, { name: words.dsh, value: approval.target ?? approval.targetId }),
              approval.title ? h(Known, { name: words.session, value: approval.title, prose: true }) : null),
            !shown ? null : h(React.Fragment, null,
              h(Fact, { name: words.access }, h(Plain, { text: approval.toolName + ' · ' + (mode ?? words.unknown) + (requestedMode === undefined || requestedMode === mode ? '' : ' → ' + requestedMode) })),
              h(Fact, { name: words.directory }, h(Plain, { text: workdir ?? words.unknown })),
              fields.map((field, index) => h(Field, { key: index, field, open, copy })),
              long ? h('button', { type: 'button', className: C.link, 'aria-expanded': open, onClick: toggle, [HOOK.expand]: true }, open ? words.collapse : words.expand) : null,
              long && open && !ended ? h('label', { className: C.confirm },
                h('input', { type: 'checkbox', checked: review.reviewed, onChange: (event) => review.onReviewed(event.target.checked), [HOOK.reviewed]: true }), words.reviewed) : null),
            state ? h('p', { className: C.warn, role: 'status', [HOOK.approvalState]: true }, state) : null,
            ended ? null : h('aside', { className: C.reason }, words.reason, h('div', { [HOOK.reason]: true }, h(Plain, { text: approval.reason, prose: true })))))
      }

      function Message({ entry, copy, lang, labels, onZoom, projects, review, children }) {
        const { card, question } = entry
        const approval = card?.approval
        const askedAt = card?.askedAt
        const chips = [
          ...(approval ? [h('span', { key: 'approval', className: C.chip + ' ' + C.shield }, h(Shield), copy.approval.needed)] : []),
          // Whose card it is: its Project (the owner, 2026-12-20/21 and 12-23: a task's card too, by icon and name, never an id),
          // then that one of its tasks asks. Main's own cards carry neither.
          ...(entry.project ? [h(ProjectChip, { key: 'project', project: entry.project, copy, projects })] : []),
          ...(card?.taskId ? [h('span', { key: 'task', className: C.chip, [HOOK.task]: card.taskId }, copy.task)] : []),
          ...(entry.kind === ASKS_UI.kinds.review ? [h('span', { key: 'review', className: C.chip }, copy.review)] : []),
        ]
        return h('div', { className: C.message },
          chips.length || askedAt ? h('div', { className: C.meta },
            h('div', { className: C.chips }, chips),
            askedAt ? h('time', { className: C.time, dateTime: new Date(askedAt).toISOString() }, new Date(askedAt).toLocaleString(ASKS_UI.timeLocale[lang])) : null) : null,
          approval ? h(ApprovalFacts, { approval, copy, review }) : null,
          card ? h(Context, { card, labels, onZoom }) : null,
          question?.detail ? h('div', { className: C.detail, [HOOK.detail]: true }, h(MarkdownText, { text: question.detail, labels })) : null,
          children)
      }

      /**
       * A pointer press on an option or Skip keeps the focus where it was (DSH's own keepFocus on its composer
       * buttons): the button never takes it, so the next Enter never presses it again (on a multi-choice card that
       * would toggle the pick back off). After an option click the deck then puts the keyboard in DSH's composer.
       */
      const keepFocus = (event) => event.preventDefault()
      /** A one-line notice under the options (a refusal, why a send is held back). */
      const WarnLine = ({ hook, text }) => h('p', { className: C.warn, role: 'status', [hook]: true }, text)
      const HELD = ASKS_UI.held
      /**
       * The line saying why a send is held back (client.asks-model.js heldOf), by reason: its hook and its words. One
       * table for every card kind: the reasons come from the question's own general flags, never from its kind. A blank
       * draft has none (nothing to say).
       */
      const HELD_LINES = Object.freeze({
        [HELD.choice]: Object.freeze({ hook: HOOK.choiceNeeded, words: (copy, held, labelOf) => copy.chooseOne(held.labels.map(labelOf)) }),
        [HELD.note]: Object.freeze({ hook: HOOK.noteNeeded, words: (copy, held, labelOf) => copy.needsNote(labelOf(held.label)) }),
      })
      function HeldLine({ held, copy, labelOf }) {
        const line = held ? HELD_LINES[held.reason] : undefined
        return line ? h(WarnLine, { hook: line.hook, text: line.words(copy, held, labelOf) }) : null
      }

      /**
       * The pick tooltip (the owner, 2026-12-11): beside the option whose click would overwrite the text typed in
       * DSH's composer, it fades in and out (client.asks-style.js, equal fades) and says a second click overwrites.
       * Keyed by its end (the caller), so a new first click restarts its fade.
       */
      const confirmation = (tip, index, message) => tip?.index === index
        ? h('span', { key: tip.until, className: C.tip, role: 'status', [HOOK.pickWarning]: true }, message) : null

      /**
       * The answer block (v5 ②③; the owner, 2026-12-11: only the question, its options and Skip): `text` is DSH's
       * composer draft, whose send answers this card with the selected option and the text; `chosen`: the options the
       * last pick selected (client.asks-model.js selectionOf). `tip`: the pending pick
       * ({index, until}) whose tooltip shows; `refused`: why the last post of this answer was refused.
       */
      function AnswerBlock({ entry, copy, text, chosen, locked, tip, refused, review, onPick, onSkip }) {
        const { question, card } = entry
        // An approval's words are the system's, in the page's language; its request may be over (then only Skip is left).
        const approval = card.approval ? copy.approval : undefined
        const ended = review?.held === AP.held.ended
        const labelOf = (label) => (approval ? wordOf(approval.options, label) : label)
        const heading = approval ? tabTitle(entry, copy) : question.question
        const hintOf = (option) => (!approval ? null : option[ASKS_UI.approveFlag] !== true ? approval.reasonRequired : review.held === AP.held.review ? approval.reviewRequired : null)
        const multi = question.multi_select === true
        const picked = pickedOf(question, text, chosen, entry.kind)
        // A refusal of this page's own post is newer than any reason core keeps on the card.
        const reason = refused ?? refusalOf(entry)
        return h('div', { className: C.answer },
          approval ? null : h('div', { className: C.qLine },
            h('p', { className: C.qText }, question.question),
            multi ? h('span', { className: C.qHint }, copy.pickAny) : null,
            entry.of > 1 ? h('span', { className: C.qHint }, (entry.index + 1) + '/' + entry.of) : null),
          (question.options ?? []).length && !ended ? h('div', { className: C.options, role: multi ? 'group' : 'radiogroup', 'aria-label': heading },
            question.options.map((option, index) => h('div', { key: option.label, className: C.optSeat },
              h('button', {
                type: 'button', className: C.option, role: multi ? 'checkbox' : 'radio', 'aria-checked': picked[index],
                [A.multi]: multi || undefined, disabled: locked || (Boolean(review?.held) && option[ASKS_UI.approveFlag] === true), onMouseDown: keepFocus, onClick: () => onPick(index), [HOOK.option]: option.label,
              },
              h('span', { className: C.mark, 'aria-hidden': true }),
              h('span', { className: C.optBody },
                h('b', null, labelOf(option.label)),
                option.description ? h('span', null, option.description) : null,
                hintOf(option) ? h('small', { className: C.optHint }, hintOf(option)) : null)),
              confirmation(tip, index, copy.pickClears)))) : null,
          // Why the card is back: the reason its provider refused the last answer with (a worker still running…).
          reason ? h(WarnLine, { hook: HOOK.refused, text: reason }) : null,
          // Why a send is held back now (over the bound, a choice required, a note needed): core would refuse it anyway.
          ended ? null : h(HeldLine, { held: heldOf(question, text, chosen, entry.kind), copy, labelOf }),
          card.requiresAnswer ? null : h('footer', { className: C.foot },
            h('button', { type: 'button', className: C.ghostBtn, disabled: locked, onMouseDown: keepFocus, onClick: onSkip, [HOOK.skip]: true }, copy.skip),
              confirmation(tip, ASKS_UI.skipIndex, copy.skipClears)))
      }

      /**
       * The front card. `scroll` is its scroll area's ref (the window marks "more below" and resets it
       * to the top on every switch, v5 ③); `renderRow` draws a contributed row's own decision UI.
       */
      function FrontCard({ entry, copy, lang, labels, status, text, chosen, locked, tip, refused, scroll, reviewed, onScroll, onPick, onSkip, onReviewed, onZoom, renderRow, projects }) {
        const review = entry.card?.approval ? { held: allowHeldOf(entry, reviewed), reviewed: reviewed === entry.key, onReviewed } : undefined
        return h('article', { className: C.layer + ' ' + C.front, 'data-key': entry.key, [A.kind]: entry.kind, [A.side]: LAYOUT.side.left, [HOOK.card]: entry.key, [HOOK.front]: true },
          h(Tab, { entry, copy, title: tabTitle(entry, copy) }),
          h('div', { className: C.body },
            h('div', { className: C.scrollWrap },
              h('div', { ref: scroll, className: C.scroll, onScroll, [ASKS_UI.scrollHook]: true },
                status,
                h(Message, { entry, copy, lang, labels, onZoom, projects, review }, entry.row ? renderRow(entry.row) : null),
                entry.answerable ? h(AnswerBlock, { entry, copy, text, chosen, locked, tip, refused, review, onPick, onSkip }) : null))))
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
          const { keydown, escape } = ASKS_UI.composer
          const onKey = (event) => {
            if (event.key !== escape || event.defaultPrevented || event.isComposing || event.keyCode === ASKS_UI.imeKeyCode) return
            event.preventDefault()
            event.stopPropagation()
            onClose()
          }
          document.addEventListener(keydown, onKey, true)
          return () => { document.removeEventListener(keydown, onKey, true); opener?.focus?.({ preventScroll: true }) }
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
