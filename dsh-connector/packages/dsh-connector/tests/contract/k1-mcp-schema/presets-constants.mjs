/**
 * SESSION-PRESETS decision (the user, 2026-11-30), not inferred from the implementation: a core tool
 * presets_list (closed empty input; oneOf output of {ok, presets: [{id, name?, description?, default,
 * usable, plugins}]} and the refusal envelope, closed like the other discovery tools), listed right
 * after models_list for a full caller, and an optional string `preset` on session_start (also
 * dshConnectorSessions.start's args). Values below are the requirement's names and fixture results.
 */
import { CORE_TOOLS } from './constants.mjs'

export const SESSION_PRESETS = Object.freeze({
  /** TOOL member → tool name, as the requirement names it. */
  key: 'presetsList',
  name: 'presets_list',
  /** It follows models_list in tools/list order. */
  after: 'models_list',
  all: CORE_TOOLS,
  /** The closed, empty input schema of every discovery tool (verbatim). */
  emptyInput: Object.freeze({ type: 'object', properties: Object.freeze({}), additionalProperties: false }),
  /** session_start: the new optional argument, and the required set it leaves unchanged. */
  start: Object.freeze({
    tool: 'session_start',
    argument: 'preset',
    required: Object.freeze(['attachments', 'folder', 'message', 'title']),
    /** The optional arguments after the change (model and reasoningEffort unchanged). */
    optional: Object.freeze(['model', 'preset', 'reasoningEffort']),
    /** "mentions presets_list and that explicit model and reasoningEffort override the preset". */
    mentions: 'presets_list',
    override: Object.freeze([/\bmodel\b/, /\breasoningEffort\b/, /\boverrid\w*/i, /\bpreset\b/]),
  }),
  /** host-services/sessions.d.ts: SessionStartArgs gains an optional string preset. */
  declaration: Object.freeze({ file: 'sessions.d.ts', args: 'SessionStartArgs', member: /readonly\s+preset\?\s*:\s*string\b/ }),
})

/** Fixture results the output schema must admit (success) or refuse (shape errors). */
const bare = Object.freeze({ id: 'fbtest-bare', default: false, usable: true, plugins: Object.freeze([]) })
const named = Object.freeze({ id: 'fbtest-named', name: 'Named', description: 'One sentence.', default: true, usable: true, plugins: Object.freeze(['@scope/a', 'b']) })
const broken = Object.freeze({ id: 'fbtest-broken', name: 'Broken', default: false, usable: false, plugins: Object.freeze([]) })
const presets = (list, rest) => ({ ok: true, presets: list, ...rest })

export const PRESETS_FIXTURE = Object.freeze({
  accepted: Object.freeze([
    ['empty roster', presets([])],
    ['one preset without name or description, no plugins', presets([bare])],
    ['one preset with name and description (the default)', presets([named])],
    ['several, one unusable, in roster order', presets([named, bare, broken])],
    ['a preset with only a description', presets([{ ...bare, description: 'Only a description.' }])],
  ]),
  refused: Object.freeze([
    ['an extra root field', presets([], { extra: true })],
    ['presets missing', { ok: true }],
    ['presets not a list', presets({})],
    ['an extra preset field (a broken diagnostic)', presets([{ ...broken, broken: 'fbtest diagnostic' }])],
    ['id missing', presets([{ default: false, usable: true, plugins: [] }])],
    ['default missing', presets([{ id: 'x', usable: true, plugins: [] }])],
    ['usable missing', presets([{ id: 'x', default: false, plugins: [] }])],
    ['plugins missing', presets([{ id: 'x', default: false, usable: true }])],
    ['default not a boolean', presets([{ ...bare, default: 'yes' }])],
    ['usable not a boolean', presets([{ ...bare, usable: 1 }])],
    ['a plugin not a string', presets([{ ...bare, plugins: [1] }])],
    ['name not a string', presets([{ ...bare, name: 5 }])],
    ['ok false without code', { ok: false }],
  ]),
  /** Inputs the closed empty input refuses. */
  arguments: Object.freeze([{ x: 1 }, { id: 'fbtest-bare' }, { preset: 'fbtest-bare' }, { limit: 1 }]),
  /** session_start arguments: valid with and without preset; preset of a wrong type is refused. */
  start: Object.freeze({
    base: Object.freeze({ folder: '/abs/work', title: 'T', message: 'M', attachments: Object.freeze([]) }),
    preset: 'fbtest-named',
    wrongTypes: Object.freeze([5, null, true, Object.freeze(['fbtest-named']), Object.freeze({ id: 'fbtest-named' })]),
  }),
})
