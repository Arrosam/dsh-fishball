/**
 * P3 (Project-scoped question cards): black-box tests derived from the P3 requirements alone.
 * Only public module surfaces and existing test helpers/fakes are used; no real DSH home is touched.
 * Coverage:
 *  - card schema/issuer: Project cards {sessionId, projectId} (no taskId), task-card projectId snapshot/version,
 *    old stored cards without projectId, version covers issuer incl. projectId and is stable on task moves;
 *  - Project tools (projectToolDefinitions/projectToolFor/projectWithdrawToolFor): closure identity, extra input ignored,
 *    p_default/blank identity TypeError, issuerCurrent and own-card only withdraw;
 *  - Project rounds in deck(), answers/closeDeck/attachments through enqueueForProject and Project session id;
 *  - no task answer copies for Project/main cards, task copies still task only, project pinning through createAnswerCopies;
 *  - waiting provider cards with projectId: live resolution (p_default current main, non-Default bound Project session,
 *    never silently main), answering/settling on that issuer lane;
 *  - viewer scope: list(viewer) / deck(viewer) / waiting list|questions(viewer) (all/subtree/none/identity);
 *  - createAnswerCopies: of() pinning (legacy/p_default/non-Default/unbound), copyOf old/new, recover/sent/install;
 *  - C06 high risk: Project-issued proofs refused as projectCard; task (taskId+projectId) and main cards still approve;
 *    switch off unchanged.
 * Techniques: EP / BVA / DT / ST, with old-card compatibility regression rows.
 */
import assert from "node:assert/strict"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { WAKE_ORIGIN } from "fishball-shared/wake-source"
import { importBound } from "fishball-test-helpers/bind"
import { FIXTURE, ROUTE, SUBJECT, TOOL, WAIT } from "./constants.mjs"
import { frames, json, request, routesFor, turns, worldFor } from "./world.mjs"

const OPTIONS = Object.freeze({ timeout: WAIT.testMs })
const clone = (value) => (value === undefined ? undefined : JSON.parse(json(value)))
const sorted = (list) => [...list].sort()
const readable = (out) => (out?.error === undefined ? json(out?.value ?? null) : [out.error?.name, out.error?.message, out.error?.code].join(" "))

const PROJECT = Object.freeze({ A: "proj-a", B: "proj-b", DESC: "proj-a-desc", DEFAULT: "p_default", UNBOUND: "proj-unbound" })
const SESSION = Object.freeze({
  main: FIXTURE.managerSession,
  main2: "fbtest-p3-main-2",
  projA: "fbtest-p3-project-a",
  projB: "fbtest-p3-project-b",
  projDesc: "fbtest-p3-project-desc",
  taskA: "fbtest-p3-task-a",
  taskDef: "fbtest-p3-task-def",
  taskMoved: "fbtest-p3-task-moved",
  taskNoProj: "fbtest-p3-task-noproj",
})
const TASK = Object.freeze({ A: "t_p3_a", DEF: "t_p3_def", MOVED: "t_p3_moved", NOPROJ: "t_p3_noproj", C: "t_p3_c" })
const WORKER = "fbtest-p3-worker"
const Q = Object.freeze({
  one: Object.freeze({ id: "p3-q-one", question: "FBTEST Which one?", options: Object.freeze([{ label: "One" }, { label: "Two" }]) }),
  two: Object.freeze({ id: "p3-q-two", question: "FBTEST Anything else?" }),
  free: Object.freeze({ id: "p3-q-free", question: "FBTEST Tell us more?" }),
})
const PNG = Object.freeze({ type: "image", mediaType: "image/png", data: "iVBORw0KGgo=" })
const UNKNOWN_WITHDRAW = Object.freeze({ ok: false, code: "unknown-card" })
const approveQuestion = (id, request) => ({ id, question: "FBTEST Allow this " + id + "?", choiceRequired: true, request, options: [{ label: "Approve", approve: true }, { label: "Decline" }] })

let cachedModules
async function modules() {
  if (cachedModules === undefined) {
    cachedModules = {
      waiting: await importBound(path.join(SUBJECT.packageDir, "src", "asks", "waiting.js")),
      copies: await importBound(path.join(SUBJECT.packageDir, "src", "asks", "answer-copies.js")),
      shape: await importBound(path.join(SUBJECT.packageDir, "src", "asks", "question-shape.js")),
      highRisk: await importBound(path.join(SUBJECT.packageDir, "src", "asks", "high-risk.js")),
      wakeStore: await importBound(path.join(SUBJECT.packageDir, "src", "wake-queue", "store.js")),
      host: await importBound(path.join(SUBJECT.packageDir, "src", "events", "constants.js")),
    }
  }
  return cachedModules
}

async function p3World(t, options = {}) {
  const mod = await modules()
  const state = {
    main: FIXTURE.managerSession,
    taskOf: new Map(Object.entries(options.taskOf ?? {})),
    taskProjectOf: new Map(Object.entries(options.taskProjectOf ?? {})),
    projectOf: new Map(Object.entries(options.projectOf ?? {})),
    projectSessionOf: new Map(Object.entries(options.projectSessionOf ?? {})),
    projectEnqueues: [],
    taskEnqueues: [],
    resolveAgentCalls: [],
    admitCalls: [],
    archived: new Set(options.archivedProjects ?? []),
    table: null,
  }
  const waiting = mod.waiting.createWaitingRows({ watchRows: () => () => {} })
  const holder = { w: null }
  const agents = new Map()
  const agentFor = (id) => {
    if (!agents.has(id)) agents.set(id, { id, status: "idle", steer() {}, whenIdle: async () => {} })
    return agents.get(id)
  }
  async function routeLane(sessionId, events) {
    const list = Array.isArray(events) ? events : [events]
    const target = mod.wakeStore.taskTarget(sessionId)
    await holder.w.queue.enqueue(list.map((event) => ({ ...clone(event), target })))
  }
  const cards = {
    waiting: () => waiting,
    managerSessionId: () => state.main,
    ownsSession: (id) => id === state.main,
    taskOf: (sessionId) => state.taskOf.get(sessionId) ?? null,
    projectOf: (sessionId) => state.projectOf.get(sessionId) ?? null,
    projectSessionOf: (projectId) => state.projectSessionOf.get(projectId) ?? null,
    taskProjectOf: (taskId) => state.taskProjectOf.get(taskId),
    resolveAgent: async (id) => {
      state.resolveAgentCalls.push(id)
      return typeof id === "string" && id.trim() !== "" ? agentFor(id) : undefined
    },
    async admitAttachments(agent, parts) {
      state.admitCalls.push({ agentId: agent?.id, parts: clone(parts) })
      return {
        ok: true,
        content: parts.map((part, index) => (part?.type === "image"
          ? { type: "image", attachment: { attachmentId: "fbtest-p3-image-" + index, mediaType: part.mediaType ?? "image/png", bytes: 8, width: 1, height: 1 } }
          : { type: "file", attachment: { attachmentId: "fbtest-p3-file-" + index, name: "fbtest-p3.txt", bytes: 4 } })),
      }
    },
    async enqueueForProject(projectId, events, sessionId) {
      const list = Array.isArray(events) ? events : [events]
      if (options.routeLanes !== false) await routeLane(sessionId, list)
      state.projectEnqueues.push({ projectId, sessionId, events: clone(list) })
    },
    async enqueueForTask(taskId, events, sessionId) {
      const list = Array.isArray(events) ? events : [events]
      if (options.routeLanes !== false && typeof sessionId === "string" && sessionId !== "") await routeLane(sessionId, list)
      state.taskEnqueues.push({ taskId, sessionId, events: clone(list) })
    },
  }
  if (options.omitTaskProjectOf) delete cards.taskProjectOf
  if (options.copies !== undefined) cards.copies = options.copies
  if (options.copiesHolder !== undefined) {
    cards.copies = {
      of: (...args) => options.copiesHolder.impl.of(...args),
      sent: (...args) => options.copiesHolder.impl.sent(...args),
    }
  }
  const w = await worldFor(t, { wrapTable: (table) => { state.table = table; return table }, cards })
  holder.w = w
  const outcome = async (fn) => { try { return { value: await fn() } } catch (error) { return { error } } }
  const taskExec = (sessionId) => ({ agent: { id: sessionId, session: { id: sessionId } }, signal: new AbortController().signal })
  function taskDefinition(name) {
    const definitions = w.questions.taskToolDefinitions()
    assert.ok(Array.isArray(definitions), "taskToolDefinitions() answers a list: " + json(definitions))
    const definition = definitions.find((item) => item?.name === name)
    assert.equal(typeof definition?.execute, "function", "taskToolDefinitions() has " + name)
    return definition
  }
  async function settleLane(sessionId) {
    const isMain = sessionId === state.main
    const lane = isMain ? w.queue : w.queue.forTarget(mod.wakeStore.taskTarget(sessionId))
    let any = false
    for (;;) {
      const handoff = lane.take()
      if (!handoff) break
      any = true
      await lane.settle(handoff.messageId, mod.wakeStore.WAKE_STORE.outcome.admitted, handoff.members.map((member) => member.seq))
    }
    for (let i = 0; i < 200 && lane.unapplied().length > 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5))
      await turns()
    }
    await turns()
    return any
  }
  function answerBody(sessionId, cardId, answers, { attachments, deckId } = {}) {
    const card = w.questions.list().find((item) => item.cardId === cardId)
    assert.ok(card, "harness: card listed: " + cardId + " " + json(w.questions.list().map((item) => item.cardId)))
    const current = w.questions.deck()
    const roundId = deckId ?? (sessionId === state.main ? current.deckId : current.decks.find((entry) => entry.sessionId === sessionId)?.deckId)
    assert.ok(typeof roundId === "string" && roundId !== "", "harness: round for " + sessionId + ": " + json(current))
    return {
      sessionId, deckId: roundId, submissionId: randomUUID(),
      cards: [{ cardId, version: card.version, answers: clone(answers) }],
      ...(attachments === undefined ? {} : { attachments: clone(attachments) }),
    }
  }
  async function submitLane(sessionId, cardId, answers, submitOptions = {}) {
    const body = answerBody(sessionId, cardId, answers, submitOptions)
    const result = await w.questions.answer(body)
    let closeResult
    if (result?.ok === true && result.closed === false && submitOptions.close !== false) {
      closeResult = await w.questions.closeDeck({ sessionId, deckId: body.deckId })
    }
    if (result?.ok === true && submitOptions.settle !== false) await settleLane(sessionId)
    return { result, closeResult, body }
  }
  Object.assign(w, {
    state, waiting, outcome, settleLane, answerBody, submitLane, cardsOptions: cards,
    list: (viewer) => clone(w.questions.list(viewer)),
    listed: (cardId, viewer) => clone(w.questions.list(viewer)).find((item) => item.cardId === cardId) ?? null,
    deck: (viewer) => clone(w.questions.deck(viewer)),
    entries: () => [...state.table.entries()].map(([key, value]) => [key, clone(value)]),
    stored(cardId) {
      const found = [...state.table.entries()].filter(([, value]) => value?.cardId === cardId && value?.deckId === undefined)
      assert.ok(found.length <= 1, "one record per card: " + json(found))
      return found.length === 0 ? null : { key: found[0][0], value: clone(found[0][1]) }
    },
    async rewriteStored(cardId, mutate) {
      const found = w.stored(cardId)
      assert.ok(found, "harness: stored card " + cardId)
      await state.table.put(found.key, mutate(clone(found.value)))
      await w.restart()
    },
    async askMain(questions) {
      const out = await outcome(() => w.questions.toolFor(state.main).execute({ questions: clone(questions) }))
      assert.equal(out.error, undefined, "main ask_user: " + readable(out))
      assert.equal(typeof out.value?.cardId, "string", "main cardId: " + json(out.value))
      return out.value.cardId
    },
    askMainOutcome: (questions, extra = {}) => outcome(() => w.questions.toolFor(state.main).execute({ ...clone(extra), questions: clone(questions) })),
    askTaskOutcome: (sessionId, taskId, questions, extra = {}) => outcome(() => taskDefinition("ask_user").execute({ ...clone(extra), taskId, questions: clone(questions) }, taskExec(sessionId))),
    async askTask(sessionId, taskId, questions, extra) {
      const out = await w.askTaskOutcome(sessionId, taskId, questions, extra)
      assert.equal(out.error, undefined, "task ask_user: " + readable(out))
      assert.equal(typeof out.value?.cardId, "string", "task cardId: " + json(out.value))
      return out.value.cardId
    },
    withdrawTaskOutcome: (sessionId, taskId, args) => outcome(() => taskDefinition("ask_user_withdraw").execute({ ...clone(args), taskId }, taskExec(sessionId))),
    askProjectOutcome: (sessionId, projectId, questions, extra = {}) => outcome(() => w.questions.projectToolFor({ sessionId, projectId }).execute({ ...clone(extra), questions: clone(questions) }, { signal: new AbortController().signal })),
    async askProject(sessionId, projectId, questions, extra) {
      const out = await w.askProjectOutcome(sessionId, projectId, questions, extra)
      assert.equal(out.error, undefined, "project ask_user: " + readable(out))
      assert.equal(typeof out.value?.cardId, "string", "project cardId: " + json(out.value))
      return out.value.cardId
    },
    withdrawProjectOutcome: (sessionId, projectId, args) => outcome(() => w.questions.projectWithdrawToolFor({ sessionId, projectId }).execute(clone(args), { signal: new AbortController().signal })),
    withdrawMainOutcome: (args, sessionId = state.main) => outcome(() => w.questions.withdrawToolFor(sessionId).execute(clone(args))),
    async registerProvider(source, rows, projectedCards, providerOptions = {}) {
      const calls = []
      let liveRows = clone(rows)
      let liveCards = clone(projectedCards)
      const provider = {
        list: () => clone(liveRows),
        onChange: () => () => {},
        questions: {
          list: () => clone(liveCards),
          async onAnswer(answer) {
            calls.push(clone(answer))
            await providerOptions.during?.(answer)
            if (providerOptions.fail !== undefined) throw Object.assign(new Error("fbtest: the provider refused"), { reason: providerOptions.fail })
            if (providerOptions.remove !== false) liveCards = liveCards.filter((card) => card.cardId !== answer.cardId)
          },
        },
      }
      const dispose = w.waiting.register(source, provider)
      return { calls, dispose, setRows: (next) => { liveRows = clone(next) }, setCards: (next) => { liveCards = clone(next) } }
    },
  })
  return w
}

function fakeLogHandle({ events = [], inheritedEventCount = 0 } = {}) {
  const handle = {
    events: clone(events) ?? [],
    inheritedEventCount,
    appended: [],
    flushed: 0,
    closed: 0,
    async read(from = 0) { return { events: handle.events.filter((event) => event.seq >= from).map((event) => clone(event)) } },
    async append(batch) { const copy = clone(batch); handle.appended.push(...copy); handle.events.push(...clone(copy)) },
    async flush() { handle.flushed += 1 },
    async close() { handle.closed += 1 },
  }
  return handle
}

