import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin, verifyAdminPinServer } from '@/lib/adminAuth';
import { getKstStartOfDayServer, supabaseAdmin } from '@/lib/supabaseAdmin';

export const dynamic = 'force-dynamic';

/**
 * 관리자 전용 당일 주문 기록 초기화 API
 * - 세션 쿠키 + PIN 서버 재검증 필수
 * - cutoffAt 시점 이전 생성된 당일 주문만 삭제하여 초기화 도중 유입된 신규 주문 보호
 */
export async function POST(request: NextRequest) {
  const authError = requireAdmin(request);
  if (authError) return authError;

  if (!supabaseAdmin) {
    return NextResponse.json(
      { ok: false, error: '서버 DB 키(SUPABASE_SERVICE_ROLE_KEY)가 설정되지 않았습니다.' },
      { status: 503 }
    );
  }

  try {
    const body = (await request.json().catch(() => ({}))) as {
      mode?: 'completed_cancelled' | 'all';
      pin?: string;
      cutoffAt?: string;
    };

    const mode = body.mode === 'all' ? 'all' : 'completed_cancelled';
    const pin = typeof body.pin === 'string' ? body.pin.trim() : '';

    const pinCheck = await verifyAdminPinServer(pin);
    if (!pinCheck.valid) {
      return NextResponse.json(
        { ok: false, error: 'PIN 번호가 일치하지 않습니다.' },
        { status: 401 }
      );
    }

    const startOfDay = getKstStartOfDayServer();
    const parsedCutoff = body.cutoffAt ? new Date(body.cutoffAt) : new Date();
    const safeCutoffIso = Number.isNaN(parsedCutoff.getTime())
      ? new Date().toISOString()
      : parsedCutoff.toISOString();

    let query = supabaseAdmin
      .from('orders')
      .delete()
      .gte('created_at', startOfDay.toISOString())
      .lte('created_at', safeCutoffIso);

    if (mode !== 'all') {
      query = query.in('status', ['completed', 'cancelled']);
    }

    const { data, error } = await query.select('id');
    if (error) {
      throw error;
    }

    return NextResponse.json({
      ok: true,
      deletedCount: (data || []).length,
    });
  } catch (err) {
    console.error('Admin clear orders error:', err);
    return NextResponse.json(
      { ok: false, error: '주문 기록 정리 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}
