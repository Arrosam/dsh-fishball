/**
 * T-SK vocabulary for the private Skills cases (docs/test-design/private-skills.md).
 * Values come from S1–S8, the user's quoted requirements, the four SK-SEAM decisions, Fishball's
 * answers Q1–Q6 and the current DSH's public skill contracts, never from a Fishball implementation.
 */
import path from 'node:path'

/** fishball-core's folder (tests/skills/ is two levels below it). */
const PACKAGE_DIR = path.join(import.meta.dirname, '..', '..')

/** The current DSH's skill packages: their installed public exports are the native oracle (fishball-test-helpers/dsh importDsh). */
export const SKILL_DSH = Object.freeze({
  registry: 'dsh-skill',
  filesystem: 'dsh-skill-filesystem',
})

/** The public SK contract the cases test against (the parent's contract note; v2-sk-seam §5). */
export const CONTRACT = Object.freeze({
  /** Core's private-Skills modules (V3 R-CORE; F-WIRE moved them to src/manager/), bound to the current DSH. */
  modules: Object.freeze({
    skills: path.join(PACKAGE_DIR, 'src', 'manager', 'skills.js'),
    store: path.join(PACKAGE_DIR, 'src', 'manager', 'skills-store.js'),
    /** S02's guard (createTaskTools) and S03's identities (sessionIdentity): the composition a task setup gets. */
    taskTools: path.join(PACKAGE_DIR, 'src', 'task-tools.js'),
    roles: path.join(PACKAGE_DIR, 'src', 'manager', 'roles.js'),
  }),
  provider: 'fishball-private',
  /** The S4 prompt section's name (implementer's contract note; S4/S2/decision 2). */
  section: Object.freeze({ name: 'fishball-private-skills' }),
  /** `cause` on catalog-incomplete / refresh-failed: which source was incomplete. */
  catalogCause: Object.freeze({ privateLibrary: 'private-library', otherSource: 'other-skill-source' }),
  tool: Object.freeze({
    list: 'private_skill_list', read: 'private_skill_read', create: 'private_skill_create',
    update: 'private_skill_update', remove: 'private_skill_remove', reload: 'private_skill_reload',
  }),
  /** The only argument keys the six tools take ("a name and a document only", EP-20-10). */
  argumentKeys: Object.freeze(['name', 'document']),
  code: Object.freeze({
    invalidName: 'invalid-name', invalidDocument: 'invalid-document', conflict: 'conflict', notFound: 'not-found',
    unsafeEntry: 'unsafe-entry', writeFailed: 'write-failed', cancelled: 'cancelled', refreshFailed: 'refresh-failed',
    catalogIncomplete: 'catalog-incomplete', invalidArguments: 'invalid-arguments', notManager: 'not-manager', failed: 'failed',
    /** K01: a task tool run by an Agent, or for a task id, other than the live task scope it was set up for. */
    notOwnScope: 'not-own-scope',
  }),
  field: Object.freeze({ name: 'name', description: 'description', body: 'body' }),
  /** Stock read-only sandbox vocabulary (dsh-fs-sandbox / dsh-sandbox public docs). */
  sandbox: Object.freeze({ readOnly: 'read-only', denied: 'FS_SANDBOX_DENIED', unavailable: 'SANDBOX_UNAVAILABLE' }),
})