async function copyHarness(options = {}) {
  const mod = await modules()
  const { createAnswerCopies, copyOf, ANSWER_COPY } = mod.copies
  const state = {
    main: options.main ?? "fbtest-p3-main-1",
    mainCalls: 0,
    activations: 0,
    looks: [],
    opens: [],
    warnings: [],
    projectSessionCalls: [],
    projectOfTaskCalls: [],
    known: options.known ?? [],
  }
  const openLog = async (id, access) => {
    const handle = fakeLogHandle({ events: options.logEvents ?? [] })
    state.opens.push({ id, access, handle })
    return handle
  }
  const config = {
    known: () => (typeof state.known === "function" ? state.known() : state.known),
    mainOf: () => { state.mainCalls += 1; return typeof state.main === "function" ? state.main() : state.main },
    activateMain: async () => { state.activations += 1; return undefined },
    titleOf: options.titleOf ?? (() => "FBTEST P3 task"),
    idOf: options.idOf ?? ((...parts) => parts.map(String).join("|")),
    flush: options.flush ?? (async () => {}),
    agentOf: options.agentOf ?? ((id) => { state.looks.push(id); return undefined }),
    openLog,
    logger: { warn(...args) { state.warnings.push(args) } },
  }
  if (options.projectOfTask !== undefined) {
    config.projectOfTask = (...args) => {
      state.projectOfTaskCalls.push(args)
      return typeof options.projectOfTask === "function" ? options.projectOfTask(...args) : options.projectOfTask
    }
  }
  if (options.projectSessionOf !== undefined) {
    config.projectSessionOf = (projectId) => {
      state.projectSessionCalls.push(projectId)
      return typeof options.projectSessionOf === "function" ? options.projectSessionOf(projectId) : options.projectSessionOf
    }
  }
  return { copies: createAnswerCopies(config), copyOf, ANSWER_COPY, state }
}

async function waitUntil(predicate, label, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
    await turns()
  }
  assert.fail("timed out waiting for " + label)
}

async function assertProjectIdentityTypeError(create, label) {
  let made
  try { made = create() } catch (error) {
    assert.ok(error instanceof TypeError, label + ": expected TypeError at creation, got " + error)
    return
  }
  const tool = Array.isArray(made) ? made.find((item) => item?.name === "ask_user") : made
  assert.equal(typeof tool?.execute, "function", label + ": no tool to execute")
  try {
    const answered = await tool.execute({ cardId: "fbtest-p3-no-card", questions: [clone(Q.one)] }, { signal: new AbortController().signal })
    assert.fail(label + ": expected TypeError, answered " + json(answered))
  } catch (error) {
    if (error?.code === "ERR_ASSERTION") throw error
    assert.ok(error instanceof TypeError, label + ": expected TypeError from execute, got " + error)
  }
}

// ============================================================================ schema / issuer

test("P3-CARD-1 schema: optional projectId accepted for Project and task cards; old records without projectId stay valid", OPTIONS, async () => {
  const { shape } = await modules()
  const base = { cardId: "fbtest-p3-schema-card", askedAt: 1, questions: clone([Q.one]) }
  const main = shape.questionSchema.parse({ ...clone(base), sessionId: SESSION.main })
  assert.equal(main.projectId, undefined)
  assert.equal(main.taskId, undefined)
  const oldTask = shape.questionSchema.parse({ ...clone(base), sessionId: SESSION.taskA, taskId: TASK.A })
  assert.equal(oldTask.projectId, undefined)
  assert.equal(oldTask.taskId, TASK.A)
  const project = shape.questionSchema.parse({ ...clone(base), sessionId: SESSION.projA, projectId: PROJECT.A })
  assert.equal(project.projectId, PROJECT.A)
  assert.equal(project.taskId, undefined)
  const tagged = shape.questionSchema.parse({ ...clone(base), sessionId: SESSION.taskA, taskId: TASK.A, projectId: PROJECT.A })
  assert.deepEqual({ sessionId: tagged.sessionId, taskId: tagged.taskId, projectId: tagged.projectId }, { sessionId: SESSION.taskA, taskId: TASK.A, projectId: PROJECT.A })
  for (const bad of [
    { sessionId: SESSION.projA, projectId: "" },
    { sessionId: SESSION.projA, projectId: " " },
    { sessionId: SESSION.projA, projectId: 42 },
    { sessionId: SESSION.taskA, taskId: TASK.A, projectId: " \t\n " },
  ]) {
    assert.throws(() => shape.questionSchema.parse({ ...clone(base), ...bad }), TypeError, "malformed projectId: " + json(bad))
  }
})

test("P3-CARD-2 project tools trust closure identity, ignore extra tool input, and refuse blank/p_default identity with TypeError", OPTIONS, async (t) => {
  const w = await p3World(t, {
    projectOf: { [SESSION.projA]: PROJECT.A, [SESSION.projB]: PROJECT.B },
    projectSessionOf: { [PROJECT.A]: SESSION.projA, [PROJECT.B]: SESSION.projB },
  })
  const definitions = w.questions.projectToolDefinitions({ sessionId: SESSION.projA, projectId: PROJECT.A })
  assert.ok(Array.isArray(definitions), "projectToolDefinitions answers a list")
  assert.deepEqual(definitions.map((item) => item?.name).sort(), ["ask_user", "ask_user_withdraw"])
  assert.equal(typeof w.questions.projectToolFor, "function")
  assert.equal(typeof w.questions.projectWithdrawToolFor, "function")
  assert.equal(w.questions.projectToolFor({ sessionId: SESSION.projA, projectId: PROJECT.A }).name, "ask_user")
  assert.equal(w.questions.projectWithdrawToolFor({ sessionId: SESSION.projA, projectId: PROJECT.A }).name, "ask_user_withdraw")
  const cardId = await w.askProject(SESSION.projA, PROJECT.A, [Q.one], { sessionId: SESSION.projB, projectId: PROJECT.B, taskId: TASK.C })
  const stored = w.stored(cardId).value
  assert.deepEqual({ sessionId: stored.sessionId, projectId: stored.projectId, taskId: stored.taskId }, { sessionId: SESSION.projA, projectId: PROJECT.A, taskId: undefined })
  const listed = w.listed(cardId)
  assert.deepEqual({ sessionId: listed.sessionId, projectId: listed.projectId, taskId: listed.taskId }, { sessionId: SESSION.projA, projectId: PROJECT.A, taskId: undefined })
  const withdrawn = await w.withdrawProjectOutcome(SESSION.projA, PROJECT.A, { cardId, sessionId: SESSION.projB, projectId: PROJECT.B, taskId: TASK.C })
  assert.equal(withdrawn.error, undefined, readable(withdrawn))
  assert.equal(withdrawn.value?.ok, true, json(withdrawn.value))
  assert.deepEqual(withdrawn.value.withdrawn, [Q.one.id])
  const invalids = [
    ["projectId p_default", { sessionId: SESSION.projA, projectId: PROJECT.DEFAULT }],
    ["projectId empty", { sessionId: SESSION.projA, projectId: "" }],
    ["projectId one space", { sessionId: SESSION.projA, projectId: " " }],
    ["projectId whitespace", { sessionId: SESSION.projA, projectId: " \t\n " }],
    ["projectId missing", { sessionId: SESSION.projA }],
    ["projectId null", { sessionId: SESSION.projA, projectId: null }],
    ["projectId number", { sessionId: SESSION.projA, projectId: 42 }],
    ["sessionId empty", { sessionId: "", projectId: PROJECT.A }],
    ["sessionId blank", { sessionId: " \t", projectId: PROJECT.A }],
    ["sessionId missing", { projectId: PROJECT.A }],
    ["sessionId null", { sessionId: null, projectId: PROJECT.A }],
    ["sessionId number", { sessionId: 42, projectId: PROJECT.A }],
  ]
  for (const [label, identity] of invalids) {
    for (const [kind, create] of [
      ["projectToolDefinitions", () => w.questions.projectToolDefinitions(identity)],
      ["projectToolFor", () => w.questions.projectToolFor(identity)],
      ["projectWithdrawToolFor", () => w.questions.projectWithdrawToolFor(identity)],
    ]) {
      await assertProjectIdentityTypeError(create, kind + " " + label)
    }
  }
  assert.deepEqual(w.list(), [], "refused identities filed nothing")
})

test("P3-CARD-3 Project cards are listed/answerable under their bound Project (even archived), versioned by projectId, and withdrawable only by their own Project", OPTIONS, async (t) => {
  const w = await p3World(t, {
    projectOf: { [SESSION.projA]: PROJECT.A, [SESSION.projB]: PROJECT.B },
    projectSessionOf: { [PROJECT.A]: SESSION.projA, [PROJECT.B]: SESSION.projB },
    archivedProjects: [PROJECT.A],
  })
  const cardId = await w.askProject(SESSION.projA, PROJECT.A, [Q.one, Q.two])
  const stored = w.stored(cardId).value
  assert.equal(stored.sessionId, SESSION.projA)
  assert.equal(stored.projectId, PROJECT.A)
  assert.equal(stored.taskId, undefined)
  assert.equal(Object.hasOwn(stored, "taskId"), false)
  const listed = w.listed(cardId)
  assert.ok(listed, "archived bound Project card is listed: " + json(w.list()))
  assert.deepEqual({ sessionId: listed.sessionId, projectId: listed.projectId }, { sessionId: SESSION.projA, projectId: PROJECT.A })
  assert.equal(listed.taskId, undefined)
  assert.equal(typeof listed.version, "string")
  await w.restart()
  assert.equal(w.listed(cardId)?.version, listed.version, "version stable across reopen")
  assert.deepEqual(w.stored(cardId)?.value, stored)
  for (const [label, call] of [
    ["Project B", () => w.withdrawProjectOutcome(SESSION.projB, PROJECT.B, { cardId })],
    ["main", () => w.withdrawMainOutcome({ cardId })],
    ["task A", () => w.withdrawTaskOutcome(SESSION.taskA, TASK.A, { cardId })],
  ]) {
    const out = await call()
    assert.equal(out.error, undefined, label + ": " + readable(out))
    assert.deepEqual(out.value, UNKNOWN_WITHDRAW, label)
  }
  assert.ok(w.listed(cardId), "foreign withdrawals changed nothing")
  const first = await w.withdrawProjectOutcome(SESSION.projA, PROJECT.A, { cardId, questionIds: [Q.one.id] })
  assert.equal(first.value?.ok, true, readable(first))
  assert.deepEqual(first.value.withdrawn, [Q.one.id])
  assert.deepEqual(w.listed(cardId).questions.map((question) => question.id), [Q.two.id])
  const rest = await w.withdrawProjectOutcome(SESSION.projA, PROJECT.A, { cardId })
  assert.equal(rest.value?.ok, true, readable(rest))
  assert.ok(rest.value.withdrawn.includes(Q.two.id))
  assert.equal(w.listed(cardId), null)
})

test("P3-CARD-3 issuerCurrent: Project cards require projectOf(sessionId) === projectId; unbinding or rebinding hides and refuses them", OPTIONS, async (t) => {
  const w = await p3World(t, {
    projectOf: { [SESSION.projA]: PROJECT.A },
    projectSessionOf: { [PROJECT.A]: SESSION.projA, [PROJECT.B]: SESSION.projB },
  })
  const cardId = await w.askProject(SESSION.projA, PROJECT.A, [Q.one])
  assert.ok(w.listed(cardId))
  w.state.projectOf.delete(SESSION.projA)
  assert.equal(w.listed(cardId), null, "unbound Project card hidden")
  const before = w.entries()
  const refusedAsk = await w.askProjectOutcome(SESSION.projA, PROJECT.A, [Q.one])
  assert.notEqual(refusedAsk.error, undefined, "unbound Project ask_user refused")
  assert.deepEqual((await w.withdrawProjectOutcome(SESSION.projA, PROJECT.A, { cardId })).value, UNKNOWN_WITHDRAW)
  assert.deepEqual(w.entries(), before, "refused actions changed nothing")
  w.state.projectOf.set(SESSION.projA, PROJECT.B)
  assert.equal(w.listed(cardId), null, "rebound to another Project: hidden")
  assert.deepEqual((await w.withdrawProjectOutcome(SESSION.projA, PROJECT.B, { cardId })).value, UNKNOWN_WITHDRAW, "Project B closure cannot withdraw A's card")
  assert.deepEqual((await w.withdrawProjectOutcome(SESSION.projA, PROJECT.A, { cardId })).value, UNKNOWN_WITHDRAW, "closure A is not current while the session is bound to B")
  w.state.projectOf.set(SESSION.projA, PROJECT.A)
  assert.ok(w.listed(cardId), "bound to its own Project again: listed")
  const own = await w.withdrawProjectOutcome(SESSION.projA, PROJECT.A, { cardId, questionIds: [Q.one.id] })
  assert.equal(own.value?.ok, true, readable(own))
})

test("P3-CARD-3 version covers a Project card's projectId", OPTIONS, async (t) => {
  const w = await p3World(t, {
    projectOf: { [SESSION.projA]: PROJECT.A },
    projectSessionOf: { [PROJECT.A]: SESSION.projA, [PROJECT.B]: SESSION.projB },
  })
  const cardId = await w.askProject(SESSION.projA, PROJECT.A, [Q.one])
  const versionA = w.listed(cardId).version
  w.state.projectOf.set(SESSION.projA, PROJECT.B)
  await w.rewriteStored(cardId, (record) => ({ ...record, projectId: PROJECT.B }))
  const listedB = w.listed(cardId)
  assert.equal(listedB?.projectId, PROJECT.B)
  assert.notEqual(listedB.version, versionA, "projectId is part of the version")
})

test("P3-CARD-3 an archived bound Project's card stays listed and answerable", OPTIONS, async (t) => {
  const w = await p3World(t, {
    projectOf: { [SESSION.projA]: PROJECT.A },
    projectSessionOf: { [PROJECT.A]: SESSION.projA },
    archivedProjects: [PROJECT.A],
  })
  const cardId = await w.askProject(SESSION.projA, PROJECT.A, [Q.one])
  assert.ok(w.listed(cardId), "archived Project card listed")
  const sent = await w.submitLane(SESSION.projA, cardId, [{ id: Q.one.id, selected: ["One"] }])
  assert.equal(sent.result?.ok, true, readable(sent))
  assert.ok(w.stored(cardId).value.answeredIds?.includes(Q.one.id), "archived Project card answered")
  assert.equal(w.listed(cardId), null)
})

