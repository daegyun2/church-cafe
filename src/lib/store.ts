import {
  DEFAULT_CAFE_SETTINGS,
  DEFAULT_CATEGORIES,
  INITIAL_SAMPLE_MENUS,
  LOCKED_BANK_ACCOUNT,
} from '@/lib/config';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import {
  CafeSettings,
  CategoryItem,
  CreateMenuInput,
  CreateOrderInput,
  MenuItem,
  Order,
  OrderItem,
  OrderStatus,
  PublicQueueOrder,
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

function writeSettingsCache(settings: CafeSettings): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEYS.SETTINGS_CACHE, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

/**
 * 직전에 Supabase에서 받아 캐싱해 둔 카페 설정을 동기적으로 즉시 읽어옵니다.
 * 초기 렌더링 시 기본값('선교카페' 등)이 잠깐 보였다가 DB 값으로 바뀌는 깜빡임을 방지합니다.
 */
export function getCachedCafeSettings(): CafeSettings {
  if (typeof window === 'undefined') return DEFAULT_CAFE_SETTINGS;
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SETTINGS_CACHE);
    if (!raw) return DEFAULT_CAFE_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<CafeSettings>;
    return {
      ...DEFAULT_CAFE_SETTINGS,
      ...parsed,
      cafe_name:
        typeof parsed.cafe_name === 'string' && parsed.cafe_name.trim()
          ? parsed.cafe_name.trim()
          : DEFAULT_CAFE_SETTINGS.cafe_name,
      bank_name: LOCKED_BANK_ACCOUNT.bankName,
      account_number: LOCKED_BANK_ACCOUNT.accountNumber,
      account_holder: LOCKED_BANK_ACCOUNT.accountHolder,
      categories:
        Array.isArray(parsed.categories) && parsed.categories.length > 0
          ? parsed.categories
          : DEFAULT_CATEGORIES,
    };
  } catch {
    return DEFAULT_CAFE_SETTINGS;
  }
}

const BROADCAST_CHANNEL_NAME = 'church_cafe_realtime_channel';

