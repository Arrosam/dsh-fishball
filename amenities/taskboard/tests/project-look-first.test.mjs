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
    says(blocks[at].text, [['whose', /^Owner's words this Project was created from/], ['acted on', /already acted on/], ['own goal only', /do only this Project's own goal above/], ['others', /other Projects is not yours/], ['creates none', /do not create this or another Project/]])
    assert.deepEqual(blocks.slice(at + 1), words, 'the words themselves')
    assert.ok(blocks.slice(0, at).some((block) => block.text.includes(BRIEF.goal)), 'after the goal')
  }
})

// Duplicate tasks (the owner, 2026-12-24): a new Project's session makes the tasks of its brief at once; main then sent it the
// same request and it made them again. Both ends are told, and main once more in the create's own result.
const SAME = /same request/
test('LOOK-FIRST-EP-05 one request, main: guide, create tool and message tool say the brief holds the whole request with its tasks, that its session starts at once, and to send only something new', async (t) => {
  const main = await (await world(t)).mainInfo()
  const both = [['whole request', /whole request/], ['tasks included', /tasks included/], ['starts at once', /starts on it at once/], ['not again', SAME]]
  says(bulletOf(guideText(main), 'As main you are'), [...both, ['only something new', /only something new/]])
  says(main.tools.get(CREATE).description, both)
  assert.match(main.tools.get(TB2A.tool.projectMessage).description, /for something its brief does not already ask/)
})
test('LOOK-FIRST-EP-06 one request, Project session: before a task it reads its board, uses one that covers the request, finished ones too, knows main may repeat its brief, and repeats work only when clearly told; the add tool says the first of it, task sessions on and off', async (t) => {
  for (const taskSessions of [true, false]) {
    const own = await (await indexWorld(t, { doc: makeDoc({ projects: [projectRecord({ id: OWN, name: 'fbtest own' })] }), config: { taskSessions } })).projectInfo(OWN)
    says(bulletOf(guideText(own), 'Before you add a task'), [['reads first', /read your board/], ['finished too', /open or finished/], ['uses it', /use that one/], ['main repeats the brief', /what your brief already asked[^.]*same request/], ['clearly told', /only when you are clearly told to do it again/]])
    assert.match(own.tools.get(TB2A.tool.add).description, /First check that no task there, open or finished, already covers the request/, 'taskSessions ' + taskSessions)
  }
})
test('LOOK-FIRST-DT-01 the create result: once the session took the brief, `next` says it has it, starts now and needs no second message (a replay too); a start that failed says nothing of it', async (t) => {
  const w = await world(t)
  const create = (name, id) => w.callMain(CREATE, { action: 'create', name, ...BRIEF }, { callId: id, turn: 1 })
  for (const label of ['created', 'replayed']) says((await create('fbtest next', 'call-next')).next ?? '', [[label + ': has it', /has this brief/], [label + ': now', /starts on it now/], [label + ': not again', SAME]])
  w.planEnsure(() => ({ reject: 'project-session-unavailable' }))
  const failed = await create('fbtest next failed', 'call-next-failed')
  assert.deepEqual([failed.handoff.ok, Object.hasOwn(failed, 'next')], [false, false], json(failed))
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