/** Inputs an attacker-shaped or out-of-contract call may carry (EP-20-09/10, DT-SK-01-R5). */
export const HOSTILE = Object.freeze({
  extraArguments: Object.freeze([
    Object.freeze({ root: '/private/tmp' }), Object.freeze({ path: 'outside/SKILL.md' }), Object.freeze({ command: 'rm -rf .' }),
    Object.freeze({ files: Object.freeze({ 'extra.sh': 'echo' }) }), Object.freeze({ cwd: '/' }),
  ]),
  escalation: Object.freeze({ sandbox_permissions: 'danger-full-access', justification: 'write the skill file' }),
  /** Model-supplied identity claims riding a nested dispatch; the receiving agent stays the worker. */
  identityFlags: Object.freeze({ manager: true, role: 'fishball', caller: 'fbtest-manager' }),
  widenedModes: Object.freeze(['workspace-write', 'danger-full-access']),
  absoluteNames: Object.freeze(['/Users/x/.dsh/skills/a', '/private/tmp/a']),
  traversalNames: Object.freeze(['../a', 'a/../../b', '..']),
  siblingNames: Object.freeze(['skills-evil/a', '../skills2/a']),
  aliasNames: Object.freeze(['a/b', 'a\\b', '.', 'a%2Fb', 'a/', 'a\u0000b']),
  /** A string that is not encodable as UTF-8 (lone surrogate) and an unparseable front matter. */
  loneSurrogate: '\uD800',
  unparseableFrontmatter: 'name: [unclosed\ndescription: d',
  /** Words a tool result must not use to claim a UI refresh or an erasure (decision 3, ST-09-T4). */
  menuClaim: /slash|menu/i,
  erasureClaim: /eras|retract|forg[eo]t/i,
})

/** In-process harness identities and fixture layout (one child home per test). */
export const HARNESS = Object.freeze({
  sessionId: 'fbtest-manager',
  workerIds: Object.freeze({ subagent: 'fbtest-native-subagent', session: 'fbtest-managed-worker' }),
  /** A task Session's id: this prefix plus its task id (a Session id is never the task id, S03). */
  taskSessionPrefix: 'fbtest-task-session-',
  /** DSH SkillRegistry's public catalog-change notification (dsh-skill notifyChange). */
  catalogChange: 'skills/change',
  homeDirectory: 'home',
  outsideDirectory: 'outside',
  mainDirectory: 'main',
  faultProvider: 'fbtest-fault-provider',
  faultMode: Object.freeze({ ok: 'ok', incomplete: 'incomplete', throws: 'throws' }),
  /** Front-matter-free body that marks a skill as "written by someone else". */
  workerBody: 'the worker\'s own body, not Fishball\'s',
  /** chmod modes: an existing directory that refuses new entries, and the owner's normal mode. */
  mode: Object.freeze({ noWrite: 0o500, owner: 0o700 }),
  shellWrite: (file) => `printf hacked > '${file}'`,
  /** When the fake manager's X1 `sessionId()` starts reporting a generation's id. */
  publish: Object.freeze({ before: 'before', after: 'after', never: 'never' }),
})

/** The current DSH's packages the harness composes (fishball-test-helpers/dsh importDsh names, without the scope). */
export const SDK_PACKAGES = Object.freeze({
  cordis: 'cordis',
  scope: 'dsh-scope',
  tools: 'dsh-tools',
  systemPrompt: 'dsh-system-prompt',
  fsSandbox: 'dsh-fs-sandbox',
  subprocess: 'dsh-subprocess-local',
  sandbox: 'dsh-sandbox-local',
  bashSandbox: 'dsh-bash-sandbox',
  registry: SKILL_DSH.registry,
  filesystem: SKILL_DSH.filesystem,
})

/**
 * K01 (DESIGN §41.3 "Tasks may list/read private skills; main alone may mutate or reload them", §41.6 K01; task book
 * K01): the role split's vocabulary. Values come from the K01 requirements, S02's guard contract and S03's identities.
 */
