'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, LogOut } from 'lucide-react';
import CameraScanner from '@/components/CameraScanner';
import { Button, Notice, TextInput } from '@/components/ui';
import { logout } from '@/components/staff/StaffGate';
import type { Entrada } from '@/lib/entradas/types';
import { formatNumber } from '@/lib/site';

type EntradaConsultada = Pick<Entrada, 'number' | 'tableId' | 'status'>;
type Respuesta = { success: true; entrada: EntradaConsultada } | { success: false; error: string };

export default function AcomodadoresClient() {
  const [numero, setNumero] = useState('');
  const [entrada, setEntrada] = useState<EntradaConsultada | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [buscando, setBuscando] = useState(false);
  const consultaEnCurso = useRef(false);
  const resultado = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (entrada) resultado.current?.focus();
  }, [entrada]);

  async function consultar(input: string) {
    if (!input.trim() || entrada || consultaEnCurso.current) return;
    consultaEnCurso.current = true;
    setBuscando(true);
    setError(null);

    try {
      const res = await fetch('/api/acomodadores/buscar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input }),
      });
      const data: Respuesta = await res.json();
      if (!data.success) throw new Error(data.error);
      setEntrada(data.entrada);
    } catch (err) {
      const mensaje = err instanceof Error && !(err instanceof SyntaxError) && !(err instanceof TypeError)
        ? err.message
        : 'No se pudo consultar la entrada. Intenta de nuevo.';
      setError(mensaje);
    } finally {
      consultaEnCurso.current = false;
      setBuscando(false);
    }
  }

  function siguiente() {
    setEntrada(null);
    setNumero('');
    setError(null);
  }

  const anulada = entrada?.status === 'anulada';
  const mesa = !anulada ? entrada?.tableId : null;

  return (
    <div className="min-h-dvh bg-noche text-paper">
      <header className="border-b border-paper/15">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <h1 className="font-display text-2xl">Acomodadores</h1>
          <button type="button" onClick={logout} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-bold hover:bg-noche-3">
            <LogOut className="h-4 w-4" aria-hidden /> Salir
          </button>
        </div>
      </header>

      <div className="mx-auto max-w-lg px-4 py-6 sm:px-6 sm:py-8">
        <section aria-labelledby="consultar-mesa" hidden={Boolean(entrada)}>
          <h2 id="consultar-mesa" className="font-display text-3xl">Consultar mesa</h2>
          <p className="mt-2 text-paper/85">Escanea el QR o escribe el número impreso en la entrada.</p>

          <form
            onSubmit={(event) => {
              event.preventDefault();
              void consultar(numero);
            }}
            className="mt-5"
            aria-busy={buscando}
          >
            <label htmlFor="numero-entrada" className="block text-sm font-bold">Número de entrada</label>
            <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-2">
              <TextInput
                id="numero-entrada"
                value={numero}
                onChange={(event) => setNumero(event.target.value)}
                inputMode="numeric"
                autoComplete="off"
                autoCapitalize="none"
                maxLength={12}
                className="tabular min-w-0 text-base"
              />
              <Button type="submit" variant="cream" size="lg" disabled={!numero.trim()} loading={buscando}>
                Consultar
              </Button>
            </div>
          </form>
          {error && <Notice tone="error" className="mt-4">{error}</Notice>}
          <CameraScanner
            tone="noche"
            paused={buscando || Boolean(entrada)}
            onResult={consultar}
            className="mt-6 max-w-sm"
          />
        </section>

        {entrada && (
          <section aria-labelledby="resultado-mesa" className="rounded-2xl bg-noche-2 p-5 sm:p-7">
            <p className="tabular text-sm font-bold text-paper/85">Entrada N.º {formatNumber(entrada.number)}</p>
            <h2
              id="resultado-mesa"
              ref={resultado}
              tabIndex={-1}
              className="mt-3 font-display text-4xl leading-tight sm:text-5xl"
            >
              {anulada ? 'Entrada anulada' : mesa ? `Mesa ${mesa}` : 'Sin ubicación'}
            </h2>
            {mesa && <p className="mt-1 text-lg text-paper/85">Sector {mesa[0]}</p>}

            <div className="mt-5 space-y-3">
              {anulada ? (
                <Notice tone="error">Indícale que consulte en Puerta.</Notice>
              ) : (
                <>
                  {entrada.status === 'sin_vender' && (
                    <Notice tone="error" title="Sin pagar">Indícale que pase por Taquilla.</Notice>
                  )}
                  {entrada.status === 'pago_aplazado' && (
                    <Notice tone="warn" title="Sin pagar">Taquilla autorizó el ingreso con pago aplazado.</Notice>
                  )}
                  {entrada.status === 'por_verificar' && (
                    <Notice tone="warn" title="Pago por verificar">El pago fue reportado y está pendiente de revisión.</Notice>
                  )}
                  {entrada.status === 'activa' && (
                    <p className="flex items-center gap-2 text-sm font-bold text-verde-soft">
                      <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden /> Pago verificado
                    </p>
                  )}
                  {!mesa && entrada.status !== 'sin_vender' && (
                    <p className="text-paper/90">Indícale que pase por Ubicación para escoger su mesa.</p>
                  )}
                </>
              )}
            </div>

            <Button variant="cream" size="lg" className="mt-6 w-full" onClick={siguiente}>
              Consultar otra entrada
            </Button>
          </section>
        )}
      </div>
    </div>
  );
}
