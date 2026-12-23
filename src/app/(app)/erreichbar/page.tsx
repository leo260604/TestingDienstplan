import { Suspense } from 'react';
import { OnCallNow } from '@/components/pages/OnCallNow';

export const metadata = { title: 'Jetzt erreichbar · DienstPlan Pro' };

export default function Page() {
  return (
    <Suspense>
      <OnCallNow />
    </Suspense>
  );
}
