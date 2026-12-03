import { NextRequest, NextResponse } from 'next/server';
import {
  formatPhoneNumber,
  isValidPhoneNumber,
  ORDER_LIMITS,
} from '@/lib/config';
import {
  checkGuestOrderRateLimit,
  hashClientIp,
  isSameOriginRequest,
  isValidUuid,
} from '@/lib/security';
import { mapRowToOrderServer, supabaseAdmin } from '@/lib/supabaseAdmin';
import { PaymentMethod, TempOption } from '@/types/cafe';

export const dynamic = 'force-dynamic';

interface OrderItemInput {
  menu_id?: string | null;
  temp_option?: TempOption;
  quantity?: number;
}

function parseRpcError(message: string): { status: number; message: string } {
  if (message.includes('SOLD_OUT:')) {
    const name = message.split('SOLD_OUT:')[1]?.trim() || '선택한 메뉴';
    return {
      status: 409,
      message: `방금 '${name}' 메뉴가 품절되었습니다. 메뉴판을 확인해 주세요.`,
    };
  }
  if (message.includes('QR_ORDER_PAUSED:')) {
    return {
      status: 403,
      message: '현재 모바일 주문이 마감되었습니다. 잠시 후 다시 이용해 주세요.',
    };
  }
  if (message.includes('INVALID_NAME:')) {
    return {
      status: 400,
      message: `주문자 이름은 1~${ORDER_LIMITS.MAX_CUSTOMER_NAME_LENGTH}자 이내로 입력해 주세요.`,
    };
  }
  if (message.includes('INVALID_PHONE:')) {
    return {
      status: 400,
      message: '휴대폰 번호 전체(예: 010-1234-5678)를 정확히 입력해 주세요.',
    };
  }
  if (message.includes('INVALID_MENU:')) {
    return {
      status: 400,
      message: '유효하지 않은 메뉴가 포함되어 있습니다. 메뉴판을 새로고침해 주세요.',
    };
  }
  if (message.includes('INVALID_QUANTITY:')) {
    return {
      status: 400,
      message: `품목당 수량은 1~${ORDER_LIMITS.MAX_QUANTITY_PER_ITEM}개까지만 주문할 수 있습니다.`,
    };
  }
  if (message.includes('TOO_MANY_ITEMS:')) {
    return {
      status: 400,
      message: `한 번에 최대 ${ORDER_LIMITS.MAX_ITEMS_PER_ORDER}종류까지만 주문할 수 있습니다.`,
    };
  }
  if (message.includes('EMPTY_ITEMS:')) {
    return { status: 400, message: '주문할 메뉴가 비어 있습니다.' };
  }
  return { status: 500, message: '주문 접수 중 오류가 발생했습니다.' };
}

/**
 * 손님 QR 모바일 주문 접수 API
 * - order_source를 무조건 'qr'로 강제 (마감 우회 차단)
 * - IP당 분당 속도 제한 + 이름/연락처/수량/메뉴 존재 검증
 * - 주문 성공 시 본인 조회·푸시 구독용 guest_access_token 함께 반환
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { ok: false, error: '유효하지 않은 요청 출처입니다.' },
      { status: 403 }
    );
  }

  if (!supabaseAdmin) {
    return NextResponse.json(
      {
        ok: false,
        error: '서버 DB 키(SUPABASE_SERVICE_ROLE_KEY)가 설정되지 않았습니다.',
      },
      { status: 503 }
    );
  }

  try {
    const ipHash = hashClientIp(request);
    const rate = checkGuestOrderRateLimit(ipHash);
    if (!rate.allowed) {
      return NextResponse.json(
        {
          ok: false,
          error: `잠시 주문 요청이 너무 많습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
        },
        { status: 429 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      customer_name?: string;
      phone?: string;
      payment_method?: PaymentMethod;
      client_request_id?: string;
      items?: OrderItemInput[];
    };

    const customerName =
      typeof body.customer_name === 'string' ? body.customer_name.trim() : '';
    const phone =
      typeof body.phone === 'string' ? formatPhoneNumber(body.phone) : '';
    const paymentMethod = body.payment_method;
    const clientRequestId =
      typeof body.client_request_id === 'string' &&
      body.client_request_id.trim().length > 0
        ? body.client_request_id.trim().slice(0, 128)
        : null;
    const rawItems = Array.isArray(body.items) ? body.items : [];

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
      rawItems.length === 0 ||
      rawItems.length > ORDER_LIMITS.MAX_ITEMS_PER_ORDER
    ) {
      return NextResponse.json(
        {
          ok: false,
          error: `주문 메뉴는 1~${ORDER_LIMITS.MAX_ITEMS_PER_ORDER}종류까지 가능합니다.`,
        },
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
            error: `품목당 수량은 1~${ORDER_LIMITS.MAX_QUANTITY_PER_ITEM}개까지만 주문할 수 있습니다.`,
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
      sanitizedItems.push({
        menu_id: menuId,
        temp_option: temp,
        quantity: qty,
      });
    }

    // 공개 QR 주문 API는 order_source를 무조건 'qr'로 강제
    const { data: rpcData, error: rpcError } = await supabaseAdmin.rpc(
      'create_order_atomic',
      {
        p_customer_name: customerName,
        p_phone: phone,
        p_payment_method: paymentMethod,
        p_order_source: 'qr',
        p_items: sanitizedItems,
        p_client_request_id: clientRequestId,
      }
    );

    if (rpcError) {
      const parsed = parseRpcError(rpcError.message || '');
      return NextResponse.json(
        { ok: false, error: parsed.message },
        { status: parsed.status }
      );
    }

    const createdId = (rpcData as { id?: string } | null)?.id;
    const guestToken = (rpcData as { guest_access_token?: string } | null)
      ?.guest_access_token;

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

    const order = mapRowToOrderServer(
      orderRow as Record<string, unknown>,
      true
    );
    if (!order.guest_access_token && guestToken) {
      order.guest_access_token = guestToken;
    }

    return NextResponse.json({ ok: true, order });
  } catch (err) {
    console.error('Guest create order API error:', err);
    return NextResponse.json(
      { ok: false, error: '주문 접수 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}
