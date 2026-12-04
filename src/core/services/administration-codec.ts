// Administration uses the SDK's native app-api envelope. Keep its encoding
// beside the UI's administration clients instead of translating in the bridge.
export function administrationRequest(body: unknown): unknown {
  return {contract: 'app-api/0.5', message: {kind: 'administration_request', value: body}};
}

export function administrationResponse(reply: unknown): unknown {
  if (!record(reply) || reply['contract'] !== 'app-api/0.5' || !record(reply['message']) || reply['message']['kind'] !== 'administration_response') {
    throw new Error('Invalid administration response');
  }
  return reply['message'];
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
