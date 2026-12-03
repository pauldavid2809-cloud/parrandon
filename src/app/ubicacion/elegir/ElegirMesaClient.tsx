'use client';

import { useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import MesaPicker from '@/components/mesas/MesaPicker';
import { Notice, Spinner } from '@/components/ui';
import { formatNumber } from '@/lib/site';
import type { TurnoPuerta } from '@/lib/entradas/derivacion-types';
import { pedirUbicacion, turnoUrl, useTurnoEnPantalla, useTurnoMostrado } from '../pantalla';

export default function ElegirMesaClient() {
  const id = useTurnoMostrado();

  return (
    <main className="min-h-dvh bg-paper text-ink">
      {id ? (
        <Eleccion key={id} id={id} />
      ) : (
        <Espera titulo="Esperando una entrada" detalle="El equipo de Ubicación mostrará tu entrada aquí." />
      )}
    </main>
  );
}

function Seleccion({ id, turno, confirmar, errorConexion }: {
  id: string;
  turno: TurnoPuerta;
  confirmar: (turno: TurnoPuerta) => void;
  errorConexion: string | null;
}) {
  const guardando = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function elegir(tableId: string) {
    if (guardando.current || errorConexion) return;
    guardando.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await pedirUbicacion<{ turno: TurnoPuerta }>(turnoUrl(id), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tableId }),
      });
      confirmar(result.turno);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la mesa. Intenta de nuevo.');
    } finally {
      guardando.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto grid max-w-6xl gap-6 px-4 py-6 sm:px-7 sm:py-8 lg:grid-cols-[minmax(0,1fr)_minmax(21rem,29rem)] lg:items-start lg:gap-12">
      <section className="rounded-2xl bg-verde p-6 text-paper sm:p-8 lg:sticky lg:top-8">
        <h1 className="font-display text-4xl leading-tight sm:text-5xl xl:text-6xl">Elige tu mesa</h1>
        <p className="tabular mt-4 text-xl font-bold sm:text-2xl">Entrada N.º {formatNumber(turno.numero)}</p>
        <p className="mt-3 max-w-[35ch] text-base text-paper/90 sm:text-lg">
          Selecciona una mesa con puestos libres en el croquis y confirma tu elección.
        </p>
      </section>
      <section aria-label="Croquis y elección de mesa" className="min-w-0">
        {turno.pago === 'por_verificar' && (
          <Notice tone="warn" title="Pago por verificar" className="mb-4">
            Después de elegir, vuelve a Puerta para que el equipo revise el pago.
          </Notice>
        )}
        <p className="mb-3 text-sm text-ink-2">Desplázate por el croquis para ver los demás sectores.</p>
        <MesaPicker key={id} busy={busy} error={errorConexion || error} onConfirm={errorConexion ? undefined : elegir} confirmLabel={(mesa) => 'Confirmar mesa ' + mesa} />
      </section>
    </div>
  );
}

function Eleccion({ id }: { id: string }) {
  const { turno, error, confirmarTurno } = useTurnoEnPantalla(id);

  if (!turno) {
    return error ? (
      <div className="mx-auto max-w-xl px-4 py-10"><Notice tone="error">{error}</Notice></div>
    ) : (
      <Spinner label="Cargando tu entrada…" />
    );
  }

  if (turno.tableId && turno.estado === 'mesa_asignada') {
    return (
      <section className="flex min-h-dvh items-center justify-center bg-verde px-4 py-12 text-center text-paper" aria-live="polite">
        <div>
          <CheckCircle2 className="mx-auto h-12 w-12 text-paper sm:h-16 sm:w-16" aria-hidden />
          <h1 className="mt-5 font-display text-4xl leading-tight sm:text-5xl">Mesa confirmada</h1>
          <p className="mt-5 font-display text-7xl leading-none sm:text-9xl">{turno.tableId}</p>
          <p className="tabular mt-4 text-xl font-bold">Entrada N.º {formatNumber(turno.numero)}</p>
          <p className="mt-3 text-lg text-paper/90">
            {turno.pago === 'por_verificar'
              ? 'Vuelve a Puerta con tu entrada para que el equipo revise el pago.'
              : 'Vuelve a Puerta con tu entrada.'}
          </p>
        </div>
      </section>
    );
  }

  if (turno.estado !== 'pendiente' || turno.pago === 'sin_pagar') {
    return <Espera titulo="Entrada no disponible" detalle="Pide ayuda al equipo de Ubicación." />;
  }

  return <Seleccion id={id} turno={turno} confirmar={confirmarTurno} errorConexion={error} />;
}

function Espera({ titulo, detalle }: { titulo: string; detalle: string }) {
  return (
    <section className="flex min-h-dvh items-center justify-center px-4 py-12 text-center" aria-live="polite">
      <div>
        <h1 className="font-display text-4xl leading-tight sm:text-5xl xl:text-6xl">{titulo}</h1>
        <p className="mt-4 text-lg text-ink-2 sm:text-xl">{detalle}</p>
      </div>
    </section>
  );
}
