// Generated from dsh-fishball-instance/packages/dsh-instance/client.fishball-settings.js; run node scripts/client-stamps.mjs.
/** Profile-local Settings shell. Generated sibling in fishball-core; no runtime package imports. */
window.__ModuleLoader__.load({
  id: 'fishball-core',
  chunk: 'client.fishball-settings.js',
  factory(require) {
    const React = require('react')
    const { Button, IconRightUpOutlineRegular } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement
    const PAGE = Object.freeze({
      id: 'fishball', section: 'settings.section', editors: 'fishball.settings.editor',
      locale: 'fishball-settings', order: 25, scope: 'root', kind: 'list',
      bundleChanged: 'plugin-manager/changed', reset: 'connection/reset',
      navigation: 'pluginNavigation', remoteManager: 'remote.pluginManager', remote: 'remote',
      missing: 'missing', bundleConfigSlot: 'plugins.bundle.config',
      link: Object.freeze({ type: 'button', size: 'sm', variant: 'outline' }), iconSize: 14,
      pageStyle: Object.freeze({ display: 'grid', gap: '16px', minWidth: 0 }),
      headStyle: Object.freeze({ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }),
      titleStyle: Object.freeze({ margin: 0, font: 'var(--dsw-font-l-strong-20, 500 20px/28px sans-serif)' }),
    })
    const words = { en: { title: 'Fishball', details: 'Plugin details' }, zh: { title: 'Fishball', details: '插件详情' } }

    function sectionPlugin({ namespace, editors, bundles, extraEditors = [], hostedNamespace, bundledDetails }) {
      return {
        name: PAGE.locale,
        inject: ['slots', 'locale', 'configForms'],
        apply(ctx) {
          const t = ctx.locale.bind(PAGE.locale)
          ctx.effect(() => ctx.locale.register(PAGE.locale, words), PAGE.locale)

          const directory = ctx.configForms.describe()
          const subscribe = (listener) => directory.subscribe(listener)
          const snapshot = () => directory.getSnapshot()
          function Settings({ close, renderSlot }) {
            const hosted = React.useSyncExternalStore(subscribe, snapshot).view?.namespaces.some(({ ns }) => ns === hostedNamespace)
            const visibleEditors = hosted ? editors : [...editors, ...extraEditors]
            const [bundle, setBundle] = React.useState(undefined)
            React.useSyncExternalStore((listener) => ctx.locale.subscribe(listener), () => ctx.locale.getSnapshot())
            React.useEffect(() => {
              let mounted = true
              const activation = ctx.inject([PAGE.navigation, PAGE.remoteManager, PAGE.remote], (scope) => scope.effect(() => {
                let generation = 0
                const refresh = async () => {
                  const requested = ++generation
                  let bundle
                  try {
                    const result = await scope.remote.pluginManager.listBundles()
                    if (result.ok) bundle = bundles.find((name) =>
                      (name !== bundledDetails || ctx.slots.entries(PAGE.bundleConfigSlot).some(({ options }) => options?.key === name))
                      && result.value.some((item) => item.name === name && item.installed && item.availability !== PAGE.missing
                        && (name !== bundledDetails || item.enabled)))
                  } catch { /* Details is optional when the inventory is inaccessible. */ }
                  if (mounted && requested === generation) setBundle(bundle)
                }
                const offChanged = scope.remote.$on(PAGE.bundleChanged, refresh)
                const offReset = scope.on(PAGE.reset, refresh)
                const offConfig = bundledDetails && ctx.slots.subscribe(PAGE.bundleConfigSlot, refresh)
                void refresh()
                return () => {
                  generation++
                  offChanged()
                  offReset()
                  offConfig?.()
                  if (mounted) setBundle(undefined)
                }
              }, PAGE.locale))
              return () => { mounted = false; void activation.dispose() }
            }, [])
            const open = () => {
              const navigation = ctx.get(PAGE.navigation)
              if (!navigation || !bundle) return
              navigation.openBundle(bundle)
              close()
            }
            return h('div', { style: PAGE.pageStyle, 'data-fishball-settings': namespace },
              h('header', { style: PAGE.headStyle },
                h('h2', { style: PAGE.titleStyle }, t('title')),
                bundle ? h(Button, { ...PAGE.link, onClick: open }, h(IconRightUpOutlineRegular, { size: PAGE.iconSize }), t('details')) : null),
              ...visibleEditors.map((id) => h(React.Fragment, { key: id }, renderSlot(PAGE.editors, { close }, { only: id }))))
          }

          const register = () => ctx.slots.inject(PAGE.section, () => ctx.slots.register({
            name: PAGE.section, id: PAGE.id, order: PAGE.order, label: () => t('title'), locale: PAGE.locale,
            children: { [PAGE.editors]: { kind: PAGE.kind, scope: PAGE.scope } },
          }, Settings))
          ctx.effect(() => namespace ? ctx.configForms.whileServed([namespace], register) : register(), PAGE.locale)
        },
      }
    }

    return { sectionPlugin }
  },
})