test("P3-CARD-4 task cards snapshot projectId at issue; moving the task updates only the live listed projectId, keeping record and version stable; task issuerCurrent stays task-bound", OPTIONS, async (t) => {
  const w = await p3World(t, {
    taskOf: { [SESSION.taskA]: TASK.A },
    taskProjectOf: { [TASK.A]: PROJECT.A },
  })
  const cardId = await w.askTask(SESSION.taskA, TASK.A, [Q.one])
  const original = w.stored(cardId).value
  assert.deepEqual({ sessionId: original.sessionId, taskId: original.taskId, projectId: original.projectId }, { sessionId: SESSION.taskA, taskId: TASK.A, projectId: PROJECT.A })
  const first = w.listed(cardId)
  assert.deepEqual({ sessionId: first.sessionId, taskId: first.taskId, projectId: first.projectId }, { sessionId: SESSION.taskA, taskId: TASK.A, projectId: PROJECT.A })
  w.state.taskProjectOf.set(TASK.A, PROJECT.B)
  const moved = w.listed(cardId)
  assert.equal(moved.projectId, PROJECT.B, "listed projectId follows live taskProjectOf")
  assert.equal(moved.version, first.version, "version stable when the task moves")
  assert.deepEqual(w.stored(cardId).value, original, "stored record and snapshot unchanged")
  await w.restart()
  assert.equal(w.listed(cardId)?.version, first.version)
  assert.equal(w.listed(cardId)?.projectId, PROJECT.B)
  const sent = await w.submitLane(SESSION.taskA, cardId, [{ id: Q.one.id, selected: ["One"] }])
  assert.equal(sent.result?.ok, true, "moved task card still answerable: " + json(sent.result))
  assert.ok(w.stored(cardId).value.answeredIds?.includes(Q.one.id))
  const second = await w.askTask(SESSION.taskA, TASK.A, [Q.one])
  w.state.taskProjectOf.set(TASK.A, PROJECT.B)
  assert.ok(w.listed(second), "still listed after a project move")
  w.state.taskOf.delete(SESSION.taskA)
  assert.equal(w.listed(second), null, "unbound task card hidden")
  assert.deepEqual((await w.withdrawTaskOutcome(SESSION.taskA, TASK.A, { cardId: second })).value, UNKNOWN_WITHDRAW)
  const refusedAsk = await w.askTaskOutcome(SESSION.taskA, TASK.A, [Q.one])
  assert.notEqual(refusedAsk.error, undefined, "unbound task ask refused")
  w.state.taskOf.set(SESSION.taskA, TASK.C)
  assert.equal(w.listed(second), null, "bound to another task: hidden")
  assert.deepEqual((await w.withdrawTaskOutcome(SESSION.taskA, TASK.C, { cardId: second })).value, UNKNOWN_WITHDRAW, "another task cannot withdraw it")
  w.state.taskOf.set(SESSION.taskA, TASK.A)
  assert.ok(w.listed(second), "original task binding restored")
  const own = await w.withdrawTaskOutcome(SESSION.taskA, TASK.A, { cardId: second, questionIds: [Q.one.id] })
  assert.equal(own.value?.ok, true, readable(own))
})

test("P3-CARD-5 old stored cards without projectId stay readable/answerable with identical version semantics; adding or changing stored projectId changes version", OPTIONS, async (t) => {
  const w = await p3World(t, {
    taskOf: { [SESSION.taskA]: TASK.A },
    taskProjectOf: { [TASK.A]: PROJECT.A },
  })
  const cardId = await w.askTask(SESSION.taskA, TASK.A, [Q.one])
  const versionA = w.listed(cardId).version
  await w.rewriteStored(cardId, (record) => ({ ...record, projectId: PROJECT.B }))
  const versionB = w.listed(cardId).version
  assert.notEqual(versionB, versionA, "stored projectId is covered by version")
  await w.rewriteStored(cardId, (record) => ({ ...record, projectId: PROJECT.A }))
  assert.equal(w.listed(cardId).version, versionA, "same issuer gives the same version")
  await w.rewriteStored(cardId, (record) => { const { projectId: _dropped, ...old } = record; return old })
  const oldStored = w.stored(cardId).value
  assert.equal(Object.hasOwn(oldStored, "projectId"), false)
  const oldListed = w.listed(cardId)
  assert.equal(oldListed.projectId, PROJECT.A, "old task card takes the live task project")
  const oldVersion = oldListed.version
  assert.notEqual(oldVersion, versionA, "old card without projectId keeps its own version semantics")
  w.state.taskProjectOf.set(TASK.A, PROJECT.B)
  assert.equal(w.listed(cardId).version, oldVersion, "old card version stable when task moves")
  assert.equal(w.listed(cardId).projectId, PROJECT.B)
  w.state.taskProjectOf.delete(TASK.A)
  assert.equal(w.listed(cardId).version, oldVersion)
  assert.equal(w.listed(cardId).projectId, undefined, "old card without snapshot has no projectId when live project is unavailable")
  w.state.taskProjectOf.set(TASK.A, PROJECT.B)
  const answered = await w.submitLane(SESSION.taskA, cardId, [{ id: Q.one.id, selected: ["One"] }])
  assert.equal(answered.result?.ok, true, "old stored card answerable with its listed version: " + json(answered.result))
  assert.ok(w.stored(cardId).value.answeredIds?.includes(Q.one.id))
  const mainId = await w.askMain([Q.one])
  const mainListed = w.listed(mainId)
  assert.equal(Object.hasOwn(mainListed, "projectId"), false)
  const mainVersion = mainListed.version
  await w.restart()
  assert.equal(w.listed(mainId)?.version, mainVersion)
  assert.equal(Object.hasOwn(w.listed(mainId) ?? {}, "projectId"), false)
  const mainAnswered = await w.submitLane(w.state.main, mainId, [{ id: Q.one.id, selected: ["One"] }])
  assert.equal(mainAnswered.result?.ok, true, "main card answerable as before: " + json(mainAnswered.result))
})

// ============================================================================ Project rounds / copies

test("P3-CARD-6 Project rounds appear in deck() with {sessionId, projectId, deckId, queuedCount}; answers route via enqueueForProject(projectId, inputs, sessionId) and settle on the Project lane", OPTIONS, async (t) => {
  const w = await p3World(t, { projectOf: { [SESSION.projA]: PROJECT.A }, projectSessionOf: { [PROJECT.A]: SESSION.projA } })
  const cardId = await w.askProject(SESSION.projA, PROJECT.A, [Q.one])
  const deck = w.deck()
  const entry = deck.decks.find((item) => item.sessionId === SESSION.projA)
  assert.ok(entry, "Project round in decks: " + json(deck))
  assert.deepEqual(entry, { sessionId: SESSION.projA, projectId: PROJECT.A, deckId: entry.deckId, queuedCount: 0 }, "Project round shape")
  assert.equal(typeof entry.deckId, "string")
  assert.ok(entry.deckId.length > 0)
  const submitted = await w.submitLane(SESSION.projA, cardId, [{ id: Q.one.id, selected: ["One"] }])
  assert.equal(submitted.result?.ok, true, json(submitted.result))
  assert.equal(submitted.result.closed, true)
  assert.equal(w.state.projectEnqueues.length, 1, "one Project lane enqueue")
  const [enqueue] = w.state.projectEnqueues
  assert.equal(enqueue.projectId, PROJECT.A)
  assert.equal(enqueue.sessionId, SESSION.projA)
  assert.ok(enqueue.events.some((event) => event.origin === WAKE_ORIGIN.cardAnswer && event.payloadRef?.sessionId === SESSION.projA), "answer on Project lane: " + json(enqueue.events))
  assert.ok(enqueue.events.some((event) => event.origin === WAKE_ORIGIN.deckClose && event.payloadRef?.sessionId === SESSION.projA), "close on Project lane")
  assert.deepEqual(w.state.taskEnqueues, [])
  assert.deepEqual(w.queue.pending(), [], "Project answers never enter main's lane")
  assert.deepEqual(w.state.resolveAgentCalls, [], "no live Agent needed without attachments")
  assert.ok(w.stored(cardId).value.answeredIds?.includes(Q.one.id), "settled on Project lane")
  assert.equal(w.listed(cardId), null)
  assert.equal(w.deck().decks.some((item) => item.sessionId === SESSION.projA), false)
})

test("P3-CARD-6 Project answer attachments resolve and admit against the Project session id", OPTIONS, async (t) => {
  const w = await p3World(t, { projectOf: { [SESSION.projA]: PROJECT.A }, projectSessionOf: { [PROJECT.A]: SESSION.projA } })
  const cardId = await w.askProject(SESSION.projA, PROJECT.A, [Q.free])
  const submitted = await w.submitLane(SESSION.projA, cardId, [{ id: Q.free.id, selected: [], custom: "FBTEST with an image" }], { attachments: [PNG] })
  assert.equal(submitted.result?.ok, true, json(submitted.result))
  assert.deepEqual(w.state.resolveAgentCalls, [SESSION.projA], "resolveAgent called with the Project session id")
  assert.equal(w.state.admitCalls.length, 1)
  assert.equal(w.state.admitCalls[0].agentId, SESSION.projA)
  assert.equal(w.state.projectEnqueues.length, 1)
  assert.equal(w.state.projectEnqueues[0].sessionId, SESSION.projA)
  assert.equal(w.state.projectEnqueues[0].projectId, PROJECT.A)
  assert.equal(w.stored(cardId).value.answeredIds?.includes(Q.free.id), true)
})

test("P3-CARD-6 Project closeDeck commits the Project round through enqueueForProject, holding answers until close then settling there", OPTIONS, async (t) => {
  const w = await p3World(t, { projectOf: { [SESSION.projA]: PROJECT.A }, projectSessionOf: { [PROJECT.A]: SESSION.projA } })
  const cardId = await w.askProject(SESSION.projA, PROJECT.A, [Q.one, Q.two])
  const held = await w.submitLane(SESSION.projA, cardId, [{ id: Q.one.id, selected: ["One"] }], { settle: false, close: false })
  assert.deepEqual(held.result, { ok: true, queued: true, closed: false })
  const round = w.deck().decks.find((item) => item.sessionId === SESSION.projA)
  assert.ok(round && round.queuedCount === 1, "held answer counted on Project round: " + json(round))
  assert.deepEqual(w.listed(cardId).questions.map((question) => question.id), [Q.two.id], "queued question not offered again")
  assert.equal(w.state.projectEnqueues.length, 1)
  const closed = await w.questions.closeDeck({ sessionId: SESSION.projA, deckId: round.deckId })
  assert.deepEqual(closed, { ok: true, closed: true })
  assert.equal(w.state.projectEnqueues.length, 2)
  const closeEvents = w.state.projectEnqueues[1]
  assert.equal(closeEvents.projectId, PROJECT.A)
  assert.equal(closeEvents.sessionId, SESSION.projA)
  assert.ok(closeEvents.events.some((event) => event.origin === WAKE_ORIGIN.deckClose))
  await w.settleLane(SESSION.projA)
  assert.ok(w.stored(cardId).value.answeredIds?.includes(Q.one.id), "held answer settled on Project lane")
  assert.deepEqual(w.listed(cardId).questions.map((question) => question.id), [Q.two.id], "the unanswered question remains")
  assert.deepEqual(w.queue.pending(), [])
})

test("P3-CARD-6 a Project round is answered only under its Project session id; main cannot answer or close it", OPTIONS, async (t) => {
  const w = await p3World(t, { projectOf: { [SESSION.projA]: PROJECT.A }, projectSessionOf: { [PROJECT.A]: SESSION.projA } })
  const cardId = await w.askProject(SESSION.projA, PROJECT.A, [Q.one])
  const listed = w.listed(cardId)
  const mainDeck = w.deck()
  const wrong = await w.questions.answer({ sessionId: w.state.main, deckId: mainDeck.deckId, submissionId: randomUUID(), cards: [{ cardId, version: listed.version, answers: [{ id: Q.one.id, selected: ["One"] }] }] })
  assert.equal(wrong.ok, false, "main cannot answer a Project card: " + json(wrong))
  assert.deepEqual(w.state.projectEnqueues, [])
  assert.deepEqual(w.state.taskEnqueues, [])
  assert.ok(w.listed(cardId), "card remains pending")
  const projectRound = w.deck().decks.find((item) => item.sessionId === SESSION.projA)
  const wrongSession = await w.questions.answer({ sessionId: SESSION.projB, deckId: projectRound.deckId, submissionId: randomUUID(), cards: [{ cardId, version: listed.version, answers: [{ id: Q.one.id, selected: ["One"] }] }] })
  assert.equal(wrongSession.ok, false, "another session cannot answer it")
  const wrongClose = await w.questions.closeDeck({ sessionId: w.state.main, deckId: projectRound.deckId })
  assert.equal(wrongClose.ok, false, "main cannot close the Project round")
  assert.ok(w.listed(cardId))
})

test("P3-CARD-7 Project cards and main cards create no task answer copies; task-card rounds still create copies for their task", OPTIONS, async (t) => {
  const copyCalls = []
  const copies = {
    of(round, taskId, answers) { copyCalls.push({ round: clone(round), taskId, answers: clone(answers) }); return [] },
    async sent() {},
  }
  const w = await p3World(t, {
    copies,
    taskOf: { [SESSION.taskA]: TASK.A },
    taskProjectOf: { [TASK.A]: PROJECT.A },
    projectOf: { [SESSION.projA]: PROJECT.A },
    projectSessionOf: { [PROJECT.A]: SESSION.projA },
  })
  const mainCard = await w.askMain([Q.one])
  await w.submitLane(w.state.main, mainCard, [{ id: Q.one.id, selected: ["One"] }])
  assert.deepEqual(copyCalls, [], "main's own round has no task copy")
  const projectCard = await w.askProject(SESSION.projA, PROJECT.A, [Q.one])
  await w.submitLane(SESSION.projA, projectCard, [{ id: Q.one.id, selected: ["One"] }])
  assert.deepEqual(copyCalls, [], "Project card creates no task answer copy")
  const taskCard = await w.askTask(SESSION.taskA, TASK.A, [Q.one])
  await w.submitLane(SESSION.taskA, taskCard, [{ id: Q.one.id, selected: ["One"] }])
  assert.equal(copyCalls.length, 1, "task round copy created: " + json(copyCalls))
  assert.equal(copyCalls[0].taskId, TASK.A)
  assert.equal(copyCalls[0].round.sessionId, SESSION.taskA)
  assert.equal(copyCalls[0].answers.length, 1)
  assert.equal(copyCalls[0].answers[0].cardId, taskCard)
  assert.deepEqual(copyCalls[0].answers[0].answer.selected, ["One"])
})

