import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const LIMITS = Object.freeze({
  activeTasks: 20,
  closedTasks: 5,
  noteLines: 8,
  fullStateCodePoints: 8000,
  memosCodePoints: 8000,
  briefCodePoints: 2500,
  briefsPerInjection: 4,
  spaceIndexCodePoints: 1600,
})

const CLOSED = new Set(['done', 'dropped'])
const ANCHOR = /^\s*【Space】\s*(.*)$/u

export function codePoints(text) {
  return Array.from(String(text ?? '')).length
}

export function clampCodePoints(text, max) {
  const points = Array.from(String(text ?? ''))
  if (points.length <= max) return points.join('')
  if (max <= 1) return points.slice(0, Math.max(0, max)).join('')
  return points.slice(0, max - 1).join('') + '…'
}

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function cleanScalar(value) {
  const text = value.trim()
  if (text.startsWith('"') && text.endsWith('"')) {
    try { return JSON.parse(text) } catch { return text.slice(1, -1) }
  }
  if (text.startsWith("'") && text.endsWith("'")) return text.slice(1, -1).replaceAll("''", "'")
  if (text === 'true') return true
  if (text === 'false') return false
  if (text === 'null' || text === '~') return null
  if (/^-?\d+$/.test(text)) return Number(text)
  return text
}

/** Small frontmatter reader for the flat scalar P0 brief format (no YAML package). */
export function parseFrontmatter(raw) {
  const normalized = String(raw ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  if (!normalized.startsWith('---\n')) return {}
  const end = normalized.indexOf('\n---', 4)
  if (end < 0) return {}
  const meta = {}
  for (const line of normalized.slice(4, end).split('\n')) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line)
    if (match !== null) meta[match[1]] = cleanScalar(match[2])
  }
  return meta
}

