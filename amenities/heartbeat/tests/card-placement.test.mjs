// Requirements 1 and 2 (settings redesign): where fishball-heartbeat's card is registered (both add-on slots, order
// 10, always; the Configure page under both bundles; no Settings editor) and its head switch over DSH's plugin
// manager. The shared cases (fishball-test-helpers/addon-card registerAddonCases): EP (slots, Configure keys),
// ST (row off and not served → switch only), DT (switch × answer → requestRestart).
import { registerAddonCases } from 'fishball-test-helpers/addon-card'
import { CARD, openCard } from './support/card.mjs'

registerAddonCases({ id: 'HB-CARD', card: CARD, open: openCard, stored: { user: { intervalSeconds: 240 } } })
