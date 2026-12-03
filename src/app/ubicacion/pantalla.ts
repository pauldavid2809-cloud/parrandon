'use client';

import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import { useAutoLoad } from '@/lib/useAutoLoad';
import type { TurnoPuerta } from '@/lib/entradas/derivacion-types';

const STORAGE_KEY = 'parrandon:ubicacion:turno';
const CHANGE_EVENT = 'parrandon:ubicacion:cambio';

export const TURNOS_URL = '/api/ubicacion/turnos';
export const REFRESCO_TURNOS = 3000;

export function turnoUrl(id: string) {
  return TURNOS_URL + '/' + encodeURIComponent(id);
}

export async function pedirUbicacion<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: 'no-store' });
  const result = await response.json().catch(() => null) as (T & { success?: boolean; error?: string }) | null;
  if (!response.ok || !result?.success) throw new Error(result?.error || 'No se pudo conectar con Ubicación.');
  return result;
}

function leerTurnoMostrado() {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function escucharPantalla(callback: () => void) {
  const recibir = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) callback();
  };
  window.addEventListener('storage', recibir);
  window.addEventListener(CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener('storage', recibir);
    window.removeEventListener(CHANGE_EVENT, callback);
  };
}

export function useTurnoMostrado() {
  return useSyncExternalStore(escucharPantalla, leerTurnoMostrado, () => null);
}

export function mostrarTurno(id: string | null) {
  if (id) window.localStorage.setItem(STORAGE_KEY, id);
  else window.localStorage.removeItem(STORAGE_KEY);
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
