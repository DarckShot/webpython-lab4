import 'reflect-metadata';
import {
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  HttpCode,
  Module,
  Post,
  ServiceUnavailableException,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { collectDefaultMetrics, Counter, Histogram, Registry } from 'prom-client';
import { encode, readEvent } from './events';

const db = new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 2000 });
const metrics = new Registry();
collectDefaultMetrics({ register: metrics });
const received = new Counter({
  name: 'quiz_events_total',
  help: 'Actions processed by outcome',
  labelNames: ['outcome'] as const,
  registers: [metrics],
});
const latency = new Histogram({
  name: 'quiz_event_seconds',
  help: 'Time spent accepting actions',
  registers: [metrics],
});

@Controller()
class AppController {
  @Get('health')
  async health(): Promise<{ status: string }> {
    try {
      await db.query('SELECT 1 FROM statements LIMIT 1');
      return { status: 'ok' };
    } catch {
      throw new ServiceUnavailableException('Statements table unavailable');
    }
  }

  @Get('metrics')
  @Header('Content-Type', metrics.contentType)
  async scrape(): Promise<string> {
    return metrics.metrics();
  }

  @Post('api/events')
  @HttpCode(200)
  async receive(@Body() body: unknown): Promise<{ id: string; outcome: string }> {
    const end = latency.startTimer();
    try {
      const event = readEvent(body);
      const { rows } = await db.query<{ inserted: boolean }>(
        'INSERT INTO statements (run_id, statement_id, registration, sequence, statement) ' +
          'VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING true AS inserted',
        [event.run_id, event.id, event.registration, event.sequence, encode(event)],
      );
      let outcome = 'inserted';
      if (rows.length === 0) {
        const existing = await db.query<{ equal: boolean }>(
          'SELECT sequence = $3 AND statement = $4::jsonb AS equal FROM statements ' +
            'WHERE run_id = $1 AND statement_id = $2',
          [event.run_id, event.id, event.sequence, encode(event)],
        );
        if (!existing.rows[0]?.equal)
          throw new ConflictException('UUID is already used with different content');
        outcome = 'duplicate';
      }
      received.inc({ outcome });
      return { id: event.id, outcome };
    } catch (error) {
      received.inc({ outcome: 'rejected' });
      throw error;
    } finally {
      end();
    }
  }
}

@Module({ controllers: [AppController] })
class AppModule {}

async function main(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  await app.listen(3001, '0.0.0.0');
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
