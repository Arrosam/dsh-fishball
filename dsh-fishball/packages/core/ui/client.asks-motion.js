/**
 * The ask deck's motion (design v3–v8): every animation is a pure function of time (damped springs and
 * a projectile in closed form), driven on DOM elements the window hands in. Reduced motion jumps every
 * animation to its end. A part of client.asks.js.
 */
window.__ModuleLoader__.load({
  id: 'fishball-ui',
  chunk: 'client.asks-motion.js',
  factory() {
    function part({ MOTION, ASKS_UI, LAYOUT }) {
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

      const lerp = (a, b, p) => a + (b - a) * p
      const easeOut = (p) => 1 - easeIn(1 - p)
      const easeBoth = (p) => p < 0.5 ? easeIn(2 * p) / 2 : 1 - easeIn(2 * (1 - p)) / 2
      const closed = Object.freeze({ morph: 0, rise: 0, apex: 0, lift: 0, release: 0, wrap: 0, seal: 0, text: 1, label: 0, content: 0 })

      // Unitless travel and a fixed pixel overshoot: resizing or growing a draft doesn't restart the clock.
      function sleevePose(opening, ms, from = closed) {
        const segment = (start, end) => clamp01((ms - start) / (end - start))
        const toward = (key, progress) => lerp(from[key], opening ? 1 : 0, progress)
        if (opening) {
          const o = MOTION.open
          const up = easeOut(segment(0, o.riseMs))
          const settle = easeBoth(segment(o.riseMs, o.settleMs))
          const sleeve = easeBoth(segment(o.riseMs, o.sleeveMs))
          return {
            // Change width and tab shape only between labels: neither the full bar nor the card's
            // title fits a halfway tab. Travel runs independently for the whole rise and return.
            morph: toward('morph', easeOut(segment(o.textMs, o.tabFromMs))), rise: toward('rise', up),
            apex: lerp(from.apex, o.apexPx, up) * (1 - settle),
            release: from.release * (1 - up), lift: lerp(from.lift, o.liftPx, up) * (1 - sleeve), wrap: toward('wrap', sleeve),
            seal: toward('seal', segment(o.sealFromMs, o.ms)), text: lerp(from.text, 0, segment(0, o.textMs)),
            label: toward('label', segment(o.tabFromMs, o.tabMs)), content: toward('content', easeOut(segment(o.contentFromMs, o.contentMs))),
          }
        }
        const c = MOTION.close
        const back = easeBoth(segment(c.slideMs, c.ms))
        const release = easeBoth(segment(c.sleeveFromMs, c.slideMs))
        return {
          release: lerp(from.release, from.wrap, release) * (1 - back),
          morph: toward('morph', easeBoth(segment(c.tabMs, c.textFromMs))), rise: toward('rise', back),
          apex: toward('apex', back), lift: toward('lift', back),
          wrap: toward('wrap', release), seal: toward('seal', segment(0, c.sealMs)),
          text: lerp(from.text, 1, segment(c.textFromMs, c.ms)), label: toward('label', segment(c.contentFromMs, c.tabMs)),
          content: toward('content', segment(c.contentFromMs, c.contentMs)),
        }
      }

      // A single clockwise contour, including the tab. While the sleeve is travelling, its lower edge
      // detours UP around the whole native dock stack. Once the tips meet below, that detour
      // becomes the interior seal, free to fade without erasing part of the outside stroke.
      function sleeveShape({ bar, mini, tab, top, frame }, pose) {
        const { edgePx, cardRadiusPx, barRadiusPx, tabRadiusPx, miniRadiusPx } = LAYOUT
        const inset = edgePx / 2
        const mix = (a, b) => lerp(a, b, pose.morph)
        const left = mix(bar.left, 0) + inset
        const right = mix(bar.left + bar.width, frame.width) - inset
        const y = lerp(bar.top, top, pose.rise) - pose.apex + inset
        const tabX = mix(mini.left, 0) + inset
        const tabEnd = Math.min(right, tabX + mix(mini.width, tab.width) - edgePx)
        const tabY = y - mix(bar.top - mini.top, top - tab.top)
        const barBottom = bar.top + bar.height
        const bottom = Math.max(y + edgePx, lerp(barBottom, frame.height, pose.wrap) + pose.release * (frame.crown - edgePx - barBottom) - pose.lift - inset)
        const radius = Math.min(mix(barRadiusPx, cardRadiusPx) - inset, (bottom - y) / 2, (right - left) / 2)
        const tl = Math.min(radius, tabX - left)
        const tr = Math.min(radius, right - tabEnd)
        const rt = Math.min(mix(miniRadiusPx, tabRadiusPx) - inset, y - tabY, (tabEnd - tabX) / 2)
        const hole = LAYOUT.underFrame.outsetPx - inset
        const crown = frame.crown - inset
        const joined = bottom >= frame.base + inset
        const wrapping = !joined && bottom > crown
        // Keep the full width of the narrow returns, even on a fractional frame: rounding their
        // outer corners pinches the stroke into a hairline at the turn.
        const tip = wrapping ? 0 : radius
        const arc = (r, x, end, sweep = 1) => ['A', r, r, 0, 0, sweep, x, end]
        const path = ['M', left, y + tl, ...arc(tl, left + tl, y), 'H', tabX, 'V', tabY + rt,
          ...arc(rt, tabX + rt, tabY), 'H', tabEnd - rt, ...arc(rt, tabEnd, tabY + rt), 'V', y,
          'H', right - tr, ...arc(tr, right, y + tr), 'V', bottom - tip, ...arc(tip, right - tip, bottom)]
        if (wrapping) {
          const r = Math.min(frame.radius + inset, bottom - crown)
          const inner = frame.width - hole
          path.push('H', inner, 'V', crown + r, ...arc(r, inner - r, crown, 0),
            'H', hole + r, ...arc(r, hole, crown + r, 0), 'V', bottom)
        }
        path.push('H', left + tip, ...arc(tip, left, bottom - tip), 'Z')
        // The moving edge beside the native stack is NOT the floor above which content may paint.
        // Until joined, clip at the inner return so the scroll fade and answer cannot erase it.
        const floor = wrapping ? crown : bottom
        return { path: path.join(' '), joined, dy: y - inset - top, left, floor, radius }
      }
      /**
       * A small drop-in for the count or the pile line (an arrival), also the live state replacements
       * of the brand light and the sidebar target labels (fishball-ui kit `useStateSwap`, client.js).
       * `done` runs once it has landed; returns the stopper, which
       * freezes the current frame (the caller clears what it needs).
       */
      function pop(element, done) {
        if (!element) return () => {}
        return springTo(MOTION.pop, (left) => { element.style.transform = 'translateY(' + MOTION.pop.dy * left + 'px)' }, () => { element.style.transform = ''; done?.() })
      }

      const MOTION_FN = Object.freeze({ reduced, seconds, run, rel, ghost, snapshot, pushLayers, floatIn, flash, slideOut, sleevePose, sleeveShape, pop })
      return { motion: MOTION_FN }
    }
    return { part }
  },
})
