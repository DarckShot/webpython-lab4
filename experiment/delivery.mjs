import assert from 'node:assert/strict';

const expectedStatusByReason = new Map([
  ['event', 200],
  ['planned-duplicate', 200],
  ['retry-after-error', 200],
  ['conflict', 409],
  ['invalid', 400],
]);

export function verifyDelivery(input, statements, requests) {
  const byId = new Map(input.map((event) => [event.id, event]));
  const stored = new Set(statements.map(({ statement }) => statement.id));
  const planned = new Map();
  for (const request of requests) {
    const event = byId.get(request.id);
    assert.ok(
      event && event.attemptsPlanned > 0 && event.registration === request.registration,
      'HTTP log contains an unplanned action: ' + request.id,
    );
    assert.equal(request.expectedStatus, expectedStatusByReason.get(request.reason));
    assert.equal(typeof request.expected, 'boolean');
    const accepted =
      request.status === 200 &&
      !request.error &&
      (request.outcome === 'inserted' || request.outcome === 'duplicate');
    const matches =
      request.expectedStatus === 200
        ? accepted && (!Object.hasOwn(request, 'responseId') || request.responseId === request.id)
        : !request.error && request.status === request.expectedStatus;
    assert.equal(request.expected, matches, 'Incorrect HTTP outcome classification: ' + request.id);
    if (matches && request.expectedStatus === 200) {
      assert.ok(stored.has(request.id), 'Confirmed action missing from PostgreSQL snapshot: ' + request.id);
    }
    if (request.reason === 'event' || request.reason === 'planned-duplicate') {
      const counts = planned.get(event.id) ?? { event: 0, 'planned-duplicate': 0 };
      counts[request.reason]++;
      planned.set(event.id, counts);
    }
  }

  for (const event of input) {
    const counts = planned.get(event.id);
    assert.equal(
      counts?.event ?? 0,
      Number(event.attemptsPlanned > 0),
      'Missing or repeated initial attempt: ' + event.id,
    );
    assert.equal(
      counts?.['planned-duplicate'] ?? 0,
      Math.max(0, event.attemptsPlanned - 1),
      'Unexpected duplicate count: ' + event.id,
    );
  }
}
