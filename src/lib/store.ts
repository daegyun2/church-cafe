import {
  DEFAULT_CAFE_SETTINGS,
  DEFAULT_CATEGORIES,
  formatPhoneNumber,
  INITIAL_SAMPLE_MENUS,
  isValidPhoneNumber,
  LOCKED_BANK_ACCOUNT,
  maskCustomerName,
} from '@/lib/config';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import {
  CafeSettings,
  CreateMenuInput,
  CreateOrderInput,
  MenuItem,
  Order,
  OrderItem,
  OrderStatus,
  PublicBoardOrder,
  PublicQueueOrder,
  TrackedOrderRef,
} from '@/types/cafe';

export type RealtimeTableName =
  | 'cafe_settings'
  | 'menus'
  | 'orders'
  | 'order_items';

export interface SubscribeRealtimeOptions {
  tables?: RealtimeTableName[];
  debounceMs?: number;
  jitterMs?: number;
}

export class AdminAuthError extends Error {
  constructor(message = '관리자 인증이 만료되었습니다. 다시 로그인해 주세요.') {
    super(message);
    this.name = 'AdminAuthError';
  }
}

/**
 * 어느 기기/서버 시간대(UTC 등)에서도 한국 시간(KST, UTC+9) 기준 오늘 00:00:00을 일관되게 계산
 */
export function getKstStartOfDay(daysBack = 0): Date {
  const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
  const nowKst = new Date(Date.now() + KST_OFFSET_MS);
  const year = nowKst.getUTCFullYear();
  const month = nowKst.getUTCMonth();
  const day = nowKst.getUTCDate() - daysBack;
  const kstMidnightUtcMs = Date.UTC(year, month, day, 0, 0, 0, 0) - KST_OFFSET_MS;
  return new Date(kstMidnightUtcMs);
}

// 메모리 내 중복 주문 방지 맵 (동일 client_request_id 연타 차단)
const inFlightOrderRequests = new Map<string, Promise<Order>>();
const recentCreatedOrders = new Map<string, Order>();

const STORAGE_KEYS = {
  SETTINGS: 'church_cafe_settings_v1',
  SETTINGS_CACHE: 'church_cafe_settings_cache_v1',
  MENUS: 'church_cafe_menus_v2',
  ORDERS: 'church_cafe_orders_v2',
  ORDER_SEQ: 'church_cafe_order_seq_v2',
};

const BROADCAST_CHANNEL_NAME = 'church_cafe_realtime_channel';

function sanitizePublicSettings(raw: Partial<CafeSettings> | null | undefined): CafeSettings {
  return {
    cafe_name:
      typeof raw?.cafe_name === 'string' && raw.cafe_name.trim()
        ? raw.cafe_name.trim()
        : DEFAULT_CAFE_SETTINGS.cafe_name,
    bank_name: LOCKED_BANK_ACCOUNT.bankName,
    account_number: LOCKED_BANK_ACCOUNT.accountNumber,
    account_holder: LOCKED_BANK_ACCOUNT.accountHolder,
    categories:
      Array.isArray(raw?.categories) && raw.categories.length > 0
        ? raw.categories
        : DEFAULT_CATEGORIES,
    is_qr_order_enabled:
      typeof raw?.is_qr_order_enabled === 'boolean'
        ? raw.is_qr_order_enabled
        : true,
    qr_pause_message:
      typeof raw?.qr_pause_message === 'string' && raw.qr_pause_message.trim()
        ? raw.qr_pause_message
        : DEFAULT_CAFE_SETTINGS.qr_pause_message,
    allow_transfer:
      typeof raw?.allow_transfer === 'boolean' ? raw.allow_transfer : true,
    allow_cash: typeof raw?.allow_cash === 'boolean' ? raw.allow_cash : true,
    allow_coupon:
      typeof raw?.allow_coupon === 'boolean' ? raw.allow_coupon : true,
  };
}

