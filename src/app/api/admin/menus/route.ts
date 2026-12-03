import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { CreateMenuInput, MenuItem, TempOption } from '@/types/cafe';

export const dynamic = 'force-dynamic';

/**
 * 관리자 전용 신규 메뉴 등록 API
 */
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
    const body = (await request.json().catch(() => ({}))) as Partial<CreateMenuInput>;
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 50) : '';
    const category =
      typeof body.category === 'string' ? body.category.trim().slice(0, 40) : '';
    const price = Math.floor(Number(body.price));
    const hasTempOption = Boolean(body.has_temp_option);
    const defaultTemp: TempOption =
      body.default_temp === 'HOT' ||
      body.default_temp === 'ICE' ||
      body.default_temp === 'NONE'
        ? body.default_temp
        : 'ICE';

    if (!name || !category || !Number.isFinite(price) || price < 0 || price > 500000) {
      return NextResponse.json(
        { ok: false, error: '메뉴 이름, 카테고리, 가격(0~500,000원)을 정확히 입력해 주세요.' },
        { status: 400 }
      );
    }

    const { data, error } = await supabaseAdmin
      .from('menus')
      .insert({
        name,
        category,
        price,
        has_temp_option: hasTempOption,
        default_temp: defaultTemp,
        is_new: Boolean(body.is_new),
        is_visible: body.is_visible ?? true,
        is_sold_out: body.is_sold_out ?? false,
        sort_order: 999,
      })
      .select('*')
      .single();

    if (error || !data) {
      throw error || new Error('Insert failed');
    }

    return NextResponse.json({ ok: true, menu: data as MenuItem });
  } catch (err) {
    console.error('Admin create menu error:', err);
    return NextResponse.json(
      { ok: false, error: '메뉴 등록 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}
