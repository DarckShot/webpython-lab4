export async function POST(request: Request): Promise<Response> {
  try {
    const upstream = await fetch(new URL('/api/events', process.env.API_URL ?? 'http://api:3001'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: await request.text(),
      signal: AbortSignal.timeout(5000),
    });
    return new Response(upstream.body, {
      status: upstream.status,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch {
    return Response.json({ message: 'Сервис квиза недоступен' }, { status: 502 });
  }
}
