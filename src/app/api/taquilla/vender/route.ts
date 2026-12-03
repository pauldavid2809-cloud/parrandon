import { route, ok, fail, readJson } from '@/lib/api';
import { ventaTaquilla } from '@/lib/entradas/service';
import { staffView } from '@/lib/entradas/staff-view';
import { cerrarDerivacionTaquilla, derivarEntrada } from '@/lib/entradas/derivaciones';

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

  await cerrarDerivacionTaquilla(entrada.code).catch(() => {
    // La cola también deja de mostrar la entrada cuando el pago queda registrado.
    console.error('No se pudo cerrar el turno de Taquilla.');
  });
  let enviadaAUbicacion = false;
  if (elegirEnUbicacion && !entrada.tableId) {
    try {
      enviadaAUbicacion = Boolean(await derivarEntrada(entrada, 'ubicacion'));
    } catch {
      console.error('No se pudo enviar la venta de Taquilla a Ubicación.');
    }
  }

  return ok({
    entrada: staffView(entrada),
    enviadaAUbicacion,
    envioPendiente: elegirEnUbicacion && !entrada.tableId && !enviadaAUbicacion,
  });
}, ['taquilla']);
