import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import {
  formatPhoneNumber,
  isValidPhoneNumber,
  ORDER_LIMITS,
} from '@/lib/config';
import { isValidUuid } from '@/lib/security';
import {
  getKstStartOfDayServer,
  mapRowToOrderServer,
  supabaseAdmin,
} from '@/lib/supabaseAdmin';
import { PaymentMethod, TempOption } from '@/types/cafe';

export const dynamic = 'force-dynamic';

/**
 * 관리자 전용 주문 목록 조회 (/pos: scope=today, /admin: scope=recent&days=60)
 */
export async function GET(request: NextRequest) {
  const authError = requireAdmin(request);
  if (authError) return authError;

  if (!supabaseAdmin) {
    return NextResponse.json(
      { ok: false, error: '서버 DB 키(SUPABASE_SERVICE_ROLE_KEY)가 설정되지 않았습니다.' },
      { status: 503 }
    );
  }

  try {
    const scope = request.nextUrl.searchParams.get('scope') || 'today';
    const rawDays = Number(request.nextUrl.searchParams.get('days') || '60');
    const daysBack =
      scope === 'recent'
        ? Math.min(365, Math.max(1, Number.isFinite(rawDays) ? Math.floor(rawDays) : 60))
        : 0;

    const sinceDate = getKstStartOfDayServer(daysBack);
    const { data, error } = await supabaseAdmin
      .from('orders')
      .select('*, order_items(*)')
      .gte('created_at', sinceDate.toISOString())
      .order('created_at', { ascending: true });

    if (error) {
      throw error;
    }

    const orders = (data || []).map((row) =>
      mapRowToOrderServer(row as Record<string, unknown>, false)
    );

    return NextResponse.json(
      { ok: true, orders },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  } catch (err) {
    console.error('Admin fetch orders error:', err);
    return NextResponse.json(
      { ok: false, error: '주문 목록을 불러오지 못했습니다.' },
      { status: 500 }
    );
  }
}

/**
 * 관리자 전용 카운터 POS 직접 주문 생성 (order_source = 'pos')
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
      customer_name?: string;
      phone?: string;
      payment_method?: PaymentMethod;
      client_request_id?: string;
      items?: {
        menu_id?: string | null;
        temp_option?: TempOption;
        quantity?: number;
      }[];
    };

    const customerName =
      typeof body.customer_name === 'string' && body.customer_name.trim()
        ? body.customer_name.trim().slice(0, ORDER_LIMITS.MAX_CUSTOMER_NAME_LENGTH)
        : '현장 손님';
    const formattedPhone =
      typeof body.phone === 'string' ? formatPhoneNumber(body.phone) : '';
    const phone = isValidPhoneNumber(formattedPhone)
      ? formattedPhone
      : '010-0000-0000';
    const paymentMethod: PaymentMethod =
      body.payment_method === 'transfer' ||
      body.payment_method === 'cash' ||
      body.payment_method === 'coupon'
        ? body.payment_method
        : 'cash';
    const clientRequestId =
      typeof body.client_request_id === 'string' &&
      body.client_request_id.trim().length > 0
        ? body.client_request_id.trim().slice(0, 128)
        : null;
    const rawItems = Array.isArray(body.items) ? body.items : [];

    if (
      rawItems.length === 0 ||
      rawItems.length > ORDER_LIMITS.MAX_ITEMS_PER_ORDER
    ) {
      return NextResponse.json(
        { ok: false, error: '주문할 메뉴를 선택해 주세요.' },
        { status: 400 }
      );
    }

    const sanitizedItems = [];
    for (const item of rawItems) {
      const menuId = typeof item.menu_id === 'string' ? item.menu_id.trim() : '';
      const qty = Number(item.quantity);
      if (!isValidUuid(menuId)) {
        return NextResponse.json(
          { ok: false, error: '유효하지 않은 메뉴가 포함되어 있습니다.' },
          { status: 400 }
        );
      }
      if (
        !Number.isInteger(qty) ||
        qty < 1 ||
        qty > ORDER_LIMITS.MAX_QUANTITY_PER_ITEM
      ) {
        return NextResponse.json(
          {
            ok: false,
            error: `품목당 수량은 1~${ORDER_LIMITS.MAX_QUANTITY_PER_ITEM}개까지만 가능합니다.`,
          },
          { status: 400 }
        );
      }
      const temp: TempOption =
        item.temp_option === 'HOT' ||
        item.temp_option === 'ICE' ||
        item.temp_option === 'NONE'
          ? item.temp_option
          : 'ICE';
      sanitizedItems.push({ menu_id: menuId, temp_option: temp, quantity: qty });
    }

    const { data: rpcData, error: rpcError } = await supabaseAdmin.rpc(
      'create_order_atomic',
      {
        p_customer_name: customerName,
        p_phone: phone,
        p_payment_method: paymentMethod,
        p_order_source: 'pos',
        p_items: sanitizedItems,
        p_client_request_id: clientRequestId,
      }
    );

    if (rpcError) {
      const msg = rpcError.message || '';
      if (msg.includes('SOLD_OUT:')) {
        const name = msg.split('SOLD_OUT:')[1]?.trim() || '선택한 메뉴';
        return NextResponse.json(
          { ok: false, error: `방금 '${name}' 메뉴가 품절되었습니다.` },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { ok: false, error: '카운터 주문 생성 중 오류가 발생했습니다.' },
        { status: 400 }
      );
    }

    const createdId = (rpcData as { id?: string } | null)?.id;
    if (!createdId) {
      return NextResponse.json(
        { ok: false, error: '주문 생성 결과를 확인할 수 없습니다.' },
        { status: 500 }
      );
    }

    const { data: orderRow, error: fetchError } = await supabaseAdmin
      .from('orders')
      .select('*, order_items(*)')
      .eq('id', createdId)
      .single();

    if (fetchError || !orderRow) {
      return NextResponse.json(
        { ok: false, error: '생성된 주문을 불러오지 못했습니다.' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      order: mapRowToOrderServer(orderRow as Record<string, unknown>, false),
    });
  } catch (err) {
    console.error('Admin create order error:', err);
    return NextResponse.json(
      { ok: false, error: '카운터 주문 생성 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}
