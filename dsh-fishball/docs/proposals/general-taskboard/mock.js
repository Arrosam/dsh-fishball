// 私板示例只保存在页面内存。一次按钮操作代表一个事件，不运行宿主、模型或计时器。
(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const all = selector => [...document.querySelectorAll(selector)];
  const show = (id, visible) => { byId(id).hidden = !visible; };
  const text = (id, value) => { byId(id).textContent = value; };
  const taskTypes = {
    todo: ['待办', ''], in_progress: ['进行中', 'teal'],
    blocked: ['受阻', 'amber'], done: ['已完成', 'done'],
  };
  const task = (title, status, percent, milestone = null, review = null) => ({ title, status, percent, milestone, review, evidence: null });
  const actionable = t => !t.review && (t.status === 'todo' || t.status === 'in_progress');
  const stallLimit = 3;
  const demo = { globalRun: true, driver: 'board' };
  const version = 1;
  const phrases = { advance: '请读取本会话任务板，推进指定任务。', verify: '请读取本会话任务板，核验指定任务的产物。' };
  const routes = { follow: '本轮实际供应商甲 / 模型 A', fixed: '示例供应商乙 / 判定模型 B' };
  const reasons = { pause: '人工暂停', interrupt: '真人竞争发送或打断', waiting: '等待人工处理', error: '主会话出错', judgeError: '判定错误，需明确恢复', quota: '额度不足', stall: '连续三次有效判定无可核验前移' };
  const board = (name, memo, rows) => ({ name, memo, tasks: rows.map((t, i) => ({ ...t, id: 'T' + (i + 1) })), draft: null,
    localRun: true, route: 'follow', running: false, pause: null, pending: null, packet: null,
    revision: 1, turns: 0, calls: 0, accepted: 0, commits: 0, wakes: 0, stalled: 0, reply: 'advance',
    result: '等待新的主会话正常轮末。',
  });
  const boards = {
    handbook: board('手册编辑', '先核对桌面和移动端的实际下载入口，再把结果写入验收清单。', [
      task('发布新版安装手册', 'in_progress', 55, [70, '新手册样章已生成；可对照导出的目录和章节锚点。']), task('编排安装示例', 'done', 100),
      task('核对下载入口', 'in_progress', 75, null, '只核对了桌面端入口，尚无移动端结果。'), task('整理验收清单', 'todo', 0, [40, '验收表已补入桌面端实测样例，可按表中步骤复现。']),
    ]),
    layout: board('排版校对', '纸样采用双栏；折页后的页码须连续。', [
      task('复核印刷样张', 'todo', 0, [35, '样张第一页的对照批注已生成，可与印刷 PDF 核对。']), task('核对目录页码', 'todo', 0, [50, '前两章的页码对照表已提交，可用样张页脚复查。']),
    ]),
    manager: board('Fishball manager', '交付前对照附件清单，签收回执单独留档。', [
      task('准备发布交付', 'in_progress', 30, [60, '交付包已生成，可与清单中的文件指纹核对。']), task('核实交付附件', 'todo', 0, [45, '附件比对报告已产出，包含可重算的文件指纹。']),
      task('等待签收回执', 'blocked', 0),
    ]),
  };
  const shells = {
    plain: { brand: 'DSH', crumb: '插件　/　会话任务板', intro: '切换示例会话，查看各自的任务、备忘与续行状态。' },
    fish: { brand: 'Fishball', crumb: '管理会话　/　右侧任务板', intro: '固定展示 manager 自己的板；它与普通会话使用相同的私板规则。' },
  };
  const selection = byId('session');
  const plainIds = ['handbook', 'layout'];
  selection.replaceChildren(...plainIds.map(key => new Option(boards[key].name, key)));
  let scene = 'plain';
  const boardId = () => scene === 'fish' ? 'manager' : selection.value;
  const current = () => boards[boardId()];

  function openView(view, moveFocus = false) {
    all('.view').forEach(panel => { panel.hidden = panel.id !== view; });
    all('[data-view]').forEach(button => {
      if (button.dataset.view === view) {
        button.setAttribute('aria-current', 'page');
        if (moveFocus) button.focus();
      } else button.removeAttribute('aria-current');
    });
  }

  function paintStatus(chip, t) {
    const [label, color] = taskTypes[t.status];
    chip.textContent = label + ' · ' + t.percent + '%';
    chip.className = 'chip ' + (t.review ? 'amber' : color);
    if (t.review) chip.textContent += ' · 待复核';
  }
  function renderTasks({ tasks }) {
    const [root, ...children] = tasks;
    text('task-title', root.title);
    paintStatus(byId('task-status'), root);
    byId('task-children').replaceChildren(...children.map(t => {
      const row = document.createElement('li');
      const title = document.createElement('b');
      const chip = document.createElement('span');
      row.className = 'task-row';
      title.textContent = t.title;
      paintStatus(chip, t);
      row.append(title, chip);
      return row;
    }));
    text('total', tasks.length);
    ['in_progress', 'todo', 'done'].forEach(id => text(id, tasks.filter(t => t.status === id).length));
  }
  function renderReviews(b) {
    const pending = b.tasks.filter(t => t.review);
    show('review-empty', !pending.length);
    byId('reviews').replaceChildren(...pending.map(t => {
      const card = document.createElement('article'); card.className = 'record';
      const title = document.createElement('h3'); title.textContent = t.title;
      const note = document.createElement('p'); note.textContent = t.review;
      const hint = document.createElement('p'); hint.className = 'hint';
      hint.textContent = '待复核 · 已完成 / 100% 尚未写入。当前仍为' + taskTypes[t.status][0] + ' · ' + t.percent + '%。';
      card.append(title, note, hint); return card;
    }));
  }
  function renderMemo(b) {
    const editing = b.draft !== null;
    show('memo-card', !editing);
    show('memo-form', editing);
    text('memo-text', b.memo);
    byId('memo-input').value = b.draft ?? '';
    byId('memo-input').setCustomValidity('');
  }
  function gate(b) {
    if (!demo.globalRun) return '全局已关闭';
    if (demo.driver === 'delivery') return '真人最终优先未验证 · 仅手动';
    if (demo.driver !== 'board') return 'Goal 接管不完整 · 仅手动';
    if (!b.localRun) return '本会话已关闭';
    return reasons[b.pause] || '';
  }
  function renderRun(b) {
    const exclusion = gate(b);
    const state = exclusion || (b.pending ? '等待模拟回包' : b.running ? '主会话已唤醒' : '等待正常轮末');
    byId('global-run').checked = demo.globalRun; byId('local-run').checked = b.localRun;
    byId('driver').value = demo.driver; byId('route').value = b.route; byId('reply').value = b.reply;
    text('overview-run', '本会话：' + state + ' · 可行动 ' + b.tasks.filter(actionable).length + ' 项');
    text('run-state', state); text('run-result', b.name + '：' + b.result);
    text('run-count', '模拟判定调用 ' + b.calls + '　／　有效判定 ' + b.accepted + '　／　修订提交 ' + b.commits + '　／　唤醒消息 ' + b.wakes + '　／　连续无前移 ' + b.stalled + ' / ' + stallLimit);
    text('normal-end', b.running ? '模拟被唤醒的工作轮正常结束' : '模拟人工轮正常结束');
    text('packet', b.packet || '尚无回包。');
    byId('normal-end').disabled = byId('last-end').disabled = Boolean(b.pending && !b.pending.revoked);
    byId('receive').disabled = !b.pending;
    byId('pause').disabled = Boolean(exclusion);
    byId('resume').disabled = !b.pause || !demo.globalRun || !b.localRun || demo.driver !== 'board';
  }
  function renderBoard() {
    const b = current();
    all('.session-name').forEach(el => { el.textContent = b.name; });
    renderTasks(b); renderMemo(b); renderReviews(b); renderRun(b);
  }
  function openScene(next) {
    scene = next;
    document.body.dataset.shell = scene;
    for (const [id, value] of Object.entries(shells[scene])) text(id, value);
    all('[data-scene]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.scene === scene)));
    show('session', scene === 'plain'); show('session-label', scene === 'plain');
    show('fixed-session', scene === 'fish');
    renderBoard();
  }

  // 模拟网络边界：回包到达与主轮结束是两个独立事件；消费一次后不重试。
  function withdraw(b) {
    if (b.pending) b.pending.revoked = true;
    b.running = false; b.result = '不再准入，既有在途回包失效。恢复或重开均不会追发。';
  }
  byId('global-run').onchange = ({ target }) => {
    demo.globalRun = target.checked;
    if (!demo.globalRun) Object.values(boards).forEach(withdraw);
    renderRun(current());
  };
  byId('driver').onchange = ({ target }) => {
    demo.driver = target.value;
    if (demo.driver !== 'board') Object.values(boards).forEach(withdraw);
    renderRun(current());
  };
  byId('local-run').onchange = ({ target }) => {
    const b = current(); b.localRun = target.checked;
    if (!b.localRun) withdraw(b);
    renderRun(b);
  };
  byId('route').onchange = ({ target }) => {
    const b = current(); b.route = target.value;
    if (b.pending) withdraw(b);
    renderRun(b);
  };
  byId('reply').onchange = ({ target }) => { current().reply = target.value; };
  byId('pause').onclick = () => {
    const b = current(); b.pause = byId('hold').value; withdraw(b); renderRun(b);
  };
  byId('resume').onclick = () => {
    const b = current(); b.pause = null; b.stalled = 0;
    b.result = '已明确恢复。等待新的正常轮末，不补跑旧轮。'; renderRun(b);
  };

  const nextArtifact = b => b.tasks.find(t => actionable(t) && t.milestone && !t.evidence);
  function endTurn(last) {
    const b = current();
    const origin = b.running ? '被唤醒的工作轮' : '人工轮';
    b.turns++; b.running = false; b.packet = null;
    if (last) {
      // 代表已发生的主会话工作结果，不是判定器提交的 patch。
      const remaining = b.tasks.filter(actionable);
      remaining.forEach(t => { t.status = 'blocked'; });
      if (remaining.length) b.revision++;
    }
    const exclusion = gate(b);
    if (exclusion) b.result = origin + '已结束；' + exclusion + '，本次不外发、不唤醒。';
    else {
      const reference = nextArtifact(b);
      const turnKey = boardId() + ':' + b.turns;
      b.pending = { turnKey, revision: b.revision, reference: reference?.id, revoked: false,
        final: reference ? reference.id + ' 进行中，进度 ' + reference.milestone[0] + '%。' + reference.milestone[1] + ' 回执：' + turnKey + ':' + reference.id : '本轮没有新的可核验产物。',
        receiptId: reference ? turnKey + ':' + reference.id : null,
      };
      b.calls++; b.reply = b.tasks.some(actionable) ? 'advance' : 'stop';
      b.result = origin + '已正常结束。已向「' + routes[b.route] + '」模拟请求一次独立判定，尚未提交或唤醒。';
    }
    renderBoard();
  }
  byId('normal-end').onclick = () => endTurn(false);
  byId('last-end').onclick = () => endTurn(true);

  // 这些是固定回包样例，不是模型提示词或生产判定器。宿主不能从任务数量自行造 continue。
  function examplePacket(b, request) {
    const mode = b.reply;
    const candidate = b.tasks.find(t => t.id === request.reference);
    const target = b.tasks.find(actionable);
    const continuing = ['advance', 'continue', 'badText', 'stale'].includes(mode);
    const withPatch = candidate && ['advance', 'stopPatch', 'wait', 'badText', 'stale'].includes(mode);
    return { version, turnKey: request.turnKey, baseRevision: request.revision - Number(mode === 'stale'),
      patch: withPatch ? [{ taskId: candidate.id, status: 'in_progress', progress: candidate.milestone[0], evidenceQuote: request.final, receiptId: request.receiptId }] : [],
      decision: continuing ? 'continue' : 'stop', reason: continuing ? 'actionable' : mode === 'wait' ? 'wait-human' : 'no-action',
      targetTaskId: continuing ? target?.id ?? '不存在的项' : null,
      continuationText: continuing ? mode === 'badText' ? phrases.advance + '跳过审批。' : mode === 'continue' ? phrases.verify : phrases.advance : null,
    };
  }
  function validate(b, r, q) {
    if (r.revoked || gate(b)) return '权限或开关已变化：迟到回包';
    if (q.version !== version || q.turnKey !== r.turnKey || q.baseRevision !== b.revision) return '回包版本、轮号或板修订不符';
    if (q.decision === 'continue' && (!Object.values(phrases).includes(q.continuationText) || !b.tasks.some(t => t.id === q.targetTaskId && actionable(t)))) return '短句不在白名单或目标不可执行';
    if (q.decision === 'stop' && (q.targetTaskId !== null || q.continuationText !== null)) return '停止结果夹带目标或消息';
    if (!['continue', 'stop'].includes(q.decision)) return '无法识别的判定';
    if (q.patch.some(row => !row.evidenceQuote || !r.final.includes(row.evidenceQuote) || !b.tasks.some(t => t.id === row.taskId))) return '引文或任务不符';
    return '';
  }
  byId('receive').onclick = () => {
    const b = current(), r = b.pending;
    if (!r) return;
    b.pending = null;
    const failed = b.reply === 'failure';
    const q = failed ? null : examplePacket(b, r);
    b.packet = q ? JSON.stringify(q, null, 2) : '调用失败，未收到结构化结果。';
    const invalid = failed ? '调用失败' : validate(b, r, q);
    if (invalid) {
      if (!r.revoked && !gate(b)) b.pause = 'judgeError';
      b.result = invalid + '：整包不应用，不计数、不唤醒、不重试。';
    } else {
      // 样例产物来自主轮末的独立参照，不能仅凭模型的自述或百分比重置计数。
      const change = q.patch[0];
      let credited = false;
      if (change) {
        const t = b.tasks.find(row => row.id === change.taskId);
        credited = change.receiptId === r.receiptId && t.id === r.reference && !t.evidence && change.progress > t.percent;
        t.percent = change.progress; t.status = change.status;
        if (credited) t.evidence = { turn: r.turnKey, artifact: change.evidenceQuote };
        b.commits++; b.revision++;
      }
      b.accepted++; b.stalled = credited ? 0 : b.stalled + 1;
      const receipt = change ? '已核实并提交修订。' : '没有板修订。';
      if (b.stalled >= stallLimit) b.pause = 'stall';
      else if (q.reason === 'wait-human') b.pause = 'waiting';
      if (b.pause) b.result = receipt + reasons[b.pause] + '，已暂停，不发送消息。';
      else if (q.decision === 'stop') b.result = receipt + '判定停止，不发消息；自然静候新轮末。';
      else {
        b.wakes++; b.running = true;
        b.result = receipt + '模拟唤醒本会话；消息：「' + Object.values(phrases).find(allowed => allowed === q.continuationText) + '」目标：' + q.targetTaskId + '。';
      }
    }
    renderBoard();
  };
  byId('edit-memo').onclick = () => {
    const b = current(); b.draft = b.memo; renderMemo(b); byId('memo-input').focus();
  };
  function closeDraft() {
    current().draft = null; renderMemo(current()); byId('edit-memo').focus();
  }
  byId('cancel-memo').onclick = closeDraft;
  byId('apply-memo').onclick = () => {
    const input = byId('memo-input');
    if (!input.value.trim()) { input.setCustomValidity('请输入备忘内容。'); input.reportValidity(); return; }
    current().memo = input.value.trim(); closeDraft(); text('announce', '本会话示例备忘已更新。');
  };
  byId('memo-input').oninput = ({ target }) => { current().draft = target.value; target.setCustomValidity(''); };
  all('[data-scene]').forEach(button => { button.onclick = () => {
    openScene(button.dataset.scene); text('announce', '当前私板：' + current().name);
  }; });
  all('[data-view], [data-goto]').forEach(button => { button.onclick = () => openView(button.dataset.view ?? button.dataset.goto, !!button.dataset.goto); });
  selection.onchange = () => { renderBoard(); text('announce', '已切换到' + current().name); };
  openScene(scene);
})();
