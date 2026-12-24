// The page's watches (docs/design/simple-watch): the New watch and Edit form with its limits and cost line, the requests it and
// Pause and Resume send, what a watching task's card says in each state, the countdown, the watch of a work task, an old watching
// card, and an archived Project without controls. The board frames are fed as the page stream delivers them (view/page.mjs).
// Techniques: BVA (minutes, prompt length), EP (languages, holds, old kinds), decision table (state x chip x control), ST (edit).
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { stopBrowser } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { textOf } from 'fishball-test-helpers/react-shim'
import { sleep } from 'fishball-test-helpers/wait'
import { HARNESS, HOOK, Q, V3, V4 } from './view/constants.mjs'
import { PATTERN, activate, dialogs, findControls } from './view/tbui-readers.mjs'
import { actionIn, id, norm, onBoard, openCompleted, ownBy, rowOf } from './view/board-readers.mjs'
import { boardTab, project, task } from './view/page.mjs'
import { installPageView, tbuiFrame, tbuiProject } from './view/tbui-page.mjs'

const WU = Object.freeze({
  form: 'data-fishball-watch-form', cost: 'data-fishball-watch-cost', left: 'data-fishball-watch-left', check: 'data-fishball-watch-check', field: 'data-fishball-field', chip: V4.hook.chip,
  route: Object.freeze({ save: '/api/fishball-taskboard/watch/save', pause: '/api/fishball-taskboard/watch/pause', resume: '/api/fishball-taskboard/watch/resume' }),
  action: Object.freeze({ create: 'new-watch', save: 'watch-save', edit: 'watch-edit', pause: 'watch-pause', resume: 'watch-resume', cancel: 'cancel', drop: Q.action.drop }),
})
const CONTROLS = Object.freeze([WU.action.edit, WU.action.pause, WU.action.resume, WU.action.drop])
const PROMPT = 'fbtest is the lamp in stock?'
const MINUTE = 60_000
const AT = Date.UTC(2026, 11, 24, 0, 0)
/** A watch as the board's view gives it. */
const watch = (more = {}) => ({ model: 'prompt', id: 'wa_fbtest', prompt: PROMPT, everyMinutes: 15, state: 'armed', turnsPerDay: 96, nextCheckAt: AT + 15 * MINUTE, lastCheck: null, found: null, ...more })
/** One that does not run has no next check. */
const stopped = (more) => { const { nextCheckAt: _none, ...rest } = watch(more); return rest }
const watching = (n, value, more = {}) => task(n, { status: 'watching', watch: value, ...more })
const boardOf = (c, tasks, options) => onBoard(c, tasks, options, { now: AT })
const readable = (node) => norm(textOf(node))
const formOf = (tab, of) => tab.byAttr(WU.form, of)[0]
const fieldIn = (tab, form, name) => tab.byAttr(WU.field, name, [form])[0]
const saveIn = (tab, form) => tab.action(WU.action.save, [form])[0]
const costIn = (tab, form) => readable(tab.byAttr(WU.cost, undefined, [form])[0])
const isOff = (node) => node.props.disabled === true
async function openNew(tab) {
  await tab.press(tab.action(WU.action.create)[0], 'New watch')
  const form = formOf(tab, 'new')
  assert.ok(form, 'the form opens')
  return form
}
/** Records what the page posts to each watch route; `answer` is the board's (accepted unless given). */
function posts(tab, answer = { status: HARNESS.ok, json: { ok: true, revision: 2 } }) {
  const sent = []
  for (const [name, path] of Object.entries(WU.route)) tab.answer(path, (call) => { sent.push([name, call.method, call.json()]); return answer })
  return sent
}
/** [what is typed, the turns a day the cost line names (null: less than one; undefined: not a valid interval)]. */
const INTERVALS = Object.freeze([['1', 1440], ['60', 24], ['7', 206], ['1440', 1], ['1441', null], ['100000', null], ['0', undefined], ['-1', undefined], ['1.5', undefined], ['', undefined], ['abc', undefined]])
const COST = Object.freeze({
  en: Object.freeze({ turns: (n) => new RegExp('up to ' + n + ' turns? a day', 'i'), rare: /less than one turn a day/i, bad: /whole minutes, 1 or more/i }),
  zh: Object.freeze({ turns: (n) => new RegExp('每天最多 ' + n + ' 轮'), rare: /每天不到 1 轮/, bad: /整数分钟，至少 1 分钟/ }),
})
for (const [lang, cost] of Object.entries(COST)) {
  caseTest('SWU-FORM-BVA-01', 'interval ' + lang, '(' + lang + ') the form starts at 60 minutes; for ' + INTERVALS.map(([text]) => JSON.stringify(text)).join(', ') + ' it names the most turns a day, less than one, or what to enter, and only a whole number from 1 can be saved', async (c) => {
    const tab = await boardOf(c, [task(1)], { lang })
    await openNew(tab)
    assert.equal(fieldIn(tab, formOf(tab, 'new'), 'watchMinutes').props.value, '60')
    assert.equal(isOff(saveIn(tab, formOf(tab, 'new'))), true, 'nothing to watch for yet')
    await tab.type(fieldIn(tab, formOf(tab, 'new'), 'watchPrompt'), PROMPT)
    for (const [text, turns] of INTERVALS) {
      await tab.type(fieldIn(tab, formOf(tab, 'new'), 'watchMinutes'), text)
      const form = formOf(tab, 'new')
      assert.match(costIn(tab, form), turns === undefined ? cost.bad : turns === null ? cost.rare : cost.turns(turns), JSON.stringify(text))
      assert.deepEqual([isOff(saveIn(tab, form)), fieldIn(tab, form, 'watchMinutes').props['aria-invalid']], turns === undefined ? [true, true] : [false, undefined], JSON.stringify(text))
    }
  })
}
caseTest('SWU-FORM-BVA-02', 'prompt length', 'an empty or blank prompt and one of 4001 characters cannot be saved, one of 1 or 4000 can (a character outside the BMP counts once); pressing Save on a bad form sends nothing', async (c) => {
  const tab = await boardOf(c, [task(1)])
  const sent = posts(tab)
  await openNew(tab)
  for (const [text, over, ready] of [['', false, false], [' \n ', false, false], ['x', false, true], ['\u{1F600}'.repeat(4000), false, true], ['x'.repeat(4001), true, false]]) {
    await tab.type(fieldIn(tab, formOf(tab, 'new'), 'watchPrompt'), text)
    const form = formOf(tab, 'new')
    const label = [...text].length + ' characters'
    assert.deepEqual([fieldIn(tab, form, 'watchPrompt').props['aria-invalid'] === true, !isOff(saveIn(tab, form))], [over, ready], label)
    if (!ready) await tab.press(saveIn(tab, form), 'Save')
  }
  assert.deepEqual(sent, [])
})

