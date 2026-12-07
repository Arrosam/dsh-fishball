// Child process for store-recovery: holds one account store lease until the parent says so.
import { source } from './support/source.mjs'
const { openShadowStore } = await source('src/store.js')

const [directory, binding] = process.argv.slice(2)
const store = await openShadowStore(directory, JSON.parse(binding))
process.once('message', async () => {
  await store.close()
  process.send('released', () => process.disconnect())
})
process.send('acquired')
