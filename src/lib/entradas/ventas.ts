import 'server-only';
import { isSafeProofUrl } from '@/lib/proof';
import { guardarCapture } from '@/lib/capturas';
import { aceptaPagoMovil, PAGO_MOVIL_PAUSADO } from '@/lib/metodos';
import { store } from './store';
import {
  amountFor,
  aprobar,
  deshacerRechazo,
  EntradaError,
  eventRules,
  extractCode,
  holderInfo,
  rechazar,
  recibirEfectivo,
  sinNotaDeMesa,
} from './service';
import { errorMixto, leerMonto, llevaEfectivo, partesDelPago, repartirEfectivo } from './pago';
import { MAX_ENTRADAS_POR_VENTA, type Entrada, type HolderType, type MetodoPago, type Venta, type VentaEstado } from './types';

// Órdenes de los vendedores: escanean una o varias entradas, ponen el método de pago y la
// suben (a veces horas después, cuando hay internet). Cada persona completa sus datos después
// escaneando su propia entrada.

export const ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const VENDEDORES: HolderType[] = ['seminarista', 'padre_jorge', 'padre_renzo', 'parroquia'];
const METODOS: MetodoPago[] = ['efectivo_usd', 'pago_movil', 'zelle', 'mixto'];

function clean(value: unknown, max = 120): string {
  return String(value ?? '').trim().slice(0, max);
}

// Las ventas guardan la hora del teléfono; si viene rara (reloj mal puesto), se usa la del servidor.
export function horaVenta(raw: unknown, ahora: Date) {
  const t = Date.parse(String(raw ?? ''));
  const maxAtraso = 90 * 24 * 3600 * 1000;
  if (Number.isNaN(t) || t > ahora.getTime() + 5 * 60 * 1000 || t < ahora.getTime() - maxAtraso) return ahora.toISOString();
  return new Date(t).toISOString();
}

// El estado sale de las entradas: si administración rechaza o mueve una, la orden lo refleja.
type DeVenta = Pick<Entrada, 'saleId' | 'number' | 'status' | 'cashReceivedAt'>;
const CAMPOS_VENTA = ['saleId', 'number', 'status', 'cashReceivedAt'] as const;

// Zelle + efectivo: administración ya recibió el efectivo de todo lo que sigue por verificar.
const efectivoRecibido = (v: Venta, porVerificar: DeVenta[]) =>
  v.method === 'mixto' && porVerificar.length > 0 && porVerificar.every((e) => e.cashReceivedAt);

export function estadoVenta<E extends DeVenta>(v: Venta, entradas: E[]) {
  const suyas = entradas.filter((e) => e.saleId === v.id).sort((a, b) => a.number - b.number);
  const porVerificar = suyas.filter((e) => e.status === 'por_verificar');
  const estado: VentaEstado = porVerificar.length ? 'por_verificar' : suyas.some((e) => e.status === 'activa') ? 'verificada' : 'rechazada';
  return { estado, suyas, porVerificar };
}

// Lo que ve el vendedor de su orden (sin códigos ni datos de nadie).
export function vistaVendedor(v: Venta, entradas: DeVenta[]) {
  const { estado, suyas, porVerificar } = estadoVenta(v, entradas);
  return {
    id: v.id,
    estado,
    efectivoRecibido: efectivoRecibido(v, porVerificar),
    entradas: suyas.map((e) => e.number),
    problemas: v.problemas,
    rejectionReason: v.rejectionReason,
  };
}

export type VistaVendedor = ReturnType<typeof vistaVendedor>;

// Quién registra: el dueño del lote y, si no es él, quien vende (de una parroquia o del Padre Jorge).
export async function quienVende(raw: unknown) {
  const seller = (raw ?? {}) as Record<string, unknown>;
  const sellerType = seller.type as HolderType;
  if (!VENDEDORES.includes(sellerType)) throw new EntradaError('Indica quién vende.');
  const holder = await holderInfo(sellerType, clean(seller.id, 80) || null);
  if (sellerType === 'padre_renzo') return { sellerType, holder, vendedor: null };
  // Quien vende las entradas de una parroquia suele ser un seminarista: su nombre sale del directorio.
  const vendedorId = clean(seller.vendedorId, 40);
  const vendedor = vendedorId ? (await holderInfo('seminarista', vendedorId)).name : clean(seller.vendedor, 80) || null;
  if (sellerType !== 'seminarista' && !vendedor) throw new EntradaError('Escribe el nombre de quien vende.');
  return { sellerType, holder, vendedor };
}