caseTest('SWU-SEND-01', 'create', 'New watch sends the prompt, the minutes as a number and the Project of the page once, closes and says so; Cancel and Escape close it and send nothing; a refused one stays open with what was typed', async (c) => {
  const alpha = project('p_fbtest_alpha', 'Alpha lab')
  for (const [open, projectId] of [[V3.defaultId, V3.defaultId], [alpha.id, alpha.id], [null, V3.defaultId]]) {
    const tab = await boardTab(c, { open })
    await tab.deliver({ ...tbuiFrame([task(1), task(2, { project: alpha })], [tbuiProject(V3.defaultId, V3.defaultName, { isDefault: true }), tbuiProject(alpha.id, alpha.name)]), now: AT })
    const sent = posts(tab)
    await openNew(tab)
    await tab.press(tab.action(WU.action.cancel, [formOf(tab, 'new')])[0], 'Cancel')
    assert.equal(formOf(tab, 'new'), undefined, 'cancelled')
    await tab.keyBubbling(fieldIn(tab, await openNew(tab), 'watchPrompt'), 'Escape')
    assert.equal(formOf(tab, 'new'), undefined, 'escaped')
    await openNew(tab)
    await tab.type(fieldIn(tab, formOf(tab, 'new'), 'watchPrompt'), PROMPT)
    await tab.type(fieldIn(tab, formOf(tab, 'new'), 'watchMinutes'), '5')
    await tab.press(saveIn(tab, formOf(tab, 'new')), 'Start watch')
    assert.deepEqual(sent, [['save', 'POST', { project: projectId, prompt: PROMPT, everyMinutes: 5 }]], String(open))
    assert.equal(formOf(tab, 'new'), undefined, 'closed')
    assert.ok(tab.lines(Q.role.status).some((line) => /watch started/i.test(line)), tab.lines(Q.role.status).join('|'))
  }
  const tab = await boardOf(c, [task(1)])
  posts(tab, { status: 409, json: { ok: false, code: 'limit-reached' } })
  await openNew(tab)
  await tab.type(fieldIn(tab, formOf(tab, 'new'), 'watchPrompt'), PROMPT)
  await tab.press(saveIn(tab, formOf(tab, 'new')), 'Start watch')
  assert.equal(fieldIn(tab, formOf(tab, 'new'), 'watchPrompt').props.value, PROMPT, 'kept')
  assert.ok(tab.lines(Q.role.alert).length > 0, 'the refusal is shown')
})

