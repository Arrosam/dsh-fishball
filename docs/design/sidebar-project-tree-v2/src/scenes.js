/**
 * Mock data for the sidebar Project tree mockup, scheme 2 (design only, no real data). Shapes follow what an
 * implementation reads:
 * - a Project is one entry of fishball-taskboard's page-stream frame 'projects' (amenities/taskboard
 *   src/projects.js entry): id, name, parent_project_id, icon, drawnIcon, iconColor, iconRevision,
 *   projectSessionId, projectSessionStatus, archived;
 * - 'status' is DSH's per-session status table (dsh-client-ui-session-status, ctx.uiSession.sessionStatus):
 *   running, pendingInteraction, completionUnread, completionFailed;
 * - 'ago' stands for core's last-message projection (fishballLastMessageAt), in minutes before NOW.
 */
(() => {
  'use strict'
  /** The mockup's clock: every time label is relative to it. */
  const NOW = new Date(2026, 11, 21, 15, 0, 0).getTime()
  const MINUTE = 60 * 1000
  const HOUR = 60
  const DAY = 24 * HOUR
  const stroke = (extra = {}) => ({ fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...extra })
  const solid = { fill: 'currentColor', stroke: 'none' }
  /** Self-drawn icons as the board stores them (amenities/taskboard/docs/project-icon.md, Stored / published shape). */
  const DRAWINGS = Object.freeze({
    plane: { viewBox: [0, 0, 24, 24], shapes: [
      { tag: 'path', attrs: { d: 'M3.5 11.2 L20.5 3.8 L15.2 20.2 L11.3 13.1 Z', ...stroke() } },
      { tag: 'path', attrs: { d: 'M11.3 13.1 L20.5 3.8', ...stroke() } },
    ] },
    sprout: { viewBox: [0, 0, 24, 24], shapes: [
      { tag: 'path', attrs: { d: 'M12 20.5 V11.6', ...stroke() } },
      { tag: 'path', attrs: { d: 'M12 11.6 C12 7.7 9.5 5.3 5.3 5.3 C5.3 9.2 7.8 11.6 12 11.6 Z', ...stroke() } },
      { tag: 'path', attrs: { d: 'M12 14.4 C12 10.7 14.4 8.3 18.7 8.3 C18.7 12 16.2 14.4 12 14.4 Z', ...stroke() } },
      { tag: 'line', attrs: { x1: '7.5', y1: '20.5', x2: '16.5', y2: '20.5', ...stroke() } },
    ] },
    moon: { viewBox: [0, 0, 24, 24], shapes: [
      { tag: 'path', attrs: { d: 'M15.6 3.6 A8.4 8.4 0 1 0 20.4 16.6 A6.9 6.9 0 0 1 15.6 3.6 Z', ...solid } },
    ] },
    core: { viewBox: [0, 0, 24, 24], shapes: [
      { tag: 'polygon', attrs: { points: '12,2.8 20,7.4 20,16.6 12,21.2 4,16.6 4,7.4', ...stroke() } },
      { tag: 'circle', attrs: { cx: '12', cy: '12', r: '3.3', ...solid } },
    ] },
    tunnel: { viewBox: [0, 0, 24, 24], shapes: [
      { tag: 'path', attrs: { d: 'M4.5 20 V11 A7.5 7.5 0 0 1 19.5 11 V20', ...stroke() } },
      { tag: 'path', attrs: { d: 'M9 20 V12.8 A3 3 0 0 1 15 12.8 V20', ...stroke() } },
      { tag: 'line', attrs: { x1: '2.5', y1: '20', x2: '21.5', y2: '20', ...stroke() } },
    ] },
  })
  /**
   * The Project forest: [id, name, parent, built-in icon, minutes since its last message, icon fields].
   * The deepest chain has 8 levels: Fishball Core / 运行时 / 会话桥 / 唤醒调度 / 重试策略 / 退避实验 / 抖动参数 / 采样窗口.
   * Board order (the tie-break) is the order below.
   */
  const BASE = [
    ['p_core', 'Fishball Core', null, 'wrench', 3 * HOUR, { drawn: 'core', color: 'blue' }],
    ['p_runtime', '运行时', 'p_core', 'folder', 50],
    ['p_bridge', '会话桥', 'p_runtime', 'folder', 20],
    ['p_wake', '唤醒调度', 'p_bridge', 'flag', 2 * HOUR, { drawn: 'moon' }],
    ['p_retry', '重试策略', 'p_wake', 'folder', 9 * HOUR],
    ['p_backoff', '退避实验', 'p_retry', 'flask', 30 * HOUR],
    ['p_jitter', '抖动参数', 'p_backoff', 'folder', 3 * DAY],
    ['p_window', '采样窗口', 'p_jitter', 'folder', 6 * DAY],
    ['p_fuse', '熔断阈值', 'p_wake', 'folder', 2 * DAY],
    ['p_replay', '回放', 'p_bridge', 'folder', 4 * DAY],
    ['p_stream', '页流', 'p_runtime', 'folder', 26 * HOUR],
    ['p_board', '任务板', 'p_core', 'flag', DAY + 30],
    ['p_connector', '连接器', 'p_core', 'folder', 2 * DAY],
    ['p_pairing', '配对', 'p_connector', 'folder', 3 * DAY],
    ['p_tunnel', '隧道', 'p_connector', 'folder', 5 * DAY, { drawn: 'tunnel', color: 'mint' }],
    ['p_plugins', 'DSH 插件', null, 'wrench', 4 * HOUR],
    ['p_market', '插件市场', 'p_plugins', 'folder', 30 * HOUR],
    ['p_cli', '命令行', 'p_plugins', 'folder', 6 * DAY],
    ['p_desktop', '桌面版发布', null, 'rocket', 15],
    ['p_docs', '文档站', null, 'book', 2 * DAY, { color: 'mint' }],
    ['p_design', '设计稿', null, 'folder', 40, { drawn: 'plane', color: 'violet' }],
    ['p_garden', '花园日志', null, 'folder', 8 * DAY, { drawn: 'sprout' }],
    ['p_lab', '实验室', null, 'flask', 12 * DAY],
  ]
  const parents = new Map(BASE.map(([id, , parent]) => [id, parent]))
  const depthOf = (id) => { let depth = 0; for (let at = parents.get(id); at; at = parents.get(at)) depth += 1; return depth }
  /** One frame entry with its icon fields, DSH status and activity, before a scene's patches. */
  function record([id, name, parent, icon, ago, look = {}], index) {
    return {
      id, name, parent_project_id: parent, icon,
      drawnIcon: look.drawn ? DRAWINGS[look.drawn] : null, iconColor: look.color ?? null, iconRevision: look.drawn ? index + 1 : 0,
      projectSessionId: 'session-fishball-project-' + id, projectSessionStatus: 'active', archived: false,
      status: { running: false, pendingInteraction: undefined, completionUnread: false, completionFailed: false },
      ago,
    }
  }
  /** The forest up to depth max (0 = top level), each record under the scene's patch. */
  function forest(max, patches = {}) {
    return BASE.map(record).filter(({ id }) => depthOf(id) <= max).map((base) => {
      const patch = patches[base.id] ?? {}
      return { ...base, ...patch, status: { ...base.status, ...(patch.status ?? {}) } }
    })
  }
  const unread = { status: { completionUnread: true } }
  const running = { status: { running: true } }
  const MAIN = { name: '主会话', ago: 5, status: { running: false, completionUnread: false } }
  /** The hot item of the float pair: a new message lands in 隧道, three levels down in a folded branch. */
  const floatBase = { p_runtime: { ago: 70 }, p_bridge: { ago: 75 }, p_desktop: { ago: 25 }, p_design: { ago: 45 } }
  /**
   * The folding pair: 运行时 and 连接器 hold nothing active, so they fold; DSH 插件 stays open for its running
   * 插件市场, Fishball Core for the conversation on screen (任务板).
   */
  const foldBase = {
    p_runtime: { ago: 2 * DAY }, p_bridge: { ago: 2 * DAY + 20 }, p_wake: { ago: 3 * DAY }, p_replay: { ago: 4 * DAY }, p_stream: { ago: 2 * DAY + 40 },
    p_board: { ago: 35 }, p_market: { ago: 5, ...running }, p_design: { ago: 5 * HOUR },
  }
  /** The signal set, timed so every kind of mark sits in the first rows: each top-level branch is newer than the next. */
  const signalBase = {
    p_design: { ago: 2, status: { completionUnread: true, completionFailed: true } }, p_desktop: { ago: 3, status: { pendingInteraction: 'approval' } },
    p_market: { ago: 4, ...unread }, p_cli: { ago: 5, ...running }, p_wake: { ago: 6, ...unread }, p_bridge: { ago: 8, ...running },
  }
  /**
   * Review scenes; each id is also a URL parameter (frame.html?scene=id). DSH never shows the unread
   * reminder on the session on screen, so an unread row is always another one.
   */
  const SCENES = [
    { id: 'shallow', label: '浅层', projects: forest(1, { p_design: { ago: 6, ...unread }, p_market: running, p_lab: { projectSessionStatus: 'starting' } }), current: { kind: 'main' } },
    { id: 'medium', label: '中层', projects: forest(3, { p_wake: { ago: 2, ...unread }, p_bridge: running }), current: { kind: 'project', id: 'p_board' } },
    { id: 'deep5', label: '五层', projects: forest(4, { p_retry: { ago: 4, ...unread }, p_bridge: running }), current: { kind: 'project', id: 'p_board' } },
    { id: 'deep', label: '深层', projects: forest(7, { p_backoff: { ago: 8, ...unread }, p_window: { ago: 1, ...running }, p_bridge: running }), current: { kind: 'project', id: 'p_board' } },
    { id: 'signal', label: '信号', projects: forest(3, signalBase), current: { kind: 'project', id: 'p_board' }, main: { status: { completionUnread: true } }, expand: { p_plugins: false } },
    { id: 'collapsed', label: '自动折叠', projects: forest(3, foldBase), current: { kind: 'project', id: 'p_board' } },
    { id: 'expanded', label: '手动展开', projects: forest(3, foldBase), current: { kind: 'project', id: 'p_board' }, expand: { p_connector: true } },
    { id: 'float-before', label: '上浮前', projects: forest(3, floatBase), current: { kind: 'main' } },
    { id: 'float-after', label: '上浮后', projects: forest(3, { ...floatBase, p_tunnel: { ago: 0, ...unread } }), current: { kind: 'main' } },
    { id: 'icons', label: '图标', projects: forest(0, { p_design: { ago: 2 }, p_garden: { ago: 3 }, p_docs: { ago: 4 }, p_desktop: { ago: 6 } }), current: { kind: 'main' } },
  ]
  /** fishball-ui's DSH targets (the sidebar's upper half), as core's strip frame names them. */
  const TARGETS = [
    { id: 't_local', name: '本机 DSH', state: 'connected', sessions: [{ id: 's_notes', title: '整理发布说明', state: 'running' }] },
    { id: 't_studio', name: '工作室 Mac mini', state: 'connected', sessions: [] },
    { id: 't_lab', name: '测试机', state: 'failed', sessions: [] },
  ]
  window.MOCK = Object.freeze({ NOW, MINUTE, MAIN, DRAWINGS, SCENES, TARGETS })
})()