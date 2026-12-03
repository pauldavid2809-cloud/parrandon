import 'server-only';
import { randomBytes } from 'crypto';
import { DEFAULT_CONFIG, getEventConfig } from '@/lib/db';
import { fetchLiveRate } from '@/lib/rates';
import { isSafeProofUrl } from '@/lib/proof';
import { guardarCapture } from '@/lib/capturas';
import { aceptaPagoMovil, PAGO_MOVIL_PAUSADO } from '@/lib/metodos';
import { erroresPersona, limpiarNombre, normalizarCedula, ocultarCedula, type PersonaInput, type ReglasPersona } from '@/lib/persona';
import { SEMINARISTAS_DIRECTORY } from '@/lib/seminaristas';
import { store } from './store';
import { dinero, errorMixto, leerMonto, llevaEfectivo, partesDelPago } from './pago';
import {
  ClaimResult,
  CAPACIDAD_MESA,
  ENTRADAS_POR_SEMINARISTA,
  Entrada,
  HolderType,
  MesaEstado,
  MesasResumen,
  MetodoPago,
  OCUPA_PUESTO,
  PADRE_RENZO,
  ReportadoPor,
  TOTAL_ENTRADAS,
} from './types';

export class EntradaError extends Error {
  constructor(message: string, public status = 400, public reason?: string) {
    super(message);
  }
}

// ---------- códigos ----------

// Sin 0/O/1/I para que se puedan dictar o escribir a mano sin confusión.
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const CODE_RE = /P\d{3,4}-[2-9A-HJ-NP-Z]{8}/i;

export function newCode(number: number): string {
  const bytes = randomBytes(8);
  let secret = '';
  for (const b of bytes) secret += ALPHABET[b % ALPHABET.length];
  return `P${String(number).padStart(3, '0')}-${secret}`;
}

// Acepta el enlace completo del QR o el código escrito a mano.
export function extractCode(input: string): string | null {
  const match = input.trim().toUpperCase().match(CODE_RE);
  return match ? match[0] : null;
}

// Personal autorizado puede buscar por número cuando el QR está dañado.
export async function findForStaff(input: string): Promise<Entrada | null> {
  const code = extractCode(input);
  if (code) return store().getEntrada(code);
  const n = Number(input.replace(/[^0-9]/g, ''));
  if (Number.isInteger(n) && n > 0 && /^\s*#?\s*\d+\s*$/.test(input)) return store().getEntradaByNumber(n);
  return null;
}

// ---------- reglas de fecha y precio ----------

function caracasToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Caracas' }).format(new Date());
}

export async function eventRules() {
  const [config, rate] = await Promise.all([getEventConfig(), fetchLiveRate()]);
  if (rate > 0) config.currentRateBs = rate;
  const eventDateIso = config.eventDateIso || DEFAULT_CONFIG.eventDateIso!;
  const today = caracasToday();
  return {
    config,
    eventDateIso,
    isEventDay: today === eventDateIso,
    // El comprador puede cambiar su mesa hasta el día anterior al evento.
    canChangeTable: today < eventDateIso,
  };
}

// La parte en efectivo de un pago mixto (null si no es mixto). El resto del total va por Zelle.
export function efectivoDe(method: MetodoPago, raw: unknown, totalUsd: number): number | null {
  if (method !== 'mixto') return null;
  const efectivo = leerMonto(raw);
  const error = errorMixto(totalUsd, efectivo);
  if (error) throw new EntradaError(error);
  return efectivo;
}

export function amountFor(method: MetodoPago, priceUsd: number, rate: number) {
  if (method === 'pago_movil') {
    return { amount: Math.round(priceUsd * rate * 100) / 100, currency: 'VES' as const, rateApplied: rate };
  }
  return { amount: priceUsd, currency: 'USD' as const, rateApplied: null };
}

// ---------- vistas ----------

export function firstName(name: string | null): string | null {
  if (!name) return null;
  return name.trim().split(/\s+/)[0] || null;
}

// Lo que ve quien tiene la entrada en la mano (el QR es su credencial).
export function ticketView(e: Entrada) {
  return {
    code: e.code,
    number: e.number,
    status: e.status,
    holderType: e.holderType,
    holderName: e.holderName,
    attendeeName: e.attendeeName,
    attendeeFirstName: e.attendeeFirstName,
    attendeeLastName: e.attendeeLastName,
    // El QR se puede fotografiar: la cédula se muestra a medias.
    attendeeCedula: ocultarCedula(e.attendeeCedula),
    attendeePhone: e.attendeePhone,
    tableId: e.tableId,
    paymentMethod: e.paymentMethod,
    paymentReference: e.paymentReference,
    // En Zelle + efectivo, para mostrarle cuánto fue de cada forma.
    amount: e.paymentMethod === 'mixto' ? e.amount : null,
    cashAmount: e.paymentMethod === 'mixto' ? e.cashAmount : null,
    efectivoRecibido: e.paymentMethod === 'mixto' && Boolean(e.cashReceivedAt),
    reportedBy: e.reportedBy,
    reportedAt: e.reportedAt,
    verifiedAt: e.verifiedAt,
    rejectionReason: e.rejectionReason,
    checkedInAt: e.checkedInAt,
  };
}