function getTodaySampleOrders(): Order[] {
  const now = new Date();
  const tenMinsAgo = new Date(now.getTime() - 10 * 60 * 1000).toISOString();
  const fiveMinsAgo = new Date(now.getTime() - 5 * 60 * 1000).toISOString();
  const twoMinsAgo = new Date(now.getTime() - 2 * 60 * 1000).toISOString();

  return [
    {
      id: 'sample-order-1',
      order_number: 101,
      customer_name: '김은혜',
      phone: '010-4821-1004',
      payment_method: 'transfer',
      status: 'completed',
      order_source: 'qr',
      total_amount: 6500,
      created_at: tenMinsAgo,
      completed_at: fiveMinsAgo,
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
      order_number: 102,
      customer_name: '박성민',
      phone: '010-7730-2580',
      payment_method: 'transfer',
      status: 'preparing',
      order_source: 'qr',
      total_amount: 5000,
      created_at: fiveMinsAgo,
      completed_at: null,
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
          menu_id: 'menu-9',
          menu_name: '복숭아 아이스티',
          temp_option: 'ICE',
          quantity: 1,
          unit_price: 2000,
          subtotal: 2000,
        },
      ],
    },
    {
      id: 'sample-order-3',
      order_number: 103,
      customer_name: '이정숙 권사',
      phone: '010-1904-8821',
      payment_method: 'cash',
      status: 'preparing',
      order_source: 'pos',
      total_amount: 5000,
      created_at: twoMinsAgo,
      completed_at: null,
      items: [
        {
          id: 'sample-item-5',
          order_id: 'sample-order-3',
          menu_id: 'menu-10',
          menu_name: '유자차',
          temp_option: 'HOT',
          quantity: 2,
          unit_price: 2500,
          subtotal: 5000,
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
// 로컬 스토리지 헬퍼 (Supabase 미설정 시 자동 폴백)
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
    if (parsed.cafe_name === '은혜 선교카페') {
      parsed.cafe_name = DEFAULT_CAFE_SETTINGS.cafe_name;
    }
    if (parsed.account_holder === '은혜교회선교카페') {
      parsed.account_holder = DEFAULT_CAFE_SETTINGS.account_holder;
    }
    return {
      ...DEFAULT_CAFE_SETTINGS,
      ...parsed,
      // 계좌 정보는 localStorage나 DB 값과 무관하게 항상 보안 고정 계좌만 반환
      bank_name: LOCKED_BANK_ACCOUNT.bankName,
      account_number: LOCKED_BANK_ACCOUNT.accountNumber,
      account_holder: LOCKED_BANK_ACCOUNT.accountHolder,
      categories:
        Array.isArray(parsed.categories) && parsed.categories.length > 0
          ? parsed.categories
          : DEFAULT_CATEGORIES,
    };
  } catch {
    return DEFAULT_CAFE_SETTINGS;
  }
}

function saveLocalSettings(settings: CafeSettings) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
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
    localStorage.setItem(STORAGE_KEYS.ORDER_SEQ, '103');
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

// ============================================================================
// 통합 카페 설정 API (카페명, 은행명, 계좌번호, 예금주, 정산 4자리 PIN)
// ============================================================================

export async function fetchCafeSettings(): Promise<CafeSettings> {
  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase
      .from('cafe_settings')
      .select('*')
      .eq('id', 'default')
      .single();

    if (error || !data) {
      return getLocalSettings();
    }

    let resolvedCafeName =
      (data.cafe_name as string) || DEFAULT_CAFE_SETTINGS.cafe_name;
    let resolvedAccountHolder =
      (data.account_holder as string) || DEFAULT_CAFE_SETTINGS.account_holder;

    if (
      resolvedCafeName === '은혜 선교카페' ||
      resolvedAccountHolder === '은혜교회선교카페'
    ) {
      if (resolvedCafeName === '은혜 선교카페') {
        resolvedCafeName = DEFAULT_CAFE_SETTINGS.cafe_name;
      }
      if (resolvedAccountHolder === '은혜교회선교카페') {
        resolvedAccountHolder = DEFAULT_CAFE_SETTINGS.account_holder;
      }
      await supabase
        .from('cafe_settings')
        .update({
          cafe_name: resolvedCafeName,
          account_holder: resolvedAccountHolder,
          updated_at: new Date().toISOString(),
        })
        .eq('id', 'default');
    }

    const rawCats = data.categories as CategoryItem[] | undefined;
    const resolvedSettings: CafeSettings = {
      cafe_name: resolvedCafeName,
      // DB(cafe_settings)가 외부에서 변조되더라도 입금 계좌는 코드에 잠긴 보안 계좌만 사용
      bank_name: LOCKED_BANK_ACCOUNT.bankName,
      account_number: LOCKED_BANK_ACCOUNT.accountNumber,
      account_holder: LOCKED_BANK_ACCOUNT.accountHolder,
      admin_pin: (data.admin_pin as string) || DEFAULT_CAFE_SETTINGS.admin_pin,
      categories:
        Array.isArray(rawCats) && rawCats.length > 0
          ? rawCats
          : DEFAULT_CATEGORIES,
      is_qr_order_enabled:
        typeof data.is_qr_order_enabled === 'boolean'
          ? data.is_qr_order_enabled
          : true,
      qr_pause_message:
        (data.qr_pause_message as string) ||
        DEFAULT_CAFE_SETTINGS.qr_pause_message,
      allow_transfer:
        typeof data.allow_transfer === 'boolean' ? data.allow_transfer : true,
      allow_cash: typeof data.allow_cash === 'boolean' ? data.allow_cash : true,
      allow_coupon:
        typeof data.allow_coupon === 'boolean' ? data.allow_coupon : true,
    };
    writeSettingsCache(resolvedSettings);
    return resolvedSettings;
  }
  const local = getLocalSettings();
  writeSettingsCache(local);
  return local;
}

