// Requirement 1 (settings redesign): where fishball-mail-triage's card is registered (both add-on slots, order 40,
// always; the Configure page under its own bundle only; no Settings editor). The shared cases
// (fishball-test-helpers/addon-card registerAddonCases): EP (slots, Configure key). The design's mail triage card has
// no plugin switch (its header shows the running state; Mode Off is its off state; the lead, 2026-12-06), so the
// row-switch cases do not apply.
import { registerAddonCases } from 'fishball-test-helpers/addon-card'
import { CARD, WITH_MODEL, openCard } from './support/card.mjs'

registerAddonCases({ id: 'MT-CARD', card: CARD, open: openCard, stored: { saved: WITH_MODEL }, rowSwitch: false })
