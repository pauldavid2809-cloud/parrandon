import type { Metadata } from 'next';
import StaffGate from '@/components/staff/StaffGate';
import ElegirMesaClient from './ElegirMesaClient';

export const metadata: Metadata = {
  title: 'Elección de mesa · Parrandón 2026',
  robots: { index: false, follow: false },
};

export default function ElegirMesaPage() {
  return (
    <StaffGate role="ubicacion">
      <ElegirMesaClient />
    </StaffGate>
  );
}