function writeSettingsCache(settings: CafeSettings): void {
  if (typeof window === 'undefined') return;
  try {
    // admin_pin 등 민감 필드가 절대 캐시에 남지 않도록 화이트리스트 필드만 저장
    const clean = sanitizePublicSettings(settings);
    localStorage.setItem(STORAGE_KEYS.SETTINGS_CACHE, JSON.stringify(clean));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

/**
 * 직전에 서버에서 받아 캐싱해 둔 공개 카페 설정을 동기적으로 즉시 읽어옵니다.
 * (admin_pin은 절대 저장·반환하지 않으며, 과거 구버전 캐시에 남아있던 admin_pin도 즉시 제거)
 */
export function getCachedCafeSettings(): CafeSettings {
  if (typeof window === 'undefined') return DEFAULT_CAFE_SETTINGS;
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SETTINGS_CACHE);
    if (!raw) return DEFAULT_CAFE_SETTINGS;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const clean = sanitizePublicSettings(parsed as Partial<CafeSettings>);
    if ('admin_pin' in parsed) {
      localStorage.setItem(STORAGE_KEYS.SETTINGS_CACHE, JSON.stringify(clean));
    }
    return clean;
  } catch {
    return DEFAULT_CAFE_SETTINGS;
  }
}

function getTodaySampleOrders(): Order[] {
  const now = new Date();
  const tenMinsAgo = new Date(now.getTime() - 10 * 60 * 1000).toISOString();
  const fiveMinsAgo = new Date(now.getTime() - 5 * 60 * 1000).toISOString();
  const twoMinsAgo = new Date(now.getTime() - 2 * 60 * 1000).toISOString();

  return [
    {
      id: 'sample-order-1',
      order_number: 1,
      customer_name: '김은혜',
      phone: '010-4821-1004',
      payment_method: 'transfer',
      status: 'completed',
      order_source: 'qr',
      total_amount: 6500,
      created_at: tenMinsAgo,
      completed_at: fiveMinsAgo,
      guest_access_token: 'demo-token-1',
      items: [
        {
          id: 'sample-item-1',
          order_id: 'sample-order-1',
          menu_id: 'menu-1',
          menu_name: '아메리카노',
          temp_option: 'ICE',
          quantity: 2,
          unit_price: 2000,
          subtotal: 4000,
        },
        {
          id: 'sample-item-2',
          order_id: 'sample-order-1',
          menu_id: 'menu-3',
          menu_name: '카페라떼',
          temp_option: 'HOT',
          quantity: 1,
          unit_price: 2500,
          subtotal: 2500,
        },
      ],
    },
    {
      id: 'sample-order-2',
      order_number: 2,
      customer_name: '박믿음',
      phone: '010-1234-7777',
      payment_method: 'cash',
      status: 'preparing',
      order_source: 'pos',
      total_amount: 4500,
      created_at: fiveMinsAgo,
      completed_at: null,
      guest_access_token: 'demo-token-2',
      items: [
        {
          id: 'sample-item-3',
          order_id: 'sample-order-2',
          menu_id: 'menu-4',
          menu_name: '바닐라라떼',
          temp_option: 'ICE',
          quantity: 1,
          unit_price: 3000,
          subtotal: 3000,
        },
        {
          id: 'sample-item-4',
          order_id: 'sample-order-2',
          menu_id: 'menu-13',
          menu_name: '수제 쿠키',
          temp_option: 'NONE',
          quantity: 1,
          unit_price: 1500,
          subtotal: 1500,
        },
      ],
    },
    {
      id: 'sample-order-3',
      order_number: 3,
      customer_name: '이사랑',
      phone: '010-9876-2026',
      payment_method: 'transfer',
      status: 'pending',
      order_source: 'qr',
      total_amount: 5500,
      created_at: twoMinsAgo,
      completed_at: null,
      guest_access_token: 'demo-token-3',
      items: [
        {
          id: 'sample-item-5',
          order_id: 'sample-order-3',
          menu_id: 'menu-8',
          menu_name: '딸기라떼',
          temp_option: 'ICE',
          quantity: 1,
          unit_price: 3000,
          subtotal: 3000,
        },
        {
          id: 'sample-item-6',
          order_id: 'sample-order-3',
          menu_id: 'menu-10',
          menu_name: '유자차',
          temp_option: 'HOT',
          quantity: 1,
          unit_price: 2500,
          subtotal: 2500,
        },
      ],
    },
  ];
}

function notifyLocalChange() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('cafe-local-update'));
  try {
    const bc = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    bc.postMessage({ type: 'SYNC', timestamp: Date.now() });
    bc.close();
  } catch {
    // Ignore BroadcastChannel errors on unsupported environments
  }
}

