/**
 * The ask deck's motion (design v3–v8): every animation is a pure function of time (damped springs and
 * a projectile in closed form), driven on DOM elements the window hands in. Reduced motion jumps every
 * animation to its end. A part of client.asks.js.
 */
window.__ModuleLoader__.load({
  id: 'fishball-ui',
  chunk: 'client.asks-motion.js',
  factory() {
    function part({ MOTION, ASKS_UI }) {
      const scrollHook = ASKS_UI.scrollHook
      const reduced = () => globalThis.matchMedia?.(MOTION.reducedQuery).matches === true
      const seconds = (ms) => ms / MOTION.msPerSecond
      /** A damped spring's progress at t seconds (0 → 1). */
      function spring(t, { zeta, hz }) {
        const w = 2 * Math.PI * hz
        const wd = w * Math.sqrt(1 - zeta * zeta)
        return 1 - Math.exp(-zeta * w * t) * (Math.cos(wd * t) + zeta * w / wd * Math.sin(wd * t))
      }
      const easeIn = (p) => p * p * p
      const clamp01 = (value) => Math.max(0, Math.min(1, value))
      // rAF does not run in a background window, so a timer races it.
      function tick(callback) {
        let done = false
        const once = () => { if (!done) { done = true; callback() } }
        requestAnimationFrame(once)
        setTimeout(once, MOTION.tickMs)
      }
      /** Runs `frame(seconds)` for `ms`, then `done`; returns a stopper. */
      function run(ms, frame, done) {
        if (reduced()) { frame(seconds(ms)); done?.(); return () => {} }
        const start = performance.now()
        let stopped = false
        const step = () => {
          if (stopped) return
          const elapsed = Math.min(performance.now() - start, ms)
          frame(seconds(elapsed))
          if (elapsed < ms) tick(step)
          else done?.()
        }
        step()
        return () => { stopped = true }
      }
      const springTo = (motion, apply, done) => run(motion.ms, (t) => apply(1 - spring(t, motion)), done)

      /** An element's box relative to `origin`'s. */
      function rel(element, origin) {
        const box = element.getBoundingClientRect()
        const base = origin.getBoundingClientRect()
        return { left: box.left - base.left, top: box.top - base.top, width: box.width, height: box.height }
      }
      /** A detached look-alike of a card for an exit animation: no ids, no pointer events, never live. */
      function ghost(element, ghostClass) {
        const copy = element.cloneNode(true)
        copy.removeAttribute('id')
        copy.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'))
        copy.classList.add(ghostClass)
        copy.setAttribute('aria-hidden', 'true')
        copy.inert = true
        return copy
      }
      function place(copy, box, extra = {}) {
        Object.assign(copy.style, { position: 'absolute', left: box.left + 'px', top: box.top + 'px', bottom: 'auto', right: 'auto', width: box.width + 'px', height: box.height + 'px', margin: '0', pointerEvents: 'none', ...extra })
      }
      const tabX = (element, tabSelector) => { const tab = element.querySelector(tabSelector); return tab ? tab.getBoundingClientRect().left - element.getBoundingClientRect().left : 0 }

      /** Every live layer's box (keyed by `data-key`), relative to `origin`, for a FLIP after the next render. */
      function snapshot(layers, origin, tabSelector) {
        return Object.fromEntries(layers.map((element) => [element.dataset.key, { ...rel(element, origin), tab: tabX(element, tabSelector) }]))
      }

      /** v6 ②: float up from behind and fade in, after `delay` seconds (holding the start frame meanwhile). */
      function floatIn(element, delay = 0, motion = MOTION.enter) {
        run(motion.ms + delay * MOTION.msPerSecond, (t) => {
          const u = Math.max(0, t - delay)
          element.style.opacity = String(Math.min(1, u / motion.fadeFor))
          element.style.transform = 'translateY(' + motion.dy * (1 - spring(u, motion)) + 'px)'
        }, () => { element.style.opacity = ''; element.style.transform = '' })
      }

      /**
       * FLIP with a spring (v3 ④, v4 ①): every layer that moved springs from where it was, its tab
       * sliding across when it changes side. A layer that was not on screen, or one listed in `enter`
       * (key → delay s), floats up instead.
       */
      function pushLayers(layers, origin, before, tabSelector, enter = {}, motion = MOTION.enter) {
        for (const element of layers) {
          const key = element.dataset.key
          const now = rel(element, origin)
          const was = !(key in enter) && before[key]
          element.style.transformOrigin = '50% 0'
          if (!was) { floatIn(element, enter[key] ?? 0, motion); continue }
          const dx = (was.left + was.width / 2) - (now.left + now.width / 2)
          const dy = was.top - now.top
          const scale = was.width / now.width
          const tab = element.querySelector(tabSelector)
          const tabDx = was.tab - tabX(element, tabSelector)
          if (tab && Math.abs(tabDx) > MOTION.epsilonPx) springTo(MOTION.cross, (left) => { tab.style.transform = 'translateX(' + tabDx * left + 'px)' }, () => { tab.style.transform = '' })
          if (Math.abs(dx) < MOTION.epsilonPx && Math.abs(dy) < MOTION.epsilonPx && Math.abs(scale - 1) < MOTION.epsilonScale) continue
          springTo(MOTION.push, (left) => { element.style.transform = 'translate(' + dx * left + 'px,' + dy * left + 'px) scale(' + (scale + (1 - scale) * (1 - left)) + ')' }, () => { element.style.transform = '' })
        }
      }

      /** An exit copy's flight: placed at `box` in `container`, animated by `frame` for `ms`, then removed. */
      function playExit(copy, box, container, ms, frame, extra) {
        place(copy, box, extra)
        container.appendChild(copy)
        run(ms, frame, () => copy.remove())
      }

      /**
       * Flashes `element`'s outline once (an answered card's drop copy, as it starts to fall): `flashClass` marks
       * it and sets the ring; its colour rises to MOTION.flash's peak and fades out. Under reduced motion it
       * jumps to its end (no flash), as every deck animation.
       */
      function flash(element, flashClass) {
        if (!element) return
        const F = MOTION.flash
        element.classList.add(flashClass)
        // Driven by the deck's own clock, as the drop it starts with: a CSS animation on a copy just put in the
        // page waits for its start time while the drop already runs (seen in headless Chromium: still at 0 ms
        // 90 ms later), so the flash would lag the slide it must start with.
        run(F.ms, (t) => {
          const p = t * MOTION.msPerSecond / F.ms
          const strength = p < F.peakAt ? p / F.peakAt : (1 - p) / (1 - F.peakAt)
          element.style.outlineColor = F.ink(Math.round(F.peakPercent * clamp01(strength)))
        }, () => { element.style.outlineColor = ''; element.classList.remove(flashClass) })
      }

      /**
       * v6 ①, v7, v8: a switched-away card drops straight down and out (accelerating, opaque for most
       * of it), after `delay` s; `layer` lifts the copy above the other copies of the same chain.
       */
      function slideOut(copy, box, container, scrollTop, delay, layer) {
        const O = MOTION.slideOut
        const distance = box.height + O.past
        playExit(copy, box, container, O.ms + delay * MOTION.msPerSecond, (t) => {
          const p = clamp01((t - delay) * MOTION.msPerSecond / O.ms)
          copy.style.transform = 'translateY(' + distance * p * p + 'px)'
          copy.style.opacity = String(1 - Math.max(0, (p - O.fadeFrom) / (1 - O.fadeFrom)))
        }, { zIndex: String(MOTION.slideZ + layer), visibility: 'visible', transform: '', opacity: '' })
        // A scroll position holds only in the page: the copy is in it now, before anything is painted.
        const scroll = copy.querySelector('[' + scrollHook + ']')
        if (scroll) scroll.scrollTop = scrollTop || 0
      }

      /**
       * v3 ④: the whole window slides out of the composer seat on a spring; closing drops it back. Opening travels
       * the window's full height, so its contents move, not the sheet: the sheet stays where it ends and clips them
       * at its bottom edge (vertically only: a card under DSH's composer is wider than the sheet). A sheet moved
       * that far would hang below the conversation's scroll area and add to its overflow; in a scroll area without
       * a stable gutter that showed a scroll bar that narrowed the window while it measured (tester 2026-12-13: no
       * paired tabs at a 456px column).
       */
      function slideOpen(sheet) {
        const height = sheet.offsetHeight + MOTION.open.past
        const parts = [...sheet.children]
        sheet.style.overflowY = MOTION.open.clip
        sheet.setAttribute(ASKS_UI.hook.opening, '')
        return springTo(MOTION.open, (left) => { parts.forEach((part) => { part.style.transform = 'translateY(' + height * left + 'px)' }) },
          () => { parts.forEach((part) => { part.style.transform = '' }); sheet.style.overflowY = ''; sheet.removeAttribute(ASKS_UI.hook.opening) })
      }
      function slideClose(sheet, done) {
        const height = sheet.offsetHeight + MOTION.open.past
        return run(MOTION.close.ms, (t) => { sheet.style.transform = 'translateY(' + height * easeIn(t * MOTION.msPerSecond / MOTION.close.ms) + 'px)' }, done)
      }
      /** A small drop-in for the count or the pile line (an arrival). */
      function pop(element) {
        if (!element) return
        springTo(MOTION.pop, (left) => { element.style.transform = 'translateY(' + MOTION.pop.dy * left + 'px)' }, () => { element.style.transform = '' })
      }

      const MOTION_FN = Object.freeze({ reduced, seconds, run, rel, ghost, snapshot, pushLayers, floatIn, flash, slideOut, slideOpen, slideClose, pop })
      return { motion: MOTION_FN }
    }
    return { part }
  },
})
