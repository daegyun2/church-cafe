import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { isValidUuid } from '@/lib/security';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { MenuItem } from '@/types/cafe';

export const dynamic = 'force-dynamic';

/**
 * 관리자 전용 메뉴 수정 / 품절 토글 API
 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authError = requireAdmin(request);
  if (authError) return authError;

  if (!supabaseAdmin) {
    return NextResponse.json(
      { ok: false, error: '서버 DB 키(SUPABASE_SERVICE_ROLE_KEY)가 설정되지 않았습니다.' },
      { status: 503 }
    );
  }

  try {
    const { id: menuId } = await context.params;
    if (!isValidUuid(menuId)) {
      return NextResponse.json(
        { ok: false, error: '유효하지 않은 메뉴 ID입니다.' },
        { status: 400 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as Partial<
      Omit<MenuItem, 'id' | 'created_at'>
    >;

    const patch: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (typeof body.name === 'string') {
      const trimmed = body.name.trim().slice(0, 50);
      if (!trimmed) {
        return NextResponse.json(
          { ok: false, error: '메뉴 이름을 입력해 주세요.' },
          { status: 400 }
        );
      }
      patch.name = trimmed;
    }
    if (typeof body.category === 'string' && body.category.trim()) {
      patch.category = body.category.trim().slice(0, 40);
    }
    if (body.price !== undefined) {
      const price = Math.floor(Number(body.price));
      if (!Number.isFinite(price) || price < 0 || price > 500000) {
        return NextResponse.json(
          { ok: false, error: '가격은 0~500,000원 사이로 입력해 주세요.' },
          { status: 400 }
        );
      }
      patch.price = price;
    }
    if (typeof body.has_temp_option === 'boolean') {
      patch.has_temp_option = body.has_temp_option;
    }
    if (
      body.default_temp === 'HOT' ||
      body.default_temp === 'ICE' ||
      body.default_temp === 'NONE'
    ) {
      patch.default_temp = body.default_temp;
    }
    if (typeof body.is_sold_out === 'boolean') {
      patch.is_sold_out = body.is_sold_out;
    }
    if (typeof body.is_new === 'boolean') {
      patch.is_new = body.is_new;
    }
    if (typeof body.is_visible === 'boolean') {
      patch.is_visible = body.is_visible;
    }
    if (body.sort_order !== undefined && Number.isFinite(Number(body.sort_order))) {
      patch.sort_order = Math.floor(Number(body.sort_order));
    }

    const { error } = await supabaseAdmin
      .from('menus')
      .update(patch)
      .eq('id', menuId);

    if (error) {
      throw error;
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('Admin update menu error:', err);
    return NextResponse.json(
      { ok: false, error: '메뉴 수정 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}

/**
 * 관리자 전용 메뉴 삭제 API
 */
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authError = requireAdmin(request);
  if (authError) return authError;

  if (!supabaseAdmin) {
    return NextResponse.json(
      { ok: false, error: '서버 DB 키(SUPABASE_SERVICE_ROLE_KEY)가 설정되지 않았습니다.' },
      { status: 503 }
    );
  }

  try {
    const { id: menuId } = await context.params;
    if (!isValidUuid(menuId)) {
      return NextResponse.json(
        { ok: false, error: '유효하지 않은 메뉴 ID입니다.' },
        { status: 400 }
      );
    }

    const { error } = await supabaseAdmin
      .from('menus')
      .delete()
      .eq('id', menuId);

    if (error) {
      throw error;
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('Admin delete menu error:', err);
    return NextResponse.json(
      { ok: false, error: '메뉴 삭제 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}
