/**
 * Core's names for the task board tools and hooks its prompts mention. The task board amenity owns
 * the implementations (amenities/taskboard); core does not import it, so this is core's small
 * shared vocabulary for persona.js and pending-requests.js (no duplicate bare strings).
 */
export const BOARD_TOOL = Object.freeze({
  add: 'taskboard_add', read: 'taskboard_read', update: 'taskboard_update', project: 'taskboard_project',
  projectMessage: 'taskboard_project_message', append: 'taskboard_append', step: 'taskboard_step',
  procedure: 'taskboard_procedure', memo: 'taskboard_memo', attach: 'taskboard_attach', detach: 'taskboard_detach',
  writeWatchHook: 'taskboard_write_watch_hook', task: 'taskboard_task', askProject: 'taskboard_ask_project',
  readOwn: 'taskboard_read_own', blockOwn: 'taskboard_block_own', submitOwn: 'taskboard_submit_own',
  watchOwn: 'taskboard_watch_own', appendOwn: 'taskboard_append_own', reportOwn: 'taskboard_report_own', giveUpOwn: 'taskboard_give_up_own',
})

/** The task board's userFeedback hook kind, restated for core's prompt text. */
export const BOARD_HOOK = Object.freeze({ feedback: 'userFeedback' })
