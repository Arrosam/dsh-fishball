# Reopen a task

[Static comparison](index.html) · [Full screenshot](comparison.png). Open the HTML directly; no server or task data is needed.

**Recommend A, the undo arrow.** The left-pointing head and bent stem read as “take this task back.” At 16 px the outline stays open, unlike Drop’s rectangular tray. It works on both Done and Dropped without relying on the green or gray card treatment.

| Candidate | What changes at card size |
| --- | --- |
| **A · Undo arrow** | Uses the DSH regular left chevron as its arrowhead, with a single curved stem. The stem distinguishes it from the adjacent disclosure chevron. |
| B · Reverse loop | Mirrors the DSH regular Refresh glyph. Distinct from Drop, but the near-circle still suggests reloading the board. |
| C · Swept arrow | Mirrors the DSH regular Share glyph. The wider head reads as a return, but can also suggest replying to a task. |

**Keep the controls, change only the glyph.** Keep the existing 28 px slot, 16 px icon, inherited color, localized accessible name and tooltip (“Reopen task” in English). Keep the labeled **Approve** immediately before **Drop** on awaiting-review cards; neither belongs in the closed row. The reference card shows both unchanged.

**Source:** [board.css](board.css) snapshots the stylesheet emitted by [the staging client](../../../client.js) at `161c61c`, with line breaks added. The inline SVGs use default DSH UI Primitives 0.2.2-rc.3 artwork; A adds a stem at the same 1-unit Regular weight. [theme.css](theme.css) scopes the DSH light/dark tokens to separate panels. Buttons are inert; native titles stand in for the host tooltips.
