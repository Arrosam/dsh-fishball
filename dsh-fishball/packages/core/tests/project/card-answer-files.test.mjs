/**
 * A file attached in another conversation than the card's (card-answer defect 2), end to end: the ask deck's own model
 * builds the body from the real page frame, the real answer route takes it, and DSH's real upload service holds a receipt per
 * uploading Session (card-answer-world.mjs). From the requirements alone.
 * Requirements:
 *  R2.1 the body names uploadSessionId, the conversation whose composer holds the attachments, only when the answer carries
 *       some and that conversation is not the card's own Session.
 *  R2.2 receipts resolve in that Session only; the durable file block is delivered to the card's own Session, never to the
 *       uploader's: every card answered from main, a Project's own, descendant-Project and task cards from its conversation.
 *  R2.3 a receipt of another Session than the one named (the card's own when none is) → 400 {ok: false, code:
 *       'invalid-arguments', reason: 'file-unavailable'}; so is a named Session whose deck does not show the card (unknown,
 *       another task's, a sibling or child Project), even with its own valid receipt; nothing written. A malformed
 *       uploadSessionId → 400 invalid-arguments. Inline images need no upload.
 *  G3 the named conversation stops showing the card while the files are being admitted (the card's task moves out of its
 *       subtree), the card's issuer still valid → the same refusal; without the move the held send is taken.
 *  R2.4 an exact retry answers the original result; the same submissionId with another uploadSessionId → 409 already-settled.
 * The former main is tests/asks/card-answer-former-main.test.mjs (its reset is not reachable through this host).
 * Techniques: DT FILES-DT-01 (issuer × answering conversation), DT FILES-DT-02 (named Session × receipt owner), EP
 * FILES-EP-01 (ineligible conversations), EP / BVA FILES-EP-02 (malformed values), EP FILES-EP-03 (images, mixed order), ST
 * FILES-ST-01 (sent → retried → another uploader → delivered → retried), ST FILES-ST-02 (held admission × the task moved).
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { P4 } from './p4-world.mjs'
import { sleep, uiModel } from './ps1-world.mjs'
import { ANSWER, json, sendOf, withAnswerWorld } from './card-answer-world.mjs'
import { imagePart } from '../t06/data.mjs'

const STATUS = ANSWER.status
/** Test data and the requirements' words. */
const FILES = Object.freeze({
  timeout: 180_000,
  field: 'uploadSessionId',
  id: 'fbtest-files-q',
  label: Object.freeze({ one: 'FBTEST This one', two: 'FBTEST Other' }),
  note: 'FBTEST see the log',
  unavailable: Object.freeze({ ok: false, code: 'invalid-arguments', reason: 'file-unavailable' }),
  invalid: 'invalid-arguments',
  settled: 'already-settled',
  unknownSession: 'session-fbtest-files-unknown',
})
const question = () => ({ id: FILES.id, question: 'FBTEST-FILES which log?', options: [{ label: FILES.label.one }, { label: FILES.label.two }] })
const GESTURE = Object.freeze({ clicks: [FILES.label.one] })
const DELIVERED = Object.freeze([Object.freeze({ id: FILES.id, selected: [FILES.label.one] })])

/**
 * The Project tree of every row, by name: `main`; `parent` with `child` (and its `grandchild`) and `sibling` beneath it;
 * `parentTask` and `parentTask2` of parent, `childTask` of child, `defaultTask` of the Default Project (main's); `outside`,
 * a Project beside parent.
 */
