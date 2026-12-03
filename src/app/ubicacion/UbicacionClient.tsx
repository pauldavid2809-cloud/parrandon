'use client';

import { useCallback, useRef, useState } from 'react';
import { LogOut, Monitor, UsersRound } from 'lucide-react';
import { Button, Notice, Spinner } from '@/components/ui';
import { logout } from '@/components/staff/StaffGate';
import { formatNumber } from '@/lib/site';
import { useAutoLoad } from '@/lib/useAutoLoad';
import type { TurnoPuerta } from '@/lib/entradas/derivacion-types';
import {
  mostrarTurno,
  pedirUbicacion,
  REFRESCO_TURNOS,
  TURNOS_URL,
  useTurnoEnPantalla,
  useTurnoMostrado,
} from './pantalla';

const horaLocal = new Intl.DateTimeFormat('es-VE', {
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'America/Caracas',
});

export default function UbicacionClient() {
  const [turnos, setTurnos] = useState<TurnoPuerta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorPantalla, setErrorPantalla] = useState<string | null>(null);
  const visible = useTurnoMostrado();
  const leyendo = useRef(false);

  const cargar = useCallback(async () => {
    if (leyendo.current) return;
    leyendo.current = true;
    try {
      const result = await pedirUbicacion<{ turnos: TurnoPuerta[] }>(TURNOS_URL);
      setTurnos(result.turnos.filter((turno) => turno.estado === 'pendiente'));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar la fila de Puerta.');
    } finally {
      leyendo.current = false;
    }
  }, []);

  useAutoLoad(cargar, REFRESCO_TURNOS);

  function elegirParaPantalla(id: string | null) {
    try {
      mostrarTurno(id);
      setErrorPantalla(null);
    } catch {
      setErrorPantalla('El navegador no pudo comunicar las dos ventanas. Permite el almacenamiento del sitio y vuelve a intentar.');
    }
  }

  return (
    <div className="min-h-dvh bg-paper text-ink">
      <header className="border-b border-verde-2 bg-verde text-paper">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4 sm:px-7">
          <h1 className="font-display text-2xl">Equipo de Ubicación</h1>
          <button type="button" onClick={logout} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg px-3 font-bold hover:bg-verde-2">
            <LogOut className="h-4 w-4" aria-hidden /> Salir
          </button>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl gap-8 px-4 py-7 sm:px-7 sm:py-11 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <section aria-labelledby="fila-puerta" className="min-w-0">
          <div className="flex items-start gap-3">
            <UsersRound className="mt-1 h-6 w-6 shrink-0 text-verde" aria-hidden />
            <div>
              <h2 id="fila-puerta" className="font-display text-3xl leading-tight">Entradas enviadas por Puerta</h2>
              <p className="mt-2 text-ink-2">Selecciona la entrada de la persona que vas a atender.</p>
            </div>
          </div>

          {error && <Notice tone="error" className="mt-5">{error}</Notice>}
          {!error && turnos === null && <Spinner label="Buscando entradas enviadas…" />}
          {turnos && (
            turnos.length === 0 ? (
              <div className="mt-6 border-y border-line py-6 text-ink-2">No hay entradas pendientes de mesa.</div>
            ) : (
              <ol className="mt-6 divide-y divide-line border-y border-line">
                {turnos.map((turno) => {
                  const enPantalla = visible === turno.id;
                  return (
                    <li key={turno.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 py-4">
                      <div>
                        <p className="tabular text-lg font-bold">Entrada N.º {formatNumber(turno.numero)}</p>
                        <p className="mt-0.5 text-sm text-ink-2">Enviada {horaLocal.format(new Date(turno.enviadoAt))}</p>
                      </div>
                      <Button type="button" variant={enPantalla ? 'quiet' : 'outline'} disabled={enPantalla || Boolean(error)} onClick={() => elegirParaPantalla(turno.id)}>
                        {enPantalla ? 'En pantalla' : 'Mostrar en pantalla'}
                      </Button>
                    </li>
                  );
                })}
              </ol>
            )
          )}
        </section>

        <section aria-labelledby="pantalla-ubicacion" className="self-start rounded-2xl bg-card p-5 shadow-[var(--shadow-soft)] sm:p-6">
          <h2 id="pantalla-ubicacion" className="flex items-center gap-2 font-display text-2xl">
            <Monitor className="h-6 w-6 shrink-0 text-verde" aria-hidden /> Segundo monitor
          </h2>
          <p className="mt-2 text-ink-2">Abre la vista en otra pestaña y arrástrala al segundo monitor.</p>
          <a
            href="/ubicacion/elegir"
            target="_blank"
            rel="noopener"
            className="mt-5 inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-verde px-4 py-2 text-center font-bold text-paper hover:bg-verde-2"
          >
            Abrir vista de elección de mesa
          </a>
          {errorPantalla && <Notice tone="error" className="mt-4">{errorPantalla}</Notice>}
          <div className="mt-6 border-t border-line pt-4">
            {visible ? (
              <TurnoProyectado key={visible} id={visible} onClear={() => elegirParaPantalla(null)} />
            ) : (
              <p className="text-sm text-ink-2">La pantalla está en espera.</p>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}

function TurnoProyectado({ id, onClear }: { id: string; onClear: () => void }) {
  const { turno, error } = useTurnoEnPantalla(id);
  return (
    <div>
      {error ? (
        <Notice tone="error">{error}</Notice>
      ) : turno ? (
        <div aria-live="polite">
          <p className="tabular font-bold">En pantalla · Entrada N.º {formatNumber(turno.numero)}</p>
          {turno.tableId && turno.estado === 'mesa_asignada' ? (
            <p className="mt-1 font-bold text-verde-2">Mesa {turno.tableId} confirmada</p>
          ) : (
            <p className="mt-1 text-sm text-ink-2">
              {turno.estado === 'pendiente' ? 'Esperando que elija su mesa.' : 'El turno terminó.'}
            </p>
          )}
        </div>
      ) : (
        <p className="text-sm text-ink-2">Cargando la entrada en pantalla…</p>
      )}
      <Button type="button" variant="quiet" className="-ml-3.5 mt-2" onClick={onClear}>Dejar pantalla en espera</Button>
    </div>
  );
}
