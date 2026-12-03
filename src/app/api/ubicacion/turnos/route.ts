import { ok, route } from '@/lib/api';
import { listarDerivaciones } from '@/lib/entradas/derivaciones';

export const GET = route(async () => ok({ turnos: await listarDerivaciones('ubicacion') }), ['ubicacion']);