test("P3-CARD-7 task-card copies are pinned to the owning Project session (projectId record) through createAnswerCopies", OPTIONS, async (t) => {
  const holder = {}
  const openLogCalls = []
  const warnings = []
  let activations = 0
  const w = await p3World(t, {
    copiesHolder: holder,
    taskOf: { [SESSION.taskA]: TASK.A },
    taskProjectOf: { [TASK.A]: PROJECT.A },
    projectSessionOf: { [PROJECT.A]: SESSION.projA },
  })
  const { copies: copyMod } = await modules()
  holder.impl = copyMod.createAnswerCopies({
    known: () => w.questions.answerCopies(),
    mainOf: () => w.state.main,
    activateMain: async () => { activations += 1; return undefined },
    titleOf: () => "FBTEST P3 task title",
    idOf: (...parts) => parts.map(String).join("|"),
    flush: async () => {},
    agentOf: () => undefined,
    openLog: async (id, access) => { const handle = fakeLogHandle(); openLogCalls.push({ id, access, handle }); return handle },
    logger: { warn(...args) { warnings.push(args) } },
    projectOfTask: (taskId) => w.state.taskProjectOf.get(taskId) ?? null,
    projectSessionOf: (projectId) => w.state.projectSessionOf.get(projectId) ?? null,
  })
  const cardId = await w.askTask(SESSION.taskA, TASK.A, [Q.one])
  await w.submitLane(SESSION.taskA, cardId, [{ id: Q.one.id, selected: ["One"] }])
  const copies = w.questions.answerCopies()
  assert.equal(copies.length, 1, "one copy stored: " + json(copies))
  const [copy] = copies
  assert.equal(copy.projectId, PROJECT.A)
  assert.equal(copy.mainSessionId, SESSION.projA, "pinned to Project session")
  assert.equal(copy.taskId, TASK.A)
  assert.equal(copy.cardId, cardId)
  assert.equal(copy.selected[0], "One")
  assert.equal(activations, 0, "never activates main or Project for copy write")
  assert.ok(openLogCalls.length >= 1, "cold Project session log written through openLog")
  assert.equal(openLogCalls[0].id, SESSION.projA)
  const appended = openLogCalls.flatMap((entry) => entry.handle.appended)
  assert.equal(appended.length, 1, "one plugin record appended: " + json(appended))
  assert.equal(appended[0].data.projectId, PROJECT.A)
  assert.equal(appended[0].data.mainSessionId, SESSION.projA)
  assert.equal(appended[0].data.copyId, copy.copyId)
  assert.deepEqual(warnings, [])
})

// ============================================================================ projected provider cards

test("P3-CARD-8 waiting provider cards with projectId resolve live to their Project session or current main (p_default), never silently main; answers settle on that issuer lane", OPTIONS, async (t) => {
  const w = await p3World(t, { projectOf: { [SESSION.projA]: PROJECT.A }, projectSessionOf: { [PROJECT.A]: SESSION.projA } })
  const cardA = { cardId: "fbtest-p3-proj-q", projectId: PROJECT.A, taskId: TASK.A, askedAt: 1, question: { id: "p3-pq-a", question: "FBTEST Project projected?", options: [{ label: "One" }, { label: "Two" }] } }
  const cardDef = { cardId: "fbtest-p3-def-q", projectId: PROJECT.DEFAULT, askedAt: 2, question: { id: "p3-pq-def", question: "FBTEST Default projected?" } }
  const cardOrphan = { cardId: "fbtest-p3-orphan-q", projectId: PROJECT.UNBOUND, askedAt: 3, question: { id: "p3-pq-orphan", question: "FBTEST Orphan?" } }
  const provider = await w.registerProvider("fbtest-p3-provider", [], [cardA, cardDef, cardOrphan])
  const listedA = w.listed(cardA.cardId)
  assert.ok(listedA, "Project projected card listed: " + json(w.list()))
  assert.deepEqual({ sessionId: listedA.sessionId, projectId: listedA.projectId, taskId: listedA.taskId, source: listedA.source }, { sessionId: SESSION.projA, projectId: PROJECT.A, taskId: undefined, source: "fbtest-p3-provider" })
  assert.equal(Object.hasOwn(listedA, "taskId"), false, "projected card never carries taskId")
  const listedDef = w.listed(cardDef.cardId)
  assert.ok(listedDef, "p_default projected card listed")
  assert.deepEqual({ sessionId: listedDef.sessionId, projectId: listedDef.projectId }, { sessionId: w.state.main, projectId: PROJECT.DEFAULT })
  const orphan = w.list().find((item) => item.cardId === cardOrphan.cardId)
  assert.ok(orphan === undefined || orphan.sessionId !== w.state.main, "unbound Project projected card is never silently main: " + json(orphan))
  const projectEntry = w.deck().decks.find((item) => item.sessionId === SESSION.projA)
  assert.deepEqual(projectEntry, { sessionId: SESSION.projA, projectId: PROJECT.A, deckId: projectEntry.deckId, queuedCount: 0 }, "Project deck entry")
  w.state.main = SESSION.main2
  assert.equal(w.listed(cardDef.cardId)?.sessionId, SESSION.main2, "p_default projected card follows the current main")
  assert.equal(w.listed(cardDef.cardId)?.projectId, PROJECT.DEFAULT)
  assert.equal(w.listed(cardA.cardId)?.sessionId, SESSION.projA, "non-Default Project projected card stays on its Project session")
  const defAnswered = await w.submitLane(SESSION.main2, cardDef.cardId, [{ id: "p3-pq-def", selected: [], custom: "FBTEST default" }], { settle: false })
  assert.equal(defAnswered.result?.ok, true, "p_default projected answer accepted on main lane: " + json(defAnswered.result))
  assert.deepEqual(w.state.projectEnqueues, [], "p_default answer does not use enqueueForProject")
  assert.ok(w.queue.pending().length >= 1, "p_default answer is on the main lane: " + json(w.queue.pending()))
  assert.ok(w.queue.pending().every((record) => record.payloadRef?.sessionId === SESSION.main2), "p_default answer addresses the current main: " + json(w.queue.pending().map((record) => record.payloadRef?.sessionId)))
  assert.deepEqual(provider.calls, [], "provider not called before admission")
  await w.settleLane(SESSION.main2)
  assert.deepEqual(provider.calls, [{ cardId: cardDef.cardId, questionId: "p3-pq-def", selected: [], custom: "FBTEST default" }], "p_default projected answer settled on main")
  assert.equal(w.listed(cardDef.cardId), null)
  w.state.resolveAgentCalls.length = 0
  const aAnswered = await w.submitLane(SESSION.projA, cardA.cardId, [{ id: "p3-pq-a", selected: ["One"] }], { attachments: [PNG], settle: false })
  assert.equal(aAnswered.result?.ok, true, "Project projected answer accepted: " + json(aAnswered.result))
  assert.deepEqual(w.state.resolveAgentCalls, [SESSION.projA], "attachments resolve against the Project session id")
  assert.equal(w.state.admitCalls.at(-1)?.agentId, SESSION.projA)
  assert.equal(w.state.projectEnqueues.length, 1, "Project projected answer enqueued on the Project lane")
  assert.equal(w.state.projectEnqueues[0].projectId, PROJECT.A)
  assert.equal(w.state.projectEnqueues[0].sessionId, SESSION.projA)
  assert.deepEqual(w.queue.pending(), [], "Project projected answer never enters main's lane")
  assert.equal(provider.calls.length, 1, "provider not called before Project lane settlement")
  await w.settleLane(SESSION.projA)
  assert.deepEqual(provider.calls.slice(1), [{ cardId: cardA.cardId, questionId: "p3-pq-a", selected: ["One"] }], "Project projected answer settled on the Project lane")
  assert.equal(w.listed(cardA.cardId), null)
})

test("P3-CARD-8 providerChanged completes a held Project round through enqueueForProject when a projected Project card disappears", OPTIONS, async (t) => {
  const w = await p3World(t, { projectOf: { [SESSION.projA]: PROJECT.A }, projectSessionOf: { [PROJECT.A]: SESSION.projA } })
  const projected = { cardId: "fbtest-p3-held-projected", projectId: PROJECT.A, askedAt: 1, question: { id: "p3-held-pq", question: "FBTEST Projected pending?", options: [{ label: "One" }, { label: "Two" }] } }
  const provider = await w.registerProvider("fbtest-p3-held-provider", [], [projected])
  const ownCard = await w.askProject(SESSION.projA, PROJECT.A, [Q.one])
  const held = await w.submitLane(SESSION.projA, ownCard, [{ id: Q.one.id, selected: ["One"] }], { settle: false, close: false })
  assert.deepEqual(held.result, { ok: true, queued: true, closed: false }, "own answer held while provider card is pending: " + json(held.result))
  assert.equal(w.state.projectEnqueues.length, 1, "one held answer enqueue")
  assert.equal(w.state.projectEnqueues[0].events.some((event) => event.origin === WAKE_ORIGIN.deckClose), false, "no close while projected card is pending")
  const round = w.deck().decks.find((item) => item.sessionId === SESSION.projA)
  assert.ok(round && round.queuedCount === 1, "held Project round: " + json(round))
  w.questions.providerChanged()
  await new Promise((resolve) => setTimeout(resolve, 25))
  await turns()
  assert.equal(w.state.projectEnqueues.length, 1, "provider card still pending: no close committed")
  assert.ok(w.listed(projected.cardId), "projected card still listed")
  provider.setCards([])
  w.questions.providerChanged()
  await waitUntil(() => w.state.projectEnqueues.length === 2, "Project held round close enqueue")
  const closeEnqueue = w.state.projectEnqueues[1]
  assert.equal(closeEnqueue.projectId, PROJECT.A)
  assert.equal(closeEnqueue.sessionId, SESSION.projA)
  assert.ok(closeEnqueue.events.some((event) => event.origin === WAKE_ORIGIN.deckClose && event.payloadRef?.sessionId === SESSION.projA), "close on Project lane: " + json(closeEnqueue.events))
  assert.equal(closeEnqueue.events.some((event) => event.origin === WAKE_ORIGIN.cardAnswer), false, "close-only enqueue carries no duplicate answer")
  assert.deepEqual(w.state.taskEnqueues, [])
  assert.deepEqual(w.queue.pending(), [], "Project round never enters main's lane")
  await w.settleLane(SESSION.projA)
  assert.ok(w.stored(ownCard).value.answeredIds?.includes(Q.one.id), "held answer settled after providerChanged close")
  assert.equal(w.listed(ownCard), null)
  assert.equal(w.listed(projected.cardId), null)
  assert.equal(w.state.projectEnqueues.length, 2)
})

// ============================================================================ viewer scope

test("P3-VIEW-1 list(viewer) carries live viewer-scope projectId and filters all/subtree/none/main/task correctly", OPTIONS, async (t) => {
  const w = await p3World(t, {
    projectOf: { [SESSION.projA]: PROJECT.A, [SESSION.projB]: PROJECT.B, [SESSION.projDesc]: PROJECT.DESC },
    projectSessionOf: { [PROJECT.A]: SESSION.projA, [PROJECT.B]: SESSION.projB, [PROJECT.DESC]: SESSION.projDesc },
    taskOf: { [SESSION.taskA]: TASK.A, [SESSION.taskDef]: TASK.DEF, [SESSION.taskMoved]: TASK.MOVED, [SESSION.taskNoProj]: TASK.NOPROJ },
    taskProjectOf: { [TASK.A]: PROJECT.A, [TASK.DEF]: PROJECT.DEFAULT, [TASK.MOVED]: PROJECT.A, [TASK.NOPROJ]: PROJECT.A },
  })
  const mainCard = await w.askMain([Q.one])
  const projA = await w.askProject(SESSION.projA, PROJECT.A, [Q.one])
  const projDesc = await w.askProject(SESSION.projDesc, PROJECT.DESC, [Q.one])
  const projB = await w.askProject(SESSION.projB, PROJECT.B, [Q.one])
  const taskA = await w.askTask(SESSION.taskA, TASK.A, [Q.one])
  const taskDef = await w.askTask(SESSION.taskDef, TASK.DEF, [Q.one])
  const taskMoved = await w.askTask(SESSION.taskMoved, TASK.MOVED, [Q.one])
  w.state.taskProjectOf.set(TASK.MOVED, PROJECT.B)
  const taskNoProj = await w.askTask(SESSION.taskNoProj, TASK.NOPROJ, [Q.one])
  w.state.taskProjectOf.delete(TASK.NOPROJ)
  const allIds = sorted([mainCard, projA, projDesc, projB, taskA, taskDef, taskMoved, taskNoProj])
  const byId = new Map(w.list().map((item) => [item.cardId, item]))
  assert.deepEqual(sorted(byId.keys()), allIds)
  assert.equal(Object.hasOwn(byId.get(mainCard), "projectId"), false, "main card omits projectId")
  assert.equal(byId.get(mainCard).taskId, undefined)
  assert.equal(byId.get(projA).projectId, PROJECT.A)
  assert.equal(byId.get(projA).taskId, undefined)
  assert.equal(byId.get(projDesc).projectId, PROJECT.DESC)
  assert.equal(byId.get(projB).projectId, PROJECT.B)
  assert.equal(byId.get(taskA).projectId, PROJECT.A)
  assert.equal(byId.get(taskA).taskId, TASK.A)
  assert.equal(byId.get(taskDef).projectId, PROJECT.DEFAULT, "p_default task card")
  assert.equal(w.stored(taskDef).value.projectId, PROJECT.DEFAULT, "p_default snapshot stored")
  assert.equal(byId.get(taskMoved).projectId, PROJECT.B, "task card follows live taskProjectOf")
  assert.equal(w.stored(taskMoved).value.projectId, PROJECT.A, "snapshot remains at issue")
  assert.equal(byId.get(taskNoProj).projectId, PROJECT.A, "task card falls back to stored snapshot")
  const idsOf = (viewer) => sorted(w.list(viewer).map((item) => item.cardId))
  assert.deepEqual(idsOf(undefined), allIds)
  assert.deepEqual(idsOf({ kind: "all" }), allIds)
  assert.deepEqual(idsOf({ role: "main" }), allIds)
  for (const none of [null, { kind: "none" }, { role: "task" }]) assert.deepEqual(idsOf(none), [], "none viewer: " + json(none))
  const subtreeA = { kind: "subtree", projectId: PROJECT.A, projectIds: [] }
  assert.deepEqual(idsOf(subtreeA), sorted([projA, taskA, taskNoProj]))
  const subtreeADesc = { kind: "subtree", projectId: PROJECT.A, projectIds: [PROJECT.DESC] }
  assert.deepEqual(idsOf(subtreeADesc), sorted([projA, projDesc, taskA, taskNoProj]))
  assert.deepEqual(idsOf({ kind: "subtree", projectId: PROJECT.A, projectIds: [PROJECT.DEFAULT] }), sorted([projA, taskA, taskNoProj, taskDef]))
  assert.deepEqual(idsOf({ kind: "subtree", projectId: PROJECT.B, projectIds: [] }), sorted([projB, taskMoved]))
  assert.deepEqual(idsOf({ role: "project", projectId: PROJECT.A, projectIds: [PROJECT.DESC] }), sorted([projA, projDesc, taskA, taskNoProj]))
  assert.deepEqual(idsOf({ role: "project", projectId: PROJECT.A }), sorted([projA, taskA, taskNoProj]))
  assert.equal(w.list(subtreeADesc).every((item) => item.projectId === PROJECT.A || item.projectId === PROJECT.DESC), true)
  assert.deepEqual(idsOf(undefined), allIds, "no-arg list stays global after filtered reads")
})

