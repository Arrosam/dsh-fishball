import assert from 'node:assert/strict'
import { execFile as execFileCallback } from 'node:child_process'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { createServer } from 'node:tls'
import { setImmediate } from 'node:timers/promises'
import { promisify } from 'node:util'
import { source } from './support/source.mjs'
import { temps } from './fixtures.mjs'
import { fakeDeadlines } from './support/deadlines.mjs'
const { createImap } = await source('src/imap.js')

const execFile = promisify(execFileCallback)
const WIRE = Object.freeze({
  host: '127.0.0.1', user: 'imap-fixture@example.test', password: 'fixture-password-only',
  credentialRef: 'fixture-secret-ref', uid: 41, uidValidity: 2728, subject: 'Read-only fixture',
  internalDate: '10-Feb-2026 12:00:00 +0000', body: 'Synthetic message body.',
  maxSourceBytes: 65_536, timeoutMs: 10_000,
})
const CRLF = '\r\n'
const SOURCE = [
  'From: Fixture <' + WIRE.user + '>', 'To: Fixture <' + WIRE.user + '>',
  'Subject: ' + WIRE.subject, 'Date: Tue, ' + WIRE.internalDate.replaceAll('-', ' '),
  'Content-Type: text/plain; charset=utf-8', '', WIRE.body, '',
].join(CRLF)
const ADDRESS = '(("Fixture" NIL "imap-fixture" "example.test"))'
const ENVELOPE = '("Tue, 10 Feb 2026 12:00:00 +0000" "' + WIRE.subject + '" ' +
  [ADDRESS, ADDRESS, ADDRESS, ADDRESS, 'NIL', 'NIL', 'NIL', '"<synthetic@example.test>"'].join(' ') + ')'

// One throwaway self-signed loopback certificate serves every case in this file.
let certificate
function fixtureCertificate() {
  return certificate ??= temps.within('mail-triage-tls-', async (dir) => {
    const keyPath = join(dir, 'key.pem')
    const certPath = join(dir, 'cert.pem')
    await execFile('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=' + WIRE.host,
      '-addext', 'subjectAltName=IP:' + WIRE.host, '-keyout', keyPath, '-out', certPath,
    ])
    const [key, cert] = await Promise.all([readFile(keyPath), readFile(certPath)])
    return { key, cert }
  })
}

