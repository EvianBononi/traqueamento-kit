import type { Env } from './deps';

/**
 * Como o painel fala com o motor (compra de teste): pelo Service Binding MOTOR (Worker tk-motor,
 * sem passar pela internet) ou, sem o binding (ambiente local), por https://MOTOR_HOST.
 */
export function motorClient(env: Pick<Env, 'MOTOR' | 'MOTOR_HOST'>): { fetch: typeof fetch; motorHost: string } {
  const binding = env.MOTOR;
  if (binding) return { fetch: (input, init) => binding.fetch(input, init), motorHost: env.MOTOR_HOST };
  return { fetch: (input, init) => fetch(input, init), motorHost: env.MOTOR_HOST };
}
