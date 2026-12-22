/**
 * A stand-in instance row for the look rows (look-layout.test.mjs), loaded into the real DSH as a worker extension
 * (connector-world worker.mjs ENV.extension: `overlayRows`) and, by the same file, as that row's plugin (`apply`). It
 * provides K3 `dshInstanceChild` (host-services/child.d.ts) with a stopped child, so the shell draws the hosted Fishball
 * row and its window header while no child is launched and nothing is framed. Any use a stopped child refuses throws.
 * It has a package.json of its own: DSH serves the client of the package a row's file belongs to, which would otherwise
 * be dsh-connector-ui a second time.
 */
const FIXTURE = Object.freeze({ rowId: 'fbtest-look-instance', service: 'dshInstanceChild', apiVersion: 1, state: 'stopped', refusal: 'not-ready' })

export const name = FIXTURE.rowId
export const overlayRows = () => [{ id: FIXTURE.rowId, name: import.meta.filename }]

export function apply(ctx) {
  const refuse = async () => { throw Object.assign(new Error(FIXTURE.refusal), { code: FIXTURE.refusal }) }
  const dispose = () => () => {}
  ctx.provide(FIXTURE.service, Object.freeze({
    apiVersion: FIXTURE.apiVersion,
    status: () => ({ state: FIXTURE.state, code: null }),
    onChange: dispose,
    origin: () => null,
    admit: refuse,
    retry: refuse,
    agentEntry: () => null,
    targetStatus: () => ({ state: 'target-unset', code: null }),
    providerSync: Object.freeze({ status: () => ({ state: 'inactive' }), check: refuse, add: refuse }),
  }))
}
