import { releaseDocuments } from '../../../dsh-connector/scripts/release/document-tools.mjs'
import { COMMAND, DIST_TAG, INSTALL_SETS, LAYOUT, OFFLINE, PACKAGES, PROFILE, REGISTRY, SDKS, VERSION } from './constants.mjs'

const { fence, add, offlineAdd, write } = releaseDocuments({ COMMAND, LAYOUT, OFFLINE, PROFILE })

function installMarkdown(packages) {
  const name = packages.instance.manifest.name
  return `# Fishball Instance ${VERSION}: install and uninstall

Supported: DeepSeek Harness (DSH) ${SDKS.join(' and ')}.

Install alongside \`dsh-agent-connector\` (its Embed UI ships inside it):

${fence([add([name + '@' + VERSION])])}

Offline, from this folder:

${fence(offlineAdd([LAYOUT.tarball(name, VERSION)]))}
`
}

function publishMarkdown(packages) {
  const lines = PACKAGES.map((entry) => 'npm publish ' + LAYOUT.tarball(packages[entry.key].manifest.name, VERSION) + ' --tag ' + DIST_TAG + ' --access public --registry ' + REGISTRY)
  return `# Fishball Instance ${VERSION}: publish

Run from this release folder:

${fence(lines)}
`
}

export function writeDocuments(out, packages) {
  write(out, () => installMarkdown(packages), () => publishMarkdown(packages))
}
