// KeychainStore: integration tests with an injected run() (argv/stdin observable, any platform) and
// real-keychain tests against a throwaway keychain (macOS only; never the login keychain).
import assert from 'node:assert/strict'
import fsSync from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { ACCOUNT, DEFAULT_SERVICE, EXIT, KEYCHAIN_SKIP, PACKAGE_URL, SCOPE, SECRET, SECURITY_NOT_FOUND, createKeychain, deleteItem, makeScratch, readComment, readItem, readRawItem, seedItem, storedItem } from './helpers.mjs'

const { KeychainStore } = await import(PACKAGE_URL)
// The store refuses a keychain file that does not exist, so the injected tests point at an empty
// placeholder file (security itself is faked and never opens it).
const fakeDir = await makeScratch('oauth-mcp-proxy fake ')
const KEYCHAIN = path.join(fakeDir.dir, 'injected.keychain-db')
fsSync.writeFileSync(KEYCHAIN, '')
process.on('exit', () => fsSync.rmSync(fakeDir.dir, { recursive: true, force: true }))
const SERVICE = 'svc-injected'
const OTHER_ACCOUNT = 'acct-injected'
const DEFAULT_KEYCHAIN = path.join(os.userInfo().homedir, 'Library', 'Keychains', 'login.keychain-db')
const ITEM = storedItem([SCOPE.readonly, SCOPE.drafts])
const ok = (stdout = '') => ({ code: EXIT.ok, stdout, stderr: '' })
const notFound = () => ({ code: SECURITY_NOT_FOUND, stdout: '', stderr: 'security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain.\n' })
const attributes = (service, account, comment) => [
  'keychain: "' + KEYCHAIN + '"', 'version: 256', 'class: "genp"', 'attributes:',
  '    0x00000007 <blob>="' + service + '"', '    "acct"<blob>="' + account + '"', '    "desc"<blob>=<NULL>',
  '    "icmt"<blob>="' + comment + '"', '    "svce"<blob>="' + service + '"', '    "type"<uint32>=<NULL>', ''].join('\n')

// A fake /usr/bin/security that records every call; answer(args, stdin) decides the result.
function fakeRun(answer = () => ok()) {
  const calls = []
  const run = async (args, stdin) => {
    calls.push({ args: [...args], stdin })
    return answer(args, stdin)
  }
  return { calls, run }
}
const store = (options = {}) => new KeychainStore({ keychain: KEYCHAIN, service: SERVICE, account: OTHER_ACCOUNT, ...options })
const hexData = (stdin) => {
  const match = /(?:^|\s)-X\s+"?([0-9a-fA-F]+)"?(?:\s|$)/.exec(stdin)
  assert.ok(match, 'add command carries -X <hex>: ' + stdin)
  return Buffer.from(match[1], 'hex').toString('utf8')
}
const hasToken = (stdin, token) => new RegExp('(?:^|\\s)' + token + '(?:\\s|$)').test(stdin)
const EMPTY_TRUST = '-T ""'
const secretArgv = (calls) => calls.flatMap((c) => c.args).filter((arg) => [SECRET.clientSecret, SECRET.refreshToken].some((s) => String(arg).includes(s)))

