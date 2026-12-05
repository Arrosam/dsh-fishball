import assert from 'node:assert/strict'
import { execFile as execFileCallback } from 'node:child_process'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { createServer } from 'node:tls'
import { promisify } from 'node:util'
import { createImap } from '../src/imap.js'
import { temps } from './fixtures.mjs'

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

// This fixture observes the actual TLS wire rather than trusting an adapter's "read-only" option.
async function loopback(t) {
  const sockets = new Set()
  const commands = []
  const state = { seen: false, uidValidity: WIRE.uidValidity, throttle: false }
  let server
  let mail
  t.after(async () => {
    try { await mail?.close() } finally {
      for (const socket of sockets) socket.destroy()
      if (server?.listening) await new Promise((resolve) => server.close(resolve))
    }
  })
  const { key, cert } = await fixtureCertificate()
  server = createServer({ key, cert }, (socket) => {
    let input = ''
    const send = (...lines) => socket.write(lines.join(CRLF) + CRLF)
    send('* OK [CAPABILITY IMAP4rev1] Synthetic Inbox')
    socket.setEncoding('utf8')
    socket.on('data', (data) => {
      input += data
      for (let end; (end = input.indexOf(CRLF)) >= 0;) {
        const line = input.slice(0, end)
        input = input.slice(end + CRLF.length)
        const [, tag, command] = /^(\S+) (.*)$/.exec(line) ?? []
        if (!command) continue
        const verb = command.split(' ')[0].toUpperCase()
        const ok = (text = 'completed') => send(tag + ' OK ' + text)
        // Do not retain fixture credentials, even in test failure output.
        commands.push(verb === 'LOGIN' || verb === 'AUTHENTICATE' ? verb : command)
        if (verb === 'CAPABILITY') { send('* CAPABILITY IMAP4rev1'); ok() }
        else if (verb === 'LOGIN' || verb === 'NOOP') ok()
        else if (verb === 'LIST' || verb === 'LSUB') { send('* ' + verb + ' (\\HasNoChildren) "/" "INBOX"'); ok() }
        else if (verb === 'LOGOUT') { send('* BYE fixture logout', tag + ' OK logout'); socket.end() }
        else if (verb === 'EXAMINE' || verb === 'SELECT') {
          if (state.throttle) send(tag + ' NO [LIMIT] Too many simultaneous connections')
          else {
            send('* FLAGS (\\Seen)', '* 1 EXISTS', '* 0 RECENT', '* OK [UIDVALIDITY ' + state.uidValidity + '] epoch', '* OK [UIDNEXT ' + (WIRE.uid + 1) + '] next')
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
    sockets.add(socket)
    socket.on('error', () => {})
    socket.once('close', () => sockets.delete(socket))
  })
  server.listen(0, WIRE.host)
  await once(server, 'listening')
  const refs = []
  return {
    state, commands, refs,
    open({ trustFixture = true } = {}) {
      const config = { host: WIRE.host, port: server.address().port, user: WIRE.user, mailbox: 'INBOX', credentialRef: WIRE.credentialRef }
      const resolvePassword = (ref) => { refs.push(ref); return WIRE.password }
      mail = createImap({ config, resolvePassword, ...(trustFixture ? { fixture: { ca: cert } } : {}) })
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
