import { fail, ok, readJson, route } from '@/lib/api';
import { asignarMesaDerivacion, obtenerTurnoUbicacion } from '@/lib/entradas/derivaciones';

type Context = { params: Promise<{ id: string }> };

export const GET = route<Context>(async (_req, { params }) => {
  const { id } = await params;
  return ok({ turno: await obtenerTurnoUbicacion(id) });
}, ['ubicacion']);

export const PATCH = route<Context>(async (req, { params }) => {
  const { id } = await params;
  const { tableId } = await readJson(req);
  if (typeof tableId !== 'string' || !tableId.trim()) return fail('Elige una mesa.');
  return ok({ turno: await asignarMesaDerivacion(id, tableId.trim().toUpperCase()) });
}, ['ubicacion']);
