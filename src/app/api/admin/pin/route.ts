import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin, verifyAdminPinServer } from '@/lib/adminAuth';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const authError = requireAdmin(request);
  if (authError) return authError;

  if (!supabaseAdmin) {
    return NextResponse.json(
      { ok: false, error: '서버 DB 키(SUPABASE_SERVICE_ROLE_KEY)가 설정되지 않았습니다.' },
      { status: 503 }
    );
  }

  try {
    const body = (await request.json().catch(() => ({}))) as {
      currentPin?: string;
      newPin?: string;
    };

    const currentPin = typeof body.currentPin === 'string' ? body.currentPin.trim() : '';
    const newPin = typeof body.newPin === 'string' ? body.newPin.trim() : '';

    if (!/^\d{4}$/.test(newPin)) {
      return NextResponse.json(
        { ok: false, error: '새 비밀번호는 숫자 4자리로 입력해 주세요.' },
        { status: 400 }
      );
    }

    const check = await verifyAdminPinServer(currentPin);
    if (!check.valid) {
      return NextResponse.json(
        { ok: false, error: '현재 비밀번호가 일치하지 않습니다.' },
        { status: 401 }
      );
    }

    const { error } = await supabaseAdmin
      .from('cafe_settings')
      .update({
        admin_pin: newPin,
        updated_at: new Date().toISOString(),
      })
      .eq('id', 'default');

    if (error) {
      throw error;
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('Admin PIN change error:', err);
    return NextResponse.json(
      { ok: false, error: '비밀번호 변경 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}
