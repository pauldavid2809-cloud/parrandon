import type { Metadata } from 'next';
import StaffGate from '@/components/staff/StaffGate';
import UbicacionClient from './UbicacionClient';

export const metadata: Metadata = {
  title: 'Ubicación · Parrandón 2026',
  robots: { index: false, follow: false },
};

export default function UbicacionPage() {
  return (
    <StaffGate role="ubicacion">
      <UbicacionClient />
    </StaffGate>
  );
}