export type TicketView = ReturnType<typeof ticketView>;

// Quien ya leyó las entradas las pasa, para no leerlas otra vez.
export async function mesasEstado(
  leidas?: Pick<Entrada, 'tableId' | 'status'>[]
): Promise<{ mesas: MesaEstado[]; resumen: MesasResumen }> {
  const [mesas, entradas] = await Promise.all([store().listMesas(), leidas ?? store().listEntradasLite()]);
  const taken = new Map<string, number>();
  for (const e of entradas) {
    if (e.tableId && OCUPA_PUESTO.includes(e.status)) taken.set(e.tableId, (taken.get(e.tableId) || 0) + 1);
  }
  const estado: MesaEstado[] = mesas.map((m) => {
    const t = taken.get(m.id) || 0;
    const free = m.blocked ? 0 : Math.max(0, m.capacity - t);
    return { ...m, taken: t, free, isFull: free === 0 };
  });
  const mesasLlenas = estado.filter((m) => m.isFull).length;
  return {
    mesas: estado,
    resumen: {
      totalMesas: estado.length,
      mesasLlenas,
      mesasConCupo: estado.length - mesasLlenas,
      puestosLibres: estado.reduce((s, m) => s + m.free, 0),
      puestosTotales: estado.reduce((s, m) => s + m.capacity, 0),
    },
  };
}

// ---------- persona ----------

export const SIN_PERSONA = {
  attendeeName: null,
  attendeeFirstName: null,
  attendeeLastName: null,
  attendeeCedula: null,
  attendeePhone: null,
} satisfies Partial<Entrada>;

// Valida nombre, apellido, cédula y teléfono, y los deja listos para guardar.
export function datosPersona(input: PersonaInput, reglas: ReglasPersona) {
  const primero = Object.values(erroresPersona(input, reglas))[0];
  if (primero) throw new EntradaError(primero);
  const firstName = limpiarNombre(input.firstName);
  const lastName = limpiarNombre(input.lastName);
  return {
    attendeeName: `${firstName} ${lastName}`,
    attendeeFirstName: firstName,
    attendeeLastName: lastName,
    attendeeCedula: normalizarCedula(input.cedula),
    attendeePhone: String(input.phone ?? '').trim().slice(0, 30) || null,
  } satisfies Partial<Entrada>;
}

// ---------- generación ----------

export async function generarEntradas(total = TOTAL_ENTRADAS): Promise<number> {
  const existing = await store().countEntradas();
  if (existing > 0) throw new EntradaError('Las entradas ya fueron generadas. No se pueden generar de nuevo.', 409);

  const now = new Date().toISOString();
  const rows: Entrada[] = [];
  for (let n = 1; n <= total; n++) {
    // Seminaristas en orden del directorio: 6 consecutivas cada uno (#001–#006, #007–#012…).
    const sem = SEMINARISTAS_DIRECTORY[Math.floor((n - 1) / ENTRADAS_POR_SEMINARISTA)];
    rows.push({
      code: newCode(n),
      number: n,
      holderType: sem ? 'seminarista' : 'sin_asignar',
      holderId: sem ? sem.id : null,
      holderName: sem ? sem.name : null,
      status: 'sin_vender',
      ...SIN_PERSONA,
      tableId: null,
      paymentMethod: null,
      paymentReference: null,
      paymentProofUrl: null,
      amount: null,
      cashAmount: null,
      cashReceivedAt: null,
      currency: null,
      rateApplied: null,
      reportedBy: null,
      reportedAt: null,
      verifiedAt: null,
      verifiedBy: null,
      rejectionReason: null,
      doorActivated: false,
      checkedInAt: null,
      checkedInBy: null,
      mealServedAt: null,
      notes: null,
      saleId: null,
      createdAt: now,
      updatedAt: now,
    });
  }
  await store().insertEntradas(rows);
  return rows.length;
}

// ---------- mesa ----------

const CLAIM_MESSAGE: Record<Exclude<ClaimResult, 'ok'>, string> = {
  mesa_llena: 'Esa mesa se acaba de llenar. Elige otra.',
  mesa_bloqueada: 'Esa mesa está reservada por la organización. Elige otra.',
  mesa_no_existe: 'Esa mesa no existe.',
  entrada_no_existe: 'Entrada no encontrada.',
  entrada_no_activa: 'Primero hay que reportar el pago de la entrada.',
};

export async function apartarMesa(code: string, tableId: string, force = false): Promise<void> {
  const result = await store().claimTable(code, tableId.toUpperCase(), force);
  if (result !== 'ok') throw new EntradaError(CLAIM_MESSAGE[result], 409, result);
}

export async function elegirMesaComprador(code: string, tableId: string) {
  const entrada = await store().getEntrada(code);
  if (!entrada) throw new EntradaError('Entrada no encontrada.', 404);
  if (entrada.checkedInAt) throw new EntradaError('Esta entrada ya ingresó al evento. La mesa no se puede cambiar.');
  const { canChangeTable } = await eventRules();
  if (entrada.tableId && !canChangeTable) {
    throw new EntradaError('Los cambios de mesa cerraron. El día del evento te ayudan en la puerta.');
  }
  await apartarMesa(code, tableId);
  return store().getEntrada(code);
}

// ---------- reporte de pago (comprador o vendedor) ----------