test("P3-VIEW-2 deck(viewer) filters Project/task rounds by live project scope and returns empty main deckId/queuedCount for non-all viewers", OPTIONS, async (t) => {
  const w = await p3World(t, {
    projectOf: { [SESSION.projA]: PROJECT.A, [SESSION.projB]: PROJECT.B },
    projectSessionOf: { [PROJECT.A]: SESSION.projA, [PROJECT.B]: SESSION.projB },
    taskOf: { [SESSION.taskA]: TASK.A, [SESSION.taskDef]: TASK.DEF, [SESSION.taskMoved]: TASK.MOVED },
    taskProjectOf: { [TASK.A]: PROJECT.A, [TASK.DEF]: PROJECT.DEFAULT, [TASK.MOVED]: PROJECT.A },
  })
  await w.askMain([Q.one])
  await w.askProject(SESSION.projA, PROJECT.A, [Q.one])
  await w.askProject(SESSION.projB, PROJECT.B, [Q.one])
  await w.askTask(SESSION.taskA, TASK.A, [Q.one])
  await w.askTask(SESSION.taskDef, TASK.DEF, [Q.one])
  await w.askTask(SESSION.taskMoved, TASK.MOVED, [Q.one])
  w.state.taskProjectOf.set(TASK.MOVED, PROJECT.B)
  const allDeck = w.deck()
  assert.ok(typeof allDeck.deckId === "string" && allDeck.deckId.length > 0)
  assert.equal(allDeck.queuedCount, 0)
  const entryOf = (deck, sessionId) => deck.decks.find((item) => item.sessionId === sessionId)
  for (const [sessionId, projectId] of [
    [SESSION.projA, PROJECT.A], [SESSION.projB, PROJECT.B],
    [SESSION.taskA, PROJECT.A], [SESSION.taskMoved, PROJECT.B], [SESSION.taskDef, PROJECT.DEFAULT],
  ]) {
    const entry = entryOf(allDeck, sessionId)
    assert.ok(entry, "deck for " + sessionId + ": " + json(allDeck.decks))
    assert.equal(entry.projectId, projectId, "deck entry projectId for " + sessionId)
    assert.ok(typeof entry.deckId === "string" && entry.deckId.length > 0)
    assert.equal(entry.queuedCount, 0)
  }
  const projectEntry = entryOf(allDeck, SESSION.projA)
  assert.deepEqual(projectEntry, { sessionId: SESSION.projA, projectId: PROJECT.A, deckId: projectEntry.deckId, queuedCount: 0 })
  assert.equal(Object.hasOwn(projectEntry, "taskId"), false)
  assert.deepEqual(w.deck({ kind: "all" }), allDeck)
  assert.deepEqual(w.deck({ role: "main" }), allDeck)
  for (const viewer of [null, { kind: "none" }, { role: "task" }]) {
    assert.deepEqual(w.deck(viewer), { deckId: null, queuedCount: 0, decks: [] }, "empty deck for " + json(viewer))
  }
  const subtreeA = w.deck({ kind: "subtree", projectId: PROJECT.A, projectIds: [] })
  assert.equal(subtreeA.deckId, null, "non-all main deck id empty")
  assert.equal(subtreeA.queuedCount, 0)
  const sessionsA = subtreeA.decks.map((item) => item.sessionId)
  assert.ok(sessionsA.includes(SESSION.projA) && sessionsA.includes(SESSION.taskA), "A scope decks: " + json(subtreeA.decks))
  for (const excluded of [SESSION.projB, SESSION.taskMoved, SESSION.taskDef, w.state.main]) assert.equal(sessionsA.includes(excluded), false, "excluded " + excluded)
  for (const entry of subtreeA.decks) assert.equal(entry.projectId, PROJECT.A, "scoped deck entry projectId: " + json(entry))
  const subtreeADefault = w.deck({ kind: "subtree", projectId: PROJECT.A, projectIds: [PROJECT.DEFAULT] })
  assert.ok(subtreeADefault.decks.some((item) => item.sessionId === SESSION.taskDef && item.projectId === PROJECT.DEFAULT))
  const subtreeB = w.deck({ kind: "subtree", projectId: PROJECT.B, projectIds: [] })
  assert.equal(subtreeB.deckId, null)
  assert.deepEqual(sorted(subtreeB.decks.map((item) => item.sessionId)), sorted([SESSION.projB, SESSION.taskMoved]))
  assert.deepEqual(sorted(w.deck({ role: "project", projectId: PROJECT.B, projectIds: [] }).decks.map((item) => item.sessionId)), sorted([SESSION.projB, SESSION.taskMoved]))
  assert.deepEqual(w.deck(), allDeck, "no-arg deck stays global after filtered reads")
})

test("P3-VIEW-1/2 scope fallback: task cards and rounds with a stored projectId snapshot use that snapshot when taskProjectOf returns undefined transiently or is omitted", OPTIONS, async (t) => {
  const w = await p3World(t, {
    taskOf: { [SESSION.taskA]: TASK.A, [SESSION.taskDef]: TASK.DEF },
    taskProjectOf: { [TASK.A]: PROJECT.A, [TASK.DEF]: PROJECT.DEFAULT },
  })
  const cardA = await w.askTask(SESSION.taskA, TASK.A, [Q.one])
  const cardDef = await w.askTask(SESSION.taskDef, TASK.DEF, [Q.one])
  const versionA = w.listed(cardA).version
  const storedA = w.stored(cardA).value
  assert.equal(storedA.projectId, PROJECT.A)
  assert.equal(w.stored(cardDef).value.projectId, PROJECT.DEFAULT)
  const assertSnapshotFallback = (stateLabel) => {
    const itemA = w.listed(cardA)
    const itemDef = w.listed(cardDef)
    assert.ok(itemA && itemDef, stateLabel + ": task cards still listed: " + json(w.list()))
    assert.equal(itemA.projectId, PROJECT.A, stateLabel + ": card uses stored snapshot")
    assert.equal(itemA.version, versionA, stateLabel + ": version stays stable")
    assert.equal(itemDef.projectId, PROJECT.DEFAULT, stateLabel + ": p_default snapshot used")
    assert.deepEqual(w.stored(cardA).value, storedA, stateLabel + ": stored record unchanged")
    const deck = w.deck()
    const roundA = deck.decks.find((entry) => entry.sessionId === SESSION.taskA)
    const roundDef = deck.decks.find((entry) => entry.sessionId === SESSION.taskDef)
    assert.ok(roundA, stateLabel + ": task A round in decks: " + json(deck.decks))
    assert.ok(roundDef, stateLabel + ": task Def round in decks: " + json(deck.decks))
    assert.equal(roundA.projectId, PROJECT.A, stateLabel + ": task round uses stored snapshot")
    assert.equal(roundDef.projectId, PROJECT.DEFAULT, stateLabel + ": p_default task round uses stored snapshot")
    const scopeA = { kind: "subtree", projectId: PROJECT.A, projectIds: [] }
    assert.deepEqual(sorted(w.list(scopeA).map((entry) => entry.cardId)), [cardA], stateLabel + ": list subtree A includes only the snapshot-A card")
    const deckA = w.deck(scopeA)
    assert.equal(deckA.deckId, null)
    assert.deepEqual(sorted(deckA.decks.map((entry) => entry.sessionId)), [SESSION.taskA], stateLabel + ": deck subtree A includes the snapshot-A task round")
    assert.equal(deckA.decks[0].projectId, PROJECT.A, stateLabel + ": scoped task round projectId matches card scope")
    const scopeDef = { kind: "subtree", projectId: PROJECT.A, projectIds: [PROJECT.DEFAULT] }
    assert.deepEqual(sorted(w.list(scopeDef).map((entry) => entry.cardId)), sorted([cardA, cardDef]), stateLabel + ": p_default listed includes snapshot-default card")
    assert.deepEqual(sorted(w.deck(scopeDef).decks.map((entry) => entry.sessionId)), sorted([SESSION.taskA, SESSION.taskDef]), stateLabel + ": p_default listed includes snapshot-default round")
    assert.equal(w.list({ kind: "subtree", projectId: PROJECT.B, projectIds: [] }).some((entry) => entry.cardId === cardA), false, stateLabel + ": subtree B excludes snapshot-A card")
    assert.equal(w.deck({ kind: "subtree", projectId: PROJECT.B, projectIds: [] }).decks.some((entry) => entry.sessionId === SESSION.taskA), false, stateLabel + ": subtree B excludes snapshot-A round")
  }
  w.state.taskProjectOf.set(TASK.A, undefined)
  w.state.taskProjectOf.set(TASK.DEF, undefined)
  assertSnapshotFallback("taskProjectOf returns undefined")
  delete w.cardsOptions.taskProjectOf
  await w.restart()
  assert.equal(w.listed(cardA)?.projectId, PROJECT.A, "after restart without taskProjectOf option: snapshot projectId")
  assert.deepEqual(Object.keys(w.cardsOptions).includes("taskProjectOf"), false, "harness: taskProjectOf omitted")
  assertSnapshotFallback("taskProjectOf omitted")
})

test("P3-VIEW-3 waiting list(viewer) and questions(viewer) filter provider rows/cards by projectId scope; unscoped rows/cards are main-only; no-arg reads stay global", OPTIONS, async () => {
  const { waiting: mod } = await modules()
  const waiting = mod.createWaitingRows({ watchRows: () => () => {} })
  const rows = [
    { id: "fbtest-p3-row-main", title: "Main only" },
    { id: "fbtest-p3-row-a", title: "Project A", projectId: PROJECT.A },
    { id: "fbtest-p3-row-desc", title: "Project A desc", projectId: PROJECT.DESC },
    { id: "fbtest-p3-row-b", title: "Project B", projectId: PROJECT.B },
    { id: "fbtest-p3-row-def", title: "Default", projectId: PROJECT.DEFAULT },
  ]
  const cards = [
    { cardId: "fbtest-p3-q-main", askedAt: 1, question: { id: "pq-main", question: "FBTEST main?" } },
    { cardId: "fbtest-p3-q-a", projectId: PROJECT.A, askedAt: 2, question: { id: "pq-a", question: "FBTEST A?" } },
    { cardId: "fbtest-p3-q-desc", projectId: PROJECT.DESC, askedAt: 3, question: { id: "pq-desc", question: "FBTEST desc?" } },
    { cardId: "fbtest-p3-q-b", projectId: PROJECT.B, askedAt: 4, question: { id: "pq-b", question: "FBTEST B?" } },
    { cardId: "fbtest-p3-q-def", projectId: PROJECT.DEFAULT, askedAt: 5, question: { id: "pq-def", question: "FBTEST default?" } },
  ]
  waiting.register("fbtest-p3-waiting", { list: () => clone(rows), onChange: () => () => {}, questions: { list: () => clone(cards), async onAnswer() {} } })
  const rowIds = (viewer) => sorted(waiting.list(viewer).map((row) => row.id))
  const questionIds = (viewer) => sorted(waiting.questions(viewer).map((card) => card.cardId))
  const allRows = sorted(rows.map((row) => row.id))
  const allCards = sorted(cards.map((card) => card.cardId))
  assert.deepEqual(rowIds(), allRows)
  assert.deepEqual(rowIds(undefined), allRows)
  assert.deepEqual(questionIds(), allCards)
  assert.deepEqual(questionIds(undefined), allCards)
  for (const viewer of [null, { kind: "none" }, { role: "task" }]) {
    assert.deepEqual(waiting.list(viewer), [], "no rows for " + json(viewer))
    assert.deepEqual(waiting.questions(viewer), [], "no questions for " + json(viewer))
  }
  for (const viewer of [{ kind: "all" }, { role: "main" }]) {
    assert.deepEqual(rowIds(viewer), allRows, "all rows for " + json(viewer))
    assert.deepEqual(questionIds(viewer), allCards, "all cards for " + json(viewer))
  }
  const subtreeA = { kind: "subtree", projectId: PROJECT.A, projectIds: [PROJECT.DESC] }
  assert.deepEqual(rowIds(subtreeA), sorted(["fbtest-p3-row-a", "fbtest-p3-row-desc"]))
  assert.deepEqual(questionIds(subtreeA), sorted(["fbtest-p3-q-a", "fbtest-p3-q-desc"]))
  const identity = { role: "project", projectId: PROJECT.A, projectIds: [PROJECT.DESC] }
  assert.deepEqual(rowIds(identity), sorted(["fbtest-p3-row-a", "fbtest-p3-row-desc"]))
  assert.deepEqual(questionIds(identity), sorted(["fbtest-p3-q-a", "fbtest-p3-q-desc"]))
  assert.deepEqual(rowIds({ role: "project", projectId: PROJECT.A }), ["fbtest-p3-row-a"])
  assert.deepEqual(questionIds({ role: "project", projectId: PROJECT.A }), ["fbtest-p3-q-a"])
  assert.deepEqual(rowIds({ kind: "subtree", projectId: PROJECT.A, projectIds: [PROJECT.DEFAULT] }), sorted(["fbtest-p3-row-a", "fbtest-p3-row-def"]))
  assert.deepEqual(questionIds({ kind: "subtree", projectId: PROJECT.A, projectIds: [PROJECT.DEFAULT] }), sorted(["fbtest-p3-q-a", "fbtest-p3-q-def"]))
  assert.equal(waiting.list(subtreeA).every((row) => row.source === "fbtest-p3-waiting"), true)
  assert.equal(waiting.questions(subtreeA).every((card) => card.source === "fbtest-p3-waiting"), true)
  assert.deepEqual(rowIds(), allRows, "no-arg read stays global after filtered reads")
})

test("P3-VIEW-4 the asks frame lists cards with their live projectId (main card omits it)", OPTIONS, async (t) => {
  const w = await p3World(t, {
    projectOf: { [SESSION.projA]: PROJECT.A },
    projectSessionOf: { [PROJECT.A]: SESSION.projA },
    taskOf: { [SESSION.taskA]: TASK.A },
    taskProjectOf: { [TASK.A]: PROJECT.A },
  })
  const mainCard = await w.askMain([Q.one])
  const projectCard = await w.askProject(SESSION.projA, PROJECT.A, [Q.one])
  const taskCard = await w.askTask(SESSION.taskA, TASK.A, [Q.one])
  const r = await routesFor(w.questions, () => w.state.main)
  const stream = frames(await r.routes.get(ROUTE.events).fetch(request(ROUTE.events, ROUTE.get)))
  t.after(async () => { await stream.cancel(); await r.dispose() })
  const frame = await stream.next()
  assert.deepEqual(frame.cards, w.list(), "frame.cards is list()")
  const byId = new Map(frame.cards.map((item) => [item.cardId, item]))
  assert.equal(Object.hasOwn(byId.get(mainCard), "projectId"), false)
  assert.equal(byId.get(projectCard)?.projectId, PROJECT.A)
  assert.equal(byId.get(taskCard)?.projectId, PROJECT.A)
})