// This fixture observes the actual TLS wire rather than trusting an adapter's "read-only" option. `state.idle` offers IDLE;
// `arrive()` adds a message (announced at once to an IDLE session, else in the next NOOP reply); `drop()` cuts every connection.
async function loopback(t) {
  const sockets = new Set()
  const commands = []
  const state = { seen: false, uidValidity: WIRE.uidValidity, throttle: false, idle: true, exists: 1, connections: 0, changes: 0 }
  const idling = new Map()
  let server
  let mail
  t.after(async () => {
    try { await mail?.close() } finally {
      for (const socket of sockets) socket.destroy()
      if (server?.listening) await new Promise((resolve) => server.close(resolve))
    }
  })
  const { key, cert } = await fixtureCertificate()
  const capabilities = () => 'IMAP4rev1' + (state.idle ? ' IDLE' : '')
  server = createServer({ key, cert }, (socket) => {
    let input = ''
    const send = (...lines) => socket.write(lines.join(CRLF) + CRLF)
    send('* OK [CAPABILITY ' + capabilities() + '] Synthetic Inbox')
    socket.setEncoding('utf8')
    socket.on('data', (data) => {
      input += data
      for (let end; (end = input.indexOf(CRLF)) >= 0;) {
        const line = input.slice(0, end)
        input = input.slice(end + CRLF.length)
        if (line === 'DONE' && idling.has(socket)) { commands.push(line); send(idling.get(socket) + ' OK IDLE terminated'); idling.delete(socket); continue }
        const [, tag, command] = /^(\S+) (.*)$/.exec(line) ?? []
        if (!command) continue
        const verb = command.split(' ')[0].toUpperCase()
        const ok = (text = 'completed') => send(tag + ' OK ' + text)
        // Do not retain fixture credentials, even in test failure output.
        commands.push(verb === 'LOGIN' || verb === 'AUTHENTICATE' ? verb : command)
        if (verb === 'CAPABILITY') { send('* CAPABILITY ' + capabilities()); ok() }
        else if (verb === 'LOGIN') ok()
        else if (verb === 'NOOP') { send('* ' + state.exists + ' EXISTS'); ok() }
        else if (verb === 'IDLE' && state.idle) { idling.set(socket, tag); send('+ idling') }
        else if (verb === 'LIST' || verb === 'LSUB') { send('* ' + verb + ' (\\HasNoChildren) "/" "INBOX"'); ok() }
        else if (verb === 'LOGOUT') { send('* BYE fixture logout', tag + ' OK logout'); socket.end() }
        else if (verb === 'EXAMINE' || verb === 'SELECT') {
          if (state.throttle) send(tag + ' NO [LIMIT] Too many simultaneous connections')
          else {
            send('* FLAGS (\\Seen)', '* ' + state.exists + ' EXISTS', '* 0 RECENT', '* OK [UIDVALIDITY ' + state.uidValidity + '] epoch', '* OK [UIDNEXT ' + (WIRE.uid + state.exists) + '] next')
            ok(verb === 'EXAMINE' ? '[READ-ONLY] examine' : '[READ-WRITE] select')
          }
        } else if (/^UID FETCH\b/i.test(command)) {
          const attrs = ['UID ' + WIRE.uid]
          if (/\bENVELOPE\b/i.test(command)) attrs.push('ENVELOPE ' + ENVELOPE)
          if (/\bINTERNALDATE\b/i.test(command)) attrs.push('INTERNALDATE "' + WIRE.internalDate + '"')
          if (/\bRFC822\.SIZE\b/i.test(command)) attrs.push('RFC822.SIZE ' + Buffer.byteLength(SOURCE))
          if (/\bFLAGS\b/i.test(command)) attrs.push('FLAGS (' + (state.seen ? '\\Seen' : '') + ')')
          const content = /\bBODY(\.PEEK)?\[\](?:<(\d+)\.(\d+)>)?/i.exec(command)
          if (content) {
            if (!content[1]) state.seen = true
            const bytes = Buffer.byteLength(SOURCE)
            attrs.push('BODY[]' + (content[2] === undefined ? '' : '<' + content[2] + '>') + ' {' + bytes + '}' + CRLF + SOURCE)
          }
          send('* 1 FETCH (' + attrs.join(' ') + ')')
          ok()
        } else {
          if (/\bSTORE\b/i.test(command)) state.seen = true
          send(tag + ' BAD unsupported fixture command')
        }
      }
    })
  })
  server.on('connection', (socket) => {
    state.connections++
    sockets.add(socket)
    socket.on('error', () => {})
    socket.once('close', () => { sockets.delete(socket); idling.delete(socket) })
  })
  server.listen(0, WIRE.host)
  await once(server, 'listening')
  const refs = []
  return {
    state, commands, refs, sockets,
    count: (verb) => commands.filter((line) => line.split(' ')[0].toUpperCase() === verb).length,
    arrive() {
      state.exists++
      for (const socket of idling.keys()) socket.write('* ' + state.exists + ' EXISTS' + CRLF)
    },
    drop() { for (const socket of sockets) socket.destroy() },
    open({ trustFixture = true } = {}) {
      const config = { host: WIRE.host, port: server.address().port, user: WIRE.user, mailbox: 'INBOX', credentialRef: WIRE.credentialRef }
      const resolvePassword = (ref) => { refs.push(ref); return WIRE.password }
      mail = createImap({ config, resolvePassword, onChange: () => { state.changes++ }, ...(trustFixture ? { fixture: { ca: cert } } : {}) })
      return mail
    },
  }
}

test('wire: Inbox EXAMINE plus bounded UID PEEK read does not set Seen or write mail', { timeout: WIRE.timeoutMs }, async (t) => {
  const fixture = await loopback(t)
  const mail = fixture.open()
  const signal = AbortSignal.timeout(WIRE.timeoutMs)
  const { uidValidity, uidNext } = await mail.snapshot(signal)
  assert.deepEqual([uidValidity, uidNext], [WIRE.uidValidity, WIRE.uid + 1])
  const headers = await mail.headers({ from: WIRE.uid, to: WIRE.uid, uidValidity, signal })
  assert.deepEqual(headers.map(({ uid, subject, receivedAt }) => [uid, subject, receivedAt]), [[WIRE.uid, WIRE.subject, Date.parse(WIRE.internalDate)]])
  const body = await mail.body({ uid: WIRE.uid, uidValidity, signal })
  assert.equal(body.text.trim(), WIRE.body)
  assert.equal(body.truncated, false)
  assert.ok(fixture.refs.length > 0 && fixture.refs.every((ref) => ref === WIRE.credentialRef))
  assert.equal(fixture.state.seen, false)
  const commands = fixture.commands.join('\n')
  assert.match(commands, /^EXAMINE "?INBOX"?$/im)
  assert.match(commands, /^UID FETCH .+\bENVELOPE\b/im)
  const peek = /^UID FETCH .+\bBODY\.PEEK\[\]<0\.(\d+)>/im.exec(commands)
  assert.ok(peek && +peek[1] <= WIRE.maxSourceBytes, 'on-wire body fetch must be bounded and PEEK')
  assert.doesNotMatch(commands, /^(?:UID )?(?:SELECT|STORE|EXPUNGE|CLOSE|COPY|MOVE|APPEND|DELETE|CREATE|RENAME)\b/im)
  fixture.state.uidValidity++
  const before = fixture.commands.filter((line) => /^UID FETCH /i.test(line)).length
  await assert.rejects(mail.body({ uid: WIRE.uid, uidValidity, signal }), { code: 'epoch-changed' })
  assert.equal(fixture.commands.filter((line) => /^UID FETCH /i.test(line)).length, before, 'no fetch of a reused UID on epoch mismatch')
})

