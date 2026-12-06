// Cliente de Prisma 7 sin motor Rust, con el adaptador de node-postgres (ADR-002, ADR-012).
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

/**
 * La sesión va siempre en UTC: el adaptador envía las fechas de Node sin zona horaria y, con otra
 * zona en el servidor, PostgreSQL las guardaría corridas. La hora local de negocio la calculan las
 * funciones `semantic.*` y `businessDate` con la zona del restaurante, nunca la de la sesión.
 */
export function createPrisma(databaseUrl: string): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl, options: '-c TimeZone=UTC' }),
  });
}

/** Consulta mínima para saber si la base responde (la usa /api/health). */
export function pingDb(prisma: PrismaClient): Promise<unknown> {
  return prisma.$queryRaw`SELECT 1`;
}
