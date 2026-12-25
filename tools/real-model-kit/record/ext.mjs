// In the DSH child: only reads, the owner's words through DSH's session controller, and DSH's own Stop. No clock change unless `shift` is called.

const { ops: base, prepare, ready } = await import(process.env.FBTEST_WT + '/dsh-fishball/packages/core/tests/project/owner-answer/world.mjs')
export { prepare, ready }
export function ops(input) {
  const { ctx } = input
  const own = base(input)
  const pick = ['ensure', 'oaBoard', 'oaHistory', 'oaOwnerSays', 'oaStop', 'oaClock', 'oaPatch', 'oaNativeArchive', 'oaReload']
  return {
    ...Object.fromEntries(pick.map((k) => [k, own[k]])),
    open: () => ctx.agents.list().map((a) => a.session.id),
    async listed() { return (await ctx.sessionQuery.listSessions()).map(({ header }) => ({ id: header.id, origin: header.origin ?? null, title: header.title ?? null })) },
    async log({ sessionId }) { return await input.world.logEvents(sessionId) },
  }
}
