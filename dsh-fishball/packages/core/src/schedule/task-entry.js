/**
 * The task preset's entry for Fishball's own schedules (DESIGN §41.3, split task F06). Core's
 * `preset-fishball-task` mounts it (cordis.patch.yml), so every task session, created or resumed from
 * its recorded preset, gets the four own_schedule_* tools behind the S02 bound-task guard. The tools
 * and their ownership store are the main row's (src/main/index.js); this entry only mounts them into
 * the preset's scope, and a call still identifies its caller by the Agent that runs it.
 */
import { UI_INSTANCE } from 'fishball-shared/ui-seam'
import { OWN_SCHEDULE } from './constants.js'

export const name = 'fishball-task-schedules'
export const inject = [UI_INSTANCE.service, 'tools']

export function apply(ctx) {
  ctx.effect(() => ctx.get(UI_INSTANCE.service)[OWN_SCHEDULE.member].mount(ctx.tools))
}
