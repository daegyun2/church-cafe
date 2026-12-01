import { NextRequest, NextResponse } from 'next/server';
import {
  getMemoryPushStore,
  PushSubscriptionPayload,
} from '@/lib/pushMemoryStore';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      orderIds?: string[];
      subscription?: PushSubscriptionPayload;
    };

    const orderIds = Array.isArray(body.orderIds)
      ? body.orderIds.filter((id) => typeof id === 'string' && id.trim().length > 0)
      : [];
    const sub = body.subscription;

    if (
      orderIds.length === 0 ||
      !sub?.endpoint ||
      !sub?.keys?.p256dh ||
      !sub?.keys?.auth
    ) {
      return NextResponse.json(
        { ok: false, error: 'Invalid push subscription payload' },
        { status: 400 }
      );
    }

    // 메모리 스토어에 우선 저장 (로컬 테스트 및 폴백)
    const memStore = getMemoryPushStore();
    for (const orderId of orderIds) {
      const existing = memStore.get(orderId) || [];
      const deduped = existing.filter((s) => s.endpoint !== sub.endpoint);
      deduped.push(sub);
      memStore.set(orderId, deduped);
    }

    // Supabase DB에 저장 (push_subscriptions 테이블이 아직 없는 경우에도 에러 없이 graceful 처리)
    if (isSupabaseConfigured && supabase) {
      const rows = orderIds.map((orderId) => ({
        order_id: orderId,
        endpoint: sub.endpoint,
        p256dh: sub.keys.p256dh,
        auth: sub.keys.auth,
      }));

      const { error } = await supabase
        .from('push_subscriptions')
        .upsert(rows, { onConflict: 'order_id,endpoint' });

      if (error) {
        // 테이블 미생성 등의 경우 로그만 남기고 메모리 폴백으로 성공 응답
        console.warn('push_subscriptions upsert skipped:', error.message);
      }
    }

    return NextResponse.json({ ok: true, count: orderIds.length });
  } catch (err) {
    console.error('Push subscribe error:', err);
    return NextResponse.json(
      { ok: false, error: 'Failed to save push subscription' },
      { status: 500 }
    );
  }
}
