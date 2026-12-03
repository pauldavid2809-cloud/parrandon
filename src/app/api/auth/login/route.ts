import { route, ok, fail, readJson, clientIp } from '@/lib/api';
import {
  adminPassword,
  clearAttempts,
  grantPersonal,
  grantRole,
  recordFailedAttempt,
  safeEqual,
  tooManyAttempts,
} from '@/lib/auth';
import { autenticarMiembro, type CredencialPersonal } from '@/lib/entradas/personal';
import { ROLES_PERSONAL, type RolPersonal } from '@/lib/entradas/personal-types';
import { store } from '@/lib/entradas/store';
import { STAFF_ROLES, type SessionRole, type StaffRole } from '@/lib/entradas/types';

export const POST = route(async (req) => {
  const { role, secret, usuario } = await readJson(req);
  // El freno cuenta por IP y por área: en el evento todos comparten el mismo WiFi,
  // y un PIN mal escrito en la puerta no debe bloquear a administración.
  const ip = `${clientIp(req)}:${String(role)}`;
  if (tooManyAttempts(ip)) return fail('Demasiados intentos. Espera unos minutos.', 429);

  const value = String(secret ?? '').trim();
  let valid = false;
  let personal: CredencialPersonal | null = null;
  if (usuario !== undefined) {
    if (typeof usuario === 'string' && ROLES_PERSONAL.includes(role as RolPersonal)) {
      personal = await autenticarMiembro(usuario, role as RolPersonal, value);
      valid = Boolean(personal);
    }
  } else if (role === 'admin') {
    valid = value.length > 0 && safeEqual(value, adminPassword());
  } else if (STAFF_ROLES.includes(role as StaffRole)) {
    const pin = await store().getPin(role as StaffRole);
    if (!pin) return fail('Este PIN todavía no está configurado. Pídelo a administración.', 409, { reason: 'pin_no_configurado' });
    valid = safeEqual(value, pin);
  } else {
    return fail('Área desconocida.');
  }

  if (!valid) {
    recordFailedAttempt(ip);
    await new Promise((r) => setTimeout(r, 400));
    if (usuario !== undefined) return fail('El nombre o PIN no corresponde a esta área.', 401);
    return fail(role === 'admin' ? 'Contraseña incorrecta.' : 'PIN incorrecto.', 401);
  }
  clearAttempts(ip);
  const roles = personal ? await grantPersonal(personal) : await grantRole(role as SessionRole);
  return ok({ roles });
});
