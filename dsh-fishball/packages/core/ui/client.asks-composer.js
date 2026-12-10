/**
 * The composer copy in the seat (design v2 ②–⑤): it renders as DSH's own composer card (InputBar's
 * values, client.asks-style.js), and differs only in its context: its draft belongs to the front
 * question, and its send is captured as that question's answer, never sent to Fishball. DSH's real
 * composer stays mounted beneath, hidden, with its own draft (the `conversation.composer` chain).
 *
 * DSH exposes no public way to bind its composer bar to another draft and submit target, so this is
 * a copy of its card with the controls an answer uses: the text and the send arrow. Enter sends,
 * Shift+Enter breaks a line, Enter while an IME composes only confirms the candidate (InputBar's keys).
 * A part of client.asks.js.
 */
window.__ModuleLoader__.load({
  id: 'fishball-ui',
  chunk: 'client.asks-composer.js',
  factory() {
    // DSH InputBar's send arrow (the 16px path it draws in its primary button).
    const SEND_PATH = 'M8.3125 0.980183C8.66767 1.0531 8.97902 1.20418 9.2627 1.43233C9.48724 1.61297 9.73029 1.85793 9.97949 2.10714L14.707 6.83468L13.293 8.24874L9 3.95577V15.0417H7V3.95577L2.70703 8.24874L1.29297 6.83468L6.02051 2.10714C6.26971 1.85793 6.51277 1.61297 6.7373 1.43233C6.97662 1.23986 7.28445 1.04402 7.6875 0.980183C7.8973 0.947006 8.1031 0.95516 8.3125 0.980183Z'
    const KEY = Object.freeze({ enter: 'Enter' })
    function part({ React, h, DECK_CSS: C, DECK_ATTR: A }) {
      /**
       * `value`/`onChange` is the front question's draft; `onSubmit(text)` captures it. `api` (a ref)
       * gets `focusEnd()` and `flash()` for the window. `kind` colours the pick flash.
       */
      function ComposerCopy({ value, onChange, onSubmit, placeholder, sendLabel, disabled, notice, kind, api }) {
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
          flash() {
            const surface = card.current
            if (!surface) return
            surface.classList.remove(C.cmpFlash)
            void surface.offsetWidth
            surface.classList.add(C.cmpFlash)
          },
        }), [])
        const blank = value.trim() === ''
        const submit = () => { if (!blank && !disabled) onSubmit(value) }
        const onKeyDown = (event) => {
          if (event.key !== KEY.enter || event.shiftKey || event.nativeEvent.isComposing) return
          // Enter inside the copy never reaches DSH's own composer (ARCH §6 rule 4).
          event.preventDefault()
          event.stopPropagation()
          submit()
        }
        return h('div', { className: C.cmpRoot, [A.kind]: kind, 'data-fishball-deck-composer': true },
          notice ? h('div', { className: C.cmpNotice, role: 'status' }, notice) : null,
          h('div', { ref: card, className: C.cmpCard },
            h('div', { className: C.cmpScroll },
              h('textarea', {
                ref: input, className: C.cmpInput, rows: 1, value, placeholder, 'aria-label': placeholder, disabled,
                onChange: (event) => onChange(event.target.value), onKeyDown,
              })),
            h('div', { className: C.cmpRow },
              h('button', {
                type: 'button', className: C.cmpPrimary, 'aria-label': sendLabel, disabled: disabled || blank,
                // Keep the caret in the text while the arrow is pressed.
                onMouseDown: (event) => event.preventDefault(), onClick: submit, 'data-fishball-deck-send': true,
              }, h('svg', { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': true }, h('path', { d: SEND_PATH, fill: 'currentColor' }))))),
          h('div', { className: C.cmpDock }))
      }
      return { ComposerCopy }
    }
    return { part }
  },
})
