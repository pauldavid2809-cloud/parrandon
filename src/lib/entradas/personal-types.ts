export const ROLES_PERSONAL = ['ubicacion', 'puerta', 'taquilla'] as const;
export type RolPersonal = (typeof ROLES_PERSONAL)[number];

export interface MiembroEquipo {
  id: string;
  nombre: string;
  rol: RolPersonal | null;
  tienePin: boolean;
}
