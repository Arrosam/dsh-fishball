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
  const task = (title, status, percent) => ({ title, status, percent });
  const actionable = t => t.status === 'todo' || t.status === 'in_progress';
  const stallLimit = 3;
  const roundLimit = 12;
  const demoProgressStep = 25;
  const fullPercent = 100;
  const phaseLabel = {
    off: '已关闭', running: '续行中', paused: '无进展暂停', budget: '本次授权已用完',
    manual: '人工接管', stopped: '人工停止', empty: '无可行动项 · 已停止',
  };
  const board = (name, memo, tasks) => ({ name, memo, tasks, draft: null,
    auto: false, model: 'source', phase: 'off', stalled: 0, admitted: 0,
    result: '未启用。即使还有任务，也不会开始下一轮。',
  });
  const boards = {
    handbook: board('手册编辑', '先核对桌面和移动端的实际下载入口，再把结果写入验收清单。', [
      task('发布新版安装手册', 'in_progress', 55), task('编排安装示例', 'done', 100),
      task('核对下载入口', 'in_progress', 75), task('整理验收清单', 'todo', 0),
    ]),
    layout: board('排版校对', '纸样采用双栏；折页后的页码须连续。', [
      task('复核印刷样张', 'todo', 0), task('核对目录页码', 'todo', 0),
    ]),
    manager: board('Fishball manager', '交付前对照附件清单，签收回执单独留档。', [
      task('准备发布交付', 'in_progress', 30), task('核实交付附件', 'todo', 0),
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
    chip.className = 'chip ' + color;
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
  function renderModel(b) {
    byId('auto').checked = b.auto;
    byId('model').value = b.model;
    byId('model').disabled = !b.auto;
    text('model-note', !b.auto ? '已关闭：不调用模型，不发送任务数据。' : b.model === 'source'
      ? '拟使用本会话本轮实际使用的模型；无法确定或不可用时跳过。样稿不会实际调用。'
      : '拟使用宿主目录中的 DeepSeek ／ 示例模型 A；不可用时跳过。样稿不会实际调用。');
  }
  function renderMemo(b) {
    const editing = b.draft !== null;
    show('memo-card', !editing);
    show('memo-form', editing);
    text('memo-text', b.memo);
    byId('memo-input').value = b.draft ?? '';
    byId('memo-input').setCustomValidity('');
  }
  const roundButtons = ['stalled', 'progress', 'clear'];
  function renderRun(b) {
    const count = b.tasks.filter(actionable).length;
    const running = b.phase === 'running';
    const resumable = ['manual', 'paused', 'stopped', 'budget'].includes(b.phase);
    text('overview-run', '同会话续行：' + phaseLabel[b.phase] + '　·　可行动 ' + count + ' 项');
    text('run-state', phaseLabel[b.phase]);
    byId('run-state').className = 'chip ' + (running ? 'teal' : resumable ? 'amber' : '');
    text('run-result', b.name + '：' + b.result);
    text('run-count', '可行动 ' + count + ' 项　／　本次授权已准入 ' + b.admitted + ' / ' + roundLimit + ' 轮　／　连续无进展 ' + b.stalled + ' / ' + stallLimit + ' 轮');
    show('enable', b.phase === 'off');
    show('resume', resumable);
    byId('takeover').disabled = !running;
    byId('stop').disabled = !(running || b.phase === 'manual' || b.phase === 'paused');
    roundButtons.forEach(id => { byId(id).disabled = !running; });
  }
  function renderBoard() {
    const b = current();
    all('.session-name').forEach(el => { el.textContent = b.name; });
    show('review', boardId() === 'handbook');
    show('review-empty', boardId() !== 'handbook');
    renderTasks(b); renderMemo(b); renderModel(b); renderRun(b);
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

  // 只有显式启用或恢复才进入运行态。切换入口和模型设置不会触发轮次。
  function startRun() {
    const b = current();
    if (!b.tasks.some(actionable)) return;
    b.phase = 'running'; b.stalled = 0; b.admitted = 1;
    b.result = '已获人工授权，开始本次授权后的首个模拟工作轮。请选择该轮结果。';
    renderRun(b);
  }
  function finishRound(action) {
    const b = current();
    if (b.phase !== 'running') return;
    b.stalled = action === 'stalled' ? b.stalled + 1 : 0;
    let outcome = '本轮没有可核实的任务变化。';
    if (action === 'progress') {
      // 这里只模拟已核实的板变化；未核实的模型建议不是进展。
      const next = b.tasks.slice(1).find(actionable) ?? b.tasks.find(actionable);
      if (next.status === 'todo') next.status = 'in_progress';
      else {
        next.percent = Math.min(fullPercent, next.percent + demoProgressStep);
        if (next.percent === fullPercent) next.status = 'done';
      }
      outcome = '已核实「' + next.title + '」：' + taskTypes[next.status][0] + ' · ' + next.percent + '%。';
    } else if (action === 'clear') {
      b.tasks.filter(actionable).forEach(t => { t.status = 'blocked'; });
      outcome = '余下可行动项都转为受阻。';
    }
    if (!b.tasks.some(actionable)) {
      b.phase = 'empty'; b.result = outcome + '可行动项为零，不再续行。';
    } else if (b.stalled >= stallLimit) {
      b.phase = 'paused'; b.result = '连续三轮没有进展，已暂停。请人工检查后恢复。';
    } else if (b.admitted >= roundLimit) {
      b.phase = 'budget'; b.result = '本次授权的工作轮已用完，不再准入下一轮。请人工检查后恢复。';
    } else {
      b.admitted++; b.result = outcome + '本会话自动进入下一轮（模拟）。';
    }
    renderTasks(b); renderRun(b);
  }
  byId('enable').onclick = byId('resume').onclick = startRun;
  roundButtons.forEach(id => { byId(id).onclick = () => finishRound(id); });
  for (const [id, phase] of [['takeover', 'manual'], ['stop', 'stopped']]) {
    byId(id).onclick = () => {
      const b = current(); b.phase = phase;
      b.result = phaseLabel[phase] + '：不再自动继续，需显式恢复。';
      renderRun(b);
    };
  }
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
  byId('auto').onchange = ({ target }) => { current().auto = target.checked; renderModel(current()); };
  byId('model').onchange = ({ target }) => { current().model = target.value; renderModel(current()); };
  all('[data-scene]').forEach(button => { button.onclick = () => {
    openScene(button.dataset.scene); text('announce', '当前私板：' + current().name);
  }; });
  all('[data-view], [data-goto]').forEach(button => { button.onclick = () => openView(button.dataset.view ?? button.dataset.goto, !!button.dataset.goto); });
  selection.onchange = () => { renderBoard(); text('announce', '已切换到' + current().name); };
  openScene(scene);
})();
