/**
 * Task Sessions follow main's model (DESIGN §41.1, split task S07).
 *
 * Main runs on one effective selection (manager/session.js `effectiveModel`: core's model setting in
 * the form this DSH routes, or DSH's default). Every open task Session follows that same selection:
 * - before its first input: `follow` applies it in the task's role setup, before DSH publishes the
 *   Session and so before S04's brief is delivered;
 * - after a change of the setting (`changed`): a task that is idle gets it at once, which only records
 *   DSH's model selection and never wakes it; a task in a turn keeps the selection that turn started
 *   with and gets the new one when the turn is about to close (`agent/turn-stopping`), before its next
 *   turn's first request. A turn that closes without that boundary (an error or a cancel) gets it when
 *   the Agent turns idle.
 * DSH's `agent.model.select` replaces the selection of the next step, including the next step of a
 * running turn, which is why a busy task is not selected at once.
 *
 * The selection is applied through the manager session's own `syncModel`, so a task selects only a
 * change, as main does. Nothing here is task configuration: tasks have no model setting of their own
 * (task book S07 §4), and DSH's default model is never changed.
 */

export const TASK_MODEL = Object.freeze({
  /** DSH agent events (dsh-agent runtime types), both delivered to the Agent's own scope only. */
  event: Object.freeze({ turnStopping: 'agent/turn-stopping', status: 'agent/status' }),
  /** The Agent status in which no turn runs (dsh-agent `AgentStatus`). */
  idle: 'idle',
  /** The effect that stops following an Agent when its scope is disposed. */
  label: 'fishball-core: task model follower',
})

/**
 * @param {object} options
 * @param {() => Promise<{provider: string, model: string, reasoningEffort?: string}|undefined>} options.effective -
 *   the newest effective selection (the manager session's `effectiveModel`); never rejects.
 * @param {(live: object, selection: object|undefined) => void} options.sync - applies a selection to one Agent when
 *   it differs (the manager session's `syncModel`); never throws.
 * @returns {Readonly<{follow(agentCtx: object, live: object): Promise<void>, changed(): Promise<void>}>}
 *   - `follow`: in a task's role setup (agentCtx: its Agent scope): applies the effective selection and follows later
 *     changes until the scope is disposed. Throws what Cordis throws for a disposed scope.
 *   - `changed`: told after each change of core's model setting; resolves once the open tasks that are idle have the
 *     new selection. Never rejects.
 */
export function createTaskModels({ effective, sync }) {
  /** Followed task Agents, each with the number of the last change it has applied. */
  const followers = new Map()
  /** Changes read so far; a change read later is newer. */
  let changes = 0
  /**
   * The newest change whose selection is known. Kept resolved, so a turn end applies it without waiting for the
   * catalog: a task's turn never waits on a model check, and a change still being checked when a turn closes reaches
   * that task when it is idle again or at its next turn end.
   */
  let known = { change: 0, selection: undefined }

  /** Apply the newest known change to `live` unless it has it already. */
  function catchUp(live, follower) {
    if (follower.applied >= known.change) return
    sync(live, known.selection)
    follower.applied = known.change
  }

  /** Whether `follower` is still the one followed for `live` (not disposed or replaced). */
  const followed = (live, follower) => followers.get(live) === follower

  async function follow(agentCtx, live) {
    // A change read after this point is newer than the read below and is applied by `changed`.
    const follower = { applied: changes }
    agentCtx.effect(() => () => { if (followed(live, follower)) followers.delete(live) }, TASK_MODEL.label)
    followers.set(live, follower)
    agentCtx.on(TASK_MODEL.event.turnStopping, () => { if (followed(live, follower)) catchUp(live, follower) })
    agentCtx.on(TASK_MODEL.event.status, ({ status }) => {
      if (status === TASK_MODEL.idle && followed(live, follower)) catchUp(live, follower)
    })
    const selection = await effective()
    if (followed(live, follower)) sync(live, selection)
  }

  async function changed() {
    // No open task: nothing to read for. A task opened later reads the setting itself (`follow`).
    if (followers.size === 0) return
    const change = ++changes
    const selection = await effective()
    // Overlapping reads answer in read order (latestSelection), so an older change never replaces a newer one.
    if (change > known.change) known = { change, selection }
    // Only Agents still followed now, after the catalog was read: a task disposed meanwhile is left alone. A task
    // that started a turn meanwhile keeps its selection until that turn ends.
    for (const [live, follower] of followers) {
      if (live.status === TASK_MODEL.idle) catchUp(live, follower)
    }
  }

  return Object.freeze({ follow, changed })
}
