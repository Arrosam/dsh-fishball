/**
 * The scripted model row the connector world's DSH loads (connector-world/worker.mjs). The model itself
 * is dsh-test-support's `./fake-llm`, the one implementation both sides share (see its module comment
 * for `model`, the script steps and the answer order); this module binds it to DSH's `LlmAdapter` from
 * the runtime the worker names in RUNTIME_ENV and exports the row DSH loads by file.
 */
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { fakeLlmRow } from 'dsh-test-support/fake-llm'
import { RUNTIME_ENV } from './fake-llm-constants.mjs'

export { chunksFor, model } from 'dsh-test-support/fake-llm'

/** The DSH runtime (node_modules) of the process that loads this row: set by the connector world's worker. */
const RUNTIME = process.env[RUNTIME_ENV]
if (!RUNTIME) throw new Error(RUNTIME_ENV + ' is not set: the fake model row runs inside a connector-world worker')
const { LlmAdapter } = await import(pathToFileURL(path.join(RUNTIME, '@deepseek-ai/dsh-llm/lib/index.js')).href)

export const { FakeAdapter, name, inject, apply } = fakeLlmRow(LlmAdapter)
