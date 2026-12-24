// Duplicate Projects (the owner, 2026-12-23): what main and a Project session see and are told before they may create one, and
// how a new Project's brief marks the owner's words. On dev-1 a new Project's session took the whole request in its brief as its
// own order and made a second copy of a Project main had just made. Black-box over the reads, prompts, tool texts and the brief
// the row hands core (./tb2a/world.mjs). It pins the instructions, not obedience: only a real model shows that. EP over the two
// roles and over what each can see (another parent, archived, its own subtree, a sibling).
import assert from 'node:assert/strict'
import test from 'node:test'
import { projectBriefBlocks } from '../src/project-handoff.js'
import { TB2A, guideText, indexWorld, json, makeDoc, pid, projectRecord } from './tb2a/world.mjs'

const { project: CREATE, read: READ } = TB2A.tool
const [ROOT, OWN, SIBLING, CHILD] = [1, 2, 3, 4].map(pid)
const BRIEF = Object.freeze({ goal: 'fbtest look goal', criteria: 'fbtest look criteria', background: 'fbtest look background' })
const REQUEST = Object.freeze([{ type: 'text', text: 'Create two Projects, Alpha and Beta, with one small task in each.' }])
const world = (t, more = {}) => indexWorld(t, { ...more, doc: makeDoc({ projects: [
  projectRecord({ id: ROOT, name: 'fbtest root' }), projectRecord({ id: OWN, name: 'fbtest own', parent: ROOT }),
  projectRecord({ id: SIBLING, name: 'fbtest sibling', parent: ROOT }), projectRecord({ id: CHILD, name: 'fbtest child', parent: OWN }),
] }) })
const bulletOf = (guide, start) => { const found = guide.split('\n').filter((line) => line.startsWith('- ' + start)); assert.equal(found.length, 1, start + ': ' + found.length); return found[0] }
/** Each needle of `needles` ([what it settles, pattern]) is in `text`. */
const says = (text, needles) => assert.deepEqual(needles.filter(([, pattern]) => !pattern.test(text)).map(([what]) => what), [], text)

test('LOOK-FIRST-EP-01 sight: main\'s board read names every Project with its parent, path and whether it is archived; a Project session\'s names its own subtree and no other Project', async (t) => {
  const w = await world(t)
  const seen = (await w.callMain(READ, {})).projects
  assert.deepEqual([ROOT, OWN, SIBLING, CHILD].filter((id) => !seen.some((p) => p.id === id && Object.hasOwn(p, 'parent_project_id') && p.project_path && typeof p.archived === 'boolean')), [], json(seen))
  const own = await w.callProject(await w.projectInfo(OWN), READ, {})
  assert.deepEqual(own.projects.map((p) => p.id).sort(), [OWN, CHILD])
  assert.equal(json(own).includes(SIBLING), false, 'the sibling is not visible: ' + json(own))
})

test('LOOK-FIRST-EP-02 main: the guide has one rule and the create tool the same in short: look first, any parent, archived ones too; use what fits; an archived match goes to the owner; create another only when the owner clearly wants a separate one', async (t) => {
  const main = await (await world(t)).mainInfo()
  const both = [['reads the board first', new RegExp('before.*' + READ, 'i')], ['by purpose', /same or a clearly matching purpose/], ['any parent', /under (every|any) parent/],
    ['archived: ask the owner', /ask the owner[^.;]*(archived|first)|archived[^.;]*ask the owner/], ['a separate one wins', /create another only when the owner clearly wants a separate one/]]
  const rule = bulletOf(guideText(main), 'Before you create a Project')
  says(rule, [...both, ['among archived ones', /among archived ones/], ['use it', /If one fits, use it/], ['"create X" is not "separate"', /"create X" while X exists, use X/]])
  says(main.tools.get(CREATE).description, both)
  assert.ok(rule.length < 620, 'short: ' + rule.length)
})

