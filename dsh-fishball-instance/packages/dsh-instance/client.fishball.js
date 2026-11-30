/**
 * Plugins for the embedded Fishball, managed from the main DSH (design §28, 2026-11-20). A chunk of
 * the instance's client.js. Only the main DSH runs pnpm on the child profile, through the
 * instance's routes (src/host/child-plugin-routes.js). It contributes to DSH's own Plugins page:
 * - a **Fishball** tab (`plugins.tab`): styled after DSH's own Plugins page (`PluginManagerPage`),
 *   listing the child's plugins as DSH plugin cards with the plugin's own icon (DSH's `meta.icon`,
 *   drawn as DSH's PackageArtwork draws it, else DSH's default artwork), version badge, description,
 *   enable/disable `Switch`, and delete/uninstall button (confirmed first), alongside Restart and
 *   "Install for Fishball" at the top; Fishball's own placed bundles as quiet read-only cards; and
 *   version checks with exact updates (docs/proposals/child-plugin-updates): "Check for updates" and
 *   "Update all" beside the list heading, one plain-text line under it for progress, failure and
 *   the restart the updates wait for, and "Update to x.y.z" on an eligible card;
 * - an "Install for Fishball" item in DSH's Add plugin menu (`plugins.add.actions`);
 * - on each main-DSH bundle page (`plugins.detail.actions`): Uninstall from Fishball, Use in
 *   Fishball (an official bundle the installation ships) or Install to Fishball (its source spec);
 * - the install dialog (`shell.overlay`), following DSH's screens with DSH's components, since DSH
 *   does not export its own: package field, check, confirmation, progress with Cancel, result or Retry.
 * Progress comes from DSH's own forwarded `plugin-manager/install-state` and `install-log` events,
 * filtered by the request id the dialog chose.
 */
