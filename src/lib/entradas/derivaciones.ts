import 'server-only';

import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { supabaseAdmin, StoreNotConfiguredError, useLocalStore } from '@/lib/supabase-admin';
import type { DestinoPuerta, TurnoPuerta } from './derivacion-types';
import { EntradaError } from './service';
import { claimTableLocalSinMesa, store } from './store';
import { OCUPA_PUESTO, type Entrada } from './types';

type EntradaDeTurno = Pick<Entrada, 'number' | 'status' | 'tableId' | 'checkedInAt'>;

interface FilaTurno {
  id: string;
  entrada_code: string;
  destino: DestinoPuerta;
  enviado_at: string;
  cerrado_at: string | null;
  mesa_asignada: string | null;
}

type FilaSupabase = Omit<FilaTurno, 'entrada_code'> & {
  entrada: { number: number; status: Entrada['status']; table_id: string | null; checked_in_at: string | null };
};

const TABLA = 'derivaciones_puerta';
const CAMPOS = 'id,destino,enviado_at,cerrado_at,mesa_asignada,entrada:entradas!inner(number,status,table_id,checked_in_at)';
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ARCHIVO_LOCAL = join(process.cwd(), '.data', 'derivaciones_puerta_local.json');

function db() {
  if (!supabaseAdmin) throw new StoreNotConfiguredError();
  return supabaseAdmin;
}

function comprobar(error: { code?: string } | null) {
  if (!error) return;
  if (['42P01', 'PGRST202', 'PGRST204', 'PGRST205'].includes(error.code ?? '')) {
    throw new EntradaError('Falta aplicar la migración de derivaciones de Puerta en Supabase.', 503, 'derivaciones_no_configuradas');
  }
  throw new EntradaError('No se pudo consultar o guardar el turno. Intenta de nuevo.', 503);
}

