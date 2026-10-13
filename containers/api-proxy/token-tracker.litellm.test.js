/** LiteLLM correlation is captured from trusted upstream response headers. */
'use strict';

require('./test-helpers/token-tracker-setup');
const fs = require('fs');
const { EventEmitter } = require('events');
const { trackTokenUsage, closeLogStream, TOKEN_LOG_FILE } = require('./token-tracker');

const gatewayCallId = 'b980db26-9512-45cc-b1da-c511a363b83f';
let invalidCase = 0;

async function capture(headers, chunks, requestId) {
  await closeLogStream();
  const response = new EventEmitter();
  response.statusCode = 200;
  response.headers = headers;
  trackTokenUsage(response, {
    requestId, provider: 'openai', path: '/v1/responses', startTime: Date.now(), metrics: null,
  });
  const forwarded = [];
  response.on('data', chunk => forwarded.push(chunk));
  for (const chunk of chunks) response.emit('data', Buffer.from(chunk));
  // Streaming usage must be finalized only when the response ends.
  await closeLogStream();
  const beforeEnd = fs.readFileSync(TOKEN_LOG_FILE, 'utf8');
  expect(beforeEnd).not.toContain(`"request_id":"${requestId}"`);
  response.emit('end');
  await closeLogStream();
  expect(Buffer.concat(forwarded).toString()).toBe(chunks.join(''));
  return fs.readFileSync(TOKEN_LOG_FILE, 'utf8').split('\n').filter(Boolean)
    .map(line => JSON.parse(line)).filter(record => record.request_id === requestId);
}

afterAll(async () => { await closeLogStream(); });

test.each([
  ['JSON', 'application/json', [JSON.stringify({
    id: 'resp-provider-id', model: 'gpt-4o', usage: { input_tokens: 100, output_tokens: 7 },
  })], false],
  ['SSE', 'text/event-stream', [
    'data: {"type":"response.created","response":{"id":"resp-provider-id"}}\n\n',
    'data: {"type":"response.completed","response":{"model":"gpt-4o","usage":',
    '{"input_tokens":100,"output_tokens":7}}}\n\ndata: [DONE]\n\n',
  ], true],
])('preserves distinct local and gateway IDs for %s responses', async (kind, contentType, chunks, streaming) => {
  const records = await capture({
    'content-type': contentType,
    'x-litellm-call-id': gatewayCallId,
    'x-litellm-response-cost': '0',
    'authorization': 'Bearer must-not-be-recorded',
    'set-cookie': 'session=must-not-be-recorded',
    'x-unrelated-id': 'must-not-be-recorded',
  }, chunks, `litellm-${kind}`);
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({
    request_id: `litellm-${kind}`, litellm_call_id: gatewayCallId,
    streaming, input_tokens: 100, output_tokens: 7,
  });
  expect(JSON.stringify(records)).not.toContain('must-not-be-recorded');
  expect(records[0]).not.toHaveProperty('response_cost');
});

test.each([
  undefined, '', 'bad id', 'id\r\nInjected: bad', 'id\n', ['id-a', 'id-b'],
  'id-a, id-b', 'a'.repeat(257), 42,
])('omits a missing or unsafe gateway ID: %j', async callId => {
  const requestId = `litellm-invalid-${invalidCase++}`;
  const records = await capture({ 'content-type': 'application/json', 'x-litellm-call-id': callId },
    [JSON.stringify({ usage: { input_tokens: 1, output_tokens: 1 } })], requestId);
  expect(records).toHaveLength(1);
  expect(records[0]).not.toHaveProperty('litellm_call_id');
  expect(records[0].request_id).toBe(requestId);
});

test('keeps the complete maximum-length gateway ID without truncation', async () => {
  const callId = 'a'.repeat(256);
  const records = await capture({ 'content-type': 'application/json', 'x-litellm-call-id': callId },
    [JSON.stringify({ usage: { input_tokens: 1, output_tokens: 1 } })], 'litellm-max-length');
  expect(records[0].litellm_call_id).toBe(callId);
});
