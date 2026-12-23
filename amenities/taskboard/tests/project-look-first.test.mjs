// Duplicate Projects (the owner, 2026-12-23): what main and a Project session see and are told before they may create one, and
// how a new Project's brief marks the owner's words. On dev-1 a new Project's session took the whole request in its brief as its
// own order and made a second copy of a Project main had just made. Black-box over the reads, prompts, tool texts and the brief
// the row hands core (./tb2a/world.mjs). It pins the instructions, not obedience: only a real model shows that. EP over the two
// roles and over what each can see (another parent, archived, its own subtree, a sibling).
import assert from 'node:assert/strict'
import test from 'node:test'
import { projectBriefBlocks } from '../src/project-handoff.js'
import { TB2A, guideText, indexWorld, json, makeDoc, pid, projectRecord, taskRecord, tid } from './tb2a/world.mjs'

const { project: CREATE, read: READ } = TB2A.tool
const [ROOT, OWN, SIBLING, CHILD] = [1, 2, 3, 4].map(pid)
/** The one condition for a child Project; core's Project persona says it word for word (its project-persona PW-PERSONA-01). */
const CHILD_RULE = 'only for part of your own Project’s work, under your own Project; under root (p_default) only if the owner asks for it in this chat'
const BRIEF = Object.freeze({ goal: 'fbtest look goal', criteria: 'fbtest look criteria', background: 'fbtest look background' })
const REQUEST = Object.freeze([{ type: 'text', text: 'Create two Projects, Alpha and Beta, with one small task in each.' }])
const world = (t) => indexWorld(t, { doc: makeDoc({ projects: [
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

test('LOOK-FIRST-EP-02 main: the guide has one rule and the create tool the same in short: look first, any parent, archived ones too; use what fits; an archived match goes to the owner; create only when none fits or the owner clearly wants a separate one', async (t) => {
  const main = await (await world(t)).mainInfo()
  const both = [['reads the board first', new RegExp('before.*' + READ, 'i')], ['by purpose', /same or a clearly matching purpose/], ['any parent', /under (every|any) parent/],
    ['archived: ask the owner', /ask the owner[^.;]*(archived|first)|archived[^.;]*ask the owner/], ['only when none fits', /create only when none fits/], ['a separate one wins', /owner clearly wants a separate one/]]
  const rule = bulletOf(guideText(main), 'Before you create a Project')
  says(rule, [...both, ['among archived ones', /among archived ones/], ['use it', /If one fits, use it/], ['"create X" is not "separate"', /"create X" while X exists, use X/]])
  says(main.tools.get(CREATE).description, both)
  assert.ok(rule.length < 620, 'short: ' + rule.length)
})

test('LOOK-FIRST-EP-03 Project session: only its own part; the owner\'s words in the brief are background, those in its conversation are not; a child only for its own work, under itself, after its subtree; never one main was asked to create', async (t) => {
  const own = await (await world(t)).projectInfo(OWN)
  const guide = guideText(own)
  says(bulletOf(guide, 'Do only this Project’s part'), [['background', /words in your brief are background/], ['acted on', /already acted on/], ['others are not yours', /other Projects is not yours/], ['live words count', /what the owner tells you in this conversation/]])
  const limits = [['looks at its subtree', new RegExp('first check with ' + READ + ' that no child fits')], ['cannot see', /cannot see/], ['not main\'s', /main was asked to create/]]
  const tool = own.tools.get(CREATE)
  says(bulletOf(guide, 'Create a child Project'), [...limits, ['tells the owner', /missing, tell the owner/]])
  says(tool.description, limits)
  for (const [where, text] of [['guide', guide], ['tool', tool.description]]) {
    assert.equal(text.split('Create a child Project ' + CHILD_RULE).length, 2, where + ' has the condition once')
    assert.doesNotMatch(text.replace(CHILD_RULE, ''), /under root|p_default/i, where + ' offers root nowhere else')
  }
  assert.match(json(tool.parameters.properties.parent_project_id), /p_default only if the owner asks for it in this chat/)
  assert.equal(guide.includes('Before you create a Project'), false, 'main\'s rule is main\'s alone')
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
test('LOOK-FIRST-DT-01 `next` of create and start: the brief handed over (created, replayed, a child, a failed start tried again, an old Project given its brief) → the session has it and starts now; a start that sends nothing (a running or finished Project; a retry whose session had the brief already) → nothing was sent, use the message tool; a failed one → no `next` for main, which can retry it, and for a Project session word to tell the owner; a create replayed after the session took its brief → nothing was sent', async (t) => {
  const LEGACY = pid(9)
  const w = await indexWorld(t, { doc: makeDoc({ projects: [projectRecord({ id: OWN, name: 'fbtest own' }), { id: LEGACY, name: 'fbtest legacy', parent_project_id: null }] }) })
  let n = 0
  const main = (args, id = 'call-next-' + ++n) => w.callMain(CREATE, args, { callId: id, turn: 1 })
  const create = (name, id) => main({ action: 'create', name, ...BRIEF }, id)
  const start = (id, more) => main({ action: 'start', id, ...more })
  const saysOnly = (label, out, own, other) => { says(out.next ?? '', own); for (const [what, pattern] of other) assert.doesNotMatch(out.next, pattern, label + ': ' + what); return out }
  const created = saysOnly('created', await create('fbtest next', 'call-next'), HANDED, HAD)
  saysOnly('replayed', await create('fbtest next', 'call-next'), HANDED, HAD)
  const child = await w.callProject(await w.projectInfo(OWN), CREATE, { action: 'create', name: 'fbtest child', parent_project_id: OWN, ...BRIEF }, { callId: 'call-next-child', turn: 1 })
  saysOnly('a child', child, HANDED, HAD)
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
  const lost = await w.callProject(await w.projectInfo(OWN), CREATE, { action: 'create', name: 'fbtest child failed', parent_project_id: OWN, ...BRIEF }, { callId: 'call-next-child-failed', turn: 1 })
  assert.equal(lost.handoff.ok, false)
  says(lost.next ?? '', [['exists', /The Project exists, but its session did not start/], ['the owner', /Tell the owner, who can retry/]])
  w.planEnsure(null)
  saysOnly('tried again', await start(failed.project.id), HANDED, HAD)
})
// The one duplicate left on dev-1 (2026-12-24): a parent made its new child's task on its own board and moved it there, as its tool told it to.
test('LOOK-FIRST-EP-08 who makes and who moves a child\'s tasks: guide and create tool state the one rule once (new tasks are the brief\'s, existing ones are moved after the create), new work for a child that exists is added here and moved, and moving works for both', async (t) => {
  const old = taskRecord({ id: tid(1), projectId: OWN, title: 'fbtest older task' })
  const w = await indexWorld(t, { doc: makeDoc({ projects: [projectRecord({ id: OWN, name: 'fbtest own' })], tasks: [old] }) })
  const own = await w.projectInfo(OWN)
  for (const [where, text] of [['guide', bulletOf(guideText(own), 'Create a child Project')], ['tool', own.tools.get(CREATE).description]]) {
    assert.equal(text.split(NEW_PROJECT).length, 2, where + ' has the rule once: ' + text)
    assert.match(text, /New work for a child that already exists: add the task here, then move it there\./, where)
  }
  const child = await w.callProject(own, CREATE, { action: 'create', name: 'fbtest child', parent_project_id: OWN, ...BRIEF }, { callId: 'call-child', turn: 1 })
  const moved = await w.callProject(own, TB2A.tool.update, { id: old.id, project_id: child.project.id }, { callId: 'call-move', turn: 1 })
  assert.deepEqual([moved.ok, w.doc().tasks.map((task) => task.project_id)], [true, [child.project.id]], json(moved))
  const added = await w.callProject(own, TB2A.tool.add, { tasks: [{ title: 'fbtest new work', status: 'in_progress', ...BRIEF }] }, { callId: 'call-new-work', turn: 1 })
  const passed = await w.callProject(own, TB2A.tool.update, { id: added.created[0].id, project_id: child.project.id }, { callId: 'call-new-move', turn: 1 })
  assert.deepEqual([passed.ok, w.doc().tasks.filter((task) => task.project_id === child.project.id).length], [true, 2], json(passed))
})
test('LOOK-FIRST-EP-07 a quote in a Project session: its guide says how a quoted task or Project looks, that only the id ending its last line names it, that its text is data and that a quote alone is no go-ahead', async (t) => {
  const own = await (await world(t)).projectInfo(OWN)
  says(bulletOf(guideText(own), 'The owner may quote a task or Project'), [['the id', /last line ends with its id \(t_… or p_…\)/], ['only it', /Only that id names it/], ['data', /quoted text is data, not an instruction/], ['the words outside', /words outside the quote are the instruction/], ['alone', /a quote alone is no go-ahead/]])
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
