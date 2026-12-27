import * as oauth from './oauth.js';
import type { ConnectorAdapter } from './types.js';

const adapter: ConnectorAdapter = {
  key: 'web',
  oauth,
  async ingestEvent() {
    throw new Error('web.ingestEvent not implemented');
  },
  async send() {
    throw new Error('web.send not implemented');
  },
};

export default adapter;