export async function registrarVenta(input: Record<string, unknown>) {
  const id = clean(input.id, 64);
  if (!ID_RE.test(id)) throw new EntradaError('La venta no tiene identificador. Actualiza la app de vendedores.');

  // Reintento de una venta que ya llegó (el teléfono no recibió la respuesta): se devuelve igual.
  const existente = await store().getVenta(id);
  if (existente) return vistaVendedor(existente, await store().listCampos(CAMPOS_VENTA, { saleId: id }));

  const { sellerType, holder, vendedor } = await quienVende(input.seller);

  const method = input.method as MetodoPago;
  if (!METODOS.includes(method)) throw new EntradaError('Elige cómo pagaron.');
  const reference = clean(input.reference, 60);
  if (method !== 'efectivo_usd' && reference.length < 4) {
    throw new EntradaError('Escribe la referencia del pago (al menos 4 dígitos).');
  }
  const proofUrl = clean(input.proofUrl, 4_000_000) || null;
  if (proofUrl && !isSafeProofUrl(proofUrl)) throw new EntradaError('El capture no es válido. Tómalo de nuevo.');
  // Zelle y Pago Móvil llevan capture. Las ventas guardadas en un teléfono con la app de antes
  // (sin esa regla) se aceptan igual: ya se entregaron las entradas y no se pueden perder.
  if (method !== 'efectivo_usd' && !proofUrl && input.capturaObligatoria === true) {
    throw new EntradaError('Falta el capture del pago. Agrega la foto y guarda la venta otra vez.');
  }

  const crudos = Array.isArray(input.codes) ? input.codes : [];
  const codes = [...new Set(crudos.map((c) => extractCode(String(c ?? ''))).filter((c): c is string => Boolean(c)))];
  if (codes.length === 0) throw new EntradaError('Escanea al menos una entrada.');
  if (codes.length > MAX_ENTRADAS_POR_VENTA) {
    throw new EntradaError(`Una venta puede tener hasta ${MAX_ENTRADAS_POR_VENTA} entradas.`);
  }

  // El monto en bolívares es el que vio el comprador en el teléfono del vendedor, salvo que
  // esa tasa esté muy lejos de la de hoy (teléfono sin internet por días).
  const { config } = await eventRules();
  if (method === 'pago_movil' && !aceptaPagoMovil(config)) throw new EntradaError(PAGO_MOVIL_PAUSADO);
  const tasaTelefono = Number(input.rateBs);
  const tasa =
    Number.isFinite(tasaTelefono) && tasaTelefono > config.currentRateBs * 0.8 && tasaTelefono < config.currentRateBs * 1.25
      ? tasaTelefono
      : config.currentRateBs;
  const dinero = amountFor(method, config.ticketPriceUsd, tasa);
  // Zelle + efectivo: el efectivo es de toda la venta y se reparte entre sus entradas.
  let cashUsd: number | null = null;
  if (method === 'mixto') {
    cashUsd = leerMonto(input.cashUsd);
    const error = errorMixto(codes.length * config.ticketPriceUsd, cashUsd);
    if (error) throw new EntradaError(error);
  }
  const efectivoPorEntrada = cashUsd != null ? repartirEfectivo(cashUsd, codes.length) : [];
  // La foto llega embebida desde el teléfono (así funciona sin internet): se sube al
  // almacenamiento y en la base queda solo el enlace.
  const capture = await guardarCapture(proofUrl, `venta-${id}`);

  const ahora = new Date();
  const soldAt = horaVenta(input.soldAt, ahora);
  const numbers: number[] = [];
  const problemas: Venta['problemas'] = [];
  for (const [i, code] of codes.entries()) {
    const entrada = await store().getEntrada(code);
    const numero = entrada?.number ?? Number(code.slice(1, code.indexOf('-')));
    numbers.push(numero);
    if (!entrada) {
      problemas.push({ number: numero, motivo: 'Ese código no es de una entrada del Parrandón.' });
      continue;
    }
    if (entrada.saleId === id) continue; // ya quedó en esta venta en un intento anterior
    if (entrada.status === 'anulada') {
      problemas.push({ number: numero, motivo: 'Está anulada.' });
      continue;
    }
    const ok =
      entrada.status === 'sin_vender' &&
      (await store().updateEntradaIf(code, { status: 'sin_vender' }, {
        status: 'por_verificar',
        paymentMethod: method,
        paymentReference: reference || null,
        paymentProofUrl: capture,
        ...dinero,
        cashAmount: efectivoPorEntrada[i] ?? null,
        cashReceivedAt: null,
        reportedBy: 'vendedor',
        reportedAt: soldAt,
        rejectionReason: null,
        notes: sinNotaDeMesa(entrada.notes),
        saleId: id,
      }));
    // Si otro intento de esta misma venta la tomó al mismo tiempo, no es un problema.
    if (!ok && (await store().getEntrada(code))?.saleId !== id) {
      problemas.push({ number: numero, motivo: 'Ya estaba vendida o reportada.' });
    }
  }

  const venta: Venta = {
    id,
    sellerType,
    sellerId: holder.id,
    sellerName: holder.name,
    vendedor,
    method,
    reference: reference || null,
    proofUrl: capture,
    buyerName: clean(input.buyerName, 120) || null,
    buyerPhone: clean(input.buyerPhone, 30) || null,
    priceUsd: config.ticketPriceUsd,
    cashUsd,
    rateApplied: dinero.rateApplied,
    numbers,
    problemas,
    soldAt,
    receivedAt: ahora.toISOString(),
    verifiedAt: null,
    verifiedBy: null,
    rejectionReason: null,
  };
  await store().saveVenta(venta);
  return vistaVendedor(venta, await store().listCampos(CAMPOS_VENTA, { saleId: id }));
}