function leerLocal(): FilaTurno[] {
  try {
    return JSON.parse(readFileSync(ARCHIVO_LOCAL, 'utf8')) as FilaTurno[];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

function escribirLocal(turnos: FilaTurno[]) {
  mkdirSync(dirname(ARCHIVO_LOCAL), { recursive: true });
  const temp = ARCHIVO_LOCAL + '.tmp';
  writeFileSync(temp, JSON.stringify(turnos, null, 2), 'utf8');
  renameSync(temp, ARCHIVO_LOCAL);
}

function debeDerivarse(entrada: EntradaDeTurno, destino: DestinoPuerta) {
  if (entrada.checkedInAt) return false;
  return destino === 'taquilla'
    ? entrada.status === 'sin_vender'
    : OCUPA_PUESTO.includes(entrada.status) && !entrada.tableId;
}

const PAGO: Record<Entrada['status'], TurnoPuerta['pago']> = {
  activa: 'verificado',
  por_verificar: 'por_verificar',
  pago_aplazado: 'pago_aplazado',
  sin_vender: 'sin_pagar',
  anulada: 'sin_pagar',
};

function vista(fila: Omit<FilaTurno, 'entrada_code'>, entrada: EntradaDeTurno): TurnoPuerta {
  const tieneMesa =
    fila.destino === 'ubicacion' &&
    OCUPA_PUESTO.includes(entrada.status) &&
    Boolean(entrada.tableId) &&
    (!fila.cerrado_at || fila.mesa_asignada === entrada.tableId);
  return {
    id: fila.id,
    numero: entrada.number,
    destino: fila.destino,
    enviadoAt: fila.enviado_at,
    estado: tieneMesa ? 'mesa_asignada' : !fila.cerrado_at && debeDerivarse(entrada, fila.destino) ? 'pendiente' : 'resuelto',
    tableId: entrada.tableId,
    pago: PAGO[entrada.status],
  };
}

function vistaSupabase(fila: FilaSupabase): TurnoPuerta {
  const { number, status, table_id, checked_in_at } = fila.entrada;
  return vista(fila, { number, status, tableId: table_id, checkedInAt: checked_in_at });
}

function turnoNoExiste(): never {
  throw new EntradaError('No se encontró el turno.', 404, 'turno_no_existe');
}

async function obtenerTurno(id: string, destino: DestinoPuerta): Promise<TurnoPuerta> {
  if (!ID.test(id)) return turnoNoExiste();
  if (useLocalStore) {
    const fila = leerLocal().find((t) => t.id === id && t.destino === destino);
    if (!fila) return turnoNoExiste();
    const entrada = await store().getEntrada(fila.entrada_code);
    if (!entrada) return turnoNoExiste();
    return vista(fila, entrada);
  }

  const { data, error } = await db().from(TABLA).select(CAMPOS).eq('id', id).eq('destino', destino).maybeSingle();
  comprobar(error);
  if (!data) return turnoNoExiste();
  return vistaSupabase(data as unknown as FilaSupabase);
}

export async function derivarEntrada(entrada: Entrada, destino: DestinoPuerta): Promise<TurnoPuerta | null> {
  if (useLocalStore) {
    const actual = await store().getEntrada(entrada.code);
    if (!actual || !debeDerivarse(actual, destino)) return null;
    const turnos = leerLocal();
    const ahora = new Date().toISOString();
    let nuevo = turnos.find((t) => t.entrada_code === entrada.code && t.destino === destino && !t.cerrado_at);
    let cambios = false;

    for (const turno of turnos) {
      if (turno.entrada_code === entrada.code && turno.destino !== destino && !turno.cerrado_at) {
        turno.cerrado_at = ahora;
        cambios = true;
      }
    }
    if (!nuevo) {
      nuevo = {
        id: randomUUID(), entrada_code: entrada.code, destino, enviado_at: ahora, cerrado_at: null, mesa_asignada: null,
      };
      turnos.push(nuevo);
      cambios = true;
    }

    if (cambios) escribirLocal(turnos);
    return vista(nuevo, actual);
  }

  const { data, error } = await db().rpc('encolar_derivacion_puerta', { p_code: entrada.code, p_destino: destino });
  comprobar(error);
  return typeof data === 'string' ? obtenerTurno(data, destino) : null;
}

export async function listarDerivaciones(destino: DestinoPuerta): Promise<TurnoPuerta[]> {
  if (useLocalStore) {
    const pendientes = leerLocal().filter((t) => t.destino === destino && !t.cerrado_at);
    const entradas = await store().listCampos(['code', 'number', 'status', 'tableId', 'checkedInAt']);
    const porCodigo = new Map(entradas.map((e) => [e.code, e]));
    return pendientes.flatMap((t) => {
      const entrada = porCodigo.get(t.entrada_code);
      return entrada && debeDerivarse(entrada, destino) ? [vista(t, entrada)] : [];
    });
  }

  let query = db().from(TABLA).select(CAMPOS)
    .eq('destino', destino).is('cerrado_at', null).is('entrada.checked_in_at', null);
  query = destino === 'taquilla'
    ? query.eq('entrada.status', 'sin_vender')
    : query.in('entrada.status', OCUPA_PUESTO).is('entrada.table_id', null);
  const { data, error } = await query.order('enviado_at').order('id');
  comprobar(error);
  return ((data ?? []) as unknown as FilaSupabase[]).map(vistaSupabase);
}

export function obtenerTurnoUbicacion(id: string) {
  return obtenerTurno(id, 'ubicacion');
}

const MOTIVOS: Record<string, string> = {
  turno_resuelto: 'Este turno ya está resuelto. Pide al equipo de Ubicación el turno siguiente.',
  entrada_con_mesa: 'Esta entrada ya tiene una mesa asignada.',
  mesa_no_existe: 'Esa mesa no existe.',
  mesa_bloqueada: 'Esa mesa está reservada por la organización. Elige otra.',
  mesa_llena: 'Esa mesa se acaba de llenar. Elige otra.',
  entrada_no_activa: 'El pago de esta entrada ya no está disponible. Pide ayuda al equipo de Ubicación.',
};

export async function asignarMesaDerivacion(id: string, tableId: string): Promise<TurnoPuerta> {
  if (!ID.test(id)) return turnoNoExiste();
  if (!tableId || tableId.length > 32) throw new EntradaError('Elige una mesa.');
  let resultado: string;

  if (useLocalStore) {
    const fila = leerLocal().find((t) => t.id === id && t.destino === 'ubicacion');
    if (!fila) return turnoNoExiste();
    if (fila.cerrado_at) {
      const actual = await obtenerTurnoUbicacion(id);
      if (actual.estado === 'mesa_asignada' && actual.tableId === tableId) return actual;
      resultado = 'turno_resuelto';
    } else {
      resultado = await claimTableLocalSinMesa(fila.entrada_code, tableId);
      if (resultado === 'ok') {
        const turnos = leerLocal();
        const actual = turnos.find((t) => t.id === id);
        if (!actual) return turnoNoExiste();
        actual.cerrado_at ??= new Date().toISOString();
        actual.mesa_asignada = tableId;
        escribirLocal(turnos);
      }
    }
  } else {
    const { data, error } = await db().rpc('asignar_mesa_derivacion', { p_turno: id, p_mesa: tableId });
    comprobar(error);
    resultado = String(data ?? '');
  }

  if (resultado === 'turno_no_existe' || resultado === 'entrada_no_existe') return turnoNoExiste();
  if (resultado !== 'ok') throw new EntradaError(MOTIVOS[resultado] || 'No se pudo asignar la mesa.', 409, resultado);
  return obtenerTurnoUbicacion(id);
}

export async function cerrarDerivacionTaquilla(codigo: string) {
  const ahora = new Date().toISOString();
  if (useLocalStore) {
    const turnos = leerLocal();
    const fila = turnos.find((t) => t.destino === 'taquilla' && t.entrada_code === codigo && !t.cerrado_at);
    if (fila) {
      fila.cerrado_at = ahora;
      escribirLocal(turnos);
    }
    return;
  }
  const { error } = await db().from(TABLA).update({ cerrado_at: ahora })
    .eq('entrada_code', codigo).eq('destino', 'taquilla').is('cerrado_at', null);
  comprobar(error);
}

export async function resolverDerivacionesTaquilla(entrada: Entrada, enviarAUbicacion: boolean) {
  await cerrarDerivacionTaquilla(entrada.code).catch(() => {
    // El cambio de estado también saca la entrada de la cola de Taquilla.
    console.error('No se pudo cerrar el turno de Taquilla.');
  });

  let enviadaAUbicacion = false;
  if (enviarAUbicacion) {
    try {
      enviadaAUbicacion = Boolean(await derivarEntrada(entrada, 'ubicacion'));
    } catch {
      console.error('No se pudo enviar la entrada de Taquilla a Ubicación.');
    }
  }

  return { enviadaAUbicacion, envioPendiente: enviarAUbicacion && !enviadaAUbicacion };
}
