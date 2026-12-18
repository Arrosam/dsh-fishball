/**
 * U13b (直接聊天不向主同步; DESIGN §41.2 Q7/Q8 boundaries) package/system tests on a booted DSH with fishball-core
 * and its declared fishball-taskboard dependency, the real asks routes, wake queue, task Sessions, task record and
 * prompt registry; only the scripted model is a harness. Expectations come from the U13b requirements, not from
 * implementation details:
 * - U13b-1: two consecutive owner direct chats in task A with unique facts and different reply markers stay in
 *   A's history; main starts no turn and main history, wake queue and later main requests carry no chat text.
 * - U13b-2: unrelated progress written into A's task record is retrievable by main through taskView/taskboard_read
 *   and the board read; neither the task record, stored board, main's dynamic context nor main's requests carry
 *   the private chat facts.
 * - U13b-3: A files an independent card and formally closes it; retrying the same submission and close changes
 *   nothing. Only that card's title/question/answer group enters main's durable record, with no extra main turn;
 *   main's next natural request carries the copy once before the owner prompt and no same-round task chat. The
 *   copy source is distinguishable from real owner input, ownerInputBlocks keeps only real owner input, and a task
 *   card answer delivered as a task wake is not ordinary chat.
 * - Boundary: a mixed task-lane wake carrying an unrelated board notice and a card answer excludes the notice
 *   block from ownerInputBlocks and from main's copy.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { until } from 'fishball-test-helpers/wait'
import {
  U13B, answerCopiesOf, assertMainCarriesNone, assertNoMarkers, bootU13b, cardRound, closeDeck, contentText, count,
  createQuietTask, eventText, fileTaskCard, mainState, mainTool, marker, nativesOf, ownerInputOf,
  postAnswer, promptContextsOf, readStoredBoard, recordsOf, sessionLog, submissionOf, text,
  turnOfEvent, twoDirectChats, waitForRecord, waitForWake, wakeItems, wakeOrigins,
} from './u13b/support.mjs'

const OPTIONS = Object.freeze({ timeout: U13B.budget.testMs })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const directUserMessages = (log) => log.filter((e) => e.type === U13B.dsh.userMessage && e.data?.source?.kind === 'user')
const copyNativesFor = (natives, copyId) => natives.filter((n) => n.data?.id === U13B.native.idPrefix + copyId || n.data?.source?.copyId === copyId)

test('U13b-1 two consecutive owner direct chats stay in the task history; main starts no turn and its history, wake queue and later requests carry none of them', OPTIONS, async (t) => {
  const { h, main } = await bootU13b(t)
  const task = await createQuietTask(h, 'U13b-1')
  const before = await mainState(h, main)
  assert.deepEqual(before.nextTurn, [], 'precondition: main inbox next turn is empty')
  assert.deepEqual(before.nextStep, [], 'precondition: main inbox next step is empty')

  const { facts, replies } = await twoDirectChats(h, task, 'U13b-1')
  const markers = [...facts, ...replies]

  // Task A's history holds both exchanges, in order, with distinct reply markers.
  const logA = await sessionLog(h, task.sessionId)
  const users = directUserMessages(logA)
  assert.deepEqual(users.map((e) => contentText(e.data.content)), facts, 'task A history holds both owner direct chat facts in order')
  const replyEvent = (needle) => logA.find((e) => e.type === 'assistant/message' && eventText(e).includes(needle))
  const [reply1, reply2] = replies.map((reply) => replyEvent(reply))
  assert.ok(reply1 && reply2, 'task A history holds both assistant reply markers')
  assert.ok(logA.indexOf(users[0]) < logA.indexOf(reply1) && logA.indexOf(reply1) < logA.indexOf(users[1]) && logA.indexOf(users[1]) < logA.indexOf(reply2), 'the two exchanges are ordered fact1, reply1, fact2, reply2')
  assert.notEqual(replies[0], replies[1], 'the two reply markers differ')

  // Main starts no turn, request or inbox entry from the chats, and receives no copy or chat text.
  await sleep(U13B.budget.quietMs)
  const afterChats = await mainState(h, main)
  assert.deepEqual(afterChats.turns, before.turns, 'the task direct chats start no main turn')
  assert.equal(afterChats.requests, before.requests, 'the task direct chats make no main model request')
  assertNoMarkers([...afterChats.nextTurn, ...afterChats.nextStep], markers, 'main inbox after task chats')
  await assertMainCarriesNone(h, main, markers, 'after task direct chats')
  assert.deepEqual(await recordsOf(h, main), [], 'no knowledge copy record for a task direct chat')
  assert.deepEqual(await nativesOf(h, main), [], 'no native copy message for a task direct chat')

  // A later natural main request (the owner asking main) still carries no chat text, paraphrase or summary.
  const ask = marker('u13b-1 owner asks main')
  const requests = await h.call('turn', { sessionId: main, text: ask })
  assert.ok(requests.length >= 1, 'the owner prompt reaches main')
  assert.ok(requests[0].last.some((m) => m.text.includes(ask)), 'main\'s first request carries the owner prompt')
  for (const request of requests) assertNoMarkers(request, markers, 'main model request after task chats')
  await assertMainCarriesNone(h, main, markers, 'after the later main request')
  const afterAsk = await mainState(h, main)
  assert.equal(afterAsk.turns.length, before.turns.length + 1, 'only the owner\'s later natural request starts a main turn')
  assert.equal(afterAsk.requests, before.requests + requests.length, 'only that request\'s model calls are added')
  t.diagnostic(JSON.stringify({ case: 'U13b-1', taskTurns: logA.filter((e) => e.type === U13B.dsh.turnStart).length, mainTurnsBefore: before.turns.length, mainTurnsAfterChats: afterChats.turns.length, mainRequestsBefore: before.requests, mainRequestsAfterChats: afterChats.requests }))
})

test('U13b-2 main retrieves unrelated task progress through the task record; the record, dynamic context and main requests carry none of the private chat', OPTIONS, async (t) => {
  const { h, main } = await bootU13b(t)
  const task = await createQuietTask(h, 'U13b-2')
  const { facts, replies } = await twoDirectChats(h, task, 'U13b-2')
  const markers = [...facts, ...replies]

  // The task record right after the chats already carries none of the private chat facts (no auto-written chat/activity/note).
  const boardAfterChats = await h.request(U13B.route.board)
  assert.equal(boardAfterChats.status, U13B.route.ok, 'GET board after task chats: ' + boardAfterChats.text)
  assertNoMarkers(boardAfterChats.json, markers, 'task record after direct chats')
  assertNoMarkers(await readStoredBoard(h), markers, 'stored task record after direct chats')

  // Unrelated progress is written into A's task record (not a chat message).
  const progress = marker('u13b-2 progress')
  const updated = await mainTool(h, U13B.tools.update, { id: task.taskId, note: progress })
  assert.equal(updated.ok, true, 'taskboard_update updates A')
  assert.equal(updated.task?.id, task.taskId, 'the updated card is A')
  assert.equal(updated.task?.note, progress, 'A\'s task record stores the progress')

  // Seed an unrelated dependency so main's dynamic board context is non-empty while the test runs.
  const dependent = await createQuietTask(h, 'U13b-2 dependent', { dependencyOn: task.taskId })
  const contexts = await promptContextsOf(h, main)
  assert.ok(contexts.some((c) => typeof c.text === 'string' && c.text.length > 0), 'main has a non-empty dynamic context: ' + JSON.stringify(contexts))
  assert.ok(contexts.some((c) => c.text.includes(task.taskId) || c.text.includes(dependent.taskId)), 'the dynamic context names the board task/dependency')
  assertNoMarkers(contexts, markers, 'main dynamic context')

  // The owner asks main; main reads A's task record through taskboard_read in that natural turn.
  const ask = marker('u13b-2 owner asks main')
  const requests = await h.call('turn', { sessionId: main, scripts: [[{ tool: U13B.tools.read, args: { taskIds: [task.taskId] } }]], text: ask })
  assert.ok(requests.length >= 2, 'the owner turn calls taskboard_read and continues to a final step: ' + requests.length)
  assert.ok(requests.some((r) => r.last.some((m) => m.role === 'tool' && m.text.includes(progress))), 'a main model request carries the task-record tool result with progress')
  for (const request of requests) assertNoMarkers(request, markers, 'main model request asking for progress')

  const log = await sessionLog(h, main)
  assert.ok(log.some((e) => e.type === 'tool/result' && JSON.stringify(e.data).includes(progress)), 'main\'s durable log records the taskboard_read result with progress')
  const parsedToolResults = log.filter((e) => e.type === 'tool/result').map((e) => eventText(e)).map((toolText) => { try { return JSON.parse(toolText) } catch { return null } })
  const readResult = parsedToolResults.find((value) => Array.isArray(value?.tasks) && value.tasks.some((item) => item.id === task.taskId))
  assert.ok(readResult, 'the taskboard_read tool result is durable in main\'s log')
  const readTask = readResult.tasks.find((item) => item.id === task.taskId)
  assert.equal(readResult.ok, true, 'taskboard_read succeeds')
  assert.equal(readTask?.note, progress, 'taskView/taskboard_read returns the progress')
  assert.equal(readTask?.title, task.title, 'taskView/taskboard_read returns the task title')
  assertNoMarkers(readResult, markers, 'taskView/taskboard_read record')

  // The public board read and the stored task record also hold the progress and no private chat facts.
  const board = await h.request(U13B.route.board)
  assert.equal(board.status, U13B.route.ok, 'GET board: ' + board.text)
  const boardTask = board.json?.tasks?.find((item) => item.id === task.taskId)
  assert.equal(boardTask?.note, progress, 'the board read returns the stored progress')
  assertNoMarkers(board.json, markers, 'board read JSON')
  const stored = await readStoredBoard(h)
  assert.ok(stored.includes(progress), 'the stored task record holds the progress')
  assertNoMarkers(stored, markers, 'stored task record')

  // The private chat facts are in neither the task record nor main's dynamic context/history/queue/requests.
  await assertMainCarriesNone(h, main, markers, 'after progress lookup')
  const oi = await ownerInputOf(h, main, (await mainState(h, main)).turns.at(-1).turn)
  assert.deepEqual(oi, [text(ask)], 'main\'s owner input is only the owner\'s prompt, not the task chat')
  t.diagnostic(JSON.stringify({ case: 'U13b-2', progressInRead: readTask?.note === progress, progressInBoard: boardTask?.note === progress, dynamicContextNames: contexts.filter((c) => c.text.length > 0).map((c) => c.name) }))
})

test('U13b-3 a task card\'s formal close copies only its title/question/answer to main once with no extra main turn; the next natural request carries one copy and no same-round chat; retries do not duplicate', OPTIONS, async (t) => {
  const { h, main } = await bootU13b(t)
  const task = await createQuietTask(h, 'U13b-3')
  const question = { id: 'u13b-q-' + randomUUID().slice(0, 8), question: marker('u13b-3 card question'), options: [{ label: marker('u13b-3 card answer') }] }
  const answerText = question.options[0].label
  const cardId = await fileTaskCard(h, task, [question])
  const round = await cardRound(h, task, cardId)
  assert.equal(round.card.version, round.version, 'the frame names the card version')

  // Same-round task direct chat while the card is open: it must not enter main or the card's copy.
  const chatText = marker('u13b-3 same-round chat')
  const chatReply = marker('u13b-3 same-round reply')
  const chatRequests = await h.call('turn', { sessionId: task.sessionId, scripts: [[{ text: chatReply }]], text: chatText })
  assert.ok(chatRequests.some((r) => r.texts.includes(chatText)), 'the task receives the same-round direct chat')

  const beforeClose = await mainState(h, main)
  const body = submissionOf(task, round, cardId, [{ id: question.id, selected: [answerText] }])
  const first = await postAnswer(h, body)
  assert.equal(first.status, U13B.route.ok, 'the owner answer POST is accepted: ' + JSON.stringify(first))
  assert.deepEqual(first.json, U13B.route.closedByAnswer, 'the last answer formally closes the round')

  const foundRecords = await waitForRecord(h, main, question.question)
  assert.equal(foundRecords.length, 1, 'one durable copy record for the answered question: ' + JSON.stringify(foundRecords))
  const [record] = foundRecords
  assert.equal(record.ignorable, true, 'the copy record is an ignorable plugin record')
  assert.deepEqual(record.data, {
    version: U13B.copy.version, copyId: record.data.copyId, mainSessionId: main, taskId: task.taskId, title: task.title,
    sessionId: task.sessionId, deckId: round.deckId, cardId, questionId: question.id, question: question.question, selected: [answerText],
  }, 'only that card\'s title/question/answer group (with its copy identity) is recorded')
  assertNoMarkers(record, [chatText, chatReply], 'main durable copy record')

  // The close starts no main turn, request, inbox entry or native copy; the copy is queryable at once.
  await sleep(U13B.budget.quietMs)
  const afterClose = await mainState(h, main)
  assert.deepEqual(afterClose.turns, beforeClose.turns, 'closing the card starts no main turn')
  assert.equal(afterClose.requests, beforeClose.requests, 'closing the card starts no main model request')
  assertNoMarkers([...afterClose.nextTurn, ...afterClose.nextStep], [question.question, answerText, chatText, chatReply], 'main inbox after close')
  assert.deepEqual(await copyNativesFor(await nativesOf(h, main), record.data.copyId), [], 'not converted without a natural request')
  const listedBefore = (await answerCopiesOf(h, main)).filter((i) => i.copyId === record.data.copyId)
  assert.equal(listedBefore.length, 1, 'the copy is queryable in main before the next request')
  assert.deepEqual({ taskId: listedBefore[0].taskId, title: listedBefore[0].title, question: listedBefore[0].question, selected: listedBefore[0].selected, recordSeq: listedBefore[0].recordSeq, nativeSeq: listedBefore[0].nativeSeq }, { taskId: task.taskId, title: task.title, question: question.question, selected: [answerText], recordSeq: record.seq, nativeSeq: null }, 'answerCopies merges the pre-conversion copy')
  await assertMainCarriesNone(h, main, [chatText, chatReply], 'after card close')
  assert.deepEqual(await recordsOf(h, main), [record], 'still exactly one copy record')

  // The task receives the card answer as a task wake (not ordinary chat), and its history still holds the chat.
  const wake = await waitForWake(h, task.sessionId, (e) => JSON.stringify(e.data).includes(answerText) && wakeOrigins(e).includes(U13B.wake.cardAnswer), 'the task receives the card answer wake')
  await h.call('idle', { sessionId: task.sessionId })
  assert.equal(wake.data.source.kind, U13B.wake.kind, 'the card answer reaches the task as a fishball wake, not an ordinary owner chat message')
  assert.notEqual(wake.data.source.kind, 'user', 'the task wake source is not the user chat source')
  assert.ok(wakeOrigins(wake).includes(U13B.wake.cardAnswer) && wakeOrigins(wake).includes(U13B.wake.deckClose), 'the wake carries the card-answer and deck-close members')
  assert.ok(contentText(wake.data.content).includes(question.question) && contentText(wake.data.content).includes(answerText), 'the task wake carries the card answer')
  assertNoMarkers(wake, [chatText, chatReply], 'task card answer wake')
  const logTask = await sessionLog(h, task.sessionId)
  const chatUser = directUserMessages(logTask).find((e) => contentText(e.data.content) === chatText)
  assert.ok(chatUser, 'the task history keeps the same-round direct chat as an ordinary user message')
  const chatTurn = turnOfEvent(logTask, chatUser.seq)
  assert.deepEqual(await ownerInputOf(h, task.sessionId, chatTurn), [text(chatText)], 'the task direct chat is real owner input in the task turn')
  const wakeTurn = turnOfEvent(logTask, wake.seq)
  const wakeInput = await ownerInputOf(h, task.sessionId, wakeTurn)
  const wakeInputText = wakeInput.map((b) => b.text ?? '').join('\n')
  assert.ok(wakeInputText.includes(question.question) && wakeInputText.includes(answerText), 'the task wake turn\'s owner input is the card answer')
  assert.ok(!wakeInputText.includes(chatText) && !wakeInputText.includes(chatReply), 'the task wake turn does not treat the earlier direct chat as its answer input')

  // Main's next natural model request carries exactly one copy of the Q&A before the owner prompt, no chat.
  const beforeAsk = await mainState(h, main)
  const ownerAsk = marker('u13b-3 owner asks main')
  const requests = await h.call('turn', { sessionId: main, text: ownerAsk })
  assert.ok(requests.length >= 1, 'the owner prompt reaches main')
  const nativesAfter = copyNativesFor(await nativesOf(h, main), record.data.copyId)
  assert.equal(nativesAfter.length, 1, 'one native copy message for the copyId: ' + JSON.stringify(nativesAfter))
  const [native] = nativesAfter
  assert.equal(native.data.id, U13B.native.idPrefix + record.data.copyId, 'native copy message id')
  assert.equal(native.data.role, U13B.native.role, 'native copy role')
  assert.deepEqual(native.data.source, { kind: U13B.native.sourceKind, copyId: record.data.copyId }, 'native copy source names the copy')
  assert.notEqual(native.data.source.kind, 'user', 'the copy source is distinguishable from real owner input')
  assert.equal(native.data.content.length, 1, 'one text block for the copy')
  const nativeText = native.data.content[0].text
  for (const part of [task.taskId, task.title, question.question, answerText]) assert.equal(count(nativeText, part), 1, 'the native copy names ' + part + ' exactly once: ' + JSON.stringify(nativeText))
  assertNoMarkers(native, [chatText, chatReply], 'native copy message')
  for (const request of requests) {
    assert.equal(count(request.texts, question.question), 1, 'the next natural request carries the question exactly once')
    assert.equal(count(request.texts, answerText), 1, 'the next natural request carries the answer exactly once')
    assertNoMarkers(request, [chatText, chatReply], 'main next natural request')
  }
  assert.ok(requests[0].last.some((m) => m.source === U13B.native.sourceKind && m.text.includes(question.question) && m.text.includes(answerText)), 'the copy is a user-role message before the owner prompt')
  const copyIndex = requests[0].last.findIndex((m) => m.source === U13B.native.sourceKind)
  const ownerIndex = requests[0].last.findIndex((m) => m.source === 'user' && m.text.includes(ownerAsk))
  assert.ok(copyIndex >= 0 && ownerIndex > copyIndex, 'the copy precedes the owner prompt: ' + JSON.stringify(requests[0].last.map((m) => [m.source, m.text.slice(0, 30)])))
  const afterAsk = await mainState(h, main)
  assert.equal(afterAsk.turns.length, beforeAsk.turns.length + 1, 'only the owner\'s natural request starts a turn; the copy starts none')
  assert.deepEqual(await ownerInputOf(h, main, afterAsk.turns.at(-1).turn), [text(ownerAsk)], 'same-round task chat and the knowledge copy are not main\'s new owner input')

  // Retrying the same submission and the close, before and after conversion, changes nothing.
  const retryBefore = await postAnswer(h, body)
  assert.equal(retryBefore.status, U13B.route.ok, 'the repeated submission answers the original result')
  assert.deepEqual(retryBefore.json, first.json, 'the repeated submission returns the original receipt')
  const closeRetry = await closeDeck(h, task.sessionId, round.deckId)
  assert.equal(closeRetry.status, U13B.route.ok, 'the repeated deck-close is accepted')
  assert.deepEqual(closeRetry.json, U13B.route.closed, 'the repeated close answers closed without a second marker')
  await sleep(U13B.budget.quietMs)
  assert.deepEqual(await recordsOf(h, main), [record], 'retries add no copy record')
  assert.deepEqual(await copyNativesFor(await nativesOf(h, main), record.data.copyId), [native], 'retries add no native copy message')
  const afterRetry = await mainState(h, main)
  assert.deepEqual(afterRetry.turns, afterAsk.turns, 'retries start no main turn')
  assert.equal(afterRetry.requests, afterAsk.requests, 'retries make no main model request')
  const merged = (await answerCopiesOf(h, main)).filter((i) => i.copyId === record.data.copyId)
  assert.equal(merged.length, 1, 'one merged answerCopies item after conversion')
  assert.deepEqual({ recordSeq: merged[0].recordSeq, nativeSeq: merged[0].nativeSeq }, { recordSeq: record.seq, nativeSeq: native.seq }, 'record and native message merged into one item')
  assertNoMarkers(merged, [chatText, chatReply], 'answerCopies item')

  const laterRequests = await h.call('turn', { sessionId: main, text: marker('u13b-3 later owner prompt') })
  for (const request of laterRequests) {
    assert.equal(count(request.texts, question.question), 1, 'a later main request still holds the question once')
    assert.equal(count(request.texts, answerText), 1, 'a later main request still holds the answer once')
    assertNoMarkers(request, [chatText, chatReply], 'main later request')
  }
  assert.deepEqual(await recordsOf(h, main), [record], 'still one copy record after the later request')
  assert.deepEqual(await copyNativesFor(await nativesOf(h, main), record.data.copyId), [native], 'still one native copy after the later request')
  await assertMainCarriesNone(h, main, [chatText, chatReply], 'after conversion and retries')
  t.diagnostic(JSON.stringify({ case: 'U13b-3', record: record.seq, native: native.seq, firstRequestCopies: { question: count(requests[0].texts, question.question), answer: count(requests[0].texts, answerText) }, mainTurnsAfterClose: afterClose.turns.length - beforeClose.turns.length }))
})

test('U13b boundary: a task-lane mixed wake carrying an unrelated board notice and a card answer excludes the notice block from ownerInputBlocks and from main\'s copy', OPTIONS, async (t) => {
  const { h, main } = await bootU13b(t)
  const task = await createQuietTask(h, 'U13b-4')
  const question = { id: 'u13b-q-' + randomUUID().slice(0, 8), question: marker('u13b-4 card question'), options: [{ label: marker('u13b-4 card answer') }] }
  const answerText = question.options[0].label
  const cardId = await fileTaskCard(h, task, [question])
  const round = await cardRound(h, task, cardId)
  const chatText = marker('u13b-4 held chat')
  const chatReply = marker('u13b-4 held reply')
  const noticeText = marker('u13b-4 unrelated notice')

  // Hold A's direct-chat turn so the board addition and the card answer wait together on A's lane.
  await h.call('startTurn', { sessionId: task.sessionId, scripts: [[{ text: chatReply }]], holdAt: 1, text: chatText })
  await waitUntil(() => h.call('held', { sessionId: task.sessionId }), 'the task direct-chat turn is held open')
  const appended = await mainTool(h, U13B.tools.append, { id: task.taskId, text: noticeText })
  assert.equal(appended.ok, true, 'taskboard_append succeeds')
  assert.equal(appended.addition?.text, noticeText, 'the unrelated notice is written to the task record')
  const beforeAnswer = await mainState(h, main)
  const body = submissionOf(task, round, cardId, [{ id: question.id, selected: [answerText] }])
  const answered = await postAnswer(h, body)
  assert.equal(answered.status, U13B.route.ok, 'the owner answer POST is accepted')
  assert.deepEqual(answered.json, U13B.route.closedByAnswer, 'the last answer formally closes the round')
  const [record] = await waitForRecord(h, main, question.question)
  assert.ok(record, 'the formal close writes one copy record while A\'s turn is held')
  assertNoMarkers(record, [chatText, chatReply, noticeText], 'copy record of the mixed-wake close')
  const afterAnswer = await mainState(h, main)
  assert.deepEqual(afterAnswer.turns, beforeAnswer.turns, 'the close starts no main turn while A is held')
  assert.equal(afterAnswer.requests, beforeAnswer.requests, 'the close starts no main request while A is held')

  await h.call('release', { sessionId: task.sessionId })
  await h.call('idle', { sessionId: task.sessionId })
  const wake = await waitForWake(h, task.sessionId, (e) => JSON.stringify(e.data).includes(noticeText) && JSON.stringify(e.data).includes(answerText), 'A receives one mixed wake carrying the unrelated notice and the card answer')
  await h.call('idle', { sessionId: task.sessionId })
  assert.equal(wake.data.source.kind, U13B.wake.kind, 'the card answer arrives as a task wake')
  const origins = wakeOrigins(wake)
  assert.ok(origins.includes(U13B.wake.board) && origins.includes(U13B.wake.cardAnswer) && origins.includes(U13B.wake.deckClose), 'the wake holds an unrelated board notice, the card answer and the close: ' + JSON.stringify(origins))
  const items = wakeItems(wake)
  const answerItem = items.find((item) => item.origin === U13B.wake.cardAnswer)
  assert.ok(answerItem && Array.isArray(answerItem.blocks), 'the card answer member carries its block range')
  const answerBlocks = wake.data.content.slice(...answerItem.blocks)
  assert.ok(answerBlocks.some((b) => String(b?.text ?? '').includes(answerText)), 'the answer block range holds the answer')
  assert.ok(answerBlocks.every((b) => !String(b?.text ?? '').includes(noticeText)), 'the answer block range excludes the unrelated notice block')

  const logA = await sessionLog(h, task.sessionId)
  const wakeTurn = turnOfEvent(logA, wake.seq)
  const mixedInput = await ownerInputOf(h, task.sessionId, wakeTurn)
  const mixedInputText = mixedInput.map((b) => b.text ?? '').join('\n')
  assert.ok(mixedInput.length > 0, 'the mixed wake turn yields the card answer as owner input')
  assert.ok(mixedInputText.includes(question.question) && mixedInputText.includes(answerText), 'ownerInputBlocks returns the card answer blocks')
  assert.ok(!mixedInputText.includes(noticeText), 'ownerInputBlocks excludes the unrelated notice block')
  assert.ok(!mixedInputText.includes(chatText) && !mixedInputText.includes(chatReply), 'ownerInputBlocks excludes the same-round direct chat')
  const chatUser = directUserMessages(logA).find((e) => contentText(e.data.content) === chatText)
  assert.ok(chatUser, 'A\'s history holds the held direct chat as an ordinary owner message')
  assert.deepEqual(await ownerInputOf(h, task.sessionId, turnOfEvent(logA, chatUser.seq)), [text(chatText)], 'the held direct chat is the direct-chat turn\'s only owner input')

  // Main's copy record and native conversion carry only the card Q&A, never the notice or chat.
  await assertMainCarriesNone(h, main, [chatText, chatReply], 'after the mixed wake')
  assert.deepEqual(await recordsOf(h, main), [record], 'still one copy record for the card')
  const ownerAsk = marker('u13b-4 owner asks main')
  const requests = await h.call('turn', { sessionId: main, text: ownerAsk })
  const natives = copyNativesFor(await nativesOf(h, main), record.data.copyId)
  assert.equal(natives.length, 1, 'one native copy after the mixed wake')
  const nativeText = natives[0].data.content[0].text
  assert.ok(nativeText.includes(question.question) && nativeText.includes(answerText) && nativeText.includes(task.title), 'the native copy holds the card title, question and answer')
  assertNoMarkers(natives[0], [chatText, chatReply, noticeText], 'native copy after the mixed wake')
  for (const request of requests) {
    assert.equal(count(request.texts, question.question), 1, 'the next natural request holds the question once')
    assert.equal(count(request.texts, answerText), 1, 'the next natural request holds the answer once')
    assertNoMarkers(request, [chatText, chatReply], 'main request after the mixed wake')
  }
  const afterAsk = await mainState(h, main)
  assert.deepEqual(await ownerInputOf(h, main, afterAsk.turns.at(-1).turn), [text(ownerAsk)], 'main\'s owner input is only the owner prompt')
  t.diagnostic(JSON.stringify({ case: 'U13b-mixed', origins, mixedInputLength: mixedInput.length, noticeExcluded: !mixedInputText.includes(noticeText), answerIncluded: mixedInputText.includes(answerText) }))
})

/** Waits for a boolean world call with the harness poll budget. */
async function waitUntil(fn, where) {
  const ok = await until(fn, U13B.budget.untilMs, U13B.budget.pollMs)
  assert.ok(ok, where)
  return true
}
