'use client';

import { useState, type FormEvent } from 'react';
import { api } from '@/components/admin/api';
import { Button, Field, Notice, Spinner, TextInput } from '@/components/ui';
import { useAutoLoad } from '@/lib/useAutoLoad';
import { STAFF_LABEL } from '@/lib/entradas/types';
import { ROLES_PERSONAL, type MiembroEquipo, type RolPersonal } from '@/lib/entradas/personal-types';

const PERSONAL_URL = '/api/admin/personal';
const SELECT = 'h-12 w-full rounded-xl border-2 border-line bg-card px-3 text-ink focus:border-ink focus:outline-none';
const soloNumeros = (pin: string) => pin.replace(/\D/g, '').slice(0, 8);

function SelectorRol({ id, rol, onChange }: { id: string; rol: RolPersonal | null; onChange: (rol: RolPersonal | null) => void }) {
  return (
    <select id={id} value={rol ?? ''} onChange={(e) => onChange((e.target.value || null) as RolPersonal | null)} className={SELECT}>
      <option value="">Sin asignar</option>
      {ROLES_PERSONAL.map((opcion) => <option key={opcion} value={opcion}>{opcion === 'puerta' ? 'Escaneo (Puerta)' : STAFF_LABEL[opcion]}</option>)}
    </select>
  );
}

export default function PersonalEquipo() {
  const [miembros, setMiembros] = useState<MiembroEquipo[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function cargar() {
    try {
      const result = await api<{ miembros: MiembroEquipo[] }>(PERSONAL_URL);
      setMiembros(result.miembros);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar el equipo.');
    }
  }

  useAutoLoad(cargar);

  function guardarEnLista(nuevo: MiembroEquipo) {
    setMiembros((prev) => {
      const lista = prev ?? [];
      return lista.some(({ id }) => id === nuevo.id)
        ? lista.map((item) => item.id === nuevo.id ? nuevo : item)
        : [...lista, nuevo];
    });
  }

  return (
    <section aria-labelledby="personal-equipo" className="space-y-5">
      <div>
        <h2 id="personal-equipo" className="font-display text-2xl">Usuarios del equipo</h2>
        <p className="mt-1 max-w-[65ch] text-ink-2">Asigna un área y un PIN personal a cada usuario para que pueda entrar con su nombre.</p>
      </div>
      {error && <Notice tone="error">{error} <button type="button" onClick={cargar} className="font-bold underline underline-offset-4">Volver a intentar</button></Notice>}
      {miembros === null && !error && <Spinner label="Cargando usuarios…" />}
      {miembros && (
        <>
          {miembros.length ? (
            <ul className="divide-y divide-line border-y border-line">
              {miembros.map((miembro) => <MiembroForm key={miembro.id} miembro={miembro} onSaved={guardarEnLista} />)}
            </ul>
          ) : (
            <p className="border-y border-line py-4 text-ink-2">Todavía no hay usuarios registrados.</p>
          )}
          <AgregarMiembro onSaved={guardarEnLista} />
        </>
      )}
    </section>
  );
}

function MiembroForm({ miembro, onSaved }: { miembro: MiembroEquipo; onSaved: (miembro: MiembroEquipo) => void }) {
  const [rol, setRol] = useState(miembro.rol);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [mensaje, setMensaje] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const cambiar = rol !== miembro.rol || pin.length > 0;
  const rolId = 'equipo-rol-' + miembro.id;
  const pinId = 'equipo-pin-' + miembro.id;

  async function guardar(event: FormEvent) {
    event.preventDefault();
    if (busy || !cambiar || (pin.length > 0 && pin.length < 6)) return;
    setBusy(true);
    setMensaje(null);
    try {
      const result = await api<{ miembro: MiembroEquipo }>(PERSONAL_URL, {
        method: 'PATCH',
        body: { id: miembro.id, rol, ...(pin ? { pin } : {}) },
      });
      onSaved(result.miembro);
      setPin('');
      setRol(result.miembro.rol);
      setMensaje({ tone: 'ok', text: 'Cambios guardados.' });
    } catch (err) {
      setMensaje({ tone: 'error', text: err instanceof Error ? err.message : 'No se pudo guardar el usuario.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="py-4">
      <form aria-label={'Editar a ' + miembro.nombre} onSubmit={guardar} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end">
        <div className="min-w-0 self-center">
          <p className="break-words text-lg font-bold">{miembro.nombre}</p>
          <p className="text-sm text-ink-2">{miembro.tienePin ? 'PIN configurado' : 'Pendiente de PIN'}</p>
        </div>
        <Field label="Área" htmlFor={rolId}>
          <SelectorRol id={rolId} rol={rol} onChange={setRol} />
        </Field>
        <Field label={miembro.tienePin ? 'Cambiar PIN personal' : 'Crear PIN personal'} htmlFor={pinId}>
          <TextInput id={pinId} type="password" inputMode="numeric" autoComplete="new-password" value={pin} onChange={(event) => setPin(soloNumeros(event.target.value))} placeholder="6 a 8 números" />
        </Field>
        <Button type="submit" variant="outline" loading={busy} disabled={!cambiar || (pin.length > 0 && pin.length < 6)}>Guardar</Button>
        {mensaje && <Notice tone={mensaje.tone} className="sm:col-span-2 lg:col-span-4">{mensaje.text}</Notice>}
      </form>
    </li>
  );
}

function AgregarMiembro({ onSaved }: { onSaved: (miembro: MiembroEquipo) => void }) {
  const [nombre, setNombre] = useState('');
  const [rol, setRol] = useState<RolPersonal | null>(null);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [mensaje, setMensaje] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const listo = nombre.trim().length >= 2 && (pin.length === 0 || pin.length >= 6);

  async function agregar(event: FormEvent) {
    event.preventDefault();
    if (!listo || busy) return;
    setBusy(true);
    setMensaje(null);
    try {
      const result = await api<{ miembro: MiembroEquipo }>(PERSONAL_URL, {
        method: 'POST',
        body: { nombre: nombre.trim(), rol, ...(pin ? { pin } : {}) },
      });
      onSaved(result.miembro);
      setNombre('');
      setRol(null);
      setPin('');
      setMensaje({ tone: 'ok', text: 'Usuario agregado al equipo.' });
    } catch (err) {
      setMensaje({ tone: 'error', text: err instanceof Error ? err.message : 'No se pudo agregar el usuario.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={agregar} className="space-y-4 rounded-2xl bg-card p-5 shadow-[var(--shadow-soft)] sm:p-6">
      <h3 className="font-display text-xl">Agregar usuario</h3>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Nombre" htmlFor="equipo-nombre-nuevo">
          <TextInput id="equipo-nombre-nuevo" autoComplete="off" maxLength={80} value={nombre} onChange={(e) => setNombre(e.target.value)} />
        </Field>
        <Field label="Área" htmlFor="equipo-rol-nuevo">
          <SelectorRol id="equipo-rol-nuevo" rol={rol} onChange={setRol} />
        </Field>
        <Field label="PIN personal (opcional)" htmlFor="equipo-pin-nuevo">
          <TextInput id="equipo-pin-nuevo" type="password" inputMode="numeric" autoComplete="new-password" value={pin} onChange={(e) => setPin(soloNumeros(e.target.value))} placeholder="6 a 8 números" />
        </Field>
      </div>
      <Button type="submit" variant="verde" loading={busy} disabled={!listo}>Agregar usuario</Button>
      {mensaje && <Notice tone={mensaje.tone}>{mensaje.text}</Notice>}
    </form>
  );
}
