import { route, ok, fail, readJson } from '@/lib/api';
import { ventaTaquilla } from '@/lib/entradas/service';
import { staffView } from '@/lib/entradas/staff-view';
import { resolverDerivacionesTaquilla } from '@/lib/entradas/derivaciones';

export const POST = route(async (req) => {
  const body = await readJson(req);
  if (typeof body.code !== 'string') return fail('Falta la entrada.');
  const elegirEnUbicacion = body.elegirEnUbicacion === true;
  const entrada = await ventaTaquilla(body.code, {
    ...body,
    elegirEnUbicacion,
    enterNow: !elegirEnUbicacion && body.enterNow !== false,
  }, 'Taquilla');
  if (!entrada) return fail('La venta se registró, pero no se pudo volver a leer la entrada.', 409);

  const enviar = !entrada.tableId && (elegirEnUbicacion || Boolean(entrada.pagoAplazadoAt));
  const derivacion = await resolverDerivacionesTaquilla(entrada, enviar);
  return ok({ entrada: staffView(entrada, true), ...derivacion });
}, ['taquilla']);
