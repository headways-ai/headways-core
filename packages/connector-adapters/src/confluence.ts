import * as oauth from './oauth.js';
import type { ConnectorAdapter } from './types.js';

const adapter: ConnectorAdapter = {
  key: 'confluence',
  oauth,
  async ingestEvent() {
    throw new Error('confluence.ingestEvent not implemented');
  },
  async send() {
    throw new Error('confluence.send not implemented');
  },
};

export default adapter;