export interface ReporteInput {
  firstName: string;
  lastName: string;
  cedula: string;
  phone: string;
  method: MetodoPago;
  reference: string;
  proofUrl: string;
  tableId?: string | null;
  // En efectivo: a quién le pagó (normalmente quien le vendió la entrada).
  pagadoA?: string;
  // Zelle + efectivo: cuánto pagó en efectivo (en dólares).
  efectivoUsd?: string | number;
}

function clean(value: unknown, max = 120): string {
  return String(value ?? '').trim().slice(0, max);
}

export function validarReporte(input: Partial<ReporteInput>, opts: { requireProof: boolean; methods: MetodoPago[] }) {
  const persona = datosPersona(input, { cedula: true, phone: true });
  const reference = clean(input.reference, 60);
  const proofUrl = clean(input.proofUrl, 4_000_000);
  const method = input.method as MetodoPago;
  if (!opts.methods.includes(method)) throw new EntradaError('Elige cómo se pagó la entrada.');
  if (method !== 'efectivo_usd' && reference.length < 4) {
    throw new EntradaError('Escribe el número de referencia del pago (al menos 4 dígitos).');
  }
  if (opts.requireProof && method !== 'efectivo_usd' && !proofUrl) {
    throw new EntradaError('Sube el capture del pago para poder verificarlo.');
  }
  if (proofUrl && !isSafeProofUrl(proofUrl)) throw new EntradaError('El capture no es válido. Súbelo de nuevo.');
  return { persona, method, reference, proofUrl, tableId: input.tableId ? clean(input.tableId, 4) : null };
}

export async function reportarPago(code: string, input: Partial<ReporteInput>, by: ReportadoPor) {
  const entrada = await store().getEntrada(code);
  if (!entrada) throw new EntradaError('Entrada no encontrada.', 404);
  if (entrada.status === 'anulada') throw new EntradaError('Esta entrada fue anulada. Comunícate con la organización.');
  if (entrada.status !== 'sin_vender') {
    throw new EntradaError('El pago de esta entrada ya fue reportado.', 409, 'ya_reportada');
  }
  const { config } = await eventRules();
  if (input.method === 'pago_movil' && !aceptaPagoMovil(config)) throw new EntradaError(PAGO_MOVIL_PAUSADO);
  // Zelle y Pago Móvil llevan referencia y capture. En efectivo se le paga a quien vendió la
  // entrada: queda por verificar hasta que administración reciba ese dinero.
  // Zelle + efectivo: la parte de Zelle lleva referencia y capture, y el efectivo, a quién se pagó.
  const data = validarReporte(input, { requireProof: true, methods: ['zelle', 'pago_movil', 'efectivo_usd', 'mixto'] });
  const efectivo = data.method === 'efectivo_usd';
  const pagadoA = clean(input.pagadoA, 80);
  if (llevaEfectivo(data.method) && pagadoA.length < 2) throw new EntradaError('Escribe a quién le pagaste el efectivo.');
  const money = amountFor(data.method, config.ticketPriceUsd, config.currentRateBs);
  const cashAmount = efectivoDe(data.method, input.efectivoUsd, money.amount);
  const notas = sinNotaDeMesa(entrada.notes);
  const notaEfectivo = cashAmount != null ? `Pagó ${dinero(cashAmount)} en efectivo a: ${pagadoA}.` : `Pagó en efectivo a: ${pagadoA}.`;

  const reportado = await store().updateEntradaIf(code, { status: 'sin_vender' }, {
    status: 'por_verificar',
    ...data.persona,
    paymentMethod: data.method,
    paymentReference: efectivo ? null : data.reference,
    paymentProofUrl: efectivo ? null : await guardarCapture(data.proofUrl || null, `entrada-${entrada.number}`),
    ...money,
    cashAmount,
    cashReceivedAt: null,
    reportedBy: by,
    reportedAt: new Date().toISOString(),
    rejectionReason: null,
    notes: llevaEfectivo(data.method) ? `${notaEfectivo}${notas ? ` ${notas}` : ''}`.slice(0, 500) : notas,
  });
  if (!reportado) throw new EntradaError('El pago de esta entrada ya fue reportado.', 409, 'ya_reportada');

  // La mesa se aparta en el mismo momento; si se llenó, el pago queda reportado y se elige otra.
  let mesaError: string | null = null;
  if (data.tableId) {
    try {
      await apartarMesa(code, data.tableId);
    } catch (err) {
      mesaError = err instanceof Error ? err.message : 'No se pudo apartar la mesa.';
    }
  }
  return { entrada: await store().getEntrada(code), mesaError };
}

// ---------- verificación (administración) ----------

export async function aprobar(code: string, by = 'Administración') {
  const entrada = await store().getEntrada(code);
  if (!entrada) throw new EntradaError('Entrada no encontrada.', 404);
  if (entrada.status !== 'por_verificar') throw new EntradaError('Esta entrada no está esperando verificación.');
  const ok = await store().updateEntradaIf(code, { status: 'por_verificar' }, {
    status: 'activa',
    verifiedAt: new Date().toISOString(),
    verifiedBy: by,
  });
  if (!ok) throw new EntradaError('Esta entrada cambió mientras tanto. Recarga la lista.', 409);
  return ok;
}