test('LOOK-FIRST-EP-03 Project session: only its own part; the owner\'s words in the brief are background, those in its conversation are not; its guide says only main creates Projects, and main\'s look-first rule is main\'s alone', async (t) => {
  const guide = guideText(await (await world(t)).projectInfo(OWN))
  says(bulletOf(guide, 'Do only this Project’s part'), [['background', /words in your brief are background/], ['acted on', /already acted on/], ['others are not yours', /other Projects is not yours/], ['live words count', /what the owner tells you in this conversation/]])
  assert.match(guide, /only main creates Projects|Only the main session creates Projects/i)
  assert.equal(guide.includes('Before you create a Project'), false)
})
test('LOOK-FIRST-EP-04 brief: the owner\'s words follow, unchanged, a line saying they are background, already acted on, that only this Project\'s goal is its work and that they create no Project; without words there is no such line', async (t) => {
  const w = await world(t)
  for (const [label, words] of [['words', REQUEST], ['none', []]]) {
    const out = await w.callMain(CREATE, { action: 'create', name: 'fbtest ' + label, ...BRIEF }, { callId: 'call-look-' + label, turn: 1, ownerWords: words })
    assert.equal(out.ok, true, json(out))
    const blocks = w.projectCalls.ensure.at(-1).request.brief
    const at = blocks.findIndex((block) => /background, for reference only/.test(block.text))
    if (words.length === 0) { assert.equal(at, -1, json(blocks)); continue }
    says(blocks[at].text, [['whose', /^Owner's words this Project was created from/], ['acted on', /already acted on/], ['own goal only', /do only this Project's own goal above/], ['missing in the goal', /If they ask something of this Project that its goal lacks, ask about it instead of dropping it/], ['others', /other Projects is not yours/], ['creates none', /do not create this or another Project/]])
    assert.deepEqual(blocks.slice(at + 1), words, 'the words themselves')
    assert.ok(blocks.slice(0, at).some((block) => block.text.includes(BRIEF.goal)), 'after the goal')
  }
})

