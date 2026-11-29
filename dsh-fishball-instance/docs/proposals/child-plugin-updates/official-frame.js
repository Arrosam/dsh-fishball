/* DSH 0.2.2-rc.3 header-scroll.ts (MIT; see index.html). This is the released
   responsive measurement lifecycle, transpiled without runtime dependencies. */
(() => {
'use strict'
const PARTS = [
    'title',
    'intro',
    'toolbar',
    'tabs'
];
function createPluginHeaderRef() {
    let dispose;
    return (element)=>{
        dispose?.();
        dispose = element === null ? undefined : attach(element);
    };
}
function attach(bar) {
    const body = bar.parentElement;
    const parts = [];
    let distance = 1;
    let restHeight = 0;
    let compactHeight = 0;
    let disposed = false;
    const scroll = ()=>{
        const offset = Math.max(0, body.scrollTop);
        bar.toggleAttribute('data-compact', offset >= distance);
        bar.toggleAttribute('data-scrolled', offset > 0);
        for (const part of parts){
            const progress = Math.min(1, offset / part.distance);
            part.element.style.translate = `${(part.to.x - part.from.x) * progress}px ${(part.to.y - part.from.y) * progress}px`;
            part.element.style.width = `${part.from.width + (part.to.width - part.from.width) * progress}px`;
            if (part.clipStart !== undefined && part.clipEnd !== undefined) {
                const clip = Math.max(0, Math.min(1, (offset - part.clipStart) / (part.clipEnd - part.clipStart)));
                part.element.style.clipPath = `inset(${clip * 100}% 0 0)`;
            } else {
                part.element.style.removeProperty('clip-path');
            }
            if (part.element.dataset.pluginHeaderPart === 'intro') {
                part.element.inert = offset >= (part.clipEnd ?? part.distance);
            }
        }
        bar.style.setProperty('--plugin-header-paint-height', `${Math.max(compactHeight, restHeight - offset)}px`);
    };
    const measure = ()=>{
        if (disposed) return;
        body.style.setProperty('--plugin-page-scrollbar-width', `${body.offsetWidth - body.clientWidth}px`);
        const clone = bar.cloneNode(true);
        clone.removeAttribute('data-natural');
        clone.removeAttribute('data-compact');
        clone.removeAttribute('data-scrolled');
        clone.setAttribute('data-measuring', '');
        clone.setAttribute('aria-hidden', 'true');
        clone.inert = true;
        clone.style.width = `${bar.getBoundingClientRect().width}px`;
        for (const element of clone.querySelectorAll('[id], [data-plugin-header-part]')){
            element.removeAttribute('id');
            if (element.hasAttribute('data-plugin-header-part')) element.removeAttribute('style');
        }
        body.append(clone);
        const snapshot = ()=>{
            const head = clone.querySelector('header').getBoundingClientRect();
            const boxes = new Map();
            for (const name of PARTS){
                const element = clone.querySelector(`[data-plugin-header-part="${name}"]`);
                if (element === null) continue;
                const box = element.getBoundingClientRect();
                boxes.set(name, {
                    x: box.x - head.x,
                    y: box.y - head.y,
                    width: box.width,
                    height: box.height
                });
            }
            return {
                height: clone.getBoundingClientRect().height,
                boxes
            };
        };
        let resting;
        let compact;
        try {
            resting = snapshot();
            clone.setAttribute('data-compact', '');
            compact = snapshot();
        } finally{
            clone.remove();
        }
        restHeight = resting.height;
        compactHeight = compact.height;
        distance = Math.max(1, restHeight - compactHeight);
        parts.length = 0;
        const hasTabs = resting.boxes.has('tabs');
        const compactTitle = compact.boxes.get('title');
        for (const name of PARTS){
            const from = resting.boxes.get(name);
            if (from === undefined) continue;
            const element = bar.querySelector(`[data-plugin-header-part="${name}"]`);
            let to = compact.boxes.get(name);
            let clipStart;
            let clipEnd;
            if (name === 'intro' || name === 'title' && hasTabs) {
                to = {
                    ...from,
                    y: -from.height
                };
                if (name === 'intro' && !hasTabs) {
                    clipStart = Math.max(0, from.y - compactTitle.y - compactTitle.height);
                    clipEnd = clipStart + from.height;
                    to.y = from.y - clipEnd;
                }
            }
            const travel = Math.max(1, Math.abs(to.y - from.y));
            distance = Math.max(distance, travel);
            element.style.setProperty('--plugin-part-x', `${from.x}px`);
            element.style.setProperty('--plugin-part-y', `${from.y}px`);
            element.style.setProperty('--plugin-part-width', `${from.width}px`);
            parts.push({
                element,
                from,
                to,
                distance: travel,
                ...clipStart !== undefined && clipEnd !== undefined ? {
                    clipStart,
                    clipEnd
                } : {}
            });
        }
        bar.style.setProperty('--plugin-header-rest-height', `${restHeight}px`);
        bar.style.setProperty('--plugin-header-compact-height', `${compactHeight}px`);
        bar.style.setProperty('--plugin-header-travel', `${distance}px`);
        body.style.setProperty('--plugin-header-scroll-padding', `${compactHeight + 8}px`);
        bar.setAttribute('data-natural', '');
        scroll();
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(body);
    const mutation = new MutationObserver(measure);
    mutation.observe(bar.querySelector('header'), {
        childList: true,
        characterData: true,
        subtree: true,
        attributes: true,
        attributeFilter: [
            'hidden'
        ]
    });
    body.addEventListener('scroll', scroll, {
        passive: true
    });
    document.fonts.addEventListener('loadingdone', measure);
    return ()=>{
        disposed = true;
        resize.disconnect();
        mutation.disconnect();
        body.removeEventListener('scroll', scroll);
        document.fonts.removeEventListener('loadingdone', measure);
        body.style.removeProperty('--plugin-header-scroll-padding');
        body.style.removeProperty('--plugin-page-scrollbar-width');
    };
}

// Only this fixture adapter knows the URL aliases. The slot DOM retains its registered id.
const params = new URLSearchParams(location.search)
const states = ['available', 'current', 'batch', 'failed', 'restart', 'local']
const tabs = ['installed', 'fishball']
const state = states.includes(params.get('state')) ? params.get('state') : states[0]
const theme = params.get('theme') === 'dark' ? 'dark' : 'light'
document.documentElement.style.colorScheme = theme
document.body.toggleAttribute('data-ds-dark-theme', theme === 'dark')
const bar = document.querySelector('[data-plugin-bar]')
const toolbar = bar.querySelector('[data-plugin-toolbar]')
const tablist = bar.querySelector('[role=tablist]')
const buttons = [...tablist.querySelectorAll('[role=tab]')]
const indicator = tablist.firstElementChild
const installed = document.getElementById(buttons[0].getAttribute('aria-controls'))
const fishball = document.querySelector('#fishball-slot').content.firstElementChild
const panels = [installed, fishball]
let active = 0
let mounted = false
function select(next, updateURL) {
  if (next !== active) {
    panels[active].replaceWith(panels[next])
    active = next
    bar.parentElement.scrollTop = 0
  }
  toolbar.hidden = panels[next] !== installed
  buttons.forEach((button, i) => {
    button.setAttribute('aria-selected', String(i === next))
    button.tabIndex = i === next ? 0 : -1
  })
  indicator.style.transform = 'translateX(' + next * 100 + '%)'
  // Detach rather than reset: a local child job and its inventory survive a tab change.
  if (!mounted && panels[next] === fishball) {
    window.FishballPanel.mount(fishball, {state, theme})
    mounted = true
  }
  if (updateURL) {
    params.set('tab', tabs[next])
    // file: security policies vary; the tab does not depend on History API access.
    try { history.replaceState(null, '', '?' + params) } catch {}
  }
}
buttons.forEach((button, i) => {
  button.addEventListener('click', () => select(i, true))
  button.addEventListener('keydown', event => {
    const keys = {ArrowLeft: (i + buttons.length - 1) % buttons.length,
      ArrowRight: (i + 1) % buttons.length, Home: 0, End: buttons.length - 1}
    if (!Object.hasOwn(keys, event.key)) return
    event.preventDefault(); event.stopPropagation()
    buttons[keys[event.key]].focus(); select(keys[event.key], true)
  })
})
select(params.get('tab') === 'installed' ? 0 : 1, false)
if (typeof ResizeObserver !== 'undefined' && document.fonts) createPluginHeaderRef()(bar)
})()
