/**
 * Provider host detection for OAuth quirks that apply to BOTH the connect
 * exchange and the refresh grant (so the two paths can't drift). Detected by
 * host rather than connector key because the same provider's authorize and
 * token URLs carry the quirk on both sides.
 */

// Notion deviates from vanilla OAuth: the token endpoint demands HTTP Basic
// client auth with a JSON body (creds in the body are rejected).
export function isNotionHost(oauthUrl: string): boolean {
  try {
    return new URL(oauthUrl).hostname === 'api.notion.com';
  } catch {
    return false;
  }
}

// Slack's act-as-user token is nested under `authed_user` (see parseSlackUserTokens).
export function isSlackHost(oauthUrl: string): boolean {
  try {
    return new URL(oauthUrl).hostname === 'slack.com';
  } catch {
    return false;
  }
}