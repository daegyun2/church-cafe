import crypto from 'crypto';
import { NextRequest } from 'next/server';

const ALLOWED_PUSH_EXACT_HOSTS = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  'web.push.apple.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com',
]);

const ALLOWED_PUSH_SUFFIXES = [
  '.push.apple.com',
  '.push.services.mozilla.com',
  '.notify.windows.com',
];

/**
 * 공식 Web Push 엔드포인트 화이트리스트 검증 (임의 서버 아웃바운드 요청/SSRF 방지)
 */
export function isAllowedPushEndpoint(rawUrl: string): boolean {
  if (!rawUrl || rawUrl.length > 2048) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.port && parsed.port !== '443') return false;

    const host = parsed.hostname.toLowerCase();
    if (ALLOWED_PUSH_EXACT_HOSTS.has(host)) return true;
    return ALLOWED_PUSH_SUFFIXES.some(
      (suffix) => host.endsWith(suffix) && host.length > suffix.length
    );
  } catch {
    return false;
  }
}

/**
 * 타이밍 공격 방지 상수 시간 문자열 비교
 */
export function safeEqualString(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * 클라이언트 IP 추출 및 단방향 해시 (원본 IP 미보관)
 */
export function getClientIp(request: NextRequest): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  return 'unknown';
}

export function hashClientIp(request: NextRequest): string {
  const ip = getClientIp(request);
  const salt = process.env.ADMIN_SESSION_SECRET || 'church-cafe-ip-salt';
  return crypto.createHash('sha256').update(`${salt}:${ip}`).digest('hex');
}

/**
 * 상태 변경 요청에 대한 Same-Origin 검사 (SameSite 쿠키와 이중 CSRF 방어)
 */
export function isSameOriginRequest(request: NextRequest): boolean {
  const host = request.headers.get('host');
  if (!host) return true;

  const origin = request.headers.get('origin');
  if (origin) {
    try {
      const originHost = new URL(origin).host;
      return originHost === host;
    } catch {
      return false;
    }
  }

  const referer = request.headers.get('referer');
  if (referer) {
    try {
      const refererHost = new URL(referer).host;
      return refererHost === host;
    } catch {
      return false;
    }
  }

  // 브라우저 fetch가 아닌 직접 non-browser 호출에서 쿠키가 동반되는 경우 허용 여부:
  // 브라우저 CSRF는 Origin 또는 Referer를 항상 포함하므로 둘 다 없으면 통과
  return true;
}

// 손님 주문 API IP당 분당 속도 제한 (인메모리 슬라이딩 윈도우, 최대 엔트리 상한 포함)
const globalRateStore = globalThis as unknown as {
  __churchCafeOrderRate?: Map<string, number[]>;
};

const ORDER_RATE_WINDOW_MS = 60 * 1000;
const ORDER_RATE_MAX_PER_WINDOW = 6;
const MAX_RATE_KEYS = 2000;

export function checkGuestOrderRateLimit(ipHash: string): {
  allowed: boolean;
  retryAfterSec: number;
} {
  if (!globalRateStore.__churchCafeOrderRate) {
    globalRateStore.__churchCafeOrderRate = new Map();
  }
  const map = globalRateStore.__churchCafeOrderRate;
  const now = Date.now();

  // 메모리 상한 보호
  if (map.size > MAX_RATE_KEYS) {
    for (const [key, timestamps] of map.entries()) {
      const valid = timestamps.filter((t) => now - t < ORDER_RATE_WINDOW_MS);
      if (valid.length === 0) {
        map.delete(key);
      } else {
        map.set(key, valid);
      }
    }
    if (map.size > MAX_RATE_KEYS) {
      map.clear();
    }
  }

  const recent = (map.get(ipHash) || []).filter(
    (t) => now - t < ORDER_RATE_WINDOW_MS
  );

  if (recent.length >= ORDER_RATE_MAX_PER_WINDOW) {
    const oldest = recent[0];
    const retryAfterSec = Math.max(
      1,
      Math.ceil((ORDER_RATE_WINDOW_MS - (now - oldest)) / 1000)
    );
    map.set(ipHash, recent);
    return { allowed: false, retryAfterSec };
  }

  recent.push(now);
  map.set(ipHash, recent);
  return { allowed: true, retryAfterSec: 0 };
}

export function isValidUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value.trim()
  );
}
