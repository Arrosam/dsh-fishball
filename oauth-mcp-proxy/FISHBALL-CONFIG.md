# Proposed Fishball child configuration (NOT APPLIED)

This is the change that connects Fishball to Gmail through oauth-mcp-proxy. It needs your approval
before anyone applies it. Nothing in this branch writes it.

## Where it goes

Fishball's hosted child is a separate DSH with its own home, so the change goes in **its** profile
patch, not in your main DSH:

```
<DSH_HOME>/fishball/runtime/dsh-home/profiles/fishball/cordis.patch.yml
```

(`<DSH_HOME>` is your main DSH home, normally `~/.dsh`; the child's home is
`<DSH_HOME>/fishball/runtime/dsh-home` and its profile is `fishball`, per dsh-instance's
`pathsFor`). The child's Web bundle already mounts `@deepseek-ai/dsh-mcp-manager` as row
`mcp-manager`. This adds one server to that row.

If the file already has an `- id: mcp-manager` row, merge `servers.gmail` into it instead: a patch's
`config` replaces the row's whole config. Then restart Fishball (DSH → Plugins → Fishball instance →
Restart).

## The change

```yaml
# Gmail for Fishball through oauth-mcp-proxy (Gmail MCP self mode: no send/reply/forward tools).
# The proxy holds the Google sign-in in the macOS login keychain and forwards only allow-listed tools.
- id: mcp-manager
  config:
    servers:
      gmail:
        transport: stdio
        # Absolute paths: the child runs with its own PATH/HOME, and an absolute node avoids PATH lookups.
        command: /opt/homebrew/bin/node
        args:
          - <PROXY_DIR>/bin/oauth-mcp-proxy.mjs
          - serve
          # The child's HOME is private (<runtime>/os-home); the proxy finds your login keychain through
          # os.userInfo(), and this makes the choice explicit.
          - --keychain
          - /Users/samuel/Library/Keychains/login.keychain-db
        # Tool calls wait for Google, and the first one also for your Keychain "Allow" click.
        toolCallTimeoutMs: 120000
        enabled: true
```

`<PROXY_DIR>` must be a stable, trusted copy of this package outside any agent workspace, for example
`/Volumes/SSD1/GitHub/dsh-fishball/oauth-mcp-proxy` once this branch is merged into the main
checkout's staging. Do not point it at a worktree that will be removed.

## What Fishball then sees

DSH names the tools `mcp__gmail__<tool>`:
- read-only sign-in: `search_threads`, `get_thread`, `get_message`, `list_labels`, `list_drafts`, `get_draft`, `list_filters`;
- `--drafts` adds `create_draft`;
- `--organize` adds `label_thread`, `unlabel_thread`, `label_message`, `unlabel_message`, `update_message_labels`.

No send, reply, forward, trash, spam or filter-creation tool exists in this path.

## Open points to confirm before applying

1. **Fishball's tool façade.** fishball-core's DESIGN §6.3 says "no raw `mcp__…` tool reaches the
   model" for connector tools. `mcp-manager` registers global tools that the manager agent inherits.
   It has not been checked yet whether the manager session (its preset, the PTC executor and core's
   restrictions) exposes them. If it does not, a small core change is needed, which is a separate,
   approved design change. Verify in an isolated lab instance (dev-1/dev-2) before the real one.
2. **Approval policy.** Fishball runs with approval `ask`. MCP tool calls are not approval-gated by DSH
   today. `create_draft` and label changes would run without a per-call prompt; only the proxy's
   allowlist and the scopes limit them.
3. **The Keychain prompt** appears once per Fishball start, on the first Gmail use. Click Allow, never
   Always Allow.
