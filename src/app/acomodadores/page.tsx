import type { Metadata } from 'next';
import StaffGate from '@/components/staff/StaffGate';
import AcomodadoresClient from './AcomodadoresClient';

export const metadata: Metadata = {
  title: 'Acomodadores · Parrandón 2026',
  robots: { index: false, follow: false },
};

export default function AcomodadoresPage() {
  return (
    <StaffGate role="acomodadores" tone="noche">
      <AcomodadoresClient />
    </StaffGate>
  );
}
