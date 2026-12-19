/**
 * First-run onboarding state and persistence for the hosted Fishball instance.
 *
 * Trigger & completion rule:
 * - A marker file (`<home>/fishball/runtime/onboarding.json`) tracks onboarding progress inside
 *   the runtime tree so `uninstall.js` removes it along with the runtime tree:
 *   - `in_progress`: onboarding has started; kept on disk once onboarding enters step 1 or writes
 *     the child DSH default model so host reloads, child restarts, or full DSH restarts mid-wizard never
 *     reclassify the instance as `preconfigured`.
 *   - `completed` | `skipped` | `preconfigured`: onboarding finished and does not auto-open again.
 * - While the marker is absent (`absent`), `state()` inspects the ready child over `child-model`:
 *   - if the child DSH default model was explicitly configured AND onboarding has not already started, the
 *     child is treated as preconfigured: `preconfigured` is persisted and `needed` is `false`;
 *   - if only the base default is present, `in_progress` is persisted and `needed` stays `true`
 *     across reloads/restarts even after Step 1 writes the default model, until `complete()`
 *     explicitly finishes or skips the wizard.
 * - While the child is not yet ready (or DSH's default-model row is still warming up),
 *   `needed` is `null` so the client knows to wait rather than wrongly skipping or showing onboarding.
 * - A generation counter and serialized marker queue prevent `state()` or `selectModel()` from
 *   overwriting a concurrent `complete()`.
 */
import path from 'node:path'
import { CHILD_MODEL, ONBOARDING, REFUSAL } from '../native-runtime/constants.js'
import { exists, jsonPrivate, writePrivate } from '../native-runtime/files.js'
import { normalizeModelSelection } from '../native-runtime/child-model.js'

/**
 * @param deps
 * @param deps.childModel - `() => ({read(), set(selection)}) | undefined`, the live `child-model` client
 * @param deps.root - `(create?: boolean) => string | undefined | Promise<string | undefined>`,
 *   resolves the proven runtime directory (`<home>/fishball/runtime`); when `create` is true, may
 *   create the directory safely if absent.
 * @param [deps.warn] - `(format, code) => void`, optional logger
 */
