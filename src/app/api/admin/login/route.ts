import { NextRequest, NextResponse } from 'next/server';
import {
  checkLoginLockout,
  createAdminSessionToken,
  recordLoginFailure,
  resetLoginFailures,
  setAdminSessionCookie,
  verifyAdminPinServer,
} from '@/lib/adminAuth';
import { hashClientIp, isSameOriginRequest } from '@/lib/security';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { ok: false, error: '유효하지 않은 요청 출처입니다.' },
      { status: 403 }
    );
  }

  try {
    const ipHash = hashClientIp(request);
    const lockout = await checkLoginLockout(ipHash);

    if (lockout.locked) {
      const mins = Math.floor(lockout.retryAfterSec / 60);
      const secs = lockout.retryAfterSec % 60;
      const waitLabel = mins > 0 ? `${mins}분 ${secs}초` : `${secs}초`;
      return NextResponse.json(
        {
          ok: false,
          locked: true,
          retryAfterSec: lockout.retryAfterSec,
          error: `비밀번호를 5회 연속 틀려 잠시 잠겼습니다. ${waitLabel} 후 다시 시도해 주세요.`,
        },
        { status: 429 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as { pin?: string };
    const pin = typeof body.pin === 'string' ? body.pin.trim() : '';

    const check = await verifyAdminPinServer(pin);
    if (!check.valid) {
      await new Promise((resolve) => setTimeout(resolve, 450));
      const failure = await recordLoginFailure(ipHash);

      if (failure.locked) {
        return NextResponse.json(
          {
            ok: false,
            locked: true,
            remainingAttempts: 0,
            retryAfterSec: failure.retryAfterSec,
            error:
              '비밀번호를 5회 연속 틀려 5분간 입력이 제한됩니다. 잠시 후 다시 시도해 주세요.',
          },
          { status: 429 }
        );
      }

      return NextResponse.json(
        {
          ok: false,
          locked: false,
          remainingAttempts: failure.remainingAttempts,
          error: `비밀번호가 일치하지 않습니다. (남은 시도: ${failure.remainingAttempts}회)`,
        },
        { status: 401 }
      );
    }

    const token = createAdminSessionToken();
    if (!token) {
      return NextResponse.json(
        {
          ok: false,
          error:
            '서버 세션 비밀키(ADMIN_SESSION_SECRET)가 설정되지 않았습니다. 환경변수를 확인해 주세요.',
        },
        { status: 503 }
      );
    }

    await resetLoginFailures(ipHash);
    const response = NextResponse.json({ ok: true });
    setAdminSessionCookie(response, token);
    return response;
  } catch (err) {
    console.error('Admin login error:', err);
    return NextResponse.json(
      { ok: false, error: '로그인 처리 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}
