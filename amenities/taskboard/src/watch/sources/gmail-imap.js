/**
 * Vetted read-only manifest for the Fishball child profile's `gmail-imap` MCP server
 * (mcp-email-server 1.17.0, account `personal`, DSH public names mcp__gmail-imap__*).
 *
 * The pin was verified offline from the cached mcp-email-server 1.17.0 wheel source (its FastMCP
 * tool schemas generated with the cached Python 3.14 runtime), without credentials or network.
 * The server's annotations/schemas are not relied on at runtime because DSH drops MCP annotations.
 * Every account-scoped tool requires `account_name: "personal"` at the root guard, and every tool
 * pins the exact input-schema digest so a connector/schema drift fails closed. get_emails_content
 * is included for reading message bodies, but mcp-email-server's optional mark_as_read=true
 * mutates remote flags, so the manifest pins that switch to false and the preset root refuses any
 * other value before dispatch. All send/draft/delete/flag/tag/move/archive/mailbox-creation/
 * attachment-download/raw-protocol tools are deliberately excluded.
 */
import { createSourceManifest } from './manifest.js'

export const GMAIL_IMAP_SOURCE = Object.freeze({
  id: 'gmail:personal',
  kind: 'gmail',
  label: 'Gmail (personal)',
  serverKey: 'gmail-imap',
  account: 'personal',
})

export const GMAIL_IMAP_PIN = Object.freeze({
  package: 'mcp-email-server',
  version: '1.17.0',
  account: 'personal',
  inspection: 'cached wheel source inspection without credentials/network',
})

const PINNED_TOOL = Object.freeze({
  listAvailableAccounts: Object.freeze({
    rawName: 'list_available_accounts',
    schemaDigest: '0f21a767315f2a7ca871e8dc9236a4222b4077f3347805bbb608343e6f5280a0',
  }),
  listEmailTags: Object.freeze({
    rawName: 'list_email_tags',
    requiredArguments: Object.freeze({ account_name: GMAIL_IMAP_SOURCE.account }),
    schemaDigest: '57899f407a60ad9f1b8fe8564566aadcfb246002485bea8969d7d0ee599b2b7a',
  }),
  listEmailsMetadata: Object.freeze({
    rawName: 'list_emails_metadata',
    requiredArguments: Object.freeze({ account_name: GMAIL_IMAP_SOURCE.account }),
    schemaDigest: 'b92de1f6a9a798b1db2da9cf75724233e8fe9475c0000cfc9a968d5f6833039b',
  }),
  getEmailsContent: Object.freeze({
    rawName: 'get_emails_content',
    requiredArguments: Object.freeze({ account_name: GMAIL_IMAP_SOURCE.account }),
    guardedArguments: Object.freeze({ mark_as_read: false }),
    schemaDigest: '7033842bd86bb0f9de875efbbf1954702fba60cd00f54576dd94305a53abba50',
  }),
  listMailboxes: Object.freeze({
    rawName: 'list_mailboxes',
    requiredArguments: Object.freeze({ account_name: GMAIL_IMAP_SOURCE.account }),
    schemaDigest: 'ca17cb8427628527e144fe87fdb71f2dbc60763792f199fc3a4ec47337a899a0',
  }),
  listAllowedRecipients: Object.freeze({
    rawName: 'list_allowed_recipients',
    schemaDigest: '9b3ea0d38d613653e9c01920d14fe384942d4c12b0d79131fa960b7dac6a2d77',
  }),
  listAllowedSenders: Object.freeze({
    rawName: 'list_allowed_senders',
    schemaDigest: 'fb071feccd6f951040d020c146e5c1c97c9261b3545b225559bd78d29286f475',
  }),
  getAttachmentContent: Object.freeze({
    rawName: 'get_attachment_content',
    requiredArguments: Object.freeze({ account_name: GMAIL_IMAP_SOURCE.account }),
    schemaDigest: 'f6baf5f469e55e4c2f4575963c1f76de621710c7f6267d40d6529a7be77956af',
  }),
})

export const GMAIL_IMAP_MANIFEST = createSourceManifest({
  ...GMAIL_IMAP_SOURCE,
  tools: Object.values(PINNED_TOOL),
})
