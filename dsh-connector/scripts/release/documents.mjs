import { releaseDocuments } from './document-tools.mjs'
import { COMMAND, DIST_TAG, INSTALL_SETS, LAYOUT, OFFLINE, PACKAGES, PROFILE, REGISTRY, SDKS } from './constants.mjs'

const { fence, add, offlineAdd, write } = releaseDocuments({ COMMAND, LAYOUT, OFFLINE, PROFILE })

function installBlocks(set, packages) {
  const manifests = INSTALL_SETS[set].map((key) => packages[key].manifest)
  return [
    fence([add(manifests.map(({ name, version }) => name + '@' + version))]),
    'Offline, from this folder:',
    fence(offlineAdd(manifests.map(LAYOUT.tarball))),
  ].join('\n\n')
}

function installMarkdown(packages) {
  return `# DSH Connector ${packages.connector.manifest.version}: install and uninstall

Supported: DeepSeek Harness (DSH) ${SDKS.join(' and ')}.

## Managed DSH (connector + connector UI components, with dsh-connector-adapter)

The connector bundles the amenity and loads it; remove an older \`dsh-connector-amenities\` first
(\`dsh plugin --profile ${PROFILE} remove dsh-connector-amenities\`): it would insert the same rows and DSH would not start.

${installBlocks('managed', packages)}

## The amenity on its own

Install dsh-connector-adapter either through the connector or on its own, not both: each would insert the same rows.

${installBlocks('adapter', packages)}

dsh-connector-watchdog was removed (owner decision, PS1-ADVISOR): if an older one is installed on its own, remove it
(\`dsh plugin --profile ${PROFILE} remove dsh-connector-watchdog\`); supervision is done by Fishball's session hierarchy.
`
}

function publishMarkdown(packages) {
  const lines = PACKAGES.map((entry) => 'npm publish ' + LAYOUT.tarball(packages[entry.key].manifest) + ' --tag ' + DIST_TAG + ' --access public --registry ' + REGISTRY)
  return `# DSH Connector ${packages.connector.manifest.version}: publish

Run from this release folder:

${fence(lines)}
`
}

export function writeDocuments(out, packages) {
  write(out, () => installMarkdown(packages), () => publishMarkdown(packages))
}
