import { fail, ok, readJson, route } from '@/lib/api';
import { findForStaff } from '@/lib/entradas/service';

export const POST = route(async (req) => {
  const { input } = await readJson(req);
  const text = typeof input === 'string' && input.length <= 512 ? input.trim() : '';
  if (!text) return fail('Escanea la entrada o escribe su número.');

  const entrada = await findForStaff(text);
  if (!entrada) return fail('No existe una entrada con ese código o número.', 404);

  const { number, tableId, status } = entrada;
  return ok({ entrada: { number, tableId, status } });
}, ['acomodadores']);
