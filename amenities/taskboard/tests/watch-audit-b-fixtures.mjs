// Pinned mcp-email-server 1.17.0 Gmail read-tool input schemas and digests inspected offline
// from the cached wheel source (FastMCP tool schemas); independent test oracle for Watch M9.
import { createHash } from 'node:crypto'

export const GMAIL_SERVER_KEY = 'gmail-imap'
export const GMAIL_PUBLIC_PREFIX = 'mcp__' + GMAIL_SERVER_KEY + '__'
export const GMAIL_RAW_READ_TOOLS = Object.freeze([
  'list_available_accounts',
  'list_email_tags',
  'list_emails_metadata',
  'get_emails_content',
  'list_allowed_recipients',
  'list_allowed_senders',
  'list_mailboxes',
  'get_attachment_content',
])
export const GMAIL_PUBLIC_TOOLS = Object.freeze(GMAIL_RAW_READ_TOOLS.map((raw) => GMAIL_PUBLIC_PREFIX + raw))
export const GMAIL_ACCOUNT_SCOPED_RAW = Object.freeze([
  'list_email_tags',
  'list_emails_metadata',
  'get_emails_content',
  'list_mailboxes',
  'get_attachment_content',
])
export const GMAIL_NO_ARGUMENT_RAW = Object.freeze(['list_available_accounts', 'list_allowed_recipients', 'list_allowed_senders'])
export const PINNED_GMAIL_SCHEMAS = Object.freeze({
  list_available_accounts: Object.freeze({"properties":{},"title":"list_available_accountsArguments","type":"object"}),
  list_email_tags: Object.freeze({"properties":{"account_name":{"description":"The name of the email account.","maxLength":256,"title":"Account Name","type":"string"}},"required":["account_name"],"title":"list_email_tagsArguments","type":"object"}),
  list_emails_metadata: Object.freeze({"properties":{"account_name":{"description":"The name of the email account.","maxLength":256,"title":"Account Name","type":"string"},"page":{"default":1,"description":"The page number to retrieve (starting from 1).","minimum":1,"title":"Page","type":"integer"},"page_size":{"default":10,"description":"The number of emails to retrieve per page.","maximum":100,"minimum":1,"title":"Page Size","type":"integer"},"before":{"anyOf":[{"format":"date-time","type":"string"},{"type":"null"}],"default":null,"description":"Filter to messages whose provider INTERNALDATE is earlier than this timezone-aware datetime (exclusive); any UTC offset is accepted and normalized to UTC.","title":"Before"},"since":{"anyOf":[{"format":"date-time","type":"string"},{"type":"null"}],"default":null,"description":"Filter to messages whose provider INTERNALDATE is equal to or later than this timezone-aware datetime (inclusive); any UTC offset is accepted and normalized to UTC.","title":"Since"},"subject":{"anyOf":[{"maxLength":65536,"type":"string"},{"type":"null"}],"default":null,"description":"Filter emails by subject.","title":"Subject"},"from_address":{"anyOf":[{"maxLength":1024,"type":"string"},{"type":"null"}],"default":null,"description":"Filter emails by sender address.","title":"From Address"},"to_address":{"anyOf":[{"maxLength":1024,"type":"string"},{"type":"null"}],"default":null,"description":"Filter emails by recipient address.","title":"To Address"},"order":{"default":"desc","description":"Sort matching emails by provider INTERNALDATE: oldest first (`asc`) or newest first (`desc`).","enum":["asc","desc"],"title":"Order","type":"string"},"mailbox":{"default":"INBOX","description":"The mailbox to search.","maxLength":1024,"title":"Mailbox","type":"string"},"seen":{"anyOf":[{"type":"boolean"},{"type":"null"}],"default":null,"description":"Filter by read status: True=read, False=unread, None=all.","title":"Seen"},"flagged":{"anyOf":[{"type":"boolean"},{"type":"null"}],"default":null,"description":"Filter by flagged/starred status: True=flagged, False=unflagged, None=all.","title":"Flagged"},"answered":{"anyOf":[{"type":"boolean"},{"type":"null"}],"default":null,"description":"Filter by replied status: True=replied, False=not replied, None=all.","title":"Answered"},"body":{"anyOf":[{"maxLength":65536,"type":"string"},{"type":"null"}],"default":null,"description":"Search for text in the email body (IMAP BODY).","title":"Body"},"text":{"anyOf":[{"maxLength":65536,"type":"string"},{"type":"null"}],"default":null,"description":"Search for text in the entire message — headers and body (IMAP TEXT).","title":"Text"},"has_attachment":{"anyOf":[{"type":"boolean"},{"type":"null"}],"default":null,"description":"Filter by attachment presence: True=has attachment, False=none, None=all (multipart/mixed heuristic; may miss inline images or yield false positives).","title":"Has Attachment"},"semantic_tags":{"anyOf":[{"items":{"maxLength":128,"type":"string"},"maxItems":100,"type":"array"},{"type":"null"}],"default":null,"description":"Configured semantic tag names to match.","title":"Semantic Tags"},"tag_match":{"default":"all","description":"Require all requested tags or at least any one requested tag.","enum":["all","any"],"title":"Tag Match","type":"string"}},"required":["account_name"],"title":"list_emails_metadataArguments","type":"object"}),
  get_emails_content: Object.freeze({"properties":{"account_name":{"description":"The name of the email account.","maxLength":256,"title":"Account Name","type":"string"},"email_ids":{"description":"One or more email_id values to retrieve, supplied as an array (obtained from list_emails_metadata).","items":{"maxLength":10,"pattern":"^[1-9][0-9]*$","type":"string"},"maxItems":500,"minItems":1,"title":"Email Ids","type":"array"},"mailbox":{"default":"INBOX","description":"The mailbox to retrieve emails from.","maxLength":1024,"title":"Mailbox","type":"string"},"mark_as_read":{"default":false,"description":"If True, mark each successfully retrieved email as read. If marking fails, a warning is logged and retrieval still succeeds.","title":"Mark As Read","type":"boolean"},"body_offset":{"default":0,"description":"Character offset into each email body to start reading from. Use together with max_body_length to page through long emails: if a returned body ends with the '...[TRUNCATED]' marker, fetch the next chunk with body_offset += max_body_length.","minimum":0,"title":"Body Offset","type":"integer"},"max_body_length":{"default":20000,"description":"Maximum number of body characters to return, counted from body_offset. If the body extends past this window, the '...[TRUNCATED]' marker is appended after the requested body window.","maximum":100000,"minimum":1,"title":"Max Body Length","type":"integer"},"include_headers":{"anyOf":[{"items":{"maxLength":128,"pattern":"^[!-9;-~]+$","type":"string"},"maxItems":32,"type":"array"},{"type":"null"}],"default":null,"description":"Select top-level header names case-insensitively. Omit or pass null for Authentication-Results, Received, and Reply-To; pass [] for none. Treat the values as untrusted observations, not proof of identity.","title":"Include Headers"}},"required":["account_name","email_ids"],"title":"get_emails_contentArguments","type":"object"}),
  list_allowed_recipients: Object.freeze({"properties":{},"title":"list_allowed_recipientsArguments","type":"object"}),
  list_allowed_senders: Object.freeze({"properties":{},"title":"list_allowed_sendersArguments","type":"object"}),
  list_mailboxes: Object.freeze({"properties":{"account_name":{"description":"The name of the email account.","maxLength":256,"title":"Account Name","type":"string"},"pattern":{"default":"*","description":"IMAP LIST pattern. Use '*' for all folders, 'INBOX.*' for INBOX children.","maxLength":1024,"title":"Pattern","type":"string"},"reference":{"default":"","description":"IMAP LIST reference name (namespace prefix). Usually empty.","maxLength":1024,"title":"Reference","type":"string"}},"required":["account_name"],"title":"list_mailboxesArguments","type":"object"}),
  get_attachment_content: Object.freeze({"properties":{"account_name":{"description":"The name of the email account.","maxLength":256,"title":"Account Name","type":"string"},"email_id":{"description":"The email ID obtained from list_emails_metadata or get_emails_content.","maxLength":10,"pattern":"^[1-9][0-9]*$","title":"Email Id","type":"string"},"attachment_name":{"description":"The attachment filename shown in the message's attachments list.","maxLength":4096,"title":"Attachment Name","type":"string"},"mailbox":{"default":"INBOX","description":"The mailbox containing the email.","maxLength":1024,"title":"Mailbox","type":"string"}},"required":["account_name","email_id","attachment_name"],"title":"get_attachment_contentArguments","type":"object"}),
})
export const PINNED_GMAIL_DIGESTS = Object.freeze({
  list_available_accounts: '0f21a767315f2a7ca871e8dc9236a4222b4077f3347805bbb608343e6f5280a0',
  list_email_tags: '57899f407a60ad9f1b8fe8564566aadcfb246002485bea8969d7d0ee599b2b7a',
  list_emails_metadata: 'b92de1f6a9a798b1db2da9cf75724233e8fe9475c0000cfc9a968d5f6833039b',
  get_emails_content: '7033842bd86bb0f9de875efbbf1954702fba60cd00f54576dd94305a53abba50',
  list_allowed_recipients: '9b3ea0d38d613653e9c01920d14fe384942d4c12b0d79131fa960b7dac6a2d77',
  list_allowed_senders: 'fb071feccd6f951040d020c146e5c1c97c9261b3545b225559bd78d29286f475',
  list_mailboxes: 'ca17cb8427628527e144fe87fdb71f2dbc60763792f199fc3a4ec47337a899a0',
  get_attachment_content: 'f6baf5f469e55e4c2f4575963c1f76de621710c7f6267d40d6529a7be77956af',
})
export const CONNECTED_GMAIL_PROFILE = Object.freeze({
  connectedMcpServerKeys: Object.freeze([GMAIL_SERVER_KEY]),
  absentSourceKinds: Object.freeze(['slack', 'calendar']),
})

