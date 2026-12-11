/**
 * The front question's answer field (design v2 ②–⑤, approach D 2026-12-11): a copy of DSH's composer
 * card (InputBar's values, client.asks-style.js) drawn on the card's answer block. Its text is the
 * question's own draft; its arrow (or Enter) confirms that answer and the deck moves on. It never
 * sends: the deck writes every answer into DSH's real composer, which stays visible below the window
 * and is the one send port. Enter confirms, Shift+Enter breaks a line, Enter while an IME composes
 * only confirms the candidate (InputBar's keys). A part of client.asks.js.
 */
window.__ModuleLoader__.load({
  id: 'fishball-ui',
  chunk: 'client.asks-composer.js',
  factory() {
    // DSH InputBar's send arrow (the 16px path it draws in its primary button).
    const SEND_PATH = 'M8.3125 0.980183C8.66767 1.0531 8.97902 1.20418 9.2627 1.43233C9.48724 1.61297 9.73029 1.85793 9.97949 2.10714L14.707 6.83468L13.293 8.24874L9 3.95577V15.0417H7V3.95577L2.70703 8.24874L1.29297 6.83468L6.02051 2.10714C6.26971 1.85793 6.51277 1.61297 6.7373 1.43233C6.97662 1.23986 7.28445 1.04402 7.6875 0.980183C7.8973 0.947006 8.1031 0.95516 8.3125 0.980183Z'
    const KEY = Object.freeze({ enter: 'Enter' })
    function part({ React, h, ASKS_UI, DECK_CSS: C, DECK_ATTR: A, motion: M }) {
      const HOOK = ASKS_UI.hook
      /**
       * `value`/`onChange` is the front question's draft; `onSubmit(text)` confirms it. `api` (a ref)
       * gets `focusEnd()` and `flash()` for the window. `kind` colours the pick flash. `held`: the text can be
       * edited but not confirmed (over the question's length bound).
       */
      function ComposerCopy({ value, onChange, onSubmit, placeholder, sendLabel, disabled, held = false, kind, api }) {
        const input = React.useRef(null)
        const card = React.useRef(null)
        // The text area grows with its text; the scroll box above it caps it (InputBar's 14-line cap).
        React.useLayoutEffect(() => {
          const box = input.current
          if (!box) return
          box.style.height = 'auto'
          box.style.height = box.scrollHeight + 'px'
        }, [value])
        React.useImperativeHandle(api, () => ({
          focusEnd() {
            const box = input.current
            if (!box || box.disabled) return
            box.focus({ preventScroll: true })
            box.setSelectionRange(box.value.length, box.value.length)
          },
          // A pick flashes the copy's edge in the question's kind colour: the option went INTO the field.
          flash() { M.flash(card.current, C.flash) },
        }), [])
        const blank = value.trim() === ''
        const submit = () => { if (!blank && !disabled && !held) onSubmit(value) }
        const onKeyDown = (event) => {
          if (event.key !== KEY.enter || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === ASKS_UI.imeKeyCode) return
          // Enter inside the field is the field's own; it never reaches DSH's composer (ARCH §6 rule 4).
          event.preventDefault()
          event.stopPropagation()
          submit()
        }
        return h('div', { className: C.cmpRoot, [A.kind]: kind, [HOOK.composer]: true },
          h('div', { ref: card, className: C.cmpCard },
            h('div', { className: C.cmpScroll },
              h('textarea', {
                ref: input, className: C.cmpInput, rows: 1, value, placeholder, 'aria-label': placeholder, disabled,
                onChange: (event) => onChange(event.target.value), onKeyDown,
              })),
            h('div', { className: C.cmpRow },
              h('button', {
                type: 'button', className: C.cmpPrimary, 'aria-label': sendLabel, disabled: disabled || blank || held,
                // Keep the caret in the text while the arrow is pressed.
                onMouseDown: (event) => event.preventDefault(), onClick: submit, [HOOK.send]: true,
              }, h('svg', { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': true }, h('path', { d: SEND_PATH, fill: 'currentColor' }))))),
          h('div', { className: C.cmpDock }))
      }
      return { ComposerCopy }
    }
    return { part }
  },
})
