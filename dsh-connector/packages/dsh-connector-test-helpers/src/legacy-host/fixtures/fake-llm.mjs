/**
 * Scripted fake model (no network). Conversation requests are recorded and
 * answered from per-session queues; an empty queue answers plain text.
 * Auxiliary calls (session titles, compaction) are answered without touching
 * the queues so they cannot steal a scripted answer.
 */
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { FAKE, FAKE_MODELS, FAKE_WINDOW, REQUEST_PLACEHOLDER, RUNTIME } from '../constants.mjs'
import { createFakeLlmRow } from '../../dsh/fake-llm-row.mjs'

const { LlmAdapter } = await import(pathToFileURL(path.join(RUNTIME, '@deepseek-ai/dsh-llm/lib/index.js')).href)

export const { model, chunksFor, name, inject, apply } = createFakeLlmRow({ LlmAdapter, FAKE, FAKE_MODELS, FAKE_WINDOW, REQUEST_PLACEHOLDER })
