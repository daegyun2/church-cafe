import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { isValidUuid } from '@/lib/security';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { OrderStatus } from '@/types/cafe';

export const dynamic = 'force-dynamic';

const VALID_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'pending',
  'preparing',
  'ready',
  'completed',
  'cancelled',
]);

/**
 * 관리자 전용 주문 상태 전이 API
 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authError = requireAdmin(request);
  if (authError) return authError;

  if (!supabaseAdmin) {
    return NextResponse.json(
      { ok: false, error: '서버 DB 키(SUPABASE_SERVICE_ROLE_KEY)가 설정되지 않았습니다.' },
      { status: 503 }
    );
  }

  try {
    const { id: orderId } = await context.params;
    if (!isValidUuid(orderId)) {
      return NextResponse.json(
        { ok: false, error: '유효하지 않은 주문 ID입니다.' },
        { status: 400 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      status?: OrderStatus;
    };
    const nextStatus = body.status;

    if (!nextStatus || !VALID_STATUSES.has(nextStatus)) {
      return NextResponse.json(
        { ok: false, error: '유효하지 않은 주문 상태입니다.' },
        { status: 400 }
      );
    }

    const completedAt =
      nextStatus === 'completed' ? new Date().toISOString() : null;

    const { error } = await supabaseAdmin
      .from('orders')
      .update({
        status: nextStatus,
        completed_at: completedAt,
      })
      .eq('id', orderId);

    if (error) {
      throw error;
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('Admin update order status error:', err);
    return NextResponse.json(
      { ok: false, error: '주문 상태 변경 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}