const TREE = Object.freeze({
  projects: Object.freeze([['parent', undefined], ['child', 'parent'], ['sibling', 'parent'], ['grandchild', 'child'], ['outside', undefined]]),
  tasks: Object.freeze([['parentTask', 'parent'], ['parentTask2', 'parent'], ['childTask', 'child'], ['defaultTask', undefined]]),
})
/** Runs `scenario(w, who)` over the part of the tree `names` needs; who[name] = {sessionId, taskId?}. */
function withTree(t, names, scenario) {
  return withAnswerWorld(t, async (w) => {
    const parents = new Map(TREE.projects)
    const needed = new Set(names)
    for (const [task, project] of TREE.tasks) if (needed.has(task) && project !== undefined) needed.add(project)
    for (const [project, parent] of [...TREE.projects].reverse()) if (needed.has(project) && parents.has(parent)) needed.add(parent)
    const who = { main: { sessionId: w.mainId } }
    const ids = {}
    for (const [name, parent] of TREE.projects.filter(([project]) => needed.has(project))) {
      const project = await w.createProject('fbtest files ' + name, ids[parent])
      ids[name] = project.id
      who[name] = { sessionId: project.sessionId, projectId: project.id }
    }
    for (const [name, project] of TREE.tasks.filter(([task]) => needed.has(task))) {
      const { taskId, taskSessionId } = await w.addTask(project === undefined ? P4.defaultProject : ids[project], 'fbtest files ' + name)
      who[name] = { sessionId: taskSessionId, taskId }
    }
    await scenario(w, who)
  })
}
/** The deck's own body for the card, answered in conversation `viewer` whose composer holds `parts`. */
async function deckBody(w, cardId, viewer, parts) {
  const entry = await w.entry(cardId, viewer)
  return uiModel().answerBodyOf(entry, sendOf(entry, GESTURE).wire, parts, viewer)
}
/** A body as the deck of the card's own conversation builds it, with `uploadSessionId` as given (undefined: left out). */
async function namedBody(w, cardId, issuer, parts, uploadSessionId) {
  const entry = await w.entry(cardId, w.mainId)
  const { [FILES.field]: _own, ...body } = uiModel().answerBodyOf(entry, sendOf(entry, GESTURE).wire, parts, issuer.sessionId)
  return { ...body, ...(uploadSessionId === undefined ? {} : { [FILES.field]: uploadSessionId }) }
}
const onCard = (t, w, issuer, name, run) => t.test(name, async () => {
  const cardId = await w.ask(issuer, [question()])
  try { await run(cardId) } finally { await w.retire(issuer, cardId) }
})
/** Refused with `status` and `expected`, nothing delivered to anyone of `who`, the card pending. */
async function assertRefused(w, who, cardId, body, expected, note) {
  const refused = await w.post(body)
  assert.deepEqual([refused.status, refused.json], [STATUS.badRequest, expected], note + ': ' + refused.text)
  await sleep(P4.wait.quietMs)
  assert.deepEqual(await w.pending(cardId), [FILES.id], note + ': still pending')
  for (const [name, { sessionId }] of Object.entries(who)) assert.deepEqual((await w.delivered(sessionId, cardId)).answers, [], note + ': nothing reached ' + name)
}

// ============================================================================ R2.1 / R2.2 who answers whose card (DT)
/** [the card's issuer, the conversation answering it]. */
const ANSWERED = Object.freeze([
  ['main', 'main'], ['parent', 'main'], ['child', 'main'], ['parentTask', 'main'], ['childTask', 'main'], ['defaultTask', 'main'],
  ['parent', 'parent'], ['child', 'parent'], ['grandchild', 'parent'], ['parentTask', 'parent'], ['childTask', 'parent'], ['childTask', 'child'],
])
test('FILES-DT-01 a file attached in the answering conversation goes with the answer to the card\'s own Session: issuer × conversation', { timeout: FILES.timeout }, async (t) => {
  await withTree(t, ANSWERED.flat(), async (w, who) => {
    for (const [issuer, viewer] of ANSWERED) {
      await onCard(t, w, who[issuer], issuer + '\'s card answered from ' + viewer + ' → 200, the file block in ' + issuer + '\'s message' + (issuer === viewer ? ', no uploadSessionId' : ', uploadSessionId ' + viewer), async (cardId) => {
        const { part, block } = await w.upload(who[viewer].sessionId, issuer + '-from-' + viewer + '.txt')
        const body = await deckBody(w, cardId, who[viewer].sessionId, [part])
        const posted = await w.post(body)
        assert.deepEqual([posted.status, posted.json], [STATUS.ok, ANSWER.accepted], posted.text)
        assert.deepEqual(await w.arrived(who[issuer].sessionId, cardId), { answers: DELIVERED, blocks: [block] }, 'delivered with its durable file block')
        assert.equal(body[FILES.field], issuer === viewer ? undefined : who[viewer].sessionId, 'the body names the uploading conversation')
        assert.equal(Object.hasOwn(body, FILES.field), issuer !== viewer, 'the field is left out for the card\'s own conversation')
        if (issuer !== viewer) assert.deepEqual(await w.delivered(who[viewer].sessionId, cardId), { answers: [], blocks: [] }, 'nothing to the uploader')
      })
    }
  })
})
test('FILES-DT-01 the card\'s own Session, named or not, holds the receipt', { timeout: FILES.timeout }, async (t) => {
  await withTree(t, ['parent', 'parentTask'], async (w, who) => {
    for (const issuer of ['main', 'parent', 'parentTask']) {
      for (const named of [false, true]) {
        await onCard(t, w, who[issuer], issuer + '\'s own receipt, uploadSessionId ' + (named ? 'its own Session' : 'left out') + ' → 200', async (cardId) => {
          const { sessionId } = who[issuer]
          const { part, block } = await w.upload(sessionId, issuer + '-own.txt')
          const posted = await w.post(await namedBody(w, cardId, who[issuer], [part], named ? sessionId : undefined))
          assert.deepEqual([posted.status, posted.json], [STATUS.ok, ANSWER.accepted], posted.text)
          assert.deepEqual(await w.arrived(sessionId, cardId), { answers: DELIVERED, blocks: [block] })
        })
      }
    }
  })
})