describe('KeychainStore with an injected run', () => {
  test('describe(): exact argv without -w, scopes parsed from the comment attribute', async () => {
    const fake = fakeRun(() => ok(attributes(SERVICE, OTHER_ACCOUNT, SCOPE.readonly + ' ' + SCOPE.organize)))
    assert.deepEqual(await store({ run: fake.run }).describe(), { scopes: [SCOPE.readonly, SCOPE.organize] })
    assert.deepEqual(fake.calls.map((c) => c.args), [['find-generic-password', '-s', SERVICE, '-a', OTHER_ACCOUNT, KEYCHAIN]])
  })

  test('describe(): boundary of one scope and of all three scopes', async () => {
    for (const scopes of [[SCOPE.drafts], Object.values(SCOPE)]) {
      const fake = fakeRun(() => ok(attributes(SERVICE, OTHER_ACCOUNT, scopes.join(' '))))
      assert.deepEqual(await store({ run: fake.run }).describe(), { scopes })
    }
  })

  test('describe(): exit 44 (no item) gives null', async () => {
    assert.equal(await store({ run: fakeRun(notFound).run }).describe(), null)
  })

  test('defaults: service oauth-mcp-proxy, account gmail-self, keychain from os.userInfo().homedir even when HOME differs', async () => {
    const savedHome = process.env.HOME
    const scratch = await makeScratch()
    process.env.HOME = scratch.home
    try {
      const fake = fakeRun(notFound)
      const instance = new KeychainStore({ run: fake.run })
      // Only an existence check of the default path; its contents are never read (security is faked).
      if (!fsSync.existsSync(DEFAULT_KEYCHAIN)) return await assert.rejects(instance.describe())
      assert.equal(await instance.describe(), null)
      assert.deepEqual(fake.calls[0].args, ['find-generic-password', '-s', DEFAULT_SERVICE, '-a', ACCOUNT, DEFAULT_KEYCHAIN])
      assert.ok(!fake.calls[0].args.some((arg) => arg.includes(scratch.home)))
    } finally {
      if (savedHome === undefined) delete process.env.HOME
      else process.env.HOME = savedHome
      await scratch.cleanup()
    }
  })

  test('read(): returns the stored object; the secret is never in argv', async () => {
    const fake = fakeRun(() => ok(JSON.stringify(ITEM) + '\n'))
    assert.deepEqual(await store({ run: fake.run }).read(), ITEM)
    assert.ok(fake.calls.length >= 1)
    assert.ok(fake.calls.every((c) => c.args.includes(KEYCHAIN)), 'every call names the configured keychain')
    assert.deepEqual(secretArgv(fake.calls), [])
  })

  test('read(): exit 44 gives null', async () => {
    assert.equal(await store({ run: fakeRun(notFound).run }).read(), null)
  })

  test('read(): any other failure throws', async (t) => {
    for (const code of [EXIT.failure, 36, 51, 128]) {
      await t.test('exit ' + code, async () => {
        await assert.rejects(store({ run: fakeRun(() => ({ code, stdout: '', stderr: 'security: failure' })).run }).read())
      })
    }
  })

  test('write() (readPrompt default true): delete first, then -i with hex data, comment scopes, -T "" and no -U', async () => {
    const fake = fakeRun()
    await store({ run: fake.run }).write(ITEM)
    assert.equal(fake.calls.length, 2)
    assert.deepEqual(fake.calls[0].args, ['delete-generic-password', '-s', SERVICE, '-a', OTHER_ACCOUNT, KEYCHAIN])
    const { args, stdin } = fake.calls[1]
    assert.deepEqual(args, ['-i'])
    assert.equal(typeof stdin, 'string')
    assert.match(stdin.trimStart(), /^add-generic-password\s/)
    assert.equal(hexData(stdin), JSON.stringify(ITEM))
    for (const value of [KEYCHAIN, SERVICE, OTHER_ACCOUNT]) assert.ok(stdin.includes('"' + value + '"'), value + ' appears quoted')
    assert.ok(stdin.includes('-j "' + ITEM.scopes.join(' ') + '"'), 'scopes go into the comment')
    assert.ok(stdin.includes(EMPTY_TRUST), 'empty trusted-application list')
    assert.ok(!hasToken(stdin, '-U'), 'no -U')
    for (const secret of [SECRET.clientSecret, SECRET.refreshToken]) assert.ok(!stdin.includes(secret), 'secret only hex-encoded')
    assert.deepEqual(secretArgv(fake.calls), [])
  })

  test('write() with readPrompt false omits -T ""', async () => {
    const fake = fakeRun()
    await store({ run: fake.run, readPrompt: false }).write(ITEM)
    assert.equal(fake.calls.length, 2)
    assert.ok(!fake.calls[1].stdin.includes(EMPTY_TRUST))
    assert.equal(hexData(fake.calls[1].stdin), JSON.stringify(ITEM))
  })

  test('write() with readPrompt true explicitly behaves like the default', async () => {
    const fake = fakeRun()
    await store({ run: fake.run, readPrompt: true }).write(ITEM)
    assert.ok(fake.calls[1].stdin.includes(EMPTY_TRUST))
  })

  test('write() when no previous item exists (delete exits 44) still adds the item', async () => {
    const fake = fakeRun((args) => args[0] === 'delete-generic-password' ? notFound() : ok())
    await store({ run: fake.run }).write(ITEM)
    assert.deepEqual(fake.calls.map((c) => c.args[0]), ['delete-generic-password', '-i'])
  })

  test('write(): one scope boundary is written as a one-word comment', async () => {
    const fake = fakeRun()
    await store({ run: fake.run, readPrompt: false }).write(storedItem([SCOPE.organize]))
    assert.ok(fake.calls[1].stdin.includes('-j "' + SCOPE.organize + '"'))
  })

  test('remove(): exact argv; true when an item was deleted, false when none existed', async () => {
    const deleted = fakeRun()
    assert.equal(await store({ run: deleted.run }).remove(), true)
    assert.deepEqual(deleted.calls.map((c) => c.args), [['delete-generic-password', '-s', SERVICE, '-a', OTHER_ACCOUNT, KEYCHAIN]])
    assert.equal(await store({ run: fakeRun(notFound).run }).remove(), false)
  })

  test('service, account or keychain containing " \\ newline or carriage return are rejected before anything runs', async (t) => {
    const bad = ['a"b', 'a\\b', 'a\nb', 'a\rb', '"', '\n']
    for (const field of ['service', 'account', 'keychain']) {
      for (const value of bad) {
        await t.test(field + ' = ' + JSON.stringify(value), async () => {
          const fake = fakeRun()
          let instance
          try { instance = store({ run: fake.run, [field]: field === 'keychain' ? '/tmp/' + value + '.keychain-db' : value }) } catch { return assert.equal(fake.calls.length, 0) }
          for (const method of ['describe', 'read', 'remove']) await assert.rejects(instance[method](), method)
          await assert.rejects(instance.write(ITEM), 'write')
          assert.equal(fake.calls.length, 0, 'security never ran')
        })
      }
    }
  })

  // With the default run (real /usr/bin/security): an injected run replaces the whole security
  // invocation, so the missing-file guard is observed on the default path. The scratch path cannot
  // be any real keychain.
  test('a keychain file that does not exist → every operation throws (default run)', async () => {
    const instance = new KeychainStore({ keychain: path.join(fakeDir.dir, 'missing', 'missing.keychain-db'), service: SERVICE })
    for (const method of ['describe', 'read', 'remove']) await assert.rejects(instance[method](), method)
    await assert.rejects(instance.write(ITEM), 'write')
    assert.equal(fsSync.existsSync(path.join(fakeDir.dir, 'missing')), false, 'nothing was created')
  })

  test('ordinary punctuation (space, apostrophe, dot, dash, at) is accepted and quoted', async () => {
    const service = "my svc's.name-1"
    const account = 'user@example.test'
    const fake = fakeRun()
    await store({ run: fake.run, service, account, readPrompt: false }).write(ITEM)
    assert.ok(fake.calls[1].stdin.includes('"' + service + '"'))
    assert.ok(fake.calls[1].stdin.includes('"' + account + '"'))
  })
})

