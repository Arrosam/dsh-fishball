import { releaseDocuments } from '../../../dsh-connector/scripts/release/document-tools.mjs'
import { COMMAND, DIST_TAG, INSTALL_SETS, LAYOUT, OFFLINE, PACKAGES, PROFILE, REGISTRY, SDKS, VERSION } from './constants.mjs'

const { fence, add, offlineAdd, write } = releaseDocuments({ COMMAND, LAYOUT, OFFLINE, PROFILE })

function installBlocks(set, name) {
  const keys = INSTALL_SETS[set]
  return [
    fence([add(keys.map((key) => name(key) + '@' + VERSION))]),
    'Offline, from this folder:',
    fence(offlineAdd(keys.map((key) => LAYOUT.tarball(name(key), VERSION)))),
  ].join('\n\n')
}

function installMarkdown(packages) {
  const name = (key) => packages[key].manifest.name
  return `# Fishball ${VERSION}: install and uninstall

Supported: DeepSeek Harness (DSH) ${SDKS.join(' and ')}.

## Standalone Fishball DSH

\`fishball-core\` includes \`fishball-ui\` and bundles and loads \`${name('heartbeat')}\`, \`${name('taskboard')}\` and
\`${name('consultant')}\`. Remove an older \`fishball-amenities\` first (\`dsh plugin --profile ${PROFILE} remove fishball-amenities\`):
it would insert the same rows and DSH would not start.

${installBlocks('standalone', name)}

## One amenity on its own

Install an amenity either through fishball-core or on its own, not both: each would insert the same rows.

${name('heartbeat')}:

${installBlocks('heartbeat', name)}

${name('taskboard')}:

${installBlocks('taskboard', name)}

${name('consultant')}:

${installBlocks('consultant', name)}

When provided by fishball-core, Consultant can be disabled as a row, not removed separately.
Consultant runs a tool-less subagent inside Fishball; choose its model in Plugins → fishball-consultant.

For the DSH-side connector plugins, see the \`dsh-connector\` repository. For running Fishball as a hosted child inside your main DSH, see the \`dsh-fishball-instance\` repository.
`
}

function publishMarkdown(packages) {
  const lines = PACKAGES.map((entry) => 'npm publish ' + LAYOUT.tarball(packages[entry.key].manifest.name, VERSION) + ' --tag ' + DIST_TAG + ' --access public --registry ' + REGISTRY)
  return `# Fishball ${VERSION}: publish

Run from this release folder:

${fence(lines)}
`
}

export function writeDocuments(out, packages) {
  write(out, () => installMarkdown(packages), () => publishMarkdown(packages))
}
