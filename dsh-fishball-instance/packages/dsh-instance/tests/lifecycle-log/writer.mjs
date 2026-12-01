/**
 * The second process of the concurrency cases (the child's side of lifecycle.log): it imports
 * lifecycleLog by path, prints `ready`, waits for `go` on stdin so both processes start their
 * burst together, then appends `count` tagged lines at once and exits 0.
 * Arguments: <files.js path> <paths.root> <prefix> <count> <limit>.
 * files.js imports only Node builtins and its own constants, so no SDK binding is needed here.
 */
import { pathToFileURL } from 'node:url'
import { CONCURRENT, SEQ, tag } from './constants.mjs'

const [module, root, prefix, count, limit] = process.argv.slice(2)
const { lifecycleLog } = await import(pathToFileURL(module).href)
process.stdout.write(CONCURRENT.ready + '\n')
process.stdin.once('data', async () => {
  await Promise.all(Array.from({ length: Number(count) }, (_, n) => lifecycleLog({ root }, SEQ.code, Number(limit), tag(prefix, n))))
  process.exit(0)
})
