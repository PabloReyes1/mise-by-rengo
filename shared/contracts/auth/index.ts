// Contrato v1 del módulo auth (Docs/08 §2.2, ADR-008). Dueño: Deniscito. Revisa: Pablito.
import { z } from 'zod';
import { idSchema, isoDateTimeSchema, moneySchema } from '../common/index.js';

export const DEVICE_TYPES = ['WAITER', 'CASH', 'KDS', 'ADMIN'] as const;
export const deviceTypeSchema = z.enum(DEVICE_TYPES);
export type DeviceType = z.infer<typeof deviceTypeSchema>;

/** Cabecera con el token del equipo (SC-01). El equipo se registra solo al entrar (SC-74). */
export const DEVICE_TOKEN_HEADER = 'x-device-token';

export const pinSchema = z.string().regex(/^\d{4,6}$/, 'El PIN debe tener de 4 a 6 dígitos');

/**
 * Tipo del equipo según el rol de quien entra (SC-74): define su pantalla de inicio, sus salas de
 * tiempo real y si guarda los PIN para la 🔑 sin conexión. Cambia cada vez que entra alguien.
 */
export function deviceTypeFor(permissions: readonly string[]): DeviceType {
  const has = (p: string) => permissions.includes(p);
  if (['config.restaurant', 'config.menu', 'config.users', 'config.roles'].some(has))
    return 'ADMIN';
  if (has('cash.open_shift')) return 'CASH';
  if (has('order.create') || has('table.open')) return 'WAITER';
  if (has('kds.operate')) return 'KDS';
  return 'WAITER';
}

/** Equipo registrado al entrar. El token solo viene la primera vez (se guarda en el equipo). */
export const loginDeviceSchema = z.object({
  deviceId: idSchema,
  deviceToken: z.string().min(32).optional(),
  offlinePrefix: z.string(),
  branchId: idSchema,
  type: deviceTypeSchema,
});
export type LoginDevice = z.infer<typeof loginDeviceSchema>;

// POST /api/auth/login (sin código ni equipo previo, SC-74)
export const loginRequestSchema = z.object({
  username: z.string().trim().toLowerCase().min(1).max(60),
  password: z.string().min(1).max(200),
});

// POST /api/auth/pin: usuario + PIN (SC-74)
export const pinLoginRequestSchema = z.object({
  username: z.string().trim().toLowerCase().min(1).max(60),
  pin: pinSchema,
});

// POST /api/auth/refresh y POST /api/auth/logout
export const refreshRequestSchema = z.object({ refreshToken: z.string().min(32) });

export const sessionUserSchema = z.object({
  id: idSchema,
  fullName: z.string(),
  username: z.string(),
});

export const sessionResponseSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  /** Segundos de vida del token de acceso (900 = 15 min) */
  expiresIn: z.number().int().positive(),
  user: sessionUserSchema,
  permissions: z.array(z.string()),
  branches: z.array(z.object({ id: idSchema, name: z.string() })),
});
export type SessionResponse = z.infer<typeof sessionResponseSchema>;

// Respuesta de login y PIN: la sesión y el equipo en que se abrió (SC-74)
export const loginResponseSchema = sessionResponseSchema.extend({ device: loginDeviceSchema });
export type LoginResponse = z.infer<typeof loginResponseSchema>;

// GET /api/auth/device-users (dispositivo, SC-07): usuarios para elegir antes del PIN.
// Con `?permission=` solo quienes tienen ese permiso: los que pueden autorizar una 🔑 (SC-40).
export const deviceUsersQuerySchema = z.object({
  permission: z.string().trim().min(1).max(60).optional(),
});
export const deviceUsersResponseSchema = z.array(z.object({ id: idSchema, fullName: z.string() }));

/**
 * GET /api/auth/pin-cache (Docs/09 §7): solo cajas y administración. Hash argon2id del PIN y
 * permisos de cada usuario con PIN de la sucursal, para validar la 🔑 sin conexión. El servidor
 * vuelve a validar el PIN y el permiso al sincronizar.
 */
export const pinCacheResponseSchema = z.object({
  users: z.array(
    z.object({
      id: idSchema,
      fullName: z.string(),
      /** Para entrar con usuario + PIN sin conexión (cambio de usuario en la caja, Docs/09 §7) */
      username: z.string(),
      pinHash: z.string(),
      permissions: z.array(z.string()),
    }),
  ),
});
export type PinCacheResponse = z.infer<typeof pinCacheResponseSchema>;

/** Autorización 🔑 en la misma petición (Docs/08 §1): vale para una sola acción. */
export const authorizationSchema = z.object({ userId: idSchema, pin: pinSchema });
export type Authorization = z.infer<typeof authorizationSchema>;

// ---------------------------------------------------------------------------
// Administración de usuarios y roles (Docs/08 §2.3, RF-030, Docs/03; H3 #21)
// ---------------------------------------------------------------------------

/** Contraseña: mínimo 10 caracteres (RNF-001) */
export const passwordSchema = z
  .string()
  .min(10, 'La contraseña debe tener al menos 10 caracteres')
  .max(200);

/** Usuario para entrar: se guarda en minúsculas, sin espacios */
export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,40}$/, 'Usa de 3 a 40 letras, números, punto o guion, sin espacios');

