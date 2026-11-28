import { z } from 'zod';

export const uuidSchema = z.uuid().regex(/^[0-9a-f-]+$/);
export const timestampSchema = z.iso.datetime({ offset: false });
export const safeIntegerSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const roleSchema = z.enum(['EMPLOYEE', 'OUTLET_ADMIN', 'SUPER_ADMIN']);
export const scopeSchema = z.enum(['BOOTSTRAP', 'FULL']);
export const passwordSchema = z.string().min(12).max(128);
export const loginNameSchema = z.string().min(3).max(120).regex(/^[A-Za-z0-9@._+-]+$/);
export const reasonSchema = z.strictObject({ reason: z.string().trim().min(10).max(1000) });
export const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const userSchema = z.strictObject({
  id: uuidSchema, name: z.string(), login: z.string(), role: roleSchema,
  outlet_id: uuidSchema.nullable(), active: z.boolean(), mfa_enrolled: z.boolean(), password_set: z.boolean()
});
export const setPasswordSchema = z.strictObject({ token: tokenSchema, password: passwordSchema });
const loginFields = { login: loginNameSchema, password: z.string().min(1).max(128) };
export const loginSchema = z.discriminatedUnion('channel', [
  z.strictObject({
    ...loginFields, channel: z.literal('BROWSER'),
    totp_code: z.string().regex(/^\d{6}$/).optional(),
    recovery_code: z.string().regex(/^[A-Fa-f0-9]{8}(?:-[A-Fa-f0-9]{8}){3}$/).optional()
  }).refine(value => !(value.totp_code && value.recovery_code), 'Use one MFA method.'),
  z.strictObject({ ...loginFields, channel: z.literal('NATIVE'), device_id: uuidSchema.optional() })
]);
export const refreshSchema = z.discriminatedUnion('channel', [
  z.strictObject({ channel: z.literal('BROWSER') }),
  z.strictObject({ channel: z.literal('NATIVE'), refresh_token: tokenSchema })
]);
export const browserRequestSchema = z.strictObject({ channel: z.literal('BROWSER') });
const tokenResultFields = { access_token: z.string(), expires_in: z.literal(900), scope: scopeSchema, user: userSchema };
export const tokenResultSchema = z.union([
  z.strictObject({ ...tokenResultFields, csrf_token: tokenSchema }),
  z.strictObject({ ...tokenResultFields, refresh_token: tokenSchema })
]);
export const statusSchema = z.strictObject({ status: z.string() });
export const csrfSchema = z.strictObject({ csrf_token: tokenSchema });
export const activationSchema = z.strictObject({
  activation_token: tokenSchema, expires_at: timestampSchema, purpose: z.enum(['ACTIVATION', 'RESET'])
});
export const mfaSetupSchema = z.strictObject({
  provisioning_uri: z.string(), recovery_codes: z.array(z.string()).length(8), expires_at: timestampSchema
});
export const mfaConfirmSchema = z.strictObject({ code: z.string().regex(/^\d{6}$/) });
export const mfaVerificationSchema = z.strictObject({
  password: z.string().min(1).max(128), totp_code: z.string().regex(/^\d{6}$/).optional(),
  recovery_code: z.string().regex(/^[A-Fa-f0-9]{8}(?:-[A-Fa-f0-9]{8}){3}$/).optional(),
  reason: z.string().trim().min(10).max(1000)
}).refine(value => Number(!!value.totp_code) + Number(!!value.recovery_code) === 1, 'One MFA method is required.');
export const recoveryCodesSchema = z.strictObject({ recovery_codes: z.array(z.string()).length(8) });
export const pageQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(200).default(100),
  cursor: z.string().min(1).max(2000).optional()
});
export const searchQuerySchema = pageQuerySchema.extend({ search: z.string().max(120).optional() });
export function pageSchema<T extends z.ZodType>(item: T) {
  return z.strictObject({ items: z.array(item), next_cursor: z.string().nullable() });
}
export const membershipSchema = z.strictObject({
  id: uuidSchema, user_id: uuidSchema, outlet_id: uuidSchema, enabled: z.boolean(),
  valid_from: timestampSchema, valid_until: timestampSchema.nullable()
});
export const sessionSchema = z.strictObject({
  id: uuidSchema, channel: z.enum(['BROWSER', 'NATIVE']), device_id: uuidSchema.nullable(),
  scope: scopeSchema, created_at: timestampSchema, expires_at: timestampSchema,
  revoked_at: timestampSchema.nullable(), current: z.boolean()
});
export const deviceSchema = z.strictObject({
  id: uuidSchema, user_id: uuidSchema, label: z.string(),
  status: z.enum(['PENDING', 'ACTIVE', 'REJECTED', 'REVOKED']), created_at: timestampSchema,
  replacement_of: uuidSchema.nullable(), replacement_requested_at: timestampSchema.nullable(),
  replacement_request_id: uuidSchema.nullable(),
  approved_by: uuidSchema.nullable(), revoked_at: timestampSchema.nullable()
});
export const deviceRegisterSchema = z.strictObject({
  id: uuidSchema, public_key_pem: z.string().min(1).max(2000), label: z.string().trim().min(1).max(80)
});
export const deviceReplacementSchema = reasonSchema.extend({ previous_device_id: uuidSchema });
export const deviceChangeSchema = reasonSchema.extend({ pending_device_id: uuidSchema });
export const deviceChangeResultSchema = z.strictObject({ request_id: uuidSchema, status: z.literal('PENDING') });
export const deviceApprovalSchema = reasonSchema.extend({ revoke_previous: z.boolean() });

export type User = z.infer<typeof userSchema>;
export type Login = z.infer<typeof loginSchema>;
export type Refresh = z.infer<typeof refreshSchema>;
export type TokenResult = z.infer<typeof tokenResultSchema>;
export type Device = z.infer<typeof deviceSchema>;
export type PageQuery = z.infer<typeof pageQuerySchema>;
export type Session = z.infer<typeof sessionSchema>;
export type MfaVerification = z.infer<typeof mfaVerificationSchema>;
