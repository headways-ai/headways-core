/**
 * Per-connector **operation catalog** — the description-plane source for the
 * runtime capability manifest (007 / research D21 / FR-044/FR-045). Each entry
 * names an operation the first-party adapter can build (its `op`), its action
 * class, whether it needs approval, and the scope(s) it requires. This is the
 * static "what could this connector do" set; which entries a given run actually
 * sees is filtered per-run by grant + health (the capability manifest).
 *
 * MCP/breadth connectors do not appear here — their operations come from the
 * MCP server's `tools/list` at runtime (T083).
 */

export type ConnectorActionClass =
  | 'read'
  | 'send'
  | 'create'
  | 'update'
  | 'delete'
  | 'upload'
  | 'generic';

export interface ConnectorOperation {
  /** Matches the adapter builder discriminant (`op`), e.g. `messages_list`. */
  providerAction: string;
  actionClass: ConnectorActionClass;
  /** One line, used as the tool description for Tool Search discovery. */
  description: string;
  /** Writes need human approval at the permission gate (FR-041a); reads don't. */
  requiresApproval: boolean;
  /** Source scopes this op needs; empty = no specific scope beyond connect. */
  requiredScopes?: string[];
}

const GMAIL_READONLY = 'https://www.googleapis.com/auth/gmail.readonly';
const GMAIL_COMPOSE = 'https://www.googleapis.com/auth/gmail.compose';
const CALENDAR_LIST_READONLY = 'https://www.googleapis.com/auth/calendar.calendarlist.readonly';
const CALENDAR_EVENTS = 'https://www.googleapis.com/auth/calendar.events';
const DRIVE_READONLY = 'https://www.googleapis.com/auth/drive.readonly';

// Microsoft Teams scopes (data-model.md). `ChannelMessage.Read.All` is admin-gated
// by Microsoft — its real gate is the org scope ceiling / tenant consent, not a
// per-call human approval (FR-008 is an availability gate, not a permission gate).
const CHAT_READ = 'Chat.Read';
const CHAT_MESSAGE_SEND = 'ChatMessage.Send';
const TEAM_READBASIC = 'Team.ReadBasic.All';
const CHANNEL_READBASIC = 'Channel.ReadBasic.All';
const CHANNEL_MESSAGE_SEND = 'ChannelMessage.Send';
const CHANNEL_MESSAGE_READ_ALL = 'ChannelMessage.Read.All';

// Microsoft Outlook scopes (delegated — no admin-consent gate, unlike Teams'
// ChannelMessage.Read.All). Personal Microsoft accounts (outlook.com) are
// accepted, so Outlook uses the `common` authority, not `organizations`.
const CALENDARS_READ = 'Calendars.Read';
const MAIL_READ = 'Mail.Read';
const MAIL_READWRITE = 'Mail.ReadWrite';

// Microsoft SharePoint scopes (delegated — no admin-consent gate, unlike
// Teams' ChannelMessage.Read.All). SharePoint is work/school-only, so the
// connector uses the `organizations` authority like Teams.
const SITES_READ_ALL = 'Sites.Read.All';
const FILES_READ_ALL = 'Files.Read.All';
const FILES_READWRITE_ALL = 'Files.ReadWrite.All';

/**
 * Launch-connector operations. Keyed by `connectorKey` (kebab-case). Mirrors the
 * `*Call`/`*Write` unions the adapters export (gmail.ts / slack.ts / notion.ts).
 */
