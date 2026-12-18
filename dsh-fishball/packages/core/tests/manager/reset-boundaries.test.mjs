import test from 'node:test'
import a from 'node:assert/strict'
import fs from 'node:fs'
import { syncBuiltinESMExports as sync } from 'node:module'
import { openInproc, gate, eventually, INPROC, userTurn, busyOn } from './inproc.mjs'
import { publishInstance, loadCaller } from './traced-receiver.mjs'
import { NOTICE_WORLD } from './notice-fixture.mjs'
import { setTimeout as delay } from 'node:timers/promises'
const id = NOTICE_WORLD.legacyId,
  text = 'sevenprobe777',
  N = 48
async function lab(t) {
  const log = [],
    reg = {
      create: async () => ({ sessionIds: [], attachSession: async () => log.push('attach') }),
      archiveSession: async () => log.push('archive'),
    }
  const w = await openInproc(t, {
    service: true,
    workspaceRegistry: reg,
    onUnpublished: () => log.push('fence'),
  })
  publishInstance(w.ctx, { manager: w.service.manager })
  const m = (await loadCaller(w.ctx, id)).instance.manager
  const file = w.root + '/fishball/chat.json',
    disk = () => JSON.parse(fs.readFileSync(file)).sessionId
  const intercept = (fn) => {
    const orig = fs.promises.rename
    fs.promises.rename = (x, y) => (y === file ? fn(() => orig(x, y)) : orig(x, y))
    sync()
    const undo = () => {
      fs.promises.rename = orig
      sync()
    }
    t.after(undo)
    return undo
  }
  return {
    w,
    m,
    reg,
    disk,
    log,
    intercept,
    reset: () => w.service.clearSession(),
    add: (fn) => m.registerSetup(id, fn),
    notify: () => m.notify({ pluginId: id, text, dedupeKey: text, wake: true }),
  }
}
const seen = (x) => JSON.stringify(x.session.snapshotEvents()).includes(text)
for (const mode of ['direct', 'fail', 'ambiguous', 'window'])
  test(mode, async (t) => {
    const { w, m, disk, intercept, reset, notify, log } = await lab(t),
      old = await w.manager.activateAttached(),
      g = gate(),
      entered = gate()
    // S06: one switch may write chat.json more than once (the new id first, then its retry list), so a switch is
    // counted by the main ids its writes name, not by renames.
    const written = []
    const undo = intercept(async (go) => {
      if (mode !== 'fail') { await go(); written.push(disk()) }
      entered.open()
      await g.wait()
      if (['fail', 'ambiguous'].includes(mode)) throw Error('inject')
    })
    const p = reset()
    await entered.wait()
    a.equal(m.sessionId(), old.id)
    a.equal(log.length, 1)
    if (mode === 'window') {
      let done = false
      const q = reset(),
        act = m.ensureSession().then((x) => {
          done = true
          return x
        })
      await delay(40)
      a.ok(!done)
      g.open()
      a.deepEqual(await Promise.all([p, q, act]), Array(3).fill(disk()))
      a.deepEqual([...new Set(written)], [disk()])
      a.deepEqual(log, ['attach', 'fence', 'archive', 'attach'])
      let replay
      await w.manager.clear({
        around: (f) => {
          replay = f
          return f()
        },
      })
      await a.rejects(replay())
      return
    }
    if (mode === 'ambiguous') {
      g.open()
      await a.rejects(p, /inject/)
      a.equal(await m.ensureSession(), disk())
      return
    }
    await notify()
    await delay(150)
    a.ok(!seen(old))
    if (mode === 'direct') {
      userTurn(w, old, 'manual')
      await old.whenIdle()
      await delay(150)
    }
    const leaked = seen(old)
    g.open()
    if (mode === 'fail') {
      await a.rejects(p, /inject/)
      await eventually(() => seen(old))
      a.equal(disk(), old.id)
    } else {
      await p
      a.ok(!leaked, 'notice admitted during pause')
      await eventually(() => seen(w.ctx.agents.get(disk())))
    }
  })

