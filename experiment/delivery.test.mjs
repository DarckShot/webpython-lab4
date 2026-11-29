import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyDelivery } from './delivery.mjs';

const event = { id: 'event-1', registration: 'session-1', attemptsPlanned: 1 };
const request = {
  id: event.id,
  registration: event.registration,
  reason: 'event',
  status: 200,
  expectedStatus: 200,
  outcome: 'inserted',
  responseId: event.id,
  expected: true,
  error: null,
};
const row = { statement: { id: event.id } };

test('an acknowledged action must be present in the PostgreSQL snapshot', () => {
  verifyDelivery([event], [row], [request]);
  assert.throws(() => verifyDelivery([event], [], [request]), /Confirmed action missing/);
});

test('a transport error is tracked without requiring a row from PostgreSQL', () => {
  verifyDelivery(
    [event],
    [],
    [{ ...request, status: 0, outcome: null, responseId: null, expected: false, error: 'timeout' }],
  );
});

test('an HTTP log cannot omit a planned action or certify a different response id', () => {
  assert.throws(() => verifyDelivery([event], [], []), /Missing or repeated initial attempt/);
  assert.throws(
    () => verifyDelivery([event], [row], [{ ...request, responseId: 'event-2' }]),
    /Incorrect HTTP outcome classification/,
  );
});