test('wire: untrusted TLS certificate is refused before authentication', { timeout: WIRE.timeoutMs }, async (t) => {
  const fixture = await loopback(t)
  const mail = fixture.open({ trustFixture: false })
  await assert.rejects(mail.snapshot(AbortSignal.timeout(WIRE.timeoutMs)), { code: 'tls' })
  assert.deepEqual(fixture.commands, [])
})

test('wire: Gmail connection-limit reply becomes a typed throttle', { timeout: WIRE.timeoutMs }, async (t) => {
  const fixture = await loopback(t)
  fixture.state.throttle = true
  const mail = fixture.open()
  await assert.rejects(mail.snapshot(AbortSignal.timeout(WIRE.timeoutMs)), { code: 'rate-limited' })
})

// Push (the owner: check mail as it arrives, never on a timer). imapflow's auto-IDLE starts after 15 s of quiet; IDLE is
// re-issued at maxIdleTime (25 min); without IDLE its fallback sends a NOOP every 2 min.
const PUSH = Object.freeze({ autoIdleMs: 15_000, maxIdleMs: 1_500_000, noopMs: 120_000, edgeMs: 1, quietMs: 300, waitMs: 2_000 })

/** Wait (real time, at most `ms`) until `predicate()` holds; fake timers do not stop setImmediate. */
async function waitFor(predicate, ms = PUSH.waitMs) {
  for (const end = Date.now() + ms; !predicate() && Date.now() < end;) await setImmediate()
  return Boolean(predicate())
}

/**
 * A transport on the fake server with fake timers enabled before it connects (imapflow arms its auto-IDLE timer when EXAMINE
 * completes), connected by one snapshot whose `push` is checked; then the quiet delay passes so auto-IDLE (or its NOOP fallback) starts.
 */
async function idleSession(t, { idle }) {
  const fixture = await loopback(t)
  fixture.state.idle = idle
  const clock = fakeDeadlines(t)
  const mail = fixture.open()
  const snapshot = () => mail.snapshot(new AbortController().signal)
  assert.equal((await snapshot()).push, idle)
  await waitFor(() => false, PUSH.quietMs) // let EXAMINE's completion arm the auto-IDLE timer
  await clock.advance(PUSH.autoIdleMs)
  return { fixture, mail, clock, snapshot }
}

test('PUSH wire: an IDLE server — snapshot reports push; the session idles; EXISTS calls onChange; IDLE is re-issued at 25 min (BVA ±1 ms); a drop calls onChange; disconnect() closes and the next snapshot reconnects', { timeout: WIRE.timeoutMs }, async (t) => {
  const { fixture, mail, clock, snapshot } = await idleSession(t, { idle: true })
  assert.ok(await waitFor(() => fixture.count('IDLE') === 1), 'the connection stays open in IDLE: ' + fixture.commands)
  fixture.arrive()
  assert.ok(await waitFor(() => fixture.state.changes === 1), 'the announced mail calls onChange at once, with no timer advance')
  await clock.advance(PUSH.maxIdleMs - PUSH.edgeMs)
  assert.equal(await waitFor(() => fixture.count('DONE') > 0, PUSH.quietMs), false, 'IDLE is not broken before 25 min')
  await clock.advance(PUSH.edgeMs)
  assert.ok(await waitFor(() => fixture.count('DONE') === 1 && fixture.count('IDLE') === 2), 'IDLE is re-issued at 25 min: ' + fixture.commands)
  fixture.drop()
  assert.ok(await waitFor(() => fixture.state.changes === 2), 'a drop calls onChange')
  fixture.arrive()
  assert.deepEqual([(await snapshot()).uidNext, fixture.state.connections], [WIRE.uid + 3, 2], 'the next snapshot reconnects and sees mail that arrived while down')
  await mail.disconnect()
  assert.ok(await waitFor(() => fixture.sockets.size === 0), 'disconnect() closes the connection')
  await snapshot()
  assert.equal(fixture.state.connections, 3, 'the transport is not disposed: the next snapshot reconnects')
})

test('PUSH wire: a server without IDLE — snapshot reports push false; the NOOP check every 2 min delivers new mail to onChange', { timeout: WIRE.timeoutMs }, async (t) => {
  const { fixture, clock } = await idleSession(t, { idle: false })
  assert.ok(await waitFor(() => fixture.count('NOOP') >= 1), 'the fallback check starts: ' + fixture.commands)
  await waitFor(() => false, PUSH.quietMs) // the next check is armed when this one's reply is read
  const noops = fixture.count('NOOP')
  fixture.arrive()
  await clock.advance(PUSH.noopMs - PUSH.edgeMs)
  assert.equal(await waitFor(() => fixture.count('NOOP') > noops, PUSH.quietMs), false, 'no check before 2 min')
  await clock.advance(PUSH.edgeMs)
  assert.ok(await waitFor(() => fixture.count('NOOP') > noops && fixture.state.changes > 0), 'the 2-min NOOP finds the new mail and calls onChange')
})
