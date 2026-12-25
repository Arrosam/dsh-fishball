// Questions and searches between Projects of one line (owner, 2026-12-24), written by the test subagent from the requirements
// only. Main path: ask up and down and answer back; the refusals as one table; the search with its sources, the archived scope
// and texts that look like they hold a secret.
// Level: the real board row over ps1-worker/world.mjs (ROOT > OWN > CHILD, SIB beside OWN), with core's conversation() faked.
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A } from './tb2a/world.mjs'
import { P, T1, accepted, clone, fixture, json, refused, withWords, world } from './ps1-worker/world.mjs'
import { project } from './ps1-worker/unstarted.mjs'

const { projectExchange: EXCHANGE, projectSearch: SEARCH, append: APPEND } = TB2A.tool
const CODE = Object.freeze({ notRelated: 'project-not-related', archived: 'project-not-found' })
const ROUTE = '/api/fishball-taskboard/project-exchange'
const ARCHIVED = 'archived-descendants'
const MAX = Object.freeze({ excerpts: 5, codePoints: 240 })
const WORD = 'fbtestneedle'
const NOT_OWNERS = /\b(?:not|never)\b[^.]*\bowner/i
const said = (seq, text, speaker = 'owner') => ({ seq, at: Date.UTC(2026, 11, 1) + seq, speaker, text })

/** `talks`: what core's conversation(projectId) answers, by Project. */
async function exchangeWorld(t, { talks = {}, doc = fixture() } = {}) {
  const conversation = async (id) => clone(talks[id] ?? [])
  const w = await world(t, { doc, member: (instance) => ({ ...instance, projectSessions: { ...instance.projectSessions, conversation } }) })
  await w.settle(12)
  return w
}
const ask = (w, from, projectId, text) => w.manage(from, EXCHANGE, { action: 'ask', projectId, text })
const search = (w, from, args) => w.manage(from, SEARCH, args)
const named = (w, id) => ({ id, name: project(w, id).name })
const archive = (w, id) => w.archiveProject(project(w, id).projectSessionId)
/** Every fact the board ever stored whose text carries `words`, once each. */
function factsWith(w, words) {
  const stored = w.writes().flatMap((doc) => [...Object.values(doc.facts ?? {}), ...(doc.outbox ?? [])]).filter((fact) => String(fact.text).includes(words))
  return [...new Map(stored.map((fact) => [fact.noticeId, fact])).values()]
}
/** Main's Project is named as what its session is. */
const calledIn = (w, id) => (id === P.default ? 'main session' : project(w, id).name)
/** `words` of Project `from` reached `to` as one waking board fact, and its session reads them in its next turn. */
async function assertWoke(w, words, from, to) {
  const facts = factsWith(w, words)
  assert.deepEqual(facts.map((f) => [f.wake, f.taskIds, f.recipient, f.projectId]), [[true, [], 'project', to]], json(facts))
  assert.ok(facts[0].text.includes(calledIn(w, from)), facts[0].text)
  assert.match(facts[0].text, NOT_OWNERS)
  assert.equal(withWords(await w.projectTurn(to), words).length, 1, 'read once by the receiving session')
}
/** What a search or a refused call must leave alone: the board, the queues and every Project session. */
const untouched = (w) => json({ frozen: w.frozen(), calls: ['ensure', 'archive', 'unarchive', 'message'].map((name) => w.projectCalls[name].length), archived: [...w.state.archivedProjects] })

for (const [label, from, to] of [['up: a Project asks main', P.child, P.default], ['down: main asks a Project two levels below Home', P.default, P.own]]) {
  test('EXCHANGE-ASK-ST ' + label + '; question and answer each wake the other session once, are stored, and change no task', async (t) => {
    const w = await exchangeWorld(t)
    const tasks = json(w.doc().tasks)
    const [question, answer] = ['fbtest which region is it?', 'fbtest the southern one.']
    const asked = accepted(await ask(w, from, to, question), 'ask')
    assert.match(asked.exchangeId, /^px_/)
    assert.deepEqual([asked.from, asked.to, asked.state, asked.revision], [named(w, from), named(w, to), 'waiting', w.revision()])
    await assertWoke(w, question, from, to)
    const answered = accepted(await w.manage(to, EXCHANGE, { action: 'answer', exchangeId: asked.exchangeId, text: answer }), 'answer')
    assert.deepEqual([answered.exchangeId, answered.state], [asked.exchangeId, 'answered'])
    await assertWoke(w, answer, to, from)
    assert.deepEqual(w.doc().projectExchanges.map((x) => [x.id, x.question, x.answer]), [[asked.exchangeId, question, answer]])
    const url = 'http://localhost' + ROUTE + '?id=' + asked.exchangeId
    const body = await (await w.state.routes.get('GET ' + ROUTE)(new Request(url))).json()
    assert.deepEqual([body.ok, body.exchange.id, body.exchange.question, body.exchange.answer], [true, asked.exchangeId, question, answer])
    assert.equal(json(w.doc().tasks), tasks, 'no task changed')
  })
}

test('EXCHANGE-REFUSE-DT itself, a sibling and another branch are refused project-not-related by both tools, and an archived descendant cannot be asked; nothing is written', async (t) => {
  const w = await exchangeWorld(t)
  const unrelated = [['itself', P.own, P.own], ['main itself', P.default, P.default], ['a sibling', P.own, P.sib], ['another branch', P.sib, P.child]]
  const before = untouched(w)
  for (const [label, from, projectId] of unrelated) {
    refused(await ask(w, from, projectId, 'fbtest refused'), CODE.notRelated, 'projectId', 'ask ' + label)
    refused(await search(w, from, { q: WORD, projectId }), CODE.notRelated, 'projectId', 'search ' + label)
  }
  assert.equal(untouched(w), before)
  archive(w, P.child)
  const archived = untouched(w)
  refused(await ask(w, P.own, P.child, 'fbtest refused'), CODE.archived, undefined, 'ask an archived descendant')
  assert.equal(untouched(w), archived)
})