// ============================================================================ R2.3 whose receipt (DT)
/** [issuer, the Session named or null (left out), the Session that owns the receipt or null (no such receipt)]. */
const FOREIGN = Object.freeze([
  ['parent', null, 'main'], ['parentTask', null, 'main'], ['main', null, 'parent'],
  ['parent', 'main', 'parent'], ['parentTask', 'main', 'parentTask'], ['parentTask', 'parent', 'parentTask'],
  ['parentTask', 'parent', 'main'], ['parentTask', 'main', 'parent'], ['parent', 'main', null], ['parent', null, null],
])
test('FILES-DT-02 a receipt of another Session than the one named is refused 400 file-unavailable, the card\'s own included; the named one\'s then goes', { timeout: FILES.timeout }, async (t) => {
  await withTree(t, FOREIGN.flat(), async (w, who) => {
    for (const [issuer, named, owner] of FOREIGN) {
      await onCard(t, w, who[issuer], issuer + '\'s card, uploadSessionId ' + (named ?? 'left out') + ', the receipt ' + (owner === null ? 'unknown' : owner + '\'s') + ' → refused, nothing written', async (cardId) => {
        const part = owner === null ? { type: ANSWER.block.file, receiptId: randomUUID() } : (await w.upload(who[owner].sessionId, 'foreign.txt')).part
        await assertRefused(w, who, cardId, await namedBody(w, cardId, who[issuer], [part], named === null ? undefined : who[named].sessionId), FILES.unavailable, 'a foreign receipt')
        const right = await w.upload(who[named ?? issuer].sessionId, 'right.txt')
        // All-or-nothing: one good receipt beside the foreign one changes nothing.
        await assertRefused(w, who, cardId, await namedBody(w, cardId, who[issuer], [right.part, part], named === null ? undefined : who[named].sessionId), FILES.unavailable, 'beside a good one')
        const posted = await w.post(await namedBody(w, cardId, who[issuer], [right.part], named === null ? undefined : who[named].sessionId))
        assert.equal(posted.status, STATUS.ok, 'the named Session\'s receipt: ' + posted.text)
        assert.deepEqual((await w.arrived(who[issuer].sessionId, cardId)).blocks, [right.block])
      })
    }
  })
})

