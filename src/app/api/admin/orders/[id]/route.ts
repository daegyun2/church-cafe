import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import {
  formatPhoneNumber,
  isValidPhoneNumber,
  ORDER_LIMITS,
} from '@/lib/config';
import { isValidUuid } from '@/lib/security';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { PaymentMethod, TempOption } from '@/types/cafe';

export const dynamic = 'force-dynamic';

/**
 * 관리자 전용 주문 내역 원자적 수정 API (update_order_details_atomic RPC 호출)
 */
export async function PUT(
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
      payment_method?: PaymentMethod;
      customer_name?: string;
      phone?: string;
      items?: {
        menu_id?: string | null;
        menu_name?: string;
        temp_option?: TempOption;
        quantity?: number;
        unit_price?: number;
      }[];
    };

    const paymentMethod = body.payment_method;
    const customerName =
      typeof body.customer_name === 'string' ? body.customer_name.trim() : '';
    const phone =
      typeof body.phone === 'string' ? formatPhoneNumber(body.phone) : '';
    const rawItems = Array.isArray(body.items) ? body.items : [];

    if (
      paymentMethod !== 'transfer' &&
      paymentMethod !== 'cash' &&
      paymentMethod !== 'coupon'
    ) {
      return NextResponse.json(
        { ok: false, error: '유효하지 않은 결제 수단입니다.' },
        { status: 400 }
      );
    }

    if (
      customerName.length < 1 ||
      customerName.length > ORDER_LIMITS.MAX_CUSTOMER_NAME_LENGTH
    ) {
      return NextResponse.json(
        {
          ok: false,
          error: `주문자 이름은 1~${ORDER_LIMITS.MAX_CUSTOMER_NAME_LENGTH}자 이내로 입력해 주세요.`,
        },
        { status: 400 }
      );
    }

    if (!isValidPhoneNumber(phone)) {
      return NextResponse.json(
        { ok: false, error: '휴대폰 번호 전체(예: 010-1234-5678)를 정확히 입력해 주세요.' },
        { status: 400 }
      );
    }

    if (
      rawItems.length === 0 ||
      rawItems.length > ORDER_LIMITS.MAX_ITEMS_PER_ORDER
    ) {
      return NextResponse.json(
        { ok: false, error: '최소 1개 이상 최대 20개 이하의 메뉴가 필요합니다.' },
        { status: 400 }
      );
    }

    const sanitizedItems = rawItems.map((item) => ({
      menu_id:
        typeof item.menu_id === 'string' && isValidUuid(item.menu_id)
          ? item.menu_id.trim()
          : null,
      menu_name:
        typeof item.menu_name === 'string'
          ? item.menu_name.trim().slice(0, 50)
          : '메뉴',
      temp_option:
        item.temp_option === 'HOT' ||
        item.temp_option === 'ICE' ||
        item.temp_option === 'NONE'
          ? item.temp_option
          : 'ICE',
      quantity: Number(item.quantity),
      unit_price: Math.max(0, Math.floor(Number(item.unit_price) || 0)),
    }));

    for (const item of sanitizedItems) {
      if (
        !Number.isInteger(item.quantity) ||
        item.quantity < 1 ||
        item.quantity > ORDER_LIMITS.MAX_QUANTITY_PER_ITEM
      ) {
        return NextResponse.json(
          {
            ok: false,
            error: `품목당 수량은 1~${ORDER_LIMITS.MAX_QUANTITY_PER_ITEM}개까지만 가능합니다.`,
          },
          { status: 400 }
        );
      }
    }

    const { data, error } = await supabaseAdmin.rpc(
      'update_order_details_atomic',
      {
        p_order_id: orderId,
        p_payment_method: paymentMethod,
        p_customer_name: customerName,
        p_phone: phone,
        p_items: sanitizedItems,
      }
    );

    if (error) {
      console.error('update_order_details_atomic error:', error.message);
      return NextResponse.json(
        { ok: false, error: '주문 수정 중 오류가 발생했습니다.' },
        { status: 400 }
      );
    }

    return NextResponse.json({ ok: true, result: data });
  } catch (err) {
    console.error('Admin update order details error:', err);
    return NextResponse.json(
      { ok: false, error: '주문 수정 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}