const fullNameSchema = z.string().trim().min(1, 'Escribe el nombre').max(80);
const emailSchema = z.email('Correo inválido').nullable();

// GET /api/users (config.users)
export const adminUserSchema = z.object({
  id: idSchema,
  fullName: z.string(),
  username: z.string(),
  email: z.string().nullable(),
  active: z.boolean(),
  hasPin: z.boolean(),
  /** Bloqueado por intentos fallidos (se desbloquea al editarlo) */
  locked: z.boolean(),
  roleIds: z.array(idSchema),
  branchIds: z.array(idSchema),
  lastLoginAt: isoDateTimeSchema.nullable(),
});
export type AdminUser = z.infer<typeof adminUserSchema>;
export const usersResponseSchema = z.array(adminUserSchema);

// POST /api/users (config.users) — idempotente por id
export const createUserRequestSchema = z.object({
  id: idSchema,
  fullName: fullNameSchema,
  username: usernameSchema,
  email: emailSchema.optional(),
  password: passwordSchema,
  pin: pinSchema.optional(),
  roleIds: z.array(idSchema).min(1, 'Elige al menos un rol'),
  branchIds: z.array(idSchema).min(1, 'Elige al menos una sucursal'),
});
export type CreateUserRequest = z.infer<typeof createUserRequestSchema>;

// PUT /api/users/:id (config.users). Sin password no se cambia; unlock quita el bloqueo por intentos
export const updateUserRequestSchema = z.object({
  fullName: fullNameSchema,
  email: emailSchema.optional(),
  active: z.boolean(),
  roleIds: z.array(idSchema).min(1, 'Elige al menos un rol'),
  branchIds: z.array(idSchema).min(1, 'Elige al menos una sucursal'),
  password: passwordSchema.optional(),
  unlock: z.boolean().optional(),
});
export type UpdateUserRequest = z.infer<typeof updateUserRequestSchema>;

// POST /api/users/:id/pin (config.users) — null quita el PIN (ya no entra por PIN ni autoriza)
export const setPinRequestSchema = z.object({ pin: pinSchema.nullable() });

// GET /api/roles (config.users, config.roles o config.discounts)
export const roleSchema = z.object({
  id: idSchema,
  name: z.string(),
  description: z.string(),
  /** Rol de sistema (Administrador): no se borra ni se renombra */
  isSystem: z.boolean(),
  permissions: z.array(z.string()),
  maxDiscountPct: moneySchema.nullable(),
  maxDiscountAmount: moneySchema.nullable(),
  userCount: z.int(),
});
export type Role = z.infer<typeof roleSchema>;
export const rolesResponseSchema = z.array(roleSchema);

export { PERMISSIONS, PERMISSION_CODES, type PermissionCode } from './permissions.js';

// GET /api/permissions (config.roles, config.users o config.discounts): catálogo del producto
export const permissionsResponseSchema = z.array(
  z.object({ code: z.string(), description: z.string() }),
);

const roleNameSchema = z.string().trim().min(1, 'Escribe el nombre del rol').max(60);
const permissionListSchema = z
  .array(z.string().min(1).max(60))
  .min(1, 'Elige al menos un permiso')
  .max(100);

// POST /api/roles (config.roles) — idempotente por id
export const createRoleRequestSchema = z.object({
  id: idSchema,
  name: roleNameSchema,
  description: z.string().trim().max(200).default(''),
  permissions: permissionListSchema,
});
export type CreateRoleRequest = z.input<typeof createRoleRequestSchema>;

// PUT /api/roles/:id (config.roles). El nombre de un rol de sistema no cambia
export const updateRoleRequestSchema = z.object({
  name: roleNameSchema,
  description: z.string().trim().max(200).default(''),
  permissions: permissionListSchema,
});
export type UpdateRoleRequest = z.input<typeof updateRoleRequestSchema>;

/** Porcentaje de 0.00 a 100.00 */
const percentSchema = moneySchema.refine((v) => Number(v) <= 100, 'El porcentaje va de 0 a 100');

// PUT /api/roles/:id/discount-limits (config.discounts, S-05). null = sin tope en esa medida
export const discountLimitsRequestSchema = z.object({
  maxDiscountPct: percentSchema.nullable(),
  maxDiscountAmount: moneySchema.nullable(),
});
export type DiscountLimitsRequest = z.infer<typeof discountLimitsRequestSchema>;

// GET /api/devices (config.devices, H3 #21): dispositivos de la sucursal del que pregunta
export const adminDeviceSchema = z.object({
  id: idSchema,
  name: z.string(),
  type: deviceTypeSchema,
  /** Navegador y sistema con que se registró */
  platform: z.string(),
  appVersion: z.string().nullable(),
  lastSeenAt: isoDateTimeSchema.nullable(),
  createdAt: isoDateTimeSchema,
  revokedAt: isoDateTimeSchema.nullable(),
  /** Es el dispositivo desde el que se pregunta */
  current: z.boolean(),
});
export type AdminDevice = z.infer<typeof adminDeviceSchema>;
export const devicesResponseSchema = z.array(adminDeviceSchema);

// PUT /api/devices/:id (config.devices): cambiar el nombre
export const renameDeviceRequestSchema = z.object({ name: z.string().trim().min(1).max(60) });
