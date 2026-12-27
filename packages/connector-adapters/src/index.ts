export * as oauth from './oauth.js';
export * as mcpOAuth from './mcp-oauth.js';
export type { McpAuthMetadata, RegisteredMcpClient, Pkce } from './mcp-oauth.js';
export {
  default as gmail,
  buildGmailRequest,
  buildGmailRaw,
  parseMessageIds,
  parseGmailNextPageToken,
} from './gmail.js';
export type { GmailCall, GmailCompose } from './gmail.js';
export {
  default as outlook,
  buildOutlookRequest,
  parseCalendars,
  parseCalendarEvents,
  parseMessages,
} from './outlook.js';
export type { OutlookCall } from './outlook.js';
export {
  default as slack,
  buildSlackRequest,
  channelScopeIntersection,
  verifySlackSignature,
  parseSlackNextCursor,
  parseSlackPostMessage,
  parseSlackChannels,
  formatSlackMention,
  parseSlackConversationOpen,
} from './slack.js';
export type {
  SlackCall,
  SlackPostOutcome,
  SlackChannel,
  SlackChannelList,
  SlackConversationOpenOutcome,
} from './slack.js';
export { parseSlackOrgInstallation, parseSlackPersonalIdentity } from './slack-install.js';
export type {
  SlackOrgInstallation,
  SlackPersonalIdentity,
  SlackOAuthFailure,
  SlackOAuthResult,
} from './slack-install.js';
export { validateSlackManualBot } from './slack-manual-install.js';
export type {
  SlackManualBotIdentity,
  SlackManualFailure,
  SlackManualValidation,
} from './slack-manual-install.js';
export { default as googleDrive, buildGoogleDriveRequest } from './google-drive.js';
export {
  readSlackDefaultApp,
  readSlackPublicApiOrigin,
  slackCanonicalEventUrl,
  slackDefaultAppBotReady,
  slackDefaultEventProofContext,
  slackReceiverFingerprint,
  SLACK_DEFAULT_APP_ENV_KEYS,
  SLACK_DEFAULT_EVENT_RECEIVER_PATH,
} from './slack-app-config.js';
export type {
  SlackDefaultAppDescriptor,
  SlackDefaultAppParseFailure,
  SlackDefaultAppParseResult,
  SlackDefaultAppReadiness,
} from './slack-app-config.js';
export type { GoogleDriveCall } from './google-drive.js';
export { buildDriveRequest, parseDriveFiles, parseDriveNextPageToken } from './drive.js';
export type { DriveCall, DriveFile } from './drive.js';
export { default as googleCalendar, buildGoogleCalendarRequest } from './google-calendar.js';
export type { GoogleCalendarCall } from './google-calendar.js';
export {
  default as notion,
  buildNotionRequest,
  parseNotionId,
  buildNotionSearchRequest,
  buildNotionBlockChildrenRequest,
  parseNotionSearchResults,
  notionBlocksToText,
} from './notion.js';
export type { ProviderRequest, NotionWrite, NotionRead, NotionCall } from './notion.js';
export { markdownToNotionBlocks } from './notion-markdown.js';
export { toNotionProperties, toNotionSchemaProperties, toRichText } from './notion-properties.js';
export type { NotionPropertyInput, NotionSchemaInput } from './notion-properties.js';
export { default as confluence } from './confluence.js';
export {
  default as teams,
  buildTeamsRequest,
  parseChatMessages,
  parseChannelMessages,
} from './teams.js';
export type { TeamsCall } from './teams.js';
export {
  default as sharepoint,
  buildSharePointRequest,
  parseDriveItems,
  parseDriveItem,
  parseSites,
  parseSharePointSite,
  sharePointSiteLookupUrl,
  parseDrives,
} from './sharepoint.js';
export type { SharePointCall, SharePointSite } from './sharepoint.js';
export {
  buildSalesforceRequest,
  buildSalesforceAssertion,
  SALESFORCE_DEFAULT_API_VERSION,
} from './salesforce.js';
export type { SalesforceCall, SalesforceAssertionArgs, SalesforceLoginHost } from './salesforce.js';
export {
  compileSalesforceSyncQueryV1,
  isSalesforceSyncQueryError,
  parseSalesforceSyncQueryScopeV1,
  readPersistedSalesforceSyncQueryScopeV1,
  SalesforceSyncQueryError,
  SALESFORCE_RECORD_ID_PATTERN,
  SALESFORCE_SYNC_QUERY_V1_MAX_BYTES,
  SALESFORCE_SYNC_QUERY_V1_MAX_DEPTH,
  SALESFORCE_SYNC_QUERY_V1_MAX_FIELDS,
  SALESFORCE_SYNC_QUERY_V1_MAX_HYDRATION_IDS,
  readSalesforceProjectionPath,
} from './salesforce-sync-query.js';
export type {
  CheckedSalesforceQuery,
  SalesforceQueryErrorCode,
  SalesforceQueryErrorReason,
  SalesforceSyncQueryScopeDraft,
  SalesforceSyncQueryScopeV1,
} from './salesforce-sync-query.js';
export {
  createSalesforceSyncReader,
  isSalesforceReadError,
  mintSalesforceAccessToken,
  SalesforceReadError,
} from './salesforce-sync-read.js';
export { resolveSalesforceQueryRelations } from './salesforce-sync-relations.js';
export type {
  SalesforceQueryRelation,
  SalesforceRelationProblem,
  SalesforceRelationResolution,
} from './salesforce-sync-relations.js';
export type {
  SalesforceDescribeField,
  SalesforceGetUpdatedResult,
  SalesforceIdentity,
  SalesforceObjectDescribe,
  SalesforceReadErrorCode,
  SalesforceSyncConnection,
  SalesforceSyncReader,
  SalesforceTokenMintArgs,
} from './salesforce-sync-read.js';
export {
  emptySalesforceSyncCursor,
  isSalesforceSyncCursorBlocked,
  isSalesforceSyncCursorCaughtUp,
  parseSalesforceSyncCursor,
  SALESFORCE_SYNC_CURSOR_VERSION,
} from './salesforce-sync-cursor.js';
export type {
  SalesforceSyncCursorV1,
  SalesforceSyncPhase,
  SalesforceSyncRound,
  SalesforceSyncWindow,
} from './salesforce-sync-cursor.js';
export {
  decodeSalesforceSyncRecordId,
  encodeSalesforceSyncRecordId,
  salesforceRecordUrl,
  salesforceSyncRecordBelongsToPipeline,
  SALESFORCE_SYNC_RECORD_ID_VERSION,
} from './salesforce-sync-record-id.js';
export {
  SALESFORCE_SYNC_BACKFILL_PAGE,
  SALESFORCE_SYNC_BASELINE_WINDOW_MS,
  SALESFORCE_SYNC_CHECK_TIMEOUT_MS,
  SALESFORCE_SYNC_CONNECTION_REQUESTS_PER_MINUTE,
  SALESFORCE_SYNC_HISTORY_DAYS,
  SALESFORCE_SYNC_HYDRATION_BATCH,
  SALESFORCE_SYNC_MAX_LOOKBACK_DAYS,
  SALESFORCE_SYNC_MIN_WINDOW_MS,
  SALESFORCE_SYNC_ORG_REQUESTS_PER_MINUTE,
  SALESFORCE_SYNC_REQUEST_BUDGET_BYTES,
  SALESFORCE_SYNC_REQUEST_TIMEOUT_MS,
} from './salesforce-sync-limits.js';
export { readSyncInitialImport, checkSyncInitialImport } from './sync-initial-import.js';
export type {
  SyncInitialImport,
  SyncInitialImportKind,
  SyncInitialImportControl,
  SyncInitialImportRejection,
  SyncInitialImportResult,
} from './sync-initial-import.js';
export {
  syncSourceDescriptions,
  syncSourceDescription,
  initialImportControl,
} from './sync-source-descriptions.js';
export type { SyncSourceDescription, SyncSourceInitialImport } from './sync-source-descriptions.js';
export { default as web } from './web.js';
export {
  buildGranolaRequest,
  parseGranolaNotesPage,
  parseGranolaNote,
  GRANOLA_MAX_PAGE_SIZE,
} from './granola.js';
export type { GranolaCall, GranolaNote, GranolaNotesPage, GranolaNoteDetail } from './granola.js';
export { CONNECTOR_OPERATION_CATALOG, operationsForConnector } from './catalog.js';
export type { ConnectorOperation, ConnectorActionClass } from './catalog.js';
export { envForConnector, resolveClientCreds } from './creds.js';
export type { ClientCredConnector, ResolveSecret } from './creds.js';
export { isNotionHost, isSlackHost } from './oauth-hosts.js';
export {
  buildTeamsCreateConversationRequest,
  buildTeamsMentionEntity,
  buildTeamsSendRequest,
  createJwksVerifier,
  decodeTeamsTokenHeader,
  isGuidanceOnly,
  normalizeBotId,
  normalizeTeamsText,
  parseTeamsActivity,
  parseTeamsCreateConversationResult,
  parseTeamsSendResult,
  validateTeamsBotToken,
  withTeamsBotAuthorization,
  TEAMS_ACTIVITY_MAX_TEXT_CHARS,
  TEAMS_BOT_ISSUER,
  TEAMS_BOT_OPENID_METADATA_URL,
  TEAMS_MAX_CLOCK_SKEW_SECONDS,
} from './teams-bot.js';
export type {
  TeamsConversationReference,
  TeamsCreateConversationOutcome,
  TeamsMention,
  TeamsParsedActivity,
  TeamsParsedAuthor,
  TeamsParsedLifecycle,
  TeamsParsedMessage,
  TeamsParseResult,
  TeamsSendOutcome,
  TeamsSignatureVerifier,
  TeamsSurface,
  TeamsTokenClaims,
  TeamsTokenFailure,
  TeamsTokenValidation,
} from './teams-bot.js';
