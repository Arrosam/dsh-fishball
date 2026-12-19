/**
 * Vetted read-only manifest for the Fishball child profile's `gmail-imap` MCP server
 * (mcp-email-server 1.17.0, account `personal`, DSH public names mcp__gmail-imap__*).
 *
 * The server's annotations/schemas are not relied on at runtime because DSH drops MCP annotations.
 * get_emails_content is included for reading message bodies, but mcp-email-server's optional
 * mark_as_read=true mutates remote flags, so the manifest pins that switch to false and the preset
 * root refuses any other value before dispatch. All send/draft/delete/flag/tag/move/archive/mailbox-
 * creation/attachment-download/raw-protocol tools are deliberately excluded.
 */
import { createSourceManifest } from './manifest.js'

export const GMAIL_IMAP_SOURCE = Object.freeze({
  id: 'gmail:personal',
  kind: 'gmail',
  label: 'Gmail (personal)',
  serverKey: 'gmail-imap',
  account: 'personal',
})

export const GMAIL_IMAP_MANIFEST = createSourceManifest({
  ...GMAIL_IMAP_SOURCE,
  tools: [
    { rawName: 'list_available_accounts' },
    { rawName: 'list_email_tags' },
    { rawName: 'list_emails_metadata' },
    { rawName: 'get_emails_content', guardedArguments: { mark_as_read: false } },
    { rawName: 'list_mailboxes' },
    { rawName: 'list_allowed_recipients' },
    { rawName: 'list_allowed_senders' },
    { rawName: 'get_attachment_content' },
  ],
})
