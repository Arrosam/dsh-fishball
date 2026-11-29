// Mock behaviour only (the product's is client.asks.js): auto-grow, overlay thumb, folds.
(() => {
  const only = new URLSearchParams(location.search).get('only')
  if (only) { document.body.setAttribute('data-only', only); document.getElementById(only)?.setAttribute('data-shown', '') }
  const HIDE_AFTER_MS = 900
  const INSET = 4
  function sync(box) {
    const area = box.querySelector('textarea')
    const thumb = box.querySelector('.fb-ask-thumb')
    area.style.height = 'auto'
    // max-height (4 lines) in asks.css caps the growth; past it the area scrolls.
    area.style.height = area.scrollHeight + 'px'
    const { scrollHeight, clientHeight, scrollTop } = area
    const overflow = scrollHeight > clientHeight + 1
    box.toggleAttribute('data-overflow', overflow)
    if (!overflow) return
    const track = clientHeight - 2 * INSET
    const size = Math.max(18, track * clientHeight / scrollHeight)
    thumb.style.height = size + 'px'
    thumb.style.transform = 'translateY(' + (INSET + (track - size) * scrollTop / (scrollHeight - clientHeight)) + 'px)'
  }
  for (const box of document.querySelectorAll('.fb-ask-text')) {
    const area = box.querySelector('textarea')
    let timer
    area.addEventListener('input', () => sync(box))
    area.addEventListener('scroll', () => {
      sync(box); box.setAttribute('data-scrolling', '')
      clearTimeout(timer)
      if (!box.hasAttribute('data-pinned')) timer = setTimeout(() => box.removeAttribute('data-scrolling'), HIDE_AFTER_MS)
    })
    sync(box)
    // The "overflowing" sample is frozen mid-scroll with its thumb visible, for the screenshot.
    if (box.hasAttribute('data-pinned')) { area.scrollTop = 20; box.setAttribute('data-scrolling', ''); sync(box) }
  }
  document.addEventListener('click', (event) => {
    const toggle = event.target.closest('.fb-ask-pile-toggle, .fb-ask-meta')
    if (!toggle) return
    const host = toggle.closest(toggle.matches('.fb-ask-meta') ? '.fb-ask-card' : '.fb-asks')
    const attr = toggle.matches('.fb-ask-meta') ? 'data-expanded' : 'data-open'
    const open = !host.hasAttribute(attr)
    if (attr === 'data-expanded') for (const other of host.parentElement.querySelectorAll('.fb-ask-card[data-expanded]')) {
      if (other !== host) { other.removeAttribute('data-expanded'); other.querySelector('.fb-ask-meta').setAttribute('aria-expanded', 'false') }
    }
    host.toggleAttribute(attr, open); toggle.setAttribute('aria-expanded', String(open))
  })
  for (const option of document.querySelectorAll('.fb-ask-option input')) option.addEventListener('change', () => {
    const group = option.closest('.fb-ask-options')
    for (const input of group.querySelectorAll('input')) input.closest('.fb-ask-option').toggleAttribute('data-selected', input.checked)
  })
})()
