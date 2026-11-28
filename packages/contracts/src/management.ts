import { z } from 'zod';
import { uuidSchema, timestampSchema, safeIntegerSchema, loginNameSchema, reasonSchema, pageQuerySchema } from './auth.js';

export const outletCreateSchema = z.strictObject({
  id: uuidSchema, code: z.string().regex(/^[A-Z0-9_-]{2,30}$/),
  name: z.string().trim().min(1).max(100), timezone: z.string().trim().min(1).max(100), active: z.boolean()
});
export const outletSchema = outletCreateSchema.extend({ policy_version: safeIntegerSchema });
export const outletUpdateSchema = reasonSchema.extend({
  policy_version: safeIntegerSchema, name: z.string().trim().min(1).max(100).optional(),
  timezone: z.string().trim().min(1).max(100).optional(), active: z.boolean().optional()
}).refine(value => value.name !== undefined || value.timezone !== undefined || value.active !== undefined, 'A change is required.');
export const employeeCreateSchema = z.strictObject({
  id: uuidSchema, name: z.string().trim().min(1).max(100), login: loginNameSchema, outlet_id: uuidSchema
});
export const employeeUpdateSchema = z.strictObject({
  name: z.string().trim().min(1).max(100).optional(), active: z.boolean().optional(), reason: z.string().trim().min(10).max(1000)
}).refine(value => value.name !== undefined || value.active !== undefined, 'A change is required.');
export const adminCreateSchema = employeeCreateSchema.omit({ outlet_id: true }).extend({
  role: z.enum(['OUTLET_ADMIN', 'SUPER_ADMIN']), outlet_id: uuidSchema.nullable()
}).refine(value => value.role === 'OUTLET_ADMIN' ? value.outlet_id !== null : value.outlet_id === null, 'Check role and outlet.');
export const adminUpdateSchema = reasonSchema.extend({
  name: z.string().trim().min(1).max(100).optional(), active: z.boolean().optional(),
  role: z.enum(['OUTLET_ADMIN', 'SUPER_ADMIN']).optional(), outlet_id: uuidSchema.nullable().optional()
}).refine(value => value.name !== undefined || value.active !== undefined || value.role !== undefined || value.outlet_id !== undefined, 'A change is required.');
export const transferSchema = reasonSchema.extend({ outlet_id: uuidSchema, effective_at: timestampSchema });
export const displayCreateSchema = z.strictObject({ id: uuidSchema, outlet_id: uuidSchema, label: z.string().trim().min(1).max(80) });
export const displaySchema = displayCreateSchema.extend({
  status: z.enum(['UNPAIRED', 'ACTIVE', 'REVOKED']), last_seen: timestampSchema.nullable(),
  created_by: uuidSchema, revoked_at: timestampSchema.nullable()
});
export const hardwareCreateSchema = displayCreateSchema;
export const hardwareSchema = hardwareCreateSchema.extend({
  status: z.enum(['ACTIVE', 'REVOKED']), key_id: z.string(), sensor_epoch: safeIntegerSchema,
  config_version: safeIntegerSchema, last_seen: timestampSchema.nullable(),
  firmware_version: z.string().nullable(), queue_depth: safeIntegerSchema, revoked_at: timestampSchema.nullable()
});
export const hardwareProvisionSchema = z.strictObject({ device: hardwareSchema, secret_base64url: z.string() });
export const hardwareRotationSchema = z.strictObject({
  device_id: uuidSchema, key_id: z.string(), secret_base64url: z.string(), old_key_expires_at: timestampSchema
});
export const hardwareKeySchema = z.strictObject({
  key_id: z.string(), issued_at: timestampSchema, expires_at: timestampSchema.nullable(), revoked_at: timestampSchema.nullable()
});
export const sensorResetSchema = reasonSchema.extend({
  expected_sensor_epoch: safeIntegerSchema, confirm_physical_reset: z.literal(true)
});
export const bindingSchema = z.strictObject({
  id: uuidSchema, device_id: uuidSchema, slot: safeIntegerSchema, sensor_epoch: safeIntegerSchema,
  revision: safeIntegerSchema, employee_id: uuidSchema, active: z.boolean(),
  valid_from: timestampSchema, valid_until: timestampSchema.nullable()
});
export const bindingCreateSchema = reasonSchema.extend({ employee_id: uuidSchema, sensor_epoch: safeIntegerSchema });
export const bindingRevokeSchema = reasonSchema.extend({ expected_revision: safeIntegerSchema });
export const auditQuerySchema = pageQuerySchema.extend({ outlet_id: uuidSchema.optional() });
export const auditSchema = z.strictObject({
  id: uuidSchema, actor_type: z.enum(['USER', 'OPERATOR', 'SYSTEM']), actor_id: uuidSchema.nullable(),
  action: z.string(), target_id: uuidSchema.nullable(), outlet_id: uuidSchema.nullable(),
  metadata: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  reason: z.string().nullable(), request_id: uuidSchema, created_at: timestampSchema
});

export type Outlet = z.infer<typeof outletSchema>;
export type Hardware = z.infer<typeof hardwareSchema>;
export type DisplayRecord = z.infer<typeof displaySchema>;
export type Binding = z.infer<typeof bindingSchema>;
