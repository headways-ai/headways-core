// Resource route (no component): document requests get the JSON body, not
// the SSR shell. Uptime checks match on this.
export const loader = () => Response.json({ status: 'ok' });
