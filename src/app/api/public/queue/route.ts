import { NextResponse } from 'next/server';
import {
  getKstStartOfDayServer,
  supabaseAdmin,
} from '@/lib/supabaseAdmin';
import { OrderStatus, PublicQueueOrder } from '@/types/cafe';

export const dynamic = 'force-dynamic';

/**
 * 손님용(/order) 공개 대기열 조회 API
 * - 타인 주문의 UUID(id), 성함(customer_name), 연락처(phone), 결제정보 일절 미포함
 */
export async function GET() {
  if (!supabaseAdmin) {
    return NextResponse.json(
      { ok: true, queue: [] as PublicQueueOrder[] },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  }

  try {
    const startOfDay = getKstStartOfDayServer();
    const { data, error } = await supabaseAdmin
      .from('orders')
      .select('order_number, status, created_at, order_items(quantity)')
      .gte('created_at', startOfDay.toISOString())
      .in('status', ['pending', 'preparing'])
      .order('order_number', { ascending: true });

    if (error) {
      throw error;
    }

    const queue: PublicQueueOrder[] = (data || []).map((row) => {
      const r = row as {
        order_number: number;
        status: OrderStatus;
        created_at: string;
        order_items?: { quantity: number }[];
      };
      const totalCups = (r.order_items || []).reduce(
        (sum, item) => sum + (item.quantity || 0),
        0
      );
      return {
        order_number: r.order_number,
        status: r.status,
        total_cups: totalCups,
        created_at: r.created_at,
      };
    });

    return NextResponse.json(
      { ok: true, queue },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  } catch (err) {
    console.error('Public queue API error:', err);
    return NextResponse.json(
      { ok: false, error: '대기열을 불러오지 못했습니다.' },
      { status: 500 }
    );
  }
}
