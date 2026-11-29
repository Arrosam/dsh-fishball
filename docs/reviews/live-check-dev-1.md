# dev-1 live check: questions-merged-send (2026-11-30, Pacific/Auckland)

Slot: dev-1 (http://localhost:46102, signed in with <admission-link>). Model: agnes-2.5-flash.
Note: BrowserSkill screenshots were taken and inspected in the session, but this harness deletes the
temporary PNG before a shell copy can run, so no PNG could be stored here. This file records what
was observed instead.

## Baseline (generation 38, staging caa3a0f2, worktree unchanged)
- Fishball filed 2 cards (q1 Colour + q2 Size; q3 Fruit + q4 Pet).
- Confirm on Colour: no POST (staging's panel-wide marking); row marked.
- Footer "Send answered questions" with 1 of 4: one POST (200), Fishball got "Answered: Pick a colour → Red".
- Remaining 3 confirmed (Fishball idle): 2 POSTs, one per card; Fishball got 2 separate messages and
  answered each ("q2 Size: Large (Card 1 complete)", then card 2). On an idle manager nothing was lost;
  the loss needs a reply queued behind a running turn that then stops or errors (see docs/reviews).

## Rework (generation 40, worktree uncommitted rework of questions-merged-send)
- Fishball filed 3 cards (q1+q2, q3, q4): 4 rows.
- B1: Confirm Colour -> 0 POSTs; row shows "Red"; focus jumped to Size; footer enabled.
- Undo on Colour: row pending again, draft keeps Red (radio checked), focus on Confirm, footer disabled.
- Marked Colour=Red and Fruit=Pear, reloaded the page: both marks still shown (progress 2/4).
- B2: footer with 2 of 4 marked across 2 cards -> ONE Fishball user message
  "Answered: Pick a colour → Red / Answered: Pick a fruit → Pear"; Fishball replied naming both cardIds;
  Size and Pet stayed pending, footer disabled.
- B3 while busy: started a 40 s shell task in Fishball, then confirmed Size=Large and Pet=Dog during
  the turn (completes the last own rows, so the combined send fired at once). Nothing was injected
  into the running turn; right after it finished, ONE message "Answered: Pick a size → Large /
  Answered: Pick a pet → Dog" arrived as its own turn and Fishball replied naming both cards.
  Pile empty afterwards.

## Lab notes
- 127.0.0.1:46102 gave HTTP 431 (too many cookies for 127.0.0.1 across lab ports); localhost works.
- After each reinstall the Fishball pane sometimes stayed on "Preparing Fishball…" / "checking" until a
  later reload; onboarding/state reported completed. Not related to this change (pre-existing lab flake).
- I accidentally unpinned the Fishball sidebar entry once on gen 38 and re-pinned it.
