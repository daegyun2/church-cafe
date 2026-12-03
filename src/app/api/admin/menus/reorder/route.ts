import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { isValidUuid } from '@/lib/security';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

export const dynamic = 'force-dynamic';

/**
 * 관리자 전용 메뉴 정렬 순서 변경 API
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
    const body = (await request.json().catch(() => ({}))) as {
      orderedMenuIds?: string[];
    };

    const ids = Array.isArray(body.orderedMenuIds)
      ? body.orderedMenuIds.filter(
          (id): id is string => typeof id === 'string' && isValidUuid(id)
        )
      : [];

    if (ids.length === 0 || ids.length > 200) {
      return NextResponse.json(
        { ok: false, error: '정렬할 메뉴 목록이 올바르지 않습니다.' },
        { status: 400 }
      );
    }

    const nowIso = new Date().toISOString();
    await Promise.all(
      ids.map((id, idx) =>
        supabaseAdmin!
          .from('menus')
          .update({
            sort_order: (idx + 1) * 10,
            updated_at: nowIso,
          })
          .eq('id', id)
      )
    );

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('Admin reorder menus error:', err);
    return NextResponse.json(
      { ok: false, error: '메뉴 순서 변경 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}
