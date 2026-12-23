# Connector test support

- [settings-world.mjs](<settings-world.mjs>): the connector's settings pages (its client.js and real chunks) in a
  scripted DSH page: slots, locale, configForms, the plugin manager, the model catalog and the connector's settings
  routes (phone/qr included), answered from the world; optionally a manual clock for the page's timers, and recorders
  of its console, storage, location and clipboard. Used by the settings-page and amenities-settings areas.
- [manual-clock.mjs](<manual-clock.mjs>): that clock, on its own; also used by ../../ui/tests/draw.
- [settings-constants.mjs](<settings-constants.mjs>): its vocabulary (DSH contracts, the connector's page surfaces,
  the design's English words).
