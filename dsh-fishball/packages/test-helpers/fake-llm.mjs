/**
 * The scripted model row DSH loads (`{id: FAKE_LLM.row, name: FAKE_LLM_MODULE}`, ./dsh-world does). The
 * model itself is dsh-test-support's `./fake-llm`, the one implementation both sides share (see its
 * module comment for `model`, the script steps and the answer order); this module binds it to DSH's
 * `LlmAdapter` from the runtime ./runtime names (FBTEST_DSH_RUNTIME, else the current DSH) and exports
 * the row DSH loads by file.
 */
import { fakeLlmRow } from 'dsh-test-support/fake-llm'
import { importRuntime } from './runtime.mjs'

export { FAKE, FAKE_LLM, FAKE_LLM_ENV, FAKE_MODELS, FAKE_WINDOW, REQUEST_PLACEHOLDER, chunksFor, model } from 'dsh-test-support/fake-llm'

const { LlmAdapter } = await importRuntime('dsh-llm')

/** This module's file: the row `name` that makes DSH load it. */
export const FAKE_LLM_MODULE = import.meta.filename

export const { FakeAdapter, name, inject, apply } = fakeLlmRow(LlmAdapter)