describe('KeychainStore against a throwaway keychain', { skip: KEYCHAIN_SKIP }, () => {
  let scratch, keychain
  before(async () => {
    scratch = await makeScratch()
    keychain = await createKeychain(scratch.dir)
  })
  after(async () => {
    await keychain?.destroy()
    await scratch?.cleanup()
  })
  // readPrompt false: the item is then readable by /usr/bin/security without a GUI dialog.
  const real = (service, options = {}) => new KeychainStore({ keychain: keychain.file, service, readPrompt: false, ...options })

  test('state: none → written → read back → described → removed → none', async () => {
    const service = 'ks-roundtrip'
    const s = real(service)
    assert.equal(await s.read(), null)
    assert.equal(await s.describe(), null)
    assert.equal(await s.remove(), false)
    await s.write(ITEM)
    assert.deepEqual(await s.read(), ITEM)
    assert.deepEqual(await s.describe(), { scopes: ITEM.scopes })
    assert.equal(await readRawItem(keychain.file, service), JSON.stringify(ITEM))
    assert.equal(await readComment(keychain.file, service), ITEM.scopes.join(' '))
    assert.equal(await s.remove(), true)
    assert.equal(await s.read(), null)
    assert.equal(await s.describe(), null)
    assert.equal(await s.remove(), false)
  })

  test('write() replaces an existing item (scopes and data)', async () => {
    const s = real('ks-replace')
    await s.write(storedItem(Object.values(SCOPE)))
    const next = storedItem([SCOPE.readonly], { refreshToken: '1//Second-Refresh-Token-AbCdEf' })
    await s.write(next)
    assert.deepEqual(await s.read(), next)
    assert.deepEqual(await s.describe(), { scopes: [SCOPE.readonly] })
    await s.remove()
  })

  test('default service and account are used in the given keychain', async () => {
    const s = new KeychainStore({ keychain: keychain.file, readPrompt: false })
    await s.write(ITEM)
    assert.deepEqual(await readItem(keychain.file, DEFAULT_SERVICE, ACCOUNT), ITEM)
    assert.equal(await s.remove(), true)
    assert.equal(await readRawItem(keychain.file, DEFAULT_SERVICE, ACCOUNT), null)
  })

  test('items are isolated by service and by account', async () => {
    const a = real('ks-iso-a')
    await a.write(ITEM)
    assert.equal(await real('ks-iso-b').read(), null)
    assert.equal(await real('ks-iso-a', { account: 'someone-else' }).describe(), null)
    assert.deepEqual(await a.read(), ITEM)
    await a.remove()
  })

  test('read() and describe() see an item created outside the store (hex data, scopes in the comment)', async () => {
    const service = 'ks-foreign'
    await seedItem(keychain.file, service, ITEM)
    assert.deepEqual(await real(service).read(), ITEM)
    assert.deepEqual(await real(service).describe(), { scopes: ITEM.scopes })
    await deleteItem(keychain.file, service)
  })

  test('readPrompt true: the item is written and describable without reading the secret', async () => {
    // Only attribute reads here: reading this item's data would block on a GUI prompt.
    const s = real('ks-prompt', { readPrompt: true })
    await s.write(ITEM)
    assert.deepEqual(await s.describe(), { scopes: ITEM.scopes })
    assert.equal(await readComment(keychain.file, 'ks-prompt'), ITEM.scopes.join(' '))
  })
})