// ============================================================================ answer copies

test("P3-COPY-1 copies.of pins task copies: legacy shape without projectOfTask; p_default uses current mainOf; non-Default uses bound Project session; unbound Project yields no copies", OPTIONS, async () => {
  const round = { sessionId: SESSION.taskA, deckId: "fbtest-p3-task-deck" }
  const answers = () => [{ cardId: "fbtest-p3-task-card", question: Q.one.question, answer: { id: Q.one.id, selected: ["One"], custom: "FBTEST note" } }]
  const legacy = await copyHarness({ main: () => "fbtest-p3-main-at-send" })
  const legacyCopies = legacy.copies.of(round, TASK.A, answers())
  assert.equal(legacyCopies.length, 1)
  const [old] = legacyCopies
  assert.equal(Object.hasOwn(old, "projectId"), false, "legacy copy has no projectId field: " + json(old))
  assert.equal(old.mainSessionId, "fbtest-p3-main-at-send")
  assert.equal(old.taskId, TASK.A)
  assert.equal(old.sessionId, SESSION.taskA)
  assert.equal(old.deckId, round.deckId)
  assert.equal(old.custom, "FBTEST note")
  for (const value of [null, undefined, "", " ", " \t\n ", PROJECT.DEFAULT]) {
    const harness = await copyHarness({ main: "fbtest-p3-main-1", projectOfTask: () => value, projectSessionOf: () => SESSION.projA })
    harness.state.main = "fbtest-p3-main-2"
    const copies = harness.copies.of(round, TASK.A, answers())
    assert.equal(copies.length, 1, "p_default copy for " + json(value))
    assert.equal(copies[0].projectId, PROJECT.DEFAULT, "p_default projectId for " + json(value))
    assert.equal(copies[0].mainSessionId, "fbtest-p3-main-2", "current main at send for " + json(value))
    assert.equal(copies[0].taskId, TASK.A)
    assert.equal(harness.state.projectSessionCalls.length, 0, "p_default never calls projectSessionOf for a copy")
  }
  let currentMain = "fbtest-p3-main-1"
  const bound = await copyHarness({ main: () => currentMain, projectOfTask: () => PROJECT.A, projectSessionOf: (projectId) => { assert.equal(projectId, PROJECT.A); return SESSION.projA } })
  const first = bound.copies.of(round, TASK.A, answers())
  assert.equal(first.length, 1)
  assert.equal(first[0].projectId, PROJECT.A)
  assert.equal(first[0].mainSessionId, SESSION.projA)
  currentMain = "fbtest-p3-main-2"
  const second = bound.copies.of(round, TASK.A, answers())
  assert.equal(second[0].mainSessionId, SESSION.projA, "Project session pins the copy, not the current main")
  for (const missing of [null, undefined, "", " ", " \t"]) {
    const unbound = await copyHarness({ main: "fbtest-p3-main-1", projectOfTask: () => PROJECT.A, projectSessionOf: () => missing })
    const none = unbound.copies.of(round, TASK.A, answers())
    assert.deepEqual(none, [], "unbound Project yields no copies for " + json(missing))
    assert.ok(unbound.state.warnings.length > 0, "unbound Project warns: " + json(unbound.state.warnings))
    assert.equal(unbound.state.activations, 0)
  }
  const multiHarness = await copyHarness({ main: "fbtest-p3-main-1", projectOfTask: () => PROJECT.A, projectSessionOf: () => SESSION.projA })
  const multi = multiHarness.copies.of(round, TASK.A, [
    { cardId: "c1", question: "Q1?", answer: { id: "q1", selected: ["One"] } },
    { cardId: "c2", question: "Q2?", answer: { id: "q2", selected: [], custom: "FBTEST text" } },
  ])
  assert.deepEqual(multi.map((copy) => [copy.cardId, copy.questionId, copy.mainSessionId, copy.projectId]), [["c1", "q1", SESSION.projA, PROJECT.A], ["c2", "q2", SESSION.projA, PROJECT.A]])
  assert.equal(Object.hasOwn(multi[0], "custom"), false)
  assert.equal(multi[1].custom, "FBTEST text")
})

test("P3-COPY-1 fail-closed destinationOf: projectOfTask throwing or returning a malformed non-string yields no copies and never falls back to main; explicit undefined/null/blank/p_default remain Default -> mainOf", OPTIONS, async () => {
  const round = { sessionId: SESSION.taskA, deckId: "fbtest-p3-task-deck" }
  const answers = () => [{ cardId: "fbtest-p3-task-card", question: Q.one.question, answer: { id: Q.one.id, selected: ["One"] } }]
  const malformed = [
    ["throws Error", () => { throw new Error("fbtest: project lookup failed") }],
    ["throws non-Error", () => { throw "fbtest: project lookup failed" }],
    ["number 42", () => 42],
    ["number 0", () => 0],
    ["NaN", () => Number.NaN],
    ["object", () => ({ projectId: PROJECT.A })],
    ["array", () => [PROJECT.A]],
    ["boolean", () => true],
  ]
  for (const [label, projectOfTask] of malformed) {
    const harness = await copyHarness({ main: () => "fbtest-p3-main-must-not-be-used", projectOfTask, projectSessionOf: () => SESSION.projA })
    let copies
    let thrown
    try { copies = harness.copies.of(round, TASK.A, answers()) } catch (error) { thrown = error }
    assert.equal(thrown, undefined, label + ": copies.of must not throw")
    assert.deepEqual(copies, [], label + ": fail closed returns no copies")
    assert.equal(harness.state.mainCalls, 0, label + ": never falls back to mainOf")
    assert.equal(harness.state.projectSessionCalls.length, 0, label + ": no Project session lookup")
  }
  for (const value of [undefined, null, "", " ", " \t\n ", PROJECT.DEFAULT]) {
    const harness = await copyHarness({ main: "fbtest-p3-main-explicit", projectOfTask: () => value, projectSessionOf: () => SESSION.projA })
    const copies = harness.copies.of(round, TASK.A, answers())
    assert.equal(copies.length, 1, "explicit " + json(value) + " still creates a copy")
    assert.equal(copies[0].projectId, PROJECT.DEFAULT)
    assert.equal(copies[0].mainSessionId, "fbtest-p3-main-explicit")
  }
  const legacy = await copyHarness({ main: "fbtest-p3-main-legacy" })
  const legacyCopies = legacy.copies.of(round, TASK.A, answers())
  assert.equal(legacyCopies.length, 1)
  assert.equal(Object.hasOwn(legacyCopies[0], "projectId"), false)
  assert.equal(legacyCopies[0].mainSessionId, "fbtest-p3-main-legacy")
})

test("P3-COPY-2 copyOf accepts old records without projectId and new records with optional nonblank projectId, rejecting malformed projectId", OPTIONS, async () => {
  const harness = await copyHarness({ main: "fbtest-p3-main-1" })
  const legacyRecord = harness.copies.of({ sessionId: SESSION.taskA, deckId: "d1" }, TASK.A, [{ cardId: "c1", question: "Q?", answer: { id: "q1", selected: ["One"] } }])[0]
  assert.deepEqual(harness.copyOf(legacyRecord), legacyRecord)
  assert.ok(harness.copyOf({ ...legacyRecord, projectId: PROJECT.A }))
  assert.equal(harness.copyOf({ ...legacyRecord, projectId: PROJECT.A }).projectId, PROJECT.A)
  assert.ok(harness.copyOf({ ...legacyRecord, projectId: PROJECT.DEFAULT }))
  for (const bad of ["", " ", " \t\n ", 42, null, true, {}, []]) {
    assert.equal(harness.copyOf({ ...legacyRecord, projectId: bad }), undefined, "malformed projectId " + json(bad))
  }
})

test("P3-COPY-3 recover/sent backfill copies pinned to an archived/cold Project session through openLog without activating, dedupe, and keep p_default copies on the old main after Clear", OPTIONS, async () => {
  const projectCopy = { version: 1, copyId: "fbtest-p3-copy-1", mainSessionId: SESSION.projA, projectId: PROJECT.A, taskId: TASK.A, title: "FBTEST P3 task", sessionId: SESSION.taskA, deckId: "fbtest-p3-deck", cardId: "fbtest-p3-card", questionId: Q.one.id, question: Q.one.question, selected: ["One"] }
  const oldMainCopy = { ...projectCopy, copyId: "fbtest-p3-copy-def", mainSessionId: "fbtest-p3-main-old", projectId: PROJECT.DEFAULT }
  const harness = await copyHarness({ main: "fbtest-p3-main-new", known: [projectCopy], agentOf: () => undefined })
  await harness.copies.recover({ id: "fbtest-p3-main-new", session: { id: "fbtest-p3-main-new" } })
  assert.equal(harness.state.activations, 0, "archived Project session is never activated or woken")
  assert.equal(harness.state.opens.length, 1, "stored log opened once: " + json(harness.state.opens.map((entry) => entry.id)))
  assert.equal(harness.state.opens[0].id, SESSION.projA)
  assert.equal(harness.state.opens[0].access, "write")
  const handle = harness.state.opens[0].handle
  assert.equal(handle.appended.length, 1)
  assert.deepEqual(handle.appended[0].data, projectCopy)
  assert.equal(handle.appended[0].type, harness.ANSWER_COPY.record)
  assert.equal(handle.appended[0].ignorable, true)
  assert.equal(handle.flushed, 1)
  assert.equal(handle.closed, 1)
  const existingEvent = { type: harness.ANSWER_COPY.record, seq: 0, time: 1, ignorable: true, data: clone(projectCopy) }
  const idempotent = await copyHarness({ main: "fbtest-p3-main-new", known: [projectCopy], logEvents: [existingEvent] })
  await idempotent.copies.recover({ id: "fbtest-p3-main-new", session: { id: "fbtest-p3-main-new" } })
  assert.equal(idempotent.state.opens.length, 1)
  assert.equal(idempotent.state.opens[0].handle.appended.length, 0, "already stored copy not duplicated")
  assert.equal(idempotent.state.opens[0].handle.flushed, 0)
  assert.equal(idempotent.state.opens[0].handle.closed, 1)
  const oldMain = await copyHarness({ main: "fbtest-p3-main-new", known: [oldMainCopy], agentOf: () => undefined })
  await oldMain.copies.recover({ id: "fbtest-p3-main-new", session: { id: "fbtest-p3-main-new" } })
  assert.equal(oldMain.state.opens.length, 1)
  assert.equal(oldMain.state.opens[0].id, "fbtest-p3-main-old", "p_default copy stays on the old main after Clear")
  assert.equal(oldMain.state.opens[0].handle.appended[0].data.mainSessionId, "fbtest-p3-main-old")
  assert.equal(oldMain.state.activations, 0)
  const sentHarness = await copyHarness({ main: "fbtest-p3-main-new", known: [projectCopy], agentOf: () => undefined })
  await sentHarness.copies.sent([projectCopy])
  assert.equal(sentHarness.state.opens[0].id, SESSION.projA)
  assert.equal(sentHarness.state.activations, 0)
  const sentOld = await copyHarness({ main: "fbtest-p3-main-new", known: [oldMainCopy], agentOf: () => undefined })
  await sentOld.copies.sent([oldMainCopy])
  assert.equal(sentOld.state.opens[0].id, "fbtest-p3-main-old")
  assert.equal(sentOld.state.activations, 0)
})

test("P3-COPY-4 install on a live Project session injects unconverted copies into its next natural pre-step, not into an empty first step or converted copies", OPTIONS, async () => {
  const { host, copies: copyMod } = await modules()
  const { ANSWER_COPY } = copyMod
  const harness = await copyHarness({ main: SESSION.projA, projectOfTask: () => PROJECT.A, projectSessionOf: () => SESSION.projA })
  const copy = harness.copies.of({ sessionId: SESSION.taskA, deckId: "fbtest-p3-deck" }, TASK.A, [{ cardId: "fbtest-p3-card", question: Q.one.question, answer: { id: Q.one.id, selected: ["One"], custom: "FBTEST note" } }])[0]
  const events = [{ type: ANSWER_COPY.record, seq: 0, time: 1, ignorable: true, data: clone(copy) }]
  const live = { id: SESSION.projA, session: { id: SESSION.projA, inheritedEventCount: 0, async readEvents(from) { return events.filter((event) => event.seq >= (from ?? 0)).map((event) => clone(event)) } } }
  const listeners = new Map()
  const agentCtx = { on(name, fn, prepend) { if (!listeners.has(name)) listeners.set(name, []); listeners.get(name).push({ fn, prepend }); return () => {} } }
  await harness.copies.install(agentCtx, live)
  const entries = listeners.get(host.HOST.preStep)
  assert.equal(entries?.length, 1, "pre-step listener installed")
  const [entry] = entries
  assert.equal(entry.prepend, true, "pre-step listener prepended")
  const existing = { id: "fbtest-p3-existing", role: "user", content: [{ type: "text", text: "FBTEST existing input" }] }
  const decision = { kind: host.HOST.enter, messages: [clone(existing)] }
  const injected = await entry.fn({ agent: live, messages: [{ id: "fbtest-p3-claimed" }], step: 1, signal: new AbortController().signal }, async () => clone(decision))
  assert.equal(injected.kind, host.HOST.enter)
  assert.equal(injected.messages.length, 2, "unconverted copy injected once: " + json(injected.messages))
  const [native, kept] = injected.messages
  assert.equal(native.id, ANSWER_COPY.messageIdPrefix + copy.copyId)
  assert.equal(native.role, "user")
  assert.deepEqual(native.source, { kind: "fishball-task-answer-copy", copyId: copy.copyId })
  assert.ok(native.content[0].text.includes(copy.taskId))
  assert.ok(native.content[0].text.includes(copy.question))
  assert.ok(native.content[0].text.includes("One"))
  assert.ok(native.content[0].text.includes("FBTEST note"))
  assert.deepEqual(kept, existing)
  const empty = await entry.fn({ agent: live, messages: [], step: 1, signal: new AbortController().signal }, async () => ({ kind: host.HOST.enter, messages: [] }))
  assert.deepEqual(empty, { kind: host.HOST.enter, messages: [] }, "empty first step gets no injection")
  const nativeEvent = { type: host.HOST.userMessage, seq: 1, time: 2, data: { id: ANSWER_COPY.messageIdPrefix + copy.copyId, role: "user", source: { kind: "fishball-task-answer-copy", copyId: copy.copyId }, content: [{ type: "text", text: "converted" }] } }
  const converted = { id: SESSION.projA, session: { id: SESSION.projA, inheritedEventCount: 0, async readEvents() { return [clone(events[0]), clone(nativeEvent)] } } }
  const convertedListeners = new Map()
  await harness.copies.install({ on(name, fn, prepend) { if (!convertedListeners.has(name)) convertedListeners.set(name, []); convertedListeners.get(name).push({ fn, prepend }); return () => {} } }, converted)
  const [convertedEntry] = convertedListeners.get(host.HOST.preStep)
  const convertedDecision = { kind: host.HOST.enter, messages: [clone(existing)] }
  const afterConverted = await convertedEntry.fn({ agent: converted, messages: [{ id: "x" }], step: 1, signal: new AbortController().signal }, async () => clone(convertedDecision))
  assert.deepEqual(afterConverted, convertedDecision, "converted copy injected again")
})

