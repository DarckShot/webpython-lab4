export const HOME: string;
export const QUIZ: string;
export const BADGE: string;
export const VERBS: Record<Action, string>;
export const QUESTIONS: ReadonlyArray<{
  title: string;
  options: ReadonlyArray<{ id: string; label: string }>;
}>;
export type Action = 'start' | 'answer' | 'finish' | 'badge';
export interface QuizEvent {
  run_id: string;
  id: string;
  registration: string;
  actor: string;
  action: Action;
  timestamp: string;
  sequence: number;
  question?: number;
  response?: string;
}
