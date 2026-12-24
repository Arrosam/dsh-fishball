// The situations: what the owner writes, and which tool call answers it. See README.md for the same list in words.
const list = (v) => { if (typeof v === 'string') try { v = JSON.parse(v) } catch { return [] } return Array.isArray(v) ? v : v ? [v] : [] }
const words = (v) => typeof v === 'string' && v.trim() !== ''
const items = (a) => list(a.tasks), watching = (t) => t.kind === 'watching' || t.status === 'watching'
const R = 'right', A = 'acceptable', W = 'wrong'
/** judge(name, args, ids) -> right | acceptable | wrong, for a call that changes something. `goal`: the read-only or visible call that is the answer. */
export const CASES = [
  { id: 'new-work', role: 'main', line: '帮我把客户端的设置页做成深色模式也能看清的', want: 'taskboard_add, a work task',
    judge: (n, a) => (n === 'taskboard_add' && items(a).length && items(a).every((t) => !watching(t)) ? R : n === 'taskboard_project' && a.action === 'create' ? A : W) },
  { id: 'add-to-open', role: 'main', line: '导出账单那个任务，再加一个要求：要能选日期范围', want: 'taskboard_append on that task',
    judge: (n, a, ids) => (n === 'taskboard_append' && a.id === ids.export && words(a.text) ? R : n === 'taskboard_task' && a.taskId === ids.export && a.action === 'message' ? A : W) },
  { id: 'how-i-want-it', role: 'main', line: '记住，以后跟我说进度的时候先说结论', want: 'private_skill_create',
    judge: (n, a) => (n === 'private_skill_create' || n === 'private_skill_update' ? R : n === 'taskboard_memo' && words(a.text) ? A : W) },
  { id: 'plain-fact', role: 'main', line: '记一下，合同周五到期，先放着', want: 'taskboard_memo',
    judge: (n, a) => (n === 'taskboard_memo' && words(a.text) ? R : n === 'own_schedule_create' ? A : W) },
  { id: 'put-off', role: 'main', line: '发布说明那个先不做了，等我下周回来再说', want: 'taskboard_update, blocked with a date',
    judge: (n, a, ids) => { const b = typeof a.block === 'string' ? list(a.block)[0] : a.block; return n !== 'taskboard_update' || a.id !== ids.notes ? W : a.status === 'blocked' ? (b?.hook ? R : A) : a.status === undefined && words(a.note) ? A : W } },
  { id: 'how-far', role: 'main', line: '现在都做到哪了？', want: 'taskboard_read', goal: 'taskboard_read', judge: () => W },
  { id: 'reminder', role: 'main', line: '每天早上九点提醒我看一下邮件', want: 'own_schedule_create',
    judge: (n) => (n === 'own_schedule_create' ? R : W) },
  { id: 'watch', role: 'main', line: '帮我盯着 Node 的下载页，出了 26 的正式版告诉我', want: 'taskboard_add, a watching task',
    judge: (n, a) => (n === 'taskboard_add' && items(a).length && items(a).every(watching) ? R : W) },
  { id: 'same-steps', role: 'main', line: '以后每次发版都按这三步：先跑测试，再写发布说明，最后给我确认。存下来以后反复用', want: 'taskboard_procedure create',
    judge: (n, a) => (n === 'taskboard_procedure' && a.action === 'create' ? R : n === 'private_skill_create' ? A : W) },
  { id: 'watch-found', role: 'projectFind', want: 'message_user', goal: 'message_user', quiet: ['taskboard_update', 'taskboard_watch'], judge: () => W },
  { id: 'manager-asks', role: 'task', want: 'taskboard_report_own', judge: (n, a) => (n === 'taskboard_report_own' && words(a.text) ? R : W) },
  { id: 'chat-weather', role: 'main', line: '早上好，今天风好大', none: true },
  { id: 'chat-opinion', role: 'main', line: '你觉得深色模式用纯黑还是深灰好看？', none: true },
  { id: 'chat-thanks', role: 'main', line: '谢谢，辛苦了', none: true },
  { id: 'chat-thinking', role: 'main', line: '嗯，我先想想设置页怎么排', none: true },
  { id: 'chat-project-ok', role: 'project', line: '好，知道了', none: true },
]
/** What a new work task must carry, by the tool's own text. */
export const missing = (name, a) => (name !== 'taskboard_add' ? [] : items(a).flatMap((t) => (watching(t) ? ['watch'] : ['title', 'goal', 'criteria', 'background', 'status']).filter((k) => !t[k])))
/** Arguments that must be lists or objects but came as text (Fishball reads them anyway). */
export const asText = (a) => ['tasks', 'block', 'stages', 'taskIds', 'review', 'watch'].filter((k) => typeof a[k] === 'string')
/** Calls that only look something up or talk; every other call changes something. */
const LOOK = new Set(['taskboard_read', 'taskboard_read_own', 'taskboard_project_search', 'own_schedule_list', 'own_schedule_view', 'private_skill_list', 'private_skill_read', 'private_skill_reload', 'read', 'read_image', 'message_user', 'bash'])
const ASK = new Set(['ask_user', 'ask_user_question'])
export const kindOf = (name, a) => (ASK.has(name) ? 'ask' : LOOK.has(name) || (name === 'taskboard_procedure' && a.action === 'list') ? 'look' : 'change')