for (const mode of ['handoff', 'reject'])
  test(mode, async (t) => {
    const { w, m, add, disk, intercept, reset, log } = await lab(t),
      g = gate(),
      events = [],
      live = new Map()
    let lock
    const release = () => {
      lock = null
      events.push('released')
    }
    const acquire = (ctx, x) => {
      events.push(lock ? 'collision' : 'take')
      if (lock) throw Error('busy')
      lock = x.id
      return async () => {
        events.push('disposing')
        await g.wait()
        if (mode === 'reject') throw Error('still held')
        release()
      }
    }
    add(acquire)
    for (const k of ['a', 'b'])
      add((ctx, x) => {
        live.set(k, () => [x.id, ctx.fiber.uid != null])
        return () => live.delete(k)
      })
    const old = await w.manager.activateAttached(),
      snap = [...live.values()],
      busy = busyOn(INPROC.busyText)
    w.defer(() => busy.release())
    w.state.onRequest = busy.onRequest
    userTurn(w, old, INPROC.busyText)
    await busy.reached
    const undo = intercept(async () => {
      throw Error('failed')
    })
    await a.rejects(reset(), /failed/)
    undo()
    a.notEqual(old.status, 'running')
    a.equal(old.id, disk())
    a.equal(lock, old.id)
    a.deepEqual(log, ['attach'])
    a.deepEqual(await Promise.all(Array.from({ length: N }, () => m.ensureSession())), Array(N).fill(old.id))
    a.equal(w.setupScopes.length, 1)
    a.equal(await w.activate(), old)
    a.deepEqual([...live.values()], snap)
    for (const f of snap) a.deepEqual(f(), [old.id, true])
    a.deepEqual(events, ['take'])
    const fresh = await reset()
    a.deepEqual(events, ['take', 'disposing'])
    a.equal(live.size, 2)
    for (const f of live.values()) a.deepEqual(f(), [fresh, true])
    g.open()
    if (mode === 'reject') {
      // Only the owner can confirm release after a rejected disposer.
      await new Promise(setImmediate)
      a.deepEqual(events, ['take', 'disposing'])
      a.equal(lock, old.id)
      release()
      add(acquire)
    }
    await eventually(() => events.length >= 3)
    await delay(40)
    a.deepEqual(events, ['take', 'disposing', 'released', 'take'])
    a.equal(lock, fresh)
  })
for (const mode of ['withdraw', 'retire'])
  test(mode, async (t) => {
    const { w, m, add, reset } = await lab(t),
      g = gate(),
      inside = gate()
    let effect,
      other,
      first = true,
      late = 0
    const remove = add(async (ctx, x) => {
      ctx.effect(() => {
        effect = x.id
        return () => {
          effect = null
        }
      })
      if (first) {
        first = false
        inside.open()
        await g.wait()
        return () => late++
      }
    })
    add((ctx, x) => {
      other = x.id
      return () => {
        other = null
      }
    })
    const opening = m.ensureSession().catch(() => null)
    await inside.wait()
    a.ok(effect)
    const old = effect
    if (mode === 'withdraw') {
      await remove()
      a.equal(await opening, old)
      a.equal(effect, null)
      a.equal(other, old)
    } else {
      const fresh = await reset()
      a.notEqual(fresh, old)
      a.equal(await opening, null)
      await eventually(() => effect === fresh)
      a.equal(other, fresh)
    }
    g.open()
    await eventually(() => late === 1)
    a.equal(effect, mode === 'withdraw' ? null : other)
  })

test('restart from persisted cuts', async (t) => {
  const { w, m, reg, disk, intercept, reset, add } = await lab(t),
    old = await w.manager.activateAttached(),
    cuts = []
  function snap(label) {
    const root = fs.mkdtempSync(w.root + '/cut-')
    fs.cpSync(w.root + '/fishball', root + '/fishball', { recursive: true })
    fs.cpSync(w.root + '/sessions', root + '/sessions', { recursive: true })
    cuts.push({ label, root, expected: disk() })
  }
  const busy = busyOn(INPROC.busyText)
  w.defer(() => busy.release())
  w.state.onRequest = busy.onRequest
  userTurn(w, old, INPROC.busyText)
  await busy.reached
  const idle = old.whenIdle.bind(old)
  old.whenIdle = async () => {
    snap('cancel')
    await idle()
    snap('idle')
  }
  const create = reg.create
  reg.create = async () => {
    snap('workspace')
    return { sessionIds: [], attachSession: () => snap('attached') }
  }
  reg.archiveSession = async () => snap('archive')
  add((ctx, x) => {
    if (x.id !== old.id) snap('compose')
  })
  // S06: only the first record write switches main; a later write of the same switch (its retry list) already names
  // the fresh id on both sides of its rename.
  let writes = 0
  const undo = intercept(async (go) => {
    const first = writes++ === 0
    snap(first ? 'temp' : 'rewrite')
    await go()
    snap(first ? 'rename' : 'rewritten')
  })
  const fresh = await reset()
  undo()
  snap('published')
  console.log(cuts.map((c) => c.label).join(','))
  for (const { label, root, expected } of cuts) {
    const r = await openInproc(t, { root, workspaceRegistry: { create } })
    a.equal(expected, ['cancel', 'idle', 'temp'].includes(label) ? old.id : fresh, label)
    a.equal((await r.manager.activateAttached()).id, expected, label)
    await r.close()
  }
})
test('attach wait and archive fence', async (t) => {
  const { w, m, reg, disk, reset, add } = await lab(t),
    hold = gate(),
    inside = gate(),
    arch = gate(),
    out = gate()
  let alive,
    late = 0
  reg.create = async () => ({
    sessionIds: [],
    attachSession: async () => {
      inside.open()
      await hold.wait()
    },
  })
  reg.archiveSession = async () => {
    arch.open()
    await out.wait()
  }
  add(
    (ctx, x) =>
      ctx.effect(() => {
        alive = x.id
        return () => {
          alive = null
        }
      }) && undefined,
  )
  const open = m.ensureSession()
  await inside.wait()
  const old = disk(),
    p = reset()
  await delay(80)
  a.equal(disk(), old)
  a.equal(alive, old)
  hold.open()
  a.equal(await open, old)
  await arch.wait()
  a.notEqual(disk(), old)
  a.ok(!alive)
  add(() => {
    late++
  })
  await delay(40)
  a.equal(late, 0)
  out.open()
  a.equal(await p, disk())
  a.equal(alive, disk())
  a.equal(late, 1)
})

