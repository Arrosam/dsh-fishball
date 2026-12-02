// Fixture-only rendering. One status list drives the stack, legend and disclosures.
const sections = [
  { key: 'review', label: 'Awaiting review', tasks: ['Reconcile November invoices'], template: 'review-card', open: true },
  { key: 'doing', label: 'In progress', tasks: ['Audit ledger totals', 'Validate deposit records'] },
  { key: 'blocked', label: 'Blocked', tasks: ['Send monthly recap', 'Update currency snapshot', 'Publish cost breakdown'], template: 'blocked-card', open: true },
  { key: 'watching', label: 'Watching', tasks: ['Check audit worker result'], template: 'watching-card', open: true },
  { key: 'todo', label: 'Todo', tasks: ['Prepare December ledger'] },
  { key: 'done', label: 'Done', tasks: ['Export statement', 'Update suppliers'], closed: true },
  { key: 'dropped', label: 'Dropped', tasks: ['Archive duplicate export'], closed: true },
]
const total = sections.reduce((count, { tasks }) => count + tasks.length, 0)
const unfinished = sections.reduce((count, { tasks, closed }) => count + (closed ? 0 : tasks.length), 0)
const icon = '<svg class="icon" aria-hidden="true"><use href="#chevron"/></svg>'
const button = (className) => Object.assign(document.createElement('button'), { type: 'button', className })
const stack = document.querySelector('.stack')
const legend = document.querySelector('.legend')
const list = document.querySelector('.sections')
document.querySelector('#board-title span').textContent = total + ' tasks · ' + unfinished + ' unfinished'

for (const { key, label, tasks, template, open } of sections) {
  const count = tasks.length
  const names = label + ' · ' + count
  const section = document.createElement('section')
  const heading = document.createElement('h2')
  const content = document.createElement('div')
  const toggle = button('section-toggle')
  const segment = button('segment')
  const legendItem = button('legend-item')
  content.id = 'section-' + key
  content.className = 'section-content'
  section.dataset.status = segment.dataset.status = legendItem.dataset.status = key
  segment.style.flexGrow = count
  segment.setAttribute('aria-label', names)
  legendItem.innerHTML = '<span class="status-dot"></span>' + label + ' <b>' + count + '</b>'
  toggle.innerHTML = icon + '<span class="status-dot"></span>' + label + ' <b>' + count + '</b>'
  const controls = [segment, legendItem, toggle]
  const setExpanded = (expanded) => {
    content.hidden = !expanded
    for (const control of controls) control.setAttribute('aria-expanded', String(expanded))
  }
  for (const control of controls) {
    control.setAttribute('aria-controls', content.id)
    control.addEventListener('click', () => setExpanded(content.hidden))
  }
  setExpanded(Boolean(open))
  if (template) content.append(document.getElementById(template).content.cloneNode(true))
  else for (const task of tasks) {
    const card = document.createElement('article')
    card.className = 'card card-title'
    const title = document.createElement('h3')
    title.textContent = task
    card.append(title)
    content.append(card)
  }
  heading.append(toggle)
  section.append(heading, content)
  stack.append(segment)
  legend.append(legendItem)
  list.append(section)
}