for (const [kind, make] of [['a watching task', (n, value, more) => watching(n, value, more)], ['a work task', (n, value, more) => task(n, { watch: value, ...more })]]) {
  caseTest('SWU-SEND-02', 'edit, pause, resume: ' + kind, 'on the card of ' + kind + ' Edit opens the form with its prompt and minutes and sends them with the version seen; a running watch offers Pause, a paused or found one Resume, each sending the task and its version once', async (c) => {
    const tab = await boardOf(c, [make(1, watch(), { version: 5 }), make(2, stopped({ state: 'paused' }), { version: 6 }), make(3, stopped({ state: 'fired', firedAt: AT }), { version: 7 })])
    const sent = posts(tab)
    const offered = [1, 2, 3].map((n) => [WU.action.pause, WU.action.resume].filter((name) => actionIn(rowOf(tab, n), name).length === 1))
    assert.deepEqual(offered, [[WU.action.pause], [WU.action.resume], [WU.action.resume]])
    await tab.press(actionIn(rowOf(tab, 1), WU.action.edit)[0], 'Edit')
    const form = formOf(tab, id(1))
    assert.deepEqual(['watchPrompt', 'watchMinutes'].map((name) => fieldIn(tab, form, name).props.value), [PROMPT, '15'])
    await tab.type(fieldIn(tab, formOf(tab, id(1)), 'watchMinutes'), '1441')
    await tab.press(saveIn(tab, formOf(tab, id(1))), 'Save')
    assert.equal(formOf(tab, id(1)), undefined, 'closed')
    await tab.press(actionIn(rowOf(tab, 1), WU.action.pause)[0], 'Pause')
    await tab.press(actionIn(rowOf(tab, 2), WU.action.resume)[0], 'Resume')
    assert.deepEqual(sent, [
      ['save', 'POST', { taskId: id(1), expectedVersion: 5, prompt: PROMPT, everyMinutes: 1441 }],
      ['pause', 'POST', { taskId: id(1), expectedVersion: 5 }], ['resume', 'POST', { taskId: id(2), expectedVersion: 6 }],
    ])
  })
}

