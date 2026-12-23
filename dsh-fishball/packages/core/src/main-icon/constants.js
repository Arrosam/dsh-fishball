/**
 * Values of main's self-drawn icon in core (amenities/taskboard/docs/project-icon.md "Main identity to
 * core and the connector"). The taskboard owns the icon and its strict SVG rules; core only keeps the
 * latest value it was given, so these are the shape checks it applies before keeping one.
 */
export const MAIN_ICON = Object.freeze({
  /** embed-UI's `identity.set` arguments: the drawing, and the look an older connector's schema does not have (look.js). */
  argument: Object.freeze({ icon: 'icon', look: 'appearance' }),
  /** `fishballInstance.mainIcon` (contracts index.d.ts `FishballInstance.mainIcon`). */
  member: 'mainIcon',
  /**
   * How long core waits for a board's word: from when one can attach (it hands over what it has at once, none
   * included), and again from when one detaches. Without a board no word comes.
   */
  boardWaitMs: 5000,
  /**
   * Whether a board stands behind the value: it has `spoken` and is attached; one is `awaited`; or none came in time
   * (`absent`). The strip frame carries the word (status/status.js); the browser parts restate it (ui/src/main-appearance.js).
   */
  board: Object.freeze({ spoken: 'spoken', awaited: 'awaited', absent: 'absent' }),
  /** The fields a value may carry (p_default's three); any other key makes it malformed. */
  fields: Object.freeze(['drawnIcon', 'iconColor', 'iconRevision']),
  /** A drawn icon's `viewBox`: `[minX, minY, size, size]`. */
  viewBoxLength: 4,
  /** The palette keys (the taskboard's PROJECT_DRAWN.colors): an unknown colour would be refused by every connector. */
  colors: Object.freeze(['blue', 'amber', 'violet', 'mint']),
})
