import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import {
  DEFAULT_CAFE_SETTINGS,
  DEFAULT_CATEGORIES,
  LOCKED_BANK_ACCOUNT,
} from '@/lib/config';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { CafeSettings, CategoryItem } from '@/types/cafe';

export const dynamic = 'force-dynamic';

/**
 * 관리자 전용 카페 설정 수정 API
 * - admin_pin은 절대 덮어쓰지 않으며(/api/admin/pin 전용), 입금 계좌는 LOCKED_BANK_ACCOUNT 강제 고정
 */
export async function PUT(request: NextRequest) {
  const authError = requireAdmin(request);
  if (authError) return authError;

  if (!supabaseAdmin) {
    return NextResponse.json(
      { ok: false, error: '서버 DB 키(SUPABASE_SERVICE_ROLE_KEY)가 설정되지 않았습니다.' },
      { status: 503 }
    );
  }

  try {
    const body = (await request.json().catch(() => ({}))) as Partial<CafeSettings>;

    const rawCategories = Array.isArray(body.categories) ? body.categories : [];
    const validCategories: CategoryItem[] =
      rawCategories.length > 0
        ? rawCategories
            .filter(
              (c): c is CategoryItem =>
                Boolean(c) &&
                typeof c.id === 'string' &&
                c.id.trim().length > 0 &&
                typeof c.name === 'string' &&
                c.name.trim().length > 0
            )
            .slice(0, 30)
            .map((c) => ({
              id: c.id.trim().slice(0, 40),
              name: c.name.trim().slice(0, 40),
              is_visible: c.is_visible !== false,
            }))
        : DEFAULT_CATEGORIES;

    const cafeName =
      typeof body.cafe_name === 'string' && body.cafe_name.trim()
        ? body.cafe_name.trim().slice(0, 50)
        : DEFAULT_CAFE_SETTINGS.cafe_name;

    const qrPauseMessage =
      typeof body.qr_pause_message === 'string' && body.qr_pause_message.trim()
        ? body.qr_pause_message.trim().slice(0, 200)
        : DEFAULT_CAFE_SETTINGS.qr_pause_message || '';

    const sanitized: CafeSettings = {
      cafe_name: cafeName,
      bank_name: LOCKED_BANK_ACCOUNT.bankName,
      account_number: LOCKED_BANK_ACCOUNT.accountNumber,
      account_holder: LOCKED_BANK_ACCOUNT.accountHolder,
      categories: validCategories.length > 0 ? validCategories : DEFAULT_CATEGORIES,
      is_qr_order_enabled:
        typeof body.is_qr_order_enabled === 'boolean'
          ? body.is_qr_order_enabled
          : true,
      qr_pause_message: qrPauseMessage,
      allow_transfer:
        typeof body.allow_transfer === 'boolean' ? body.allow_transfer : true,
      allow_cash: typeof body.allow_cash === 'boolean' ? body.allow_cash : true,
      allow_coupon:
        typeof body.allow_coupon === 'boolean' ? body.allow_coupon : true,
    };

    const updatedAt = new Date().toISOString();
    const { error } = await supabaseAdmin
      .from('cafe_settings')
      .update({
        ...sanitized,
        updated_at: updatedAt,
      })
      .eq('id', 'default');

    if (error) {
      // 기존 Supabase cafe_settings 테이블에 allow_coupon 컬럼이 아직 없는 경우 제외하고 자동 재시도
      const { allow_coupon: _omitted, ...legacyPayload } = sanitized;
      void _omitted;
      const { error: retryError } = await supabaseAdmin
        .from('cafe_settings')
        .update({
          ...legacyPayload,
          updated_at: updatedAt,
        })
        .eq('id', 'default');

      if (retryError) {
        throw retryError;
      }
    }

    return NextResponse.json({ ok: true, settings: sanitized });
  } catch (err) {
    console.error('Admin update settings error:', err);
    return NextResponse.json(
      { ok: false, error: '설정 저장 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}