export async function updateCafeSettings(
  settings: CafeSettings
): Promise<CafeSettings> {
  const validCategories =
    Array.isArray(settings.categories) && settings.categories.length > 0
      ? settings.categories
      : DEFAULT_CATEGORIES;

  const sanitized: CafeSettings = {
    cafe_name: settings.cafe_name.trim() || DEFAULT_CAFE_SETTINGS.cafe_name,
    bank_name: LOCKED_BANK_ACCOUNT.bankName,
    account_number: LOCKED_BANK_ACCOUNT.accountNumber,
    account_holder: LOCKED_BANK_ACCOUNT.accountHolder,
    admin_pin:
      settings.admin_pin.replace(/\D/g, '').slice(0, 4) ||
      DEFAULT_CAFE_SETTINGS.admin_pin,
    categories: validCategories,
    is_qr_order_enabled: settings.is_qr_order_enabled ?? true,
    qr_pause_message:
      settings.qr_pause_message?.trim() ||
      DEFAULT_CAFE_SETTINGS.qr_pause_message,
    allow_transfer: settings.allow_transfer ?? true,
    allow_cash: settings.allow_cash ?? true,
    allow_coupon: settings.allow_coupon ?? true,
  };

  if (isSupabaseConfigured && supabase) {
    const { error } = await supabase.from('cafe_settings').upsert({
      id: 'default',
      ...sanitized,
      updated_at: new Date().toISOString(),
    });
    if (error) {
      // 기존 Supabase 테이블에 allow_coupon 컬럼이 아직 없는 경우 제외하고 재시도
      const { allow_coupon: _omitted, ...legacyPayload } = sanitized;
      void _omitted;
      const { error: retryError } = await supabase.from('cafe_settings').upsert({
        id: 'default',
        ...legacyPayload,
        updated_at: new Date().toISOString(),
      });
      if (retryError) throw retryError;
    }
    writeSettingsCache(sanitized);
    saveLocalSettings(sanitized);
    return sanitized;
  }

  writeSettingsCache(sanitized);
  saveLocalSettings(sanitized);
  return sanitized;
}

// ============================================================================
// 통합 메뉴 & 주문 API (Supabase + Local Fallback)
// ============================================================================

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

export async function toggleMenuSoldOut(menuId: string, isSoldOut: boolean): Promise<void> {
  if (isSupabaseConfigured && supabase) {
    const { error } = await supabase
      .from('menus')
      .update({ is_sold_out: isSoldOut, updated_at: new Date().toISOString() })
      .eq('id', menuId);
    if (error) throw error;
    return;
  }

  const menus = getLocalMenus().map((m) =>
    m.id === menuId ? { ...m, is_sold_out: isSoldOut } : m
  );
  saveLocalMenus(menus);
}

export async function createMenu(input: CreateMenuInput): Promise<MenuItem> {
  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase
      .from('menus')
      .insert({
        name: input.name,
        category: input.category,
        price: input.price,
        has_temp_option: input.has_temp_option,
        default_temp: input.default_temp,
        is_new: input.is_new,
        is_visible: input.is_visible ?? true,
        is_sold_out: input.is_sold_out ?? false,
        sort_order: 999,
      })
      .select('*')
      .single();

    if (error) throw error;
    return data as MenuItem;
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
  if (isSupabaseConfigured && supabase) {
    const { error } = await supabase
      .from('menus')
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq('id', menuId);
    if (error) throw error;
    return;
  }

  const menus = getLocalMenus().map((m) => (m.id === menuId ? { ...m, ...updates } : m));
  saveLocalMenus(menus);
}

export async function deleteMenu(menuId: string): Promise<void> {
  if (isSupabaseConfigured && supabase) {
    const { error } = await supabase.from('menus').delete().eq('id', menuId);
    if (error) throw error;
    return;
  }

  const menus = getLocalMenus().filter((m) => m.id !== menuId);
  saveLocalMenus(menus);
}

