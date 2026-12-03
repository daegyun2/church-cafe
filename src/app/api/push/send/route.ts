import { NextRequest, NextResponse } from 'next/server';
import * as webpush from 'web-push';
import { requireAdmin } from '@/lib/adminAuth';
import {
  getMemoryPushStore,
  PushSubscriptionPayload,
} from '@/lib/pushMemoryStore';
import { isAllowedPushEndpoint, isValidUuid } from '@/lib/security';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

export const dynamic = 'force-dynamic';

type StoredSub = PushSubscriptionPayload;

/**
 * 백그라운드 Web Push 발송 API (관리자 전용)
 * - HttpOnly 관리자 세션 쿠키 검증 필수 (비로그인 401 거부)
 * - 요청 body의 임의 문구를 신뢰하지 않고 DB 실제 주문 데이터(order_number, customer_name, status)로만 알림 구성
 */
export async function POST(request: NextRequest) {
  const authError = requireAdmin(request);
  if (authError) return authError;

  try {
    const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || '';
    const privateKey = process.env.VAPID_PRIVATE_KEY || '';
    const subject =
      process.env.VAPID_SUBJECT || 'mailto:cafe@church-mission.local';

    if (!publicKey || !privateKey) {
      return NextResponse.json({
        ok: false,
        skipped: true,
        reason: 'VAPID keys not configured',
      });
    }

    webpush.setVapidDetails(subject, publicKey, privateKey);

    const body = (await request.json().catch(() => ({}))) as {
      orderId?: string;
      status?: string;
    };

    const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
    if (!orderId) {
      return NextResponse.json(
        { ok: false, error: 'Missing orderId' },
        { status: 400 }
      );
    }

    let resolvedOrderNumber: number | null = null;
    let resolvedCustomerName = '';
    let resolvedStatus = typeof body.status === 'string' ? body.status : 'ready';

    // DB가 연결된 운영 환경에서는 반드시 실제 주문 행에서 번호·성함·상태를 조회 (피싱 문구 주입 차단)
    if (supabaseAdmin) {
      if (!isValidUuid(orderId)) {
        return NextResponse.json(
          { ok: false, error: 'Invalid orderId' },
          { status: 400 }
        );
      }

      const { data: orderRow, error: orderError } = await supabaseAdmin
        .from('orders')
        .select('id, order_number, customer_name, status')
        .eq('id', orderId)
        .maybeSingle();

      if (orderError || !orderRow) {
        return NextResponse.json(
          { ok: false, error: 'Order not found' },
          { status: 404 }
        );
      }

      resolvedOrderNumber = Number(orderRow.order_number || 0) || null;
      resolvedCustomerName = String(orderRow.customer_name || '').trim();
      resolvedStatus = String(orderRow.status || resolvedStatus);
    }

    // 1. 구독자 목록 수집 (Supabase service_role + 메모리 폴백 병합 및 화이트리스트 재검증)
    const subMap = new Map<string, StoredSub>();

    const memSubs = getMemoryPushStore().get(orderId) || [];
    for (const s of memSubs) {
      if (isAllowedPushEndpoint(s.endpoint)) {
        subMap.set(s.endpoint, s);
      }
    }

    if (supabaseAdmin) {
      const { data, error } = await supabaseAdmin
        .from('push_subscriptions')
        .select('endpoint, p256dh, auth')
        .eq('order_id', orderId);

      if (!error && Array.isArray(data)) {
        for (const row of data) {
          const r = row as { endpoint: string; p256dh: string; auth: string };
          if (!isAllowedPushEndpoint(r.endpoint)) continue;
          subMap.set(r.endpoint, {
            endpoint: r.endpoint,
            keys: {
              p256dh: r.p256dh,
              auth: r.auth,
            },
          });
        }
      }
    }

    const targets = Array.from(subMap.values());
    if (targets.length === 0) {
      return NextResponse.json({ ok: true, sent: 0 });
    }

    const numLabel = resolvedOrderNumber ? `#${resolvedOrderNumber}` : '';
    const nameLabel = resolvedCustomerName ? `${resolvedCustomerName}님, ` : '';

    const payload =
      resolvedStatus === 'ready'
        ? {
            title: `☕ [주문 ${numLabel}] 음료가 완성되었어요!`,
            body: `${nameLabel}4층 라오카페 픽업대에서 음료를 수령해 주세요.`,
            url: '/order',
            tag: `order-ready-${orderId}`,
          }
        : resolvedStatus === 'preparing'
          ? {
              title: `🔔 [주문 ${numLabel}] 음료 제조를 시작했어요`,
              body: `${nameLabel}정성껏 준비 중입니다. 완성되면 바로 알려드릴게요!`,
              url: '/order',
              tag: `order-prep-${orderId}`,
            }
          : {
              title: `[주문 ${numLabel}] 주문 상태가 변경되었어요`,
              body: `${nameLabel}주문 화면에서 최신 상태를 확인해 주세요.`,
              url: '/order',
              tag: `order-status-${orderId}`,
            };

    let sentCount = 0;
    const staleEndpoints: string[] = [];

    await Promise.all(
      targets.map(async (sub) => {
        try {
          await webpush.sendNotification(sub, JSON.stringify(payload), {
            TTL: 300,
          });
          sentCount += 1;
        } catch (err: unknown) {
          const statusCode = (err as { statusCode?: number })?.statusCode;
          if (statusCode === 404 || statusCode === 410) {
            staleEndpoints.push(sub.endpoint);
          } else {
            console.warn('Web push send failed for endpoint:', statusCode);
          }
        }
      })
    );

    if (staleEndpoints.length > 0 && supabaseAdmin) {
      await supabaseAdmin
        .from('push_subscriptions')
        .delete()
        .in('endpoint', staleEndpoints);
    }

    return NextResponse.json({ ok: true, sent: sentCount });
  } catch (err) {
    console.error('Push send API error:', err);
    return NextResponse.json(
      { ok: false, error: 'Failed to send push notification' },
      { status: 500 }
    );
  }
}