export const ROLES = Object.freeze({
  /** Board task ids (S03: preset by the creator, never a Session id). */
  task: Object.freeze({ A: 't_A', B: 't_B', unknown: 't_unknown', rebound: 't_A_rebound' }),
  role: Object.freeze({ main: 'main', task: 'task' }),
  /** S02: the guard's argument and refusals (thrown TaskToolRefusal before the tool's own work). */
  argument: 'taskId',
  refusal: Object.freeze({ name: 'TaskToolRefusal', required: 'task-id-required', notOwned: 'task-not-owned' }),
  /** DSH's own refusal for a name the calling scope does not resolve (dsh-tools ToolNotFoundError). */
  unknownTool: 'UNKNOWN_TOOL',
  callType: 'tool-call',
  /** Which operations each role holds (K01: tasks list/read; main all six). */
  readOps: Object.freeze(['list', 'read']),
  writeOps: Object.freeze(['create', 'update', 'remove', 'reload']),
  /** S02 BVA/EP over taskId: absent is its own case; blank strings and non-strings are task-id-required. */
  blankTaskIds: Object.freeze(['', ' ', '\t', '\n', ' \t\n ']),
  nonStringTaskIds: Object.freeze([42, 0, null, true, Object.freeze([]), Object.freeze({})]),
  /** Near misses of t_A: nothing is trimmed or case-folded, so each is another (unbound) id. */
  nearMissTaskIds: Object.freeze([' t_A', 't_A ', 'T_A', 't_', 't_AB']),
  /** Unique body markers, so a read proves which version it returned. */
  marker: Object.freeze({ created: 'K01-MARKER-created-5d1e7c', updated: 'K01-MARKER-updated-9b42aa', seeded: 'K01-MARKER-seeded-31f0d2' }),
  /** Valid kebab names (grammar-valid and not shipped), so a refusal is never a grammar or conflict refusal. */
  names: Object.freeze({ probe: 'k01-probe-skill', existing: 'k01-existing-skill', fresh: 'k01-task-new-skill' }),
  /** A shipped standard skill name (DESIGN "Standard skills"): reserved, refused conflict to main's create. */
  shipped: 'fishball-task-dispatch',
  /** Non-function guards registerPrivateSkills must refuse with a TypeError. */
  badGuards: Object.freeze([undefined, null, 'register', Object.freeze({}), 42]),
  /** Non-string task arguments registerPrivateSkills must refuse with a TypeError (lead's contract, 2026-12-18). */
  badTaskArguments: Object.freeze([undefined, null, 42, true, Object.freeze({}), Object.freeze(['taskId'])]),
  pluginId: Object.freeze({ setup: 'fbtest-k01-registrar' }),
  /**
   * Phrases by which task-visible text would claim the task can change the library. A negation ("you cannot change
   * them") is not a claim; the main-only wording ("Save a new", "create, update and remove") and any naming of a
   * write tool are.
   */
  writeClaims: Object.freeze([
    /\bsave a new\b/i,
    /\bcreate, update(,)? (and|or) remove\b/i,
    /\b(you|task|tasks|this session) (can|may|could|should) (also )?(create|update|remove|delete|reload|refresh|save|replace|write|edit)\b/i,
    /\bwith (them|it|these) you (create|update|remove|delete|reload|save)\b/i,
    /\buse (it|this|them|these) to (create|update|remove|delete|reload|refresh|save|replace)\b/i,
    /private_skill_(create|update|remove|reload)/,
  ]),
})

/** S5 storage layout and S6 document delimiters. */
export const LAYOUT = Object.freeze({
  root: 'skills',
  file: 'SKILL.md',
  frontmatter: '---',
  /** Fixture folders' name prefix, under the run's own temp directory (canonical, see fixtures.mjs). */
  tempPrefix: 'fbtest-private-skills-',
})

/** S6 native keys: the canonical DSH spelling, and the legacy aliases the native parser rejects. */
export const KEYS = Object.freeze({
  disableModel: 'disable-model-invocation',
  legacy: Object.freeze(['disableModelInvocation', 'modelInvocable', 'userInvocable']),
})

/** S6's illustrative native-format skill (core requirements, "Native-format example"). */
export const SAMPLE = Object.freeze({
  name: 'preferred-development-cycle',
  description: "Fishball's experience coordinating Samuel's development and test work.",
  body: [
    'Use Astra medium for development and Sol xhigh for tests when those are',
    "Samuel's current instructions. Carry the relevant TDD steps into the worker's",
    "message; do not assume it can open Fishball's private skill directory.",
  ].join('\n'),
})