export async function rechazar(code: string, reason: string, by = 'Administración') {
  const entrada = await store().getEntrada(code);
  if (!entrada) throw new EntradaError('Entrada no encontrada.', 404);
  if (entrada.status !== 'por_verificar') throw new EntradaError('Esta entrada no está esperando verificación.');
  if (entrada.checkedInAt) throw new EntradaError('Esta persona ya entró al evento. Resuélvelo directamente con ella.');
  // Vuelve a "sin vender" y libera el puesto; la persona puede reportar de nuevo.
  // La mesa que tenía queda anotada, por si el rechazo fue un error y hay que deshacerlo.
  const ok = await store().updateEntradaIf(code, { status: 'por_verificar', notCheckedIn: true }, {
    status: 'sin_vender',
    tableId: null,
    saleId: null,
    rejectionReason: clean(reason, 300) || 'No se encontró el pago.',
    verifiedAt: new Date().toISOString(),
    verifiedBy: by,
    doorActivated: false,
    notes: entrada.tableId ? `Tenía la mesa ${entrada.tableId} antes del rechazo. ${entrada.notes ?? ''}`.trim().slice(0, 500) : entrada.notes,
  });
  if (!ok) throw new EntradaError('Esta entrada cambió mientras tanto. Recarga la lista.', 409);
  return ok;
}

// ---------- pago mixto: el efectivo llega aparte (administración) ----------

// Administración recibió (o se equivocó y desmarca) la parte en efectivo de un pago Zelle + efectivo.
// La entrada sigue por verificar hasta que se confirme el Zelle; quien vendió ya no debe ese efectivo.
export async function recibirEfectivo(code: string, recibido = true) {
  const entrada = await store().getEntrada(code);
  if (!entrada) throw new EntradaError('Entrada no encontrada.', 404);
  if (entrada.paymentMethod !== 'mixto') throw new EntradaError('Esta entrada no se pagó con Zelle + efectivo.');
  if (entrada.status !== 'por_verificar') throw new EntradaError('Esta entrada no está esperando verificación.');
  if (recibido === Boolean(entrada.cashReceivedAt)) {
    throw new EntradaError(
      recibido ? 'El efectivo de esta entrada ya estaba recibido.' : 'El efectivo de esta entrada no estaba marcado como recibido.'
    );
  }
  const ok = await store().updateEntradaIf(code, { status: 'por_verificar' }, { cashReceivedAt: recibido ? new Date().toISOString() : null });
  if (!ok) throw new EntradaError('Esta entrada cambió mientras tanto. Recarga la lista.', 409);
  return ok;
}

// ---------- deshacer un rechazo (administración) ----------

const NOTA_MESA = /Tenía la mesa ([A-Z]+\d+) antes del rechazo\.\s*/;
// Al venderse o reportarse de nuevo, la nota de la mesa del rechazo ya no sirve.
export const sinNotaDeMesa = (notes: string | null) => notes?.replace(NOTA_MESA, '').trim() || null;
const mismaHora = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) < 1000;

// Un rechazo por error: la entrada vuelve a «por verificar» con sus datos y su pago, de nuevo en la
// venta del vendedor de la que salió, y con su mesa si nadie la tomó mientras tanto.
export async function deshacerRechazo(code: string) {
  const entrada = await store().getEntrada(code);
  if (!entrada) throw new EntradaError('Entrada no encontrada.', 404);
  if (entrada.status !== 'sin_vender' || !entrada.rejectionReason || !entrada.reportedAt) {
    throw new EntradaError('Esta entrada no tiene un rechazo que deshacer.');
  }
  const reportada = entrada.reportedAt;
  // La orden del vendedor guarda los números que llevaba y la hora en que se vendió.
  const venta =
    entrada.reportedBy === 'vendedor'
      ? ((await store().listVentas()).find((v) => v.numbers.includes(entrada.number) && mismaHora(v.soldAt, reportada)) ?? null)
      : null;
  const mesaAntes = entrada.notes?.match(NOTA_MESA)?.[1] ?? null;
  const ok = await store().updateEntradaIf(code, { status: 'sin_vender' }, {
    status: 'por_verificar',
    rejectionReason: null,
    verifiedAt: null,
    verifiedBy: null,
    saleId: venta?.id ?? null,
    notes: sinNotaDeMesa(entrada.notes),
  });
  if (!ok) throw new EntradaError('Esta entrada cambió mientras tanto. Recarga la lista.', 409);
  if (venta?.rejectionReason) await store().updateVenta(venta.id, { rejectionReason: null, verifiedAt: null, verifiedBy: null });
  let mesa: string | null = null;
  if (mesaAntes) {
    try {
      await apartarMesa(code, mesaAntes);
      mesa = mesaAntes;
    } catch {
      // Alguien tomó ese puesto mientras tanto: administración o la persona escogen otra mesa.
    }
  }
  return { entrada: (await store().getEntrada(code))!, mesa, mesaAntes, venta: venta?.id ?? null };
}

// ---------- reinicio (administración) ----------

