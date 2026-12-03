import { route, ok, fail, readJson } from '@/lib/api';
import { aplazarPagoTaquilla } from '@/lib/entradas/service';
import { staffView } from '@/lib/entradas/staff-view';
import { resolverDerivacionesTaquilla } from '@/lib/entradas/derivaciones';

export const POST = route(async (req) => {
  const { code, motivo } = await readJson(req);
  if (typeof code !== 'string' || !code.trim()) return fail('Falta la entrada.');
  if (typeof motivo !== 'string') return fail('Escribe el motivo por el que no puede pagar ahora.');

  const entrada = await aplazarPagoTaquilla(code, motivo);
  const derivacion = await resolverDerivacionesTaquilla(entrada, !entrada.tableId);
  return ok({ entrada: staffView(entrada, true), ...derivacion });
}, ['taquilla']);