// ============================================================================
// 로컬 스토리지 헬퍼 (Supabase 미설정 로컬 데모 모드 전용 폴백)
// ============================================================================
function getLocalSettings(): CafeSettings {
  if (typeof window === 'undefined') return DEFAULT_CAFE_SETTINGS;
  const raw = localStorage.getItem(STORAGE_KEYS.SETTINGS);
  if (!raw) {
    localStorage.setItem(
      STORAGE_KEYS.SETTINGS,
      JSON.stringify(DEFAULT_CAFE_SETTINGS)
    );
    return DEFAULT_CAFE_SETTINGS;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<CafeSettings>;
    return sanitizePublicSettings(parsed);
  } catch {
    return DEFAULT_CAFE_SETTINGS;
  }
}

function saveLocalSettings(settings: CafeSettings) {
  if (typeof window === 'undefined') return;
  const clean = sanitizePublicSettings(settings);
  localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(clean));
  writeSettingsCache(clean);
  notifyLocalChange();
}

function getLocalMenus(): MenuItem[] {
  if (typeof window === 'undefined') return INITIAL_SAMPLE_MENUS;
  const raw = localStorage.getItem(STORAGE_KEYS.MENUS);
  if (!raw) {
    localStorage.setItem(STORAGE_KEYS.MENUS, JSON.stringify(INITIAL_SAMPLE_MENUS));
    return INITIAL_SAMPLE_MENUS;
  }
  try {
    return JSON.parse(raw) as MenuItem[];
  } catch {
    return INITIAL_SAMPLE_MENUS;
  }
}

function saveLocalMenus(menus: MenuItem[]) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(STORAGE_KEYS.MENUS, JSON.stringify(menus));
  notifyLocalChange();
}

function getLocalOrders(): Order[] {
  if (typeof window === 'undefined') return [];
  const raw = localStorage.getItem(STORAGE_KEYS.ORDERS);
  if (!raw) {
    const initial = getTodaySampleOrders();
    localStorage.setItem(STORAGE_KEYS.ORDERS, JSON.stringify(initial));
    localStorage.setItem(STORAGE_KEYS.ORDER_SEQ, '3');
    return initial;
  }
  try {
    return JSON.parse(raw) as Order[];
  } catch {
    return [];
  }
}

function saveLocalOrders(orders: Order[]) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(STORAGE_KEYS.ORDERS, JSON.stringify(orders));
  notifyLocalChange();
}

function getNextLocalOrderNumber(): number {
  if (typeof window === 'undefined') return 1;
  const startOfDay = getKstStartOfDay();
  const todayOrders = getLocalOrders().filter(
    (o) => new Date(o.created_at) >= startOfDay
  );
  const maxToday = todayOrders.reduce(
    (max, o) => (o.order_number > max ? o.order_number : max),
    0
  );
  const next = maxToday + 1;
  localStorage.setItem(STORAGE_KEYS.ORDER_SEQ, String(next));
  return next;
}

async function fetchJson<T>(
  url: string,
  init?: RequestInit
): Promise<{ status: number; data: T }> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, data };
}

// ============================================================================
// 서버 기반 관리자 인증 API (/api/admin/me, /login, /logout, /pin)
// ============================================================================

export async function checkAdminSession(): Promise<boolean> {
  try {
    const { status, data } = await fetchJson<{
      ok?: boolean;
      authenticated?: boolean;
    }>('/api/admin/me', { method: 'GET' });
    return status === 200 && Boolean(data.authenticated);
  } catch {
    return false;
  }
}

export async function loginAdminWithPin(pin: string): Promise<{
  ok: boolean;
  error?: string;
  locked?: boolean;
  retryAfterSec?: number;
  remainingAttempts?: number;
}> {
  try {
    const { status, data } = await fetchJson<{
      ok?: boolean;
      error?: string;
      locked?: boolean;
      retryAfterSec?: number;
      remainingAttempts?: number;
    }>('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ pin }),
    });
    if (status === 200 && data.ok) {
      return { ok: true };
    }
    return {
      ok: false,
      error: data.error || '비밀번호가 일치하지 않습니다.',
      locked: data.locked,
      retryAfterSec: data.retryAfterSec,
      remainingAttempts: data.remainingAttempts,
    };
  } catch {
    return { ok: false, error: '서버와 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.' };
  }
}

export async function logoutAdmin(): Promise<void> {
  try {
    await fetchJson('/api/admin/logout', { method: 'POST' });
  } catch {
    // Ignore logout network errors
  }
}

