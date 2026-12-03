'use client';

import { useAutoLoad } from '@/lib/useAutoLoad';
import { useCallback, useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { Lock } from 'lucide-react';
import { Button, Field, Notice, Spinner, TextInput } from '@/components/ui';
import { cn } from '@/lib/utils';
import { STAFF_LABEL, type SessionRole } from '@/lib/entradas/types';
import { ROLES_PERSONAL } from '@/lib/entradas/personal-types';

const TITLES: Record<SessionRole, string> = {
  admin: 'Administración',
  ...STAFF_LABEL,
};

export async function logout() {
  await fetch('/api/auth/logout', { method: 'POST' });
  window.location.reload();
}

// Pide la credencial del equipo antes de mostrar la pantalla.
export default function StaffGate({
  role,
  tone = 'paper',
  children,
}: {
  role: SessionRole;
  tone?: 'paper' | 'noche';
  children: ReactNode;
}) {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [personal, setPersonal] = useState(false);
  const [usuario, setUsuario] = useState('');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isAdmin = role === 'admin';
  const accesoPersonal = ROLES_PERSONAL.some((area) => area === role);
  const usaUsuario = accesoPersonal && personal;
  const listo = Boolean(secret && (!usaUsuario || usuario.trim()));

  const check = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/me', { cache: 'no-store' });
      const data = await res.json();
      const roles: SessionRole[] = data.roles || [];
      setAllowed(roles.includes('admin') || roles.includes(role));
    } catch {
      setAllowed(false);
    }
  }, [role]);

  useAutoLoad(check);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!listo || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role, secret, ...(usaUsuario ? { usuario: usuario.trim() } : {}) }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      setAllowed(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo entrar.');
      setSecret('');
    } finally {
      setBusy(false);
    }
  };

  function cambiarAcceso() {
    setPersonal((prev) => !prev);
    setSecret('');
    setError(null);
  }

  const dark = tone === 'noche';
  if (allowed === null) {
    return (
      <div className={cn('flex min-h-screen items-center justify-center', dark ? 'bg-noche text-paper' : 'bg-paper')}>
        <Spinner label="Verificando acceso…" className={dark ? 'text-paper/80' : undefined} />
      </div>
    );
  }
  if (allowed) return <>{children}</>;

  const indicacion = isAdmin
    ? 'Escribe la contraseña de administración.'
    : usaUsuario
      ? 'Escribe tu nombre tal como lo registró administración y tu PIN personal.'
      : 'Escribe el PIN de ' + TITLES[role].toLowerCase() + '.';

  return (
    <div className={cn('flex min-h-screen items-center justify-center px-4 py-10', dark ? 'bg-noche' : 'paper-grain')}>
      <form onSubmit={submit} className="w-full max-w-sm rounded-2xl bg-card p-6 shadow-[var(--shadow-ticket)]">
        <span className="grid h-12 w-12 place-items-center rounded-full bg-rojo text-paper">
          <Lock className="h-6 w-6" aria-hidden />
        </span>
        <h1 className="mt-4 font-display text-3xl">{TITLES[role]}</h1>
        <p className="mt-1 text-ink-2">{indicacion}</p>
        {usaUsuario && (
          <Field label="Nombre de usuario" htmlFor="usuario" className="mt-4">
            <TextInput id="usuario" autoComplete="username" value={usuario} onChange={(e) => setUsuario(e.target.value)} maxLength={80} autoFocus />
          </Field>
        )}
        <label htmlFor="secreto" className={usaUsuario ? 'mt-4 block text-[0.95rem] font-bold text-ink' : 'sr-only'}>
          {isAdmin ? 'Contraseña' : usaUsuario ? 'PIN personal' : 'PIN'}
        </label>
        <input
          id="secreto"
          type="password"
          inputMode={isAdmin ? 'text' : 'numeric'}
          autoComplete={isAdmin || usaUsuario ? 'current-password' : 'one-time-code'}
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          autoFocus={!usaUsuario}
          className={cn(
            'h-14 w-full rounded-xl border-2 border-line bg-paper px-4 text-ink focus:border-ink focus:outline-none',
            usaUsuario ? 'mt-1.5' : 'mt-5',
            !isAdmin && 'tabular text-center text-2xl tracking-[0.5em]'
          )}
        />
        {error && (
          <Notice tone="error" className="mt-3">
            {error}
          </Notice>
        )}
        <Button type="submit" size="lg" loading={busy} disabled={!listo} className="mt-4 w-full">
          Entrar
        </Button>
        {accesoPersonal && (
          <button type="button" disabled={busy} onClick={cambiarAcceso} className="mt-3 min-h-11 w-full rounded-lg px-2 text-sm font-bold text-ink-2 underline underline-offset-4 hover:bg-paper-2">
            {usaUsuario ? 'Usar PIN del área' : 'Entrar con PIN personal'}
          </button>
        )}
        <Link href="/equipo" className="mt-2 block py-2.5 text-center text-sm font-bold text-ink-2 underline underline-offset-4">
          Otras áreas del equipo
        </Link>
      </form>
    </div>
  );
}
