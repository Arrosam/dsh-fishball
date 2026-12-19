// Shared fixtures and fakes for the Watch slice A black-box tests.
// Expected behavior is derived from docs/design/watch-redesign/README.md, HOST-SPIKE.md, CONTRACT.md
// and the shared contract modules under src/watch/ (never from slice A implementation files).
import assert from 'node:assert/strict'
import { v4World, answer } from '../v4-support.mjs'
import { createWatchCoordinator } from '../../src/watch/coordinator.js'
import { bindWatchRuntime } from '../../src/watch/service.js'

/** Fixed clock matching v4World's START (2026-12-24T00:00:00Z = 2026-12-24 13:00 Pacific/Auckland). */
export const NOW = Date.parse('2026-12-24T00:00:00Z')
export const LOCAL_TODAY = '2026-12-24'
export const SCHEDULED_AT = '2026-12-24T20:00:00.000Z'
export const DEFAULT_SOURCES = Object.freeze(['gmail:personal'])

/**
 * Live Gmail tool input schemas pinned by the source manifest (generated from the cached
 * mcp-email-server 1.17.0 source). Coordinator tests supply these through DSH's mcpManager/tools
 * services so source health is evaluated through the real live-inventory path.
 */
export const GMAIL_LIVE_TOOL_SCHEMAS = Object.freeze(
  {
    "list_available_accounts": {
      "properties": {},
      "title": "list_available_accountsArguments",
      "type": "object"
    },
    "list_email_tags": {
      "properties": {
        "account_name": {
          "description": "The name of the email account.",
          "maxLength": 256,
          "title": "Account Name",
          "type": "string"
        }
      },
      "required": [
        "account_name"
      ],
      "title": "list_email_tagsArguments",
      "type": "object"
    },
    "list_emails_metadata": {
      "properties": {
        "account_name": {
          "description": "The name of the email account.",
          "maxLength": 256,
          "title": "Account Name",
          "type": "string"
        },
        "page": {
          "default": 1,
          "description": "The page number to retrieve (starting from 1).",
          "minimum": 1,
          "title": "Page",
          "type": "integer"
        },
        "page_size": {
          "default": 10,
          "description": "The number of emails to retrieve per page.",
          "maximum": 100,
          "minimum": 1,
          "title": "Page Size",
          "type": "integer"
        },
        "before": {
          "anyOf": [
            {
              "format": "date-time",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "Filter to messages whose provider INTERNALDATE is earlier than this timezone-aware datetime (exclusive); any UTC offset is accepted and normalized to UTC.",
          "title": "Before"
        },
        "since": {
          "anyOf": [
            {
              "format": "date-time",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "Filter to messages whose provider INTERNALDATE is equal to or later than this timezone-aware datetime (inclusive); any UTC offset is accepted and normalized to UTC.",
          "title": "Since"
        },
        "subject": {
          "anyOf": [
            {
              "maxLength": 65536,
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "Filter emails by subject.",
          "title": "Subject"
        },
        "from_address": {
          "anyOf": [
            {
              "maxLength": 1024,
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "Filter emails by sender address.",
          "title": "From Address"
        },
        "to_address": {
          "anyOf": [
            {
              "maxLength": 1024,
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "Filter emails by recipient address.",
          "title": "To Address"
        },
        "order": {
          "default": "desc",
          "description": "Sort matching emails by provider INTERNALDATE: oldest first (`asc`) or newest first (`desc`).",
          "enum": [
            "asc",
            "desc"
          ],
          "title": "Order",
          "type": "string"
        },
        "mailbox": {
          "default": "INBOX",
          "description": "The mailbox to search.",
          "maxLength": 1024,
          "title": "Mailbox",
          "type": "string"
        },
        "seen": {
          "anyOf": [
            {
              "type": "boolean"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "Filter by read status: True=read, False=unread, None=all.",
          "title": "Seen"
        },
        "flagged": {
          "anyOf": [
            {
              "type": "boolean"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "Filter by flagged/starred status: True=flagged, False=unflagged, None=all.",
          "title": "Flagged"
        },
        "answered": {
          "anyOf": [
            {
              "type": "boolean"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "Filter by replied status: True=replied, False=not replied, None=all.",
          "title": "Answered"
        },
        "body": {
          "anyOf": [
            {
              "maxLength": 65536,
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "Search for text in the email body (IMAP BODY).",
          "title": "Body"
        },
        "text": {
          "anyOf": [
            {
              "maxLength": 65536,
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "Search for text in the entire message — headers and body (IMAP TEXT).",
          "title": "Text"
        },
        "has_attachment": {
          "anyOf": [
            {
              "type": "boolean"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "Filter by attachment presence: True=has attachment, False=none, None=all (multipart/mixed heuristic; may miss inline images or yield false positives).",
          "title": "Has Attachment"
        },
        "semantic_tags": {
          "anyOf": [
            {
              "items": {
                "maxLength": 128,
                "type": "string"
              },
              "maxItems": 100,
              "type": "array"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "Configured semantic tag names to match.",
          "title": "Semantic Tags"
        },
        "tag_match": {
          "default": "all",
          "description": "Require all requested tags or at least any one requested tag.",
          "enum": [
            "all",
            "any"
          ],
          "title": "Tag Match",
          "type": "string"
        }
      },
      "required": [
        "account_name"
      ],
      "title": "list_emails_metadataArguments",
      "type": "object"
    },
    "get_emails_content": {
      "properties": {
        "account_name": {
          "description": "The name of the email account.",
          "maxLength": 256,
          "title": "Account Name",
          "type": "string"
        },
        "email_ids": {
          "description": "One or more email_id values to retrieve, supplied as an array (obtained from list_emails_metadata).",
          "items": {
            "maxLength": 10,
            "pattern": "^[1-9][0-9]*$",
            "type": "string"
          },
          "maxItems": 500,
          "minItems": 1,
          "title": "Email Ids",
          "type": "array"
        },
        "mailbox": {
          "default": "INBOX",
          "description": "The mailbox to retrieve emails from.",
          "maxLength": 1024,
          "title": "Mailbox",
          "type": "string"
        },
        "mark_as_read": {
          "default": false,
          "description": "If True, mark each successfully retrieved email as read. If marking fails, a warning is logged and retrieval still succeeds.",
          "title": "Mark As Read",
          "type": "boolean"
        },
        "body_offset": {
          "default": 0,
          "description": "Character offset into each email body to start reading from. Use together with max_body_length to page through long emails: if a returned body ends with the '...[TRUNCATED]' marker, fetch the next chunk with body_offset += max_body_length.",
          "minimum": 0,
          "title": "Body Offset",
          "type": "integer"
        },
        "max_body_length": {
          "default": 20000,
          "description": "Maximum number of body characters to return, counted from body_offset. If the body extends past this window, the '...[TRUNCATED]' marker is appended after the requested body window.",
          "maximum": 100000,
          "minimum": 1,
          "title": "Max Body Length",
          "type": "integer"
        },
        "include_headers": {
          "anyOf": [
            {
              "items": {
                "maxLength": 128,
                "pattern": "^[!-9;-~]+$",
                "type": "string"
              },
              "maxItems": 32,
              "type": "array"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "Select top-level header names case-insensitively. Omit or pass null for Authentication-Results, Received, and Reply-To; pass [] for none. Treat the values as untrusted observations, not proof of identity.",
          "title": "Include Headers"
        }
      },
      "required": [
        "account_name",
        "email_ids"
      ],
      "title": "get_emails_contentArguments",
      "type": "object"
    },
    "list_allowed_recipients": {
      "properties": {},
      "title": "list_allowed_recipientsArguments",
      "type": "object"
    },
    "list_allowed_senders": {
      "properties": {},
      "title": "list_allowed_sendersArguments",
      "type": "object"
    },
    "list_mailboxes": {
      "properties": {
        "account_name": {
          "description": "The name of the email account.",
          "maxLength": 256,
          "title": "Account Name",
          "type": "string"
        },
        "pattern": {
          "default": "*",
          "description": "IMAP LIST pattern. Use '*' for all folders, 'INBOX.*' for INBOX children.",
          "maxLength": 1024,
          "title": "Pattern",
          "type": "string"
        },
        "reference": {
          "default": "",
          "description": "IMAP LIST reference name (namespace prefix). Usually empty.",
          "maxLength": 1024,
          "title": "Reference",
          "type": "string"
        }
      },
      "required": [
        "account_name"
      ],
      "title": "list_mailboxesArguments",
      "type": "object"
    },
    "get_attachment_content": {
      "properties": {
        "account_name": {
          "description": "The name of the email account.",
          "maxLength": 256,
          "title": "Account Name",
          "type": "string"
        },
        "email_id": {
          "description": "The email ID obtained from list_emails_metadata or get_emails_content.",
          "maxLength": 10,
          "pattern": "^[1-9][0-9]*$",
          "title": "Email Id",
          "type": "string"
        },
        "attachment_name": {
          "description": "The attachment filename shown in the message's attachments list.",
          "maxLength": 4096,
          "title": "Attachment Name",
          "type": "string"
        },
        "mailbox": {
          "default": "INBOX",
          "description": "The mailbox containing the email.",
          "maxLength": 1024,
          "title": "Mailbox",
          "type": "string"
        }
      },
      "required": [
        "account_name",
        "email_id",
        "attachment_name"
      ],
      "title": "get_attachment_contentArguments",
      "type": "object"
    }
  },
)

export const GMAIL_LIVE_PUBLIC_TOOL_NAMES = Object.freeze(Object.keys(GMAIL_LIVE_TOOL_SCHEMAS).map((raw) => 'mcp__gmail-imap__' + raw))

/** Build live tool definitions (name + input schema) for the connected Gmail source. */
export function gmailLiveToolDefinitions({ omit = [], drift = [] } = {}) {
  const skipped = new Set(omit)
  const drifted = new Set(drift)
  return Object.entries(GMAIL_LIVE_TOOL_SCHEMAS)
    .filter(([raw]) => !skipped.has(raw))
    .map(([raw, parameters]) => ({
      name: 'mcp__gmail-imap__' + raw,
      parameters: drifted.has(raw)
        ? { ...clone(parameters), type: 'object', drifted: true }
        : clone(parameters),
    }))
}

/** Connected-state MCP manager stub for the coordinator live source inventory. */
export function liveMcpManager({ connected = true, serverName = 'gmail-imap' } = {}) {
  return {
    list: () => [{ name: serverName, status: { state: connected ? 'connected' : 'disconnected' } }],
  }
}

export const clone = (value) => (value === undefined ? undefined : structuredClone(value))

/** Valid schema:2 Watch input with optional overrides. */
export function makeWatchInput(overrides = {}) {
  return {
    schema: 2,
    schedule: clone(overrides.schedule ?? {
      frequency: { everyMinutes: 60 },
      window: { start: '09:00', end: '21:00' },
      timeZone: 'Pacific/Auckland',
    }),
    waitFor: overrides.waitFor ?? 'A reply from Mia about the venue',
    lookIn: clone(overrides.lookIn ?? {
      sources: [...DEFAULT_SOURCES],
      guidance: 'Search mail by Mia Chen and by venue/offsite topics',
    }),
    replyCriteria: overrides.replyCriteria ?? 'A message from Mia or someone replying on her behalf',
    stop: clone(overrides.stop ?? { whenReplyReceived: true }),
  }
}

export function refusalOf(fn) {
  return answer(fn)
}

/** One coordinator over v4World's real memory store/service, a fake DSH schedule and an injected clock. */
export async function coordinatorHarness(t, opts = {}) {
  const world = await v4World(t, opts.doc === undefined ? {} : { doc: clone(opts.doc) })
  const calls = []
  const records = new Map()
  const delivered = []
  let createCount = 0
  let editCount = 0
  let enqueueAttempts = 0
  let clock = opts.now ?? NOW
  const now = () => (typeof clock === 'function' ? clock() : clock)
  const pushCall = (method, args) => calls.push({ method, args: clone(args) })

  const schedule = {
    async create(...args) {
      pushCall('create', args)
      if (opts.createFail) throw Object.assign(new Error('schedule create failed'), { code: opts.createErrorCode ?? 'unavailable' })
      const request = args[0] ?? {}
      const id = 'schedule-' + (++createCount)
      const record = {
        id, kind: 'rrule', title: request.title, prompt: request.prompt, rrule: request.timing?.rrule,
        scheduledAt: SCHEDULED_AT, updatedAt: 'u1', status: 'active',
        target: clone(request.target), createdAt: '2026-12-24T00:00:00.000Z',
      }
      records.set(id, record)
      return clone(record)
    },
    async catalog(...args) {
      pushCall('catalog', args)
      if (opts.catalogFail) throw new Error('catalog unavailable')
      if (typeof opts.catalog === 'function') return clone(await opts.catalog([...records.values()].map(clone)))
      return [...records.values()].map(clone)
    },
    async view(...args) {
      pushCall('view', args)
      if (opts.viewFail) throw new Error('view unavailable')
      const id = args[0]?.id ?? args[0]
      const record = records.get(id)
      if (typeof opts.view === 'function') return clone(await opts.view(record ? clone(record) : null, args))
      // Real DSH schedule.view returns a non-mutating miss object, never null.
      return record ? clone(record) : { id, code: 'schedule_not_found' }
    },
    async edit(...args) {
      pushCall('edit', args)
      editCount += 1
      const request = args[0] ?? {}
      if (opts.editFailAt?.(editCount, request) || opts.editFail) {
        throw Object.assign(new Error('schedule conflict'), { code: opts.editErrorCode ?? 'schedule_conflict' })
      }
      const record = records.get(request.id)
      if (!record) return { id: request.id, code: 'schedule_not_found' }
      // Real DSH edit enforces expectedUpdatedAt and returns schedule_conflict without writing.
      if (request.expectedUpdatedAt !== undefined && request.expectedUpdatedAt !== (record.updatedAt ?? null)) {
        return { id: request.id, code: 'schedule_conflict' }
      }
      if (request.action === 'delete') {
        records.delete(request.id)
        return { id: request.id, deleted: true }
      }
      const patch = request.patch ?? {}
      const next = { ...record, ...clone(patch), updatedAt: 'u' + (editCount + 1) }
      if (patch.timing) next.rrule = patch.timing.rrule
      if (patch.active === false) next.status = 'paused'
      if (patch.active === true) next.status = 'active'
      // DSH revisedTask: changing timing on an ended task reactivates it.
      if (patch.timing !== undefined && record.status === 'ended') next.status = 'active'
      records.set(record.id, next)
      return clone(next)
    },
    async history(...args) {
      pushCall('history', args)
      if (opts.historyFail) throw new Error('history unavailable')
      if (typeof opts.history === 'function') return clone(await opts.history(args[0], records))
      if (harness.historyState !== null) return clone(harness.historyState)
      const id = args[0]?.id ?? args[0]
      return records.has(id) ? { records: [] } : { id, code: 'schedule_not_found' }
    },
  }

  const agentPresets = {
    async resolve(name) {
      pushCall('resolve', [name])
      if (opts.presetMissing) throw Object.assign(new Error('agent preset not found'), { code: 'agent-preset/not-found' })
      return { id: name }
    },
  }

  const listeners = {}
  const ctx = {
    get(key) {
      if (key === 'schedule') return schedule
      if (key === 'agentPresets') return agentPresets
      if (key === 'workingDirectory') return '/tmp/fishball-watch-cwd'
      if (key === 'mcpManager') return opts.mcpManager === undefined ? liveMcpManager({ connected: true }) : opts.mcpManager
      if (key === 'tools') return opts.tools === undefined ? { getAll: () => gmailLiveToolDefinitions() } : opts.tools
      return undefined
    },
    on(event, fn) { listeners[event] = fn; return () => { delete listeners[event] } },
  }

  const recordDelivery = (channel, projectId, events, taskId = null) => {
    const list = Array.isArray(events) ? events : [events]
    for (const event of list) delivered.push({ channel, projectId, taskId, event: clone(event) })
  }
  const manager = {
    async enqueueWake(events) {
      enqueueAttempts += 1
      if (opts.enqueueFailAt?.(enqueueAttempts)) throw new Error('queue unavailable')
      recordDelivery('main', null, events)
    },
  }
  const enqueueForProject = opts.noProject ? undefined : async (projectId, events, taskId) => {
    enqueueAttempts += 1
    if (opts.enqueueFailAt?.(enqueueAttempts)) throw new Error('queue unavailable')
    recordDelivery('project', projectId, events, taskId)
  }

  const coordinator = createWatchCoordinator({
    ctx, store: world.store, service: world.service, manager,
    ...(enqueueForProject ? { enqueueForProject } : {}),
    now, newId: world.newId,
    logger: { warn() {}, info() {}, error() {}, debug() {} },
    sweepMs: 0, receiptAttempts: 1, receiptDelayMs: 0, receiptWaitMs: 0,
    ...(opts.coordinatorOptions ?? {}),
  })
  bindWatchRuntime(world.service, coordinator)

  const harness = {
    ...world,
    coordinator, schedule, agentPresets, calls, records, delivered, manager, ctx, listeners,
    now, historyState: null,
    setClock(value) { clock = value },
    setHistory(value) { harness.historyState = clone(value) },
    setRecord(id, patch) { records.set(id, { ...records.get(id), ...clone(patch) }) },
    clearCalls() { calls.length = 0 },
    callsOf(method) { return calls.filter((call) => call.method === method).map((call) => call.args) },
    task(id) { return world.store.read().tasks.find((task) => task.id === id) },
    watch(id) { return harness.task(id)?.watch },
    async addWatch(input = makeWatchInput(), extra = {}) {
      const task = {
        title: extra.title ?? 'Reply from Mia about the venue', kind: 'watching', status: 'watching',
        ...(extra.note === undefined ? {} : { note: extra.note }),
        watch: clone(input),
      }
      return answer(() => world.service.add({
        ...(extra.project === undefined ? {} : { project: extra.project }),
        tasks: [task],
      }))
    },
    async addWork(title, extra = {}) {
      const out = await answer(() => world.service.add({
        ...(extra.project === undefined ? {} : { project: extra.project }),
        tasks: [{ title, status: 'in_progress', goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background' }],
      }))
      assert.equal(out.ok, true, 'precondition add work task: ' + JSON.stringify(out))
      return out.created[0].id
    },
    async update(args) { return answer(() => world.service.update(clone(args))) },
    async pause(id) { return answer(() => world.service.watchPause({ id })) },
    async resume(id) { return answer(() => world.service.watchResume({ id })) },
    async convert(args) { return answer(() => world.service.watchConvert(clone(args))) },
    async seedProject(projectId = 'p_other', name = 'Other Project') {
      await world.store.change((doc) => ({
        doc: { ...doc, projects: [...doc.projects.filter((p) => p.id !== projectId), { id: projectId, name, parent_project_id: null }] },
      }))
    },
    async seedDocChange(fn) { return world.store.change((doc) => ({ doc: fn(doc) })) },
  }
  return harness
}

/** Create an active scheduled Watch and return helpers to finish occurrences with matching history receipts. */
export async function activeWatch(harness, { input = makeWatchInput(), extra = {}, occurrenceAt = SCHEDULED_AT, messageId = 'msg-1', sessionId = 'sess-1' } = {}) {
  const out = await harness.addWatch(input, extra)
  assert.equal(out.ok, true, 'precondition add Watch: ' + JSON.stringify(out))
  const taskId = out.created[0].id
  const task = harness.task(taskId)
  assert.equal(task.watch?.lifecycle?.state, 'active', 'precondition active watch: ' + JSON.stringify(harness.watch(taskId)))
  const scheduleId = task.watch.hostSchedule.scheduleId
  const receipt = {
    scheduledAt: occurrenceAt, deliveredAt: '2026-12-24T20:00:05.000Z', messageId, targetSessionId: sessionId,
  }
  harness.setHistory({ records: [receipt] })
  const request = (result, overrides = {}) => {
    const occurrence = overrides.occurrenceAt ?? occurrenceAt
    const sid = overrides.scheduleId ?? scheduleId
    const msg = overrides.messageId ?? messageId
    const sess = overrides.sessionId ?? sessionId
    return {
      identity: { scheduleId: sid, occurrenceAt: occurrence, key: JSON.stringify([sid, occurrence]) },
      sessionId: sess, messageId: msg, result: clone(result),
    }
  }
  return { taskId, watchId: task.watch.id, scheduleId, occurrenceAt, receipt, request }
}

export const FOUND_REPLY = Object.freeze({
  source: 'gmail:personal',
  conversation: 'Subject: Re: Offsite venue options',
  sender: 'Mia Chen <mia@example.com>',
  receivedAt: '2026-12-24T08:12:00Z',
  excerpt: 'The Harbour Room is available; I have placed a hold.',
  evidence: 'message-id:<venue-1@example.com>',
})

export function foundResult(overrides = {}, extra = {}) {
  return { status: 'found', coverage: [...DEFAULT_SOURCES], ...clone(extra), reply: { ...FOUND_REPLY, ...clone(overrides) } }
}

export async function seedLegacyDoc(harnessSeed) {
  const doc = clone(harnessSeed)
  return doc
}
