/**
 * A method of DSH's `remote.pluginManager` as a page calls it: DSH's client API (dsh-api-gateway) refuses any
 * other argument count, so an optional argument has to be passed too.
 */
export const remoteMethod = (name, count, answer) => async (...args) => {
  if (args.length !== count) throw new Error(`client api: pluginManager/${name} expected ${count} argument(s), got ${args.length}`)
  return answer(...args)
}
