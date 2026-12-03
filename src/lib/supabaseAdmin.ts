import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  DEFAULT_CAFE_SETTINGS,
  DEFAULT_CATEGORIES,
  LOCKED_BANK_ACCOUNT,
} from '@/lib/config';
import { CafeSettings, CategoryItem, Order, OrderItem } from '@/types/cafe';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

export const isSupabaseAdminConfigured =
  Boolean(supabaseUrl) &&
  Boolean(serviceRoleKey) &&
  !supabaseUrl.includes('your-project-id') &&
  supabaseUrl.startsWith('http');

export const supabaseAdmin: SupabaseClient | null = isSupabaseAdminConfigured
  ? createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    })
  : null;

export function getKstStartOfDayServer(daysBack = 0): Date {
  const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
  const nowKst = new Date(Date.now() + KST_OFFSET_MS);
  const year = nowKst.getUTCFullYear();
  const month = nowKst.getUTCMonth();
  const day = nowKst.getUTCDate() - daysBack;
  const kstMidnightUtcMs = Date.UTC(year, month, day, 0, 0, 0, 0) - KST_OFFSET_MS;
  return new Date(kstMidnightUtcMs);
}

const COUPON_PHONE_SUFFIX = '|coupon';

export function mapRowToOrderServer(
  row: Record<string, unknown>,
  includeGuestToken = false
): Order {
  const rawPhone = (row.phone as string) || (row.phone_last4 as string) || '';
  const hasCouponTag = rawPhone.endsWith(COUPON_PHONE_SUFFIX);
  const cleanPhone = hasCouponTag
    ? rawPhone.slice(0, -COUPON_PHONE_SUFFIX.length)
    : rawPhone;
  const resolvedPaymentMethod: Order['payment_method'] = hasCouponTag
    ? 'coupon'
    : (row.payment_method as Order['payment_method']);

  const order: Order = {
    id: row.id as string,
    order_number: row.order_number as number,
    customer_name: row.customer_name as string,
    phone: cleanPhone,
    payment_method: resolvedPaymentMethod,
    status: row.status as Order['status'],
    order_source: row.order_source as Order['order_source'],
    total_amount: row.total_amount as number,
    created_at: row.created_at as string,
    completed_at: (row.completed_at as string | null) ?? null,
    items: ((row.order_items as OrderItem[]) || []).sort((a, b) =>
      a.menu_name.localeCompare(b.menu_name)
    ),
  };

  if (includeGuestToken && typeof row.guest_access_token === 'string') {
    order.guest_access_token = row.guest_access_token;
  }

  return order;
}

export async function fetchPublicCafeSettingsServer(): Promise<CafeSettings> {
  if (!supabaseAdmin) {
    return DEFAULT_CAFE_SETTINGS;
  }

  // 서버 측에서 select('*')로 구버전 스키마(예: allow_coupon 컬럼 미존재)와 100% 호환되게 조회한 뒤,
  // 응답 객체에는 화이트리스트 공개 필드만 담아 admin_pin은 절대 반환하지 않음
  const { data, error } = await supabaseAdmin
    .from('cafe_settings')
    .select('*')
    .eq('id', 'default')
    .maybeSingle();

  if (error || !data) {
    if (error) {
      console.error('fetchPublicCafeSettingsServer error:', error.message);
    }
    return DEFAULT_CAFE_SETTINGS;
  }

  const row = data as Record<string, unknown>;
  const rawCats = row.categories as CategoryItem[] | undefined;
  return {
    cafe_name:
      typeof row.cafe_name === 'string' && row.cafe_name.trim()
        ? row.cafe_name.trim()
        : DEFAULT_CAFE_SETTINGS.cafe_name,
    bank_name: LOCKED_BANK_ACCOUNT.bankName,
    account_number: LOCKED_BANK_ACCOUNT.accountNumber,
    account_holder: LOCKED_BANK_ACCOUNT.accountHolder,
    categories:
      Array.isArray(rawCats) && rawCats.length > 0
        ? rawCats
        : DEFAULT_CATEGORIES,
    is_qr_order_enabled:
      typeof row.is_qr_order_enabled === 'boolean'
        ? row.is_qr_order_enabled
        : true,
    qr_pause_message:
      typeof row.qr_pause_message === 'string' && row.qr_pause_message.trim()
        ? row.qr_pause_message
        : DEFAULT_CAFE_SETTINGS.qr_pause_message,
    allow_transfer:
      typeof row.allow_transfer === 'boolean' ? row.allow_transfer : true,
    allow_cash: typeof row.allow_cash === 'boolean' ? row.allow_cash : true,
    allow_coupon:
      typeof row.allow_coupon === 'boolean' ? row.allow_coupon : true,
  };
}
