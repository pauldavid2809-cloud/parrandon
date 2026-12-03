// Modelo de las entradas físicas con QR del Parrandón.
// Cada entrada impresa tiene un número (#001–#500) y un código secreto que va dentro del QR.

export type EntradaStatus = 'sin_vender' | 'por_verificar' | 'activa' | 'pago_aplazado' | 'anulada';

export type HolderType = 'seminarista' | 'padre_jorge' | 'padre_renzo' | 'parroquia' | 'taquilla' | 'sin_asignar';

// «mixto»: una parte en efectivo y el resto por Zelle (ver pago.ts).
export type MetodoPago = 'zelle' | 'pago_movil' | 'efectivo_usd' | 'mixto';

export type ReportadoPor = 'comprador' | 'vendedor' | 'puerta' | 'taquilla' | 'admin';

export const STAFF_ROLES = ['puerta', 'ubicacion', 'acomodadores', 'cocina', 'taquilla'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
export const STAFF_LABEL: Record<StaffRole, string> = {
  puerta: 'Puerta',
  ubicacion: 'Ubicación',
  acomodadores: 'Acomodadores',
  cocina: 'Cocina',
  taquilla: 'Taquilla',
};

export type SessionRole = 'admin' | StaffRole;

export interface Entrada {
  code: string;
  number: number;
  holderType: HolderType;
  holderId: string | null;
  holderName: string | null;
  status: EntradaStatus;
  attendeeName: string | null; // nombre completo, para mostrar y buscar
  attendeeFirstName: string | null;
  attendeeLastName: string | null;
  attendeeCedula: string | null; // "V-12345678", "E-…" o "P-…"
  attendeePhone: string | null;
  tableId: string | null;
  paymentMethod: MetodoPago | null;
  paymentReference: string | null;
  paymentProofUrl: string | null;
  amount: number | null;
  // En un pago mixto, la parte que se pagó en efectivo (en dólares); el resto fue por Zelle.
  cashAmount: number | null;
  // En un pago mixto, cuándo administración recibió esa parte en efectivo (el Zelle se verifica aparte).
  cashReceivedAt: string | null;
  currency: 'USD' | 'VES' | null;
  rateApplied: number | null;
  reportedBy: ReportadoPor | null;
  reportedAt: string | null;
  pagoAplazadoMotivo?: string | null;
  pagoAplazadoAt?: string | null;
  verifiedAt: string | null;
  verifiedBy: string | null;
  rejectionReason: string | null;
  doorActivated: boolean;
  checkedInAt: string | null;
  checkedInBy: string | null;
  mealServedAt: string | null;
  notes: string | null;
  saleId: string | null; // orden del vendedor con la que se vendió
  createdAt: string;
  updatedAt: string;
}

// Orden de un vendedor: una o varias entradas con un solo pago. Se crea en el teléfono
// (a veces sin internet) y se sube después; el id lo pone el teléfono para no duplicarla.
export interface Venta {
  id: string;
  sellerType: HolderType;
  sellerId: string | null;
  sellerName: string | null; // de quién es el lote: seminarista, Padre Jorge, parroquia
  vendedor: string | null; // quién vendió, si no es el mismo dueño del lote
  method: MetodoPago;
  reference: string | null;
  proofUrl: string | null;
  buyerName: string | null;
  buyerPhone: string | null;
  priceUsd: number;
  // En un pago mixto, el efectivo de toda la venta (en dólares); el resto fue por Zelle.
  cashUsd: number | null;
  rateApplied: number | null;
  numbers: number[]; // entradas escaneadas en la orden
  problemas: { number: number | null; motivo: string }[]; // las que no se pudieron vender
  soldAt: string; // hora del teléfono al vender
  receivedAt: string; // hora en que llegó al servidor
  verifiedAt: string | null;
  verifiedBy: string | null;
  rejectionReason: string | null;
}

export type VentaEstado = 'por_verificar' | 'verificada' | 'rechazada';

export const MAX_ENTRADAS_POR_VENTA = 10;

export interface Mesa {
  id: string; // "A1" … "E10"
  sector: string; // "A" … "E"
  number: number; // 1 … 10
  capacity: number;
  label: string | null;
  blocked: boolean;
}

export interface MesaEstado extends Mesa {
  taken: number; // puestos ocupados (por verificar + activas)
  free: number;
  isFull: boolean;
}

export interface MesasResumen {
  totalMesas: number;
  mesasLlenas: number;
  mesasConCupo: number;
  puestosLibres: number;
  puestosTotales: number;
}

export interface Parroquia {
  id: string;
  name: string;
  contact: string | null;
  createdAt: string;
}

export type ClaimResult =
  | 'ok'
  | 'mesa_llena'
  | 'mesa_bloqueada'
  | 'mesa_no_existe'
  | 'entrada_no_existe'
  | 'entrada_no_activa';

export const STATUS_LABEL: Record<EntradaStatus, string> = {
  sin_vender: 'Sin vender',
  por_verificar: 'Por verificar',
  pago_aplazado: 'Pago aplazado',
  activa: 'Activa',
  anulada: 'Anulada',
};

export const PADRE_RENZO = { id: 'padre-renzo', name: 'Padre Renzo' } as const;

export const HOLDER_LABEL: Record<HolderType, string> = {
  seminarista: 'Seminarista',
  padre_jorge: 'Padre Jorge',
  padre_renzo: PADRE_RENZO.name,
  parroquia: 'Parroquia',
  taquilla: 'Taquilla',
  sin_asignar: 'Sin asignar',
};

export const METODO_LABEL: Record<MetodoPago, string> = {
  zelle: 'Zelle',
  pago_movil: 'Pago Móvil',
  efectivo_usd: 'Efectivo $',
  mixto: 'Zelle + efectivo',
};

export const SECTORES = ['A', 'B', 'C', 'D', 'E'] as const;
export const MESAS_POR_SECTOR = 10;
export const CAPACIDAD_MESA = 10;
export const TOTAL_ENTRADAS = 500;
export const ENTRADAS_POR_SEMINARISTA = 6;

// Estados que ocupan un puesto en una mesa.
export const OCUPA_PUESTO: EntradaStatus[] = ['por_verificar', 'activa', 'pago_aplazado'];