// Deja la entrada como recién impresa. Conserva número, código (QR) y lote.
const ESTADO_INICIAL: Partial<Entrada> = {
  status: 'sin_vender',
  ...SIN_PERSONA,
  tableId: null,
  paymentMethod: null,
  paymentReference: null,
  paymentProofUrl: null,
  amount: null,
  cashAmount: null,
  cashReceivedAt: null,
  currency: null,
  rateApplied: null,
  reportedBy: null,
  reportedAt: null,
  pagoAplazadoMotivo: null,
  pagoAplazadoAt: null,
  verifiedAt: null,
  verifiedBy: null,
  rejectionReason: null,
  doorActivated: false,
  checkedInAt: null,
  checkedInBy: null,
  mealServedAt: null,
  saleId: null,
};

function horaCaracas(date: Date) {
  const d = new Date(date.getTime() - 4 * 3600 * 1000);
  const h = d.getUTCHours();
  return `${d.getUTCDate()}/${d.getUTCMonth() + 1} ${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'a. m.' : 'p. m.'}`;
}

export async function reiniciarEntrada(code: string, by = 'Administración') {
  const entrada = await store().getEntrada(code);
  if (!entrada) throw new EntradaError('Entrada no encontrada.', 404);
  // Queda constancia de lo que había, por si hay que reconstruirlo.
  const antes = [
    entrada.attendeeName,
    entrada.attendeeCedula,
    entrada.attendeePhone,
    entrada.paymentMethod && `${entrada.paymentMethod}${entrada.paymentReference ? ` ref. ${entrada.paymentReference}` : ''}`,
    entrada.tableId && `mesa ${entrada.tableId}`,
    entrada.checkedInAt && 'había ingresado',
    entrada.status !== 'sin_vender' && `estado ${entrada.status}`,
  ]
    .filter(Boolean)
    .join(', ');
  const nota = `Reiniciada por ${by} el ${horaCaracas(new Date())}${antes ? ` (antes: ${antes})` : ''}.`;
  return store().updateEntrada(code, { ...ESTADO_INICIAL, notes: nota.slice(0, 500) });
}

// ---------- el comprador completa sus datos ----------

// Cuando la venta la registró un vendedor, cada persona escanea su entrada y escribe sus datos.
// Solo se llenan si faltan: no se reemplazan los de otra persona.
export async function completarDatos(code: string, input: PersonaInput) {
  const entrada = await store().getEntrada(code);
  if (!entrada) throw new EntradaError('Entrada no encontrada.', 404);
  if (!OCUPA_PUESTO.includes(entrada.status)) throw new EntradaError('Primero hay que registrar el pago de la entrada.');
  if (entrada.checkedInAt) throw new EntradaError('Esta entrada ya ingresó al evento.');
  if (entrada.attendeeName) throw new EntradaError('Esta entrada ya tiene sus datos registrados.', 409, 'ya_registrada');
  const persona = datosPersona(input, { cedula: true, phone: true });
  const ok = await store().updateEntradaIf(code, { sinPersona: true, notCheckedIn: true }, persona);
  if (!ok) throw new EntradaError('Esta entrada ya tiene sus datos registrados.', 409, 'ya_registrada');
  return ok;
}

// ---------- puerta ----------

export async function checkIn(code: string, by = 'Puerta') {
  const entrada = await store().getEntrada(code);
  if (!entrada) throw new EntradaError('Entrada no encontrada.', 404);
  if (!OCUPA_PUESTO.includes(entrada.status)) throw new EntradaError('Esta entrada no está activa.');
  if (entrada.checkedInAt) throw new EntradaError('Esta entrada ya ingresó.', 409, 'ya_ingreso');
  if (!entrada.tableId) throw new EntradaError('Primero elige la mesa de esta persona.', 400, 'sin_mesa');
  const ok = await store().updateEntradaIf(code, { notCheckedIn: true }, { checkedInAt: new Date().toISOString(), checkedInBy: by });
  // Si dos puertas escanean la misma entrada a la vez, solo una la deja pasar.
  if (!ok) throw new EntradaError('Esta entrada ya ingresó.', 409, 'ya_ingreso');
  return ok;
}

export interface ActivacionPuertaInput {
  firstName: string;
  lastName: string;
  cedula: string;
  phone?: string;
  method: MetodoPago;
  reference?: string;
  efectivoUsd?: string | number;
  tableId: string;
  soldBy?: string;
}

export async function activarEnPuerta(code: string, input: Partial<ActivacionPuertaInput>, by = 'Puerta') {
  const entrada = await store().getEntrada(code);
  if (!entrada) throw new EntradaError('Entrada no encontrada.', 404);
  if (entrada.status === 'anulada') throw new EntradaError('Esta entrada fue anulada.');

  const persona = datosPersona(input, { cedula: true, phone: false });
  if (!input.tableId) throw new EntradaError('Elige la mesa donde se va a sentar.');
  const method = input.method as MetodoPago;
  if (!['zelle', 'pago_movil', 'efectivo_usd', 'mixto'].includes(method)) throw new EntradaError('Elige el método de pago.');

  const { config } = await eventRules();
  if (method === 'pago_movil' && !aceptaPagoMovil(config)) throw new EntradaError(PAGO_MOVIL_PAUSADO);
  const soldBy = clean(input.soldBy, 120);
  if (entrada.status === 'sin_vender') {
    const money = amountFor(method, config.ticketPriceUsd, config.currentRateBs);
    const cashAmount = efectivoDe(method, input.efectivoUsd, money.amount);
    await store().updateEntradaIf(code, { status: 'sin_vender' }, {
      status: 'por_verificar',
      ...persona,
      paymentMethod: method,
      paymentReference: clean(input.reference, 60) || null,
      ...money,
      cashAmount,
      cashReceivedAt: null,
      reportedBy: 'puerta',
      reportedAt: new Date().toISOString(),
      doorActivated: true,
      rejectionReason: null,
      notes: soldBy ? `Dice que la compró a: ${soldBy}` : sinNotaDeMesa(entrada.notes),
    });
  }
  await apartarMesa(code, input.tableId);
  return checkIn(code, by);
}