test('idle barrier direct drain', async (t) => {
  const { w, m, notify, reset, disk } = await lab(t),
    old = await w.manager.activateAttached(),
    busy = busyOn(INPROC.busyText),
    hold = gate(),
    inside = gate()
  w.defer(() => busy.release())
  w.state.onRequest = busy.onRequest
  userTurn(w, old, INPROC.busyText)
  await busy.reached
  const idle = old.whenIdle.bind(old)
  old.whenIdle = async () => {
    await idle()
    inside.open()
    await hold.wait()
  }
  const p = reset()
  await inside.wait()
  await notify()
  await delay(150)
  a.ok(!seen(old))
  busy.release()
  w.state.onRequest = undefined
  userTurn(w, old, 'manual')
  await idle()
  await delay(150)
  a.equal(disk(), old.id)
  const leaked = seen(old)
  hold.open()
  await p
  a.ok(!leaked, 'notice drained before rename')
})
test('replacement waits for late release without blocking other registrations', async (t) => {
  const { w, reg, add } = await lab(t)
  const retiring = gate(), disposing = gate(), release = gate(), events = []
  let peers = 0
  add(() => { peers++ })
  add(async () => {
    events.push('mount')
    if (events.length > 1) return
    await retiring.wait()
    return async () => {
      disposing.open()
      await release.wait()
      events.push('released')
    }
  })
  // Archive starts after retirement. Allow replacement only once late disposal starts.
  reg.archiveSession = async () => {
    retiring.open()
    await disposing.wait()
  }
  const first = w.manager.activateAttached().catch(() => {})
  await eventually(() => peers === 1 && events.length === 1)
  const replacement = w.manager.clear()
  try {
    await eventually(() => peers === 2)
    await replacement
    a.deepEqual(events, ['mount'])
  } finally {
    release.open()
  }
  await first
  await eventually(() => events.length === 3)
  a.deepEqual(events, ['mount', 'released', 'mount'])
})

test('rejected late cleanup never remounts on later activations', async (t) => {
  const { w } = await lab(t)
  const entered = gate(), resume = gate(), events = []
  w.service.coreSetup.registerSetup(id, async () => {
    events.push('mount')
    if (events.length > 1) return
    entered.open()
    await resume.wait()
    return async () => {
      events.push('reject')
      throw Error('release')
    }
  })
  const first = w.manager.activateAttached().catch(() => {})
  await entered.wait()
  await w.manager.clear()
  resume.open()
  await first
  await new Promise(setImmediate)
  await w.manager.clear()
  await w.manager.clear()
  a.deepEqual(events, ['mount', 'mount', 'reject'])
})

test('loader lifetime', async (t) => {
  const { w, m, reset } = await lab(t),
    key = 'probe-seven',
    row = await loadCaller(w.ctx, key),
    saved = row.instance.manager,
    gate1 = gate(),
    enter = gate()
  let live = false
  a.throws(() => saved.registerSetup(id, () => {}))
  saved.registerSetup(key, async (ctx) => {
    ctx.effect(() => {
      live = true
      return () => {
        live = false
      }
    })
    enter.open()
    await gate1.wait()
  })
  const stale = saved.ensureSession().catch(() => null),
    ok = m.ensureSession()
  await enter.wait()
  a.ok(live)
  await row.unload()
  a.ok(!live)
  a.equal(await stale, null)
  a.ok(await ok)
  await a.rejects(saved.ensureSession())
  gate1.open()
  await reset()
  a.ok(!live)
})
