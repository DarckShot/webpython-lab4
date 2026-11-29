'use client';

import { useRef, useState } from 'react';
import { QUESTIONS, type QuizEvent } from '@lab4/protocol';

const RUN = 'demo';

export default function Quiz() {
  const [step, setStep] = useState(-1);
  const [selected, setSelected] = useState('');
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const queue = useRef<QuizEvent[]>([]);
  const flushing = useRef(false);
  const registration = useRef('');

  function event(action: QuizEvent['action'], sequence: number, extra: Partial<QuizEvent> = {}): QuizEvent {
    return {
      run_id: RUN,
      registration: registration.current,
      id: crypto.randomUUID(),
      actor: 's-' + registration.current,
      action,
      sequence,
      timestamp: new Date().toISOString(),
      ...extra,
    };
  }

  async function flush(): Promise<void> {
    if (flushing.current) return;
    flushing.current = true;
    setPending(true);
    setFailed(false);
    try {
      while (queue.current.length > 0) {
        const response = await fetch('/api/events', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(queue.current[0]),
          keepalive: true,
        });
        if (!response.ok) throw new Error('Unable to save action');
        queue.current.shift();
      }
    } catch {
      setFailed(true);
    } finally {
      flushing.current = false;
      setPending(false);
    }
  }

  function move(next: number): void {
    setStep(next);
    setSelected('');
    requestAnimationFrame(() => heading.current?.focus());
  }

  function start(): void {
    registration.current = crypto.randomUUID();
    queue.current.push(event('start', 1));
    move(0);
    void flush();
  }

  function answer(): void {
    if (!selected) return;
    queue.current.push(event('answer', step + 2, { question: step + 1, response: selected }));
    if (step === QUESTIONS.length - 1) {
      queue.current.push(event('finish', QUESTIONS.length + 2), event('badge', QUESTIONS.length + 3));
    }
    move(step + 1);
    void flush();
  }

  const question = QUESTIONS[step];
  return (
    <section className="card" aria-labelledby="quiz-title">
      <div
        className="progress"
        aria-label={question ? `Вопрос ${step + 1} из ${QUESTIONS.length}` : undefined}
      >
        {QUESTIONS.map((item, index) => (
          <span key={item.title} className={step >= index ? 'filled' : ''} />
        ))}
      </div>
      {step === -1 && (
        <>
          <h1 id="quiz-title" ref={heading} tabIndex={-1}>
            Основы веба
          </h1>
          <p className="intro">
            Ответьте на три вопроса про HTTP и xAPI, чтобы получить бейдж за прохождение.
          </p>
          <button className="primary" onClick={start}>
            Начать квиз <span aria-hidden="true">→</span>
          </button>
        </>
      )}
      {question && (
        <>
          <p className="caption">
            Вопрос {step + 1} из {QUESTIONS.length}
          </p>
          <h1 id="quiz-title" ref={heading} tabIndex={-1}>
            {question.title}
          </h1>
          <form
            onSubmit={(submit) => {
              submit.preventDefault();
              answer();
            }}
          >
            <fieldset>
              <legend className="sr-only">Варианты ответа</legend>
              {question.options.map((option) => (
                <label className="option" key={option.id}>
                  <input
                    type="radio"
                    name="answer"
                    value={option.id}
                    checked={selected === option.id}
                    onChange={() => setSelected(option.id)}
                  />
                  {option.label}
                </label>
              ))}
            </fieldset>
            <button className="primary" disabled={!selected}>
              Ответить <span aria-hidden="true">→</span>
            </button>
          </form>
        </>
      )}
      {step === QUESTIONS.length && (
        <>
          <div className="badge" aria-hidden="true">
            ✓
          </div>
          <h1 id="quiz-title" ref={heading} tabIndex={-1}>
            Квиз пройден
          </h1>
          <p className="intro">Вы ответили на все три вопроса и получили бейдж за прохождение.</p>
          <button className="secondary" onClick={() => move(-1)}>
            Пройти ещё раз
          </button>
        </>
      )}
      <div className="status" aria-live="polite">
        {failed && (
          <>
            <span>Действия пока не сохранены.</span>{' '}
            <button className="retry" onClick={flush}>
              Повторить отправку
            </button>
          </>
        )}
        {pending && <span>Сохраняем действия…</span>}
      </div>
    </section>
  );
}