// ---------- taquilla ----------

export async function aplazarPagoTaquilla(code: string, motivo: string): Promise<Entrada> {
  const texto = motivo.trim();
  if (!texto || texto.length > 500) throw new EntradaError('Escribe un motivo de hasta 500 caracteres para aplazar el pago.');

  const entrada = await store().updateEntradaIf(code, { status: 'sin_vender', notCheckedIn: true }, {
    status: 'pago_aplazado',
    pagoAplazadoMotivo: texto,
    pagoAplazadoAt: new Date().toISOString(),
    paymentMethod: null,
    paymentReference: null,
    paymentProofUrl: null,
    amount: null,
    cashAmount: null,
    cashReceivedAt: null,
    currency: null,
    rateApplied: null,
    reportedBy: null,
    reportedAt: null,
    verifiedAt: null,
    verifiedBy: null,
    rejectionReason: null,
  });
  if (entrada) return entrada;

  // Un reintento de la misma autorización conserva el motivo y la fecha originales.
  const actual = await store().getEntrada(code);
  if (!actual) throw new EntradaError('Entrada no encontrada.', 404);
  if (actual.status === 'pago_aplazado' && actual.pagoAplazadoMotivo === texto) return actual;
  throw new EntradaError('Solo se puede aplazar el pago de una entrada que sigue sin pagar.', 409);
}

export async function ventaTaquilla(
  code: string,
  input: Partial<ReporteInput> & { enterNow?: boolean; elegirEnUbicacion?: boolean },
  by = 'Taquilla'
) {
  const entrada = await store().getEntrada(code);
  if (!entrada) throw new EntradaError('Entrada no encontrada.', 404);
  const aplazada = entrada.status === 'pago_aplazado';
  if (!aplazada && entrada.status !== 'sin_vender') {
    throw new EntradaError('Esta entrada ya fue vendida o reportada. Usa otra del lote de taquilla.', 409);
  }
  const persona = datosPersona(input, { cedula: true, phone: false });
  const method = input.method as MetodoPago;
  if (!['zelle', 'pago_movil', 'efectivo_usd', 'mixto'].includes(method)) throw new EntradaError('Elige el método de pago.');
  const reference = clean(input.reference, 60);
  if (method !== 'efectivo_usd' && reference.length < 4) throw new EntradaError('Escribe la referencia del pago.');
  const tableId = input.tableId;
  if (!aplazada && !tableId && !input.elegirEnUbicacion) throw new EntradaError('Elige la mesa.');
  const proofUrl = clean(input.proofUrl, 4_000_000);
  if (proofUrl && !isSafeProofUrl(proofUrl)) throw new EntradaError('El capture no es válido. Súbelo de nuevo.');

  const { config } = await eventRules();
  if (method === 'pago_movil' && !aceptaPagoMovil(config)) throw new EntradaError(PAGO_MOVIL_PAUSADO);
  const money = amountFor(method, config.ticketPriceUsd, config.currentRateBs);
  const cashAmount = efectivoDe(method, input.efectivoUsd, money.amount);
  const now = new Date().toISOString();
  const vendida = await store().updateEntradaIf(code, { status: entrada.status }, {
    status: 'activa',
    ...persona,
    paymentMethod: method,
    paymentReference: reference || null,
    paymentProofUrl: await guardarCapture(proofUrl || null, `taquilla-${entrada.number}`),
    ...money,
    cashAmount,
    cashReceivedAt: null,
    reportedBy: 'taquilla',
    reportedAt: now,
    verifiedAt: now,
    verifiedBy: by,
    rejectionReason: null,
    notes: sinNotaDeMesa(entrada.notes),
  });
  if (!vendida) throw new EntradaError('Esta entrada se acaba de vender en otra caja. Usa otra.', 409);
  // Al cobrar una entrada aplazada se mantienen su mesa y su ingreso.
  if (aplazada) return vendida;
  // Una entrada atendida desde Puerta también puede escoger mesa en Ubicación.
  if (input.elegirEnUbicacion || !tableId) return vendida;
  try {
    await apartarMesa(code, tableId);
  } catch (err) {
    // Sin mesa la venta no sirve: se revierte para que el taquillero elija otra.
    await store().updateEntrada(code, {
      status: 'sin_vender',
      ...SIN_PERSONA,
      paymentMethod: null,
      paymentReference: null,
      paymentProofUrl: null,
      amount: null,
      cashAmount: null,
      cashReceivedAt: null,
      currency: null,
      rateApplied: null,
      reportedBy: null,
      reportedAt: null,
      verifiedAt: null,
      verifiedBy: null,
    });
    throw err;
  }
  if (input.enterNow) return checkIn(code, by);
  return store().getEntrada(code);
}

