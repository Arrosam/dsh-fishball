// Presentation fixtures only. No host calls, timers or persistent storage.
(() => {
  'use strict';
  const byId = (id) => document.getElementById(id);
  const all = (selector) => [...document.querySelectorAll(selector)];
  const show = (id, visible) => { byId(id).hidden = !visible; };
  const text = (id, value) => { byId(id).textContent = value; };
  const docs = 'docs';
  const scopes = { docs: ['入口核查', '手册编辑'], lab: [] };
  const shells = {
    plain: { brand: 'DSH', crumb: '插件　/　工作区任务板', intro: '已登记到这个工作区的会话共同维护任务与备忘。' },
    fish: { brand: 'Fishball', crumb: '发布准备　/　右侧任务板', intro: '这里嵌入同一块工作区任务板，不另建 Fishball 副本。' },
    none: { brand: 'DSH', crumb: '插件　/　工作区任务板', intro: '没有可用的工作区上下文。' },
  };
  const selection = byId('scope');
  const fields = ['auto', 'idle', 'model', 'recipient'];
  const options = Object.fromEntries(Object.keys(scopes).map(key => [key, {
    auto: false, idle: false, model: 'source', recipient: '',
  }]));
  const defaults = { scope: docs, view: 'overview', scene: 'plain' };
  let { scope, view, scene } = defaults;
  const activeScope = () => scene === 'fish' ? docs : scope;
  const say = message => text('announce', message);

  function openView(next, moveFocus = false) {
    view = next;
    all('.view').forEach(panel => { panel.hidden = panel.id !== view; });
    all('[data-view]').forEach(button => {
      if (button.dataset.view === view) {
        button.setAttribute('aria-current', 'page');
        if (moveFocus) button.focus();
      } else button.removeAttribute('aria-current');
    });
  }

  function renderOptions() {
    const current = options[activeScope()];
    const sessions = scopes[activeScope()];
    const recipient = byId('recipient');
    recipient.replaceChildren(new Option(sessions.length ? '未指定会话' : '没有可用的已有会话', ''),
      ...sessions.map(name => new Option(name, name)));
    fields.forEach(id => {
      const input = byId(id);
      if (input.type === 'checkbox') input.checked = current[id];
      else input.value = current[id];
    });
    byId('model').disabled = !current.auto;
    recipient.disabled = !current.idle || !sessions.length;
    text('model-note', !current.auto ? '已关闭：不会调用模型，也不会发送任务数据。' : current.model === 'source'
      ? '按来源会话本轮实际使用的模型分析。无法确定或不可用时跳过，不切换到其他模型。'
      : '数据去向：宿主目录中的 DeepSeek ／ 示例模型 A。模型不可用时不调用。');
    text('recipient-note', !current.idle ? '已关闭：不发送提醒。' : !current.recipient
      ? '未指定可用目标：不唤醒任何会话。' : '指定目标：' + current.recipient + '。标准宿主仅显示页面提示。');
  }

  function renderScope() {
    const key = activeScope();
    const sample = key === docs;
    selection.value = key;
    const name = selection.selectedOptions[0].textContent;
    all('.scope-name').forEach(el => { el.textContent = name; });
    text('fixed-scope', name);
    ['tasks-sample', 'activity-sample'].forEach(id => show(id, sample));
    ['tasks-empty', 'activity-empty', 'memo-empty'].forEach(id => show(id, !sample));
    show('memo-card', sample && !editingMemo);
    show('memo-form', sample && editingMemo);
    renderOptions();
  }

  function openScene(next) {
    scene = next;
    const shell = shells[scene];
    document.body.dataset.shell = scene;
    for (const [id, value] of Object.entries(shell)) text(id, value);
    all('.scene button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.scene === scene)));
    const absent = scene === 'none';
    show('empty-scope', absent);
    show('scoped', !absent);
    document.querySelector('.scope-control').hidden = absent;
    show('scope', scene === 'plain');
    show('fixed-scope', scene === 'fish');
    document.querySelector('label[for="scope"]').textContent = scene === 'fish' ? '嵌入工作区' : '查看工作区';
    if (!absent) renderScope();
  }

  // The only editable memo belongs to the populated workspace; its unfinished
  // draft remains there even if the reviewer switches shells or workspaces.
  let editingMemo = false;
  function editMemo(editing) {
    editingMemo = editing;
    show('memo-card', !editing);
    show('memo-form', editing);
    const input = byId('memo-input');
    input.setCustomValidity('');
    if (editing) { input.value = byId('memo-text').textContent; input.focus(); }
    else byId('edit-memo').focus();
  }
  byId('edit-memo').onclick = () => editMemo(true);
  byId('cancel-memo').onclick = () => editMemo(false);
  byId('apply-memo').onclick = () => {
    const input = byId('memo-input');
    if (!input.value.trim()) { input.setCustomValidity('请输入备忘内容。'); input.reportValidity(); return; }
    text('memo-text', input.value.trim()); editMemo(false); say('示例备忘已更新，仅当前页面可见。');
  };
  byId('memo-input').oninput = event => event.target.setCustomValidity('');
  all('[data-scene]').forEach(button => { button.onclick = () => {
    openScene(button.dataset.scene);
    if (!button.closest('nav')) selection.focus();
    say(shells[scene].intro);
  }; });
  all('[data-view], [data-goto]').forEach(button => { button.onclick = () => openView(button.dataset.view ?? button.dataset.goto, !!button.dataset.goto); });
  selection.onchange = () => { scope = selection.value; renderScope(); say('已切换到' + selection.selectedOptions[0].textContent); };
  fields.forEach(id => { byId(id).onchange = ({ target }) => {
    options[activeScope()][id] = target.type === 'checkbox' ? target.checked : target.value;
    renderOptions();
  }; });
  openView(defaults.view);
  openScene(defaults.scene);
})();
