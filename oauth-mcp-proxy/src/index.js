/**
 * oauth-mcp-proxy: a local stdio MCP proxy for one remote OAuth-protected MCP server (see README.md).
 * The CLI is bin/oauth-mcp-proxy.mjs; these exports are its building blocks.
 */
export { PROFILES } from './constants.js'
export { allowedTools } from './policy.js'
export { KeychainStore } from './keychain.js'