// ---------- cocina ----------

export async function cocinaEstado() {
  const entradas = await store().listCampos(['number', 'status', 'attendeeName', 'tableId', 'checkedInAt', 'mealServedAt']);
  const { mesas } = await mesasEstado(entradas);
  const enMesa = entradas.filter((e) => e.tableId && OCUPA_PUESTO.includes(e.status));
  const llegadas = enMesa
    .filter((e) => e.checkedInAt)
    .sort((a, b) => (b.checkedInAt! > a.checkedInAt! ? 1 : -1));

  const porMesa = mesas.map((m) => {
    const gente = enMesa.filter((e) => e.tableId === m.id);
    const llegaron = gente.filter((e) => e.checkedInAt);
    const servidos = llegaron.filter((e) => e.mealServedAt);
    // Desde cuándo espera plato la primera persona sin servir de esa mesa.
    const esperaDesde = llegaron
      .filter((e) => !e.mealServedAt)
      .reduce<string | null>((min, e) => (!min || e.checkedInAt! < min ? e.checkedInAt : min), null);
    return {
      id: m.id,
      sector: m.sector,
      number: m.number,
      esperados: gente.length,
      llegaron: llegaron.length,
      servidos: servidos.length,
      porServir: llegaron.length - servidos.length,
      esperaDesde,
    };
  });

  return {
    llegadas: llegadas.slice(0, 60).map((e) => ({
      number: e.number,
      name: e.attendeeName,
      tableId: e.tableId,
      checkedInAt: e.checkedInAt,
      served: Boolean(e.mealServedAt),
    })),
    mesas: porMesa,
    totales: {
      esperados: enMesa.length,
      llegaron: llegadas.length,
      servidos: llegadas.filter((e) => e.mealServedAt).length,
      porServir: llegadas.filter((e) => !e.mealServedAt).length,
    },
  };
}

export async function despacharMesa(tableId: string) {
  const entradas = await store().listCampos(['code', 'status', 'tableId', 'checkedInAt', 'mealServedAt']);
  const codes = entradas
    .filter((e) => e.tableId === tableId && e.checkedInAt && !e.mealServedAt && OCUPA_PUESTO.includes(e.status))
    .map((e) => e.code);
  if (codes.length === 0) throw new EntradaError('No hay platos pendientes en esa mesa.');
  await store().updateEntradas(codes, { mealServedAt: new Date().toISOString() });
  return codes;
}

export async function deshacerDespacho(codes: string[]) {
  return store().updateEntradas(codes.slice(0, CAPACIDAD_MESA * 2), { mealServedAt: null });
}

// ---------- lotes ----------

export async function holderInfo(type: HolderType, id: string | null): Promise<{ id: string | null; name: string | null }> {
  if (type === 'seminarista') {
    const sem = SEMINARISTAS_DIRECTORY.find((s) => s.id === id);
    if (!sem) throw new EntradaError('Seminarista no encontrado.');
    return { id: sem.id, name: sem.name };
  }
  if (type === 'parroquia') {
    const p = (await store().listParroquias()).find((x) => x.id === id);
    if (!p) throw new EntradaError('Parroquia no encontrada.');
    return { id: p.id, name: p.name };
  }
  if (type === 'padre_jorge') return { id: 'padre-jorge', name: 'Padre Jorge' };
  if (type === 'padre_renzo') return PADRE_RENZO;
  if (type === 'taquilla') return { id: 'taquilla', name: 'Taquilla' };
  return { id: null, name: null };
}

export async function asignarLote(from: number, to: number, type: HolderType, id: string | null) {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) {
    throw new EntradaError('Revisa el rango: desde y hasta deben ser números y "desde" no puede ser mayor.');
  }
  const holder = await holderInfo(type, id);
  // Solo se reparten las que siguen sin vender: las vendidas (y las anuladas) se quedan con
  // quien las tenía, que es quien las vendió o las perdió.
  const omitidas = (await store().listCampos(['number', 'status']))
    .filter((e) => e.number >= from && e.number <= to && e.status !== 'sin_vender')
    .map((e) => e.number)
    .sort((x, y) => x - y);
  const count = await store().updateRange(from, to, { holderType: type, holderId: holder.id, holderName: holder.name }, 'sin_vender');
  return { count, omitidas };
}

// Quita de las parroquias (de una, o de todas) las entradas que no se han vendido: quedan «sin
// asignar» para repartirlas de nuevo. Las vendidas (por verificar o activas) se quedan en su
// parroquia, igual que las anuladas, para saber de dónde salieron.
export async function liberarLotesParroquia(parroquiaId: string | null) {
  const entradas = await store().listCampos(['code', 'status'], parroquiaId ? { holderType: 'parroquia', holderId: parroquiaId } : { holderType: 'parroquia' });
  const libres = entradas.filter((e) => e.status === 'sin_vender').map((e) => e.code);
  const quedan = entradas.length - libres.length;
  const liberadas = libres.length ? await store().updateEntradas(libres, { holderType: 'sin_asignar', holderId: null, holderName: null }) : 0;
  return { liberadas, quedan };
}

