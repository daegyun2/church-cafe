import { NextRequest, NextResponse } from 'next/server';
import {
  PushSubscriptionPayload,
  upsertMemoryPushSubscription,
} from '@/lib/pushMemoryStore';
import {
  isAllowedPushEndpoint,
  isSameOriginRequest,
  isValidUuid,
  safeEqualString,
} from '@/lib/security';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { TrackedOrderRef } from '@/types/cafe';

export const dynamic = 'force-dynamic';

const MAX_ORDER_REFS_PER_SUBSCRIBE = 10;

/**
 * 손님 Web Push 구독 등록 API (소유권 토큰 + 공식 푸시 도메인 화이트리스트 검증)
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { ok: false, error: '유효하지 않은 요청 출처입니다.' },
      { status: 403 }
    );
  }

  try {
    const body = (await request.json().catch(() => ({}))) as {
      orders?: TrackedOrderRef[];
      subscription?: PushSubscriptionPayload;
    };

    const rawRefs = Array.isArray(body.orders) ? body.orders : [];
    const sub = body.subscription;

    if (
      rawRefs.length === 0 ||
      rawRefs.length > MAX_ORDER_REFS_PER_SUBSCRIBE ||
      !sub?.endpoint ||
      !sub?.keys?.p256dh ||
      !sub?.keys?.auth
    ) {
      return NextResponse.json(
        { ok: false, error: 'Invalid push subscription payload' },
        { status: 400 }
      );
    }

    // 공식 Web Push 서비스(FCM, Apple APNs, Mozilla, WNS) 도메인 화이트리스트 검증
    if (!isAllowedPushEndpoint(sub.endpoint)) {
      return NextResponse.json(
        { ok: false, error: 'Unsupported push endpoint domain' },
        { status: 400 }
      );
    }

    if (
      typeof sub.keys.p256dh !== 'string' ||
      typeof sub.keys.auth !== 'string' ||
      sub.keys.p256dh.length > 256 ||
      sub.keys.auth.length > 128
    ) {
      return NextResponse.json(
        { ok: false, error: 'Invalid push subscription keys' },
        { status: 400 }
      );
    }

    const sanitizedSub: PushSubscriptionPayload = {
      endpoint: sub.endpoint.trim(),
      keys: {
        p256dh: sub.keys.p256dh.trim(),
        auth: sub.keys.auth.trim(),
      },
    };

    if (supabaseAdmin) {
      const candidateRefs = rawRefs.filter(
        (r): r is TrackedOrderRef =>
          Boolean(r) &&
          typeof r.orderId === 'string' &&
          typeof r.token === 'string' &&
          isValidUuid(r.orderId) &&
          r.token.trim().length >= 16
      );

      if (candidateRefs.length === 0) {
        return NextResponse.json(
          { ok: false, error: 'Missing valid order ownership token' },
          { status: 403 }
        );
      }

      const tokenById = new Map<string, string>();
      for (const ref of candidateRefs) {
        tokenById.set(ref.orderId.trim(), ref.token.trim());
      }

      const { data: orderRows, error: queryError } = await supabaseAdmin
        .from('orders')
        .select('id, guest_access_token')
        .in('id', Array.from(tokenById.keys()));

      if (queryError) {
        throw queryError;
      }

      const verifiedOrderIds: string[] = [];
      for (const row of orderRows || []) {
        const id = String((row as { id: string }).id);
        const dbToken = String(
          (row as { guest_access_token?: string | null }).guest_access_token || ''
        );
        const reqToken = tokenById.get(id) || '';
        if (dbToken && reqToken && safeEqualString(dbToken, reqToken)) {
          verifiedOrderIds.push(id);
        }
      }

      if (verifiedOrderIds.length === 0) {
        return NextResponse.json(
          { ok: false, error: '주문 소유권 검증에 실패했습니다.' },
          { status: 403 }
        );
      }

      for (const orderId of verifiedOrderIds) {
        upsertMemoryPushSubscription(orderId, sanitizedSub);
      }

      const rows = verifiedOrderIds.map((orderId) => ({
        order_id: orderId,
        endpoint: sanitizedSub.endpoint,
        p256dh: sanitizedSub.keys.p256dh,
        auth: sanitizedSub.keys.auth,
      }));

      const { error } = await supabaseAdmin
        .from('push_subscriptions')
        .upsert(rows, { onConflict: 'order_id,endpoint' });

      if (error) {
        console.warn('push_subscriptions upsert skipped:', error.message);
      }

      return NextResponse.json({ ok: true, count: verifiedOrderIds.length });
    }

    // 로컬 데모 모드 폴백
    const localIds = rawRefs
      .map((r) => (typeof r?.orderId === 'string' ? r.orderId.trim() : ''))
      .filter(Boolean);
    for (const orderId of localIds) {
      upsertMemoryPushSubscription(orderId, sanitizedSub);
    }

    return NextResponse.json({ ok: true, count: localIds.length });
  } catch (err) {
    console.error('Push subscribe error:', err);
    return NextResponse.json(
      { ok: false, error: 'Failed to save push subscription' },
      { status: 500 }
    );
  }
}
