'use client';

import { TrackedOrderRef } from '@/types/cafe';

export type WebPushSupportState =
  | 'supported'
  | 'subscribed'
  | 'denied'
  | 'ios-needs-pwa'
  | 'unsupported';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isIosDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent || '';
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (ua.includes('Mac') && 'ontouchend' in document)
  );
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as unknown as { standalone?: boolean };
  return (
    Boolean(nav.standalone) ||
    window.matchMedia('(display-mode: standalone)').matches
  );
}

export async function getWebPushStatus(): Promise<WebPushSupportState> {
  if (typeof window === 'undefined') return 'unsupported';

  const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || '';
  if (!vapidPublicKey) return 'unsupported';

  if (isIosDevice() && !isStandalonePwa()) {
    return 'ios-needs-pwa';
  }

  if (
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window)
  ) {
    return 'unsupported';
  }

  if (Notification.permission === 'denied') {
    return 'denied';
  }

  try {
    const reg = await navigator.serviceWorker.getRegistration('/sw.js');
    if (reg) {
      const existingSub = await reg.pushManager.getSubscription();
      if (existingSub && Notification.permission === 'granted') {
        return 'subscribed';
      }
    }
  } catch {
    // Ignore
  }

  return 'supported';
}

async function getOrRegisterServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  const existing = await navigator.serviceWorker.getRegistration('/sw.js');
  if (existing) return existing;
  return navigator.serviceWorker.register('/sw.js', { scope: '/' });
}

/**
 * 사용자의 클릭 제스처에서 호출하여 백그라운드 Web Push 권한을 요청하고
 * 현재 내 주문(orderId + guest_access_token 쌍)에 기기 구독 정보를 안전하게 연결합니다.
 */
export async function subscribeOrdersToWebPush(
  orders: TrackedOrderRef[]
): Promise<{ ok: boolean; state: WebPushSupportState; message?: string }> {
  if (typeof window === 'undefined') {
    return { ok: false, state: 'unsupported' };
  }

  const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || '';
  if (!vapidPublicKey) {
    return {
      ok: false,
      state: 'unsupported',
      message: '푸시 알림 키가 아직 설정되지 않았습니다.',
    };
  }

  if (isIosDevice() && !isStandalonePwa()) {
    return {
      ok: false,
      state: 'ios-needs-pwa',
      message:
        '아이폰은 하단 공유(↑) → "홈 화면에 추가"로 앱을 연 뒤 알림을 켤 수 있어요.',
    };
  }

  if (
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window)
  ) {
    return {
      ok: false,
      state: 'unsupported',
      message:
        '현재 브라우저에서는 백그라운드 알림을 지원하지 않습니다. Chrome이나 Safari로 열어보세요.',
    };
  }

  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      return {
        ok: false,
        state: 'denied',
        message: '알림 권한이 거부되었습니다. 브라우저 설정에서 알림을 허용해 주세요.',
      };
    }

    const reg = await getOrRegisterServiceWorker();
    if (!reg) {
      return { ok: false, state: 'unsupported' };
    }
    await navigator.serviceWorker.ready;

    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
    }

    const validRefs = orders.filter((o) => o.orderId && o.token);
    if (validRefs.length > 0) {
      const res = await fetch('/api/push/subscribe', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orders: validRefs,
          subscription: sub.toJSON(),
        }),
      });
      if (!res.ok) {
        return {
          ok: false,
          state: 'supported',
          message: '알림 구독 인증에 실패했습니다. 새로고침 후 다시 시도해 주세요.',
        };
      }
    }

    return { ok: true, state: 'subscribed' };
  } catch (err) {
    console.error('Web Push subscription failed:', err);
    return {
      ok: false,
      state: 'unsupported',
      message: '알림 등록 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.',
    };
  }
}

/**
 * 이미 백그라운드 알림 권한을 허용한 손님이 새 주문을 넣었을 때,
 * 다시 묻지 않고 자동으로 새 주문(orderId + token)을 푸시 구독에 조용히 연결합니다.
 */
export async function syncExistingPushSubscription(
  orders: TrackedOrderRef[]
): Promise<void> {
  const validRefs = orders.filter((o) => o.orderId && o.token);
  if (
    typeof window === 'undefined' ||
    validRefs.length === 0 ||
    !('serviceWorker' in navigator) ||
    !('Notification' in window) ||
    Notification.permission !== 'granted'
  ) {
    return;
  }

  try {
    const reg = await navigator.serviceWorker.getRegistration('/sw.js');
    if (!reg) return;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;

    await fetch('/api/push/subscribe', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orders: validRefs,
        subscription: sub.toJSON(),
      }),
    });
  } catch {
    // Ignore silent sync error
  }
}

/**
 * POS에서 주문 상태를 'ready'(픽업 호출)로 바꿀 때 호출하여
 * 손님 스마트폰으로 백그라운드 푸시 알림을 전송합니다.
 * (서버가 HttpOnly 관리자 세션 쿠키를 검증하고, DB 실제 주문 데이터로 알림 문구를 생성)
 */
export function sendOrderStatusWebPush(params: {
  orderId: string;
  status: string;
}): void {
  if (typeof window === 'undefined') return;
  fetch('/api/push/send', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  }).catch(() => {
    // 푸시 발송 실패가 POS 핵심 동작을 방해하지 않도록 조용히 무시
  });
}