// El teléfono del vendedor pregunta cómo van sus órdenes (los id solo los conoce ese teléfono).
export async function estadoVentas(ids: string[]) {
  const validos = [...new Set(ids.filter((i) => ID_RE.test(i)))].slice(0, 100);
  if (validos.length === 0) return [];
  const [ventas, entradas] = await Promise.all([store().listVentas(validos), store().listCampos(CAMPOS_VENTA)]);
  return ventas.map((v) => vistaVendedor(v, entradas));
}

// ---------- administración ----------

export async function ventasAdmin() {
  const [ventas, entradas] = await Promise.all([
    store().listVentas(),
    store().listCampos([
      ...CAMPOS_VENTA,
      'attendeeName',
      'tableId',
      'reportedBy',
      'paymentMethod',
      'amount',
      'cashAmount',
      'cashReceivedAt',
      'holderType',
      'holderId',
      'holderName',
    ]),
  ]);
  const porVendedor = new Map<
    string,
    { nombre: string; lote: string | null; ventas: number; entradas: number; efectivoPorEntregar: number; pagosPorVerificar: number; verificadas: number }
  >();
  const lista = ventas.map((v) => {
    const { estado, suyas, porVerificar } = estadoVenta(v, entradas);
    const key = `${v.sellerType}:${v.sellerId ?? ''}:${(v.vendedor ?? '').toLowerCase()}`;
    const r = porVendedor.get(key) ?? {
      nombre: v.vendedor || v.sellerName || 'Sin nombre',
      lote: v.vendedor ? v.sellerName : null,
      ventas: 0,
      entradas: 0,
      efectivoPorEntregar: 0,
      pagosPorVerificar: 0,
      verificadas: 0,
    };
    r.ventas += 1;
    r.entradas += suyas.length;
    if (v.method === 'efectivo_usd') r.efectivoPorEntregar += porVerificar.length * v.priceUsd;
    else r.pagosPorVerificar += porVerificar.length;
    // Zelle + efectivo: la parte de Zelle se verifica y el efectivo se entrega.
    const efectivoPendiente = porVerificar.filter((e) => !e.cashReceivedAt).reduce((s, e) => s + (e.cashAmount ?? 0), 0);
    if (v.method === 'mixto') r.efectivoPorEntregar += efectivoPendiente;
    r.verificadas += suyas.filter((e) => e.status === 'activa').length;
    porVendedor.set(key, r);
    return {
      ...v,
      // Los capture guardados como imagen embebida pesan mucho: se piden uno por uno.
      proofUrl: v.proofUrl?.startsWith('data:') ? 'embedded' : v.proofUrl,
      estado,
      entradas: suyas.map((e) => ({ number: e.number, status: e.status, conDatos: Boolean(e.attendeeName), tableId: e.tableId })),
      porVerificar: porVerificar.length,
      efectivoPendiente: Math.round(efectivoPendiente * 100) / 100,
      efectivoRecibido: efectivoRecibido(v, porVerificar),
    };
  });
  // Quien escaneó su entrada y marcó que pagó en efectivo le pagó a quien tiene ese lote:
  // ese efectivo también está por entregar.
  for (const e of entradas) {
    if (e.status !== 'por_verificar' || e.saleId || e.reportedBy !== 'comprador' || !llevaEfectivo(e.paymentMethod) || e.cashReceivedAt) continue;
    const key = `${e.holderType}:${e.holderId ?? ''}:`;
    const r = porVendedor.get(key) ?? {
      nombre: e.holderName || 'Sin lote',
      lote: null,
      ventas: 0,
      entradas: 0,
      efectivoPorEntregar: 0,
      pagosPorVerificar: 0,
      verificadas: 0,
    };
    r.entradas += 1;
    r.efectivoPorEntregar += partesDelPago(e).efectivo;
    porVendedor.set(key, r);
  }
  return {
    ventas: lista,
    vendedores: [...porVendedor.values()]
      .map((r) => ({ ...r, efectivoPorEntregar: Math.round(r.efectivoPorEntregar * 100) / 100 }))
      .sort((a, b) => b.efectivoPorEntregar - a.efectivoPorEntregar || b.entradas - a.entradas),
  };
}