// ============================================================================ R2.3 conversations that do not show the card (EP)
/** [issuer, the named conversation]: each uploads its own valid receipt. */
const INELIGIBLE = Object.freeze([
  ['main', 'parent'], ['main', 'defaultTask'], ['defaultTask', 'parent'],
  ['parent', 'child'], ['parent', 'sibling'], ['parent', 'parentTask'],
  ['child', 'sibling'], ['child', 'grandchild'], ['parentTask', 'parentTask2'], ['parentTask', 'child'], ['childTask', 'sibling'], ['childTask', 'parentTask'],
])
test('FILES-EP-01 a named conversation whose deck does not show the card is refused 400 file-unavailable even with its own valid receipt', { timeout: FILES.timeout }, async (t) => {
  await withTree(t, INELIGIBLE.flat(), async (w, who) => {
    for (const [issuer, named] of INELIGIBLE) {
      await onCard(t, w, who[issuer], issuer + '\'s card, uploadSessionId ' + named + ' → refused, nothing written', async (cardId) => {
        const { part } = await w.upload(who[named].sessionId, 'ineligible.txt')
        await assertRefused(w, who, cardId, await namedBody(w, cardId, who[issuer], [part], who[named].sessionId), FILES.unavailable, named)
      })
    }
    for (const [owner, issuer] of [['main', 'parent'], ['parent', 'parent']]) {
      await onCard(t, w, who[issuer], issuer + '\'s card, uploadSessionId of no Session, ' + owner + '\'s receipt → refused, nothing written', async (cardId) => {
        const { part } = await w.upload(who[owner].sessionId, 'unknown.txt')
        await assertRefused(w, who, cardId, await namedBody(w, cardId, who[issuer], [part], FILES.unknownSession), FILES.unavailable, 'an unknown Session')
      })
    }
  })
})

// ============================================================================ R2.3 malformed values (EP, BVA)
test('FILES-EP-02 a malformed uploadSessionId (blank, not a string) is refused 400 invalid-arguments, with attachments and without; the card stays pending', { timeout: FILES.timeout }, async (t) => {
  await withTree(t, ['parent'], async (w, who) => {
    for (const value of ['', '   ', '\n', null, 0, 5, true, {}, []]) {
      await onCard(t, w, who.parent, 'uploadSessionId ' + json(value), async (cardId) => {
        // The receipt is the card's own Session's: only the value can be what is refused.
        const { part } = await w.upload(who.parent.sessionId, 'malformed.txt')
        for (const parts of [[part], []]) {
          const refused = await w.post(await namedBody(w, cardId, who.parent, parts, value))
          assert.deepEqual([refused.status, refused.json?.ok, refused.json?.code], [STATUS.badRequest, false, FILES.invalid], parts.length + ' attachments: ' + refused.text)
          assert.deepEqual(await w.pending(cardId), [FILES.id])
        }
      })
    }
  })
})

// ============================================================================ R2.3 inline images (EP)
test('FILES-EP-03 inline images need no upload: alone from the card\'s own and from another conversation, and beside a file in order', { timeout: FILES.timeout }, async (t) => {
  await withTree(t, ['parent'], async (w, who) => {
    const image = imagePart('fbtest-shot.png')
    for (const viewer of ['parent', 'main']) {
      await onCard(t, w, who.parent, 'parent\'s card answered from ' + viewer + ' with an image → 200, the image block delivered', async (cardId) => {
        const posted = await w.post(await deckBody(w, cardId, who[viewer].sessionId, [image]))
        assert.equal(posted.status, STATUS.ok, posted.text)
        const { blocks } = await w.arrived(who.parent.sessionId, cardId)
        assert.deepEqual(blocks.map(({ type }) => type), [ANSWER.block.image])
      })
    }
    await onCard(t, w, who.parent, 'an image, a file and an image from main → 200, delivered in that order', async (cardId) => {
      const { part, block } = await w.upload(w.mainId, 'between.txt')
      const posted = await w.post(await deckBody(w, cardId, w.mainId, [image, part, imagePart('fbtest-second.png', 2, 1)]))
      assert.equal(posted.status, STATUS.ok, posted.text)
      const { blocks } = await w.arrived(who.parent.sessionId, cardId)
      assert.deepEqual(blocks.map(({ type }) => type), [ANSWER.block.image, ANSWER.block.file, ANSWER.block.image])
      assert.deepEqual(blocks[1], block)
    })
  })
})

