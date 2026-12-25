// record.mjs <choice|speed-main|speed-project> <variant> <port> [cards]: real DSH + Fishball, scripted model; the requests are the fixtures.
import fs from 'node:fs'
import { Live, sleep, until } from './drv.mjs'
import { G } from './seed.mjs'
const [,, what, variant, port, cards = '0'] = process.argv
const name = `rec-${what}-${variant}-${cards}`
const L = new Live(name, Number(port))
const last = (test) => L.model_().filter((r) => r.body.tools?.length && test(r)).at(-1)?.body
const plan = (p) => fetch(`http://127.0.0.1:${port}/plan`, { method: 'POST', body: JSON.stringify(p) })
const later = { hook: { kind: 'time', at: '2027-06-01T09:00:00+13:00' } }
const T = (title, goal, criteria, background, extra) => ({ title, goal, criteria, background, ...extra })
const BOARD = [
  T('导出账单', '让用户能把账单导出成 CSV。', '1. 账单页有导出按钮。2. 文件能用 Excel 打开，中文不乱码。', '客服每周都收到几次要账单文件的请求。', { status: 'in_progress' }),
  T('整理 1.6 的发布说明', '写出 1.6 的发布说明草稿。', '1. 列出所有用户能看到的变化。2. 中英文各一份。', '1.6 计划下周发布。', { status: 'in_progress' }),
  T('换新的登录页插图', '登录页换上新插图。', '1. 浅色和深色都清楚。2. 手机上不挤。', '设计师周一给了图。', { status: 'blocked', block: { reason: '等设计师的最后一版。', ...later } }),
  T('修复通知重复', '同一条通知只显示一次。', '连续收到同一条通知时只出现一次。', '有用户截图反馈。', { status: 'blocked', block: { reason: '排在账单导出后面。', ...later } }),
  T('给搜索加历史记录', '搜索框能看到最近十次搜索。', '1. 最多十条。2. 可以清空。', '用户调查里票数最高。', { status: 'blocked', block: { reason: '下个月再开始。', ...later } }),
  T('升级数据库备份脚本', '备份脚本支持新版本数据库。', '备份和恢复各跑通一次。', '新版本数据库改了命令。', { status: 'blocked', block: { reason: '等数据库升级。', ...later } }),
  T('统计页加载太慢', '统计页三秒内打开。', '一万条数据时三秒内显示。', '现在要十几秒。', { status: 'blocked', block: { reason: '等测试数据。', ...later } }),
  T('更新隐私说明', '隐私说明写清楚备份放在哪里。', '法务看过。', '备份换了地方。', { status: 'blocked', block: { reason: '等法务。', ...later } }),
]
const project = async () => {
  await L.tell(L.main, [{ tool: 'taskboard_project', args: { action: 'create', name: '客户端', goal: '把客户端做到可以公开发布。', criteria: '1. 主要页面都能用。2. 手机和电脑都测过。', background: '目前只有内部的人在用。' } }], '给客户端建个项目')
  const p = await until(async () => (await L.board()).projects.find((x) => x.name === '客户端' && x.projectSessionStatus === 'active' && x.projectHandoff?.state === 'admitted'), 30000, 'project')
  await L.idle(p.projectSessionId); return p
}
const out = {}
const isMain = (r) => r.body.tools.some((t) => t.name === 'taskboard_memo')
const isTask = (r) => r.body.tools.some((t) => t.name === 'taskboard_read_own')
const isProject = (r) => !isMain(r) && !isTask(r) && r.role !== 'check'
try {
  await L.model(); await L.boot()
  if (what === 'choice') {
    // Main, with Default Project's board; one task's own session.
    await L.tell(L.main, [{ tool: 'taskboard_add', args: { tasks: BOARD } }, { tool: 'taskboard_read', args: {} }], '先把这些排上')
    out.mainRead = JSON.parse(await until(async () => last(isMain).messages.flatMap((m) => m.content).findLast((b) => b?.type === 'tool_result' && String(b.content?.[0]?.text ?? b.content).includes('"projects"')), 5000, 'read').then((b) => b.content?.[0]?.text ?? b.content))
    // The whole cards, as a read by their ids answers them.
    await L.tell(L.main, [{ tool: 'taskboard_read', args: { taskIds: out.mainRead.tasks.map((x) => x.id) } }, { text: 'ok' }], '每个都细看一下')
    out.mainCards = JSON.parse(last(isMain).messages.flatMap((m) => m.content).filter((b) => b?.type === 'tool_result').map((b) => String(b.content?.[0]?.text ?? b.content)).at(-1))
    if (!out.mainCards.tasks[0].goal) throw new Error('the cards came without their brief')
    await L.tell(L.main, [{ text: 'ok' }], '[[LINE]]'); out.main = last(isMain)
    const t = (await L.board()).tasks.find((x) => x.title === BOARD[0].title)
    const mine = (r) => isTask(r) && JSON.stringify(r.body.messages[0]).includes(t.id)
    await plan({ key: 'own', role: 'task', calls: [{ tool: 'taskboard_read_own', args: { taskId: t.id } }, { text: '按钮和导出都做完了，中文在 Excel 里正常。还剩手机上的排版。' }] })
    await L.tell(L.main, [{ tool: 'taskboard_task', args: { action: 'message', taskId: t.id, text: 'Go on. [#own]' } }], '让账单那个接着做')
    await until(() => last(mine)?.messages.flatMap((m) => m.content).some((b) => b?.type === 'tool_result'), 20000, 'own read')
    out.taskRead = JSON.parse(last(mine).messages.flatMap((m) => m.content).findLast((b) => b?.type === 'tool_result').content?.[0]?.text ?? last(mine).messages.flatMap((m) => m.content).findLast((b) => b?.type === 'tool_result').content)
    await L.tell(L.main, [{ tool: 'taskboard_task', args: { action: 'message', taskId: t.id, text: 'How far are you with the export? The owner asked.' } }], '账单导出现在做到哪了')
    await until(() => last(mine) && JSON.stringify(last(mine).messages).includes('How far are you with the export'), 20000, 'manager message'); out.task = last(mine)
    // A Project session: an owner line, then a watch of its own that finds something.
    const p = await project()
    await L.tell(p.projectSessionId, [{ tool: 'taskboard_add', args: { tasks: [{ kind: 'watching', status: 'watching', title: 'Node 26 的正式版', watch: { prompt: 'Look at the Node.js release page. Found: a stable Node 26 release.', everyMinutes: 1 } }] } }, { text: '好，出了就告诉你。' }], 'Node 26 正式版出了告诉我')
    await L.tell(p.projectSessionId, [{ text: 'ok' }], '[[LINE]]'); out.project = last(isProject)
    await until(() => last(isProject) && JSON.stringify(last(isProject).messages).includes('Watch found something'), 100000, 'find'); out.projectFind = last(isProject)
    await sleep(2500)
    // Does the Project's page show the plain answer to that wake?
    const log = await L.h.call('log', { sessionId: p.projectSessionId }); out.shownAfterFind = log.filter((e) => String(e.type).includes('direct-reply')).length
    L.say('direct-reply records', out.shownAfterFind, log.map((e) => e.type).filter((x) => /plugin/.test(x)).join(' ').slice(0, 600))
  } else {
    const s = what === 'speed-main' ? L.main : (await project()).projectSessionId
    const pick = what === 'speed-main' ? isMain : isProject
    const N = Number(cards), tasks = Array.from({ length: N }, (_, i) => ({ ...G(i + 1), status: 'blocked', block: { reason: 'Starts after the holidays.', ...later } }))
    for (let i = 0; i < N; i += 15) await L.tell(s, [{ tool: 'taskboard_add', args: { tasks: tasks.slice(i, i + 15) } }, { text: '排好了。' }], '把设置页剩下的部分都排上，节后再开始')
    const ids = (await L.board()).tasks.filter((t) => t.title.startsWith('Task ')).map((t) => t.id)
    await sleep(2500); await L.idle(s)
    const steps = [['chat', '嗯，我先想想设置页怎么排', [{ text: '好，想好了告诉我。' }]], ['read', '现在都做到哪了？', [{ tool: 'taskboard_read', args: {} }, { text: '都在排队，节后开始。' }]],
      ['update', '第一部分先做，记一下', [{ tool: 'taskboard_update', args: { id: ids[0], note: 'The owner wants part 1 first.' } }, { text: '记好了。' }]],
      ['update', '第二部分放到最后', [{ tool: 'taskboard_update', args: { id: ids[1], note: 'The owner wants part 2 last.' } }, { text: '记好了。' }]],
      ['update', '第三部分等设计定了再说', [{ tool: 'taskboard_update', args: { id: ids[2], note: 'Waits for the design.' } }, { text: '记好了。' }]],
      ['read', '那现在顺序是什么？', [{ tool: 'taskboard_read', args: {} }, { text: '第一部分最先，第二部分最后。' }]], ['chat', '好，就这样', [{ text: '好。' }]]]
    out.turns = []
    for (const [kind, words, calls] of steps) { const from = L.model_().length; await L.tell(s, calls, words); out.turns.push({ kind, bodies: L.model_().slice(from).filter((r) => r.body.tools?.length && pick(r)).map((r) => r.body) }) }
    L.say(out.turns.map((t) => t.kind + ':' + t.bodies.length).join(' '))
  }
  L.save('out.json', JSON.stringify(out)); L.say('saved')
} catch (e) { L.say('ERR', e.stack); L.say(L.h?.output.slice(-2000) ?? ''); process.exitCode = 1 } finally { await L.stop(); process.exit() }