export async function reorderMenus(orderedMenuIds: string[]): Promise<void> {
  if (isSupabaseConfigured && supabase) {
    await Promise.all(
      orderedMenuIds.map((id, idx) =>
        supabase!
          .from('menus')
          .update({
            sort_order: (idx + 1) * 10,
            updated_at: new Date().toISOString(),
          })
          .eq('id', id)
      )
    );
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

const COUPON_PHONE_SUFFIX = '|coupon';

function mapRowToOrder(row: Record<string, unknown>): Order {
  const rawPhone = (row.phone as string) || (row.phone_last4 as string) || '';
  const hasCouponTag = rawPhone.endsWith(COUPON_PHONE_SUFFIX);
  const cleanPhone = hasCouponTag
    ? rawPhone.slice(0, -COUPON_PHONE_SUFFIX.length)
    : rawPhone;
  const resolvedPaymentMethod: Order['payment_method'] = hasCouponTag
    ? 'coupon'
    : (row.payment_method as Order['payment_method']);

  return {
    id: row.id as string,
    order_number: row.order_number as number,
    customer_name: row.customer_name as string,
    phone: cleanPhone,
    payment_method: resolvedPaymentMethod,
    status: row.status as Order['status'],
    order_source: row.order_source as Order['order_source'],
    total_amount: row.total_amount as number,
    created_at: row.created_at as string,
    completed_at: row.completed_at as string | null,
    items: ((row.order_items as OrderItem[]) || []).sort((a, b) =>
      a.menu_name.localeCompare(b.menu_name)
    ),
  };
}

export async function fetchTodayOrders(): Promise<Order[]> {
  const startOfDay = getKstStartOfDay();

  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase
      .from('orders')
      .select('*, order_items(*)')
      .gte('created_at', startOfDay.toISOString())
      .order('created_at', { ascending: true });

    if (error) {
      console.error('Supabase fetchTodayOrders error:', error);
      return getLocalOrders();
    }

    return (data || []).map((row) => mapRowToOrder(row as Record<string, unknown>));
  }

  const orders = getLocalOrders();
  return orders.filter((o) => new Date(o.created_at) >= startOfDay);
}

/**
 * 손님용(/order) 공개 대기열 조회 API
 * - 개인정보 보호: 다른 손님의 이름(customer_name), 휴대폰 번호(phone), 결제수단 등을 일절 조회하지 않음
 * - 트래픽 최소화: 오늘 pending/preparing 상태인 주문의 번호·상태·잔수만 경량 조회
 */
export async function fetchPublicWaitingQueue(): Promise<PublicQueueOrder[]> {
  const startOfDay = getKstStartOfDay();

  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase
      .from('orders')
      .select('id, order_number, status, created_at, order_items(quantity)')
      .gte('created_at', startOfDay.toISOString())
      .in('status', ['pending', 'preparing'])
      .order('order_number', { ascending: true });

    if (error) {
      console.error('Supabase fetchPublicWaitingQueue error:', error);
      return [];
    }

    return (data || []).map((row) => {
      const r = row as {
        id: string;
        order_number: number;
        status: OrderStatus;
        created_at: string;
        order_items?: { quantity: number }[];
      };
      const totalCups = (r.order_items || []).reduce(
        (sum, item) => sum + (item.quantity || 0),
        0
      );
      return {
        id: r.id,
        order_number: r.order_number,
        status: r.status,
        total_cups: totalCups,
        created_at: r.created_at,
      };
    });
  }

  const orders = getLocalOrders();
  return orders
    .filter(
      (o) =>
        new Date(o.created_at) >= startOfDay &&
        (o.status === 'pending' || o.status === 'preparing')
    )
    .sort((a, b) => a.order_number - b.order_number)
    .map((o) => ({
      id: o.id,
      order_number: o.order_number,
      status: o.status,
      total_cups: o.items.reduce((sum, item) => sum + item.quantity, 0),
      created_at: o.created_at,
    }));
}

/**
 * 최근 N일(기본 60일) 동안의 주문 기록을 조회 (저번주·저저번주 일자별 매출/판매량 요약 조회용)
 */
