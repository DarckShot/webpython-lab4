import type { Metadata } from 'next';
import './styles.css';

export const metadata: Metadata = {
  title: 'Практикум по вебу',
  description: 'Квиз экспериментального стенда xAPI',
};

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
