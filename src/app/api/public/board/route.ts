import { NextResponse } from 'next/server';
import { maskCustomerName } from '@/lib/config';
import {
  getKstStartOfDayServer,
  supabaseAdmin,
} from '@/lib/supabaseAdmin';
import { PublicBoardOrder, TempOption } from '@/types/cafe';

export const dynamic = 'force-dynamic';

/**
 * TV 전광판(/board) 전용 공개 주문 현황 API
 * - 성함은 마스킹('김*혜') 처리 (POS 현장 주문 라벨 '현장 N번'은 그대로 표시)
 * - 주문 UUID(id), 휴대폰 번호(phone), 결제수단(payment_method), 매출액(total_amount) 완전 제거
 */
export async function GET() {
  if (!supabaseAdmin) {
    return NextResponse.json(
      { ok: true, orders: [] as PublicBoardOrder[] },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  }

  try {
    const startOfDay = getKstStartOfDayServer();
    const { data, error } = await supabaseAdmin
      .from('orders')
      .select(
        'order_number, customer_name, status, created_at, order_items(menu_name, temp_option, quantity)'
      )
      .gte('created_at', startOfDay.toISOString())
      .in('status', ['pending', 'preparing', 'ready'])
      .order('created_at', { ascending: true });

    if (error) {
      throw error;
    }

    const orders: PublicBoardOrder[] = (data || []).map((row) => {
      const r = row as {
        order_number: number;
        customer_name: string;
        status: 'pending' | 'preparing' | 'ready';
        created_at: string;
        order_items?: {
          menu_name: string;
          temp_option: TempOption;
          quantity: number;
        }[];
      };

      return {
        order_number: r.order_number,
        masked_name: maskCustomerName(r.customer_name || ''),
        status: r.status,
        created_at: r.created_at,
        items: (r.order_items || [])
          .map((item) => ({
            menu_name: item.menu_name,
            temp_option: item.temp_option,
            quantity: item.quantity,
          }))
          .sort((a, b) => a.menu_name.localeCompare(b.menu_name)),
      };
    });

    return NextResponse.json(
      { ok: true, orders },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  } catch (err) {
    console.error('Public board API error:', err);
    return NextResponse.json(
      { ok: false, error: '전광판 데이터를 불러오지 못했습니다.' },
      { status: 500 }
    );
  }
}