export async function fetchRecentOrders(daysBack = 60): Promise<Order[]> {
  const sinceDate = getKstStartOfDay(daysBack);

  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase
      .from('orders')
      .select('*, order_items(*)')
      .gte('created_at', sinceDate.toISOString())
      .order('created_at', { ascending: true });

    if (error) {
      console.error('Supabase fetchRecentOrders error:', error);
      return getLocalOrders();
    }

    return (data || []).map((row) => mapRowToOrder(row as Record<string, unknown>));
  }

  const orders = getLocalOrders();
  return orders.filter((o) => new Date(o.created_at) >= sinceDate);
}

export async function fetchOrderById(orderId: string): Promise<Order | null> {
  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase
      .from('orders')
      .select('*, order_items(*)')
      .eq('id', orderId)
      .single();

    if (error || !data) return null;
    return mapRowToOrder(data as Record<string, unknown>);
  }

  const orders = getLocalOrders();
  return orders.find((o) => o.id === orderId) || null;
}

async function createOrderInternal(input: CreateOrderInput): Promise<Order> {
  const cleanPhone = input.phone
    .trim()
    .replace(new RegExp(`\\${COUPON_PHONE_SUFFIX}$`), '');

  // 카운터 직접 접수(pos)는 즉시 제조 중(preparing)으로, 모바일 QR 주문(qr)은 신규 접수(pending)로 시작
  const initialStatus: OrderStatus =
    input.order_source === 'pos' ? 'preparing' : 'pending';

  if (isSupabaseConfigured && supabase) {
    const requestId = input.client_request_id?.trim() || null;

    // 1차 시도: DB 트랜잭션 RPC (원자적 생성 + 매일 #1번 초기화 + 서버 측 가격/품절 검증 + Idempotency)
    const rpcPayload = {
      p_customer_name: input.customer_name.trim(),
      p_phone: cleanPhone,
      p_payment_method: input.payment_method,
      p_order_source: input.order_source,
      p_client_request_id: requestId,
      p_items: input.items.map((item) => ({
        menu_id: item.menu_id,
        menu_name: item.menu_name,
        temp_option: item.temp_option,
        quantity: item.quantity,
        unit_price: item.unit_price,
      })),
    };

    const { data: rpcData, error: rpcError } = await supabase.rpc(
      'create_order_atomic',
      rpcPayload
    );

    if (!rpcError && rpcData && (rpcData as { id?: string }).id) {
      const createdId = (rpcData as { id: string }).id;
      const fetched = await fetchOrderById(createdId);
      if (fetched) return fetched;
    }

    // RPC 내부에서 품절/주문마감 등 비즈니스 에러가 발생했다면 즉시 사용자에게 안내
    if (rpcError) {
      const msg = rpcError.message || '';
      if (msg.includes('SOLD_OUT:')) {
        const soldOutName = msg.split('SOLD_OUT:')[1]?.trim() || '선택한 메뉴';
        throw new Error(
          `방금 '${soldOutName}' 메뉴가 품절되었습니다. 메뉴판을 확인해 주세요.`
        );
      }
      if (msg.includes('QR_ORDER_PAUSED:')) {
        throw new Error(
          '현재 모바일 주문이 마감되었습니다. 잠시 후 다시 이용해 주세요.'
        );
      }
      if (msg.includes('EMPTY_ITEMS:')) {
        throw new Error('주문할 메뉴가 비어 있습니다.');
      }

      // RPC가 아직 배포되지 않았거나(42883/PGRST202), 쿠폰 CHECK 제약이 옛 스키마인 경우에만 안전한 폴백 실행
      const isRpcMissingOrLegacyConstraint =
        rpcError.code === '42883' ||
        rpcError.code === 'PGRST202' ||
        msg.includes('create_order_atomic') ||
        (input.payment_method === 'coupon' &&
          msg.includes('orders_payment_method_check'));

      if (!isRpcMissingOrLegacyConstraint) {
        throw rpcError;
      }
    }

    // 2차 폴백 경로 (SQL RPC 미배포 환경 호환): DB 기준 메뉴 가격/품절 재검증 + 일일 #1 순번 + 실패 시 수동 롤백
    const dbMenus = await fetchMenus();
    const menuById = new Map(dbMenus.map((m) => [m.id, m]));
    const verifiedItems = input.items.map((item) => {
      if (item.menu_id && menuById.has(item.menu_id)) {
        const dbMenu = menuById.get(item.menu_id)!;
        if (dbMenu.is_sold_out || !dbMenu.is_visible) {
          throw new Error(
            `방금 '${dbMenu.name}' 메뉴가 품절되었습니다. 메뉴판을 확인해 주세요.`
          );
        }
        return {
          ...item,
          menu_name: dbMenu.name,
          unit_price: dbMenu.price,
        };
      }
      return item;
    });

    const verifiedTotalAmount = verifiedItems.reduce(
      (sum, item) => sum + item.unit_price * item.quantity,
      0
    );

    // KST 오늘 기준 마지막 주문번호 + 1 계산 (매일 #1번부터 시작)
    const startOfDay = getKstStartOfDay();
    const { data: latestToday } = await supabase
      .from('orders')
      .select('order_number')
      .gte('created_at', startOfDay.toISOString())
      .order('order_number', { ascending: false })
      .limit(1);

    const nextDailyOrderNumber =
      latestToday && latestToday.length > 0
        ? (latestToday[0].order_number as number) + 1
        : 1;

    let { data: orderData, error: orderError } = await supabase
      .from('orders')
      .insert({
        order_number: nextDailyOrderNumber,
        customer_name: input.customer_name.trim(),
        phone: cleanPhone,
        payment_method: input.payment_method,
        status: initialStatus,
        order_source: input.order_source,
        total_amount: verifiedTotalAmount,
      })
      .select('*')
      .single();

    // 기존 Supabase DB에 orders_payment_method_check ('transfer','cash') 제약이 남아있는 경우 자동 호환 처리
    if (orderError && input.payment_method === 'coupon') {
      const retryRes = await supabase
        .from('orders')
        .insert({
          order_number: nextDailyOrderNumber,
          customer_name: input.customer_name.trim(),
          phone: `${cleanPhone}${COUPON_PHONE_SUFFIX}`,
          payment_method: 'cash',
          status: initialStatus,
          order_source: input.order_source,
          total_amount: verifiedTotalAmount,
        })
        .select('*')
        .single();
      orderData = retryRes.data;
      orderError = retryRes.error;
    }

    if (orderError || !orderData) throw orderError;

    const itemsPayload = verifiedItems.map((item) => ({
      order_id: orderData.id,
      menu_id: item.menu_id,
      menu_name: item.menu_name,
      temp_option: item.temp_option,
      quantity: item.quantity,
      unit_price: item.unit_price,
      subtotal: item.unit_price * item.quantity,
    }));

    const { data: insertedItems, error: itemsError } = await supabase
      .from('order_items')
      .insert(itemsPayload)
      .select('*');

    if (itemsError) {
      // 품목 저장 실패 시 유령 주문(빈 주문)이 남지 않도록 즉시 보상 삭제(롤백)
      await supabase.from('orders').delete().eq('id', orderData.id);
      throw itemsError;
    }

    return mapRowToOrder({
      ...(orderData as Record<string, unknown>),
      order_items: insertedItems || [],
    });
  }

  // 로컬 데모 모드: 가격/품절 검증 + 매일 #1번 순번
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
    items: orderItems,
  };

  const orders = getLocalOrders();
  saveLocalOrders([...orders, newOrder]);
  return newOrder;
}

