import type { z } from 'zod';
import type { activationSchema } from '@markora/contracts';
export function activationLink(token: z.infer<typeof activationSchema>): string {
  return window.location.origin + '/admin/' + (token.purpose === 'RESET' ? 'password-reset' : 'activate') + '#token=' + token.activation_token;
}