export async function loteDe(type: HolderType, id: string) {
  const entradas = await store().listCampos(['number', 'status', 'tableId', 'attendeeName', 'checkedInAt'], {
    holderType: type,
    holderId: id,
  });
  return entradas.map((e) => ({
      number: e.number,
      status: e.status,
      tableId: e.tableId,
      buyer: firstName(e.attendeeName),
      checkedIn: Boolean(e.checkedInAt),
    }));
}

// ---------- resumen administrativo ----------

export async function resumenAdmin() {
  const entradas = await store().listCampos([
    'status',
    'tableId',
    'holderType',
    'holderId',
    'holderName',
    'paymentMethod',
    'amount',
    'cashAmount',
    'cashReceivedAt',
    'doorActivated',
    'checkedInAt',
    'mealServedAt',
  ]);
  type Fila = (typeof entradas)[number];
  const { resumen } = await mesasEstado(entradas);
  const count = (pred: (e: Fila) => boolean) => entradas.filter(pred).length;
  const vendidas = entradas.filter((e) => e.status === 'activa' || e.status === 'por_verificar');
  const activas = entradas.filter((e) => e.status === 'activa');
  // Un pago mixto suma su parte de Zelle a Zelle y su parte en efectivo a efectivo.
  const sum = (list: Fila[], parte: 'efectivo' | 'zelle' | 'pagoMovilBs') =>
    Math.round(list.reduce((s, e) => s + partesDelPago(e)[parte], 0) * 100) / 100;

  const holders = new Map<string, { type: HolderType; id: string | null; name: string; total: number; vendidas: number; activas: number }>();
  for (const e of entradas) {
    const key = `${e.holderType}:${e.holderId ?? ''}`;
    const h = holders.get(key) || {
      type: e.holderType,
      id: e.holderId,
      name: e.holderName || 'Sin asignar',
      total: 0,
      vendidas: 0,
      activas: 0,
    };
    h.total++;
    if (e.status === 'activa' || e.status === 'por_verificar') h.vendidas++;
    if (e.status === 'activa') h.activas++;
    holders.set(key, h);
  }

  return {
    generadas: entradas.length,
    sinVender: count((e) => e.status === 'sin_vender'),
    porVerificar: count((e) => e.status === 'por_verificar'),
    aplazadas: count((e) => e.status === 'pago_aplazado'),
    activas: activas.length,
    anuladas: count((e) => e.status === 'anulada'),
    vendidas: vendidas.length,
    sinMesa: count((e) => OCUPA_PUESTO.includes(e.status) && !e.tableId),
    activadasEnPuerta: count((e) => e.doorActivated && e.status === 'por_verificar'),
    ingresaron: count((e) => Boolean(e.checkedInAt)),
    platosServidos: count((e) => Boolean(e.mealServedAt)),
    mesas: resumen,
    recaudado: {
      // Solo pagos verificados (activas).
      zelleUsd: sum(activas, 'zelle'),
      pagoMovilVes: sum(activas, 'pagoMovilBs'),
      // Más el efectivo de pagos mixtos que ya se recibió aunque el Zelle siga por verificar.
      efectivoUsd:
        Math.round(
          (sum(activas, 'efectivo') +
            entradas
              .filter((e) => e.status === 'por_verificar' && e.paymentMethod === 'mixto' && e.cashReceivedAt)
              .reduce((s, e) => s + (e.cashAmount ?? 0), 0)) *
            100
        ) / 100,
    },
    porResponsable: Array.from(holders.values()).sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name)),
  };
}

export async function resumenTaquilla() {
  const entradas = await store().listCampos([
    'number',
    'status',
    'holderType',
    'attendeeName',
    'tableId',
    'paymentMethod',
    'amount',
    'cashAmount',
    'currency',
    'reportedBy',
    'reportedAt',
    'pagoAplazadoMotivo',
    'pagoAplazadoAt',
  ]);
  const aplazadas = entradas
    .filter((e) => e.status === 'pago_aplazado')
    .sort((a, b) => (a.pagoAplazadoAt ?? '').localeCompare(b.pagoAplazadoAt ?? ''))
    .map((e) => ({ number: e.number, tableId: e.tableId, motivo: e.pagoAplazadoMotivo ?? '', at: e.pagoAplazadoAt ?? null }));
  const ventas = entradas
    .filter((e) => e.reportedBy === 'taquilla')
    .sort((a, b) => ((b.reportedAt || '') > (a.reportedAt || '') ? 1 : -1));
  const total = (parte: 'efectivo' | 'zelle' | 'pagoMovilBs') =>
    Math.round(ventas.reduce((s, e) => s + partesDelPago(e)[parte], 0) * 100) / 100;
  return {
    ventas: ventas.slice(0, 40).map((e) => ({
      number: e.number,
      name: e.attendeeName,
      tableId: e.tableId,
      method: e.paymentMethod,
      amount: e.amount,
      cashAmount: e.cashAmount,
      currency: e.currency,
      at: e.reportedAt,
    })),
    cantidad: ventas.length,
    aplazadas,
    totales: { zelle: total('zelle'), pago_movil: total('pagoMovilBs'), efectivo_usd: total('efectivo') },
    disponiblesTaquilla: entradas.filter((e) => e.holderType === 'taquilla' && e.status === 'sin_vender').length,
  };
}
