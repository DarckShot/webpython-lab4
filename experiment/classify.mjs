import { QUESTIONS, QUIZ, VERBS } from '@lab4/protocol';

export function predict(registrations, rows, mode, baselineStep) {
  const summaries = new Map(
    registrations.map((id) => [
      id,
      {
        initialized: false,
        completed: false,
        answers: new Set(),
      },
    ]),
  );
  for (const { statement } of rows) {
    const summary = summaries.get(statement.context.registration);
    if (!summary) continue;
    const verb = statement.verb.id;
    const object = statement.object.id;
    if (verb === VERBS.start && object === QUIZ) summary.initialized = true;
    if (verb === VERBS.finish && object === QUIZ) summary.completed = true;
    if (
      mode === 'B' &&
      verb === VERBS.answer &&
      statement.context.contextActivities?.parent.some((parent) => parent.id === QUIZ)
    ) {
      const step = QUESTIONS.findIndex((_, index) => object === QUIZ + '/' + (index + 1)) + 1;
      if (step > 0) summary.answers.add(step);
    }
  }
  return registrations.map((registration) => {
    const { initialized, completed, answers } = summaries.get(registration);
    let step = null;
    if (initialized && mode === 'A') step = completed ? QUESTIONS.length : baselineStep;
    if (initialized && mode === 'B') {
      step = 0;
      while (answers.has(step + 1)) step++;
    }
    return { registration, step };
  });
}

export function score(gold, predictions) {
  const byId = new Map(predictions.map(({ registration, step }) => [registration, step]));
  const groups = { interrupted: [], completed: [] };
  for (const row of gold) {
    const predicted = byId.get(row.registration) ?? null;
    groups[row.completed ? 'completed' : 'interrupted'].push({ ...row, predicted });
  }
  return Object.fromEntries(
    Object.entries(groups).map(([group, rows]) => {
      const matrix = Array.from({ length: 4 }, () => Array(5).fill(0));
      let correct = 0;
      let unknown = 0;
      for (const row of rows) {
        matrix[row.lastAnswered][row.predicted ?? 4]++;
        if (row.lastAnswered === row.predicted) correct++;
        if (row.predicted === null) unknown++;
      }
      return [
        group,
        {
          n: rows.length,
          correct,
          unknown,
          accuracy: rows.length ? (100 * correct) / rows.length : null,
          matrix,
        },
      ];
    }),
  );
}