/** [watch, chip, what the card says, what it must not]. */
const HOLDS = Object.freeze({
  'board-paused': [/task board is paused/i, /任务板已暂停/], stopped: [/task is stopped/i, /任务已停止/], archived: [/Project is archived/i, /项目已归档/],
})
const NEXT = Object.freeze([/next check in/i, /距下次检查还有/])
const CHECKING = Object.freeze([/checking now/i, /正在检查/])
const LAMP = 'fbtest the lamp is there: https://example.com/lamp'
const FOUND = [/Found [^:]*\d.*: fbtest the lamp is there/i, /\d.* 找到： ?fbtest the lamp is there/]
const CARDS = Object.freeze([
  ['running', watch(), 'armed', [[/active/i, /活跃/], [/every 15 minutes/i, /每 15 分钟检查一次/], NEXT, [/no checks yet/i, /尚未检查/]], [CHECKING]],
  ['a check runs', watch({ checking: true, lastCheck: { at: AT } }), 'armed', [CHECKING, [/last check/i, /上次检查/]], [NEXT]],
  ['every minute', watch({ everyMinutes: 1 }), 'armed', [[/every minute/i, /每分钟检查一次/]], []],
  ['paused', stopped({ state: 'paused' }), 'paused', [[/paused/i, /已暂停/]], [NEXT]],
  ['found', stopped({ state: 'fired', firedAt: AT, lastCheck: { at: AT }, found: { text: LAMP, at: AT } }), 'fired', [FOUND, [/last check/i, /上次检查/]], [NEXT, CHECKING]],
  ['running again after a find', watch({ found: { text: LAMP, at: AT }, lastCheck: { at: AT } }), 'armed', [FOUND, NEXT], []],
  ['last check failed', watch({ lastCheck: { at: AT, failed: true, code: 'QUOTA' } }), 'armed', [[/last check failed/i, /上次检查失败/], [/QUOTA/, /QUOTA/], NEXT], []],
  ...Object.entries(HOLDS).map(([hold, words]) => ['held: ' + hold, stopped({ hold }), 'held', [[/waiting/i, /等待中/], words], [NEXT]]),
])
for (const [at, lang] of ['en', 'zh'].entries()) {
  caseTest('SWU-CARD-DT-01', 'states ' + lang, '(' + lang + ') a watching task shows its prompt and one chip, and says how it stands: ' + CARDS.map(([label]) => label).join(', ') + '; only a running one counts down', async (c) => {
    const tab = await boardOf(c, CARDS.map(([, value], n) => watching(n + 1, value)), { lang })
    for (const [n, [label, , chip, says, not]] of CARDS.entries()) {
      const row = rowOf(tab, n + 1)
      const text = readable(row)
      assert.ok(text.includes(PROMPT), label + ': ' + text)
      assert.deepEqual(ownBy(row, WU.chip).map((node) => node.props[WU.chip]), [chip], label)
      for (const words of says) assert.match(text, words[at], label)
      for (const words of not) assert.doesNotMatch(text, words[at], label)
      assert.doesNotMatch(text, /wakes|唤醒/i, label)
      assert.equal(ownBy(row, WU.left).length, not.includes(NEXT) ? 0 : 1, label + ': a countdown')
    }
  })
}
const seconds = (text) => text.split(':').reduce((sum, part) => sum * 60 + Number(part), 0)
caseTest('SWU-COUNT-01', 'countdown', 'the time left is counted on the board\'s clock, not the browser\'s, goes down each second, shows hours from one hour on, and once it is over the card says it is checking now', async (c) => {
  const tab = await boardOf(c, [watching(1, watch({ nextCheckAt: AT + 90_000 })), watching(2, watch({ nextCheckAt: AT + 61 * MINUTE })), watching(3, watch({ nextCheckAt: AT - 1 }))])
  const left = (n) => ownBy(rowOf(tab, n), WU.left).map(readable)[0]
  const first = left(1)
  assert.match(first, /^1:(?:30|2\d)$/)
  assert.match(left(2), /^1:0[01]:\d\d$/)
  assert.equal(left(3), undefined)
  assert.match(readable(rowOf(tab, 3)), /checking now/i)
  await sleep(2100)
  await tab.settle()
  const gone = seconds(first) - seconds(left(1))
  assert.ok(gone >= 1 && gone <= 10, first + ' -> ' + left(1))
})

caseTest('SWU-WORK-01', 'work task', 'a work task that carries a watch keeps its status chip, note and controls and shows the watch in a box of its own; one without shows none, and neither offers to add one', async (c) => {
  const tab = await boardOf(c, [task(1, { watch: watch(), note: 'fbtest note' }), task(2, { note: 'fbtest note' })])
  const [carrying, plain] = [1, 2].map((n) => rowOf(tab, n))
  for (const row of [carrying, plain]) {
    assert.ok(readable(row).includes('fbtest note'))
    assert.equal(ownBy(row, WU.chip, 'in_progress').length, 1, readable(row))
    assert.equal(actionIn(row, WU.action.drop).length, 1)
  }
  assert.ok(readable(carrying).includes(PROMPT))
  assert.deepEqual([carrying, plain].map((row) => [WU.left, WU.check].map((name) => ownBy(row, name).length)), [[1, 1], [0, 0]])
  assert.deepEqual([carrying, plain].map((row) => CONTROLS.filter((name) => actionIn(row, name).length > 0)), [[WU.action.edit, WU.action.pause, WU.action.drop], [WU.action.drop]])
})