export function parseAnchorNote(note) {
  const result = {}
  for (const rawLine of String(note ?? '').split(/\r?\n/)) {
    let line = rawLine.trim()
    line = line.replace(/^[-*]\s+/, '')
    if (line === '') continue
    const match = /^([^:：]+?)\s*[:：]\s*(.*)$/.exec(line)
    if (match === null) continue
    let key = match[1].trim().replace(/`/g, '').toLowerCase().replace(/[\s-]+/g, '_')
    let value = match[2].trim()
    if (value.startsWith('`') && value.endsWith('`') && value.length >= 2) value = value.slice(1, -1)
    result[key] = value
  }
  return result
}

export function resolveRuntime(ctx, overrides = {}) {
  const env = process.env
  let profileHome
  try { profileHome = ctx?.get?.('profileContext')?.home } catch { /* optional host service */ }
  const home = overrides.home ?? env.DSH_FISHBALL_CONTINUITY_HOME ?? profileHome
    ?? path.join(os.homedir(), '.dsh', 'fishball', 'runtime', 'dsh-home')
  // Optional brief/ledger files are stored in an application-neutral data
  // directory. Deployments can point DSH_FISHBALL_CONTINUITY_OPS (or the
  // runtime override used by embedders/tests) at an existing directory.
  const opsDir = path.resolve(overrides.opsDir ?? env.DSH_FISHBALL_CONTINUITY_OPS ?? path.join(home, 'continuity'))
  const taskboardPath = path.resolve(overrides.taskboardPath ?? env.DSH_FISHBALL_CONTINUITY_TASKBOARD
    ?? path.join(home, 'storages', 'fishball_task_scopes_v4.json'))
  const briefDirs = overrides.briefDirs ?? [
    path.join(opsDir, 'Briefs'),
    path.join(opsDir, 'Brief'),
  ]
  const ledgerPaths = overrides.ledgerPaths ?? [
    path.join(opsDir, 'Decision', 'ledger.jsonl'),
    path.join(opsDir, 'Ledger', 'decisions.jsonl'),
  ]
  return Object.freeze({
    home,
    opsDir,
    taskboardPath,
    briefDirs: Object.freeze(briefDirs.map(dir => path.resolve(dir))),
    ledgerPaths: Object.freeze(ledgerPaths.map(file => path.resolve(file))),
    limits: Object.freeze({ ...LIMITS, ...(overrides.limits ?? {}) }),
    ledgerMode: overrides.ledgerMode ?? env.DSH_FISHBALL_CONTINUITY_LEDGER_MODE ?? 'read',
    appendLedgerPath: overrides.appendLedgerPath ?? env.DSH_FISHBALL_CONTINUITY_APPEND_LEDGER ?? null,
  })
}

export function readTaskboard(taskboardPath) {
  const parsed = JSON.parse(fs.readFileSync(taskboardPath, 'utf8'))
  const board = parsed?.global !== null && typeof parsed?.global === 'object' ? parsed.global : parsed
  if (board === null || typeof board !== 'object' || Array.isArray(board)) throw new Error('taskboard root is not an object')
  return {
    ...board,
    revision: Number.isFinite(board.revision) ? board.revision : null,
    projects: Array.isArray(board.projects) ? board.projects : [],
    tasks: Array.isArray(board.tasks) ? board.tasks : [],
    memos: Array.isArray(board.memos) ? board.memos : [],
    bindings: Array.isArray(board.bindings) ? board.bindings : [],
  }
}

export function emptyBoard() {
  return { revision: null, projects: [], tasks: [], memos: [], bindings: [] }
}

export function briefHints(raw) {
  const phase = /\*\*阶段\*\*[：:]\s*([^\n]+)/u.exec(raw)?.[1]
    ?? /^阶段[：:]\s*([^\n]+)/mu.exec(raw)?.[1]
  const candidate = /(?:build_id|候选(?:包|构建)?)[^\n`]{0,40}`([^`\n]+)`/u.exec(raw)?.[1]
    ?? /\*\*(?:有效基线|last-known-good)\*\*[：:]\s*([^\n]+)/u.exec(raw)?.[1]
  const tidy = value => clampCodePoints(String(value ?? '').replace(/\*\*/g, '').trim(), 160)
  return { phase: tidy(phase ?? '见简报'), candidate: tidy(candidate ?? '见简报') }
}

function isStrictlyInside(root, target) {
  const relative = path.relative(root, target)
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

function canonicalExistingPath(filePath) {
  try { return fs.realpathSync(filePath) }
  catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return path.resolve(filePath)
    throw error
  }
}

/**
 * A task-board note may name a brief relative to the continuity data root.
 * Absolute paths and lexical traversal never become brief references.
 */
function resolveExplicitBrief(opsDir, value) {
  if (typeof value !== 'string') return null
  const relative = value.trim()
  if (relative === '' || relative.includes('未建')) return null
  if (path.isAbsolute(relative)) {
    return { error: 'brief path must be relative to the continuity data directory' }
  }
  const absolute = path.resolve(opsDir, relative)
  if (!isStrictlyInside(path.resolve(opsDir), absolute)) {
    return { error: 'brief path escapes the continuity data directory' }
  }
  return { path: absolute }
}

export function readBriefFile(filePath, opsDir, allowedRoots = [opsDir]) {
  const absolute = path.resolve(opsDir, filePath)
  const realPath = fs.realpathSync(absolute)
  const allowed = allowedRoots.map(canonicalExistingPath)
  if (!allowed.some(root => isStrictlyInside(root, realPath))) {
    throw new Error('brief resolves outside the configured brief directories')
  }
  if (!fs.statSync(realPath).isFile()) throw new Error('brief is not a regular file')
  const rawBytes = fs.readFileSync(realPath)
  const raw = rawBytes.toString('utf8')
  const meta = parseFrontmatter(raw)
  const declared = Number(meta.revision)
  const revision = Number.isInteger(declared) && declared >= 1 ? declared : null
  const sections = (raw.match(/^##\s+\S/gmu) ?? []).length
  return {
    path: absolute,
    realPath,
    name: path.basename(absolute),
    raw,
    digest: sha256(rawBytes),
    meta,
    revision,
    sections,
    codePoints: codePoints(raw),
    valid: revision !== null && sections >= 7,
    ...briefHints(raw),
  }
}

function uniqueBriefs(paths, runtime, errors) {
  const map = new Map()
  for (const candidate of paths) {
    const absolute = path.resolve(runtime.opsDir, candidate)
    if (map.has(absolute)) continue
    try {
      const roots = [runtime.opsDir, ...runtime.briefDirs]
      map.set(absolute, readBriefFile(absolute, runtime.opsDir, roots))
    }
    catch (error) { errors.push(`brief ${absolute}: ${error.message}`) }
  }
  return [...map.values()]
}

function loadBriefPaths(runtime, anchors, errors) {
  const candidates = []
  for (const dir of runtime.briefDirs) {
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) candidates.push(path.join(dir, entry.name))
      }
    } catch (error) {
      if (error.code !== 'ENOENT') errors.push(`brief dir ${dir}: ${error.message}`)
    }
  }
  for (const anchor of anchors) {
    const explicit = anchor.note.brief ?? anchor.note.brief_path
    const resolved = resolveExplicitBrief(runtime.opsDir, explicit)
    if (resolved?.error) errors.push(`brief ${JSON.stringify(explicit)}: ${resolved.error}`)
    else if (resolved?.path) candidates.push(resolved.path)
  }
  return candidates
}

function readLedger(runtime, errors) {
  const records = []
  for (const ledgerPath of runtime.ledgerPaths) {
    let raw
    try { raw = fs.readFileSync(ledgerPath, 'utf8') }
    catch (error) {
      if (error.code !== 'ENOENT') errors.push(`ledger ${ledgerPath}: ${error.message}`)
      continue
    }
    for (const [index, line] of raw.split(/\r?\n/).entries()) {
      if (line.trim() === '') continue
      try {
        const record = JSON.parse(line)
        if (record !== null && typeof record === 'object' && !Array.isArray(record)) records.push({ ...record, _path: ledgerPath, _line: index + 1 })
      } catch (error) { errors.push(`ledger ${ledgerPath}:${index + 1}: ${error.message}`) }
    }
  }
  records.sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0))
  return { records, revision: records.reduce((max, row) => Math.max(max, Number.isInteger(row.seq) ? row.seq : 0), 0) }
}

/**
 * Synchronous, read-only projection used by prompt providers and by the
 * engine's data sections. Files are small; a fresh read avoids stale caches.
 */
export function loadOpsState(runtime) {
  const errors = []
  let board = emptyBoard()
  try { board = readTaskboard(runtime.taskboardPath) }
  catch (error) { errors.push(`taskboard: ${error.message}`) }
  const anchors = []
  for (const task of board.tasks) {
    const match = ANCHOR.exec(typeof task.title === 'string' ? task.title : '')
    if (match === null) continue
    anchors.push({ task, name: match[1].trim(), note: parseAnchorNote(task.note), active: !CLOSED.has(task.status) })
  }
  const briefs = uniqueBriefs(loadBriefPaths(runtime, anchors.filter(a => a.active), errors), runtime, errors)
  const briefByPath = new Map(briefs.map(brief => [brief.path, brief]))
  const projectById = new Map(board.projects.map(project => [project.id, project]))
  const open = board.tasks.filter(task => !CLOSED.has(task.status))
  const openProjectIds = new Set(open.map(task => task.project_id).filter(Boolean))
  // A Fishball "Space" may be a parent folder while its workers sit on a child
  // project. Ancestors of active projects are active; children/siblings are not
  // inferred.
  const activeProjectIds = new Set(openProjectIds)
  for (const id of [...openProjectIds]) {
    let project = projectById.get(id)
    const seen = new Set()
    while (project?.parent_project_id && !seen.has(project.parent_project_id)) {
      seen.add(project.parent_project_id)
      activeProjectIds.add(project.parent_project_id)
      project = projectById.get(project.parent_project_id)
    }
  }
  const matchedBriefs = new Set()
  const spaces = []
  for (const anchor of anchors) {
    if (!anchor.active) continue
    const explicit = anchor.note.brief ?? anchor.note.brief_path
    const explicitPath = resolveExplicitBrief(runtime.opsDir, explicit)?.path
    const explicitBrief = explicitPath ? briefByPath.get(explicitPath) : undefined
    const project = projectById.get(anchor.task.project_id)
    const brief = explicitBrief
      ?? briefs.find(item => item.meta.anchor_task === anchor.task.id)
      ?? briefs.find(item => item.meta.space_id === anchor.task.project_id)
      ?? briefs.find(item => item.meta.project === project?.id || item.meta.project === project?.name)
    if (brief) matchedBriefs.add(brief.path)
    const noteRev = Number.parseInt(anchor.note.brief_rev, 10)
    spaces.push({
      key: brief?.meta.space_id ?? anchor.task.project_id ?? anchor.task.id,
      name: anchor.note.space || brief?.meta.title || anchor.name || anchor.task.title,
      briefRev: brief?.revision ?? (Number.isInteger(noteRev) ? noteRev : null),
      phase: anchor.note.phase ?? brief?.phase ?? '见简报',
      candidate: anchor.note.candidate ?? brief?.candidate ?? '见简报',
      briefPath: brief?.path ?? '（未建）',
      contextGap: anchor.note.context_gap ?? '',
      anchorId: anchor.task.id,
      revision: anchor.task.version ?? anchor.task.revision ?? null,
      brief,
    })
  }
  for (const brief of briefs) {
    if (matchedBriefs.has(brief.path)) continue
    const active = activeProjectIds.has(brief.meta.space_id)
      || activeProjectIds.has(brief.meta.project)
      || [...activeProjectIds].some(id => projectById.get(id)?.name === brief.meta.project)
    if (!active) continue
    spaces.push({
      key: brief.meta.space_id ?? brief.meta.project ?? brief.path,
      name: brief.meta.title || brief.meta.project || brief.name.replace(/\.md$/i, ''),
      briefRev: brief.revision,
      phase: brief.phase,
      candidate: brief.candidate,
      briefPath: brief.path,
      contextGap: anchorForBrief(anchors, brief)?.note.context_gap ?? '',
      anchorId: anchorForBrief(anchors, brief)?.task.id ?? null,
      revision: anchorForBrief(anchors, brief)?.task.version ?? null,
      brief,
    })
  }
  return { board, anchors, briefs, spaces, ledger: readLedger(runtime, errors), errors, runtime }
}

function anchorForBrief(anchors, brief) {
  return anchors.find(anchor => (anchor.note.brief ?? anchor.note.brief_path) === brief.path
    || anchor.task.id === brief.meta.anchor_task
    || anchor.task.project_id === brief.meta.space_id)
}

export function activeBriefSnapshots(state) {
  const seen = new Set()
  const snapshots = []
  for (const space of state.spaces) {
    const brief = space.brief
    if (!brief || !brief.valid || seen.has(brief.path)) continue
    seen.add(brief.path)
    snapshots.push({ path: brief.realPath ?? brief.path, revision: brief.revision, digest: brief.digest })
  }
  return snapshots
}

export function refreshBriefSnapshot(snapshot) {
  const filePath = typeof snapshot === 'string' ? snapshot : snapshot.path
  const rawBytes = fs.readFileSync(fs.realpathSync(filePath))
  const meta = parseFrontmatter(rawBytes.toString('utf8'))
  const declared = Number(meta.revision)
  return { revision: Number.isInteger(declared) && declared >= 1 ? declared : null, digest: sha256(rawBytes) }
}

export function isUnlockedBlocked(task) {
  if (task.status !== 'blocked') return false
  const block = task.block
  return block === undefined || block === null || block.unlockedAt != null || block.resolution != null || task.unlockedAt != null
}

export function activeTaskForContinuity(task) {
  if (CLOSED.has(task.status)) return false
  if (ANCHOR.test(typeof task.title === 'string' ? task.title : '')) return false
  if (task.status === 'in_progress' || task.status === 'awaiting_review' || task.status === 'watching') return true
  return isUnlockedBlocked(task)
}
