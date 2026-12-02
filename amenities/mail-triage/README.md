# Fishball mail triage — experimental shadow backend

This private workspace is not installed by the Fishball bundle. There is no UI, no notification registration and no live wake mode. Use only synthetic mail and stub model adapters for these phases.

## Config and recovery

The child plugin row defaults to `mode: off`. In an isolated composition, set `mode: shadow`, `host`, `port`, `user`, the named DSH `credentialRef`, and the owner's explicit IANA `timeZone`. Only `INBOX` is supported. `pollIntervalSeconds` defaults to 30 (15–600); `digestTime` defaults to `09:00`. Config is read on row activation; reapply the isolated row for changes. First successful attachment starts above the existing high-water mark; restart resumes the stored UID frontier. Authentication/certificate failures require fixing the binding and reattaching it. Do not put credentials in the row, logs or command arguments.

The selected `route: {provider, model}` is exact. rc.3's public DSH prepared-call handle does not attest its physical destination. The default row **does not dispatch email content to stock provider routes**: the classifier port requires a trusted code-side attestation for the exact prepared call, plus matching `disclosure: {provider, model, destination}` if external. Direct synthetic port fixtures can attest fake routes; there is no config bypass or fallback. An unavailable or unverified model still allows header-only discovery and held digests in shadow.

Use the local, read-only command `node amenities/mail-triage/status.js ABSOLUTE_STATE_DIR HOST PORT LOGIN INBOX [EMAIL_ID]`. Give the isolated child's `fishball-mail-triage` state directory explicitly; the command does not find a default home or access IMAP. Counts, latest digest and typed watch/model status help diagnose errors without a Fishball turn. The optional lookup yields stored header/UID data, not the body; the UID is valid only with its recorded UIDVALIDITY. Treat output as private and untrusted. The saved batch journal shows what would have been sent; capped history evictions are counted. Pending/held mail is never expired silently.

The manager-only rule tools are `mail_triage_get_rules` and `mail_triage_set_rules`. A write is bound to a current direct user message containing `Confirm mail triage rule revision N: ` followed by the exact JSON string. Use the current revision; `""` clears the instruction. Neither tool can change a route or request a wake.
