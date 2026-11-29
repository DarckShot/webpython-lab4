const HOME = 'https://quiz.example';
const QUIZ = HOME + '/q/web';
const BADGE = HOME + '/badges/web-complete';
const VERBS = Object.freeze({
  start: 'http://adlnet.gov/expapi/verbs/initialized',
  answer: 'http://adlnet.gov/expapi/verbs/answered',
  finish: 'http://adlnet.gov/expapi/verbs/completed',
  badge: HOME + '/verbs/earned',
});
const QUESTIONS = [
  {
    title: 'Какой HTTP-метод обычно читает ресурс?',
    options: [
      { id: 'get', label: 'GET' },
      { id: 'post', label: 'POST' },
    ],
  },
  {
    title: 'Какой HTTP-статус означает успешный ответ?',
    options: [
      { id: '200', label: '200' },
      { id: '404', label: '404' },
    ],
  },
  {
    title: 'В каком формате записывается утверждение xAPI?',
    options: [
      { id: 'json', label: 'JSON' },
      { id: 'html', label: 'HTML' },
    ],
  },
];
module.exports = { HOME, QUIZ, BADGE, VERBS, QUESTIONS };
