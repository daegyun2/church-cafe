export interface PushSubscriptionPayload {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

const MAX_STORED_ORDERS = 500;
const MAX_SUBS_PER_ORDER = 5;

// 로컬 데모 모드 또는 push_subscriptions 테이블 미생성 환경에서도 동작하는 상한 제한 메모리 스토어
const globalPushStore = globalThis as unknown as {
  __churchCafePushSubs?: Map<string, PushSubscriptionPayload[]>;
};

export function getMemoryPushStore(): Map<string, PushSubscriptionPayload[]> {
  if (!globalPushStore.__churchCafePushSubs) {
    globalPushStore.__churchCafePushSubs = new Map();
  }
  return globalPushStore.__churchCafePushSubs;
}

export function upsertMemoryPushSubscription(
  orderId: string,
  sub: PushSubscriptionPayload
): void {
  const store = getMemoryPushStore();
  if (store.size >= MAX_STORED_ORDERS && !store.has(orderId)) {
    const oldestKey = store.keys().next().value;
    if (oldestKey) store.delete(oldestKey);
  }
  const existing = store.get(orderId) || [];
  const deduped = existing.filter((s) => s.endpoint !== sub.endpoint);
  deduped.push(sub);
  store.set(orderId, deduped.slice(-MAX_SUBS_PER_ORDER));
}
