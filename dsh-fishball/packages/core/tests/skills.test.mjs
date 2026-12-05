// fishball-core's private Skills (src/manager/skills.js, skills-store.js), registered once on the current
// DSH (fishball-test-helpers/dsh DSH_VERSION), one row per distinct scenario naming every requirement id
// it is the oracle of, by business area. See skills/README.md.
import { CATALOG } from './skills/catalog.mjs'
import { SkillsCaseHelper } from './skills/fixtures.mjs'
import { LIBRARY } from './skills/library.mjs'
import { MUTATIONS } from './skills/mutations.mjs'

new SkillsCaseHelper().register(CATALOG, LIBRARY, MUTATIONS)