export function createOnboarding({ childModel, root, warn = () => {} }) {
  /** Keeps the multi-step wizard alive after Step 1 saves the model until `complete()` is called. */
  let inProgress = false
  /** Monotonic counter bumped on `complete()` to reject stale in-flight `state()` / `selectModel()` marker writes. */
  let completionGen = 0
  /** Serializes marker reads/writes so concurrent `state`, `selectModel`, and `complete` never race on disk. */
  let markerOp = Promise.resolve()

  function runMarkerOp(task) {
    const next = markerOp.then(task, task)
    markerOp = next.catch(() => {})
    return next
  }

  async function markerPath(create = false) {
    const dir = await Promise.resolve(root(create))
    return typeof dir === 'string' && dir !== '' ? path.join(dir, ONBOARDING.file) : undefined
  }

  async function readMarker() {
    let file
    try {
      file = await markerPath(false)
      if (file === undefined || !await exists(file)) return ONBOARDING.markerState.absent
    } catch {
      return ONBOARDING.markerState.absent
    }
    try {
      const data = await jsonPrivate(file)
      return data?.outcome === ONBOARDING.outcome.inProgress
        ? ONBOARDING.markerState.inProgress
        : ONBOARDING.markerState.done
    } catch {
      // Any existing non-JSON or unreadable marker file is treated conservatively as finished.
      return ONBOARDING.markerState.done
    }
  }

  async function writeMarker(outcome, timestampField = ONBOARDING.timestamp.completed) {
    const file = await markerPath(true)
    if (file === undefined) throw Object.assign(new Error(REFUSAL.failed), { code: REFUSAL.failed })
    await writePrivate(file, {
      format: ONBOARDING.format,
      outcome,
      [timestampField]: new Date().toISOString(),
    })
  }

  function writeInProgress(gen) {
    return runMarkerOp(async () => {
      if (gen !== completionGen) return
      if (await readMarker() !== ONBOARDING.markerState.absent) return
      await writeMarker(ONBOARDING.outcome.inProgress, ONBOARDING.timestamp.started)
    })
  }

  async function completedSince(gen) {
    if (gen !== completionGen) return true
    return await readMarker() === ONBOARDING.markerState.done || gen !== completionGen
  }

  return Object.freeze({
    /**
     * Reads onboarding status plus (when needed and child is ready) the child's current model
     * selection and model catalog.
     */
    async state() {
      const gen = completionGen
      const marker = await readMarker()
      const client = childModel()
      if (marker === ONBOARDING.markerState.done) {
        inProgress = false
        return { ok: true, completed: true, needed: false, childReady: client !== undefined, model: null, catalog: null }
      }
      if (marker === ONBOARDING.markerState.inProgress) inProgress = true
      if (client === undefined) {
        return { ok: true, completed: false, needed: null, childReady: false, model: null, catalog: null }
      }
      let snapshot
      try {
        snapshot = await client.read()
      } catch {
        return { ok: true, completed: false, needed: null, childReady: false, model: null, catalog: null }
      }
      // If `complete()` ran while `client.read()` was in flight, do not re-arm `inProgress`.
      if (await completedSince(gen)) {
        inProgress = false
        return { ok: true, completed: true, needed: false, childReady: true, model: snapshot.model, catalog: snapshot.catalog }
      }
      if (!snapshot.namespacePresent) {
        return { ok: true, completed: false, needed: null, childReady: false, model: null, catalog: snapshot.catalog }
      }
      if (snapshot.model !== null && !inProgress) {
        try {
          await runMarkerOp(async () => {
            if (gen !== completionGen || await readMarker() !== ONBOARDING.markerState.absent) return
            await writeMarker(ONBOARDING.outcome.preconfigured, ONBOARDING.timestamp.completed)
          })
        } catch (error) { warn(ONBOARDING.writeFailedLog, error?.code ?? REFUSAL.failed) }
        if (await completedSince(gen)) {
          inProgress = false
          return { ok: true, completed: true, needed: false, childReady: true, model: snapshot.model, catalog: snapshot.catalog }
        }
        if (await readMarker() !== ONBOARDING.markerState.inProgress) {
          return { ok: true, completed: true, needed: false, childReady: true, model: snapshot.model, catalog: snapshot.catalog }
        }
        inProgress = true
      }
      if (marker === ONBOARDING.markerState.absent) {
        try { await writeInProgress(gen) } catch (error) { warn(ONBOARDING.writeFailedLog, error?.code ?? REFUSAL.failed) }
      }
      if (await completedSince(gen)) {
        inProgress = false
        return { ok: true, completed: true, needed: false, childReady: true, model: snapshot.model, catalog: snapshot.catalog }
      }
      inProgress = true
      return { ok: true, completed: false, needed: true, childReady: true, model: snapshot.model, catalog: snapshot.catalog }
    },

    /** Saves `{provider, model, reasoningEffort?}` as the child DSH's default model through `agentDefaultModel`. */
    async selectModel(selection) {
      const gen = completionGen
      const normalized = normalizeModelSelection(selection)
      if (normalized === null) return { ok: false, code: CHILD_MODEL.code.invalidModel }
      const client = childModel()
      if (client === undefined) return { ok: false, code: CHILD_MODEL.code.notReady }
      inProgress = true
      try { await writeInProgress(gen) } catch (error) { warn(ONBOARDING.writeFailedLog, error?.code ?? REFUSAL.failed) }
      try {
        return await client.set(normalized)
      } catch {
        return { ok: false, code: CHILD_MODEL.code.notReady }
      }
    },

    /** Marks onboarding completed or skipped so it does not auto-open again. */
    async complete(outcome = ONBOARDING.outcome.completed) {
      if (!ONBOARDING.completeOutcomes.includes(outcome)) return { ok: false, code: REFUSAL.invalid }
      try {
        await runMarkerOp(async () => {
          await writeMarker(outcome, ONBOARDING.timestamp.completed)
          completionGen++
          inProgress = false
        })
        return { ok: true, completed: true, outcome }
      } catch (error) {
        warn(ONBOARDING.writeFailedLog, error?.code ?? REFUSAL.failed)
        return { ok: false, code: REFUSAL.failed }
      }
    },
  })
}
