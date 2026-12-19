/**
 * Slice A extension point (service/migration/cadence/coordinator/stop/dedupe/notification/read-model).
 * Currently a safe no-op: taskboard index calls these two hooks at stable points, so slice A only
 * needs to implement this file and its new src/watch/ modules without re-editing index.js.
 *
 * migrateWatchBoard({ctx, store, now, newId, logger}): called once inside the board-open try
 * block, after migrateBoard and before `ready = true`. Slice A owns the v1→v2 domain migration,
 * backup-before-write and the live STORE/domain version bump.
 *
 * attachWatchCoordinator({ctx, store, service, current, instance, scheduler, manager, now, newId,
 * logger, notifyChanged, enqueueForTask, enqueueForProject, withdrawProjectTask}): called per
 * core binding after `bound = service`. May return an optional object with:
 *   dispose(): cleanup for this binding;
 *   onManagerSetup(agentCtx, {agent, identity}): mount taskboard watch tools/prompt for main;
 *   onProjectSetup(agentCtx, {agent, identity}): mount them for a Project manager;
 *   onTaskSetup(agentCtx, {agent, identity}): mount legacy-compatible task tools if needed.
 * Keep all schedule.create/edit calls actor-silent (omit actorSessionId), pre-resolve
 * agentPresets.resolve('fishball-watch'), and never trust model-supplied run/watch ids.
 */
export async function migrateWatchBoard(_input) {}

export function attachWatchCoordinator(_input) {}
