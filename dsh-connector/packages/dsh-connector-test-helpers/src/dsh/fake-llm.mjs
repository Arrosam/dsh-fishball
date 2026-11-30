/**
 * Scripted fake model (no network), loaded as a DSH row by the live world (dsh/live-world.mjs). Conversation requests are recorded and
 * answered from per-session queues; an empty queue answers plain text.
 * Auxiliary calls (session titles, compaction) are answered without touching
 * the queues so they cannot steal a scripted answer.
 */
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { FAKE, FAKE_MODELS, FAKE_WINDOW, REQUEST_PLACEHOLDER, RUNTIME_ENV } from './fake-llm-constants.mjs'
import { createFakeLlmRow } from './fake-llm-row.mjs'

/** The DSH runtime (node_modules) of the process that loads this row: set by the live world's worker. */
const RUNTIME = process.env[RUNTIME_ENV]
if (!RUNTIME) throw new Error(RUNTIME_ENV + ' is not set: the fake model row runs inside a live-world worker')
const { LlmAdapter } = await import(pathToFileURL(path.join(RUNTIME, '@deepseek-ai/dsh-llm/lib/index.js')).href)

export const { model, chunksFor, name, inject, apply } = createFakeLlmRow({ LlmAdapter, FAKE, FAKE_MODELS, FAKE_WINDOW, REQUEST_PLACEHOLDER })
