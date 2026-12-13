/**
 * Values of the core + ui system rows: core's published contracts and fishball-shared's ui-seam (by name),
 * the old suites' requirement values (model-dialog FRAME keys, MULTI-0 / F-WIRE members), DSH's page
 * markup. Harness budgets are marked.
 */
import { CONSULTANT } from 'fishball-core/contracts'
import { NATIVE_MANAGER_TOOLS } from '../support/names.mjs'

export const SYS = Object.freeze({
  home: 'fbcu-both',
  langs: Object.freeze(['en', 'zh']),
  ok: 200,
  on: 'on',
  setOk: Object.freeze({ status: 'ok', missing: Object.freeze([]) }),
  modelRow: 'ui-model-selection',
  recommendedRoute: '/api/fishball/recommended',
  stripRoute: '/api/fishball/strip?lang=',
  /** MULTI-3 requirement B: the strip route serves targetsView's frame. */
  frameKeys: Object.freeze(['on', 'title', 'empty', 'notices', 'targets', 'words', 'brandStyle']),
  withdrawnConnect: '/api/fishball/connect',
  unknownTarget: 't-fbtestunknownaaaa',
  coreMissingLine: 'fishball-core-missing',
  members: Object.freeze(['manager', 'events', 'ui', 'bridge', 'attention', 'page']),
  /** contracts/ui.d.ts FishballUi; `asks` was removed in fe73df66 (only Fishball asks the user). */
  uiMembers: Object.freeze(['managerSessionId', 'targets']),
  /** Core's own direct manager tools (reminders, question cards and, since 038eb0b2, the durable direct reply) and its private Skills prefix. */
  coreTools: Object.freeze(['schedule_create', 'schedule_list', 'schedule_update', 'schedule_delete', 'ask_user', 'ask_user_withdraw', 'message_user']),
  privateSkill: /^private_skill_/,
  managerTools: NATIVE_MANAGER_TOOLS,
  /** The bundled fishball-consultant's tool on the manager's scope (packaging-bundle; the persona asks it first). */
  memberTools: Object.freeze([CONSULTANT.tools.ask]),
  bootGraph: /(?:globalThis\["__DSH_BOOT__"\]|window\.__DSH_BOOT__)\s*=\s*(\{.*?\});?\s*<\/script>/s,
  dshScope: '@deepseek-ai/',
  // Harness waits only.
  callMs: 60000, frameMs: 10000, pollMs: 100, caseMs: 900000,
})