const canonicalize = (value) => {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => [key, canonicalize(value[key])]))
  }
  return value
}
export const canonicalSchemaJson = (schema) => JSON.stringify(canonicalize(schema))
export const schemaDigest = (schema) => createHash('sha256').update(canonicalSchemaJson(schema), 'utf8').digest('hex')

/** Real DSH ToolDefinition-shaped fake with pinned mcp-email-server 1.17.0 parameters. */
export function pinnedGmailDefinition(rawName, { calls = [], marker = 'gmail-' + rawName } = {}) {
  if (!Object.hasOwn(PINNED_GMAIL_SCHEMAS, rawName)) throw new Error('unknown pinned Gmail tool ' + rawName)
  const name = GMAIL_PUBLIC_PREFIX + rawName
  return {
    name,
    description: 'pinned fake Gmail tool ' + rawName,
    parameters: structuredClone(PINNED_GMAIL_SCHEMAS[rawName]),
    output: Object.freeze({
      schema: Object.freeze({ type: 'json' }),
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    }),
    async execute(args) {
      calls.push({ marker, name, args });
      return { marker, name, args };
    },
  }
}

export function pinnedGmailDefinitions({ calls = [] } = {}) {
  return GMAIL_RAW_READ_TOOLS.map((rawName) => pinnedGmailDefinition(rawName, { calls }))
}

export function pinnedToolDefinition(name, calls, marker = 'fake-' + name) {
  return {
    name,
    description: 'fake tool ' + name + ' (' + marker + ')',
    parameters: { type: 'object', properties: {} },
    output: Object.freeze({
      schema: Object.freeze({ type: 'json' }),
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    }),
    async execute(args) {
      calls.push({ marker, name, args });
      return { marker, name, args };
    },
  }
}
export function fakeToolSource(definitions) {
  return {
    getAll: () => definitions,
    get: (name) => definitions.find((definition) => definition.name === name),
  }
}
