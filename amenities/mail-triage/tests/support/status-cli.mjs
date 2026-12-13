/**
 * The operator lookup CLI (status.js) run as its own process, bound to the current DSH.
 *
 * status.js reads the store through src/store.js, which imports the DSH peer
 * `@deepseek-ai/dsh-atomic-write`; installed in a DSH profile that peer resolves beside the plugin, but
 * the repository does not install it. This entry imports status.js through ./source.mjs, so the same
 * CLI code runs with its DSH imports bound; status.js reads its arguments from process.argv as when it
 * is run directly (`node <this file> DIR HOST PORT LOGIN INBOX [EMAIL_ID]`).
 */
import { source } from './source.mjs'

await source('status.js')
