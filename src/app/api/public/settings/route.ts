import { NextResponse } from 'next/server';
import { fetchPublicCafeSettingsServer } from '@/lib/supabaseAdmin';

export const dynamic = 'force-dynamic';

/**
 * 공개 카페 설정 조회 API (admin_pin 절대 미포함, 입금 계좌 코드 고정)
 */
export async function GET() {
  try {
    const settings = await fetchPublicCafeSettingsServer();
    return NextResponse.json(
      { ok: true, settings },
      {
        headers: {
          'Cache-Control': 'no-store, max-age=0',
        },
      }
    );
  } catch (err) {
    console.error('Public settings API error:', err);
    return NextResponse.json(
      { ok: false, error: '카페 설정을 불러오지 못했습니다.' },
      { status: 500 }
    );
  }
}
