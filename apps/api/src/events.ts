import { BadRequestException } from '@nestjs/common';
import { BADGE, HOME, QUESTIONS, QUIZ, VERBS, type Action, type QuizEvent } from '@lab4/protocol';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const namespace = /^[a-z0-9][a-z0-9-]{0,79}$/;
const utc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
const fields = new Set([
  'run_id',
  'id',
  'registration',
  'actor',
  'action',
  'timestamp',
  'sequence',
  'question',
  'response',
]);

export function readEvent(body: unknown): QuizEvent {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('Expected a single event object');
  }
  const event = body as Record<string, unknown>;
  const { run_id, id, registration, actor, action, timestamp, sequence, question, response } = event;
  if (
    Object.keys(event).some((key) => !fields.has(key)) ||
    typeof run_id !== 'string' ||
    !namespace.test(run_id) ||
    typeof actor !== 'string' ||
    !namespace.test(actor) ||
    typeof id !== 'string' ||
    !uuid.test(id) ||
    typeof registration !== 'string' ||
    !uuid.test(registration) ||
    typeof action !== 'string' ||
    !Object.hasOwn(VERBS, action) ||
    typeof timestamp !== 'string' ||
    !utc.test(timestamp) ||
    !Number.isFinite(Date.parse(timestamp)) ||
    new Date(timestamp).toISOString() !== timestamp.replace(/(?<!\.\d{3})Z$/, '.000Z') ||
    typeof sequence !== 'number' ||
    !Number.isInteger(sequence) ||
    sequence < 1 ||
    sequence > 2147483647
  ) {
    throw new BadRequestException('Invalid event fields');
  }
  if (action === 'answer') {
    if (
      typeof question !== 'number' ||
      !Number.isInteger(question) ||
      !QUESTIONS[question - 1]?.options.some((option) => option.id === response)
    ) {
      throw new BadRequestException('Invalid question or option');
    }
  } else if (question !== undefined || response !== undefined) {
    throw new BadRequestException('Only an answer can carry a question and response');
  }
  return event as unknown as QuizEvent;
}

interface Statement {
  id: string;
  actor: { objectType: 'Agent'; account: { homePage: string; name: string } };
  verb: { id: string };
  object: { objectType: 'Activity'; id: string };
  context: { registration: string; contextActivities?: { parent: [{ id: string }] } };
  result?: { response: string } | { completion: true };
  timestamp: string;
}

export function encode(event: QuizEvent): Statement {
  const objectId: Record<Action, string> = {
    start: QUIZ,
    answer: QUIZ + '/' + event.question,
    finish: QUIZ,
    badge: BADGE,
  };
  const statement: Statement = {
    id: event.id,
    actor: { objectType: 'Agent', account: { homePage: HOME, name: event.actor } },
    verb: { id: VERBS[event.action] },
    object: { objectType: 'Activity', id: objectId[event.action] },
    context: { registration: event.registration },
    timestamp: event.timestamp,
  };
  if (event.action === 'answer') {
    statement.context.contextActivities = { parent: [{ id: QUIZ }] };
    statement.result = { response: event.response! };
  }
  if (event.action === 'finish') statement.result = { completion: true };
  return statement;
}
