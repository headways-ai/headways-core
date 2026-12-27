/** Shared connector adapter shape. */
import type * as oauth from './oauth.js';

/** An outbound HTTP request the egress gateway forwards (credential injected there). */
export type ProviderRequest = {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
  /** Binary request body, base64-encoded — survives the JSON hop to the gateway
   *  byte-exact, unlike `body` which is a string (UTF-8-mangled for binaries). */
  bodyBase64?: string;
};

export type ConnectorAdapter = {
  key: string;
  oauth: typeof oauth;
  ingestEvent: (event: unknown) => Promise<void>;
  send: (req: unknown) => Promise<unknown>;
};
