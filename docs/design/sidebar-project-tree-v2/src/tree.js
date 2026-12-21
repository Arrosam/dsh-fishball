/**
 * Sidebar Project tree mockup, scheme 2 “hanging lines” (design only, never product code).
 *
 * The frame is DSH's own sidebar chrome: AppFrame, SidebarRoot and the primitives drawn with the class
 * names and sheets of the installed DSH (window.DSH, written by build.mjs), fishball-ui's brand and DSH
 * targets, and fishball-page's real Project sessions rules. Only the lower half's list is new (src/tree.css).
 * Data is mock (src/scenes.js).
 *
 * The scheme: the whole tree is drawn in place. Every child hangs from its parent by a line that drops from
 * under the parent's open triangle and turns into the child, so a row's parent is where its line comes from.
 * One indent step serves the whole tree on screen, sized so the deepest name never gives up more than 36px.
 * Each session's own state sits in a status lane at the start of every row (DSH's leading status cell): a
 * spinner while it runs, amber while it waits for the owner, green (red after a failed run) with a bold name
 * while a reply is unread. The right edge shows the time of the branch's latest message (the key its siblings
 * are sorted by; dimmed when that message is a visible descendant's), or DSH's waiting word; a folded branch
 * shows there what it hides.
 */
(() => {
  'use strict'
  const { cls } = window.DSH
  const { DRAWN_ICON, drawnIconOf, drawnKey, drawnSeedOf, drawnIconView } = window.DRAWN_KIT
  const MOCK = window.MOCK

  /** The design's numbers. */
  const TREE = Object.freeze({
    /**
     * Indent: one step for every level of the tree on screen, as wide as the indent budget allows for its
     * deepest level (12px down to four levels, then finer: 9px at five, 5px at eight, 4px from nine on), so
     * the deepest name never gives up more than 36px, whatever the depth.
     */
    indentBudgetPx: 36, stepMaxPx: 12, stepMinPx: 4,
    /**
     * Row geometry: start padding, the status lane (DSH's leading status cell, the same column at every level),
     * the triangle column (a parent's line drops from under it) and the gap after it.
     */
    padPx: 4, lanePx: 12, laneGapPx: 0, twistiePx: 10, twistieGapPx: 2,
    /**
     * The triangle at DSH's own tree size (it overflows its 10px column evenly); its visible left edge sits about
     * 3px into the column. A parent's line drops 3px into its column, under the triangle's left half, and a hook
     * ends 1px short of a triangle, so even a 5px step leaves every hook a 4px corner.
     */
    triPx: 14, triEdgePx: 3, dropInsetPx: 3,
    /** Rows are 36px with a 2px gap (fishball-page's rows); lines run through the gap. */
    rowPx: 36, gapPx: 2, elbowRadiusPx: 6, elbowEndGapPx: 2,
    /** Icon seat: a palette tile, or a bare glyph centred in it. */
    seatPx: 20, glyphPx: 16, railSeatPx: 24, railGlyphPx: 18, lightPx: 10, spinPx: 14, rollSpinPx: 12, panelIconPx: 16, railIconPx: 18, chevronPx: 14,
    /** A session counts as recently active for this long after its last message. */
    activeWindowMs: 24 * 60 * 60 * 1000,
    /** Mock stand-in for DSH acknowledging an opened session once its content is on screen. */
    acknowledgeMs: 700,
    home: '', defaultId: 'p_default',
    /** Main's theme colour without a coloured main icon: Fishball magenta (project-icon.md). */
    theme: '#EC0A6E',
    /** Which signal wins: waiting for the owner, then a failed run, then unread, then running (DSH's order for what needs you). */
    urgency: Object.freeze({ warning: 4, error: 3, done: 2, ongoing: 1 }),
    sessionState: Object.freeze(['active', 'starting', 'start-failed']),
    active: 'active',
    /** DSH 0.3 layout (dsh-client-ui-layout columns.ts). */
    drawerBelow: 768, drawerEdgeGap: 48, wideWidth: 280, minWidth: 264, maxWidth: 420, railWidth: 56,
    weekdayDays: 6,
    /** fishball-page's float-in (SURFACE): a 16px rise on a damped spring with a short fade. */
    motion: Object.freeze({ ms: 420, zeta: 0.9, hz: 3.2, dyPx: 16, fadeMs: 120, tickMs: 20 }),
    /** Built-in Project icons (fishball-page PROJECT.shapes, 24px box). */
    presets: Object.freeze({
      folder: 'M3 6h6l2 2h10v10H3z',
      flag: 'M5 3h2v18H5z M7.5 4h10l-2.2 3.5L17.5 11h-10z',
      rocket: 'M12 2c2.8 2 4.2 5 4.2 8.2L19 13l-1.1 2.1-3.1-1H9.2l-3.1 1L5 13l2.8-2.8C7.8 7 9.2 4 12 2z M10.4 16h3.2l-.8 5h-1.6z',
      book: 'M4 4h7v15H6a2 2 0 01-2-2z M13 4h7v13a2 2 0 01-2 2h-5z',
      wrench: 'M14.5 3a5 5 0 00-4.9 6.3L3 15.9V21h5.1l6.6-6.6A5 5 0 0021 9.5l-2.8 2.8-2.7-.4-.4-2.7L17.9 6.4A5 5 0 0014.5 3z',
      flask: 'M9 3h6v2h-1v4.2l4.2 7.4A2 2 0 0116.5 20h-9a2 2 0 01-1.7-3.4L10 9.2V5H9z M8.5 14h7l1.5 2.6a1 1 0 01-.9 1.4h-8.2a1 1 0 01-.9-1.4z',
    }),
    defaultPreset: 'folder',
    /** Fishball's fish (fishball-ui BRAND.fish) and its eye's accent. */
    fish: Object.freeze({ body: 'M7.4 16.6 L7.4 9.9 L11.3 5.6 L18.4 5.6 L18.4 12.7 L14.1 16.6 Z M7.4 16.6 L2.6 21.4 L7.4 21.4 Z', eye: 'M14.6 7.4 h2 v2 h-2 Z' }),
    tile: Object.freeze({ className: 'fishball-page-drawn-tile', tone: 'fishball-page-drawn-tone-', attr: 'data-fishball-drawn-tile' }),
    targetLook: Object.freeze({ connected: ['success', 'done'], connecting: ['info', 'ongoing'], failed: ['danger', 'error'], 'not-set': ['neutral', 'idle'] }),
  })
  /** DSH's own words where DSH has them (dsh-client-ui-workspace locales: status.*). */
  const TEXT = Object.freeze({
    sessions: '项目会话', main: '主会话', settings: '设置', yesterday: '昨天', intl: 'zh-CN', empty: '暂无项目会话',
    state: Object.freeze({ starting: '启动中', 'start-failed': '启动失败', unavailable: '不可用' }),
    /** DSH's compact trailing labels for a session waiting for the owner. */
    waiting: Object.freeze({ approval: '待审批', 'plan-review': '计划待审', question: '待回答' }),
    /** Screen-reader words for each signal (DSH status.*); the row shows the mark. */
    signal: Object.freeze({ done: '未读', error: '运行出错', warning: '等待处理', ongoing: '进行中' }),
    inside: (n) => '折叠的子项目中 ' + n + ' 个待查看', insideRunning: '折叠的子项目中有进行中的会话',
    targets: 'DSH 目标', targetSessions: '运行中的会话', running: '运行中',
    badge: Object.freeze({ connected: '已连接', connecting: '连接中', failed: '失败', 'not-set': '未设置' }),
    panels: Object.freeze([['plugins', '插件', 'plugin-pinwheel-outline'], ['schedules', '定时任务', 'clock-outline']]),
    panelsLabel: '面板', navigation: '导航', toggleCollapse: '收起侧栏', toggleOpen: '展开侧栏', newSession: '新建会话',
    brandWord: 'FISHBALL', brandTag: 'Deepseek Harness', brandStatus: '已连接', brandLabel: 'Fishball',
    composer: (name) => '给' + name + '发送消息',
  })
  const SVG_NS = 'http://www.w3.org/2000/svg'
  const SVG_TAGS = new Set(['svg', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'use', 'g'])
  /** React's camelCase SVG names back to their attributes (the drawn-icon region speaks React). */
  const SVG_ATTR = Object.fromEntries(Object.entries(DRAWN_ICON.reactName).map(([attr, react]) => [react, attr]))

  /** A React-style element factory over the DOM, so the shared drawn-icon view renders unchanged. */
  function h(tag, props, ...children) {
    const svg = SVG_TAGS.has(tag)
    const node = svg ? document.createElementNS(SVG_NS, tag) : document.createElement(tag)
    for (const [name, value] of Object.entries(props ?? {})) {
      if (value === undefined || value === null || value === false || name === 'key') continue
      if (name === 'className') node.setAttribute('class', value)
      else if (name === 'style') for (const [key, v] of Object.entries(value)) {
        const text = typeof v === 'number' && !key.startsWith('--') ? v + 'px' : String(v)
        if (key.startsWith('--')) node.style.setProperty(key, text)
        else node.style[key] = text
      }
      else if (name.startsWith('on') && typeof value === 'function') node.addEventListener(name.slice(2).toLowerCase(), value)
      else node.setAttribute(svg ? (SVG_ATTR[name] ?? name) : name, value === true ? '' : String(value))
    }
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue
      node.append(child instanceof Node ? child : String(child))
    }
    return node
  }
  const slot = (name, ...children) => h('div', { 'data-slot': name, style: { display: 'contents' } }, ...children)
  /** One DSH product icon through the document sprite (dsh-client-ui-primitives icons, ui-theme sprite). */
  const icon = (glyph, size, className) => h('svg', { width: size, height: size, className, 'data-icon': 'dsw-icon-' + glyph + '-regular', 'aria-hidden': 'true' },
    h('use', { href: '#dsw-icon-' + glyph + '-regular' }))
  /** DSH's StateDot markup (dsh-client-ui-primitives StateDot.tsx). */
  function stateDot(state, edge = state === 'ongoing' ? TREE.spinPx : TREE.lightPx) {
    const c = cls.dot
    if (state !== 'ongoing') return h('span', { className: c.dot, 'data-state': state, style: { width: edge, height: edge }, 'aria-hidden': 'true' })
    const arc = (side) => h('span', { className: c.spinnerClip, 'data-side': side }, h('span', { className: c.spinnerArc }))
    return h('span', { className: c.spinner, 'data-state': 'ongoing', 'aria-hidden': 'true', style: { width: edge, height: edge, '--dsh-state-dot-stroke': edge / 12 + 'px', '--dsh-state-dot-inset': edge / 16 + 'px' } },
      h('span', { className: c.spinnerTrack }), h('span', { className: c.spinnerRotor }, arc('left'), arc('right')))
  }
  const hidden = (text) => h('span', { className: 'fishball-page-visually-hidden' }, text)
  const DrawnIcon = drawnIconView(h, { tileClass: TREE.tile.className, toneClass: TREE.tile.tone, tileAttr: TREE.tile.attr })

  // ------------------------------------------------------------------------------------------- state
  const params = new URLSearchParams(location.search)
  const state = {
    scene: null, now: MOCK.NOW, projects: new Map(), order: [], main: null, current: { kind: 'main' },
    overrides: new Map(), rail: params.get('rail') === '1', drawerOpen: params.get('drawer') !== 'closed',
    frozen: false, held: new Map(), pending: false, floatBefore: new Map(), fadeIds: new Set(), focusedId: null, pointerInSidebar: false,
    pointerInList: false, keyboardInList: false, rendering: false, heldOpen: new Map(),
  }
  const at = (ago) => (ago === null || ago === undefined ? null : MOCK.NOW - ago * MOCK.MINUTE)
  function load(id) {
    const scene = MOCK.SCENES.find((s) => s.id === id) ?? MOCK.SCENES[0]
    state.scene = scene.id
    state.now = MOCK.NOW
    state.projects = new Map(scene.projects.map((p) => [p.id, { ...p, status: { ...p.status }, at: at(p.ago) }]))
    state.order = scene.projects.map((p) => p.id)
    const main = { ...MOCK.MAIN, ...(scene.main ?? {}) }
    state.main = { ...main, status: { ...MOCK.MAIN.status, ...(scene.main?.status ?? {}) }, at: at(main.ago) }
    // ?main=<palette colour>: main wears a coloured self-drawn icon, so its seed becomes the theme colour (the hover tint).
    const tone = params.get('main')
    if (tone && Object.hasOwn(DRAWN_ICON.tones, tone)) Object.assign(state.main, { drawnIcon: MOCK.DRAWINGS.sprout, iconColor: tone })
    state.current = scene.current ?? { kind: 'main' }
    state.overrides = new Map()
    state.held = new Map()
    state.heldOpen = new Map()
    state.frozen = false
    state.pending = false
    const m = model()
    for (const [pid, expanded] of Object.entries(scene.expand ?? {})) state.overrides.set(pid, { expanded, basis: m.basis(pid) })
  }

  // ------------------------------------------------------------------------------------------- model
  const higher = (a, b) => (b && (!a || TREE.urgency[b] > TREE.urgency[a]) ? b : a)
  /** A session's own signal, with DSH's own precedence (waiting for the owner, running, then the unread reminder). */
  function ownSignal(target) {
    const s = target.status ?? {}
    if (s.pendingInteraction) return 'warning'
    if (s.running) return 'ongoing'
    if (s.completionUnread) return s.completionFailed ? 'error' : 'done'
    return null
  }
  /** What a session asks of the owner: waiting for them, or an unread reply (DSH keeps it beside running). */
  const attentionOf = (p) => { const s = p.status ?? {}; return s.pendingInteraction ? 'warning' : s.completionUnread ? (s.completionFailed ? 'error' : 'done') : null }
  const isCurrent = (id) => state.current.kind === 'project' && state.current.id === id

  /** The tree as the rules see it now: children, recency, activity, what a folded branch hides, the rows. */
  function model() {
    const projects = state.projects
    const parentOf = (id) => {
      const parent = projects.get(id)?.parent_project_id
      return parent === null || parent === undefined || parent === TREE.defaultId ? TREE.home : parent
    }
    const archivedUp = (id) => { for (let a = id; a && a !== TREE.home; a = parentOf(a)) if (projects.get(a)?.archived) return true; return false }
    const kids = new Map([[TREE.home, []]])
    for (const id of state.order) {
      if (id === TREE.defaultId || !projects.has(id) || archivedUp(id)) continue
      const key = parentOf(id)
      if (!kids.has(key)) kids.set(key, [])
      kids.get(key).push(id)
      if (!kids.has(id)) kids.set(id, [])
    }
    const memo = (fn) => { const seen = new Map(); return (id) => { if (!seen.has(id)) seen.set(id, fn(id)); return seen.get(id) } }
    const hasSession = (p) => Boolean(p.projectSessionId) && TREE.sessionState.includes(p.projectSessionStatus)
    // A Project shows when it has a session, or as a grouping row when a descendant does.
    const shown = memo((id) => hasSession(projects.get(id)) || (kids.get(id) ?? []).some(shown))
    const children = (key) => (kids.get(key) ?? []).filter(shown)
    const hot = (p) => Boolean(ownSignal(p)) || (p.at !== null && state.now - p.at < TREE.activeWindowMs) || isCurrent(p.id)
    /** The whole branch's latest message: the Project's own and every descendant's. */
    const latest = memo((id) => children(id).reduce((best, child) => { const t = latest(child); return t !== null && (best === null || t > best) ? t : best }, projects.get(id).at))
    const hotInside = memo((id) => children(id).some((child) => hot(projects.get(child)) || hotInside(child)))
    const currentInside = memo((id) => children(id).some((child) => isCurrent(child) || currentInside(child)))
    /** What a branch holds below its own row: sessions running, sessions asking for the owner, and the most urgent ask. */
    const inside = memo((id) => children(id).reduce((acc, child) => {
      const p = projects.get(child)
      const sub = inside(child)
      return {
        running: acc.running + sub.running + Number(Boolean(p.status?.running)),
        asks: acc.asks + sub.asks + Number(attentionOf(p) !== null),
        tone: higher(higher(acc.tone, sub.tone), attentionOf(p)),
      }
    }, { running: 0, asks: 0, tone: null }))
    const basis = (id) => hotInside(id) || currentInside(id)
    /**
     * Auto: open exactly when something inside is recently active or on screen. A manual toggle holds until
     * that flips and is then dropped, so it never comes back when activity flips again.
     */
    const live = (id) => {
      const override = state.overrides.get(id)
      if (override && override.basis !== basis(id)) state.overrides.delete(id)
      const open = state.overrides.get(id)?.expanded ?? basis(id)
      if (!state.frozen) state.heldOpen.set(id, open)
      return open
    }
    /** While the list is held, a row keeps the open state it had when the hold began; the change lands on release. */
    const expanded = (id) => {
      if (children(id).length === 0) return false
      if (!state.frozen || !state.heldOpen.has(id)) return live(id)
      const held = state.heldOpen.get(id)
      if (held !== live(id)) state.pending = true
      return held
    }
    /** Siblings newest first by their whole branch's last message; no time last; ties keep the board's order. */
    const sorted = (key) => {
      const ids = children(key)
      const fresh = ids.map((id, index) => ({ id, index, t: latest(id) }))
        .sort((a, b) => Number(a.t === null) - Number(b.t === null) || (b.t ?? 0) - (a.t ?? 0) || a.index - b.index).map((e) => e.id)
      if (!state.frozen) { state.held.set(key, fresh); return fresh }
      // While the pointer or keyboard is in the list, rows keep their places; new rows join at the end.
      const held = (state.held.get(key) ?? []).filter((id) => ids.includes(id))
      const order = [...held, ...fresh.filter((id) => !held.includes(id))]
      if (order.join() !== fresh.join()) state.pending = true
      return order
    }
    const ancestors = (id) => { const chain = []; for (let a = parentOf(id); a !== TREE.home; a = parentOf(a)) chain.unshift(a); return chain }
    /**
     * Every visible row, depth first. `rails[k]` says whether the ancestor at level k still has siblings
     * below this row, i.e. whether its parent's line keeps running through it.
     */
    const rows = () => {
      const out = []
      const walk = (key, level, rails) => {
        const ids = sorted(key)
        ids.forEach((id, index) => {
          const has = children(id).length > 0
          const open = has && expanded(id)
          const last = index === ids.length - 1
          out.push({ id, level, has, open, last, rails })
          if (open) walk(id, level + 1, [...rails, !last])
        })
      }
      walk(TREE.home, 0, [])
      return out
    }
    return { project: (id) => projects.get(id), hasSession: (id) => hasSession(projects.get(id)), parentOf, children, sorted, rows, latest, expanded, basis, currentInside, ancestors, inside, shown }
  }

  // ------------------------------------------------------------------------------------------- labels
  const startOfDay = (ms, back = 0) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime() }
  /** fishball-page's activityLabel: clock today, 'Yesterday', a weekday within the week, then a date. */
  function activityLabel(t) {
    const fmt = (options) => new Intl.DateTimeFormat(TEXT.intl, options).format(new Date(t))
    if (t >= startOfDay(state.now)) return fmt({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    if (t >= startOfDay(state.now, 1)) return TEXT.yesterday
    if (t >= startOfDay(state.now, TREE.weekdayDays)) return fmt({ weekday: 'short' })
    return fmt(new Date(t).getFullYear() === new Date(state.now).getFullYear() ? { month: 'numeric', day: 'numeric' } : { year: 'numeric', month: 'numeric', day: 'numeric' })
  }
  const timeOf = (t, inherited = false) => (t === null || t === undefined ? null : h('time', { className: 'fb-tree-time', dateTime: new Date(t).toISOString(), 'data-fishball-session-time': '', 'data-fb-time': inherited ? 'inherited' : undefined }, activityLabel(t)))

  // ------------------------------------------------------------------------------------------- icons
  const presetOf = (key) => (Object.hasOwn(TREE.presets, key) ? key : TREE.defaultPreset)
  const preset = (key, size) => h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': 'true', focusable: 'false', 'data-fb-preset': presetOf(key) },
    h('path', { d: TREE.presets[presetOf(key)] }))
  const paletteOf = (key) => (typeof key === 'string' && Object.hasOwn(DRAWN_ICON.tones, key) ? key : null)
  /**
   * A Project's icon from its frame entry: the self-drawn SVG (re-validated by the shared drawn-icon
   * region) or the built-in glyph, on the palette tile when a colour is set. Four cases:
   * drawing + colour = tile with the drawing; drawing only = the drawing in the row's ink;
   * colour only = tile with the built-in glyph; neither = the built-in glyph.
   */
  function projectIcon(p, seat = TREE.seatPx, glyph = TREE.glyphPx) {
    const drawn = drawnIconOf(p)
    const color = paletteOf(p.iconColor)
    let face
    if (drawn) face = DrawnIcon({ icon: { ...drawn, color }, size: color ? seat : glyph })
    else if (color) face = h('span', { className: TREE.tile.className + ' ' + TREE.tile.tone + color, style: { width: seat, height: seat }, [TREE.tile.attr]: color }, preset(p.icon, Math.round(seat * DRAWN_ICON.tile.glyph)))
    else face = preset(p.icon, glyph)
    const look = drawn ? 'drawn' : 'preset'
    return h('span', { className: 'fb-tree-face' + (state.fadeIds.has(p.id) ? ' fb-tree-fade' : ''), 'data-fb-icon': look + (color ? '+' + color : ''), 'data-fb-icon-key': drawnKey(drawn) + ':' + (color ?? '') + ':' + presetOf(p.icon) }, face)
  }
  function fish(size) {
    const seed = drawnSeedOf(drawnIconOf(state.main)) ?? TREE.theme
    return h('svg', { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' },
      h('path', { d: TREE.fish.body, fill: 'currentColor' }), h('path', { d: TREE.fish.eye, fill: seed }))
  }
  const mainIcon = (seat, glyph) => { const drawn = drawnIconOf(state.main); return h('span', { className: 'fb-tree-face' }, drawn ? DrawnIcon({ icon: drawn, size: drawn.color ? seat : glyph }) : fish(glyph)) }
  /** The icon seat; a rail badge sits on its corner and the face is cut around it (src/tree.css), so no ring is painted behind it. */
  const seatOf = (face, size = TREE.seatPx, badge = null) => h('span', { className: 'fishball-session-icon fb-tree-seat', 'aria-hidden': 'true', style: { width: size, height: size }, 'data-fb-badge': badge ? badge.dataset.state : undefined }, face, badge)

  // ------------------------------------------------------------------------------------------- actions
  function ack(target) {
    setTimeout(() => { target.status.completionUnread = false; target.status.completionFailed = false; render() }, TREE.acknowledgeMs)
  }
  function openMain() { state.current = { kind: 'main' }; if (state.main.status.completionUnread) ack(state.main); render() }
  function open(id) {
    const p = state.projects.get(id)
    if (!p || p.projectSessionStatus !== TREE.active) return
    state.current = { kind: 'project', id }
    reveal(id)
    if (p.status.completionUnread) ack(p)
    render()
  }
  /** A user's open or fold: it holds until the branch's activity flips, and shows at once even while the list is held. */
  function setOpen(m, id, open) {
    state.overrides.set(id, { expanded: open, basis: m.basis(id) })
    state.heldOpen.set(id, open)
  }
  /** Bring a session opened from elsewhere (board, link) into view: open every folded ancestor; nothing else moves. */
  function reveal(id) {
    const m = model()
    for (const a of m.ancestors(id)) if (!m.expanded(a)) setOpen(m, a, true)
  }
  function toggle(id) {
    const m = model()
    setOpen(m, id, !m.expanded(id))
    render()
  }
  /** A new message lands in a session (mock): time moves on, the reminder is set unless it is on screen. */
  function receive(id) {
    state.now += MOCK.MINUTE
    const target = id === 'main' ? state.main : state.projects.get(id)
    if (!target) return
    const onScreen = id === 'main' ? state.current.kind === 'main' : isCurrent(id)
    if (id !== 'main') {
      // Where the row and its ancestors stood among their siblings: the ones that rise float in.
      const m = model()
      for (const x of [id, ...m.ancestors(id)]) if (!state.floatBefore.has(x)) state.floatBefore.set(x, m.sorted(m.parentOf(x)).indexOf(x))
    }
    target.at = state.now
    target.status.completionUnread = !onScreen
    render()
  }
  function setIcon(id, combo) {
    const p = state.projects.get(id)
    if (!p) return
    const drawing = p.drawnIcon ?? p.lastDrawing ?? MOCK.DRAWINGS.plane
    const color = p.iconColor ?? p.lastColor ?? 'violet'
    if (p.drawnIcon) p.lastDrawing = p.drawnIcon
    if (p.iconColor) p.lastColor = p.iconColor
    p.drawnIcon = combo === 'both' || combo === 'drawn' ? drawing : null
    p.iconColor = combo === 'both' || combo === 'color' ? color : null
    p.iconRevision = (p.iconRevision ?? 0) + 1
    state.fadeIds.add(id)
    render()
  }
  function toggleSidebar() {
    if (window.innerWidth < TREE.drawerBelow) state.drawerOpen = !state.drawerOpen
    else state.rail = !state.rail
    render()
  }

  // ------------------------------------------------------------------------------------------- geometry
  /** The step for a tree whose deepest row on screen is at `deepest` (0 = top): the budget shared by its levels, within the bounds. */
  const stepFor = (deepest) => (deepest < 1 ? TREE.stepMaxPx : Math.max(TREE.stepMinPx, Math.min(TREE.stepMaxPx, Math.floor(TREE.indentBudgetPx / deepest))))
  /** The step of the rows being drawn (set per render from the deepest visible row). */
  let step = TREE.stepMaxPx
  /** The indent of a level (0 = top). */
  const indentOf = (level) => level * step
  /** Where a row's own content starts, and where the line of a parent at that level drops (under its triangle's left half). */
  const startOf = (level) => TREE.padPx + TREE.lanePx + TREE.laneGapPx + indentOf(level)
  const dropOf = (level) => startOf(level) + TREE.dropInsetPx
  /**
   * A row's lines, as DSH-free spans in its own box: the lines of ancestors that still have siblings below
   * it, its own hook from its parent's line (a corner into its triangle, or into its icon when it has none),
   * and, when it is open, the start of its own line below its triangle. Every line runs through the gap
   * between rows, so the lines of consecutive rows join.
   */
  function linesOf(row) {
    const half = TREE.gapPx / 2
    const mid = TREE.rowPx / 2
    const out = []
    for (let k = 0; k < row.level - 1; k += 1) {
      if (row.rails[k + 1]) out.push(h('span', { className: 'fb-tree-line', style: { left: dropOf(k), top: -half, bottom: -half } }))
    }
    if (row.level > 0) {
      const x = dropOf(row.level - 1)
      // Into the triangle's edge when the child has children, else across the empty triangle column to its icon.
      const end = startOf(row.level) + (row.has ? TREE.triEdgePx - 1 : TREE.twistiePx + TREE.twistieGapPx - TREE.elbowEndGapPx)
      out.push(h('span', { className: 'fb-tree-hook', style: { left: x, top: -half, height: mid + half, width: end - x, borderEndStartRadius: Math.min(TREE.elbowRadiusPx, end - x) + 'px' } }))
      if (!row.last) out.push(h('span', { className: 'fb-tree-line', style: { left: x, top: mid, bottom: -half } }))
    }
    if (row.open) out.push(h('span', { className: 'fb-tree-line', 'data-fb-line': 'own', style: { left: dropOf(row.level), top: mid + TREE.triPx / 2, bottom: -half } }))
    return h('span', { className: 'fb-tree-lines', 'aria-hidden': 'true' }, out)
  }

  // ------------------------------------------------------------------------------------------- views
  /** A session's own mark: amber while it waits for the owner, a spinner while it runs, green (red after a failed run) while a reply is unread. */
  const markOf = (own) => (own ? stateDot(own) : null)
  /** The status lane: the session's own mark in one column at the row's start, the same place at every level. */
  const laneOf = (p) => h('span', { className: 'fb-tree-lane', 'aria-hidden': 'true' }, markOf(ownSignal(p)))
  /**
   * The activity column at the row's right edge: the time of the branch's latest message (the key its
   * siblings are sorted by), or DSH's compact word while the session waits for the owner. A folded
   * branch first shows what it hides: a spinner while a hidden session runs, and how many hidden sessions
   * ask for the owner, in the most urgent colour.
   */
  function activity(p, m, row) {
    const parts = []
    if (row && row.has && !row.open) {
      const held = m.inside(row.id)
      if (held.running > 0) parts.push(h('span', { className: 'fb-tree-held-run' }, stateDot('ongoing', TREE.rollSpinPx)))
      if (held.asks > 0) parts.push(h('span', { className: 'fb-tree-held', 'data-state': held.tone }, h('span', { className: 'fb-tree-held-dot' }), String(held.asks)))
    }
    if (ownSignal(p) === 'warning') parts.push(h('span', { className: 'fb-tree-wait' }, TEXT.waiting[p.status.pendingInteraction] ?? TEXT.waiting.approval))
    else {
      const t = row && row.has ? m.latest(row.id) : p.at
      // An open row whose branch time is a visible descendant's message dims it: the row that got it shows it in full.
      parts.push(timeOf(t, row && row.open && t !== p.at))
    }
    return h('span', { className: 'fb-tree-activity' }, parts)
  }
  /** The words a screen reader hears for a row's activity (the row shows only marks). */
  function activityText(p, m, row) {
    const words = []
    const own = ownSignal(p)
    if (own) words.push(TEXT.signal[own])
    if (own !== 'ongoing' && p.status?.running) words.push(TEXT.signal.ongoing)
    if (row && row.has && !row.open) {
      const held = m.inside(row.id)
      if (held.asks > 0) words.push(TEXT.inside(held.asks))
      if (held.running > 0) words.push(TEXT.insideRunning)
    }
    return words.join('，')
  }
  function treeRow(row, m) {
    const p = m.project(row.id)
    // A grouping row: no session of its own, shown for a descendant's; pressing it only folds or unfolds.
    const grouping = !m.hasSession(row.id)
    const live = p.projectSessionStatus === TREE.active
    const word = live || grouping ? undefined : p.projectSessionStatus
    const unread = live && Boolean(p.status?.completionUnread)
    const twistie = row.has ? (row.open ? 'open' : 'closed') : 'none'
    const held = row.has && !row.open ? m.inside(row.id) : null
    const path = [...m.ancestors(row.id), row.id].map((id) => m.project(id).name).join(' / ')
    const words = live || grouping ? activityText(p, m, row) : ''
    const node = h('li', {
      className: 'fishball-session fb-tree-row', role: 'treeitem', tabindex: '-1', title: path,
      'aria-level': row.level + 1, 'aria-expanded': row.has ? String(row.open) : undefined,
      'aria-current': isCurrent(row.id) ? 'true' : undefined, 'aria-disabled': live || grouping ? undefined : 'true',
      'data-fishball-session-kind': 'project', 'data-fishball-project': row.id, 'data-fishball-session': p.projectSessionId,
      'data-fishball-session-state': word, 'data-fb-level': row.level, 'data-fb-unread': unread ? '' : undefined,
      'data-fb-current-inside': row.has && !row.open && m.currentInside(row.id) ? '' : undefined,
      'data-fb-held': held && (held.running > 0 || held.asks > 0) ? '' : undefined,
      style: { '--fb-start': startOf(row.level) + 'px' }, onClick: () => (grouping ? toggle(row.id) : open(row.id)),
    },
      linesOf(row),
      live || grouping ? laneOf(p) : null,
      h('span', {
        className: 'fb-tree-twistie', 'data-fb-twistie': twistie, 'aria-hidden': 'true',
        onClick: row.has ? (event) => { event.stopPropagation(); toggle(row.id) } : undefined,
      }, row.has ? icon('triangle-right-fill', TREE.triPx) : null),
      seatOf(projectIcon(p)),
      h('span', { className: 'fishball-session-name' }, p.name),
      word ? h('span', { className: 'fb-tree-activity' }, h('span', { className: 'fishball-session-meta' }, TEXT.state[word])) : activity(p, m, row),
      words ? hidden(words) : null)
    node.__row = row
    node.__grouping = grouping
    return node
  }
  function treeKeys(event) {
    const list = event.currentTarget
    const items = [...list.querySelectorAll('[role=treeitem]')]
    const at = items.indexOf(document.activeElement)
    if (at < 0) return
    const item = items[at]
    const row = item.__row
    const go = (next) => { if (next) { state.focusedId = next.dataset.fishballProject; next.focus() } }
    const keys = {
      ArrowDown: () => go(items[at + 1]), ArrowUp: () => go(items[at - 1]), Home: () => go(items[0]), End: () => go(items.at(-1)),
      ArrowRight: () => (row.has && !row.open ? toggle(row.id) : row.open ? go(items[at + 1]) : null),
      ArrowLeft: () => (row.open ? toggle(row.id) : go(items.slice(0, at).reverse().find((x) => x.__row.level === row.level - 1))),
      Enter: () => (item.getAttribute('aria-disabled') === 'true' ? null : item.__grouping ? toggle(row.id) : open(row.id)), ' ': () => keys.Enter(),
    }
    if (!keys[event.key]) return
    event.preventDefault()
    keys[event.key]()
  }
  /** Rows keep their places while the pointer or keyboard navigation is in the list; leaving applies what arrived meanwhile. */
  function hold() {
    state.frozen = state.pointerInList || state.keyboardInList
    if (!state.frozen && state.pending) { state.pending = false; render() }
  }
  function treeList(m) {
    const rows = m.rows()
    if (rows.length === 0) return h('p', { className: 'fishball-sessions-empty', 'data-fishball-sessions-empty': '' }, TEXT.empty)
    step = stepFor(Math.max(...rows.map((row) => row.level)))
    const tree = h('ul', {
      className: 'fishball-sessions-list fb-tree', role: 'tree', 'aria-label': TEXT.sessions,
      onPointerenter: () => { state.pointerInList = true; hold() },
      onPointerleave: () => { state.pointerInList = false; hold() },
      onKeydown: treeKeys,
      // Keyboard navigation holds the order too; a mouse click's focus does not (it would hold it indefinitely).
      onFocusin: (event) => { state.focusedId = event.target.dataset?.fishballProject ?? state.focusedId; state.keyboardInList = event.target.matches(':focus-visible'); hold() },
      onFocusout: (event) => { if (state.rendering || event.currentTarget.contains(event.relatedTarget)) return; state.keyboardInList = false; hold() },
    }, rows.map((row) => treeRow(row, m)))
    const items = [...tree.querySelectorAll('[role=treeitem]')]
    const tabbable = items.find((x) => x.dataset.fishballProject === state.focusedId) ?? items.find((x) => x.getAttribute('aria-current') === 'true') ?? items[0]
    tabbable?.setAttribute('tabindex', '0')
    return tree
  }
  /**
   * The rail: main and the top level, each icon with its branch's most urgent mark on its corner (a
   * notification badge: the rail has no activity column). A grouping icon widens the sidebar onto its branch.
   */
  function railList(m) {
    const badgeOf = (p, id) => {
      const own = ownSignal(p)
      const held = id ? m.inside(id) : { tone: null, running: 0 }
      const tone = higher(higher(own === 'ongoing' ? null : own, held.tone), own === 'ongoing' || held.running > 0 ? 'ongoing' : null)
      return tone ? h('span', { className: 'fb-tree-badge', 'data-state': tone }, stateDot(tone, tone === 'ongoing' ? TREE.rollSpinPx : TREE.lightPx)) : null
    }
    return h('ul', { className: 'fishball-sessions-list' }, m.sorted(TREE.home).map((id) => {
      const p = m.project(id)
      const grouping = !m.hasSession(id)
      const live = p.projectSessionStatus === TREE.active
      const word = live || grouping ? null : TEXT.state[p.projectSessionStatus]
      return h('li', null, h('button', {
        type: 'button', className: 'fishball-session', title: p.name, 'aria-label': [p.name, word, activityText(p, m, { id, has: m.children(id).length > 0, open: false })].filter(Boolean).join('，'),
        disabled: !live && !grouping, 'aria-current': isCurrent(id) ? 'true' : undefined, 'data-fb-current-inside': m.currentInside(id) ? '' : undefined,
        'data-fishball-session-kind': 'project', 'data-fishball-project': id,
        onClick: () => { if (grouping) { state.rail = false; setOpen(m, id, true); render() } else open(id) },
      }, seatOf(projectIcon(p, TREE.railSeatPx, TREE.railGlyphPx), TREE.railSeatPx, live || grouping ? badgeOf(p, id) : null)))
    }))
  }
  function sessions(wide) {
    const m = model()
    const theme = drawnSeedOf(drawnIconOf(state.main)) ?? TREE.theme
    const main = state.main
    const seat = wide ? TREE.seatPx : TREE.railSeatPx
    const glyph = wide ? TREE.glyphPx : TREE.railGlyphPx
    const words = activityText(main, m, null)
    const own = ownSignal(main)
    return h('section', { className: 'fishball-sessions', 'data-fishball-sessions': wide ? 'list' : 'rail', 'aria-label': TEXT.sessions, style: { '--fb-theme': theme, '--fb-start': startOf(0) + 'px' } },
      wide ? h('div', { className: 'fishball-sessions-head' }, TEXT.sessions) : null,
      h('div', { className: 'fishball-sessions-main' }, h('button', {
        type: 'button', className: 'fishball-session fb-tree-row', 'data-fishball-session-kind': 'main', 'data-fishball-nav': 'fishball',
        'data-fb-unread': main.status.completionUnread ? '' : undefined,
        'aria-current': state.current.kind === 'main' ? 'true' : undefined, title: wide ? TEXT.main : undefined, 'aria-label': wide ? undefined : [TEXT.main, words].filter(Boolean).join('，'), onClick: openMain,
      }, wide ? laneOf(main) : null, wide ? h('span', { className: 'fb-tree-twistie', 'data-fb-twistie': 'none', 'aria-hidden': 'true' }) : null,
      seatOf(mainIcon(seat, glyph), seat, !wide && own ? h('span', { className: 'fb-tree-badge', 'data-state': own }, stateDot(own, own === 'ongoing' ? TREE.rollSpinPx : TREE.lightPx)) : null),
      wide ? h('span', { className: 'fishball-session-name' }, TEXT.main) : null, wide ? activity(main, m, null) : null,
      wide && words ? hidden(words) : null)),
      wide ? treeList(m) : railList(m))
  }

  // --------------------------------------------------------------------------------- DSH chrome (real classes)
  function brandMark() {
    return h('span', { className: 'fb-brand-mark fb-brand-theme-fishball', 'data-fishball-logo-mark': '' },
      h('span', { className: 'fb-brand-art' }, h('span', { className: 'fb-brand-face' }, fish(24))),
      h('span', { className: 'fb-brand-light', 'aria-hidden': 'true' }, stateDot('done')))
  }
  function logoRow(wide) {
    const S = cls.side
    const toggleButton = h('button', { type: 'button', className: S.iconButton + ' ' + S.toggle, 'data-sidebar-toggle': '', 'aria-label': wide ? TEXT.toggleCollapse : TEXT.toggleOpen, onClick: toggleSidebar },
      wide ? null : h('span', { className: S.railMark, 'aria-hidden': 'true' }, slot('sidebar.brand.mark', brandMark())),
      icon('panel-left-outline', wide ? TREE.panelIconPx : TREE.railIconPx, S.panelIcon))
    const brand = wide ? h('button', { type: 'button', className: S.brand + ' ' + S.wide, 'aria-label': TEXT.brandLabel, 'data-fishball-logo-control': '', style: { overflow: 'visible' } },
      h('span', { className: S.brandIdentity, 'aria-hidden': 'true' },
        h('span', { className: S.brandMark }, slot('sidebar.brand.mark', brandMark())),
        h('span', { className: S.brandName }, slot('sidebar.brand.name', h('span', { className: 'fb-brand-name fb-brand-theme-fishball', 'data-fishball-logo-name': '' },
          h('span', { className: 'fb-brand-word' }, TEXT.brandWord), h('span', { className: 'fb-brand-tag' }, TEXT.brandTag), h('span', { className: 'fb-brand-hidden' }, TEXT.brandStatus)))))) : null
    return h('div', { className: S.logoRow, 'data-window-drag': '' }, brand, toggleButton)
  }
  function panels(wide) {
    const S = cls.side
    return h('nav', { className: S.panelList, 'aria-label': TEXT.panelsLabel }, TEXT.panels.map(([id, label, glyph]) =>
      h('div', { className: [S.panelEntry, wide && S.panelEntryWide].filter(Boolean).join(' ') },
        h('button', { type: 'button', className: S.panelRow, 'aria-label': label, 'data-panel': id },
          h('span', { className: S.panelGlyph, 'aria-hidden': 'true' }, slot('sidebar.panellist', icon(glyph, wide ? TREE.panelIconPx : TREE.railIconPx))),
          wide ? h('span', { className: S.panelTitle + ' ' + S.wide }, label) : null,
          h('span', { className: S.panelTrailing })))))
  }
  function targets(wide) {
    if (!wide) return h('div', { className: 'fb-targets-rail', 'data-fishball-targets': 'rail' }, MOCK.TARGETS.map((t) =>
      h('button', { type: 'button', className: 'fb-targets-dot', 'aria-label': t.name + ' · ' + TEXT.badge[t.state], title: t.name + ' · ' + TEXT.badge[t.state] },
        h('span', { className: 'fb-target-look' }, stateDot(TREE.targetLook[t.state][1])))))
    return h('section', { className: 'fb-targets', 'data-fishball-targets': 'list', 'aria-label': TEXT.targets },
      h('div', { className: 'fb-targets-head' }, h('span', null, TEXT.targets)),
      h('ul', { className: 'fb-targets-list' }, MOCK.TARGETS.map((t) => {
        const [tone, dot] = TREE.targetLook[t.state]
        return h('li', { className: 'fb-target', 'data-fishball-target': t.id, 'data-fishball-target-state': t.state },
          h('button', { type: 'button', className: 'fb-target-row', 'aria-expanded': 'false', title: t.name },
            h('span', { className: 'fb-target-chevron', 'aria-hidden': 'true' }, icon('chevron-right-outline', TREE.chevronPx)),
            h('span', { className: 'fb-target-look' }, stateDot(dot)),
            h('span', { className: 'fb-target-name' }, t.name),
            h('span', { className: 'fb-target-look' }, h('span', { className: cls.tag.tag + ' fb-target-badge', 'data-tone': tone }, h('span', null, TEXT.badge[t.state])))),
          t.sessions.length === 0 ? null : h('ul', { className: 'fb-target-sessions', 'aria-label': TEXT.targetSessions }, t.sessions.map((s) =>
            h('li', { className: 'fb-target-session' },
              h('span', { className: 'fb-target-session-dot', role: 'img', 'aria-label': TEXT.running, title: TEXT.running }, stateDot('ongoing', TREE.spinPx)),
              h('span', { className: 'fb-target-session-title', title: s.title }, s.title)))))
      })))
  }
  function settingsButton(wide) {
    const B = cls.button
    return h('button', {
      type: 'button', className: [B.button, B.ghost, B.sm, 'fishball-page-icon-button', wide ? 'fishball-page-row' : 'fishball-page-rail-button', 'fishball-settings-launcher'].join(' '),
      'data-fishball-nav': 'settings', 'aria-label': TEXT.settings, 'aria-haspopup': 'dialog', 'aria-expanded': 'false',
    }, icon('settings-outline', wide ? TREE.panelIconPx : TREE.railIconPx), wide ? h('span', null, TEXT.settings) : null)
  }
  function conversation() {
    const name = state.current.kind === 'main' ? TEXT.main : state.projects.get(state.current.id)?.name ?? TEXT.main
    return h('div', { className: 'fb-mock-convo' }, h('div', { className: 'fb-mock-title' }, name), h('div', { className: 'fb-mock-composer' }, TEXT.composer(name)))
  }
  function frame() {
    const F = cls.frame
    const S = cls.side
    const vw = window.innerWidth
    const drawer = vw < TREE.drawerBelow
    const collapsed = drawer ? !state.drawerOpen : state.rail
    const wide = drawer || !collapsed
    // The owner's sidebar width (?width=, DSH's drag range 264-420); a drawer takes min(width, viewport - 48).
    const preference = Math.min(TREE.maxWidth, Math.max(TREE.minWidth, Number(params.get('width')) || TREE.wideWidth))
    const width = drawer ? Math.min(preference, Math.max(0, vw - TREE.drawerEdgeGap)) : preference
    const track = drawer ? 0 : collapsed ? TREE.railWidth : preference
    // SidebarRoot's quietBars: scrollbars in the column show only while the pointer is inside it.
    const quiet = (node, on) => node.classList.toggle(S.quietBars, on)
    const root = h('div', {
      className: [S.root, !wide && S.collapsed, !state.pointerInSidebar && S.quietBars].filter(Boolean).join(' '), style: wide ? { width } : undefined,
      role: drawer ? 'dialog' : undefined, 'aria-modal': drawer && !collapsed ? 'true' : undefined, 'aria-label': drawer ? TEXT.navigation : undefined,
      onPointerenter: (event) => { state.pointerInSidebar = true; quiet(event.currentTarget, false) },
      onPointerleave: (event) => { state.pointerInSidebar = false; quiet(event.currentTarget, true) },
    },
      logoRow(wide),
      h('div', { className: S.newSessionRow }, h('button', { type: 'button', className: S.newSession, 'aria-label': TEXT.newSession, 'data-fishball-hidden': '' })),
      h('div', { className: S.scrollRegion },
        h('div', { className: S.scrollArea, 'data-sidebar-scrollport': wide ? '' : undefined }, panels(wide), h('div', { className: S.regionArea }, slot('sidebar.workspaces', targets(wide)))),
        h('span', { className: S.scrollFade, 'aria-hidden': 'true' })),
      h('div', { className: S.footArea },
        h('div', { className: S.footerActions }, slot('sidebar.footer.action', sessions(wide))),
        h('div', { className: S.settingsArea }, slot('sidebar.settings', settingsButton(wide)))))
    return h('div', {
      className: F.frame, 'data-sidebar-collapsed': collapsed ? '' : undefined, 'data-sidebar-drawer': drawer ? '' : undefined,
      style: { gridTemplateColumns: track + 'px minmax(0px, 1fr) minmax(0px, 0px)' },
    },
      drawer ? h('div', { className: F.drawerMask, 'data-sidebar-mask': '', 'aria-hidden': 'true', onClick: toggleSidebar }) : null,
      h('div', { className: F.sidebarCol, style: drawer ? { width } : undefined }, slot('sidebar', root)),
      h('div', { className: F.centerCol }, slot('main', slot('main.conversation', conversation()))),
      h('div', { className: F.rightbarCol, 'data-rightbar-col': '' }),
      h('div', { className: F.bottomRow, 'data-shell-bottom': '' }),
      h('div', { className: F.overlayLayer, 'data-shell-overlay': '' }),
      drawer ? h('div', { className: F.leadingSeat, 'data-shell-leading': '' },
        h('button', { type: 'button', className: S.iconButton, 'data-sidebar-opener': '', 'aria-label': TEXT.toggleOpen, onClick: toggleSidebar }, icon('panel-left-outline', TREE.panelIconPx))) : null)
  }

  // ------------------------------------------------------------------------------------------- render
  const samples = Math.ceil(TREE.motion.ms / TREE.motion.tickMs)
  const springEase = 'linear(' + Array.from({ length: samples + 1 }, (_, i) => {
    if (i === samples) return 1
    const t = (i * TREE.motion.tickMs) / 1000
    const w = 2 * Math.PI * TREE.motion.hz
    const wd = w * Math.sqrt(1 - TREE.motion.zeta * TREE.motion.zeta)
    return +(1 - Math.exp(-TREE.motion.zeta * w * t) * (Math.cos(wd * t) + (TREE.motion.zeta * w / wd) * Math.sin(wd * t))).toFixed(4)
  }).join(',') + ')'
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  function floatIn(node) {
    if (reduced.matches || !node?.animate) return
    node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: TREE.motion.fadeMs, easing: 'linear' })
    node.animate([{ transform: 'translateY(' + TREE.motion.dyPx + 'px)' }, { transform: 'translateY(0px)' }], { duration: TREE.motion.ms, easing: springEase })
  }
  function render() {
    const scrolls = [...document.querySelectorAll('.fishball-sessions-list, [data-sidebar-scrollport]')].map((node) => node.scrollTop)
    const hadFocus = Boolean(document.activeElement?.closest?.('.fb-tree'))
    document.body.toggleAttribute('data-ds-dark-theme', state.theme === 'dark')
    document.documentElement.toggleAttribute('data-fishball-main-view', state.current.kind === 'main')
    document.documentElement.toggleAttribute('data-fishball-project-view', state.current.kind === 'project')
    state.rendering = true
    document.getElementById('root').replaceChildren(frame())
    ;[...document.querySelectorAll('.fishball-sessions-list, [data-sidebar-scrollport]')].forEach((node, i) => { node.scrollTop = scrolls[i] ?? 0 })
    if (!state.frozen && state.floatBefore.size > 0) {
      const m = model()
      for (const [id, was] of state.floatBefore) {
        if (m.sorted(m.parentOf(id)).indexOf(id) < was) floatIn(document.querySelector('.fb-tree-row[data-fishball-project="' + id + '"]'))
      }
      state.floatBefore.clear()
    }
    state.fadeIds.clear()
    if (hadFocus && state.focusedId) document.querySelector('.fb-tree [data-fishball-project="' + state.focusedId + '"]')?.focus()
    state.rendering = false
    parent.postMessage({ type: 'fb-tree:state', scene: state.scene, theme: state.theme }, '*')
  }

  // ------------------------------------------------------------------------------------------- wiring
  state.theme = params.get('theme') === 'dark' ? 'dark' : 'light'
  load(params.get('scene'))
  render()
  /**
   * Review aid for still screenshots: ?hover=<project id | main> paints that row's hover exactly as the
   * design sheet's own :hover rules do (each one restated with [data-fb-hover] in place of :hover).
   */
  const hoverId = params.get('hover')
  if (hoverId) {
    const sheet = document.querySelector('style[data-src="design:tree"]').sheet
    const restated = []
    const visit = (rules) => { for (const rule of rules) { if (rule.selectorText === undefined) visit(rule.cssRules ?? []); else if (rule.selectorText.includes(':hover')) restated.push(rule.cssText.replaceAll(':hover', '[data-fb-hover]')) } }
    visit(sheet.cssRules)
    const aid = document.createElement('style')
    aid.dataset.src = 'review:hover'
    aid.textContent = restated.join('\n')
    document.head.append(aid)
    const paint = () => document.querySelector(hoverId === 'main' ? '.fishball-sessions-main>.fishball-session' : '[data-fishball-project="' + hoverId + '"]')?.setAttribute('data-fb-hover', '')
    paint()
    new MutationObserver(paint).observe(document.getElementById('root'), { childList: true })
  }
  /** Review aid: ?measure=1 writes the room each level leaves its name (px, deepest row of each level) into the title. */
  if (params.get('measure')) {
    const room = {}
    for (const row of document.querySelectorAll('.fb-tree-row[data-fb-level]')) room[Number(row.dataset.fbLevel) + 1] = Math.round(row.querySelector('.fishball-session-name').getBoundingClientRect().width)
    document.title = 'room ' + window.innerWidth + ' ' + Object.entries(room).map(([level, px]) => 'L' + level + '=' + px).join(' ')
  }
  window.addEventListener('resize', () => render())
  window.addEventListener('message', (event) => {
    const message = event.data ?? {}
    if (message.type !== 'fb-tree') return
    if (message.scene) { load(message.scene); render() }
    if (message.theme) { state.theme = message.theme; render() }
    if (message.receive) setTimeout(() => receive(message.receive), message.delayMs ?? 0)
    if (message.open) open(message.open)
    if (message.icon) setIcon(message.icon, message.combo)
    if (message.rail !== undefined) { state.rail = Boolean(message.rail); render() }
  })
  parent.postMessage({ type: 'fb-tree:ready', scenes: MOCK.SCENES.map(({ id, label }) => ({ id, label })),
    projects: [...new Map(MOCK.SCENES.flatMap((s) => s.projects).map((p) => [p.id, p.name])).entries()] }, '*')
  window.fbTree = Object.freeze({ load: (id) => { load(id); render() }, receive, open, setIcon, toggle, state })
})()