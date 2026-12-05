// The adapter's staged card on its Configure page (the same card as the connector page's Advanced → Adapter): the
// client metadata URL (https only; empty unsets) and the connectors to sign in to (a name and an MCP URL each; one
// entry per name; https, or http on loopback). Techniques: EP of the metadata URL, a decision table of a new
// server entry (accepted / refused, with the phrase), a state transition of the list (add → save; remove → save).
// Registered once per DSH version of the run.
import assert from 'node:assert/strict'
import { caseTest, forEachVersion } from 'dsh-connector-test-helpers/cases'
import { PAGE, WORD } from '../support/settings-constants.mjs'
import { set, unset } from '../support/staged.mjs'
import { ROW, memberCard, openConfigure } from './page.mjs'

const SAVED = Object.freeze({ clientMetadataUrl: 'https://owner.example/cimd.json', servers: Object.freeze([Object.freeze({ serverName: 'office', url: 'https://office.example/api/agent/mcp' })]) })
const NAME_MAX = 32
const server = (serverName, url) => ({ serverName, url })

async function adapter(t, sdk, values = SAVED) {
  const { w, v } = await openConfigure(t, sdk, ROW.adapter, structuredClone(values))
  const card = memberCard(w, v, PAGE.card.adapter, ROW.adapter)
  const entries = () => v.byAttr(PAGE.attr.adapterServer, undefined, card.card())
  /** Add a server entry and fill it. */
  const add = async ({ serverName, url }) => {
    await v.press(v.button(WORD.add, card.card()))
    // Each keystroke renders the list again, so the new entry is found afresh for each field.
    await v.type(v.field(WORD.serverName, entries().at(-1)), serverName)
    await v.type(v.field(WORD.mcpUrl, entries().at(-1)), url)
  }
  return { w, v, card, entries, add }
}

forEachVersion((sdk) => {
  for (const [typed, expected] of [['https://new.example/cimd.json', [set(['clientMetadataUrl'], 'https://new.example/cimd.json')]], ['', [unset(['clientMetadataUrl'])]]]) {
    caseTest(sdk, 'AD-EP-01', 'metadata URL ' + JSON.stringify(typed), `client metadata URL ${JSON.stringify(typed)} → Save writes ${JSON.stringify(expected)}`, async (t) => {
      const { card } = await adapter(t, sdk)
      await card.type(WORD.metadataUrl, typed)
      await card.save()
      assert.deepEqual(card.writes(), [expected])
    })
  }
  for (const [label, typed, phrase] of [['http', 'http://owner.example/cimd.json', WORD.invalid.useHttps], ['not a URL', 'owner cimd', WORD.invalid.notUrl]]) {
    caseTest(sdk, 'AD-EP-01', 'metadata URL ' + label, `client metadata URL "${typed}" → "${phrase}", nothing written`, async (t) => {
      const { card } = await adapter(t, sdk)
      await card.type(WORD.metadataUrl, typed)
      await card.save()
      assert.deepEqual([card.phrases(), card.writes()], [[phrase], []])
    })
  }

  for (const [label, entry, phrase] of [
    ['https', server('lab', 'https://lab.example/api/agent/mcp'), null],
    [NAME_MAX + '-character name', server('n'.repeat(NAME_MAX), 'https://lab.example/api/agent/mcp'), null],
    ['http on 127.0.0.1', server('local', 'http://127.0.0.1:4123/api/agent/mcp'), null],
    ['http on localhost', server('local', 'http://localhost:4123/api/agent/mcp'), null],
    ['http on [::1]', server('local', 'http://[::1]:4123/api/agent/mcp'), null],
    ['empty name', server('', 'https://lab.example/api/agent/mcp'), WORD.listInvalid],
    [(NAME_MAX + 1) + '-character name', server('n'.repeat(NAME_MAX + 1), 'https://lab.example/api/agent/mcp'), WORD.listInvalid],
    ['a space in the name', server('my lab', 'https://lab.example/api/agent/mcp'), WORD.listInvalid],
    ['a duplicate name', server(SAVED.servers[0].serverName, 'https://lab.example/api/agent/mcp'), WORD.listUnique],
    ['http off loopback', server('lab', 'http://lab.example/api/agent/mcp'), WORD.invalid.useHttps],
    ['no URL', server('lab', ''), WORD.invalid.notUrl],
  ]) {
    caseTest(sdk, 'AD-DT-01', label, `a new connector entry with ${label} → ${phrase ? '"' + phrase + '", nothing written' : 'Save writes the whole list with it'}`, async (t) => {
      const { card, add } = await adapter(t, sdk)
      await add(entry)
      await card.save()
      assert.deepEqual(card.writes(), phrase ? [] : [[set(['servers'], [...SAVED.servers, entry])]])
      if (phrase) assert.deepEqual(card.phrases(), [phrase])
    })
  }

  caseTest(sdk, 'AD-ST-01', 'remove', 'the last entry removed → Save writes an empty list; an added entry then Discard leaves the saved list and writes nothing', async (t) => {
    const { v, card, entries, add } = await adapter(t, sdk)
    await add(server('lab', 'https://lab.example/api/agent/mcp'))
    await card.discard()
    assert.deepEqual([entries().length, card.writes()], [SAVED.servers.length, []])
    await v.press(v.button(WORD.remove, entries()[0]))
    await card.save()
    assert.deepEqual(card.writes(), [[set(['servers'], [])]])
  })
})
