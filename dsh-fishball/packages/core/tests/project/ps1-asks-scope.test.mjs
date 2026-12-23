/**
 * PS1 W10 + audit-gap composition tests, written from the requirements only.
 *
 * Boots the real fishball-core main row with the real fishball-taskboard row bound through its real index.js
 * apply (ps1-world.mjs): the real board port feeds the real asks frame on core's page stream, and the real UI
 * asks model (viewerOf/entriesOf/roundsOf) reads that frame. Covers:
 * - W10: the real frame carries the Project tree/session mapping; a Project conversation resolves to its own
 *   and descendant Projects' Project-issued and task-issued cards; parent sees own+descendants, child excludes
 *   parent/sibling, unrelated sees only itself, task/unknown see none, main sees all incl Default; rounds are
 *   scoped by the issuer's live Project; Default p_default has no Project session.
 * - Audit gap: a task-issued card and its round carry the task's live current projectId read from the real board
 *   port, moves update live scope/viewers without changing the stored issue snapshot or version, and main sees all;
 *   windows already open receive the move itself (the sidebar's session lights, 2026-12-23).
 * - Audit gap: task-card Q&A silent copies are pinned at send to the owning Project session's log (non-Default)
 *   and to main's log for Default; answering from main/a parent Project does not redirect the copy to the viewer;
 *   a later move does not reroute an earlier round; one answer settles the card everywhere and duplicates/stale
 *   submissions are refused.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PS1, copyRecordsOf, entryCardIds, frameCardOf, roundOf, uiModel, withPs1World } from './ps1-world.mjs'
import { openAsks, waitFor } from './p4-world.mjs'

const P = PS1.defaultProject
const sorted = (list) => [...list].sort()
const roundIdsFor = (frame, viewer) => sorted(uiModel().roundsOf(frame, viewer).map((round) => round.sessionId))

test('PS1-W10-REAL-FRAME-01 real core frame + real TB port: UI viewer scope resolves the Project tree, own+descendant cards/rounds, no leakage, Main all incl Default', { timeout: 180000 }, async (t) => {
  await withPs1World(t, { taskSessions: true }, async (w) => {
    const root = await w.createProject('fbtest Root')
    const child = await w.createProject('fbtest Child', root.id)
    const grand = await w.createProject('fbtest Grand', child.id)
    const sibling = await w.createProject('fbtest Sibling', root.id)
    const other = await w.createProject('fbtest Other')
    const projects = { root, child, grand, sibling, other }

    const mainCardId = await w.mainCard('FBTEST-W10 main question?')
    const projectCards = {}
    for (const [name, project] of Object.entries(projects)) projectCards[name] = await w.projectCard(project.id, 'FBTEST-W10 ' + name + ' Project question?')
    const tasks = {}
    for (const [name, project] of Object.entries(projects)) {
      const task = await w.addTask(project.id, 'fbtest W10 task ' + name)
      assert.equal(typeof task.taskSessionId, 'string', 'opt-in task session exists for ' + name)
      const cardId = await w.taskCard(task, 'FBTEST-W10 ' + name + ' task question?')
      tasks[name] = { task, cardId }
    }
    const defaultTask = await w.addTask(P, 'fbtest W10 task Default')
    assert.equal(typeof defaultTask.taskSessionId, 'string', 'opt-in task session exists for Default task')
    const defaultTaskCardId = await w.taskCard(defaultTask, 'FBTEST-W10 Default task question?')

    const frame = await w.frame()
    assert.equal(frame.managerSessionId, w.mainId, 'frame manager is main')
    const board = await w.viewOf()
    const mapping = Array.isArray(frame.projects) ? frame.projects : null
    if (mapping && mapping.length > 0) {
      for (const expected of board.projects) {
        const entry = mapping.find((item) => item.id === expected.id)
        assert.ok(entry, 'frame.projects lists ' + expected.id + ': ' + JSON.stringify(mapping))
        assert.equal(entry.parent_project_id ?? null, expected.parent_project_id ?? null, 'parent_project_id of ' + expected.id)
        assert.equal(entry.projectSessionId ?? null, expected.projectSessionId ?? null, 'projectSessionId of ' + expected.id)
        assert.ok(Object.hasOwn(entry, 'id'), 'entry exposes id')
        assert.ok(Object.hasOwn(entry, 'parent_project_id'), 'entry exposes parent_project_id')
        assert.ok(Object.hasOwn(entry, 'projectSessionId'), 'entry exposes projectSessionId')
      }
      const defaultEntry = mapping.find((item) => item.id === P)
      assert.ok(defaultEntry, 'frame.projects lists p_default')
      assert.equal(defaultEntry.projectSessionId ?? null, null, 'Default p_default has no separate Project session')
    } else {
      const hasMapping = (frame.projectSessions && Object.keys(frame.projectSessions).length > 0) || (frame.viewers && Object.keys(frame.viewers).length > 0)
      assert.ok(hasMapping, 'the real frame carries a Project tree/session mapping')
    }

    const model = uiModel()
    assert.deepEqual(model.viewerOf(frame, w.mainId), { kind: 'all' }, 'main session is the all-cards viewer')
    const subtree = (project, names) => {
      const scope = model.viewerOf(frame, project.sessionId)
      assert.equal(scope.kind, 'subtree', project.name + ': Project session resolves to a subtree')
      assert.equal(scope.projectId, project.id, project.name + ': own projectId')
      assert.deepEqual(sorted(scope.projectIds), sorted(names.map((name) => projects[name].id)), project.name + ': own + descendant Project ids only')
    }
    subtree(root, ['root', 'child', 'grand', 'sibling'])
    subtree(child, ['child', 'grand'])
    subtree(grand, ['grand'])
    subtree(sibling, ['sibling'])
    subtree(other, ['other'])
    for (const project of Object.values(projects)) {
      const scope = model.viewerOf(frame, project.sessionId).projectIds
      assert.equal(scope.includes(P), false, project.name + ': never includes Default p_default')
    }
    assert.deepEqual(model.viewerOf(frame, 'fbtest-unknown-session'), { kind: 'none' }, 'unknown session has no deck scope')
    assert.deepEqual(model.viewerOf(frame, tasks.root.task.taskSessionId), { kind: 'none' }, 'task session has no deck scope')
    assert.deepEqual(model.viewerOf(frame, defaultTask.taskSessionId), { kind: 'none' }, 'Default task session has no deck scope')
    assert.deepEqual(model.viewerOf(frame, P), { kind: 'none' }, 'p_default is not a session')

    const mainCard = frameCardOf(frame, mainCardId, 'main card')
    assert.equal(mainCard.projectId, undefined, 'main card has no Project scope')
    for (const [name, cardId] of Object.entries(projectCards)) {
      const card = frameCardOf(frame, cardId, name + ' Project card')
      assert.deepEqual([card.sessionId, card.projectId, card.taskId], [projects[name].sessionId, projects[name].id, undefined], name + ' Project card issuer')
    }
    for (const [name, { task, cardId }] of Object.entries(tasks)) {
      const card = frameCardOf(frame, cardId, name + ' task card')
      assert.deepEqual([card.sessionId, card.taskId, card.projectId], [task.taskSessionId, task.taskId, projects[name].id], name + ' task card live scope')
    }
    const defaultCard = frameCardOf(frame, defaultTaskCardId, 'Default task card')
    assert.deepEqual([defaultCard.sessionId, defaultCard.taskId, defaultCard.projectId], [defaultTask.taskSessionId, defaultTask.taskId, P], 'Default task card scope is p_default')

    const cardIds = {
      main: mainCardId,
      defaultTask: defaultTaskCardId,
      ...Object.fromEntries(Object.entries(projectCards).map(([name, cardId]) => [name + 'Project', cardId])),
      ...Object.fromEntries(Object.entries(tasks).map(([name, { cardId }]) => [name + 'Task', cardId])),
    }
    const ALL = sorted(Object.values(cardIds))
    const idsFor = (viewer) => entryCardIds(frame, viewer)
    assert.deepEqual(idsFor(w.mainId), ALL, 'main sees every card incl main, Default and all Projects')
    assert.deepEqual(idsFor(root.sessionId), sorted([
      cardIds.rootProject, cardIds.childProject, cardIds.grandProject, cardIds.siblingProject,
      cardIds.rootTask, cardIds.childTask, cardIds.grandTask, cardIds.siblingTask,
    ]), 'root Project sees own + descendant Project and task cards only')
    assert.deepEqual(idsFor(child.sessionId), sorted([
      cardIds.childProject, cardIds.grandProject, cardIds.childTask, cardIds.grandTask,
    ]), 'child Project sees own + grandchild cards; never parent/sibling/unrelated/Default/main')
    assert.deepEqual(idsFor(grand.sessionId), sorted([cardIds.grandProject, cardIds.grandTask]), 'grandchild sees own cards only')
    assert.deepEqual(idsFor(sibling.sessionId), sorted([cardIds.siblingProject, cardIds.siblingTask]), 'sibling sees own cards only')
    assert.deepEqual(idsFor(other.sessionId), sorted([cardIds.otherProject, cardIds.otherTask]), 'unrelated Project sees only itself')
    for (const sessionId of [tasks.root.task.taskSessionId, defaultTask.taskSessionId, 'fbtest-unknown-session']) {
      assert.deepEqual(idsFor(sessionId), [], 'task/unknown conversation has no deck entries: ' + sessionId)
    }
    for (const entry of model.entriesOf(frame, root.sessionId)) {
      assert.equal(typeof entry.deckId, 'string', 'every in-scope root card is answerable at its issuer round: ' + JSON.stringify(entry.key))
    }

    // Rounds follow the issuer's live Project scope: main sees all rounds; a Project viewer only its subtree's.
    const allRounds = roundIdsFor(frame, w.mainId)
    for (const round of frame.decks) assert.ok(allRounds.includes(round.sessionId), 'main rounds include ' + round.sessionId)
    assert.ok(allRounds.includes(w.mainId), 'main round is listed for main')
    const rootExpectedRounds = sorted([
      root.sessionId, child.sessionId, grand.sessionId, sibling.sessionId,
      tasks.root.task.taskSessionId, tasks.child.task.taskSessionId, tasks.grand.task.taskSessionId, tasks.sibling.task.taskSessionId,
    ])
    assert.deepEqual(roundIdsFor(frame, root.sessionId), rootExpectedRounds, 'root rounds: own + descendants only, never main/other/Default')
    assert.deepEqual(roundIdsFor(frame, child.sessionId), sorted([
      child.sessionId, grand.sessionId, tasks.child.task.taskSessionId, tasks.grand.task.taskSessionId,
    ]), 'child rounds: own + grandchild only')
    assert.deepEqual(roundIdsFor(frame, grand.sessionId), sorted([grand.sessionId, tasks.grand.task.taskSessionId]), 'grandchild rounds')
    assert.deepEqual(roundIdsFor(frame, other.sessionId), sorted([other.sessionId, tasks.other.task.taskSessionId]), 'unrelated rounds')
    for (const viewer of [child.sessionId, grand.sessionId, sibling.sessionId, other.sessionId]) {
      assert.equal(roundIdsFor(frame, viewer).includes(w.mainId), false, 'Project rounds never include main round: ' + viewer)
    }
    assert.deepEqual(roundIdsFor(frame, tasks.root.task.taskSessionId), [], 'task conversation sees no rounds')
  })
})

test('PS1-W10-TASK-SCOPE-MOVE-01 task-issued card and round follow the task live current projectId on moves while stored version/snapshot stay unchanged; viewers follow live subtree', { timeout: 180000 }, async (t) => {
  await withPs1World(t, { taskSessions: true }, async (w) => {
    const root = await w.createProject('fbtest Root')
    const child = await w.createProject('fbtest Child', root.id)
    const grand = await w.createProject('fbtest Grand', child.id)
    const other = await w.createProject('fbtest Other')
    const task = await w.addTask(child.id, 'fbtest moving task')
    assert.equal(typeof task.taskSessionId, 'string')
    const cardId = await w.taskCard(task, 'FBTEST-W10 moving task question?')
    const initial = await w.frame()
    const card0 = frameCardOf(initial, cardId, 'moving task card')
    const version0 = card0.version
    assert.equal(card0.projectId, child.id, 'card live projectId starts at Child')
    assert.equal(roundOf(initial, task.taskSessionId).projectId, child.id, 'task round live projectId starts at Child')
    const model = uiModel()
    const sees = (frame, sessionId) => model.entriesOf(frame, sessionId).some((entry) => entry.card.cardId === cardId)
    assert.equal(sees(initial, w.mainId), true, 'main sees the task card')
    assert.equal(sees(initial, root.sessionId), true, 'root ancestor sees the task card')
    assert.equal(sees(initial, child.sessionId), true, 'child owner sees its task card')
    assert.equal(sees(initial, grand.sessionId), false, 'grandchild does not see a task in its parent Project')
    assert.equal(sees(initial, other.sessionId), false, 'unrelated Project does not see the task card')

    const state = async (expected) => {
      const frame = await w.frame((candidate) => candidate.cards.some((item) => item.cardId === cardId && item.projectId === expected))
      const card = frameCardOf(frame, cardId, 'moved task card')
      assert.equal(card.projectId, expected, 'live projectId is ' + expected)
      assert.equal(card.version, version0, 'stored issue snapshot/version unchanged after move (' + expected + ')')
      assert.equal(roundOf(frame, task.taskSessionId).projectId, expected, 'round live projectId is ' + expected)
      return frame
    }
    // child -> grandchild: source child owns the move; parent root and child still see it, grandchild gains it.
    await w.updateTask(child.id, task.taskId, { project_id: grand.id })
    let frame = await state(grand.id)
    assert.deepEqual([sees(frame, w.mainId), sees(frame, root.sessionId), sees(frame, child.sessionId), sees(frame, grand.sessionId), sees(frame, other.sessionId)], [true, true, true, true, false], 'child -> grandchild viewer truth table')
    assert.equal(roundIdsFor(frame, child.sessionId).includes(task.taskSessionId), true, 'child viewer includes the moved task round')
    assert.equal(roundIdsFor(frame, other.sessionId).includes(task.taskSessionId), false, 'unrelated viewer excludes the moved task round')

    // grandchild -> unrelated other: leaves the root subtree.
    await w.updateTask(grand.id, task.taskId, { project_id: other.id })
    frame = await state(other.id)
    assert.deepEqual([sees(frame, w.mainId), sees(frame, root.sessionId), sees(frame, child.sessionId), sees(frame, grand.sessionId), sees(frame, other.sessionId)], [true, false, false, false, true], 'grandchild -> unrelated viewer truth table')
    assert.equal(roundIdsFor(frame, root.sessionId).includes(task.taskSessionId), false, 'task moved out of the subtree leaves its viewer rounds')
    assert.equal(roundIdsFor(frame, other.sessionId).includes(task.taskSessionId), true, 'destination viewer gains the moved task round')
    assert.equal(roundIdsFor(frame, w.mainId).includes(task.taskSessionId), true, 'main still sees the moved task round')

    // unrelated other -> child: enters the root subtree under child.
    await w.updateTask(other.id, task.taskId, { project_id: child.id })
    frame = await state(child.id)
    assert.deepEqual([sees(frame, w.mainId), sees(frame, root.sessionId), sees(frame, child.sessionId), sees(frame, grand.sessionId), sees(frame, other.sessionId)], [true, true, true, false, false], 'other -> child viewer truth table')
    assert.equal(roundIdsFor(frame, child.sessionId).includes(task.taskSessionId), true, 'child viewer regains the task round')
    assert.equal(roundIdsFor(frame, other.sessionId).includes(task.taskSessionId), false, 'old destination no longer sees the task round')
  })
})

test('PS1-W10-LIVE-MOVE-01 two windows left open each receive one asks frame with the task card\'s new projectId when taskboard_update moves the task and nothing else changes; an unrelated note sends none', { timeout: 180000 }, async (t) => {
  await withPs1World(t, { taskSessions: true }, async (w) => {
    const from = await w.createProject('fbtest From')
    const to = await w.createProject('fbtest To')
    const task = await w.addTask(from.id, 'fbtest live move task')
    const cardId = await w.taskCard(task, 'FBTEST-LIVE where am I?')
    const windows = [await openAsks(t, w.raw), await openAsks(t, w.raw)]
    await w.quiet()
    for (const { frames } of windows) assert.equal(frameCardOf(frames.at(-1), cardId, 'task card').projectId, from.id, 'precondition: every window shows the task in From')
    const before = windows.map(({ frames }) => ({ count: frames.length, last: frames.at(-1) }))

    await w.updateTask(from.id, task.taskId, { project_id: to.id })
    for (const [i, { frames }] of windows.entries()) {
      await waitFor(() => frames.length > before[i].count, { label: 'window ' + (i + 1) + ' receives a frame for the move' })
      // Only where the task is now differs: the card's Project and its round's.
      const moved = (list) => list.map((item) => (item.taskId === task.taskId || item.sessionId === task.taskSessionId ? { ...item, projectId: to.id } : item))
      const { cards, decks, ...rest } = frames.at(-1)
      const { cards: cards0, decks: decks0, ...rest0 } = before[i].last
      assert.equal(frameCardOf(frames.at(-1), cardId, 'moved card').projectId, to.id, 'window ' + (i + 1) + ': the new Project')
      assert.deepEqual({ cards, decks, rest }, { cards: moved(cards0), decks: moved(decks0), rest: rest0 }, 'window ' + (i + 1) + ': nothing else changed')
    }
    await w.quiet()
    const settled = windows.map(({ frames }) => frames.length)
    assert.deepEqual(settled, before.map(({ count }) => count + 1), 'one frame each')
    await w.updateTask(to.id, task.taskId, { note: 'fbtest unrelated note' })
    await w.quiet()
    assert.deepEqual(windows.map(({ frames }) => frames.length), settled, 'a note sends no frame')
  })
})

test('PS1-W10-TASK-COPY-01 task-card Q&A silent copy pins at send to the owning Project session log (Default -> main), never the viewer; one answer settles everywhere; duplicates/stale refused; later move reroutes nothing', { timeout: 180000 }, async (t) => {
  await withPs1World(t, { taskSessions: true }, async (w) => {
    const A = await w.createProject('fbtest A')
    const B = await w.createProject('fbtest B', A.id)
    const taskA = await w.addTask(A.id, 'fbtest copy task A')
    const taskB = await w.addTask(B.id, 'fbtest copy task B')
    const taskDefault = await w.addTask(P, 'fbtest copy task Default')
    assert.ok(taskA.taskSessionId && taskB.taskSessionId && taskDefault.taskSessionId, 'opt-in task sessions exist')
    const cardA = await w.taskCard(taskA, 'FBTEST-COPY A question?')
    const cardB = await w.taskCard(taskB, 'FBTEST-COPY B question?')
    const cardDefault = await w.taskCard(taskDefault, 'FBTEST-COPY Default question?')
    let frame = await w.frame()
    const fCardA = frameCardOf(frame, cardA, 'A task card')
    const fCardB = frameCardOf(frame, cardB, 'B task card')
    const fCardDefault = frameCardOf(frame, cardDefault, 'Default task card')
    const roundA = roundOf(frame, taskA.taskSessionId)
    const roundB = roundOf(frame, taskB.taskSessionId)
    const roundDefault = roundOf(frame, taskDefault.taskSessionId)
    assert.deepEqual([fCardA.projectId, fCardA.sessionId], [A.id, taskA.taskSessionId], 'A task card issuer/live scope')
    assert.deepEqual([fCardB.projectId, fCardB.sessionId], [B.id, taskB.taskSessionId], 'B task card issuer/live scope')
    assert.deepEqual([fCardDefault.projectId, fCardDefault.sessionId], [P, taskDefault.taskSessionId], 'Default task card issuer/live scope')

    // Stale submission (wrong issuer round) is refused and leaves the card listed.
    const stale = await w.answer(fCardDefault, 'fbtest-stale-round', [{ id: fCardDefault.questions[0].id, selected: [], custom: 'stale' }])
    assert.equal(stale.status, 409, 'stale deckId refused as conflict: ' + stale.text)
    assert.equal(stale.json?.ok, false, 'stale refusal body: ' + stale.text)
    frame = await w.frame()
    assert.equal(frame.cards.some((card) => card.cardId === cardDefault), true, 'stale submission leaves the card open')

    // Answer A's task card (main and parent A viewer both see it); copy goes to A's Project log, never main/B.
    frame = await w.frame()
    assert.deepEqual([entryCardIds(frame, w.mainId).includes(cardA), entryCardIds(frame, A.sessionId).includes(cardA)], [true, true], 'main and owning Project A viewer see card A')
    const mainBefore = w.requestsOf(w.mainId)
    const aBefore = w.requestsOf(A.sessionId)
    const answeredA = await w.answer(frameCardOf(frame, cardA, 'A task card'), roundA.deckId, [{ id: fCardA.questions[0].id, selected: [], custom: 'FBTEST A answer' }])
    assert.equal(answeredA.status, 200, 'A task card answer accepted: ' + answeredA.text)
    assert.deepEqual([answeredA.json?.ok, answeredA.json?.queued], [true, true], 'A answer accepted: ' + answeredA.text)
    await waitFor(async () => copyRecordsOf(await w.logOf(A.sessionId)).some((copy) => copy.taskId === taskA.taskId), { label: 'copy record in owning Project A log' })
    const copyA = copyRecordsOf(await w.logOf(A.sessionId)).find((copy) => copy.taskId === taskA.taskId)
    assert.equal(copyA.mainSessionId, A.sessionId, 'copy pinned to owning Project A session, never main')
    assert.equal(copyA.projectId, A.id, 'copy names owning Project A')
    assert.equal(copyA.taskId, taskA.taskId)
    assert.equal(copyA.question, 'FBTEST-COPY A question?')
    assert.equal(copyRecordsOf(await w.logOf(w.mainId)).some((copy) => copy.taskId === taskA.taskId), false, 'non-Default copy never enters main log')
    assert.equal(copyRecordsOf(await w.logOf(B.sessionId)).some((copy) => copy.taskId === taskA.taskId), false, 'copy never enters another Project log')
    await w.quiet()
    assert.equal(w.requestsOf(w.mainId), mainBefore, 'silent copy does not wake main')
    assert.equal(w.requestsOf(A.sessionId), aBefore, 'silent copy does not wake the owning Project session')

    // Settled everywhere: the answered card leaves the frame and every viewer's deck; duplicate answer refused.
    frame = await w.frame()
    assert.equal(frame.cards.some((card) => card.cardId === cardA), false, 'answered card settled and gone from the global frame')
    for (const viewer of [w.mainId, A.sessionId, B.sessionId]) {
      assert.equal(entryCardIds(frame, viewer).includes(cardA), false, 'settled card gone from viewer deck: ' + viewer)
    }
    const duplicate = await w.answer(fCardA, roundA.deckId, [{ id: fCardA.questions[0].id, selected: [], custom: 'FBTEST A answer again' }])
    assert.equal(duplicate.status, 409, 'duplicate answer to a settled card refused as conflict: ' + duplicate.text)
    assert.equal(duplicate.json?.ok, false, 'duplicate refusal body: ' + duplicate.text)

    // B is a child Project: answering from main or parent A still pins the copy to B's own Project log.
    frame = await w.frame()
    assert.deepEqual([entryCardIds(frame, w.mainId).includes(cardB), entryCardIds(frame, A.sessionId).includes(cardB), entryCardIds(frame, B.sessionId).includes(cardB)], [true, true, true], 'main, parent A and B all see card B')
    const answeredB = await w.answer(frameCardOf(frame, cardB, 'B task card'), roundB.deckId, [{ id: fCardB.questions[0].id, selected: [], custom: 'FBTEST B answer' }])
    assert.equal(answeredB.status, 200, 'B task card answer accepted: ' + answeredB.text)
    await waitFor(async () => copyRecordsOf(await w.logOf(B.sessionId)).some((copy) => copy.taskId === taskB.taskId), { label: 'copy record in owning Project B log' })
    const copyB = copyRecordsOf(await w.logOf(B.sessionId)).find((copy) => copy.taskId === taskB.taskId)
    assert.deepEqual([copyB.mainSessionId, copyB.projectId], [B.sessionId, B.id], 'B copy pinned to owning Project B session')
    assert.equal(copyRecordsOf(await w.logOf(A.sessionId)).some((copy) => copy.taskId === taskB.taskId), false, 'parent viewer A gets no copy of B task')
    assert.equal(copyRecordsOf(await w.logOf(w.mainId)).some((copy) => copy.taskId === taskB.taskId), false, 'main gets no copy of B task')

    // Default task copy lands in main's log (Default's owning Project session is main).
    frame = await w.frame()
    assert.equal(entryCardIds(frame, w.mainId).includes(cardDefault), true, 'main sees the Default task card')
    assert.equal(entryCardIds(frame, A.sessionId).includes(cardDefault), false, 'Project A viewer never sees a Default task card')
    const mainBeforeDefault = w.requestsOf(w.mainId)
    const answeredDefault = await w.answer(frameCardOf(frame, cardDefault, 'Default task card'), roundDefault.deckId, [{ id: fCardDefault.questions[0].id, selected: [], custom: 'FBTEST Default answer' }])
    assert.equal(answeredDefault.status, 200, 'Default task card answer accepted: ' + answeredDefault.text)
    await waitFor(async () => copyRecordsOf(await w.logOf(w.mainId)).some((copy) => copy.taskId === taskDefault.taskId), { label: 'Default copy record in main log' })
    const copyDefault = copyRecordsOf(await w.logOf(w.mainId)).find((copy) => copy.taskId === taskDefault.taskId)
    assert.equal(copyDefault.mainSessionId, w.mainId, 'Default task copy pinned to main as root Project session')
    assert.equal(copyDefault.question, 'FBTEST-COPY Default question?')
    assert.equal(copyRecordsOf(await w.logOf(A.sessionId)).some((copy) => copy.taskId === taskDefault.taskId), false, 'non-Default Project gets no Default copy')
    assert.equal(copyRecordsOf(await w.logOf(B.sessionId)).some((copy) => copy.taskId === taskDefault.taskId), false, 'child Project gets no Default copy')
    await w.quiet()
    assert.equal(w.requestsOf(w.mainId), mainBeforeDefault, 'Default task answer copy does not wake main')

    // A later move of task A to B does not reroute the earlier round's copy from A to B or main.
    await w.updateTask(A.id, taskA.taskId, { project_id: B.id })
    const afterMove = await w.taskOf(taskA.taskId)
    assert.equal(afterMove.project_id, B.id, 'precondition: task A moved to B')
    assert.equal(copyRecordsOf(await w.logOf(A.sessionId)).filter((copy) => copy.taskId === taskA.taskId).length, 1, 'A keeps exactly its earlier copy after the move')
    assert.equal(copyRecordsOf(await w.logOf(B.sessionId)).some((copy) => copy.taskId === taskA.taskId), false, 'destination B gets no copy of the earlier round')
    assert.equal(copyRecordsOf(await w.logOf(w.mainId)).some((copy) => copy.taskId === taskA.taskId), false, 'main still holds no copy of the earlier non-Default round')
  })
})