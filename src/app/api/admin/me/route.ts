import { NextRequest, NextResponse } from 'next/server';
import { isAdminAuthenticated } from '@/lib/adminAuth';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const authenticated = isAdminAuthenticated(request);
  return NextResponse.json(
    { ok: true, authenticated },
    {
      headers: {
        'Cache-Control': 'no-store, max-age=0',
      },
    }
  );
}
