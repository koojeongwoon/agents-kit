// This is a deployment constant. No username, path or destination comes from
// a project Manifest, a local MCP definition or a GUI request.
export const gateway = Object.freeze({id: 'tools-gateway', resource: 'https://tools-gateway.lynply.com/mcp'});

export async function readGatewayMetadata(request = fetch) {
  const resource = new URL(gateway.resource);
  try {
    const response = await request(new URL('/.well-known/oauth-protected-resource' + resource.pathname, resource), {
      headers: {accept: 'application/json'}, credentials: 'omit', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(4000)
    });
    if (!response.ok || !response.body || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') || '')) {
      await response.body?.cancel();
      return response.status === 404 ? 'unsupported' : 'unavailable';
    }
    const reader = response.body.getReader();
    let length = 0;
    const chunks = [];
    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        length += value.length;
        if (length > 16384) return 'invalid';
        chunks.push(value);
      }
    } finally { await reader.cancel(); }
    let metadata;
    try { metadata = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(Buffer.concat(chunks))); }
    catch { return 'invalid'; }
    if (metadata?.resource !== gateway.resource || !Array.isArray(metadata.bearer_methods_supported)
      || !metadata.bearer_methods_supported.includes('header')) return 'invalid';
    const profile = metadata.tools_gateway;
    if (profile === undefined) return 'unsupported';
    return profile?.schema_version === 1 && profile.connection_id === gateway.id
      && profile.device_proof === 'unsupported' && profile.authorization === 'per_request' ? 'recognized' : 'invalid';
  } catch { return 'unavailable'; }
}
