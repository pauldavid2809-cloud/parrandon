import 'server-only';

import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { supabaseAdmin, StoreNotConfiguredError, useLocalStore } from '@/lib/supabase-admin';
import { ROLES_PERSONAL, type MiembroEquipo, type RolPersonal } from './personal-types';
import { EntradaError } from './service';

interface FilaPersonal {
  id: string;
  nombre: string;
  nombre_normalizado: string;
  rol: RolPersonal | null;
  pin_hash: string | null;
  version: string;
}

export interface CredencialPersonal {
  id: string;
  rol: RolPersonal;
  version: string;
}

const TABLA = 'personal_equipo';
const CAMPOS = 'id,nombre,nombre_normalizado,rol,pin_hash,version';
const PATH = join(process.cwd(), '.data', 'personal_equipo_local.json');
const PIN = /^\d{6,8}$/;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOMBRES_INICIALES = [
  ['de1109bb-0ca9-453f-b032-c33d54800678', 'Víctor Julio'],
  ['1299bde7-05e9-4add-ae50-8b4015c06f21', 'Paul David'],
  ['04aa696c-e9c4-4d24-9ca3-c9741b4e81ad', 'Jesús David'],
];
const derivarPin = promisify(scrypt);

function nombreLimpio(value: string) {
  return value.trim().replace(/\s+/gu, ' ').normalize('NFC');
}

function normalizarNombre(value: string) {
  return nombreLimpio(value).normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('es');
}

function validarNombre(raw: unknown) {
  const nombre = typeof raw === 'string' ? nombreLimpio(raw) : '';
  if (nombre.length < 2 || nombre.length > 80 || /\p{C}/u.test(nombre) || !/\p{L}/u.test(nombre)) {
    throw new EntradaError('Escribe un nombre de entre 2 y 80 caracteres.');
  }
  return nombre;
}

function validarRol(raw: unknown): RolPersonal | null {
  if (raw === null) return null;
  if (typeof raw !== 'string' || !ROLES_PERSONAL.includes(raw as RolPersonal)) {
    throw new EntradaError('Elige un área válida o deja el rol sin asignar.');
  }
  return raw as RolPersonal;
}

async function hashPinOptional(raw: unknown): Promise<string | undefined> {
  if (raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim())) return undefined;
  if (typeof raw !== 'string' || !PIN.test(raw.trim())) throw new EntradaError('El PIN debe tener entre 6 y 8 números.');
  const sal = randomBytes(16).toString('hex');
  const hash = (await derivarPin(raw.trim(), sal, 64)) as Buffer;
  return sal + ':' + hash.toString('hex');
}

function db() {
  if (!supabaseAdmin) throw new StoreNotConfiguredError();
  return supabaseAdmin;
}

function nombreDuplicado(): never {
  throw new EntradaError('Ya existe una persona con ese nombre.', 409, 'nombre_duplicado');
}

function miembroNoExiste(): never {
  throw new EntradaError('No se encontró a esa persona.', 404, 'miembro_no_existe');
}

function comprobar(error: { code?: string } | null) {
  if (!error) return;
  if (error.code === '23505') nombreDuplicado();
  if (error.code === '42P01' || error.code === 'PGRST205') {
    throw new EntradaError('Falta aplicar la migración de personal del equipo en Supabase.', 503, 'personal_no_configurado');
  }
  throw new EntradaError('No se pudo consultar o guardar el personal del equipo. Intenta de nuevo.', 503);
}

function leerLocal(): FilaPersonal[] {
  try {
    return JSON.parse(readFileSync(PATH, 'utf8')) as FilaPersonal[];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return NOMBRES_INICIALES.map(([id, nombre]) => ({
      id, nombre, nombre_normalizado: normalizarNombre(nombre), rol: null, pin_hash: null, version: id,
    }));
  }
}

function escribirLocal(personal: FilaPersonal[]) {
  mkdirSync(dirname(PATH), { recursive: true });
  const temp = PATH + '.tmp';
  writeFileSync(temp, JSON.stringify(personal, null, 2), 'utf8');
  renameSync(temp, PATH);
}

