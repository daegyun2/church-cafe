import { NextRequest, NextResponse } from 'next/server';
import * as webpush from 'web-push';
import {
  getMemoryPushStore,
  PushSubscriptionPayload,
} from '@/lib/pushMemoryStore';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';

export const dynamic = 'force-dynamic';

type StoredSub = PushSubscriptionPayload;

export async function POST(request: NextRequest) {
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

    const body = (await request.json()) as {
      orderId?: string;
      orderNumber?: number;
      customerName?: string;
      status?: string;
    };

    const { orderId, orderNumber, customerName, status } = body;
    if (!orderId) {
      return NextResponse.json(
        { ok: false, error: 'Missing orderId' },
        { status: 400 }
      );
    }

    // 1. 구독자 목록 수집 (Supabase + 메모리 폴백 병합 및 중복 제거)
    const subMap = new Map<string, StoredSub>();

    const memSubs = getMemoryPushStore().get(orderId) || [];
    for (const s of memSubs) {
      subMap.set(s.endpoint, s);
    }

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('push_subscriptions')
        .select('endpoint, p256dh, auth')
        .eq('order_id', orderId);

      if (!error && Array.isArray(data)) {
        for (const row of data) {
          const r = row as { endpoint: string; p256dh: string; auth: string };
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

    const numLabel = orderNumber ? `#${orderNumber}` : '';
    const nameLabel = customerName ? `${customerName}님, ` : '';

    const payload =
      status === 'ready'
        ? {
            title: `☕ [주문 ${numLabel}] 음료가 완성되었어요!`,
            body: `${nameLabel}4층 라오카페 픽업대에서 음료를 수령해 주세요.`,
            url: '/order',
            tag: `order-ready-${orderId}`,
          }
        : status === 'preparing'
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

    // 만료된 구독 자동 정리
    if (staleEndpoints.length > 0 && isSupabaseConfigured && supabase) {
      await supabase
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