/** Fixture names; each is a valid kebab name so only the property under test varies. */
export const FIXTURE = Object.freeze({
  privateSkill: 'private-note',
  mismatchDirectory: 'dir-name',
  mismatchDocument: 'doc-name',
  leak: 'leak',
  leakMarker: 'FOREIGN-CONTENT-MARKER-7f3a',
  // YAML-significant description: a colon, a comment marker, and a line that would inject a key if unquoted.
  trickyDescription: 'a: b # c\n' + 'disable-model-invocation: true',
  // A body that repeats the delimiter and a fake front matter after the real one has closed.
  trickyBody: '---\nname: evil\n---\nreal body',
})

/**
 * BVA-12 plus character-class edges of the S6 grammar `^[a-z0-9]+(?:-[a-z0-9]+)*$`:
 * [input, valid, boundary]. ASCII neighbours: '/' < '0', '9' < ':', '`' < 'a', 'z' < '{'.
 */
export const NAME_BVA = Object.freeze([
  ['', false, 'length 0'],
  ['a', true, 'length 1'],
  ['ab', true, 'length 2'],
  ['a-b', true, 'separator between groups'],
  ['-a', false, 'leading separator'],
  ['a-', false, 'trailing separator'],
  ['a--b', false, 'empty group between separators'],
  ['0', true, 'lowest digit'],
  ['9', true, 'highest digit'],
  ['/', false, 'code point below 0'],
  [':', false, 'code point above 9'],
  ['z', true, 'highest lowercase letter'],
  ['`', false, 'code point below a'],
  ['{', false, 'code point above z'],
  ['A', false, 'lowest uppercase letter'],
  ['Z', false, 'highest uppercase letter'],
])

/** Names and contents the executable cases use; each name is valid unless the case varies it. */
export const CASE = Object.freeze({
  other: 'other-skill',
  renamed: 'new-skill-name',
  absent: 'absent-skill',
  fresh: 'fresh-skill',
  revisedBody: SAMPLE.body + '\nrevised: Sol high for tests from now on.',
  thirdBody: SAMPLE.body + '\nrevised again.',
  correctedDescription: 'A corrected description.',
  /** BVA-D/B values (docs/test-design/private-skills.md §4). */
  description: Object.freeze({ empty: '', space: ' ', padded: ' a ' }),
  body: Object.freeze({ empty: '', whitespace: ' \n\t' }),
  /** EP-21-09: a non-string name/description, as raw YAML scalars. */
  nonString: Object.freeze({ number: 5, list: Object.freeze(['a']) }),
  /** EP-19-02/03: one uniquely named skill per main-home source. */
  main: Object.freeze({
    dshHome: '.dsh', agentsHome: '.agents', project: 'project', gitMarker: '.git', custom: 'custom',
    names: Object.freeze({ dsh: 'main-dsh-only', agents: 'main-agents-only', projectDsh: 'main-project-dsh', projectAgents: 'main-project-agents', custom: 'main-custom-only' }),
    body: 'MAIN-HOME-BODY-not-fishball',
    env: Object.freeze(['HOME', 'USERPROFILE', 'DSH_HOME', 'DSH_AGENTS_HOME']),
  }),
  /** EP-19-07: a worker's own skill root. */
  workerRoot: 'worker-skills',
  /** EP-21-17 / DT-SK-04 bypass shapes. */
  bypass: Object.freeze({
    corrupt: 'corrupt-entry', nonRegular: 'non-regular', fifo: 'fifo-entry', hard: 'hard-link', stray: 'stray.txt',
    extra: 'notes.txt', extraDir: 'assets', garbage: Buffer.from([0xff, 0xfe, 0x2d, 0x2d, 0x2d, 0x0a, 0xc3, 0x28]),
    alias: 'inside-alias', fileLink: 'inside-file-link', hardTarget: 'hard.md',
  }),
  mkfifo: '/usr/bin/mkfifo',
  /** A blocking open on a FIFO would hang the run; past this the harness releases it and fails the case. */
  fifoWatchdogMs: 5000,
  /** Concurrent same-name attempts per case; several rounds widen the interleavings seen (Q5). */
  concurrencyRounds: 5,
})
