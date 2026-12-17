// Validación del SQL que escribe el modelo (Docs/10 §3, capa 3), tomada de DENGO-POS y endurecida
// para Mise: además de las palabras de escritura y sesión, rechaza `semantic.` y `public.` (el
// modelo solo usa las vistas del asistente, que ya vienen filtradas) e identificadores U&"…".
// No es la única defensa: el SQL corre con el rol _ro en una transacción de solo lectura.

export class AssistantSqlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AssistantSqlError';
  }
}

const MAX_LENGTH = 8000;

const FORBIDDEN_WORDS =
  /\b(insert|update|delete|merge|upsert|drop|alter|create|truncate|grant|revoke|copy|call|do|execute|prepare|deallocate|listen|notify|unlisten|vacuum|analyze|reindex|cluster|lock|set|reset|refresh|discard|checkpoint|load|security|owner|into|import|comment)\b/i;

const FORBIDDEN_FRAGMENTS =
  /(pg_|information_schema|\bsemantic\b|\bpublic\b|current_setting|set_config|dblink|\blo_|query_to|_to_xml|\bxpath|table_to|cursor_to|schema_to|database_to|\bcurrent_user\b|\bsession_user\b|\buser\s*\(|version\s*\(|txid_|\bu&|\$)/i;

/** Devuelve el SQL limpio (sin `;` final) o lanza AssistantSqlError con un mensaje para el modelo. */
export function validateSql(raw: string): string {
  const sql = raw.trim().replace(/;+\s*$/, '');
  if (!sql) throw new AssistantSqlError('La consulta está vacía.');
  if (sql.length > MAX_LENGTH) throw new AssistantSqlError('La consulta es demasiado larga.');
  if (sql.includes(';')) throw new AssistantSqlError('Solo se permite una sentencia (sin ";").');
  if (/--|\/\*/.test(sql))
    throw new AssistantSqlError('No se permiten comentarios en la consulta.');
  if (!/^(select|with)\b/i.test(sql))
    throw new AssistantSqlError('La consulta debe empezar con SELECT o WITH.');
  // Las palabras dentro de textos entre comillas no importan: motivo ILIKE '%actualizar%' es válido
  const withoutLiterals = sql.replace(/'(?:[^']|'')*'/g, "''");
  const word = withoutLiterals.match(FORBIDDEN_WORDS);
  if (word)
    throw new AssistantSqlError(
      `Palabra no permitida: "${word[0]}". Solo se permiten consultas de lectura.`,
    );
  const fragment = withoutLiterals.match(FORBIDDEN_FRAGMENTS);
  if (fragment)
    throw new AssistantSqlError(
      `Elemento no permitido: "${fragment[0]}". Usa solo las vistas documentadas, sin esquema.`,
    );
  return sql;
}