export async function createOrder(input: CreateOrderInput): Promise<Order> {
  const reqId = input.client_request_id?.trim();

  // 동일 client_request_id에 대한 중복 호출(연타/네트워크 재시도) 즉시 차단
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
        // 메모리 누수 방지: 5분 후 캐시 정리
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
  const completedAt = status === 'completed' ? new Date().toISOString() : null;

  if (isSupabaseConfigured && supabase) {
    const { error } = await supabase
      .from('orders')
      .update({
        status,
        completed_at: completedAt,
      })
      .eq('id', orderId);
    if (error) throw error;
    return;
  }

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
  const newTotalAmount = updates.items.reduce(
    (sum, item) => sum + item.unit_price * item.quantity,
    0
  );

  if (isSupabaseConfigured && supabase) {
    const { error: delError } = await supabase
      .from('order_items')
      .delete()
      .eq('order_id', orderId);
    if (delError) throw delError;

    const newItemsPayload = updates.items.map((item) => ({
      order_id: orderId,
      menu_id: item.menu_id,
      menu_name: item.menu_name,
      temp_option: item.temp_option,
      quantity: item.quantity,
      unit_price: item.unit_price,
      subtotal: item.unit_price * item.quantity,
    }));

    const { error: insError } = await supabase.from('order_items').insert(newItemsPayload);
    if (insError) throw insError;

    const cleanPhone = (updates.phone || '')
      .trim()
      .replace(new RegExp(`\\${COUPON_PHONE_SUFFIX}$`), '');

    const orderPatch: Record<string, unknown> = {
      payment_method: updates.payment_method,
      total_amount: newTotalAmount,
    };
    if (updates.customer_name) orderPatch.customer_name = updates.customer_name;
    if (cleanPhone) orderPatch.phone = cleanPhone;

    const { error: updError } = await supabase
      .from('orders')
      .update(orderPatch)
      .eq('id', orderId);

    if (updError && updates.payment_method === 'coupon') {
      const fallbackPatch: Record<string, unknown> = {
        payment_method: 'cash',
        total_amount: newTotalAmount,
        phone: `${cleanPhone || '010-0000-0000'}${COUPON_PHONE_SUFFIX}`,
      };
      if (updates.customer_name) {
        fallbackPatch.customer_name = updates.customer_name;
      }
      const { error: retryUpdError } = await supabase
        .from('orders')
        .update(fallbackPatch)
        .eq('id', orderId);
      if (retryUpdError) throw retryUpdError;
      return;
    }

    if (updError) throw updError;
    return;
  }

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
  mode: 'completed_cancelled' | 'all' = 'completed_cancelled'
): Promise<number> {
  const startOfDay = getKstStartOfDay();

  if (isSupabaseConfigured && supabase) {
    if (mode === 'all') {
      // 오늘(당일) 들어온 주문만 초기화하여 지난주·지지난주 과거 정산 기록은 안전하게 보존
      const { data, error } = await supabase
        .from('orders')
        .delete()
        .gte('created_at', startOfDay.toISOString())
        .select('id');
      if (error) throw error;
      return (data || []).length;
    } else {
      const { data, error } = await supabase
        .from('orders')
        .delete()
        .gte('created_at', startOfDay.toISOString())
        .in('status', ['completed', 'cancelled'])
        .select('id');
      if (error) throw error;
      return (data || []).length;
    }
  }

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
    let channel = client.channel(
      `cafe-realtime-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    );

    for (const table of targetTables) {
      channel = channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table },
        () => scheduleNotify(table)
      );
    }

    channel.subscribe();

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      client.removeChannel(channel);
    };
  }

  if (typeof window === 'undefined') return () => {};

  const handleLocal = () => scheduleNotify(undefined);
  const handleStorage = (e: StorageEvent) => {
    if (
      e.key === STORAGE_KEYS.SETTINGS ||
      e.key === STORAGE_KEYS.MENUS ||
      e.key === STORAGE_KEYS.ORDERS ||
      e.key === null
    ) {
      scheduleNotify(undefined);
    }
  };

  window.addEventListener('cafe-local-update', handleLocal);
  window.addEventListener('storage', handleStorage);

  let bc: BroadcastChannel | null = null;
  try {
    bc = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    bc.onmessage = () => scheduleNotify(undefined);
  } catch {
    // Ignore
  }

  return () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    window.removeEventListener('cafe-local-update', handleLocal);
    window.removeEventListener('storage', handleStorage);
    if (bc) bc.close();
  };
}
