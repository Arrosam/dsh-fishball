/**
 * The patch rows the spike adds to a DSH profile: content search switched on (owner decision Q1, the
 * row core's patch will ship in B8), the spike's agent preset with DSH's agent search tools (Q2, the
 * preset-scoping question of G0-4) and the probe row. `node rows.mjs <phase> <out>` prints them as
 * YAML flow items for a lab profile's cordis.patch.yml.
 */
import path from 'node:path'
import { SPIKE } from './constants.mjs'

export function spikeRows({ phase, out }) {
  return [
    { id: 'session-query-sqlite', config: { path: ':memory:', openAt: 'first-search' } },
    {
      insert: [
        {
          id: 'preset-history-spike', name: '@deepseek-ai/dsh-agent-preset',
          config: {
            id: SPIKE.preset, name: 'History spike', order: 999,
            plugins: [
              { id: 'tool-session-query', name: '@deepseek-ai/dsh-tool-session-query' },
              { id: 'compaction', name: 'cordis:group', group: true, isolate: { compaction: true }, config: [{ id: 'compaction-basic', name: '@deepseek-ai/dsh-compaction-basic', config: { auto: false } }] },
            ],
          },
        },
        { id: 'history-spike-probe', name: path.join(import.meta.dirname, 'probe-row.mjs'), config: { phase, out } },
      ],
    },
  ]
}

if (import.meta.filename === process.argv[1]) {
  const [phase, out] = process.argv.slice(2)
  for (const row of spikeRows({ phase, out })) console.log('- ' + JSON.stringify(row))
}