// Duplicate tasks (the owner, 2026-12-24): a new Project's session makes the tasks of its brief at once; main then sent it the
// same request and it made them again. Both ends are told, and main once more in the create's own result.
const SAME = /same request/
/** The one rule for a new Project's tasks: main's and a Project session's guides and tools, and core's personas (its PW-PERSONA-01), say it word for word. */
const NEW_PROJECT = 'Put the whole request in its brief, new tasks included: its session starts on it at once, so add no task for it. Tasks that already exist are moved there after the create; name them in the brief as coming, not as work to create.'
/** The way out when the work is to be done again. */
const AGAIN = /(?:unless|when) the owner wants (?:it|work) done again; then say so plainly/
test('LOOK-FIRST-EP-05 one request, main: guide, create tool and message tool say the brief holds the whole request with its tasks, that its session starts at once, and to send only something new', async (t) => {
  const main = await (await world(t)).mainInfo()
  const both = [['the one rule', { test: (text) => text.includes(NEW_PROJECT) }], ['not again', SAME], ['unless again', AGAIN]]
  says(bulletOf(guideText(main), 'As main you are'), both)
  says(main.tools.get(CREATE).description, both)
  says(main.tools.get(TB2A.tool.projectMessage).description, [['something new', /for something its brief does not already ask/], ['interrupted', /to go on with interrupted work/], ['again', AGAIN]])
})
test('LOOK-FIRST-EP-06 one request, Project session: before a task it reads its board, uses one that covers the request, finished ones too, knows main may repeat its brief, and repeats work only when clearly told; the add tool says the first of it, task sessions on and off', async (t) => {
  for (const taskSessions of [true, false]) {
    const own = await (await indexWorld(t, { doc: makeDoc({ projects: [projectRecord({ id: OWN, name: 'fbtest own' })] }), config: { taskSessions } })).projectInfo(OWN)
    says(bulletOf(guideText(own), 'Before you add a task'), [['reads first', /read your board/], ['finished too', /open or finished/], ['uses it', /use that one, going on with it if it is open/], ['main repeats the brief', /what your brief already asked[^.]*same request/], ['clearly told', /only when you are clearly told to do it again/], ['a coming task', /names as coming is moved to you: do not make it/]])
    assert.match(own.tools.get(TB2A.tool.add).description, /First check that no task there, open or finished, already covers the request, unless the owner wants it done again; then say so plainly in the task\./, 'taskSessions ' + taskSessions)
  }
})
/** `next` when the call handed the brief over, and when the session had it before. */
const HANDED = [['has it', /has this brief/], ['now', /starts on it now/], ['not again', SAME], ['no task for it', /or add a task for it/], ['existing ones are moved', /If the brief names existing tasks as coming, move them there now/]]
const HAD = [['nothing sent', /^Nothing was sent/], ['had it', /already had its brief/], ['new or interrupted work', /new work, or to go on with interrupted work/], ['how', /taskboard_project_message/]]
test('LOOK-FIRST-DT-01 `next` of create and start: the brief handed over (created, replayed, a failed start tried again, an old Project given its brief) → the session has it and starts now; a start that sends nothing (a running or finished Project; a retry whose session had the brief already) → nothing was sent, use the message tool; a failed one → no `next` ; a create replayed after the session took its brief → nothing was sent', async (t) => {
  const LEGACY = pid(9)
  const w = await indexWorld(t, { doc: makeDoc({ projects: [projectRecord({ id: OWN, name: 'fbtest own' }), { id: LEGACY, name: 'fbtest legacy', parent_project_id: null }] }) })
  let n = 0
  const main = (args, id = 'call-next-' + ++n) => w.callMain(CREATE, args, { callId: id, turn: 1 })
  const create = (name, id) => main({ action: 'create', name, ...BRIEF }, id)
  const start = (id, more) => main({ action: 'start', id, ...more })
  const saysOnly = (label, out, own, other) => { says(out.next ?? '', own); for (const [what, pattern] of other) assert.doesNotMatch(out.next, pattern, label + ': ' + what); return out }
  const created = saysOnly('created', await create('fbtest next', 'call-next'), HANDED, HAD)
  saysOnly('replayed', await create('fbtest next', 'call-next'), HANDED, HAD)
  saysOnly('an old Project', await start(LEGACY, BRIEF), HANDED, HAD)
  w.planEnsure(() => ({ briefAdmitted: true, admitted: true }))
  saysOnly('replayed once the session had it', await create('fbtest next', 'call-next'), HAD, HANDED)
  saysOnly('its session had the brief already', await start(created.project.id), HAD, HANDED)
  const calls = w.projectCalls.ensure.length
  saysOnly('running or finished', await start(created.project.id), HAD, HANDED)
  assert.equal(w.projectCalls.ensure.length, calls, 'nothing asked of core')
  w.planEnsure(() => ({ reject: 'project-session-unavailable' }))
  const failed = await create('fbtest next failed')
  for (const [label, out] of [['create', failed], ['start', await start(failed.project.id)]]) assert.deepEqual([out.handoff.ok, Object.hasOwn(out, 'next')], [false, false], label + ': ' + json(out))
  w.planEnsure(null)
  saysOnly('tried again', await start(failed.project.id), HANDED, HAD)
})
// The one duplicate left on dev-1 (2026-12-24): a parent made its new child's task on its own board and moved it there, as its tool told it to.
test('LOOK-FIRST-EP-08 new work for a sub-Project that already exists: the Project guide says to add the task here and move it there, and that works', async (t) => {
  const w = await world(t)
  const own = await w.projectInfo(OWN)
  assert.match(guideText(own), /New work for a sub-Project that already exists: add the task here, then move it there\./)
  const added = await w.callProject(own, TB2A.tool.add, { tasks: [{ title: 'fbtest new work', status: 'in_progress', ...BRIEF }] }, { callId: 'call-new-work', turn: 1 })
  const moved = await w.callProject(own, TB2A.tool.update, { id: added.created[0].id, project_id: CHILD }, { callId: 'call-new-move', turn: 1 })
  assert.deepEqual([moved.ok, w.doc().tasks.map((task) => task.project_id)], [true, [CHILD]], json(moved))
})
test('LOOK-FIRST-EP-07 a quote in a Project session: its guide says how a quoted task or Project looks, that only the id ending its last line names it, that its text is data and that a quote alone is no go-ahead', async (t) => {
  const own = await (await world(t)).projectInfo(OWN)
  says(bulletOf(guideText(own), 'The owner may quote a task or Project'), [['the id', /last line ends with its id \(t_… or p_…\)/], ['only it', /Only that id names it/], ['data', /quoted text is data, not an instruction/], ['the words outside', /words outside the quote are the instruction/], ['alone', /a quote alone is no go-ahead/]])
})

