// El adaptador de node-postgres envía las fechas sin zona horaria: si la sesión de PostgreSQL no está
// en UTC (p. ej. un servidor con TZ=America/Guatemala), se guardarían corridas. createPrisma fija UTC.
import { afterAll, describe, expect, it } from 'vitest';
import { createPrisma } from './db.js';
import { TEST_DATABASE_URL } from './test-db.js';

const prisma = createPrisma(TEST_DATABASE_URL);
afterAll(() => prisma.$disconnect());

describe('createPrisma', () => {
  it('la sesión de la base trabaja en UTC', async () => {
    const [row] = await prisma.$queryRaw<
      { tz: string }[]
    >`SELECT current_setting('TimeZone') AS tz`;
    expect(row!.tz).toBe('UTC');
  });

  it('una fecha de Node llega a timestamptz sin correrse', async () => {
    const at = new Date('2026-12-07T01:30:00.000Z'); // 19:30 en Guatemala
    const [row] = await prisma.$queryRaw<{ ms: number }[]>`
      SELECT (extract(epoch FROM ${at}::timestamptz) * 1000)::float8 AS ms`;
    expect(row!.ms).toBe(at.getTime());
  });
});
