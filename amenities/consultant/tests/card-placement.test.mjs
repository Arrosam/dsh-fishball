// Requirements 1 and 2 (settings redesign): where fishball-consultant's card is registered (both add-on slots, order
// 20, always; the Configure page under both bundles; no Settings editor) and its head switch over DSH's plugin
// manager. The shared cases (fishball-test-helpers/addon-card registerAddonCases): EP (slots, Configure keys),
// ST (row off and not served → switch only), DT (switch × answer → requestRestart).
import { registerAddonCases } from 'fishball-test-helpers/addon-card'
import { CARD, MODEL, openCard } from './support/card.mjs'

registerAddonCases({ id: 'CO-CARD', card: CARD, open: openCard, stored: { model: { ...MODEL['m-think'].route, reasoningEffort: 'low' } } })
