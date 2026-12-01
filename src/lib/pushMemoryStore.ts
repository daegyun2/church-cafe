export interface PushSubscriptionPayload {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

// 로컬 데모 모드 또는 push_subscriptions 테이블 미생성 환경에서도 동작하는 메모리 백업 스토어
const globalPushStore = globalThis as unknown as {
  __churchCafePushSubs?: Map<string, PushSubscriptionPayload[]>;
};

export function getMemoryPushStore(): Map<string, PushSubscriptionPayload[]> {
  if (!globalPushStore.__churchCafePushSubs) {
    globalPushStore.__churchCafePushSubs = new Map();
  }
  return globalPushStore.__churchCafePushSubs;
}

