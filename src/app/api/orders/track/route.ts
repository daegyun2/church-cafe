import { NextRequest, NextResponse } from 'next/server';
import { isValidUuid, safeEqualString } from '@/lib/security';
import { mapRowToOrderServer, supabaseAdmin } from '@/lib/supabaseAdmin';
import { Order, TrackedOrderRef } from '@/types/cafe';

export const dynamic = 'force-dynamic';

const MAX_TRACKED_ORDERS = 20;

/**
 * 손님 본인 주문 상태 추적 API (IDOR 차단)
 * - 브라우저에 저장된 (orderId, guest_access_token) 쌍이 DB와 일치하는 주문만 반환
 */
export async function POST(request: NextRequest) {
  if (!supabaseAdmin) {
    return NextResponse.json(
      { ok: true, orders: [] as Order[] },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  }

  try {
    const body = (await request.json().catch(() => ({}))) as {
      refs?: TrackedOrderRef[];
    };

    const rawRefs = Array.isArray(body.refs) ? body.refs : [];
    const validRefs = rawRefs
      .filter(
        (r): r is TrackedOrderRef =>
          Boolean(r) &&
          typeof r.orderId === 'string' &&
          typeof r.token === 'string' &&
          isValidUuid(r.orderId) &&
          r.token.trim().length >= 16
      )
      .slice(0, MAX_TRACKED_ORDERS);

    if (validRefs.length === 0) {
      return NextResponse.json(
        { ok: true, orders: [] as Order[] },
        { headers: { 'Cache-Control': 'no-store, max-age=0' } }
      );
    }

    const tokenByOrderId = new Map<string, string>();
    for (const ref of validRefs) {
      tokenByOrderId.set(ref.orderId.trim(), ref.token.trim());
    }

    const ids = Array.from(tokenByOrderId.keys());
    const { data, error } = await supabaseAdmin
      .from('orders')
      .select('*, order_items(*)')
      .in('id', ids)
      .order('created_at', { ascending: true });

    if (error) {
      throw error;
    }

    const verifiedOrders: Order[] = [];
    for (const row of data || []) {
      const record = row as Record<string, unknown>;
      const rowId = String(record.id || '');
      const dbToken =
        typeof record.guest_access_token === 'string'
          ? record.guest_access_token
          : '';
      const providedToken = tokenByOrderId.get(rowId) || '';

      if (dbToken && providedToken && safeEqualString(dbToken, providedToken)) {
        verifiedOrders.push(mapRowToOrderServer(record, false));
      }
    }

    return NextResponse.json(
      { ok: true, orders: verifiedOrders },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  } catch (err) {
    console.error('Track guest orders API error:', err);
    return NextResponse.json(
      { ok: false, error: '주문 상태를 불러오지 못했습니다.' },
      { status: 500 }
    );
  }
}
