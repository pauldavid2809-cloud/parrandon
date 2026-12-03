'use client';

import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import { useAutoLoad } from '@/lib/useAutoLoad';
import type { TurnoPuerta } from '@/lib/entradas/derivacion-types';

const TURNO_KEY = 'parrandon:ubicacion:turno';
const MESA_KEY = 'parrandon:ubicacion:mesa';
const CHANGE_EVENT = 'parrandon:ubicacion:cambio';

export const TURNOS_URL = '/api/ubicacion/turnos';
export const REFRESCO_TURNOS = 3000;

export function turnoUrl(id: string) {
  return TURNOS_URL + '/' + encodeURIComponent(id);
}

class ErrorUbicacion extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function pedirUbicacion<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: 'no-store' });
  const result = await response.json().catch(() => null) as (T & { success?: boolean; error?: string }) | null;
  if (!response.ok || !result?.success) {
    throw new ErrorUbicacion(result?.error || 'No se pudo conectar con Ubicación.', response.status);
  }
  return result;
}

function leerPantalla(key: string) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function escucharPantalla(callback: () => void) {
  const recibir = (event: StorageEvent) => {
    if (event.key === TURNO_KEY || event.key === MESA_KEY || event.key === null) callback();
  };
  window.addEventListener('storage', recibir);
  window.addEventListener(CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener('storage', recibir);
    window.removeEventListener(CHANGE_EVENT, callback);
  };
}

const leerTurnoMostrado = () => leerPantalla(TURNO_KEY);
const sinSeleccion = () => null;

export function useTurnoMostrado() {
  return useSyncExternalStore(escucharPantalla, leerTurnoMostrado, sinSeleccion);
}

export function useMesaMostrada(turnoId: string) {
  return useSyncExternalStore(escucharPantalla, () => {
    const seleccion = leerPantalla(MESA_KEY);
    const prefijo = turnoId + ':';
    return seleccion?.startsWith(prefijo) ? seleccion.slice(prefijo.length) : null;
  }, sinSeleccion);
}

export function mostrarTurno(id: string | null) {
  window.localStorage.removeItem(MESA_KEY);
  if (id) window.localStorage.setItem(TURNO_KEY, id);
  else window.localStorage.removeItem(TURNO_KEY);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function mostrarMesa(turnoId: string, mesa: string | null) {
  if (leerTurnoMostrado() !== turnoId) return;
  if (mesa) window.localStorage.setItem(MESA_KEY, turnoId + ':' + mesa);
  else window.localStorage.removeItem(MESA_KEY);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function useTurnoEnPantalla(id: string) {
  const [turno, setTurno] = useState<TurnoPuerta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const revision = useRef(0);
  const leyendo = useRef(false);

  const refresh = useCallback(async () => {
    if (leyendo.current) return;
    leyendo.current = true;
    const actual = revision.current;
    try {
      const result = await pedirUbicacion<{ turno: TurnoPuerta }>(turnoUrl(id));
      if (revision.current !== actual) return;
      setTurno(result.turno);
      setError(null);
    } catch (err) {
      if (revision.current !== actual) return;
      if (err instanceof ErrorUbicacion && err.status === 404 && leerTurnoMostrado() === id) {
        mostrarTurno(null);
        return;
      }
      setError(err instanceof Error ? err.message : 'No se pudo cargar la entrada.');
    } finally {
      leyendo.current = false;
    }
  }, [id]);

  useAutoLoad(refresh, turno?.estado === 'resuelto' ? undefined : REFRESCO_TURNOS);

  function confirmarTurno(nuevo: TurnoPuerta) {
    // Impide que una lectura iniciada antes de guardar deshaga la confirmación visual.
    revision.current++;
    setTurno(nuevo);
    setError(null);
  }

  return { turno, error, refresh, confirmarTurno };
}