/** Old watching cards: [their watch in the view, chip, en, zh]. */
const OLD = Object.freeze([
  ['an armed timer', { state: 'armed', title: 'fbtest old', kind: 'timer', dueAt: AT }, 'old', /old trigger.*timer.*next/i, /原触发器.*倒计时.*下次/],
  ['a fired task-done trigger', { state: 'fired', title: 'fbtest old', kind: 'taskDone', firedAt: AT }, 'old', /old trigger.*another task done.*fired/i, /原触发器.*另一任务完成.*触发/],
  ['no trigger', { state: null, title: null, kind: null }, 'old', /no armed watch/i, /没有已布置的观察/],
  ['a scheduled watch', { state: 'ended', title: 'fbtest old', kind: 'scheduled' }, 'old', /old scheduled watch, which checks nothing/i, /旧的定时观察，已不再检查/],
  ['a script that had fired', { state: 'fired', title: 'fbtest old', kind: 'poll', firedAt: AT }, 'old', /script watch that fired.*checks nothing/i, /脚本监视在取消之前已触发，不再检查/],
  ['a retired script', { state: 'retired', title: 'fbtest old', kind: 'poll' }, 'retired', /Script watch retired — needs attention.*nothing shows the condition was met/i, /脚本监视已停用，需处理.*没有证据表明条件已满足/],
])
for (const [at, lang] of ['en', 'zh'].entries()) {
  caseTest('SWU-OLD-EP-01', 'old cards ' + lang, '(' + lang + ') an old watching card says what it was (' + OLD.map(([label]) => label).join(', ') + ') in one line with its title, names no "poll" and can only be dropped; a task blocked on the retired script says so too', async (c) => {
    const waiting = task(20, { status: 'blocked', wake: { state: 'watch-retired', reason: 'watch-retired' }, block: { id: 'block:fbtest', reason: 'fbtest after the watch', hook: { kind: 'dependency', taskId: id(OLD.length) }, createdAt: 1 } })
    const tab = await boardOf(c, [...OLD.map(([, value], n) => watching(n + 1, { model: 'old', ...value })), waiting], { lang })
    for (const [n, [label, value, chip, ...says]] of OLD.entries()) {
      const row = rowOf(tab, n + 1)
      const text = readable(row)
      assert.match(text, says[at], label)
      if (value.title) assert.ok(text.includes(value.title), label)
      assert.doesNotMatch(text, /\bpoll\b/i, label)
      assert.deepEqual([ownBy(row, WU.chip).map((node) => node.props[WU.chip]), CONTROLS.filter((name) => actionIn(row, name).length > 0)], [[chip], [WU.action.drop]], label)
    }
    assert.match(readable(rowOf(tab, 20)), [/Script watch retired — needs attention/, /脚本监视已停用，需处理/][at])
  })
}

caseTest('SWU-READONLY-01', 'archived and closed', 'an archived Project shows its watches without New watch, Edit, Pause, Resume or Drop; a dropped watching task has none of them either', async (c) => {
  const old = tbuiProject('p_fbtest_old', 'Old lab', { archived: true })
  const tab = await boardTab(c, { open: null })
  await tab.deliver({ ...tbuiFrame([watching(1, stopped({ hold: 'archived' }), { project: old }), task(2, { watch: stopped({ hold: 'archived' }), project: old })], [old]), now: AT })
  await tab.openProject(old.id)
  for (const n of [1, 2]) assert.ok(readable(rowOf(tab, n)).includes(PROMPT), 'drawn')
  assert.deepEqual([WU.action.create, ...CONTROLS].filter((name) => tab.action(name).length > 0), [])
  const closed = await boardOf(c, [task(3, { status: 'dropped', kind: 'watching', watch: stopped({ state: 'paused' }) })])
  await openCompleted(closed)
  assert.ok(rowOf(closed, 3), 'drawn')
  assert.deepEqual(CONTROLS.filter((name) => actionIn(rowOf(closed, 3), name).length > 0), [])
})

for (const [lang, archive, words] of [['en', PATTERN.archive, /watches stop checking until you restore/i], ['zh', [/归档项目/], /观察也会停止检查，直到你取消归档/]]) {
  caseTest('SWU-ARCHIVE-01', 'archive dialog ' + lang, '(' + lang + ') before a Project with a watch is archived its dialog says that its watches stop checking until it is restored; without one it says nothing', async (c) => {
    const alpha = tbuiProject('p_fbtest_alpha', 'Alpha lab')
    const tab = await boardTab(c, { open: null, lang })
    installPageView(tab)
    await tab.deliver(tbuiFrame([watching(1, watch(), { project: alpha })], [tbuiProject(V3.defaultId, V3.defaultName, { isDefault: true }), alpha]))
    await tab.openProject(alpha.id)
    await activate(tab, findControls(tab, archive).find((node) => node.tag === 'button'), 'Archive project')
    assert.match(readable(dialogs(tab)[0]), words)
    await tab.deliver({ ...tbuiFrame([], [tbuiProject(V3.defaultId, V3.defaultName, { isDefault: true }), alpha]), revision: 2 })
    assert.doesNotMatch(readable(dialogs(tab)[0]), words)
  })
}

after(stopBrowser)