function vista(fila: FilaPersonal): MiembroEquipo {
  return { id: fila.id, nombre: fila.nombre, rol: fila.rol, tienePin: Boolean(fila.pin_hash) };
}

async function buscar(campo: 'nombre_normalizado' | 'id', valor: string): Promise<FilaPersonal | null> {
  if (useLocalStore) return leerLocal().find((fila) => fila[campo] === valor) ?? null;
  const { data, error } = await db().from(TABLA).select(CAMPOS).eq(campo, valor).maybeSingle();
  comprobar(error);
  return data as FilaPersonal | null;
}

export async function listarPersonal(): Promise<MiembroEquipo[]> {
  if (useLocalStore) return leerLocal().map(vista).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  const { data, error } = await db().from(TABLA).select(CAMPOS).order('nombre_normalizado');
  comprobar(error);
  return ((data ?? []) as FilaPersonal[]).map(vista);
}

export async function crearMiembro(rawNombre: unknown, rawRol: unknown, rawPin: unknown): Promise<MiembroEquipo> {
  const nombre = validarNombre(rawNombre);
  const fila: FilaPersonal = {
    id: randomUUID(),
    nombre,
    nombre_normalizado: normalizarNombre(nombre),
    rol: validarRol(rawRol),
    pin_hash: (await hashPinOptional(rawPin)) ?? null,
    version: randomUUID(),
  };
  if (useLocalStore) {
    const personal = leerLocal();
    if (personal.some((miembro) => miembro.nombre_normalizado === fila.nombre_normalizado)) return nombreDuplicado();
    escribirLocal([...personal, fila]);
  } else {
    const { error } = await db().from(TABLA).insert(fila);
    comprobar(error);
  }
  return vista(fila);
}

export async function actualizarMiembro(rawId: unknown, rawRol: unknown, rawPin: unknown): Promise<MiembroEquipo> {
  if (typeof rawId !== 'string' || !ID.test(rawId)) return miembroNoExiste();
  const rol = validarRol(rawRol);
  const pin_hash = await hashPinOptional(rawPin);
  const version = randomUUID();
  const cambios = { rol, version, ...(pin_hash ? { pin_hash } : {}) };
  if (useLocalStore) {
    const personal = leerLocal();
    const fila = personal.find((miembro) => miembro.id === rawId);
    if (!fila) return miembroNoExiste();
    if (fila.rol === rol && !pin_hash) return vista(fila);
    const actualizado = { ...fila, ...cambios };
    escribirLocal(personal.map((miembro) => miembro.id === rawId ? actualizado : miembro));
    return vista(actualizado);
  }

  if (!pin_hash) {
    const actual = await buscar('id', rawId);
    if (!actual) return miembroNoExiste();
    if (actual.rol === rol) return vista(actual);
  }
  const { data, error } = await db().from(TABLA).update(cambios).eq('id', rawId).select(CAMPOS).maybeSingle();
  comprobar(error);
  if (!data) return miembroNoExiste();
  return vista(data as FilaPersonal);
}

export async function autenticarMiembro(usuario: string, rol: RolPersonal, pin: string): Promise<CredencialPersonal | null> {
  if (!PIN.test(pin) || usuario.length > 160) return null;
  const fila = await buscar('nombre_normalizado', normalizarNombre(usuario));
  const guardado = fila?.pin_hash?.match(/^([a-f0-9]{32}):([a-f0-9]{128})$/);
  // Mantiene un costo de verificación equivalente aun si el nombre no existe.
  const hash = (await derivarPin(pin, guardado?.[1] ?? '0'.repeat(32), 64)) as Buffer;
  const coincide = timingSafeEqual(hash, Buffer.from(guardado?.[2] ?? '0'.repeat(128), 'hex'));
  return fila && guardado && coincide && fila.rol === rol ? { id: fila.id, rol, version: fila.version } : null;
}

export async function credencialPersonalVigente(credencial: CredencialPersonal): Promise<boolean> {
  if (!ID.test(credencial.id)) return false;
  const fila = await buscar('id', credencial.id);
  return Boolean(fila?.pin_hash && fila.rol === credencial.rol && fila.version === credencial.version);
}
