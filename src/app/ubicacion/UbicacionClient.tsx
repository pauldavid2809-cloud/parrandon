'use client';

import { useCallback, useRef, useState } from 'react';
import { LogOut, Monitor, UsersRound } from 'lucide-react';
import MesaPicker from '@/components/mesas/MesaPicker';
import { Button, Notice, Spinner } from '@/components/ui';
import { logout } from '@/components/staff/StaffGate';
import { formatNumber } from '@/lib/site';
import { useAutoLoad } from '@/lib/useAutoLoad';
import type { TurnoPuerta } from '@/lib/entradas/derivacion-types';
import {
  mostrarMesa,
  mostrarTurno,
  pedirUbicacion,
  REFRESCO_TURNOS,
  TURNOS_URL,
  turnoUrl,
  useMesaMostrada,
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
        <div className="mx-auto flex max-w-[116rem] flex-wrap items-center justify-between gap-x-5 gap-y-2 px-4 py-3 sm:px-7">
          <h1 className="font-display text-2xl">Equipo de Ubicación</h1>
          <div className="flex flex-wrap items-center gap-2 sm:gap-4">
            <a
              href="/ubicacion/elegir"
              target="_blank"
              rel="noopener"
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-paper px-3 py-2 font-bold text-verde-2 hover:bg-paper-2"
            >
              <Monitor className="h-5 w-5 shrink-0" aria-hidden /> Abrir vista de elección de mesa
            </a>
            <button type="button" onClick={logout} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg px-3 font-bold hover:bg-verde-2">
              <LogOut className="h-4 w-4" aria-hidden /> Salir
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-[116rem] gap-6 px-4 py-5 sm:px-7 sm:py-7 lg:grid-cols-[16rem_minmax(0,1fr)] xl:grid-cols-[17rem_minmax(0,1fr)]">
        <section aria-labelledby="fila-puerta" className="min-w-0">
          <div className="flex items-start gap-3">
            <UsersRound className="mt-1 h-6 w-6 shrink-0 text-verde" aria-hidden />
            <div>
              <h2 id="fila-puerta" className="font-display text-2xl leading-tight">Entradas enviadas por Puerta</h2>
              <p className="mt-2 text-sm text-ink-2">Selecciona la entrada que vas a atender.</p>
            </div>
          </div>

          {error && <Notice tone="error" className="mt-5">{error}</Notice>}
          {!error && turnos === null && <Spinner label="Buscando entradas enviadas…" />}
          {turnos && (
            turnos.length === 0 ? (
              <div className="mt-6 border-y border-line py-6 text-ink-2">No hay entradas pendientes de mesa.</div>
            ) : (
              <ol className="mt-5 divide-y divide-line border-y border-line lg:max-h-[calc(100dvh-15rem)] lg:overflow-y-auto">
                {turnos.map((turno) => {
                  const enPantalla = visible === turno.id;
                  return (
                    <li key={turno.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 lg:pr-2">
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

        <section aria-label="Elección de mesa" className="min-w-0 self-start">
          {errorPantalla && <Notice tone="error" className="mb-4">{errorPantalla}</Notice>}
          {visible ? (
            <TurnoEnAtencion
              key={visible}
              id={visible}
              onClear={() => elegirParaPantalla(null)}
              onSaved={cargar}
            />
          ) : (
            <div className="rounded-2xl bg-card p-5 sm:p-6">
              <h2 className="font-display text-2xl">Selecciona una entrada</h2>
              <p className="mt-2 max-w-[60ch] text-ink-2">
                La mesa que elijas aquí se resaltará en el segundo monitor. Abre la vista de elección de mesa y mueve la pestaña a esa pantalla.
              </p>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

function TurnoEnAtencion({ id, onClear, onSaved }: { id: string; onClear: () => void; onSaved: () => void }) {
  const { turno, error, confirmarTurno } = useTurnoEnPantalla(id);
  const mesa = useMesaMostrada(id);
  const guardando = useRef(false);
  const [busy, setBusy] = useState(false);
  const [errorEleccion, setErrorEleccion] = useState<string | null>(null);

  function seleccionar(mesaId: string | null) {
    if (guardando.current) return;
    try {
      mostrarMesa(id, mesaId);
      setErrorEleccion(null);
    } catch {
      setErrorEleccion('El navegador no pudo reflejar la mesa en el segundo monitor. Revisa el almacenamiento del sitio.');
    }
  }

  async function confirmar(tableId: string) {
    if (guardando.current || error) return;
    guardando.current = true;
    setBusy(true);
    setErrorEleccion(null);
    try {
      const result = await pedirUbicacion<{ turno: TurnoPuerta }>(turnoUrl(id), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tableId }),
      });
      confirmarTurno(result.turno);
      onSaved();
    } catch (err) {
      setErrorEleccion(err instanceof Error ? err.message : 'No se pudo guardar la mesa. Intenta de nuevo.');
    } finally {
      guardando.current = false;
      setBusy(false);
    }
  }

  const pendiente = turno?.estado === 'pendiente' && turno.pago !== 'sin_pagar';

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-card px-5 py-3">
        <div>
          <h2 className="font-display text-2xl">
            {turno ? `Entrada N.º ${formatNumber(turno.numero)}` : 'Entrada en pantalla'}
          </h2>
          {pendiente && (
            <p className="mt-1 text-sm text-ink-2">
              {turno.pago === 'por_verificar' && 'Pago por verificar · '}
              {turno.pago === 'pago_aplazado' && 'Pago aplazado · '}
              Elige una mesa y confirma.
            </p>
          )}
        </div>
        <Button type="button" variant="quiet" disabled={busy} onClick={onClear}>Dejar pantalla en espera</Button>
      </div>
      {pendiente ? (
        <MesaPicker
          panoramic
          value={mesa}
          onChange={seleccionar}
          busy={busy}
          error={error || errorEleccion}
          onConfirm={error ? undefined : confirmar}
          confirmLabel={(mesaId) => `Confirmar mesa ${mesaId}`}
        />
      ) : error ? (
        <Notice tone="error">{error}</Notice>
      ) : turno?.tableId && turno.estado === 'mesa_asignada' ? (
        <Notice tone="ok" title={`Mesa ${turno.tableId} confirmada`}>
          {turno.pago === 'por_verificar' ? 'Indícale a la persona que vuelva a Puerta para revisar su pago.' : 'La persona puede volver a Puerta.'}
        </Notice>
      ) : turno ? (
        <Notice tone="info">El turno terminó.</Notice>
      ) : (
        <Spinner label="Cargando la entrada en pantalla…" />
      )}
    </div>
  );
}
