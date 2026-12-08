# Fishball footer entry icon: review screenshots

Branch `fishball-footer-logo` (fix 0434e6ea, tests 4281ad15). Real captures, not mock-ups: lab slot dev-1
(reinstalled from this worktree at 4281ad15, local model provider), Fishball child page opened directly through
the connector's admit route in BrowserSkill's incognito Agent Window, 1920×1888 viewport, dark theme. The
footer entry is bottom-left ("Fishball", above "Settings").

| File | State | DOM check at capture |
|---|---|---|
| 01-footer-fish-desktop.png | Wide sidebar, Logo = Fishball (default) | footer svg 16px, viewBox 0 0 24 24, fish body + #EC0A6E eye |
| 02-footer-whale-deepseek.png | Logo switched to DeepSeek in Settings ▸ Fishball ▸ Sidebar logo, no reload | footer svg 16px, DSH FishLogo (viewBox 0 0 23.16 17.04) |
| 03-footer-fish-collapsed-18px.png | Sidebar collapsed, Logo switched back to Fishball, no reload | footer svg 18px, fish |

The Logo setting was left on Fishball (the default) afterwards.