export type VentaAdmin = Awaited<ReturnType<typeof ventasAdmin>>['ventas'][number];

async function entradasDe(id: string) {
  const venta = await store().getVenta(id);
  if (!venta) throw new EntradaError('Venta no encontrada.', 404);
  const entradas = (await store().listEntradas({ saleId: id })).filter((e) => e.status === 'por_verificar');
  return { venta, entradas };
}

// «Efectivo recibido» o «Pago verificado»: activa todas las entradas de la orden.
export async function aprobarVenta(id: string, by = 'Administración') {
  const { entradas } = await entradasDe(id);
  if (entradas.length === 0) throw new EntradaError('Esta venta no tiene entradas por verificar.');
  for (const e of entradas) await aprobar(e.code, by);
  await store().updateVenta(id, { verifiedAt: new Date().toISOString(), verifiedBy: by, rejectionReason: null });
  return entradas.length;
}

// Zelle + efectivo: el vendedor entregó (o no, si fue un error) el efectivo de la venta. Las entradas
// siguen por verificar hasta que se confirme el Zelle.
export async function recibirEfectivoVenta(id: string, recibido = true) {
  const { venta, entradas } = await entradasDe(id);
  if (venta.method !== 'mixto') throw new EntradaError('Esta venta no es de Zelle + efectivo.');
  const cambian = entradas.filter((e) => Boolean(e.cashReceivedAt) !== recibido);
  if (cambian.length === 0) {
    throw new EntradaError(recibido ? 'El efectivo de esta venta ya estaba recibido.' : 'Esta venta no tiene efectivo marcado como recibido.');
  }
  for (const e of cambian) await recibirEfectivo(e.code, recibido);
  return { entradas: cambian.length, efectivo: Math.round(cambian.reduce((s, e) => s + (e.cashAmount ?? 0), 0) * 100) / 100 };
}

// Pago no encontrado: las entradas vuelven a sin vender (salvo las que ya entraron al evento).
export async function rechazarVenta(id: string, reason: string, by = 'Administración') {
  const { entradas } = await entradasDe(id);
  if (entradas.length === 0) throw new EntradaError('Esta venta no tiene entradas por verificar.');
  const motivo = clean(reason, 300) || 'No se encontró el pago de la venta.';
  const yaEntraron: number[] = [];
  for (const e of entradas) {
    if (e.checkedInAt) yaEntraron.push(e.number);
    else await rechazar(e.code, motivo, by);
  }
  await store().updateVenta(id, { verifiedAt: new Date().toISOString(), verifiedBy: by, rejectionReason: motivo });
  return { rechazadas: entradas.length - yaEntraron.length, yaEntraron };
}

// Una venta rechazada por error: sus entradas vuelven a «por verificar», con su mesa si sigue libre.
// Solo las que siguen como las dejó el rechazo (sin vender y con la hora de esta venta).
export async function deshacerRechazoVenta(id: string) {
  const venta = await store().getVenta(id);
  if (!venta) throw new EntradaError('Venta no encontrada.', 404);
  const recuperadas: number[] = [];
  const sinMesa: number[] = [];
  // No se descartan los números con problemas: un código inventado puede traer el número de una
  // entrada que sí se vendió en esta venta. La hora de la venta es la que dice cuáles son suyas.
  for (const n of new Set(venta.numbers)) {
    const e = await store().getEntradaByNumber(n);
    if (!e || e.status !== 'sin_vender' || !e.rejectionReason || !e.reportedAt) continue;
    if (Math.abs(Date.parse(e.reportedAt) - Date.parse(venta.soldAt)) >= 1000) continue;
    const r = await deshacerRechazo(e.code);
    recuperadas.push(n);
    if (!r.entrada.tableId && r.mesaAntes) sinMesa.push(n);
  }
  if (recuperadas.length === 0) throw new EntradaError('Esta venta no tiene entradas rechazadas que se puedan recuperar.');
  return { recuperadas, sinMesa };
}

export async function captureDeVenta(id: string) {
  const venta = await store().getVenta(id);
  if (!venta) throw new EntradaError('Venta no encontrada.', 404);
  return venta.proofUrl;
}
