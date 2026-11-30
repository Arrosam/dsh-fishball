/**
 * SESSION-PRESETS system rows (presets-cases.mjs): fixture data and DSH's own words only. Product words
 * (tool names, refusal codes) are K1's; the refusal message is the requirement's, built here.
 */
import path from 'node:path'
import { FAKE, FAKE_MODELS } from 'dsh-connector-test-helpers/legacy'

export const PRESETS_SYS = Object.freeze({
  id: 'PRESETS-SYS',
  scenario: 'presets',
  extension: path.join(import.meta.dirname, 'presets-extension.mjs'),
  /** DSH's names (installed SDKs): the preset row package, two stock plugins, the services read. */
  dsh: Object.freeze({
    presetPackage: '@deepseek-ai/dsh-agent-preset',
    timePackage: '@deepseek-ai/dsh-time-context',
    askPackage: '@deepseek-ai/dsh-tool-ask-user',
    /** A module no SDK ships: a preset naming only it cannot be composed (DSH reports it broken). */
    missingPackage: 'fbtest-presets-no-such-plugin',
    registry: 'agentPresets',
    connectorSessions: 'dshConnectorSessions',
  }),
  rowPrefix: 'fbpre-',
  order: 95,
  preset: Object.freeze({ named: 'fbpre-named', bare: 'fbpre-bare', broken: 'fbpre-broken' }),
  named: Object.freeze({ name: 'Fbtest Named Preset', description: 'An fbtest preset with a name and a description.' }),
  /** An id no declaration has. */
  unknown: 'fbpre-no-such-preset',
  /** A model of the fake provider that is not the default (preset × model rows). */
  model: `${FAKE.provider}/${FAKE_MODELS.b}`,
  modelId: FAKE_MODELS.b,
  unknownModel: 'fbtest-no-such-provider/fbtest-no-such-model',
  /** The requirement's refusal message for a preset outside the usable ids. */
  refusal: (usable) => 'Invalid arguments: preset: expected one of ' + JSON.stringify(usable),
  folder: 'presets-ws',
  title: 'fbtest presets title',
  message: 'fbtest presets message',
  listLimit: 100,
})