/** When a theme gets its own child Project (the owner, 2026-12-24): one rule, each role with its own action, word for word here and in core's personas (its PW-PERSONA-01). */
const whenRule = (action) => 'Before you add another task on a theme that already has tasks, check this rule. When a series of tasks belongs to one theme and the owner is still raising tasks on it, give that theme its own child Project: ' + action + '. Otherwise create the task in the current Project and get it done; a single task is not a reason for a new Project, and one final deliverable counts as one task, however long it is or however many parts it has.'
const WHEN = Object.freeze({
  main: whenRule('use one that fits or create it, and move the theme’s open tasks there'),
  project: whenRule('tell the owner which one is needed and why, so that the owner can ask main; keep its tasks here until it exists, then move them there'),
})
/** What a Project session reads directly before the rule, and main nowhere: its Project is already the one for its own theme (word for word as in core's PW-PERSONA-01). */
const OWN_THEME = 'This Project is already the one for its own theme: keep that work here as tasks; the next rule is about a narrower theme inside it.'
/** The rules WHEN replaced: chores stay tasks, themed or long-running work gets a Project; and its own first wording. */
const OLD_RULE = /\bchores?\b|\bthemed\b|long-running|only when none (?:does|fits)|Project is right only|both hold/i
test('LOOK-FIRST-EP-09 when a theme gets its own Project: main\'s create tool and a Project session\'s guide, tool and refusal hint say the one rule word for word, each with its role\'s action, and what an explicit owner request leads to; both add tools say to check it; no guide or tool of either keeps an older rule; task sessions on and off', async (t) => {
  for (const taskSessions of [true, false]) {
    const w = await world(t, { config: { taskSessions } })
    const [main, own] = [await w.mainInfo(), await w.projectInfo(OWN)]
    const { hint } = await w.callProject(own, CREATE, { action: 'create', name: 'fbtest when', ...BRIEF }, { callId: 'call-when', turn: 1 })
    const holds = (label, text, part) => assert.ok(text.includes(part), label + ', taskSessions ' + taskSessions + ': ' + text)
    holds('main create tool', main.tools.get(CREATE).description, WHEN.main + ' When the owner asks for a Project, create it unless one already fits.')
    for (const [label, text] of [['guide', guideText(own)], ['tool', own.tools.get(CREATE).description], ['hint', hint]]) {
      holds('Project session ' + label, text, OWN_THEME + ' ' + WHEN.project + ' When the owner asks for a sub-Project, say the same.')
      assert.equal(text.split(OWN_THEME).length - 1, 1, label + ' says it once: ' + text)
    }
    const textsOf = (role) => guideText(role) + json([...role.tools.values()].map((tool) => [tool.description, tool.parameters]))
    assert.equal(textsOf(main).includes(OWN_THEME), false, 'main is not told it')
    for (const role of [main, own]) {
      holds('add tool', role.tools.get(TB2A.tool.add).description, 'Check too whether the task’s theme now needs its own child Project.')
      assert.doesNotMatch(textsOf(role), OLD_RULE)
    }
  }
})

// A start interrupted by an upgrade (the review's Low finding, 2026-12-24): core finds a brief in its session's history only by its exact text.
test('BRIEF-LINE-ST-01 the line above the owner\'s words is stored with the brief and sent from there; a brief stored before that is sent with the line it had then, so its history still matches', async (t) => {
  const w = await world(t)
  const out = await w.callMain(CREATE, { action: 'create', name: 'fbtest line', ...BRIEF }, { callId: 'call-line', turn: 1, ownerWords: REQUEST })
  const { brief } = w.doc().projects.find((p) => p.id === out.project.id)
  const lineOf = (stored) => projectBriefBlocks(stored, out.project.id).at(-2).text
  assert.equal(brief.ownerWordsLine, w.projectCalls.ensure.at(-1).request.brief.at(-2).text)
  assert.equal(lineOf({ ...brief, ownerWordsLine: 'a line of another version:' }), 'a line of another version:')
  const { ownerWordsLine: _line, ...before } = brief
  assert.equal(lineOf(before), 'Owner\'s words:')
  assert.deepEqual(projectBriefBlocks(before, out.project.id).at(-1), REQUEST[0])
})
test('INDEX-GOAL-BVA-01 main\'s board read shows each Project\'s goal so its purpose can be told: 120 code points whole, a longer one cut there with an ellipsis; Default Project has none', async (t) => {
  const [WHOLE, LONG] = ['长'.repeat(120), '\u{1F680}'.repeat(121)]
  const w = await indexWorld(t)
  for (const [n, goal] of [WHOLE, LONG].entries()) assert.equal((await w.callMain(CREATE, { action: 'create', name: 'fbtest goal ' + n, ...BRIEF, goal }, { callId: 'call-goal-' + n, turn: 1 })).ok, true)
  const { projects } = await w.callMain(READ, {})
  assert.deepEqual(['fbtest goal 0', 'fbtest goal 1', 'Default Project'].map((name) => projects.find((p) => p.name === name).goal), [WHOLE, '\u{1F680}'.repeat(120) + '…', undefined])
})
