import { ok, readJson, route } from '@/lib/api';
import { actualizarMiembro, crearMiembro, listarPersonal } from '@/lib/entradas/personal';

export const GET = route(async () => ok({ miembros: await listarPersonal() }), ['admin']);

export const POST = route(async (req) => {
  const { nombre, rol, pin } = await readJson(req);
  return ok({ miembro: await crearMiembro(nombre, rol, pin) });
}, ['admin']);

export const PATCH = route(async (req) => {
  const { id, rol, pin } = await readJson(req);
  return ok({ miembro: await actualizarMiembro(id, rol, pin) });
}, ['admin']);
