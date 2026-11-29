import { QUESTIONS } from '@lab4/protocol';
import { hash, mulberry32, shuffle } from './common.mjs';

function uuid(key) {
  const hex = hash(key);
  return (
    hex.slice(0, 8) +
    '-' +
    hex.slice(8, 12) +
    '-4' +
    hex.slice(13, 16) +
    '-a' +
    hex.slice(17, 20) +
    '-' +
    hex.slice(20, 32)
  );
}

export function schedule(cfg) {
  const random = mulberry32(cfg.seed);
  const seeds = cfg.randomizeOrder ? shuffle(cfg.blockSeeds, random) : cfg.blockSeeds;
  const orders = cfg.blockSeeds.map((_, index) => (index < cfg.blockSeeds.length / 2 ? 'AB' : 'BA'));
  const allocation = shuffle(
    Array.from({ length: cfg.aaRepetitions }, (_, index) => (index < cfg.aaRepetitions / 2 ? 'A1' : 'A2')),
    random,
  );
  const assigned = cfg.randomizeOrder ? shuffle(orders, random) : orders;
  return {
    aa: allocation.map((group, index) => ({ index: index + 1, group })),
    main: seeds.map((seed, index) => ({ index: index + 1, seed, order: assigned[index] })),
  };
}

export function makeSessions(specs, logicalId, cfg) {
  return specs.map((spec, index) => {
    const key = logicalId + '/' + spec.name;
    const registration = uuid(key);
    const actor = 's-' + registration;
    const actions = [{ action: 'start' }];
    for (let question = 1; question <= spec.depth; question++) {
      actions.push({ action: 'answer', question, response: QUESTIONS[question - 1].options[0].id });
    }
    if (spec.completed) actions.push({ action: 'finish' }, { action: 'badge' });
    const events = actions.map((action, indexInSession) => ({
      ...action,
      id: uuid(key + '/' + indexInSession),
      registration,
      actor,
      timestamp: new Date(Date.parse(cfg.logicalEpoch) + index * 10000 + indexInSession * 1000).toISOString(),
      sequence: indexInSession + 1,
    }));
    return { ...spec, registration, events };
  });
}

export function generateBlock(seed, cfg) {
  const random = mulberry32(seed);
  const size = cfg.completedPerBlock + cfg.interruptedPerBlock;
  const definitions = Array.from({ length: size }, (_, index) => {
    const completed = index < cfg.completedPerBlock;
    let depth = QUESTIONS.length;
    if (!completed) {
      const draw = random();
      const [first, second] = cfg.interruptedWeights;
      depth = draw < first ? 0 : draw < first + second ? 1 : 2;
    }
    return { name: 'session-' + (index + 1), depth, completed };
  });
  return makeSessions(cfg.randomizeOrder ? shuffle(definitions, random) : definitions, 'main-' + seed, cfg);
}

export function sourceRows(sessions) {
  const input = sessions
    .flatMap((session) =>
      session.events.map((event) => ({
        ...event,
        delivery: event.sequence === session.omitSequence ? 'omitted' : 'send',
        attemptsPlanned:
          event.sequence === session.duplicateSequence ? 2 : event.sequence === session.omitSequence ? 0 : 1,
      })),
    )
    .sort((a, b) => a.registration.localeCompare(b.registration) || a.sequence - b.sequence);
  const gold = sessions
    .map((session) => ({
      registration: session.registration,
      lastAnswered: session.depth,
      completed: session.completed ?? false,
    }))
    .sort((a, b) => a.registration.localeCompare(b.registration));
  return { input, gold };
}
