'use client';

import { CheckCircle2 } from 'lucide-react';
import MesaPicker from '@/components/mesas/MesaPicker';
import { Notice, Spinner } from '@/components/ui';
import { formatNumber } from '@/lib/site';
import { useMesaMostrada, useTurnoEnPantalla, useTurnoMostrado } from '../pantalla';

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

function Eleccion({ id }: { id: string }) {
  const { turno, error } = useTurnoEnPantalla(id);
  const mesa = useMesaMostrada(id);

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

  return (
    <div className="mx-auto max-w-[116rem] space-y-5 px-4 py-5 sm:px-6 lg:px-8 lg:pt-[clamp(1.5rem,5vh,4rem)]">
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-2xl bg-verde px-5 py-4 text-paper sm:px-7">
        <div>
          <h1 className="font-display text-3xl leading-tight sm:text-4xl">Croquis de mesas</h1>
          <p className="mt-1 text-sm text-paper/90 sm:text-base">
            Indica al equipo de Ubicación qué mesa prefieres.
          </p>
        </div>
        <div>
          <p className="tabular text-lg font-bold sm:text-xl">Entrada N.º {formatNumber(turno.numero)}</p>
          {turno.pago === 'por_verificar' && <p className="text-sm text-paper/90">Pago por verificar</p>}
          {turno.pago === 'pago_aplazado' && <p className="text-sm text-paper/90">Pago aplazado</p>}
        </div>
      </header>
      <section aria-label="Croquis en pantalla" className="min-w-0">
        <MesaPicker panoramic readOnly value={mesa} error={error} />
        <p role="status" className="mt-3 min-h-8 font-display text-2xl text-verde-2">
          {mesa ? `Mesa ${mesa} seleccionada` : ''}
        </p>
      </section>
    </div>
  );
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
