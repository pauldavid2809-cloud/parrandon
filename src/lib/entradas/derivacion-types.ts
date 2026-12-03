export type DestinoPuerta = 'ubicacion' | 'taquilla';

export interface TurnoPuerta {
  id: string;
  numero: number;
  destino: DestinoPuerta;
  enviadoAt: string;
  estado: 'pendiente' | 'mesa_asignada' | 'resuelto';
  tableId: string | null;
  pago: 'verificado' | 'por_verificar' | 'sin_pagar';
}