export const CONNECTOR_OPERATION_CATALOG: Record<string, ConnectorOperation[]> = {
  gmail: [
    {
      providerAction: 'messages_list',
      actionClass: 'read',
      description: 'List Gmail message ids matching a query.',
      requiresApproval: false,
      requiredScopes: [GMAIL_READONLY],
    },
    {
      providerAction: 'messages_get',
      actionClass: 'read',
      description: 'Read one Gmail message by id.',
      requiresApproval: false,
      requiredScopes: [GMAIL_READONLY],
    },
    {
      providerAction: 'thread_get',
      actionClass: 'read',
      description: 'Read a Gmail thread by id.',
      requiresApproval: false,
      requiredScopes: [GMAIL_READONLY],
    },
    {
      providerAction: 'profile',
      actionClass: 'read',
      description: "Read the mailbox owner's Gmail profile.",
      requiresApproval: false,
      requiredScopes: [GMAIL_READONLY],
    },
    {
      providerAction: 'drafts_create',
      actionClass: 'send',
      description:
        'Create a Gmail draft (To / Subject / body, optional Cc / Bcc). The draft is not sent — the user reviews and sends it manually.',
      requiresApproval: true,
      requiredScopes: [GMAIL_COMPOSE],
    },
    {
      providerAction: 'messages_send',
      actionClass: 'send',
      description:
        'Send a Gmail message (To / Subject / body, optional Cc / Bcc). Pass replyToThreadId (the threadId from messages_get/messages_list) to send as a reply in that thread; omit for a new message.',
      requiresApproval: true,
      requiredScopes: [GMAIL_COMPOSE],
    },
  ],
  slack: [
    {
      providerAction: 'conversations_history',
      actionClass: 'read',
      description: 'Read recent messages from a Slack channel.',
      requiresApproval: false,
    },
    {
      providerAction: 'users_conversations',
      actionClass: 'read',
      description:
        'List the Slack channels you are a member of (the connected account). Takes no arguments — never ask for a user id.',
      requiresApproval: false,
    },
    {
      providerAction: 'post_message',
      actionClass: 'send',
      description: 'Post a message to a Slack channel.',
      requiresApproval: true,
    },
  ],
  // Salesforce — first-party REST connector (personal OAuth; the `salesforce-org`
  // JWT variant serves the same agent surface with the organization's own
  // credential — the egress gateway mints the bearer token per call). Twelve
  // cataloged ops over the pinned REST API (`configTemplate.apiVersion`).
  salesforce: [
    {
      providerAction: 'soql_query',
      actionClass: 'read',
      description:
        'Run a SOQL query and return matching Salesforce records (e.g. "SELECT Id, Name FROM Account LIMIT 5").',
      requiresApproval: false,
    },
    {
      providerAction: 'soql_continue',
      actionClass: 'read',
      description:
        'Fetch the next page of a SOQL query using the nextRecordsUrl from a prior soql_query response.',
      requiresApproval: false,
    },
    {
      providerAction: 'sosl_search',
      actionClass: 'read',
      description: 'Run a SOSL full-text search across Salesforce records.',
      requiresApproval: false,
    },
    {
      providerAction: 'record_get',
      actionClass: 'read',
      description:
        'Read one Salesforce record by object API name and id, optionally projecting a list of fields.',
      requiresApproval: false,
    },
    {
      providerAction: 'record_create',
      actionClass: 'create',
      description:
        'Create a Salesforce record (object API name + a values object of field values). Requires approval.',
      requiresApproval: true,
    },
    {
      providerAction: 'record_update',
      actionClass: 'update',
      description:
        'Update fields on a Salesforce record by object API name and id (partial — only the fields you pass change). Requires approval.',
      requiresApproval: true,
    },
    {
      providerAction: 'record_delete',
      actionClass: 'delete',
      description: 'Delete a Salesforce record by object API name and id. Requires approval.',
      requiresApproval: true,
    },
    {
      providerAction: 'describe_object',
      actionClass: 'read',
      description:
        'Describe a Salesforce object: its fields, labels, and metadata. Use to discover field names before querying or writing.',
      requiresApproval: false,
    },
    {
      providerAction: 'list_objects',
      actionClass: 'read',
      description:
        'List the Salesforce objects available in the org (name, label, and create/update/delete capability).',
      requiresApproval: false,
    },
    {
      providerAction: 'flow_invoke',
      actionClass: 'update',
      description:
        'Invoke an autolaunched Salesforce Flow by API name, passing its declared input variables as one JSON object. Requires approval.',
      requiresApproval: true,
    },
    {
      providerAction: 'apex_list',
      actionClass: 'read',
      description:
        'List the Apex invocable actions available in the org. This is an admin-only discovery endpoint; if access is denied, contact your Salesforce admin or invoke a known action by class name.',
      requiresApproval: false,
    },
    {
      providerAction: 'apex_invoke',
      actionClass: 'update',
      description:
        'Invoke an Apex invocable action by class name, passing its declared inputs as one JSON object. Requires approval.',
      requiresApproval: true,
    },
  ],
  // HubSpot's real tools come from a live `tools/list` (remote_mcp), not this
  // catalog — this entry only exists to give mock mode a static op list.
  hubspot: [
    {
      providerAction: 'contacts_list',
      actionClass: 'read',
      description: 'List HubSpot contacts.',
      requiresApproval: false,
    },
    {
      providerAction: 'contact_get',
      actionClass: 'read',
      description: 'Read one HubSpot contact by id.',
      requiresApproval: false,
    },
    {
      providerAction: 'deals_list',
      actionClass: 'read',
      description: 'List HubSpot deals.',
      requiresApproval: false,
    },
    {
      providerAction: 'deal_get',
      actionClass: 'read',
      description: 'Read one HubSpot deal by id.',
      requiresApproval: false,
    },
    {
      providerAction: 'note_create',
      actionClass: 'send',
      description: 'Log a note against a HubSpot contact or deal.',
      requiresApproval: true,
    },
  ],
  'google-calendar': [
    {
      providerAction: 'events_list',
      actionClass: 'read',
      description: 'List Google Calendar events in a time range (e.g. tomorrow).',
      requiresApproval: false,
      requiredScopes: [CALENDAR_EVENTS],
    },
    {
      providerAction: 'calendar_list',
      actionClass: 'read',
      description: "List the user's Google Calendars.",
      requiresApproval: false,
      requiredScopes: [CALENDAR_LIST_READONLY],
    },
    {
      providerAction: 'events_create',
      actionClass: 'create',
      description:
        'Create a Google Calendar event (summary, start/end times, optional attendees, location, description, Meet link). Requires approval.',
      requiresApproval: true,
      requiredScopes: [CALENDAR_EVENTS],
    },
    {
      providerAction: 'events_update',
      actionClass: 'update',
      description:
        'Update an existing Google Calendar event by id (partial — only fields you pass change). Requires approval.',
      requiresApproval: true,
      requiredScopes: [CALENDAR_EVENTS],
    },
  ],
  'google-drive': [
    {
      providerAction: 'files_list',
      actionClass: 'read',
      description: 'Search/list Google Drive files (by name, type, or query).',
      requiresApproval: false,
      requiredScopes: [DRIVE_READONLY],
    },
    {
      providerAction: 'file_get',
      actionClass: 'read',
      description: 'Read a Google Drive file’s metadata by id.',
      requiresApproval: false,
      requiredScopes: [DRIVE_READONLY],
    },
  ],
  teams: [
    {
      providerAction: 'chats_list',
      actionClass: 'read',
      description: 'List your 1:1 and group Teams chats.',
      requiresApproval: false,
      requiredScopes: [CHAT_READ],
    },
    {
      providerAction: 'chat_messages_list',
      actionClass: 'read',
      description: 'Read messages in a Teams chat you belong to.',
      requiresApproval: false,
      requiredScopes: [CHAT_READ],
    },
    {
      providerAction: 'chat_message_send',
      actionClass: 'send',
      description: 'Send a message into a Teams chat you belong to.',
      requiresApproval: true,
      requiredScopes: [CHAT_MESSAGE_SEND],
    },
    {
      providerAction: 'teams_and_channels_list',
      actionClass: 'read',
      description: 'List the Teams you belong to.',
      requiresApproval: false,
      requiredScopes: [TEAM_READBASIC],
    },
    {
      providerAction: 'channels_list',
      actionClass: 'read',
      description:
        'List the channels in a Team you belong to (team id from teams_and_channels_list).',
      requiresApproval: false,
      requiredScopes: [CHANNEL_READBASIC],
    },
    {
      providerAction: 'channel_message_send',
      actionClass: 'send',
      description: 'Send a message into a Teams channel you belong to.',
      requiresApproval: true,
      requiredScopes: [CHANNEL_MESSAGE_SEND],
    },
    {
      providerAction: 'channel_messages_list',
      actionClass: 'read',
      description:
        'Read messages in a Teams channel you belong to. Requires your organization admin to have granted channel-message access.',
      requiresApproval: false,
      requiredScopes: [CHANNEL_MESSAGE_READ_ALL],
    },
  ],
  notion: [
    {
      providerAction: 'search',
      actionClass: 'read',
      description:
        "Search Notion pages and data sources by title text; returns matching ids. Use to discover a page id (for get_page/get_page_markdown) or a data_source id (for query_data_source). Filter by 'page' or 'data_source'.",
      requiresApproval: false,
    },
    {
      providerAction: 'get_page',
      actionClass: 'read',
      description:
        'Read a Notion page by id. Returns metadata and properties only, not the page body.',
      requiresApproval: false,
    },
    {
      providerAction: 'get_page_markdown',
      actionClass: 'read',
      description:
        "Read a Notion page's full body as rendered markdown in one call. Prefer this for reading or summarizing page content.",
      requiresApproval: false,
    },
    {
      providerAction: 'get_block_children',
      actionClass: 'read',
      description:
        "Read a Notion page's body content as raw blocks: the child blocks of a page or block by id (a page id is a block id). Use when you need block-level structure; for plain reading prefer get_page_markdown. Returns up to 100 top-level blocks; for any block whose has_children is true, call again with that block's id to read nested content.",
      requiresApproval: false,
    },
    {
      providerAction: 'get_database',
      actionClass: 'read',
      description:
        'Read a Notion database by id. Returns its data_sources[]; take a data_source id from there to query rows with query_data_source.',
      requiresApproval: false,
    },
    {
      providerAction: 'get_data_source',
      actionClass: 'read',
      description:
        "Read a Notion data source's schema by id: property names, types, and select/status options. Call this (or get_database) before writing rows so property values match the schema.",
      requiresApproval: false,
    },
    {
      providerAction: 'query_data_source',
      actionClass: 'read',
      description:
        'Query a Notion data source for matching rows/pages, with optional filter, sorts, and cursor pagination. Get the data_source id from get_database or search.',
      requiresApproval: false,
    },
    {
      providerAction: 'list_users',
      actionClass: 'read',
      description:
        'List workspace users (id, name, email). Use the ids to set people properties via create_database_page / update_page_properties.',
      requiresApproval: false,
    },
    {
      providerAction: 'get_comments',
      actionClass: 'read',
      description: 'List the comment discussions on a Notion page by page id.',
      requiresApproval: false,
    },
    {
      providerAction: 'create_page',
      actionClass: 'create',
      description:
        'Create a Notion CRM page for a customer/prospect (title only). To create a database row with real property values, use create_database_page instead.',
      requiresApproval: true,
    },
    {
      providerAction: 'create_database_page',
      actionClass: 'create',
      description:
        'Create a row in a Notion database with full property values (including the required title property) and an optional markdown body. Read the schema first: get_database → data_sources[], then get_data_source for property names and types.',
      requiresApproval: true,
    },
    {
      providerAction: 'update_page_properties',
      actionClass: 'update',
      description:
        'Update property values on an existing Notion page/row (same typed property map as create_database_page; null clears a property), archive it to trash (inTrash: true) or restore it (inTrash: false), or set its icon.',
      requiresApproval: true,
    },
    {
      providerAction: 'append_content',
      actionClass: 'update',
      description:
        'Append markdown content to a Notion page (or block) body. Supports headings, paragraphs, bullet/numbered lists, to-dos, quotes, code fences, and dividers; max 100 blocks per call.',
      requiresApproval: true,
    },
    {
      providerAction: 'create_database',
      actionClass: 'create',
      description:
        'Create a new Notion database under a parent page with a typed schema, e.g. {"Name": "title", "Tier": {"type": "select", "options": ["1", "2"]}, "Check Size": {"type": "number", "format": "dollar"}}. Exactly one title property is required. Returns the database and its data source id for subsequent row writes.',
      requiresApproval: true,
    },
    {
      providerAction: 'update_data_source',
      actionClass: 'update',
      description:
        "Evolve a Notion data source's schema: add properties (same typed schema map as create_database), rename or remove existing ones, or retitle it. Read the current schema first with get_data_source.",
      requiresApproval: true,
    },
    {
      providerAction: 'create_comment',
      actionClass: 'update',
      description:
        'Comment on a Notion page (pageId starts a new discussion; discussionId from get_comments replies to an existing one).',
      requiresApproval: true,
    },
    {
      providerAction: 'log_append',
      actionClass: 'update',
      description: "Append a log entry to a Notion page's running log.",
      requiresApproval: true,
    },
    {
      providerAction: 'todo',
      actionClass: 'update',
      description: 'Append a to-do item to a Notion page.',
      requiresApproval: true,
    },
  ],
  // Outlook — first-party Microsoft Graph connector (calendar + mail reads,
  // email draft creation). Drafts never send (no Mail.Send scope); the user
  // reviews and sends manually. Personal Microsoft accounts are accepted
  // (outlook.com), so this connector uses the `common` authority, unlike Teams.
  outlook: [
    {
      providerAction: 'calendars_list',
      actionClass: 'read',
      description: 'List your Outlook calendars.',
      requiresApproval: false,
      requiredScopes: [CALENDARS_READ],
    },
    {
      providerAction: 'calendar_events_list',
      actionClass: 'read',
      description:
        'List calendar events in a date range — the daily meeting agenda a routine reads to find which meetings happened today.',
      requiresApproval: false,
      requiredScopes: [CALENDARS_READ],
    },
    {
      providerAction: 'event_get',
      actionClass: 'read',
      description: 'Read one calendar event by id (attendees, subject, time).',
      requiresApproval: false,
      requiredScopes: [CALENDARS_READ],
    },
    {
      providerAction: 'email_list',
      actionClass: 'read',
      description:
        'List recent emails in your mailbox (subject/snippet). Optional query filters by subject.',
      requiresApproval: false,
      requiredScopes: [MAIL_READ],
    },
    {
      providerAction: 'email_draft',
      actionClass: 'send',
      description:
        'Draft an Outlook email (To / Subject / body, optional Cc / Bcc). The draft is not sent — the user reviews and sends it manually.',
      requiresApproval: true,
      requiredScopes: [MAIL_READWRITE],
    },
  ],
  // SharePoint — first-party Microsoft Graph connector (site/drive/folder
  // reads + file content reads). Org-only accounts (the `organizations`
  // authority); no admin-gated scopes, so no defaultScopeCeiling is needed.
  sharepoint: [
    {
      providerAction: 'sites_search',
      actionClass: 'read',
      description:
        'Search SharePoint sites by name (e.g. find the site hosting a document library).',
      requiresApproval: false,
      requiredScopes: [SITES_READ_ALL],
    },
    {
      providerAction: 'site_by_path',
      actionClass: 'read',
      description:
        'Look up a SharePoint site by its hostname and server-relative path (e.g. hostname "contoso.sharepoint.com", path "/sites/Finance") — use when you already know the site URL. Returns the site id for site_drives.',
      requiresApproval: false,
      requiredScopes: [SITES_READ_ALL],
    },
    {
      providerAction: 'site_drives',
      actionClass: 'read',
      description:
        'List the document libraries (drives) of a SharePoint site (site id from sites_search or site_by_path).',
      requiresApproval: false,
      requiredScopes: [SITES_READ_ALL],
    },
    {
      providerAction: 'drive_items',
      actionClass: 'read',
      description:
        'List files/folders in a SharePoint document library (drive id from site_drives; optional folderId from a prior drive_items call — omit for the root).',
      requiresApproval: false,
      requiredScopes: [FILES_READ_ALL],
    },
    {
      providerAction: 'item_content',
      actionClass: 'read',
      description: 'Read a SharePoint file’s content by id (driveId + itemId from drive_items).',
      requiresApproval: false,
      requiredScopes: [FILES_READWRITE_ALL],
    },
    {
      providerAction: 'file_upload',
      actionClass: 'create',
      description:
        'Upload a file to SharePoint: create a new file in a drive/folder (driveId + fileName, optional parentFolderId) or replace an existing file’s content in place (driveId + itemId). Binary content must be a file on disk — pass filePath (workspace-relative) and the runtime reads the exact bytes. Plain text can go in `content`. Requires approval.',
      requiresApproval: true,
      requiredScopes: [FILES_READWRITE_ALL],
    },
    {
      providerAction: 'folder_create',
      actionClass: 'create',
      description:
        'Create a folder in a SharePoint document library (driveId + folderName, optional parentFolderId — omit for the root). Returns the new folder’s id for file_upload’s parentFolderId. One level per call: create nested folders one at a time. Fails with FOLDER_EXISTS if a folder or file with that name is already there. Requires approval.',
      requiresApproval: true,
      requiredScopes: [FILES_READWRITE_ALL],
    },
  ],
  'sharepoint-org': [
    {
      providerAction: 'sites_search',
      actionClass: 'read',
      description: 'Search SharePoint sites accessible to the organization app.',
      requiresApproval: false,
      requiredScopes: [SITES_READ_ALL],
    },
    {
      providerAction: 'site_by_path',
      actionClass: 'read',
      description:
        'Look up a SharePoint site by hostname and server-relative path (e.g. "contoso.sharepoint.com" + "/sites/Finance").',
      requiresApproval: false,
      requiredScopes: [SITES_READ_ALL],
    },
    {
      providerAction: 'site_drives',
      actionClass: 'read',
      description: 'List document libraries in a SharePoint site.',
      requiresApproval: false,
      requiredScopes: [SITES_READ_ALL],
    },
    {
      providerAction: 'drive_items',
      actionClass: 'read',
      description: 'List files and folders in a document library.',
      requiresApproval: false,
      requiredScopes: [FILES_READWRITE_ALL],
    },
    {
      providerAction: 'item_content',
      actionClass: 'read',
      description: 'Read a SharePoint file through the organization app.',
      requiresApproval: false,
      requiredScopes: [FILES_READWRITE_ALL],
    },
    {
      providerAction: 'file_upload',
      actionClass: 'create',
      description:
        'Upload a file to SharePoint: create a new file in a drive/folder or replace an existing file’s content. Binary content must be a file on disk; plain text can be passed inline.',
      requiresApproval: true,
      requiredScopes: [FILES_READWRITE_ALL],
    },
    {
      providerAction: 'folder_create',
      actionClass: 'create',
      description:
        'Create a folder in a document library (driveId + folderName, optional parentFolderId — omit for the root). Returns the new folder’s id. One level per call. Fails with FOLDER_EXISTS if the name is taken.',
      requiresApproval: true,
      requiredScopes: [FILES_READWRITE_ALL],
    },
  ],
  // Granola org-variant (002) — REST data-sync reads through the worker-direct
  // path. The conversational path is the remote-MCP connector (`granola`).
  'granola-org': [
    {
      providerAction: 'notes_list',
      actionClass: 'read',
      description: 'List Granola notes updated since a timestamp, paginated by cursor.',
      requiresApproval: false,
    },
    {
      providerAction: 'notes_get',
      actionClass: 'read',
      description: 'Read one Granola note by id, optionally including its transcript.',
      requiresApproval: false,
    },
    {
      providerAction: 'note_transcript_get',
      actionClass: 'read',
      description: 'Fetch the full transcript of a Granola note (fallback for large notes).',
      requiresApproval: false,
    },
  ],
  // Org source-document store (002) — synthetic connector key; the runtime
  // serves these from apps/api (synced Postgres/GCS data), not a source API.
  source_documents: [
    {
      providerAction: 'list',
      actionClass: 'read',
      description:
        'List documents synced to your org by data-sync pipelines (Granola, Gmail, Slack, Outlook, Teams). Filter by source, kind, time range, pipeline; sorted by document date, newest first by default (pass sort="ascending" for oldest first); paginated. No source-system calls.',
      requiresApproval: false,
    },
    {
      providerAction: 'get',
      actionClass: 'read',
      description:
        "Fetch a source document's raw content by id (up to 512 KB per call; metadata-only when retention-expired). Full payloads remain available through the admin API.",
      requiresApproval: false,
    },
  ],
};

// The Organization JWT variant serves the same agent operations as the personal
// connector; the credential is the organization's, minted at the egress boundary.
CONNECTOR_OPERATION_CATALOG['salesforce-org'] = CONNECTOR_OPERATION_CATALOG.salesforce ?? [];

/** Operations for one connector key, or `[]` if it has no first-party catalog. */
export function operationsForConnector(connectorKey: string): ConnectorOperation[] {
  return CONNECTOR_OPERATION_CATALOG[connectorKey] ?? [];
}