export async function changeAdminPin(
  currentPin: string,
  newPin: string
): Promise<{ ok: boolean; error?: string }> {
  const { status, data } = await fetchJson<{ ok?: boolean; error?: string }>(
    '/api/admin/pin',
    {
      method: 'POST',
      body: JSON.stringify({ currentPin, newPin }),
    }
  );

  if (status === 401 && data.error?.includes('관리자 인증')) {
    throw new AdminAuthError(data.error);
  }

  if (status === 200 && data.ok) {
    return { ok: true };
  }
  return {
    ok: false,
    error: data.error || '비밀번호 변경에 실패했습니다.',
  };
}

// ============================================================================
// 공개 카페 설정 & 메뉴 & 공개 대기열 / TV 전광판 API
// ============================================================================

export async function fetchCafeSettings(): Promise<CafeSettings> {
  if (isSupabaseConfigured) {
    try {
      const { status, data } = await fetchJson<{
        ok?: boolean;
        settings?: CafeSettings;
      }>('/api/public/settings', { method: 'GET' });
      if (status === 200 && data.ok && data.settings) {
        const clean = sanitizePublicSettings(data.settings);
        writeSettingsCache(clean);
        return clean;
      }
    } catch (err) {
      console.error('fetchCafeSettings API error:', err);
    }
    return getCachedCafeSettings();
  }
  const local = getLocalSettings();
  writeSettingsCache(local);
  return local;
}

export async function updateCafeSettings(
  settings: CafeSettings
): Promise<CafeSettings> {
  const sanitized = sanitizePublicSettings(settings);

  if (isSupabaseConfigured) {
    const { status, data } = await fetchJson<{
      ok?: boolean;
      settings?: CafeSettings;
      error?: string;
    }>('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(sanitized),
    });

    if (status === 401) {
      throw new AdminAuthError(data.error);
    }
    if (status !== 200 || !data.ok) {
      throw new Error(data.error || '설정 저장 중 오류가 발생했습니다.');
    }

    const saved = sanitizePublicSettings(data.settings || sanitized);
    writeSettingsCache(saved);
    return saved;
  }

  saveLocalSettings(sanitized);
  return sanitized;
}

export async function fetchMenus(): Promise<MenuItem[]> {
  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase
      .from('menus')
      .select('*')
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true });

    if (error) {
      console.error('Supabase fetchMenus error:', error);
      return getLocalMenus();
    }
    return (data || []) as MenuItem[];
  }
  return getLocalMenus().sort((a, b) => a.sort_order - b.sort_order);
}

