import { createHmac } from 'node:crypto';

export type DeliverySignatureHeaders = {
  'webhook-id': string;
  'webhook-timestamp': string;
  'webhook-signature': string;
};

/** Standard Webhooks v1: `v1,<hex HMAC-SHA256(secret, "{timestamp}.{rawBody}")>`. */
export function signDelivery(args: {
  secret: string;
  body: string;
  timestamp: number;
  eventId: string;
}): DeliverySignatureHeaders {
  const timestamp = String(args.timestamp);
  const signature = createHmac('sha256', args.secret)
    .update(`${timestamp}.${args.body}`)
    .digest('hex');
  return {
    'webhook-id': args.eventId,
    'webhook-timestamp': timestamp,
    'webhook-signature': `v1,${signature}`,
  };
}

export function verifyDeliverySignature(args: {
  secret: string;
  body: string;
  'webhook-id': string;
  'webhook-timestamp': string;
  'webhook-signature': string;
  toleranceSeconds: number;
  now?: number;
}): boolean {
  const now = args.now ?? Math.floor(Date.now() / 1000);
  const ts = Number(args['webhook-timestamp']);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > args.toleranceSeconds) return false;
  const expected = createHmac('sha256', args.secret)
    .update(`${args['webhook-timestamp']}.${args.body}`)
    .digest('hex');
  return args['webhook-signature'] === `v1,${expected}`;
}
