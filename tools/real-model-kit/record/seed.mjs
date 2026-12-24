export const G = (i) => ({ title: `Task ${i}: tidy the settings page of the client`, goal: `Bring part ${i} of the settings page in line with the new design, so that the owner finds each option where the design puts it, on phone and desktop.`,
  criteria: `1. Every option of part ${i} is on the page in the order of the design. 2. A changed option is kept after a restart. 3. The page works in Chinese and English, light and dark. 4. The existing tests of the page pass and the new behaviour has its own.`,
  background: `The design was approved on Monday. Part ${i} is independent of the others. The page is built with the shared settings kit; the owner wants no explanatory small print and no migration code. Work on a separate branch and do not push it before the owner has seen screenshots.` })
export async function seed(L, session, open, closed) {
  const tasks = Array.from({ length: open + closed }, (_, i) => ({ ...G(i + 1), status: 'blocked', block: { reason: 'Starts after the holidays.', hook: { kind: 'time', at: '2027-06-01T09:00:00+13:00' } } }))
  const ids0 = new Set((await L.board()).tasks.map((t) => t.id))
  for (let i = 0; i < tasks.length; i += 15) await L.tell(session, [{ tool: 'taskboard_add', args: { tasks: tasks.slice(i, i + 15) } }], '把设置页剩下的部分都排上，节后再开始')
  const ids = (await L.board()).tasks.filter((t) => !ids0.has(t.id)).map((t) => t.id)
  const done = ids.slice(0, closed)
  for (let i = 0; i < done.length; i += 20) await L.tell(session, done.slice(i, i + 20).map((id) => ({ tool: 'taskboard_update', args: { id, status: 'dropped' } })), '这些不用做了')
  return ids.slice(closed)
}
