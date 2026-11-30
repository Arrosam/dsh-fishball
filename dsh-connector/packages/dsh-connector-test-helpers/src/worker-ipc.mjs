/** The child-side protocol shared by the DSH test workers. */
const IPC = Object.freeze({ errorMessageChars: 400, shutdownDelayMs: 50 })

export const plain = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)))
export const errorInfo = (e) => ({ name: e?.name ?? null, ctor: e?.constructor?.name ?? null, code: e?.code ?? null, message: String(e?.message ?? e).slice(0, IPC.errorMessageChars) })

/** Install the request handler only once the worker and all its operations are ready. */
export function serveWorker(ops) {
  process.on('message', async (msg) => {
    if (!msg || msg.type !== 'call') return
    const op = ops[msg.op]
    try {
      if (!op) throw new Error('unknown worker op ' + msg.op)
      const value = await op(msg.args ?? {})
      process.send({ type: 'reply', id: msg.id, ok: true, value: plain(value) })
      if (msg.op === 'shutdown') setTimeout(() => process.exit(0), IPC.shutdownDelayMs)
    } catch (error) {
      process.send({ type: 'reply', id: msg.id, ok: false, error: errorInfo(error) })
    }
  })
  // A crashed or finished test runner must not leave a DSH process behind.
  process.on('disconnect', () => process.exit(1))
  process.send({ type: 'ready', pid: process.pid })
}