// ============================================================================ R2.4 retries (ST)
test('FILES-ST-01 an exact retry answers the original result, before and after delivery; the same submissionId with another or no uploadSessionId → 409 already-settled; delivered once', { timeout: FILES.timeout }, async (t) => {
  await withTree(t, ['parentTask'], async (w, who) => {
    const cardId = await w.ask(who.parentTask, [question()])
    const { part, block } = await w.upload(w.mainId, 'retry.txt')
    const body = await deckBody(w, cardId, w.mainId, [part])
    const first = await w.post(body)
    assert.deepEqual([first.status, first.json], [STATUS.ok, ANSWER.accepted], first.text)
    const { [FILES.field]: _named, ...unnamed } = body
    const assertRetries = async (note) => {
      const again = await w.post(body)
      assert.deepEqual([again.status, again.json], [first.status, first.json], note + ': the exact retry')
      for (const other of [unnamed, { ...body, [FILES.field]: who.parent.sessionId }, { ...body, [FILES.field]: who.parentTask.sessionId }]) {
        const conflict = await w.post(other)
        assert.deepEqual([conflict.status, conflict.json?.code], [STATUS.conflict, FILES.settled], note + ', ' + json(other[FILES.field] ?? null) + ': ' + conflict.text)
      }
    }
    await assertRetries('before delivery')
    const once = { answers: DELIVERED, blocks: [block] }
    assert.deepEqual(await w.arrived(who.parentTask.sessionId, cardId), once)
    await assertRetries('after delivery')
    await sleep(P4.wait.quietMs)
    assert.deepEqual(await w.delivered(who.parentTask.sessionId, cardId), once, 'delivered once')
  })
})

// ============================================================================ G3 the board changes during admission (ST)
/** DSH's attachment store holding every prompt admission until `release()`; `entered` once one waits. */
function heldStore(w) {
  const store = w.raw.ctx.get('attachments')
  const admit = store.admitPromptContent
  const [entered, released] = [Promise.withResolvers(), Promise.withResolvers()]
  const put = (value) => Object.defineProperty(store, 'admitPromptContent', { configurable: true, get: () => value })
  put(async (parts) => { entered.resolve(); await released.promise; return admit(parts) })
  return { entered: entered.promise, release() { put(admit); released.resolve() } }
}
for (const moved of [false, true]) {
  test('FILES-ST-02 a task\'s card answered from its parent Project with a file; while DSH admits it ' + (moved ? 'the board moves the task to a Project outside → 400 file-unavailable, nothing written, the card pending; its new Project\'s file then goes' : 'nothing changes → 200, the block in the task\'s own Session'), { timeout: FILES.timeout }, async (t) => {
    await withTree(t, ['parentTask', 'outside'], async (w, who) => {
      const { parent, parentTask: task, outside } = who
      const cardId = await w.ask(task, [question()])
      const { part, block } = await w.upload(parent.sessionId, 'held.txt')
      const body = await deckBody(w, cardId, parent.sessionId, [part])
      assert.equal(body[FILES.field], parent.sessionId, 'precondition: the send names the parent Project\'s conversation')
      const store = heldStore(w)
      const sent = w.post(body)
      try {
        const early = await Promise.race([store.entered, sent])
        assert.equal(early, undefined, 'harness: answered before its file was admitted: ' + early?.text)
        if (moved) await w.updateTask(parent.projectId, task.taskId, { project_id: outside.projectId })
      } finally { store.release() }
      const answered = await sent
      if (!moved) {
        assert.deepEqual([answered.status, answered.json], [STATUS.ok, ANSWER.accepted], answered.text)
        assert.deepEqual(await w.arrived(task.sessionId, cardId), { answers: DELIVERED, blocks: [block] })
        assert.deepEqual(await w.delivered(parent.sessionId, cardId), { answers: [], blocks: [] }, 'nothing to the uploader')
        return
      }
      assert.deepEqual([answered.status, answered.json], [STATUS.badRequest, FILES.unavailable], answered.text)
      assert.deepEqual((await w.entries(cardId, parent.sessionId)).length, 0, 'the parent\'s deck no longer shows the card')
      await sleep(P4.wait.quietMs)
      assert.deepEqual(await w.pending(cardId), [FILES.id], 'still pending')
      for (const [name, { sessionId }] of Object.entries(who)) assert.deepEqual((await w.delivered(sessionId, cardId)).answers, [], 'nothing reached ' + name)
      const right = await w.upload(outside.sessionId, 'right.txt')
      const later = await w.post(await deckBody(w, cardId, outside.sessionId, [right.part]))
      assert.deepEqual([later.status, later.json], [STATUS.ok, ANSWER.accepted], 'a later correct send: ' + later.text)
      assert.deepEqual(await w.arrived(task.sessionId, cardId), { answers: DELIVERED, blocks: [right.block] })
    })
  })
}