// ============================================================================ C06 high-risk

test("P3-HR-1 useApproval and the high-risk gate refuse any Project-issued proof (Project card or projected card with projectId and no taskId) with HIGH_RISK.refusal.projectCard and its message, even after an approving answer", OPTIONS, async (t) => {
  const { highRisk } = await modules()
  const { HIGH_RISK, createHighRiskGate } = highRisk
  assert.equal(typeof HIGH_RISK.refusal.projectCard, "string")
  assert.ok(HIGH_RISK.refusal.projectCard.length > 0)
  const projectCode = HIGH_RISK.refusal.projectCard
  assert.equal(typeof HIGH_RISK.text?.[projectCode], "string", "projectCard refusal has a message")
  assert.ok(HIGH_RISK.text[projectCode].length > 0)
  const w = await p3World(t, { projectOf: { [SESSION.projA]: PROJECT.A }, projectSessionOf: { [PROJECT.A]: SESSION.projA } })
  const request = { sessionId: WORKER, requestId: "fbtest-p3-approval-1" }
  const q = approveQuestion("p3-hr-project", request)
  const cardId = await w.askProject(SESSION.projA, PROJECT.A, [q])
  const answered = await w.submitLane(SESSION.projA, cardId, [{ id: q.id, selected: ["Approve"], clicked: true }])
  assert.equal(answered.result?.ok, true, "project approve answer accepted: " + json(answered.result))
  assert.ok(w.stored(cardId).value.approvedIds?.includes(q.id), "project card answered approve: " + json(w.stored(cardId)?.value))
  const refused = await w.questions.useApproval({ cardId, questionId: q.id }, request)
  assert.equal(refused?.ok, false, "project card proof refused: " + json(refused))
  assert.equal(refused?.code, projectCode, "projectCard refusal code: " + json(refused))
  const refusedGive = await w.questions.useApproval({ cardId, questionId: q.id }, request, true)
  assert.equal(refusedGive?.ok, false, "project card proof refused on give: " + json(refusedGive))
  assert.equal(refusedGive?.code, projectCode)
  const gate = createHighRiskGate({ enabled: () => true, useApproval: (ref, req, give) => w.questions.useApproval(ref, req, give) })
  const sent = []
  const args = { sessionId: WORKER, approvalId: request.requestId, offerId: request.requestId + ".r1", answer: { decision: "allow", risk: "high", reason: "FBTEST reason" }, userApproval: { cardId, questionId: q.id } }
  const gateOut = await gate.guard(TOOL.approvalAnswer, args, async (actual) => { sent.push(clone(actual)); return { ok: true, accepted: true } })
  assert.equal(gateOut?.ok, false, "gate refuses project proof: " + json(gateOut))
  assert.equal(gateOut?.code, projectCode)
  assert.equal(gateOut?.message, HIGH_RISK.text[projectCode], "gate carries the projectCard message")
  assert.deepEqual(sent, [], "nothing sent with a project proof")
  const projectedQ = approveQuestion("p3-hr-projected", request)
  const provider = await w.registerProvider("fbtest-p3-hr-provider", [], [{ cardId: "fbtest-p3-hr-projected-card", projectId: PROJECT.A, askedAt: 10, question: projectedQ }])
  const projectedListed = w.listed("fbtest-p3-hr-projected-card")
  assert.equal(projectedListed?.sessionId, SESSION.projA)
  assert.equal(projectedListed?.projectId, PROJECT.A)
  const projectedAnswered = await w.submitLane(SESSION.projA, "fbtest-p3-hr-projected-card", [{ id: projectedQ.id, selected: ["Approve"], clicked: true }])
  assert.equal(projectedAnswered.result?.ok, true, json(projectedAnswered.result))
  assert.ok(w.stored("fbtest-p3-hr-projected-card")?.value?.approvedIds?.includes(projectedQ.id), "projected card answered approve: " + json(w.stored("fbtest-p3-hr-projected-card")?.value))
  const projectedRefused = await w.questions.useApproval({ cardId: "fbtest-p3-hr-projected-card", questionId: projectedQ.id }, request)
  assert.equal(projectedRefused?.ok, false, "projected Project proof refused: " + json(projectedRefused))
  assert.equal(projectedRefused?.code, projectCode)
  assert.equal(provider.calls.length, 1, "projected provider received the answer")
  const projectedGate = await gate.guard(TOOL.approvalAnswer, { sessionId: WORKER, approvalId: request.requestId, offerId: request.requestId + ".r1", answer: { decision: "allow", risk: "high", reason: "FBTEST reason" }, userApproval: { cardId: "fbtest-p3-hr-projected-card", questionId: projectedQ.id } }, async (actual) => { sent.push(clone(actual)); return { ok: true, accepted: true } })
  assert.equal(projectedGate?.code, projectCode)
  assert.deepEqual(sent, [])
  const defQ = approveQuestion("p3-hr-def-projected", request)
  await w.registerProvider("fbtest-p3-hr-def-provider", [], [{ cardId: "fbtest-p3-hr-def-card", projectId: PROJECT.DEFAULT, askedAt: 11, question: defQ }])
  const defListed = w.listed("fbtest-p3-hr-def-card")
  assert.equal(defListed?.projectId, PROJECT.DEFAULT)
  const defAnswered = await w.submitLane(w.state.main, "fbtest-p3-hr-def-card", [{ id: defQ.id, selected: ["Approve"], clicked: true }])
  assert.equal(defAnswered.result?.ok, true, json(defAnswered.result))
  assert.ok(w.stored("fbtest-p3-hr-def-card")?.value?.approvedIds?.includes(defQ.id), "p_default projected card answered approve")
  const defRefused = await w.questions.useApproval({ cardId: "fbtest-p3-hr-def-card", questionId: defQ.id }, request)
  assert.equal(defRefused?.ok, false, "p_default projected Project-issued proof refused: " + json(defRefused))
  assert.equal(defRefused?.code, projectCode)
})

test("P3-HR-2 bound task cards (taskId + projectId) and main cards still approve; switch-off path still sends unchecked and stripped", OPTIONS, async (t) => {
  const { highRisk } = await modules()
  const { HIGH_RISK, createHighRiskGate } = highRisk
  const w = await p3World(t, {
    taskOf: { [SESSION.taskA]: TASK.A },
    taskProjectOf: { [TASK.A]: PROJECT.A },
    projectOf: { [SESSION.projA]: PROJECT.A },
    projectSessionOf: { [PROJECT.A]: SESSION.projA },
  })
  const request = { sessionId: WORKER, requestId: "fbtest-p3-approval-task" }
  const q = approveQuestion("p3-hr-task", request)
  const taskCard = await w.askTask(SESSION.taskA, TASK.A, [q])
  const stored = w.stored(taskCard).value
  assert.deepEqual({ taskId: stored.taskId, projectId: stored.projectId }, { taskId: TASK.A, projectId: PROJECT.A })
  await w.submitLane(SESSION.taskA, taskCard, [{ id: q.id, selected: ["Approve"], clicked: true }])
  assert.ok(w.stored(taskCard).value.approvedIds?.includes(q.id), "task card approved: " + json(w.stored(taskCard)?.value))
  const caller = { task: { taskId: TASK.A, bindingId: "fbtest-p3-binding" }, taskSessionId: SESSION.taskA, workerSessionId: WORKER, requestId: request.requestId, offerId: request.requestId + ".r1", targetId: "fbtest-p3-target", endpointEpoch: 1 }
  const taskApproval = await w.questions.useApproval({ cardId: taskCard, questionId: q.id }, request, false, caller)
  assert.equal(taskApproval?.ok, true, "task card with projectId still approves its bound task: " + json(taskApproval))
  const taskReplay = await w.questions.useApproval({ cardId: taskCard, questionId: q.id }, request, false, caller)
  assert.equal(taskReplay?.ok, false)
  assert.equal(taskReplay?.code, HIGH_RISK.refusal.used)
  const mainRequest = { sessionId: WORKER, requestId: "fbtest-p3-approval-main" }
  const mainQ = approveQuestion("p3-hr-main", mainRequest)
  const mainCard = await w.askMain([mainQ])
  await w.submitLane(w.state.main, mainCard, [{ id: mainQ.id, selected: ["Approve"], clicked: true }])
  assert.ok(w.stored(mainCard).value.approvedIds?.includes(mainQ.id))
  const gate = createHighRiskGate({ enabled: () => true, useApproval: (ref, req, give) => w.questions.useApproval(ref, req, give) })
  const sent = []
  const args = { sessionId: WORKER, approvalId: mainRequest.requestId, offerId: mainRequest.requestId + ".r1", answer: { decision: "allow", risk: "high", reason: "FBTEST reason" }, userApproval: { cardId: mainCard, questionId: mainQ.id } }
  const out = await gate.guard(TOOL.approvalAnswer, args, async (actual) => { sent.push(clone(actual)); return { ok: true, accepted: true } })
  assert.equal(out?.ok, true, "main card approval still works: " + json(out))
  assert.equal(sent.length, 1)
  assert.equal(JSON.stringify(sent[0]).includes(HIGH_RISK.argument), false, "userApproval stripped")
  assert.deepEqual(sent[0].answer, { decision: "allow", risk: "high", reason: "FBTEST reason" })
  let checks = 0
  const offGate = createHighRiskGate({ enabled: () => false, useApproval: async () => { checks += 1; return { ok: true } } })
  const offSent = []
  const offArgs = { sessionId: WORKER, approvalId: "fbtest-p3-off", offerId: "fbtest-p3-off.r1", answer: { decision: "allow", risk: "high", reason: "FBTEST reason" }, userApproval: { cardId: "fbtest-p3-any", questionId: "any-q" } }
  const offOut = await offGate.guard(TOOL.approvalAnswer, offArgs, async (actual) => { offSent.push(clone(actual)); return { ok: true, accepted: true } })
  assert.equal(offOut?.ok, true)
  assert.equal(checks, 0, "switch off never checks the approval")
  assert.equal(offSent.length, 1)
  assert.equal(Object.hasOwn(offSent[0], HIGH_RISK.argument), false)
  assert.equal(Object.hasOwn(offSent[0].answer, HIGH_RISK.argument), false)
  assert.deepEqual(offSent[0].answer, { decision: "allow", risk: "high", reason: "FBTEST reason" })
})

// ==================================================================== RV-C9: a direct projected question
// The formal review's #4 (2026-12-22): the owner's answer to an escalated request is the task's, so it is given to the
// provider at once and never passes through the manager's lane. | card | lane | provider | : direct -> onAnswer now, no record;
// not direct -> as before (P3-CARD-7).
const DIRECT = Object.freeze({ source: "fbtest-c9-provider", refusal: "FBTEST that request is no longer open" })
const directCard = (name, projectId, more = {}) => ({ cardId: "fbtest-c9-" + name, projectId, askedAt: 1, direct: true, question: { id: "c9-" + name, question: "FBTEST Delete " + name + "?", options: [{ label: "Yes" }, { label: "No" }] }, ...more })
const c9World = (t, more = {}) => p3World(t, { projectOf: { [SESSION.projA]: PROJECT.A }, projectSessionOf: { [PROJECT.A]: SESSION.projA }, ...more })
const yes = (card, custom) => [{ id: card.question.id, selected: ["Yes"], ...(custom === undefined ? {} : { custom }) }]
const answerOf = (card, custom) => ({ cardId: card.cardId, questionId: card.question.id, selected: ["Yes"], ...(custom === undefined ? {} : { custom }) })
function assertNoLane(w, where) {
  assert.deepEqual(w.state.projectEnqueues, [], where + ": nothing on the Project's lane")
  assert.deepEqual(w.state.taskEnqueues, [], where + ": nothing on a task's lane")
  assert.deepEqual(w.queue.pending(), [], where + ": nothing on main's lane")
}

for (const [who, projectId, sessionOf] of [["a Project", PROJECT.A, () => SESSION.projA], ["Default Project", PROJECT.DEFAULT, (w) => w.state.main]]) {
  test("RV-C9-DT " + who + "'s direct card: the owner's answer reaches provider.onAnswer at once, while the manager is busy (its lane admits nothing), with no record or wake on any lane; another card of the round stays open and is answered the same way", OPTIONS, async (t) => {
    const w = await c9World(t)
    const [one, two] = [directCard("one", projectId), directCard("two", projectId)]
    const provider = await w.registerProvider(DIRECT.source, [], [one, two])
    const first = await w.submitLane(sessionOf(w), one.cardId, yes(one, "FBTEST custom"), { settle: false, close: false })
    assert.equal(first.result?.ok, true, json(first.result))
    assert.deepEqual(provider.calls, [answerOf(one, "FBTEST custom")], "given at once, before any lane settled")
    assertNoLane(w, "the first")
    assert.equal(w.listed(one.cardId), null, "answered")
    assert.ok(w.listed(two.cardId), "the other stays open")
    const second = await w.submitLane(sessionOf(w), two.cardId, yes(two), { settle: false, close: false })
    assert.equal(second.result?.ok, true, json(second.result))
    assert.deepEqual(provider.calls, [answerOf(one, "FBTEST custom"), answerOf(two)])
    assertNoLane(w, "the second")
  })
}

test("RV-C9-ST a direct card whose Project's lane cannot take a record (archived): the answer still reaches the provider once", OPTIONS, async (t) => {
  const w = await c9World(t)
  w.cardsOptions.enqueueForProject = async () => { throw Object.assign(new Error("fbtest: archived"), { code: "wake-unavailable" }) }
  // The cards module takes its ports when it is made.
  await w.restart()
  const card = directCard("archived", PROJECT.A)
  const provider = await w.registerProvider(DIRECT.source, [], [card])
  const { result } = await w.submitLane(SESSION.projA, card.cardId, yes(card), { settle: false, close: false })
  assert.equal(result?.ok, true, json(result))
  assert.deepEqual(provider.calls, [answerOf(card)])
  assert.equal(w.listed(card.cardId), null)
})

