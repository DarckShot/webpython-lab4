import Quiz from './quiz';

export default function Page() {
  return (
    <main className="shell">
      <header className="masthead">
        <span className="mark" aria-hidden="true">
          W
        </span>
        Практикум по вебу
      </header>
      <Quiz />
    </main>
  );
}
