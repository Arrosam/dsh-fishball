/**
 * The macOS Keychain item holding one sign-in: { version, clientId, clientSecret, refreshToken, scopes }.
 * Only /usr/bin/security is used (no native module). The secret never appears in a command's argv: a
 * write runs `security -i` and sends its command, with the data hex-encoded, on stdin.
 *
 * Access list: by default the item trusts NO application (`-T ""`), so every read shows macOS's
 * "security wants to use your confidential information" prompt. Reason: by default an item trusts its
 * creator, here /usr/bin/security, and any process of this user (an agent's `run_code` or shell
 * included; DSH's read-only sandbox denies only file writes) could then read the refresh token
 * silently with `security find-generic-password -w`. The proxy reads the item once per `serve`
 * process, so the user approves each start; "Always Allow" would trust /usr/bin/security again and
 * must not be used. Deleting needs no approval, so a replacement deletes and adds (an in-place update
 * of a no-trust item would prompt). `readPrompt: false` (throwaway test keychains) keeps the default
 * creator trust.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { KEYCHAIN, OAUTH } from './constants.js'
import { joinScopes } from './policy.js'
import { MESSAGES } from './messages.js'

/**
 * Spawn /usr/bin/security; resolves with its exit code and output.
 * @param {string} keychain - the keychain file the command names. It must exist: for a missing file
 *   `security` waits on a system dialog instead of failing, so this rejects without running.
 */
export function runSecurity(args, stdin, keychain) {
  if (!existsSync(keychain)) return Promise.reject(new Error(MESSAGES.keychainMissing(keychain)))
  return new Promise((resolve, reject) => {
    const child = spawn(KEYCHAIN.command, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk })
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk })
    child.on('error', reject)
    child.on('close', (code) => resolve({ code: code ?? KEYCHAIN.signalledExit, stdout, stderr }))
    child.stdin.end(stdin ?? '')
  })
}
export const defaultKeychain = () => path.join(os.userInfo().homedir, ...KEYCHAIN.loginKeychain)

// JSON.stringify keeps non-ASCII characters; `security -w` prints non-ASCII data as hex, so escape them.
const asciiJson = (value) => JSON.stringify(value).replace(/[\u0080-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))

// Scope URLs never contain a quote or backslash; anything else is dropped rather than written raw.
const scopesComment = (record) => joinScopes((record.scopes ?? []).filter((scope) => !KEYCHAIN.unsafeValue.test(scope) && !scope.includes(OAUTH.scopeSeparator)))

function failure(operation, result) {
  return new Error(MESSAGES.keychainFailed(operation, result.code, result.stderr.trim()))
}

export class KeychainStore {
  /**
   * @param {object} [options]
   * @param {string} [options.keychain] - absolute keychain file; default the user's login keychain.
   * @param {string} [options.service] - item service name.
   * @param {string} [options.account] - item account (the profile id).
   * @param {boolean} [options.readPrompt] - items written by this store trust no application (default true).
   * @param {(args: string[], stdin?: string) => Promise<{code: number, stdout: string, stderr: string}>} [options.run]
   * @throws when a value contains a quote, backslash or line break.
   */
  constructor({ keychain = defaultKeychain(), service = KEYCHAIN.service, account = KEYCHAIN.defaultAccount, readPrompt = true, run = (args, stdin) => runSecurity(args, stdin, keychain) } = {}) {
    for (const [name, value] of Object.entries({ keychain, service, account })) {
      if (typeof value !== 'string' || value === '' || KEYCHAIN.unsafeValue.test(value)) throw new Error(MESSAGES.keychainValue(name))
    }
    Object.assign(this, { keychain, service, account })
    this.run = run
    this.readPrompt = readPrompt
  }

  /**
   * Run one item command (`security <subcommand> -s <service> -a <account> [...extra] <keychain>`).
   * @returns {Promise<{code: number, stdout: string, stderr: string}|null>} null when no item exists.
   * @throws on any other failure.
   */
  async item(subcommand, operation, extra = []) {
    const result = await this.run([subcommand, '-s', this.service, '-a', this.account, ...extra, this.keychain])
    if (result.code === KEYCHAIN.notFoundExit) return null
    if (result.code !== 0) throw failure(operation, result)
    return result
  }

  /** @returns {Promise<object|null>} the stored sign-in, or null when there is none (shows the read prompt). */
  async read() {
    const result = await this.item(KEYCHAIN.find, 'read', [KEYCHAIN.printSecret])
    if (!result) return null
    try { return JSON.parse(result.stdout.trim()) } catch { throw new Error(MESSAGES.notARecord) }
  }

  /**
   * The stored scopes without reading the secret (so without the read prompt): they are kept in the
   * item's comment attribute as well.
   * @returns {Promise<{scopes: string[]}|null>} null when there is no item.
   */
  async describe() {
    const result = await this.item(KEYCHAIN.find, 'lookup')
    if (!result) return null
    const comment = KEYCHAIN.commentAttribute.exec(result.stdout)?.[1] ?? ''
    return { scopes: comment.split(OAUTH.scopeSeparator).filter(Boolean) }
  }

  /**
   * Store (or replace) the sign-in. A replaced item's refresh token is not revoked: at Google that
   * would revoke the whole grant of this client, including the new token. It is no longer stored.
   */
  async write(record) {
    const replaced = await this.remove()
    const hex = Buffer.from(asciiJson(record), 'utf8').toString('hex')
    const trust = this.readPrompt ? KEYCHAIN.trustNone + ' ' : ''
    const command = KEYCHAIN.add + ' -s "' + this.service + '" -a "' + this.account + '" ' + trust + '-j "' + scopesComment(record) + '" -X "' + hex + '" "' + this.keychain + '"\n'
    const result = await this.run([KEYCHAIN.interactive], command)
    if (result.code !== 0) {
      const error = failure('write', result)
      if (replaced) error.message = MESSAGES.oldSignInRemoved + error.message
      throw error
    }
  }

  /** @returns {Promise<boolean>} whether an item was deleted. */
  async remove() {
    return await this.item(KEYCHAIN.delete, 'delete') !== null
  }
}