window.__ModuleLoader__.load({
  id: 'dsh-instance',
  chunk: 'client.fishball.js',
  factory(require) {
    const module = { exports: {} }
    const React = require('react')
    const {
      Button, Input, MenuItemButton, Modal, StateDot, Switch, Tag, PluginArtworkDefault,
      IconDownloadOutlineRegular, IconPlusOutlineRegular, IconTrashOutlineRegular,
    } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement

    /** The chunk's identity: its locale namespace and its slot registrations. */
    const FEATURE = Object.freeze({
      name: 'dsh-instance-fishball-plugins',
      ns: 'dshInstanceFishball',
      slot: Object.freeze({ tab: 'plugins.tab', addActions: 'plugins.add.actions', detailActions: 'plugins.detail.actions', overlay: 'shell.overlay' }),
      id: Object.freeze({ tab: 'dsh-instance-fishball', addAction: 'dsh-instance-fishball-install', detailAction: 'dsh-instance-fishball-detail', dialog: 'dsh-instance-fishball-install' }),
      remotePluginManager: 'remote.pluginManager',
      bundleSubject: 'bundle',
    })
    /** The instance's routes (src/host/child-plugin-routes.js CHILD_PLUGIN_ROUTE), page-relative. */
    const FISHBALL_API = Object.freeze({
      list: 'api/dsh-instance/plugins',
      inspect: 'api/dsh-instance/plugins/inspect',
      install: 'api/dsh-instance/plugins/install',
      cancel: 'api/dsh-instance/plugins/cancel',
      toggle: 'api/dsh-instance/plugins/toggle',
      uninstall: 'api/dsh-instance/plugins/uninstall',
      use: 'api/dsh-instance/plugins/use',
      updates: 'api/dsh-instance/plugins/updates',
      check: 'api/dsh-instance/plugins/check',
      update: 'api/dsh-instance/plugins/update',
      read: Object.freeze({ method: 'GET', cache: 'no-store', credentials: 'same-origin' }),
      post: Object.freeze({ method: 'POST', cache: 'no-store', credentials: 'same-origin', headers: Object.freeze({ 'content-type': 'application/json' }) }),
      unreadable: 'request-failed',
    })
    /** DSH's Host events: install progress (forwarded by dsh-api-remotes) and inventory changes. */
    const HOST_EVENT = Object.freeze({ state: 'plugin-manager/install-state', log: 'plugin-manager/install-log', changed: 'plugin-manager/changed', reset: 'connection/reset' })
    /** BundleInfo facts the per-plugin button reads (dsh-plugin-manager types). */
    const BUNDLE = Object.freeze({ shipped: 'installation' })
    /** The install dialog's screens, and DSH's vocabulary it reads. */
    const STEP = Object.freeze({ edit: 'edit', checking: 'checking', confirm: 'confirm', installing: 'installing', done: 'done', failed: 'failed' })
    const INSPECT = Object.freeze({ accepted: 'accepted', registry: 'registry' })
    /** DSH's install-state phases this dialog names; `cancelling` is also shown from the Cancel click. */
    const PHASE = Object.freeze({ waiting: 'waiting', installing: 'installing', cancelling: 'cancelling' })
    const CANCEL_TOO_LATE = 'too-late'
    /** The Host's `applied` answer for a change made while the instance is off (child-plugins.js CHILD_PLUGINS.applied). */
    const APPLIED_NEXT_START = 'next-start'
    const BUILD_BLOCKED = 'build-blocked'
    /** The progress screen keeps the newest lines of pnpm's output (revision 10a's bound). */
    const LOG = Object.freeze({ lines: 200, separator: '\n' })
    /** Codes with their own words; any other shows "Refused: <code>". */
    const KNOWN_CODES = Object.freeze(['busy', 'not-ready', 'protected', 'unknown-bundle', 'not-official', 'already-in-fishball', 'operation-error', 'remove-failed',
      'invalid-spec', 'already-installed', 'not-bundle', 'ambiguous-install', 'incompatible-version', 'cancelled', 'build-blocked', 'request-failed',
      'restart-pending', 'updates-unavailable', 'stale-check', 'no-lockfile', 'verification-failed', 'recovery-required', 'not-found', 'network'])
    const KNOWN_PROBLEMS = Object.freeze(['invalid-spec', 'already-installed', 'not-found', 'not-a-package', 'not-a-bundle', 'network', 'unknown'])
    const STATE_DOT = Object.freeze({ ongoing: 'ongoing', done: 'done', error: 'error' })
    const TONE = Object.freeze({ version: 'neutral' })
    /** `card` is DSH's CARD_ARTWORK_SIZE: the 36-viewBox artwork inside the 48px card frame. */
    const ICON_PX = Object.freeze({ button: 14, trash: 16, card: 36, spinner: 12 })
    /**
     * The Host's update status (src/host/child-plugin-updates.js CHILD_UPDATES): a package's check,
     * a job item's state and phase, its recovery, and when staged updates apply. `pollMs` is the
     * instance status's own cadence (client.status.js), used only while something moves or waits.
     */
    const UPDATES = Object.freeze({
      check: Object.freeze({ update: 'update', current: 'current', unsure: 'unsure', failed: 'failed' }),
      item: Object.freeze({ running: 'running', staged: 'staged', failed: 'failed', notAttempted: 'not-attempted' }),
      /** The phase a running item shows before the Host names one. */
      firstPhase: 'checking',
      /** Instance states of a start or stop in progress (client.status.js STATUS_UI.restartMoving). */
      moving: Object.freeze(['starting', 'stopping']),
      recovery: Object.freeze({ verified: 'verified', required: 'required' }),
      applies: Object.freeze({ restart: 'restart', nextStart: 'next-start' }),
      pollMs: 1000,
      separator: ', ',
    })
    /** Card source kinds the Host reports (child-plugins.js CHILD_PLUGINS.source); these get a Tag, a registry copy none. */
    const SOURCE_TAGGED = Object.freeze(['local', 'link', 'git', 'tarball', 'shipped', 'checkout'])
    /** A Fishball bundle placement copied into the child (`file:./vendor/…`) is a checkout copy, not an owner's local plugin. */
    const MANAGED_SOURCE = Object.freeze({ local: 'checkout' })
    const LINK = Object.freeze({ target: '_blank', rel: 'noopener noreferrer' })

    const en = {
      tab: 'Fishball',
      intro: 'Plugins for the embedded Fishball. They are installed by this DSH into Fishball\'s own profile; Fishball restarts after each change.',
      installForFishball: 'Install for Fishball',
      installForFishballDescription: 'Install a plugin into the embedded Fishball only',
      installed: 'Installed in Fishball',
      none: 'No plugins are installed for Fishball yet.',
      loading: 'Loading…',
      togglePlugin: 'Enable {name} in Fishball',
      uninstall: 'Uninstall',
      uninstalling: 'Uninstalling…',
      uninstallFromFishball: 'Uninstall from Fishball',
      useInFishball: 'Use in Fishball',
      installToFishball: 'Install to Fishball',
      working: 'Working…',
      confirmUninstallTitle: 'Uninstall {name} from Fishball?',
      confirmUninstallDescription: 'It is removed from Fishball only, and Fishball restarts. This DSH keeps its own copy.',
      cancel: 'Cancel',
      close: 'Close',
      back: 'Back',
      changed: '{name}: done. Fishball restarts to apply it.',
      changedNextStart: '{name}: done. It takes effect the next time Fishball starts.',
      nextStart: 'It takes effect the next time Fishball starts.',
      refused: 'Refused: {code}',
      'code.busy': 'Another Fishball plugin change is still running. Wait for it, then try again.',
      'code.not-ready': 'Fishball has not started yet, so its plugins cannot be changed.',
      'code.protected': 'This plugin is part of Fishball itself.',
      'code.unknown-bundle': 'Fishball does not have this plugin.',
      'code.not-official': 'This plugin is not shipped with DSH, so it must be installed.',
      'code.already-in-fishball': 'Fishball already uses this plugin.',
      'code.operation-error': 'The operation failed. See DSH\'s log.',
      'code.remove-failed': 'pnpm could not remove the package; Fishball\'s plugin list is unchanged.',
      'code.invalid-spec': 'This is not a package spec pnpm accepts.',
      'code.already-installed': 'Fishball already has this package.',
      'code.not-bundle': 'The package is not a DSH plugin.',
      'code.ambiguous-install': 'The install changed more than one package, so it was undone.',
      'code.incompatible-version': 'The package does not support this DSH version.',
      'code.cancelled': 'The install was cancelled.',
      'code.build-blocked': 'pnpm blocked build scripts of its dependencies.',
      'code.request-failed': 'DSH did not answer.',
      'code.restart-pending': 'Updated plugins are waiting for Fishball to restart. Use Restart first, then make this change.',
      'code.updates-unavailable': 'This DSH cannot update Fishball\'s plugins.',
      'code.stale-check': 'The check is out of date. Check for updates again.',
      'code.no-lockfile': 'Fishball has no pnpm lockfile, so the old version could not be restored. Nothing was changed.',
      'code.verification-failed': 'The installed result was not the expected version.',
      'code.recovery-required': 'A failed update left Fishball\'s plugin files unverified. Use Check for updates to restore and verify them.',
      'code.not-found': 'The registry does not have this version.',
      'code.network': 'No registry could be reached.',
      'problem.invalid-spec': 'This is not a package spec pnpm accepts.',
      'problem.already-installed': 'Fishball already has this package, or DSH ships it (use "Use in Fishball" on its page).',
      'problem.not-found': 'No registry has this package.',
      'problem.not-a-package': 'There is no package there.',
      'problem.not-a-bundle': 'The package is not a DSH plugin.',
      'problem.network': 'No registry could be reached.',
      'problem.unknown': 'The package could not be read.',
      'dialog.title': 'Install for Fishball',
      'dialog.hint': 'Installs a plugin into the embedded Fishball only. This DSH is not changed.',
      'dialog.label': 'Package',
      'dialog.placeholder': 'Package name, Git address, or absolute path',
      'dialog.trust': 'Only install plugins you trust: a plugin runs with Fishball\'s access.',
      'dialog.check': 'Install',
      'dialog.checking': 'Checking the package…',
      'dialog.source': 'From {source}',
      'dialog.defaultRegistry': 'pnpm\'s registry',
      'dialog.confirm': 'Install',
      'dialog.phase.waiting': 'Preparing…',
      'dialog.phase.installing': 'Installing…',
      'dialog.phase.cancelling': 'Cancelling…',
      'dialog.phase.applying': 'Finishing…',
      'dialog.attempt': '(registry {index} of {total})',
      'dialog.output': 'pnpm output',
      'dialog.cancelInstall': 'Cancel install',
      'dialog.cancelTooLate': 'It is too late to cancel: the plugin is being added.',
      'dialog.done': 'Installed {name} {version}. Fishball restarts to load it.',
      'dialog.doneNextStart': 'Installed {name} {version}.',
      'dialog.failed': 'The install failed.',
      'dialog.pendingScripts': 'Scripts waiting for permission:',
      'dialog.allowScripts': 'Allow these scripts and retry',
      'dialog.retry': 'Retry',
      'updates.check': 'Check for updates',
      'updates.all': 'Update all',
      'updates.to': 'Update to {version}',
      'updates.toLabel': 'Update {name} to {version}',
      'updates.unavailable': 'Updates are not available with this DSH version.',
      'updates.checking': 'Checking for updates…',
      'updates.progress': 'Updating {index} of {total}: {name} {from} → {to} · {phase}.',
      'updates.earlierStaged': 'Earlier updates are staged.',
      'updates.available': '{count} updates available. Fishball needs one restart to apply them.',
      'updates.availableOne': '1 update available. Fishball needs a restart to apply it.',
      'updates.current': 'Fishball\'s registry plugins are up to date.',
      'updates.none': 'No registry plugins to update. Local copies, links and Fishball\'s own plugins are not updated here.',
      'updates.unsure': 'No recommendation among the versions checked for {names}.',
      'updates.checkFailed': 'Could not check {names}.',
      'updates.failed': 'Update failed: {name}. {reason}',
      'updates.rolledBack': 'Rolled back to {version}.',
      'updates.notAttempted': 'Not attempted: {names}.',
      'updates.recovery': '{name} could not be restored and verified, so plugin changes wait. Use Check for updates to restore Fishball\'s plugin files and verify them again.',
      'updates.restart': 'Restart needed: {list} staged. Use Restart above to apply; other plugin changes wait until then.',
      'updates.nextStart': 'Applies at the next Fishball start: {list} staged.',
      'updates.entry': '{name} {version}',
      'phase.checking': 'Checking',
      'phase.installing': 'Installing',
      'phase.verifying': 'Checking result',
      'phase.restoring': 'Restoring',
      'state.staged': 'Staged',
      'state.nextStart': 'Next start',
      'state.rolledBack': 'Rolled back',
      'state.notUpdated': 'Not updated',
      'state.repair': 'Needs repair',
      'state.notAttempted': 'Not attempted',
      'source.local': 'Local copy',
      'source.link': 'Live link',
      'source.git': 'Git',
      'source.tarball': 'Tarball',
      'source.shipped': 'Provided by DSH',
      'source.checkout': 'Checkout copy',
      managed: 'Managed by Fishball',
    }
    const zh = {
      tab: 'Fishball',
      intro: '内嵌 Fishball 的插件。由本 DSH 安装到 Fishball 自己的 profile；每次更改后 Fishball 会重启。',
      installForFishball: '为 Fishball 安装',
      installForFishballDescription: '只把插件安装到内嵌的 Fishball',
      installed: 'Fishball 中已安装',
      none: '还没有为 Fishball 安装插件。',
      loading: '正在加载…',
      togglePlugin: '在 Fishball 中启用 {name}',
      uninstall: '卸载',
      uninstalling: '正在卸载…',
      uninstallFromFishball: '从 Fishball 卸载',
      useInFishball: '在 Fishball 中使用',
      installToFishball: '安装到 Fishball',
      working: '处理中…',
      confirmUninstallTitle: '从 Fishball 卸载 {name}？',
      confirmUninstallDescription: '只从 Fishball 中移除，Fishball 会重启。本 DSH 保留自己的副本。',
      cancel: '取消',
      close: '关闭',
      back: '返回',
      changed: '{name}：已完成。Fishball 会重启以应用更改。',
      changedNextStart: '{name}：已完成。下次 Fishball 启动时生效。',
      nextStart: '下次 Fishball 启动时生效。',
      refused: '已拒绝：{code}',
      'code.busy': '另一个 Fishball 插件更改仍在进行。请等它结束后再试。',
      'code.not-ready': 'Fishball 尚未启动，暂时不能更改它的插件。',
      'code.protected': '这个插件是 Fishball 自身的一部分。',
      'code.unknown-bundle': 'Fishball 中没有这个插件。',
      'code.not-official': '这个插件不随 DSH 提供，需要安装。',
      'code.already-in-fishball': 'Fishball 已在使用这个插件。',
      'code.operation-error': '操作失败。请查看 DSH 的日志。',
      'code.remove-failed': 'pnpm 无法移除这个包；Fishball 的插件列表保持不变。',
      'code.invalid-spec': '这不是 pnpm 接受的包规格。',
      'code.already-installed': 'Fishball 中已有这个包。',
      'code.not-bundle': '这个包不是 DSH 插件。',
      'code.ambiguous-install': '这次安装改变了不止一个包，已撤销。',
      'code.incompatible-version': '这个包不支持当前 DSH 版本。',
      'code.cancelled': '安装已取消。',
      'code.build-blocked': 'pnpm 阻止了其依赖的构建脚本。',
      'code.request-failed': 'DSH 没有响应。',
      'problem.invalid-spec': '这不是 pnpm 接受的包规格。',
      'problem.already-installed': 'Fishball 中已有这个包，或 DSH 自带它（请在它的页面上使用“在 Fishball 中使用”）。',
      'problem.not-found': '没有任何源提供这个包。',
      'problem.not-a-package': '该位置没有包。',
      'problem.not-a-bundle': '这个包不是 DSH 插件。',
      'problem.network': '无法连接任何源。',
      'problem.unknown': '无法读取这个包。',
      'dialog.title': '为 Fishball 安装',
      'dialog.hint': '只把插件安装到内嵌的 Fishball。本 DSH 不会改变。',
      'dialog.label': '包',
      'dialog.placeholder': '包名、Git 地址或绝对路径',
      'dialog.trust': '只安装你信任的插件：插件以 Fishball 的权限运行。',
      'dialog.check': '安装',
      'dialog.checking': '正在检查这个包…',
      'dialog.source': '来自 {source}',
      'dialog.defaultRegistry': 'pnpm 的源',
      'dialog.confirm': '安装',
      'dialog.phase.waiting': '正在准备…',
      'dialog.phase.installing': '正在安装…',
      'dialog.phase.cancelling': '正在取消…',
      'dialog.phase.applying': '正在完成…',
      'dialog.attempt': '（第 {index} 个源，共 {total} 个）',
      'dialog.output': 'pnpm 输出',
      'dialog.cancelInstall': '取消安装',
      'dialog.cancelTooLate': '已来不及取消：插件正在加入。',
      'dialog.done': '已安装 {name} {version}。Fishball 会重启以加载它。',
      'dialog.doneNextStart': '已安装 {name} {version}。',
      'dialog.failed': '安装失败。',
      'dialog.pendingScripts': '等待许可的脚本：',
      'dialog.allowScripts': '允许这些脚本并重试',
      'dialog.retry': '重试',
      'updates.check': '检查更新',
      'updates.all': '全部更新',
      'updates.to': '更新到 {version}',
      'updates.toLabel': '将 {name} 更新到 {version}',
      'updates.unavailable': '当前 DSH 版本不支持更新。',
      'updates.checking': '正在检查更新…',
      'updates.progress': '正在更新第 {index} 个，共 {total} 个：{name} {from} → {to} · {phase}。',
      'updates.earlierStaged': '之前的更新已暂存。',
      'updates.available': '有 {count} 个更新。Fishball 需要重启一次才能应用。',
      'updates.availableOne': '有 1 个更新。Fishball 需要重启才能应用。',
      'updates.current': 'Fishball 的源插件均为最新。',
      'updates.none': '没有可更新的源插件。本地副本、链接和 Fishball 自身的插件不在此更新。',
      'updates.unsure': '已检查的版本中没有可推荐给 {names} 的版本。',
      'updates.checkFailed': '无法检查 {names}。',
      'updates.failed': '更新失败：{name}。{reason}',
      'updates.rolledBack': '已回滚到 {version}。',
      'updates.notAttempted': '未尝试：{names}。',
      'updates.recovery': '{name} 无法恢复并验证，插件更改会等待。请使用“检查更新”恢复 Fishball 的插件文件并重新验证。',
      'updates.restart': '需要重启：{list} 已暂存。请用上方的“重启”应用；其他插件更改需等到那时。',
      'updates.nextStart': '下次 Fishball 启动时生效：{list} 已暂存。',
      'updates.entry': '{name} {version}',
      'phase.checking': '检查中',
      'phase.installing': '安装中',
      'phase.verifying': '核对结果',
      'phase.restoring': '恢复中',
      'state.staged': '已暂存',
      'state.nextStart': '下次启动',
      'state.rolledBack': '已回滚',
      'state.notUpdated': '未更新',
      'state.repair': '需要修复',
      'state.notAttempted': '未尝试',
      'source.local': '本地副本',
      'source.link': '实时链接',
      'source.git': 'Git',
      'source.tarball': '压缩包',
      'source.shipped': '由 DSH 提供',
      'source.checkout': '检出副本',
      managed: '由 Fishball 管理',
      'code.restart-pending': '已更新的插件正在等待 Fishball 重启。请先重启，再进行此更改。',
      'code.updates-unavailable': '当前 DSH 无法更新 Fishball 的插件。',
      'code.stale-check': '检查结果已过期。请重新检查更新。',
      'code.no-lockfile': 'Fishball 没有 pnpm 锁文件，无法恢复旧版本。未做任何更改。',
      'code.verification-failed': '安装结果不是预期的版本。',
      'code.recovery-required': '一次失败的更新使 Fishball 的插件文件处于未验证状态。请使用“检查更新”恢复并验证。',
      'code.not-found': '源中没有这个版本。',
      'code.network': '无法连接任何源。',
    }

    /**
     * DSH Plugins page visual classes (matching `@deepseek-ai/dsh-client-ui-plugin-manager`
     * `PluginManagerPage.module.css`: `.tabPanel`, `.group`, `.groupHead`, `.cards`, `.card`,
     * `.cardHead`, `.cardIcon`, `.cardMain`, `.titleRow`, `.cardTitle`, `.cardDesc`, `.cardEnd`,
     * `.bundleToggle`, `.deleteButton`).
     */
    const OWN_CLS = Object.freeze({
      tab: 'fb-instance-fb-tab',
      head: 'fb-instance-fb-head',
      intro: 'fb-instance-fb-intro',
      toolbar: 'fb-instance-fb-toolbar',
      group: 'fb-instance-fb-group',
      groupHead: 'fb-instance-fb-group-head',
      groupTitle: 'fb-instance-fb-group-title',
      cards: 'fb-instance-fb-cards',
      card: 'fb-instance-fb-card',
      cardHead: 'fb-instance-fb-card-head',
      cardIcon: 'fb-instance-fb-card-icon',
      cardMain: 'fb-instance-fb-card-main',
      titleRow: 'fb-instance-fb-title-row',
      cardTitle: 'fb-instance-fb-card-title',
      cardDesc: 'fb-instance-fb-card-desc',
      cardEnd: 'fb-instance-fb-card-end',
      bundleToggle: 'fb-instance-fb-bundle-toggle',
      deleteButton: 'fb-instance-fb-delete-btn',
      cardNote: 'fb-instance-fb-card-note',
      cardImage: 'fb-instance-fb-card-image',
      groupTools: 'fb-instance-fb-group-tools',
      updatesLine: 'fb-instance-fb-updates-line',
      updatesLineError: 'fb-instance-fb-updates-line-error',
      cardNoteError: 'fb-instance-fb-card-note-error',
      empty: 'fb-instance-fb-empty',
      main: 'fb-instance-fb-main',
      name: 'fb-instance-fb-name',
      log: 'fb-instance-fb-log',
      dialog: 'fb-instance-fb-dialog',
      error: 'fb-instance-fb-error',
    })
    const DSH_PLUGIN_TOKENS = Object.freeze({
      tabGap: '24px',
      groupGap: '8px',
      cardGap: '2px',
      cardHeadGap: '14px',
      cardPad: '8px',
      cardInsetX: '-8px',
      iconBoxPx: '48px',
      deleteBtnPx: '28px',
      cardNoteIndent: '70px',
      toolsGap: '8px',
      bodyFont: '13px',
      bodyLine: '20px',
    })
    const ownCss = (STYLE) => [
      `.${OWN_CLS.tab}{display:flex;flex-direction:column;gap:${DSH_PLUGIN_TOKENS.tabGap};min-width:0;color:var(--dsw-alias-label-primary);font:var(--dsw-font-xs-13);line-height:${STYLE.lineHeight}}`,
      `.${OWN_CLS.head}{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px 16px}`,
      `.${OWN_CLS.intro}{margin:0;flex:1 1 280px;min-width:0;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px}`,
      `.${OWN_CLS.toolbar}{display:flex;align-items:center;flex-wrap:wrap;gap:8px;flex:none}`,
      `.${OWN_CLS.group}{display:flex;flex-direction:column;gap:${DSH_PLUGIN_TOKENS.groupGap}}`,
      `.${OWN_CLS.groupHead}{display:flex;align-items:center;gap:8px}`,
      `.${OWN_CLS.groupTitle}{flex:1;margin:0;font-size:14px;font-weight:500;line-height:22px;color:var(--dsw-alias-label-primary)}`,
      `.${OWN_CLS.cards}{display:flex;flex-direction:column;gap:${DSH_PLUGIN_TOKENS.cardGap};margin:0;padding:0;list-style:none}`,
      `.${OWN_CLS.card}{border-radius:var(--dsw-radius-xl,12px);min-width:0;margin:0 ${DSH_PLUGIN_TOKENS.cardInsetX};transition:background .15s}`,
      `@media (hover:hover){.${OWN_CLS.card}:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-module-platform))}}`,
      `.${OWN_CLS.cardHead}{display:flex;align-items:center;gap:${DSH_PLUGIN_TOKENS.cardHeadGap};padding:${DSH_PLUGIN_TOKENS.cardPad}}`,
      // DSH's .cardIcon: a hairline frame without a fill, so a plugin's own artwork sits on the page as on Installed.
      `.${OWN_CLS.cardIcon}{width:${DSH_PLUGIN_TOKENS.iconBoxPx};height:${DSH_PLUGIN_TOKENS.iconBoxPx};border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-lg,10px);color:var(--dsw-alias-label-secondary);flex:none;display:inline-flex;align-items:center;justify-content:center}`,
      // DSH's .packageImage: a manifest image keeps its proportions inside the artwork square.
      `.${OWN_CLS.cardImage}{object-fit:contain}`,
      `.${OWN_CLS.groupTools}{display:flex;align-items:center;flex-wrap:wrap;gap:${DSH_PLUGIN_TOKENS.toolsGap};flex:none}`,
      // The one update line: the group's secondary text, aligned with the list heading.
      // Empty while there is nothing to say; the live region itself stays mounted so changes are announced.
      `.${OWN_CLS.updatesLine}{margin:0;color:var(--dsw-alias-label-secondary);font-size:${DSH_PLUGIN_TOKENS.bodyFont};line-height:${DSH_PLUGIN_TOKENS.bodyLine};overflow-wrap:anywhere}`,
      `.${OWN_CLS.updatesLine}:empty{display:none}`,
      `.${OWN_CLS.updatesLineError}{color:var(--dsw-alias-state-error-primary)}`,
      `.${OWN_CLS.cardMain}{display:flex;flex-direction:column;flex:1;gap:4px;min-width:0}`,
      `.${OWN_CLS.titleRow}{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0}`,
      `.${OWN_CLS.cardTitle}{font-size:14px;font-weight:500;line-height:20px;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}`,
      `.${OWN_CLS.cardDesc}{margin:0;color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:18px;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}`,
      `.${OWN_CLS.cardEnd}{position:relative;z-index:1;flex:none;display:inline-flex;align-items:center;gap:8px}`,
      `.${OWN_CLS.bundleToggle}{display:inline-flex;align-items:center;gap:8px}`,
      `.${OWN_CLS.deleteButton}{width:${DSH_PLUGIN_TOKENS.deleteBtnPx};height:${DSH_PLUGIN_TOKENS.deleteBtnPx};border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-state-error-primary);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0;transition:background .15s}`,
      `@media (hover:hover){.${OWN_CLS.deleteButton}:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-danger,color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent))}}`,
      `.${OWN_CLS.deleteButton}:disabled{opacity:.5;cursor:default}`,
      `.${OWN_CLS.deleteButton}:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}`,
      `.${OWN_CLS.cardNote}{margin-block:0 8px;margin-inline-start:${DSH_PLUGIN_TOKENS.cardNoteIndent};font-size:${STYLE.hintSize};line-height:${STYLE.lineHeight}}`,
      `.${OWN_CLS.cardNoteError}{color:var(--dsw-alias-state-error-primary)}`,
      `.${OWN_CLS.empty}{margin:0;color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:20px}`,
      `.${OWN_CLS.main}{flex:1;min-width:0;display:grid;gap:2px}`,
      `.${OWN_CLS.name}{font-family:var(--dsw-font-markdown-code-font-family);overflow-wrap:anywhere}`,
      `.${OWN_CLS.log}{margin:0;max-height:240px;overflow:auto;padding:8px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);font-family:var(--dsw-font-markdown-code-font-family);font-size:${STYLE.hintSize};white-space:pre-wrap;overflow-wrap:anywhere}`,
      `.${OWN_CLS.dialog}{display:grid;gap:${STYLE.blockGap};font:var(--dsw-font-xs-13);line-height:${STYLE.lineHeight}}`,
      `.${OWN_CLS.error}{margin:0;color:var(--dsw-alias-state-error-primary);font-size:${STYLE.hintSize}}`,
    ].join('')

    /** A plain external store read through React.useSyncExternalStore. */
    function createStore(initial) {
      let value = initial
      const listeners = new Set()
      return {
        get: () => value,
        set(next) { value = next; for (const listener of [...listeners]) listener() },
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
      }
    }
    const useStore = (store) => React.useSyncExternalStore(store.subscribe, store.get)

    /** One route call: the Host's `{ok, …}`, or `{ok: false, code: request-failed}` when it cannot be read. */
    async function call(path, payload) {
      try {
        const init = payload === undefined ? FISHBALL_API.read : { ...FISHBALL_API.post, body: JSON.stringify(payload) }
        const answer = await (await fetch(new URL(path, document.baseURI).toString(), init)).json()
        if (typeof answer?.ok === 'boolean') return answer
      } catch { /* unreachable or unreadable: the refusal below */ }
      return { ok: false, code: FISHBALL_API.unreadable }
    }

    /** A refusal's words: its own when known, else the code itself. */
    const codeText = (t, code) => (KNOWN_CODES.includes(code) ? t('code.' + code) : t('refused', { code }))

    /**
     * The child's plugins (GET plugins) and the main DSH's bundles (DSH's own listBundles, resolved
     * via `remote.getPluginManager()` or `remote.pluginManager`), read again after a change. One
     * owner for both, shared by the tab, the menu item, the page buttons, and onboarding.
     */
    function createInventory(remote) {
      // `protected`: the bundles the instance owns (the Host's CHILD_OWN_BUNDLES), which get no button.
      const child = createStore({ status: STATE_DOT.ongoing, bundles: [], managed: [], protected: [], code: null })
      // The Host's update status (GET plugins/updates), or null before the first answer; `refused` is the last click's refusal.
      const updates = createStore({ value: null, refused: null })
      const main = createStore([])
      // Shared count of in-flight child plugin mutations (toggle / uninstall / use), mirroring the
      // Host's single exclusive lock so sibling cards disable while any mutation runs.
      const activeOps = createStore(0)
      const readChild = async () => {
        const answer = await call(FISHBALL_API.list)
        child.set(answer.ok ? { status: STATE_DOT.done, bundles: answer.bundles, managed: answer.managed ?? [], protected: answer.protected ?? [], code: null } : { ...child.get(), status: STATE_DOT.error, code: answer.code })
      }
      /** What, in an update status, changes the child's list: a job ending or staged updates being applied. */
      const listSignature = (value) => JSON.stringify([value?.job?.running, value?.job?.items?.map((item) => item.state), value?.staged?.length])
      // Answers are kept in the order their requests were sent: a read sent before a click can
      // arrive after the click's answer, and its older idle status would end the poll while the
      // Host still works, leaving the line on that stale status.
      let sent = 0
      let kept = 0
      /** Send one update request; resolves to its answer, or null when a later request's status was already kept. */
      const inOrder = async (path, payload) => {
        const order = ++sent
        const answer = await call(path, payload)
        // A refusal or failed read carries no status: it neither replaces a status nor is dropped for one.
        if (!answer.ok) return answer
        if (order < kept) return null
        kept = order
        return answer
      }
      /** Keep an update status (a read or an action's answer); a changed signature re-reads the list. */
      const takeUpdates = (answer) => {
        if (answer === null) return
        const previous = updates.get().value
        if (!answer.ok) { updates.set({ ...updates.get(), refused: answer.code }); return }
        updates.set({ value: answer, refused: null })
        if (previous !== null && listSignature(previous) !== listSignature(answer)) void readChild()
      }
      const readUpdates = async () => {
        const answer = await inOrder(FISHBALL_API.updates)
        // A failed read keeps what was shown; only an action's refusal is reported.
        if (answer?.ok) takeUpdates(answer)
      }
      /** Start a check or an update job; the Host answers its status at once. */
      const startUpdates = async (path, payload) => takeUpdates(await inOrder(path, payload))
      const readMain = async () => {
        try {
          const pm = typeof remote?.getPluginManager === 'function' ? remote.getPluginManager() : remote?.pluginManager
          if (typeof pm?.listBundles !== 'function') return
          const answer = await pm.listBundles()
          if (answer?.ok) main.set(answer.value)
        } catch { /* the page buttons then offer only what the child list tells */ }
      }
      const refresh = () => Promise.all([readChild(), readMain(), readUpdates()])
      return { child, main, activeOps, updates, readUpdates, startUpdates, refresh }
    }

    /** The install dialog's request: null, or `{id, spec?}` (a spec runs the check at once). */
    const dialogRequest = createStore(null)
    /** The tab's own check on its first open runs once per page session (the design: check on first open, then on request). */
    let autoChecked = false
    let dialogs = 0
    const openDialog = (spec) => dialogRequest.set({ id: ++dialogs, ...(spec === undefined ? {} : { spec }) })
    const closeDialog = () => dialogRequest.set(null)

    /**
     * Reads `remote.pluginManager` via unchecked `ctx.get('remote.pluginManager')` so Cordis's
     * strict context proxy does not throw `cannot get property "remote.pluginManager" without inject`.
     */
    function resolvePluginManager(ctx, fallbackRemote) {
      const viaGet = typeof ctx?.get === 'function' ? ctx.get(FEATURE.remotePluginManager) : undefined
      if (viaGet !== undefined) return viaGet
      try { return fallbackRemote?.pluginManager } catch { return undefined }
    }

    /**
     * One shared child-plugin inventory per loaded page, so the Plugins → Fishball tab and the
     * first-run onboarding wizard stay in sync when a plugin is installed through the shared dialog.
     * The underlying `remote` / `pluginManager` resolvers update on reload/HMR, preferring the
     * primary `fishballPlugin` resolver over the secondary onboarding caller's resolver so
     * disposing onboarding never decouples `fishballPlugin`.
     */
    let sharedInventory
    let currentRemote
    let primaryGetPluginManager
    let secondaryGetPluginManager
    function getInventory(remote, getPluginManager, isPrimary = false) {
      currentRemote = remote
      if (typeof getPluginManager === 'function') {
        if (isPrimary) primaryGetPluginManager = getPluginManager
        else secondaryGetPluginManager = getPluginManager
      }
      sharedInventory ??= createInventory({
        getPluginManager: () => {
          const resolved = primaryGetPluginManager?.() ?? secondaryGetPluginManager?.()
          if (resolved !== undefined) return resolved
          try { return currentRemote?.pluginManager } catch { return undefined }
        },
      })
      return sharedInventory
    }

    function makeComponents({ t, statusT, shared, CLS, inventory, listen }) {
      const useChild = () => useStore(inventory.child)
      const useMain = () => useStore(inventory.main)
      const useUpdates = () => useStore(inventory.updates)
      /** Whether a version check or update job runs on the Host (it holds the package operation slot then). */
      const updatesMoving = (value) => value?.checking === true || value?.job?.running === true
      /**
       * Other package changes wait: verified updates await the owner's Restart (instance on), or a
       * failed update left unverified files. The Host refuses them then.
       */
      const restartPending = (value) => ((value?.staged?.length ?? 0) > 0 && value?.applies === UPDATES.applies.restart) || (value?.recovery ?? null) !== null
      /** A package operation runs on the Host: a change from this page, or a version check or update job. */
      const useOperating = () => {
        const { value } = useUpdates()
        return useStore(inventory.activeOps) > 0 || updatesMoving(value)
      }
      /**
       * Install, switch and uninstall wait while an operation runs, and while staged updates await
       * the owner's Restart (the Host refuses them then: each would restart Fishball itself). An
       * update is not such a change, so the Update buttons follow useOperating alone.
       */
      const useTabBusy = () => {
        // Both hooks run on every render (React's hook order); only their results are combined.
        const operating = useOperating()
        const { value } = useUpdates()
        return operating || restartPending(value)
      }
      /** The child's bundle named `name`, or undefined. */
      const childBundle = (child, name) => child.bundles.find((bundle) => bundle.name === name)

      /** One plugin mutation (Uninstall, Use, or Toggle) with its busy state and outcome line. */
      function useAction() {
        const [view, setView] = React.useState({ busy: false })
        const mounted = React.useRef(true)
        React.useEffect(() => {
          mounted.current = true
          return () => { mounted.current = false }
        }, [])
        const run = async (path, payload, labelName) => {
          inventory.activeOps.set(inventory.activeOps.get() + 1)
          if (mounted.current) setView({ busy: true })
          let answer
          try {
            answer = await call(path, payload)
          } finally {
            inventory.activeOps.set(Math.max(0, inventory.activeOps.get() - 1))
          }
          if (mounted.current) {
            const done = answer.applied === APPLIED_NEXT_START ? 'changedNextStart' : 'changed'
            setView({ busy: false, message: answer.ok ? t(done, { name: labelName }) : codeText(t, answer.code), error: !answer.ok })
          }
          void inventory.refresh()
        }
        const message = view.message ? h('span', { className: view.error ? OWN_CLS.error : CLS.hint, role: view.error ? 'alert' : 'status' }, view.message) : null
        return { busy: view.busy, run, message, rawMessage: view.message, isError: Boolean(view.error) }
      }

      /** Uninstall from Fishball, confirmed first in DSH's dialog, as DSH's own Uninstall is. */
      function UninstallButton({ name, label, iconOnly = false, disabled = false, onFeedback }) {
        const [confirming, setConfirming] = React.useState(false)
        const action = useAction()
        React.useEffect(() => {
          if (onFeedback && action.rawMessage) onFeedback({ text: action.rawMessage, error: action.isError })
        }, [action.rawMessage, action.isError, onFeedback])
        const off = disabled || action.busy
        return h(React.Fragment, null,
          onFeedback ? null : action.message,
          iconOnly
            ? h('button', {
              type: 'button',
              className: OWN_CLS.deleteButton,
              disabled: off,
              'aria-busy': action.busy,
              'aria-label': action.busy ? t('uninstalling') : label,
              title: label,
              'data-fishball-uninstall': name,
              onClick: () => setConfirming(true),
            }, action.busy ? h(StateDot, { state: STATE_DOT.ongoing, size: ICON_PX.spinner }) : h(IconTrashOutlineRegular, { size: ICON_PX.trash }))
            : h(Button, { type: 'button', size: 'sm', variant: 'outline', disabled: off, 'aria-busy': action.busy, 'data-fishball-uninstall': name, onClick: () => setConfirming(true) },
              action.busy ? t('uninstalling') : label),
          h(Modal, {
            open: confirming, onClose: () => setConfirming(false), title: t('confirmUninstallTitle', { name }), closeLabel: t('close'),
            description: t('confirmUninstallDescription'),
            footer: h(React.Fragment, null,
              h(Button, { type: 'button', variant: 'outline', onClick: () => setConfirming(false) }, t('cancel')),
              h(Button, { type: 'button', variant: 'primary', onClick: () => { setConfirming(false); void action.run(FISHBALL_API.uninstall, { name }, name) } }, t('uninstall'))),
          }))
      }

      function InstallButton() {
        const busy = useTabBusy()
        return h(Button, { type: 'button', size: 'sm', variant: 'primary', disabled: busy, icon: h(IconPlusOutlineRegular, { size: ICON_PX.button }), 'data-fishball-install-open': true, onClick: () => openDialog() }, t('installForFishball'))
      }

      /**
       * A plugin's artwork as DSH's PackageArtwork draws it on Installed: the icon DSH read from the
       * package (a data: URL, so the page fetches nothing) in an <img>, which keeps the image out of
       * the page DOM; no icon, or one that fails to decode, shows DSH's default plugin artwork.
       */
      function PluginArtwork({ src }) {
        const [failed, setFailed] = React.useState(undefined)
        return typeof src !== 'string' || src === failed
          ? h(PluginArtworkDefault, { size: ICON_PX.card })
          : h('img', { className: OWN_CLS.cardImage, src, width: ICON_PX.card, height: ICON_PX.card, alt: '', 'data-fishball-icon': true, onError: () => setFailed(src) })
      }

      /** The card's head shared by plugin and managed cards: artwork, title with tags, description, and the end controls. */
      function CardHead({ bundle, tags, end }) {
        return h('div', { className: OWN_CLS.cardHead },
          h('span', { className: OWN_CLS.cardIcon, 'aria-hidden': true }, h(PluginArtwork, { key: bundle.icon, src: bundle.icon })),
          h('div', { className: OWN_CLS.cardMain },
            h('div', { className: OWN_CLS.titleRow },
              h('span', { className: OWN_CLS.cardTitle }, bundle.name),
              bundle.version ? h(Tag, { tone: TONE.version }, bundle.version) : null,
              ...tags.filter(Boolean).map((text) => h(Tag, { key: text, tone: TONE.version }, text))),
            bundle.description ? h('p', { className: OWN_CLS.cardDesc }, bundle.description) : null),
          end === null ? null : h('div', { className: OWN_CLS.cardEnd }, end))
      }

      /** A source the card names in a Tag (a registry copy needs none). */
      const sourceTag = (source) => (SOURCE_TAGGED.includes(source) ? t('source.' + source) : null)

      /** A running item's phase, in words. */
      const phaseText = (item) => t('phase.' + (item.phase ?? UPDATES.firstPhase))

      /** What an update did to this card's package, in a Tag: the job's item state, else a staged update. */
      function updateTag(name, value) {
        const item = value?.job?.items?.find((entry) => entry.name === name)
        if (item?.state === UPDATES.item.running) return phaseText(item)
        if (item?.state === UPDATES.item.failed) {
          if (item.recovery === UPDATES.recovery.required) return t('state.repair')
          return t(item.restored === undefined ? 'state.notUpdated' : 'state.rolledBack')
        }
        if (item?.state === UPDATES.item.notAttempted) return t('state.notAttempted')
        if (value?.staged?.some((entry) => entry.name === name)) return t(value.applies === UPDATES.applies.nextStart ? 'state.nextStart' : 'state.staged')
        return null
      }

      /** The target of an exact update this card offers, or undefined: a held check with a recommendation, nothing running. */
      function offeredTarget(name, value) {
        const check = value?.rows?.[name]
        if (!value?.available || check?.status !== UPDATES.check.update || updatesMoving(value) || value.recovery !== null) return undefined
        return check.target
      }

      /** One DSH-style plugin card in the Fishball tab: icon, title + version, description, Update, Switch, Uninstall. */
      function PluginCard({ bundle }) {
        const toggleAction = useAction()
        const tabBusy = useTabBusy()
        const operating = useOperating()
        const { value } = useUpdates()
        const target = offeredTarget(bundle.name, value)
        const [uninstallNote, setUninstallNote] = React.useState(null)
        const handleToggle = (nextEnabled) => {
          if (tabBusy) return
          setUninstallNote(null)
          void toggleAction.run(FISHBALL_API.toggle, { name: bundle.name, enabled: nextEnabled }, bundle.name)
        }
        const note = uninstallNote ?? (toggleAction.rawMessage ? { text: toggleAction.rawMessage, error: toggleAction.isError } : null)
        return h('li', { className: OWN_CLS.card, 'data-fishball-plugin': bundle.name },
          h(CardHead, {
            bundle,
            tags: [sourceTag(bundle.source), updateTag(bundle.name, value)],
            end: h(React.Fragment, null,
              target === undefined ? null : h(Button, {
                type: 'button', size: 'sm', variant: 'outline', disabled: operating || toggleAction.busy,
                'aria-label': t('updates.toLabel', { name: bundle.name, version: target }), 'data-fishball-update': bundle.name,
                onClick: () => void inventory.startUpdates(FISHBALL_API.update, { names: [bundle.name] }),
              }, t('updates.to', { version: target })),
              // Wrapper carries the data attribute for DSH's Switch (which does not spread rest props),
              // while Switch also receives `data-fishball-toggle` for direct control hooks.
              h('span', { className: OWN_CLS.bundleToggle, 'data-fishball-toggle-wrap': bundle.name },
                toggleAction.busy ? h(StateDot, { state: STATE_DOT.ongoing, size: ICON_PX.spinner }) : null,
                h(Switch, {
                  checked: Boolean(bundle.enabled),
                  disabled: tabBusy || toggleAction.busy,
                  label: t('togglePlugin', { name: bundle.name }),
                  'data-fishball-toggle': bundle.name,
                  onChange: handleToggle,
                })),
              h(UninstallButton, {
                name: bundle.name,
                label: t('uninstall'),
                iconOnly: true,
                disabled: tabBusy || toggleAction.busy,
                onFeedback: setUninstallNote,
              })),
          }),
          note ? h('p', { className: [OWN_CLS.cardNote, note.error ? OWN_CLS.cardNoteError : CLS.hint].join(' '), role: note.error ? 'alert' : 'status' }, note.text) : null)
      }

      /** One of Fishball's own placed bundles: the same card, read-only (the instance places and protects it). */
      function ManagedCard({ bundle }) {
        return h('li', { className: OWN_CLS.card, 'data-fishball-managed': bundle.name },
          h(CardHead, { bundle, tags: [sourceTag(MANAGED_SOURCE[bundle.source] ?? bundle.source), t('managed')], end: null }))
      }

      function ChildList({ child }) {
        if (child.status === STATE_DOT.ongoing) return h('p', { className: OWN_CLS.empty, role: 'status' }, t('loading'))
        if (child.status === STATE_DOT.error && child.bundles.length === 0) return h('p', { className: OWN_CLS.error, role: 'alert' }, codeText(t, child.code))
        const managed = child.managed ?? []
        return h(React.Fragment, null,
          child.bundles.length === 0 ? h('p', { className: OWN_CLS.empty }, t('none')) : null,
          child.bundles.length + managed.length === 0 ? null : h('ul', { className: OWN_CLS.cards },
            ...child.bundles.map((bundle) => h(PluginCard, { key: bundle.name, bundle })),
            ...managed.map((bundle) => h(ManagedCard, { key: bundle.name, bundle }))))
      }

      /** Staged updates as "name version, …". */
      const stagedList = (staged) => staged.map((entry) => t('updates.entry', { name: entry.name, version: entry.to })).join(UPDATES.separator)
      const namesOf = (names) => names.join(UPDATES.separator)

      /**
       * The one plain-text line under the list heading: what a check or update job is doing, how a
       * failed item ended, and what waits for a restart; else what the last check found.
       * @returns {{text: string, error: boolean} | null}
       */
      function updatesLine(value, refused) {
        if (value === null) return null
        if (!value.available) return { text: t('updates.unavailable'), error: false }
        const parts = []
        let error = false
        const items = value.job?.items ?? []
        const active = items.findIndex((item) => item.state === UPDATES.item.running)
        if (value.checking) parts.push(t('updates.checking'))
        else if (value.job?.running && active >= 0) {
          const item = items[active]
          parts.push(t('updates.progress', { index: active + 1, total: items.length, name: item.name, from: item.from, to: item.to, phase: phaseText(item) }))
          if (items.some((other) => other.state === UPDATES.item.staged)) parts.push(t('updates.earlierStaged'))
        } else {
          const failed = items.find((item) => item.state === UPDATES.item.failed)
          if (failed !== undefined) {
            error = true
            if (failed.recovery === UPDATES.recovery.required) parts.push(t('updates.recovery', { name: failed.name }))
            else parts.push(t('updates.failed', { name: failed.name, reason: [codeText(t, failed.code), failed.restored === undefined ? '' : t('updates.rolledBack', { version: failed.restored })].filter(Boolean).join(' ') }))
            const skipped = items.filter((item) => item.state === UPDATES.item.notAttempted).map((item) => item.name)
            if (skipped.length > 0) parts.push(t('updates.notAttempted', { names: namesOf(skipped) }))
          } else if (value.staged.length === 0 && value.checkedAt !== null) {
            const rows = Object.entries(value.rows)
            const named = (status) => rows.filter(([, check]) => check.status === status).map(([name]) => name)
            const count = named(UPDATES.check.update).length
            const unsure = named(UPDATES.check.unsure)
            const failed = named(UPDATES.check.failed)
            if (rows.length === 0) parts.push(t('updates.none'))
            else if (count > 0) parts.push(count === 1 ? t('updates.availableOne') : t('updates.available', { count }))
            else if (failed.length + unsure.length === 0) parts.push(t('updates.current'))
            if (unsure.length > 0) parts.push(t('updates.unsure', { names: namesOf(unsure) }))
            if (failed.length > 0) parts.push(t('updates.checkFailed', { names: namesOf(failed) }))
          }
        }
        if (value.staged.length > 0 && !value.checking && !value.job?.running) {
          parts.push(t(value.applies === UPDATES.applies.nextStart ? 'updates.nextStart' : 'updates.restart', { list: stagedList(value.staged) }))
        }
        if (refused !== null) { parts.push(codeText(t, refused)); error = true }
        return parts.length === 0 ? null : { text: parts.join(' '), error }
      }

      /**
       * Check for updates and Update all beside the list heading, and the update line below it.
       * The first open in a page session checks once by itself; while a check or job runs, the
       * status is read again every UPDATES.pollMs.
       */
      function UpdateTools() {
        const { value } = useUpdates()
        const operating = useOperating()
        const moving = updatesMoving(value)
        React.useEffect(() => {
          // Counts as done only once the Host accepted it (a busy Host leaves it for a later render).
          if (value?.available === true && value.checkedAt === null && !moving && !operating && !autoChecked) {
            void inventory.startUpdates(FISHBALL_API.check, {}).then(() => { if (inventory.updates.get().refused === null) autoChecked = true })
          }
        }, [value?.available, value?.checkedAt, moving, operating])
        // Read again only while the Host works (a check or a job); staged updates wait without polling.
        // Not paused while the document is hidden (unlike the instance status poll): this poll ends
        // itself once a read reports the work done, and a skipped read left "Checking for updates…"
        // on a background tab until the page was left. The browser throttles hidden timers anyway.
        React.useEffect(() => {
          if (!moving) return undefined
          const timer = setInterval(() => void inventory.readUpdates(), UPDATES.pollMs)
          return () => clearInterval(timer)
        }, [moving])
        const eligible = Object.entries(value?.rows ?? {}).filter(([, check]) => check.status === UPDATES.check.update).map(([name]) => name)
        const blocked = !value?.available || operating
        // Under recovery, Check is the way out: the Host first restores the files, then verifies them.
        return h('div', { className: OWN_CLS.groupTools },
          h(Button, { type: 'button', size: 'sm', variant: 'outline', disabled: blocked, 'aria-busy': value?.checking === true, 'data-fishball-check': true, onClick: () => void inventory.startUpdates(FISHBALL_API.check, {}) }, t('updates.check')),
          h(Button, { type: 'button', size: 'sm', variant: 'outline', disabled: blocked || value?.recovery !== null || eligible.length === 0, 'data-fishball-update-all': true, onClick: () => void inventory.startUpdates(FISHBALL_API.update, { names: eligible }) }, t('updates.all')))
      }

      function UpdatesLine() {
        const { value, refused } = useUpdates()
        const line = updatesLine(value, refused)
        // Always mounted, so a screen reader hears each change politely (not each poll: same text, no announcement).
        return h('p', {
          className: [OWN_CLS.updatesLine, line?.error ? OWN_CLS.updatesLineError : ''].filter(Boolean).join(' '),
          role: 'status', 'aria-live': 'polite', 'data-fishball-updates-line': true,
        }, line?.text ?? '')
      }

      /**
       * The settings page's Restart (client.status.js), beside Install for Fishball (the user,
       * 2026-11-20: "so after user installed something, they can restart fishball easily"). It
       * reads the instance's status itself while the tab is open: Restart's visibility and its
       * disabled states follow that status, exactly as on the settings page.
       */
      function RestartButton() {
        const [status, setStatus] = shared.useInstanceStatus()
        // A start that settled has loaded (or tried) the staged updates; the Host has released them,
        // and nothing else tells the tab, so read the update status again then.
        const settled = status?.state !== undefined && !UPDATES.moving.includes(status.state)
        React.useEffect(() => { if (settled) void inventory.readUpdates() }, [settled, status?.state])
        return h(shared.RestartAction, { t: statusT, status, setStatus })
      }

      /** The Fishball tab (`plugins.tab`). Matches DSH's Plugins page layout and card style. */
      function FishballTab() {
        const child = useChild()
        React.useEffect(() => { void inventory.refresh() }, [])
        return h('div', { className: OWN_CLS.tab, 'data-fishball-tab': true },
          h('div', { className: OWN_CLS.head },
            h('p', { className: OWN_CLS.intro }, t('intro')),
            h('div', { className: OWN_CLS.toolbar }, h(RestartButton), h(InstallButton))),
          h('section', { className: OWN_CLS.group },
            h('div', { className: OWN_CLS.groupHead }, h('h3', { className: OWN_CLS.groupTitle }, t('installed')), child.status === STATE_DOT.done ? h(UpdateTools) : null),
            h(UpdatesLine),
            h(ChildList, { child })))
      }

      /** "Install for Fishball" in DSH's Add plugin menu, laid out like DSH's own items. */
      function AddMenuItem({ onDismiss }) {
        // The Host would refuse the install while updates wait for a restart or files are unverified.
        const busy = useTabBusy()
        return h(MenuItemButton, { icon: h(IconDownloadOutlineRegular, { size: ICON_PX.button }), disabled: busy, onSelect: () => { onDismiss?.(); openDialog() } },
          h('span', { className: OWN_CLS.main }, h('span', null, t('installForFishball')), h('span', { className: CLS.hint }, t('installForFishballDescription'))))
      }

      /** The button on a main-DSH bundle page (`plugins.detail.actions`), or nothing. */
      function DetailAction({ subject }) {
        const child = useChild()
        const main = useMain()
        const action = useAction()
        const tabBusy = useTabBusy()
        React.useEffect(() => { void inventory.refresh() }, [])
        const name = subject?.kind === FEATURE.bundleSubject ? subject.pkg?.name : undefined
        if (name === undefined || child.protected.includes(name) || child.status !== STATE_DOT.done) return null
        if (childBundle(child, name) !== undefined) return h(UninstallButton, { name, label: t('uninstallFromFishball'), disabled: tabBusy })
        const bundle = main.find((entry) => entry.name === name)
        if (bundle === undefined) return null
        if ((bundle.official || bundle.optional) && bundle.availability === BUNDLE.shipped) {
          return h(React.Fragment, null, action.message,
            h(Button, { type: 'button', size: 'sm', variant: 'outline', disabled: action.busy || tabBusy, 'aria-busy': action.busy, 'data-fishball-use': name, onClick: () => void action.run(FISHBALL_API.use, { name }, name) },
              action.busy ? t('working') : t('useInFishball')))
        }
        // BundleInfo.source is always absolute for a local copy: DSH's dependencySpec resolves a
        // recorded `file:`/`link:` path against the main profile (`~` expanded), so it installs from anywhere.
        if (typeof bundle.source === 'string') return h(Button, { type: 'button', size: 'sm', variant: 'outline', disabled: tabBusy, 'data-fishball-install-to': name, onClick: () => openDialog(bundle.source) }, t('installToFishball'))
        return null
      }

      /** Where a checked package comes from, in words (DSH's inspection: registry, folder, Git or tarball host). */
      const sourceOf = (inspection, spec) => (inspection.kind === INSPECT.registry ? inspection.registry ?? t('dialog.defaultRegistry') : inspection.host ?? spec)

      /** One install, following DSH's dialog screens; DSH's process behind it, for the child profile. */
      function InstallFlow({ initialSpec }) {
        const id = React.useId()
        const [step, setStep] = React.useState(STEP.edit)
        const [spec, setSpec] = React.useState(initialSpec ?? '')
        const [problem, setProblem] = React.useState(null)
        const [inspection, setInspection] = React.useState(null)
        const [progress, setProgress] = React.useState({ phase: null, attempt: null, output: '' })
        const [outcome, setOutcome] = React.useState(null)
        const [note, setNote] = React.useState(null)
        /**
         * A cancel asked and not yet answered. DSH's cancelInstall answers only once the run has
         * stopped and the files are back; a registry that never responds can hold that for its
         * lookup bound (about 100 s measured), so the screen says "Cancelling…" from the click and
         * the button cannot ask twice. DSH's own install event may not arrive before then.
         */
        const [cancelling, setCancelling] = React.useState(false)
        const requestId = React.useRef(null)
        const installing = step === STEP.installing
        React.useEffect(() => {
          if (!installing) return undefined
          const own = (event) => event?.requestId === requestId.current
          const offState = listen(HOST_EVENT.state, (event) => { if (own(event)) setProgress((previous) => ({ ...previous, phase: event.phase, attempt: event.attempt ?? previous.attempt })) })
          const offLog = listen(HOST_EVENT.log, (event) => {
            if (own(event) && event.text) setProgress((previous) => ({ ...previous, output: (previous.output + event.text).split(LOG.separator).slice(-LOG.lines).join(LOG.separator) }))
          })
          return () => { offState(); offLog() }
        }, [installing])
        const cancel = async () => {
          if (requestId.current === null || cancelling) return
          setCancelling(true)
          const answer = await call(FISHBALL_API.cancel, { requestId: requestId.current })
          setCancelling(false)
          if (answer.outcome === CANCEL_TOO_LATE) setNote('dialog.cancelTooLate')
        }
        // Closing while it runs asks the install to stop, as DSH's own dialog does.
        const close = () => { if (installing) void cancel(); closeDialog() }
        const refuse = (text) => { setProblem(text); setStep(STEP.edit) }
        const check = async () => {
          const trimmed = spec.trim()
          if (trimmed === '') return
          setProblem(null)
          setStep(STEP.checking)
          const answer = await call(FISHBALL_API.inspect, { spec: trimmed })
          if (!answer.ok) return refuse(codeText(t, answer.code))
          const read = answer.inspection
          if (read.status !== INSPECT.accepted) return refuse([t('problem.' + (KNOWN_PROBLEMS.includes(read.problem) ? read.problem : 'unknown')), read.reason].filter(Boolean).join(' '))
          if (read.bundle === false) return refuse(t('problem.not-a-bundle'))
          setInspection(read)
          setStep(STEP.confirm)
        }
        React.useEffect(() => { if (initialSpec) void check() }, [])
        const install = async (approvedBuilds) => {
          requestId.current = crypto.randomUUID()
          setProgress({ phase: null, attempt: null, output: '' })
          setNote(null)
          setStep(STEP.installing)
          const answer = await call(FISHBALL_API.install, { spec: spec.trim(), requestId: requestId.current, ...(approvedBuilds === undefined ? {} : { approvedBuilds }) })
          setOutcome(answer)
          setStep(answer.ok ? STEP.done : STEP.failed)
          void inventory.refresh()
        }
        const button = (variant, key, onClick, label, disabled) => h(Button, { key, type: 'button', variant, disabled, onClick }, label)
        const log = progress.output !== '' ? h('pre', { key: 'log', className: OWN_CLS.log, 'aria-label': t('dialog.output') }, progress.output) : null
        const screens = {
          [STEP.edit]: () => ({
            body: [
              h('p', { key: 'hint', className: CLS.hint }, t('dialog.hint')),
              h('label', { key: 'label', htmlFor: id }, t('dialog.label')),
              h(Input, {
                key: 'field', id, value: spec, placeholder: t('dialog.placeholder'), 'data-modal-autofocus': true, 'aria-invalid': problem !== null || undefined,
                onChange: (event) => { setSpec(event.target.value); setProblem(null) },
                // Enter checks, except while an input method is composing (as DSH's field does).
                onKeyDown: (event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) void check() },
              }),
              problem ? h('p', { key: 'problem', role: 'alert', className: OWN_CLS.error }, problem) : null,
              h('p', { key: 'trust', className: CLS.hint }, t('dialog.trust')),
            ],
            footer: [button('outline', 'cancel', close, t('cancel')), button('primary', 'check', () => void check(), t('dialog.check'), spec.trim() === '')],
          }),
          [STEP.checking]: () => ({
            body: [h('p', { key: 'checking', role: 'status', className: CLS.statusRow }, h(StateDot, { state: STATE_DOT.ongoing }), t('dialog.checking'))],
            footer: [button('outline', 'cancel', close, t('cancel'))],
          }),
          [STEP.confirm]: () => ({
            body: [
              h('p', { key: 'name', className: CLS.statusRow }, h('strong', { className: OWN_CLS.name }, inspection.name ?? spec.trim()), inspection.version ? h(Tag, { tone: TONE.version }, inspection.version) : null),
              inspection.description ? h('p', { key: 'description' }, inspection.description) : null,
              h('p', { key: 'source', className: CLS.hint }, t('dialog.source', { source: sourceOf(inspection, spec.trim()) })),
              h('p', { key: 'trust', className: CLS.hint }, t('dialog.trust')),
            ],
            footer: [button('outline', 'back', () => setStep(STEP.edit), t('back')), button('primary', 'install', () => void install(), t('dialog.confirm'))],
          }),
          [STEP.installing]: () => ({
            body: [
              h('p', { key: 'phase', role: 'status', className: CLS.statusRow }, h(StateDot, { state: STATE_DOT.ongoing }),
                t('dialog.phase.' + (cancelling ? PHASE.cancelling : progress.phase ?? PHASE.waiting)),
                progress.phase === PHASE.installing && progress.attempt?.total > 1 ? ' ' + t('dialog.attempt', { index: progress.attempt.index, total: progress.attempt.total }) : ''),
              log,
              note ? h('p', { key: 'note', role: 'status', className: CLS.hint }, t(note)) : null,
            ],
            footer: [button('outline', 'cancel', () => void cancel(), t('dialog.cancelInstall'), cancelling)],
          }),
          [STEP.done]: () => ({
            body: outcome.applied === APPLIED_NEXT_START
              ? [
                h('p', { key: 'done', role: 'status', className: CLS.statusRow }, h(StateDot, { state: STATE_DOT.done }), t('dialog.doneNextStart', { name: outcome.name, version: outcome.version ?? '' })),
                h('p', { key: 'next', className: CLS.hint }, t('nextStart')),
              ]
              : [h('p', { key: 'done', role: 'status', className: CLS.statusRow }, h(StateDot, { state: STATE_DOT.done }), t('dialog.done', { name: outcome.name, version: outcome.version ?? '' }))],
            footer: [button('primary', 'close', close, t('close'))],
          }),
          [STEP.failed]: () => ({
            body: [
              h('p', { key: 'failed', role: 'alert', className: CLS.statusRow }, h(StateDot, { state: STATE_DOT.error }), t('dialog.failed'), ' ', codeText(t, outcome.code)),
              outcome.code === BUILD_BLOCKED ? h('p', { key: 'scripts', className: CLS.hint }, t('dialog.pendingScripts'), ' ', (outcome.pendingBuilds ?? []).join(', ')) : null,
              log,
            ],
            footer: [
              button('outline', 'back', () => setStep(STEP.edit), t('back')),
              outcome.code === BUILD_BLOCKED
                ? button('primary', 'scripts', () => void install(outcome.pendingBuilds), t('dialog.allowScripts'))
                : button('primary', 'retry', () => void install(), t('dialog.retry')),
            ],
          }),
        }
        const screen = screens[step]()
        return h(Modal, { open: true, onClose: close, closeLabel: t('close'), title: t('dialog.title'), footer: h(React.Fragment, null, ...screen.footer) },
          h('div', { className: OWN_CLS.dialog, 'data-fishball-install': step }, ...screen.body))
      }

      /** The dialog while one is open; a new request starts a fresh flow. */
      function InstallDialog() {
        const request = useStore(dialogRequest)
        return request === null ? null : h(InstallFlow, { key: request.id, initialSpec: request.spec })
      }

      return { FishballTab, AddMenuItem, DetailAction, InstallDialog }
    }

    /**
     * The feature as a client plugin of the instance's row (client.js starts it).
     * @param layout - client.status.js's `layout`: the line's classes and tokens, reused here.
     * @param shared - client.status.js's `shared`: its style-sheet mount, and the status poll,
     *   Restart and their locale namespace for the tab's Restart.
     */
    module.exports.fishballPlugin = (shared, layout) => ({
      name: FEATURE.name,
      inject: ['slots', 'locale', 'remote'],
      apply(ctx) {
        const t = ctx.locale.bind(FEATURE.ns)
        // Restart's words are the status line's, under its namespace; the settings page's plugin
        // (client.models.js), started beside this one by client.js, registers that dictionary.
        const statusT = ctx.locale.bind(shared.locale)
        ctx.effect(() => ctx.locale.register(FEATURE.ns, { en, zh }), FEATURE.name + ': dictionaries')
        ctx.effect(() => shared.mountStyle(FEATURE.name, ownCss(layout.style)), FEATURE.name + ': styles')
        const CLS = layout.classes
        const listen = (name, listener) => ctx.remote.$on(name, listener)
        const inventory = getInventory(ctx.remote, () => resolvePluginManager(ctx, ctx.remote), true)
        // DSH's Plugins page reads its list again on these; so do the Fishball lists.
        ctx.effect(() => {
          const offs = [listen(HOST_EVENT.changed, () => void inventory.refresh()), ctx.on(HOST_EVENT.reset, () => void inventory.refresh())]
          return () => { for (const off of offs) off() }
        }, FEATURE.name + ': refresh')
        const parts = makeComponents({ t, statusT, shared, CLS, inventory, listen })
        const S = FEATURE.slot
        ctx.effect(() => ctx.slots.inject(S.tab, () => ctx.slots.register({ name: S.tab, id: FEATURE.id.tab, label: () => t('tab'), locale: FEATURE.ns }, parts.FishballTab)), FEATURE.name + ': tab')
        ctx.effect(() => ctx.slots.inject(S.addActions, () => ctx.slots.register({ name: S.addActions, id: FEATURE.id.addAction, locale: FEATURE.ns }, parts.AddMenuItem)), FEATURE.name + ': add menu item')
        ctx.effect(() => ctx.slots.inject(S.detailActions, () => ctx.slots.register({ name: S.detailActions, id: FEATURE.id.detailAction, locale: FEATURE.ns }, parts.DetailAction)), FEATURE.name + ': page action')
        // The dialog lives in the shell overlay, so it outlives the menu and the page that opened it.
        ctx.effect(() => ctx.slots.inject(S.overlay, () => ctx.slots.register({ name: S.overlay, id: FEATURE.id.dialog, locale: FEATURE.ns }, parts.InstallDialog)), FEATURE.name + ': install dialog')
      },
    })
    /** Shared helpers for `client.onboarding.js`: avoids duplicating the inventory and install dialog. */
    module.exports.fishballKit = Object.freeze({
      openDialog,
      getInventory,
      resolvePluginManager,
      useStore,
      link: LINK,
    })
    return module.exports
  },
})