test("RV-C9-ST a direct card beside the Project's own open ask_user card: the direct answer is given at once, the own card stays open and later goes through the Project's lane as before", OPTIONS, async (t) => {
  const w = await c9World(t)
  const card = directCard("beside", PROJECT.A)
  const provider = await w.registerProvider(DIRECT.source, [], [card])
  const own = await w.askProject(SESSION.projA, PROJECT.A, [Q.one])
  const { result } = await w.submitLane(SESSION.projA, card.cardId, yes(card), { settle: false, close: false })
  assert.equal(result?.ok, true, json(result))
  assert.deepEqual(provider.calls, [answerOf(card)])
  assertNoLane(w, "the direct answer")
  assert.ok(w.listed(own), "the own card stays open")
  const later = await w.submitLane(SESSION.projA, own, [{ id: Q.one.id, selected: ["One"] }])
  assert.equal(later.result?.ok, true, json(later.result))
  assert.ok(w.state.projectEnqueues.length >= 1, "the own answer goes through the lane")
  assert.equal(json(w.state.projectEnqueues).includes(card.cardId), false, "which never carries the direct one")
  assert.equal(provider.calls.length, 1)
})

test("RV-C9-DT the provider refuses a direct answer: the owner gets it back with the reason, the card open and answerable again, no lane used", OPTIONS, async (t) => {
  const w = await c9World(t)
  const card = directCard("refused", PROJECT.A)
  const options = { fail: DIRECT.refusal, remove: false }
  const provider = await w.registerProvider(DIRECT.source, [], [card], options)
  const { result } = await w.submitLane(SESSION.projA, card.cardId, yes(card, "FBTEST words"), { settle: false, close: false })
  assert.deepEqual(provider.calls, [answerOf(card, "FBTEST words")])
  const listed = w.listed(card.cardId)
  assert.ok(listed, "the card is back: " + json(result))
  const shown = json([result, listed])
  assert.ok(shown.includes(DIRECT.refusal), "with the reason: " + shown)
  assert.ok(json(listed).includes("FBTEST words"), "with the owner's words: " + json(listed))
  assertNoLane(w, "refused")
  delete options.fail
  const again = await w.submitLane(SESSION.projA, card.cardId, yes(card), { settle: false, close: false })
  assert.equal(again.result?.ok, true, "answerable again: " + json(again.result))
  assert.deepEqual(provider.calls.at(-1), answerOf(card))
})

test("RV-C9-ST the provider goes away between the frame and the answer: refused, nothing on a lane, nothing lost; back again, the same card is answered", OPTIONS, async (t) => {
  const w = await c9World(t)
  const card = directCard("away", PROJECT.A)
  const gone = await w.registerProvider(DIRECT.source, [], [card])
  const body = w.answerBody(SESSION.projA, card.cardId, yes(card))
  gone.dispose()
  const refused = await w.questions.answer(body)
  assert.equal(refused?.ok, false, json(refused))
  assert.deepEqual(gone.calls, [])
  assertNoLane(w, "unavailable")
  const back = await w.registerProvider(DIRECT.source, [], [card])
  assert.ok(w.listed(card.cardId), "nothing lost")
  const { result } = await w.submitLane(SESSION.projA, card.cardId, yes(card), { settle: false, close: false })
  assert.equal(result?.ok, true, json(result))
  assert.deepEqual(back.calls, [answerOf(card)])
})

test("RV-C9-ST an exact retry of a direct submission answers the same and calls onAnswer once, also when both arrive together", OPTIONS, async (t) => {
  const w = await c9World(t)
  const [one, two] = [directCard("retry", PROJECT.A), directCard("twice", PROJECT.A)]
  const provider = await w.registerProvider(DIRECT.source, [], [one, two])
  const body = w.answerBody(SESSION.projA, one.cardId, yes(one))
  const first = await w.questions.answer(body)
  assert.equal(first?.ok, true, json(first))
  assert.deepEqual(await w.questions.answer(clone(body)), first, "the same answer")
  const both = w.answerBody(SESSION.projA, two.cardId, yes(two))
  const [a, b] = await Promise.all([w.questions.answer(both), w.questions.answer(clone(both))])
  assert.equal(a?.ok, true, json(a))
  assert.deepEqual(b, a)
  assert.deepEqual(provider.calls, [answerOf(one), answerOf(two)], "one onAnswer each")
})

test("RV-C9-EP a direct answer with attachments is invalid-arguments: no onAnswer, nothing written, the card still open", OPTIONS, async (t) => {
  const w = await c9World(t)
  const card = directCard("files", PROJECT.A)
  const provider = await w.registerProvider(DIRECT.source, [], [card])
  const before = w.entries()
  const { result } = await w.submitLane(SESSION.projA, card.cardId, yes(card), { attachments: [PNG], settle: false, close: false })
  assert.deepEqual([result?.ok, result?.code], [false, "invalid-arguments"], json(result))
  assert.deepEqual(provider.calls, [])
  assert.deepEqual(w.entries(), before, "nothing written")
  assert.deepEqual(w.state.admitCalls, [], "refused before any file is stored (MUT C03)")
  assertNoLane(w, "attachments")
  assert.ok(w.listed(card.cardId))
})

test("C04-ST a card that becomes direct while the owner's file is being stored: refused as files-not-taken, no onAnswer, nothing written, the card still open", OPTIONS, async (t) => {
  const w = await c9World(t)
  const card = directCard("turns-direct", PROJECT.A, { direct: false })
  const provider = await w.registerProvider(DIRECT.source, [], [card])
  const before = w.entries()
  const body = w.answerBody(SESSION.projA, card.cardId, yes(card), { attachments: [PNG] })
  const admit = w.cardsOptions.admitAttachments
  w.cardsOptions.admitAttachments = async (...args) => { const out = await admit(...args); provider.setCards([{ ...card, direct: true }]); return out }
  // The cards module takes its ports when it is made.
  await w.restart()
  const result = await w.questions.answer(body)
  assert.equal(w.state.admitCalls.length, 1, "harness: it changed during the upload")
  assert.deepEqual([result?.ok, result?.code, result?.reason], [false, "invalid-arguments", "files-not-taken"], json(result))
  assert.deepEqual(provider.calls, [])
  assert.deepEqual(w.entries(), before, "nothing written")
  assert.ok(w.listed(card.cardId))
})

test("RV-C9-EP control: a projected card without direct (absent or false) still waits for its lane's admission before onAnswer", OPTIONS, async (t) => {
  const w = await c9World(t)
  for (const more of [{ direct: undefined }, { direct: false }]) {
    const card = directCard("lane" + String(more.direct), PROJECT.A, more)
    const provider = await w.registerProvider(DIRECT.source + String(more.direct), [], [card])
    const before = w.state.projectEnqueues.length
    const { result } = await w.submitLane(SESSION.projA, card.cardId, yes(card), { settle: false })
    assert.equal(result?.ok, true, json(result))
    assert.ok(w.state.projectEnqueues.slice(before).some((entry) => json(entry.events).includes(card.cardId)), "queued on the Project's lane")
    assert.deepEqual(provider.calls, [], "not before admission")
    await w.settleLane(SESSION.projA)
    assert.deepEqual(provider.calls, [answerOf(card)])
    provider.dispose()
  }
})

// ==================================================================== RV2-R2: closed means the round really ended
// The review of 5954a1130, N2: a page locks every card of a round it was told is closed, so `closed: true` for a round that goes
// on locks each later card of that session until a reload. The page's half is fishball-ui's direct-answer-round.test.mjs.
const roundOf = (w, sessionId) => { const deck = w.deck(); return sessionId === w.state.main ? deck.deckId : deck.decks.find((entry) => entry.sessionId === sessionId)?.deckId ?? null }
/** Submits as the page does; the answer's `closed` must say exactly whether the round it names ended (a session without an open card lists no round). */
async function answersTruly(w, sessionId, cardId, answers, where) {
  const sent = await w.submitLane(sessionId, cardId, answers, { settle: false, close: false })
  assert.equal(sent.result?.ok, true, where + ": " + json(sent.result))
  const now = roundOf(w, sessionId)
  if (now !== null) assert.equal(sent.result.closed, now !== sent.body.deckId, where + ": closed says whether the round ended: " + json([sent.result, sent.body.deckId, roundOf(w, sessionId)]))
  return sent
}
const HIGH_RISK = Object.freeze({ id: "rv2-approve", question: "FBTEST Allow the high-risk request?", options: [{ label: "Approve", approve: true }, { label: "Decline" }], choiceRequired: true, request: { sessionId: "fbtest-rv2-worker", requestId: "apr_fbtest_rv2" } })

for (const [who, projectId, sessionOf, ask] of [
  ["main's", PROJECT.DEFAULT, (w) => w.state.main, (w, questions) => w.askMain(questions)],
  ["a Project's", PROJECT.A, () => SESSION.projA, (w, questions) => w.askProject(SESSION.projA, PROJECT.A, questions)],
]) {
  test("RV2-R2-ST " + who + " deck: a direct card answered as the only open one, exactly retried, then later cards of that session (a question, a high-risk approval) in the same tab: none is in a round the page was told is closed, each is answered", OPTIONS, async (t) => {
    const w = await c9World(t)
    const card = directCard("only", projectId)
    const provider = await w.registerProvider(DIRECT.source, [], [card])
    const sessionId = sessionOf(w)
    const told = new Set()
    const note = ({ result, body }) => { if (result.closed) told.add(body.deckId) }
    const first = await answersTruly(w, sessionId, card.cardId, yes(card), "the direct answer")
    note(first)
    assert.equal(first.result.closed, false, "nothing of that session was sent, so its round goes on")
    assert.deepEqual(await w.questions.answer(clone(first.body)), first.result, "an exact retry answers the same")
    assert.equal(provider.calls.length, 1)
    for (const question of [Q.one, HIGH_RISK]) {
      const later = await ask(w, [question])
      assert.equal(told.has(roundOf(w, sessionId)), false, question.id + ": its round was not told closed")
      const sent = await answersTruly(w, sessionId, later, [{ id: question.id, selected: [question.options[0].label], ...(question.options[0].approve ? { clicked: true } : {}) }], question.id)
      note(sent)
      assert.equal(sent.result.closed, true, question.id + ": the only card of its round closes it")
      await w.settleLane(sessionId)
      assert.equal(w.listed(later), null, question.id + ": answered")
    }
  })

  test("RV2-R2-ST " + who + " deck, held answers: an own card answered first waits for the direct one; the direct answer then really ends that round and the held answer goes with it; with another own card still open it does not", OPTIONS, async (t) => {
    const w = await c9World(t)
    const cards = [directCard("last", projectId), directCard("middle", projectId)]
    const sessionId = sessionOf(w)
    for (const [i, open] of [[0, false], [1, true]]) {
      const provider = await w.registerProvider(DIRECT.source + i, [], [cards[i]])
      const own = await ask(w, [Q.one])
      const other = open ? await ask(w, [HIGH_RISK]) : null
      const held = await answersTruly(w, sessionId, own, [{ id: Q.one.id, selected: ["One"] }], "the own card")
      assert.equal(held.result.closed, false, "held while others are open")
      const direct = await answersTruly(w, sessionId, cards[i].cardId, yes(cards[i]), "the direct card")
      assert.equal(direct.result.closed, !open, open ? "another card is open" : "the last one")
      if (open) assert.equal((await answersTruly(w, sessionId, other, [{ id: HIGH_RISK.id, selected: ["Approve"], clicked: true }], "the last own card")).result.closed, true)
      await w.settleLane(sessionId)
      for (const cardId of [own, other].filter(Boolean)) assert.ok(w.stored(cardId).value.answeredIds?.length > 0, "the held answer went with the close")
      provider.dispose()
    }
  })
}

test("RV2-R2-ST a Task's deck beside a direct card in main's: each answer says whether its own session's round ended; the Task's later card is answerable", OPTIONS, async (t) => {
  const w = await c9World(t, { taskOf: { [SESSION.taskA]: TASK.A }, taskProjectOf: { [TASK.A]: PROJECT.A } })
  const card = directCard("beside-task", PROJECT.DEFAULT)
  await w.registerProvider(DIRECT.source, [], [card])
  const own = await w.askTask(SESSION.taskA, TASK.A, [Q.one])
  await answersTruly(w, w.state.main, card.cardId, yes(card), "main's direct card")
  const first = await answersTruly(w, SESSION.taskA, own, [{ id: Q.one.id, selected: ["One"] }], "the Task's card")
  await w.settleLane(SESSION.taskA)
  const later = await w.askTask(SESSION.taskA, TASK.A, [HIGH_RISK])
  assert.equal(first.result.closed, true, "its only card")
  assert.notEqual(roundOf(w, SESSION.taskA), first.body.deckId, "a new round")
  await answersTruly(w, SESSION.taskA, later, [{ id: HIGH_RISK.id, selected: ["Approve"], clicked: true }], "the Task's later card")
})

// ==================================================================== C-R8: a card that comes while a direct answer is delivered
for (const [name, arrives] of [["a new card of that session appears", true], ["control: none does", false]]) {
  test("C-R8-ST held answers, then the last direct card; while its provider takes the answer " + name + ": closed:" + !arrives + ", the same to an exact retry, also after a restart" + (arrives ? "; the new card is in the round that goes on and is answered" : "; the held answer went with the close"), OPTIONS, async (t) => {
    const w = await c9World(t)
    const [first, late] = [directCard("racing", PROJECT.A), directCard("racing-late", PROJECT.A, { askedAt: 2 })]
    const newcomer = await w.registerProvider(DIRECT.source + "-late", [], [])
    const provider = await w.registerProvider(DIRECT.source, [], [first], { during: () => { if (arrives) newcomer.setCards([late]) } })
    const own = await w.askProject(SESSION.projA, PROJECT.A, [Q.one])
    assert.equal((await w.submitLane(SESSION.projA, own, [{ id: Q.one.id, selected: ["One"] }], { settle: false, close: false })).result.closed, false, "held")
    const { result, body } = await w.submitLane(SESSION.projA, first.cardId, yes(first), { settle: false, close: false })
    assert.deepEqual([result.ok, result.closed], [true, !arrives], json(result))
    assert.deepEqual(await w.questions.answer(clone(body)), result, "an exact retry")
    await w.restart()
    assert.deepEqual(await w.questions.answer(clone(body)), result, "an exact retry after a restart")
    assert.equal(provider.calls.length, 1, "delivered once")
    if (arrives) {
      assert.equal(roundOf(w, SESSION.projA), body.deckId, "the round goes on")
      const next = await w.submitLane(SESSION.projA, late.cardId, yes(late), { settle: false, close: false })
      assert.deepEqual([next.result.ok, next.result.closed], [true, true], "the new card is answered and ends the round: " + json(next.result))
      assert.equal(newcomer.calls.length, 1)
    }
    await w.settleLane(SESSION.projA)
    assert.ok(w.stored(own).value.answeredIds?.length > 0, "the held answer went with the close")
  })
}
