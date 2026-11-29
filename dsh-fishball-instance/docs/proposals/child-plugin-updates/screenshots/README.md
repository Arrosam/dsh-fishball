# Plugins · Installed and Fishball

Open the [interactive comparison](../compare.html) or [single Plugins page](../index.html). Each PNG shows **Installed on the left** and **Fishball on the right** at equal width in the same theme. The captions and state selector are outside the pages; they are not part of DSH.

| Fishball state | What to look for | Light | Dark |
|---|---|---|---|
| Updates available | Exact-version buttons appear on eligible cards only. | [PNG](tabs-available-light.png) | [PNG](tabs-available-dark.png) |
| Up to date | No eligible newer version; no per-card Update button. | [PNG](tabs-current-light.png) | [PNG](tabs-current-dark.png) |
| Update all in progress | The list heading reports the active step of the serial batch. | [PNG](tabs-batch-light.png) | [PNG](tabs-batch-dark.png) |
| Update failed | The list reports where the batch stopped and what was restored. | [PNG](tabs-failed-light.png) | [PNG](tabs-failed-dark.png) |
| Restart needed | Verified changes wait for the existing Restart action. | [PNG](tabs-restart-light.png) | [PNG](tabs-restart-dark.png) |
| Local plugin | An owner-added local package retains management controls, not a registry Update button. | [PNG](tabs-local-light.png) | [PNG](tabs-local-dark.png) |

The Plugins heading, subtitle/help, tab selector and selected panel belong to DSH. The main-profile toolbar is conditional in the stock page: it belongs on Installed, **not** on Fishball. Restart and Install for Fishball remain inside the Fishball panel. No additional navigation or changes to instance settings are proposed.

These are BrowserSkill captures of local fixture pages based on DSH 0.2.2-rc.3, not screenshots of a live profile. The original Fishball panel, before adding updates: [light](before-light.png) · [dark](before-dark.png). The [source inventory](../inventory.md) identifies the owner of each control. No registry, pnpm, install, uninstall, rollback, restart or settings service is invoked.