test('SEARCH-PROJECTS-EP without q a Project sees its ancestors up to main and its descendants, never itself, a sibling or another branch', async (t) => {
  const w = await exchangeWorld(t)
  const [up, down] = ['ancestor', 'descendant']
  for (const [from, expected] of [
    [P.own, { [P.default]: up, [P.root]: up, [P.child]: down }],
    [P.sib, { [P.default]: up, [P.root]: up }],
    [P.default, { [P.root]: down, [P.own]: down, [P.sib]: down, [P.child]: down }],
  ]) {
    const out = accepted(await search(w, from, {}))
    assert.deepEqual(Object.fromEntries(out.projects.map((p) => [p.id, p.relation])), expected)
    for (const { id, name } of out.projects) assert.equal(name, project(w, id).name)
  }
})

test('SEARCH-SOURCES-EP q finds the brief, a task title, an added requirement, a latest report and the visible conversation of related Projects alone', async (t) => {
  const hit = (name) => WORD + ' ' + name
  const doc = fixture({ patch: {
    [T1.child]: { title: hit('title') },
    [T1.def]: { latestReport: { text: hit('report'), at: 5 } },
    [T1.sib]: { title: hit('sibling') },
    [T1.own2]: { title: hit('itself') },
  } })
  doc.projects.find((p) => p.id === P.root).brief.goal = hit('brief')
  const w = await exchangeWorld(t, { doc, talks: { [P.child]: [said(1, hit('conversation'))], [P.sib]: [said(2, hit('sibling'))], [P.own]: [said(3, hit('itself'))] } })
  accepted(await w.manage(P.child, APPEND, { id: T1.child, text: hit('addition') }), 'precondition: an added requirement')
  const before = untouched(w)
  // One Project at a time, so that the five-excerpt bound hides none of them.
  const found = new Map()
  for (const projectId of [P.default, P.root, P.child]) {
    const out = accepted(await search(w, P.own, { q: WORD, projectId }))
    for (const x of out.excerpts) assert.deepEqual(x.project, named(w, projectId))
    found.set(projectId, out.excerpts)
  }
  const has = (id, kind, name) => assert.ok(found.get(id).some((x) => x.source.kind === kind && x.excerpt.includes(hit(name))), name + ': ' + json(found.get(id)))
  has(P.default, 'task', 'report')
  has(P.root, 'project', 'brief')
  has(P.child, 'task', 'title')
  has(P.child, 'task', 'addition')
  has(P.child, 'conversation', 'conversation')
  const all = accepted(await search(w, P.own, { q: WORD }))
  assert.ok(typeof all.notice === 'string' && all.notice !== '')
  assert.doesNotMatch(json(all), /fbtestneedle (?:sibling|itself)/)
  assert.equal(untouched(w), before, 'a search changes and wakes nothing')
})

test('SEARCH-BOUND-BVA of seven long matches the newest five are returned, each with its time and at most 240 code points', async (t) => {
  const talk = Array.from({ length: 7 }, (_, i) => said(i + 1, WORD + ' ' + '🐟'.repeat(400)))
  const w = await exchangeWorld(t, { talks: { [P.child]: talk } })
  const out = accepted(await search(w, P.own, { q: WORD }))
  assert.equal(out.total, talk.length)
  assert.deepEqual(out.excerpts.map((x) => x.at), talk.slice(-MAX.excerpts).reverse().map((m) => new Date(m.at).toISOString()))
  for (const { excerpt } of out.excerpts) assert.ok([...excerpt].length <= MAX.codePoints, [...excerpt].length + ' code points')
})

test('SEARCH-ARCHIVED-ST an archived descendant leaves the default search and is found only with its scope, without being restored or woken', async (t) => {
  const w = await exchangeWorld(t, { talks: { [P.child]: [said(1, WORD + ' archived')] } })
  archive(w, P.child)
  const before = untouched(w)
  const active = accepted(await search(w, P.own, { q: WORD }))
  assert.deepEqual([active.projects.some((p) => p.id === P.child), active.excerpts], [false, []])
  const archived = accepted(await search(w, P.own, { q: WORD, scope: ARCHIVED }))
  assert.ok(archived.projects.some((p) => p.id === P.child), json(archived))
  assert.deepEqual(archived.excerpts.map((x) => [x.project.id, x.source.kind]), [[P.child, 'conversation']])
  assert.equal(untouched(w), before)
})

test('SEARCH-SECRET-EP a text that looks like it holds a secret is never in an excerpt', async (t) => {
  const secrets = ['hunter2', 'sk-' + 'fbtest0A1b2C3d4'.repeat(3)]
  const talk = [said(1, WORD + ' password: ' + secrets[0]), said(2, WORD + ' use ' + secrets[1]), said(3, WORD + ' harmless')]
  const w = await exchangeWorld(t, { talks: { [P.child]: talk } })
  const out = accepted(await search(w, P.own, { q: WORD }))
  assert.ok(out.excerpts.some((x) => x.excerpt.includes('harmless')), json(out))
  for (const secret of secrets) assert.equal(json(out).includes(secret), false, json(out))
})
