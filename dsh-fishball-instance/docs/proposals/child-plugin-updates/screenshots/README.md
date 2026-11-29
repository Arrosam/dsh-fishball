# Fishball plugins · BrowserSkill gallery

Start with the **[light comparison](comparison-light.png)** or **[dark comparison](comparison-dark.png)**. Left is today’s Plugins → Fishball tab; right is the proposed manager. Compare the same packages: Install and Restart remain in the toolbar, each manageable row still has a switch and a trash action, and exact-version updates sit alongside them. The proposed inventory also explains why a protected component has no actions.

The [current tab](../before.html) was rendered from the checked-in Fishball client with fixture data and DSH 0.2.2-rc.3 controls/styles, **not captured from a live lab**. The [interactive proposal](../index.html) and its [side-by-side viewer](../compare.html) run offline. All PNGs were captured in BrowserSkill. Progress, success, rollback and lifecycle outcomes are simulated. Nothing was installed, removed, fetched or restarted.

| View | Light | Dark |
|---|---|---|
| Current vs proposed · side by side | [Light](comparison-light.png) | [Dark](comparison-dark.png) |
| Current Plugins → Fishball (rendered from source) | [Light](before-light.png) | [Dark](before-dark.png) |
| Settings · Manage plugins opener | [Light](entry-light.png) | [Dark](entry-dark.png) |
| Full manager · install, restart, switches, removal and available updates | [Light](available-light.png) | [Dark](available-dark.png) |
| Install · choose source and package | [Light](install-light.png) | [Dark](install-dark.png) |
| Install · inspect and confirm | [Light](install-confirm-light.png) | [Dark](install-confirm-dark.png) |
| Uninstall · confirm child only | [Light](uninstall-light.png) | [Dark](uninstall-dark.png) |
| Checked · no newer recommendations | [Light](current-light.png) | [Dark](current-dark.png) |
| One update in progress | [Light](updating-light.png) | [Dark](updating-dark.png) |
| Update all in progress | [Light](batch-light.png) | [Dark](batch-dark.png) |
| Stopped batch · failing row restored and verified | [Light](failed-light.png) | [Dark](failed-dark.png) |
| Local sources · no registry updates | [Light](local-light.png) | [Dark](local-dark.png) |
| Staged updates · restart needed | [Light](restart-light.png) | [Dark](restart-dark.png) |

[Restart confirmation](confirm-dark.png) names Fishball as the only restart target. For the full list of retained actions and where to find them, see the [parity inventory](../inventory.md).

**Navigation check.** In both themes the opener and Back had identical bounding rectangles (CSS pixels): at a 1400 px viewport, x 1038, y 163, 142 × 34; at 390 px, x 255, y 140, 119 × 34.