export async function toggleMenuSoldOut(
  menuId: string,
  isSoldOut: boolean
): Promise<void> {
  if (isSupabaseConfigured) {
    const { status, data } = await fetchJson<{ ok?: boolean; error?: string }>(
      `/api/admin/menus/${encodeURIComponent(menuId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ is_sold_out: isSoldOut }),
      }
    );
    if (status === 401) throw new AdminAuthError(data.error);
    if (status !== 200 || !data.ok) {
      throw new Error(data.error || '품절 상태 변경에 실패했습니다.');
    }
    return;
  }

  const menus = getLocalMenus().map((m) =>
    m.id === menuId ? { ...m, is_sold_out: isSoldOut } : m
  );
  saveLocalMenus(menus);
}

export async function createMenu(input: CreateMenuInput): Promise<MenuItem> {
  if (isSupabaseConfigured) {
    const { status, data } = await fetchJson<{
      ok?: boolean;
      menu?: MenuItem;
      error?: string;
    }>('/api/admin/menus', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    if (status === 401) throw new AdminAuthError(data.error);
    if (status !== 200 || !data.ok || !data.menu) {
      throw new Error(data.error || '메뉴 등록에 실패했습니다.');
    }
    return data.menu;
  }

  const menus = getLocalMenus();
  const maxSort = menus.reduce((max, m) => Math.max(max, m.sort_order), 0);
  const newMenu: MenuItem = {
    id: `menu-${Date.now()}`,
    name: input.name,
    category: input.category,
    price: input.price,
    has_temp_option: input.has_temp_option,
    default_temp: input.default_temp,
    is_sold_out: input.is_sold_out ?? false,
    is_new: input.is_new,
    is_visible: input.is_visible ?? true,
    sort_order: maxSort + 10,
    created_at: new Date().toISOString(),
  };
  saveLocalMenus([...menus, newMenu]);
  return newMenu;
}

export async function updateMenu(
  menuId: string,
  updates: Partial<Omit<MenuItem, 'id' | 'created_at'>>
): Promise<void> {
  if (isSupabaseConfigured) {
    const { status, data } = await fetchJson<{ ok?: boolean; error?: string }>(
      `/api/admin/menus/${encodeURIComponent(menuId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(updates),
      }
    );
    if (status === 401) throw new AdminAuthError(data.error);
    if (status !== 200 || !data.ok) {
      throw new Error(data.error || '메뉴 수정에 실패했습니다.');
    }
    return;
  }

  const menus = getLocalMenus().map((m) =>
    m.id === menuId ? { ...m, ...updates } : m
  );
  saveLocalMenus(menus);
}

export async function deleteMenu(menuId: string): Promise<void> {
  if (isSupabaseConfigured) {
    const { status, data } = await fetchJson<{ ok?: boolean; error?: string }>(
      `/api/admin/menus/${encodeURIComponent(menuId)}`,
      { method: 'DELETE' }
    );
    if (status === 401) throw new AdminAuthError(data.error);
    if (status !== 200 || !data.ok) {
      throw new Error(data.error || '메뉴 삭제에 실패했습니다.');
    }
    return;
  }

  const menus = getLocalMenus().filter((m) => m.id !== menuId);
  saveLocalMenus(menus);
}

export async function reorderMenus(orderedMenuIds: string[]): Promise<void> {
  if (isSupabaseConfigured) {
    const { status, data } = await fetchJson<{ ok?: boolean; error?: string }>(
      '/api/admin/menus/reorder',
      {
        method: 'PUT',
        body: JSON.stringify({ orderedMenuIds }),
      }
    );
    if (status === 401) throw new AdminAuthError(data.error);
    if (status !== 200 || !data.ok) {
      throw new Error(data.error || '메뉴 순서 저장에 실패했습니다.');
    }
    return;
  }

  const orderMap = new Map(
    orderedMenuIds.map((id, idx) => [id, (idx + 1) * 10])
  );
  const localMenus = getLocalMenus();
  const updated = localMenus
    .map((m) =>
      orderMap.has(m.id) ? { ...m, sort_order: orderMap.get(m.id)! } : m
    )
    .sort((a, b) => a.sort_order - b.sort_order);
  saveLocalMenus(updated);
}

/**
 * 손님용(/order) 공개 대기열 조회 API (타인 UUID·성함·연락처 0%)
 */
export async function fetchPublicWaitingQueue(): Promise<PublicQueueOrder[]> {
  if (isSupabaseConfigured) {
    try {
      const { status, data } = await fetchJson<{
        ok?: boolean;
        queue?: PublicQueueOrder[];
      }>('/api/public/queue', { method: 'GET' });
      if (status === 200 && data.ok && Array.isArray(data.queue)) {
        return data.queue;
      }
    } catch (err) {
      console.error('fetchPublicWaitingQueue API error:', err);
    }
    return [];
  }

  const startOfDay = getKstStartOfDay();
  return getLocalOrders()
    .filter(
      (o) =>
        new Date(o.created_at) >= startOfDay &&
        (o.status === 'pending' || o.status === 'preparing')
    )
    .sort((a, b) => a.order_number - b.order_number)
    .map((o) => ({
      order_number: o.order_number,
      status: o.status,
      total_cups: o.items.reduce((sum, item) => sum + item.quantity, 0),
      created_at: o.created_at,
    }));
}

/**
 * TV 전광판(/board) 전용 공개 주문 현황 조회 API
 * - 마스킹된 성함('김*혜')만 노출, 전화번호·결제수단·매출액·UUID 완전 제거
 */
export async function fetchPublicBoardOrders(): Promise<PublicBoardOrder[]> {
  if (isSupabaseConfigured) {
    try {
      const { status, data } = await fetchJson<{
        ok?: boolean;
        orders?: PublicBoardOrder[];
      }>('/api/public/board', { method: 'GET' });
      if (status === 200 && data.ok && Array.isArray(data.orders)) {
        return data.orders;
      }
    } catch (err) {
      console.error('fetchPublicBoardOrders API error:', err);
    }
    return [];
  }

  const startOfDay = getKstStartOfDay();
  return getLocalOrders()
    .filter(
      (o) =>
        new Date(o.created_at) >= startOfDay &&
        (o.status === 'pending' ||
          o.status === 'preparing' ||
          o.status === 'ready')
    )
    .map((o) => ({
      order_number: o.order_number,
      masked_name: maskCustomerName(o.customer_name),
      status: o.status as 'pending' | 'preparing' | 'ready',
      created_at: o.created_at,
      items: o.items.map((item) => ({
        menu_name: item.menu_name,
        temp_option: item.temp_option,
        quantity: item.quantity,
      })),
    }));
}

/**
 * 손님 본인 주문 추적 API (orderId + guest_access_token 검증 필수)
 */
export async function trackGuestOrders(
  refs: TrackedOrderRef[]
): Promise<Order[]> {
  if (refs.length === 0) return [];

  if (isSupabaseConfigured) {
    try {
      const { status, data } = await fetchJson<{
        ok?: boolean;
        orders?: Order[];
      }>('/api/orders/track', {
        method: 'POST',
        body: JSON.stringify({ refs }),
      });
      if (status === 200 && data.ok && Array.isArray(data.orders)) {
        return data.orders;
      }
    } catch (err) {
      console.error('trackGuestOrders API error:', err);
    }
    return [];
  }

  const tokenById = new Map(refs.map((r) => [r.orderId, r.token]));
  return getLocalOrders().filter(
    (o) =>
      tokenById.has(o.id) &&
      (!o.guest_access_token || o.guest_access_token === tokenById.get(o.id))
  );
}

// ============================================================================
// 관리자 전용 주문 조회·상태 변경·수정·초기화 API
// ============================================================================

export async function fetchTodayOrders(): Promise<Order[]> {
  if (isSupabaseConfigured) {
    const { status, data } = await fetchJson<{
      ok?: boolean;
      orders?: Order[];
      error?: string;
    }>('/api/admin/orders?scope=today', { method: 'GET' });

    if (status === 401) throw new AdminAuthError(data.error);
    if (status !== 200 || !data.ok) {
      throw new Error(data.error || '오늘 주문을 불러오지 못했습니다.');
    }
    return data.orders || [];
  }

  const startOfDay = getKstStartOfDay();
  return getLocalOrders().filter((o) => new Date(o.created_at) >= startOfDay);
}

export async function fetchRecentOrders(daysBack = 60): Promise<Order[]> {
  if (isSupabaseConfigured) {
    const { status, data } = await fetchJson<{
      ok?: boolean;
      orders?: Order[];
      error?: string;
    }>(`/api/admin/orders?scope=recent&days=${encodeURIComponent(String(daysBack))}`, {
      method: 'GET',
    });

    if (status === 401) throw new AdminAuthError(data.error);
    if (status !== 200 || !data.ok) {
      throw new Error(data.error || '과거 정산 주문을 불러오지 못했습니다.');
    }
    return data.orders || [];
  }

  const sinceDate = getKstStartOfDay(daysBack);
  return getLocalOrders().filter((o) => new Date(o.created_at) >= sinceDate);
}

async function createOrderInternal(input: CreateOrderInput): Promise<Order> {
  const formattedPhone = formatPhoneNumber(input.phone);
  const cleanPhone = isValidPhoneNumber(formattedPhone)
    ? formattedPhone
    : '010-0000-0000';

  if (isSupabaseConfigured) {
    const endpoint =
      input.order_source === 'pos' ? '/api/admin/orders' : '/api/orders';

    const { status, data } = await fetchJson<{
      ok?: boolean;
      order?: Order;
      error?: string;
    }>(endpoint, {
      method: 'POST',
      body: JSON.stringify({
        customer_name: input.customer_name.trim(),
        phone: cleanPhone,
        payment_method: input.payment_method,
        client_request_id: input.client_request_id?.trim() || undefined,
        items: input.items.map((item) => ({
          menu_id: item.menu_id,
          temp_option: item.temp_option,
          quantity: item.quantity,
        })),
      }),
    });

    if (status === 401 && input.order_source === 'pos') {
      throw new AdminAuthError(data.error);
    }
    if (status !== 200 || !data.ok || !data.order) {
      throw new Error(data.error || '주문 접수 중 오류가 발생했습니다.');
    }
    return data.order;
  }

  // 로컬 데모 모드 폴백
  const initialStatus: OrderStatus =
    input.order_source === 'pos' ? 'preparing' : 'pending';
  const localMenus = getLocalMenus();
  const localMenuMap = new Map(localMenus.map((m) => [m.id, m]));
  const verifiedLocalItems = input.items.map((item) => {
    if (item.menu_id && localMenuMap.has(item.menu_id)) {
      const m = localMenuMap.get(item.menu_id)!;
      if (m.is_sold_out || !m.is_visible) {
        throw new Error(
          `방금 '${m.name}' 메뉴가 품절되었습니다. 메뉴판을 확인해 주세요.`
        );
      }
      return { ...item, menu_name: m.name, unit_price: m.price };
    }
    return item;
  });

  const localTotal = verifiedLocalItems.reduce(
    (sum, item) => sum + item.unit_price * item.quantity,
    0
  );
  const orderId = `order-${Date.now()}`;
  const orderNumber = getNextLocalOrderNumber();
  const guestToken = `demo-${Date.now()}-${Math.random().toString(36).slice(2, 14)}`;
  const orderItems: OrderItem[] = verifiedLocalItems.map((item, idx) => ({
    id: `item-${Date.now()}-${idx}`,
    order_id: orderId,
    menu_id: item.menu_id,
    menu_name: item.menu_name,
    temp_option: item.temp_option,
    quantity: item.quantity,
    unit_price: item.unit_price,
    subtotal: item.unit_price * item.quantity,
  }));

  const newOrder: Order = {
    id: orderId,
    order_number: orderNumber,
    customer_name: input.customer_name.trim(),
    phone: cleanPhone,
    payment_method: input.payment_method,
    status: initialStatus,
    order_source: input.order_source,
    total_amount: localTotal,
    created_at: new Date().toISOString(),
    completed_at: null,
    guest_access_token: guestToken,
    items: orderItems,
  };

  const orders = getLocalOrders();
  saveLocalOrders([...orders, newOrder]);
  return newOrder;
}

export async function createOrder(input: CreateOrderInput): Promise<Order> {
  const reqId = input.client_request_id?.trim();

  if (reqId) {
    const cached = recentCreatedOrders.get(reqId);
    if (cached) return cached;
    const inFlight = inFlightOrderRequests.get(reqId);
    if (inFlight) return inFlight;
  }

  const promise = createOrderInternal(input)
    .then((created) => {
      if (reqId) {
        recentCreatedOrders.set(reqId, created);
        setTimeout(() => recentCreatedOrders.delete(reqId), 5 * 60 * 1000);
      }
      return created;
    })
    .finally(() => {
      if (reqId) {
        inFlightOrderRequests.delete(reqId);
      }
    });

  if (reqId) {
    inFlightOrderRequests.set(reqId, promise);
  }
  return promise;
}

export async function updateOrderStatus(
  orderId: string,
  status: OrderStatus
): Promise<void> {
  if (isSupabaseConfigured) {
    const { status: httpStatus, data } = await fetchJson<{
      ok?: boolean;
      error?: string;
    }>(`/api/admin/orders/${encodeURIComponent(orderId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    if (httpStatus === 401) throw new AdminAuthError(data.error);
    if (httpStatus !== 200 || !data.ok) {
      throw new Error(data.error || '주문 상태 변경에 실패했습니다.');
    }
    return;
  }

  const completedAt = status === 'completed' ? new Date().toISOString() : null;
  const orders = getLocalOrders().map((order) =>
    order.id === orderId
      ? {
          ...order,
          status,
          completed_at: completedAt,
        }
      : order
  );
  saveLocalOrders(orders);
}

export async function updateOrderDetails(
  orderId: string,
  updates: {
    payment_method: Order['payment_method'];
    customer_name?: string;
    phone?: string;
    items: {
      menu_id: string | null;
      menu_name: string;
      temp_option: OrderItem['temp_option'];
      quantity: number;
      unit_price: number;
    }[];
  }
): Promise<void> {
  if (isSupabaseConfigured) {
    const { status, data } = await fetchJson<{ ok?: boolean; error?: string }>(
      `/api/admin/orders/${encodeURIComponent(orderId)}`,
      {
        method: 'PUT',
        body: JSON.stringify(updates),
      }
    );
    if (status === 401) throw new AdminAuthError(data.error);
    if (status !== 200 || !data.ok) {
      throw new Error(data.error || '주문 수정 중 오류가 발생했습니다.');
    }
    return;
  }

  const newTotalAmount = updates.items.reduce(
    (sum, item) => sum + item.unit_price * item.quantity,
    0
  );
  const orders = getLocalOrders().map((order) => {
    if (order.id !== orderId) return order;
    const newItems: OrderItem[] = updates.items.map((item, idx) => ({
      id: `item-${Date.now()}-${idx}`,
      order_id: orderId,
      menu_id: item.menu_id,
      menu_name: item.menu_name,
      temp_option: item.temp_option,
      quantity: item.quantity,
      unit_price: item.unit_price,
      subtotal: item.unit_price * item.quantity,
    }));

    return {
      ...order,
      payment_method: updates.payment_method,
      customer_name: updates.customer_name ?? order.customer_name,
      phone: updates.phone ?? order.phone,
      total_amount: newTotalAmount,
      items: newItems,
    };
  });
  saveLocalOrders(orders);
}

export async function clearOrderRecords(
  mode: 'completed_cancelled' | 'all' = 'completed_cancelled',
  pin: string,
  cutoffAt?: string
): Promise<number> {
  if (isSupabaseConfigured) {
    const { status, data } = await fetchJson<{
      ok?: boolean;
      deletedCount?: number;
      error?: string;
    }>('/api/admin/orders/clear', {
      method: 'POST',
      body: JSON.stringify({
        mode,
        pin,
        cutoffAt: cutoffAt || new Date().toISOString(),
      }),
    });

    if (status === 401 && data.error?.includes('관리자 인증')) {
      throw new AdminAuthError(data.error);
    }
    if (status !== 200 || !data.ok) {
      throw new Error(data.error || '주문 기록 정리 중 오류가 발생했습니다.');
    }
    return data.deletedCount ?? 0;
  }

  const startOfDay = getKstStartOfDay();
  const currentOrders = getLocalOrders();
  if (mode === 'all') {
    const remainingPast = currentOrders.filter(
      (o) => new Date(o.created_at) < startOfDay
    );
    const deletedCount = currentOrders.length - remainingPast.length;
    saveLocalOrders(remainingPast);
    return deletedCount;
  } else {
    const remaining = currentOrders.filter(
      (o) =>
        new Date(o.created_at) < startOfDay ||
        (o.status !== 'completed' && o.status !== 'cancelled')
    );
    const deletedCount = currentOrders.length - remaining.length;
    saveLocalOrders(remaining);
    return deletedCount;
  }
}

// ============================================================================
// 실시간 구독 (개인정보 0% realtime_signals 테이블 기반)
// ============================================================================

export function subscribeCafeRealtime(
  onDataChange: (changedTable?: RealtimeTableName) => void,
  options?: SubscribeRealtimeOptions
): () => void {
  const targetTables: RealtimeTableName[] = options?.tables || [
    'cafe_settings',
    'menus',
    'orders',
    'order_items',
  ];
  const debounceMs = options?.debounceMs ?? 300;
  const jitterMs = options?.jitterMs ?? 0;

  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let lastChangedTable: RealtimeTableName | undefined;

  const scheduleNotify = (table?: RealtimeTableName) => {
    lastChangedTable = table;
    if (debounceMs <= 0 && jitterMs <= 0) {
      onDataChange(table);
      return;
    }
    if (debounceTimer) clearTimeout(debounceTimer);
    const delay =
      debounceMs + (jitterMs > 0 ? Math.floor(Math.random() * jitterMs) : 0);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      onDataChange(lastChangedTable);
    }, delay);
  };

  if (isSupabaseConfigured && supabase) {
    const client = supabase;
    const channel = client
      .channel(
        `cafe-signals-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'realtime_signals' },
        (payload) => {
          const signalId = String(
            (payload.new as { id?: string } | null)?.id || ''
          );
          if (
            signalId === 'orders' &&
            (targetTables.includes('orders') ||
              targetTables.includes('order_items'))
          ) {
            scheduleNotify('orders');
          } else if (signalId === 'menus' && targetTables.includes('menus')) {
            scheduleNotify('menus');
          } else if (
            signalId === 'settings' &&
            targetTables.includes('cafe_settings')
          ) {
            scheduleNotify('cafe_settings');
          }
        }
      )
      .subscribe();

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      client.removeChannel(channel);
    };
  }

  if (typeof window === 'undefined') return () => {};

  const handleCustom = () => scheduleNotify();
  const handleStorage = (e: StorageEvent) => {
    if (
      e.key === STORAGE_KEYS.ORDERS ||
      e.key === STORAGE_KEYS.MENUS ||
      e.key === STORAGE_KEYS.SETTINGS
    ) {
      scheduleNotify();
    }
  };

  window.addEventListener('cafe-local-update', handleCustom);
  window.addEventListener('storage', handleStorage);

  let bc: BroadcastChannel | null = null;
  try {
    bc = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    bc.onmessage = () => scheduleNotify();
  } catch {
    bc = null;
  }

  return () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    window.removeEventListener('cafe-local-update', handleCustom);
    window.removeEventListener('storage', handleStorage);
    if (bc) bc.close();
  };
}
