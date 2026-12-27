import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCheckQrConnectResponse,
  extractTokenFromUrl,
  hasSessionIdInSetCookieHeaders,
  normalizeQrPollStatus,
  resolveTikTokRedirectUrl,
  type QrSessionMutableState,
} from './qrStateLogic';

function makeState(overrides: Partial<QrSessionMutableState> = {}): QrSessionMutableState {
  return {
    qrToken: 'tok_primary_123',
    status: 'new',
    consecutiveErrors: 0,
    lastPollSuccessAt: 1000,
    pollNetworkFailures: 0,
    ...overrides,
  };
}

test('normalizeQrPollStatus handles string and numeric TikTok status codes', () => {
  assert.equal(normalizeQrPollStatus('new'), 'new');
  assert.equal(normalizeQrPollStatus(1), 'new');
  assert.equal(normalizeQrPollStatus('scanned'), 'scanned');
  assert.equal(normalizeQrPollStatus('2'), 'scanned');
  assert.equal(normalizeQrPollStatus('confirmed'), 'confirmed');
  assert.equal(normalizeQrPollStatus(3), 'confirmed');
  assert.equal(normalizeQrPollStatus('expired'), 'expired');
  assert.equal(normalizeQrPollStatus('refuse'), 'refused');
  assert.equal(normalizeQrPollStatus('5'), 'refused');
});

test('applyCheckQrConnectResponse transitions new -> scanned -> confirmed and preserves redirect_url', () => {
  const state = makeState();
  const scanRes = applyCheckQrConnectResponse(
    state,
    { message: 'success', data: { status: 'scanned' } },
    'https://login-eu.www.tiktok.com/passport/web/check_qrconnect/?token=tok_primary_123',
    2000
  );
  assert.equal(scanRes.ignoredForMismatchedToken, false);
  assert.equal(scanRes.transitionedTo, 'scanned');
  assert.equal(state.status, 'scanned');
  assert.equal(state.lastPollSuccessAt, 2000);

  const confRes = applyCheckQrConnectResponse(
    state,
    {
      message: 'success',
      data: {
        status: 'confirmed',
        redirect_url: '/passport/web/login_success/?aid=1459',
        username: 'creator_ok',
      },
    },
    'https://web-sg.tiktok.com/passport/web/check_qrconnect/?token=tok_primary_123',
    3500
  );
  assert.equal(confRes.ignoredForMismatchedToken, false);
  assert.equal(confRes.transitionedTo, 'confirmed');
  assert.equal(state.status, 'confirmed');
  assert.equal(state.confirmedAt, 3500);
  assert.equal(state.redirectUrl, 'https://www.tiktok.com/passport/web/login_success/?aid=1459');
  assert.equal(state.capturedUserHint?.username, 'creator_ok');
});

test('ignores polls for a regenerated second QR token so orphaned QR #1 state is not overwritten', () => {
  const state = makeState({ qrToken: 'tok_primary_123', status: 'scanned' });
  const res = applyCheckQrConnectResponse(
    state,
    { message: 'success', data: { status: 'new' } },
    'https://login-us.www.tiktok.com/passport/web/check_qrconnect/?token=tok_regenerated_999',
    5000
  );
  assert.equal(res.ignoredForMismatchedToken, true);
  assert.equal(state.status, 'scanned');
});

test('extractTokenFromUrl, resolveTikTokRedirectUrl, and hasSessionIdInSetCookieHeaders work cleanly', () => {
  assert.equal(
    extractTokenFromUrl('https://web-sg.tiktok.com/passport/web/check_qrconnect/?aid=1459&token=abc%3D_123'),
    'abc=_123'
  );
  assert.equal(resolveTikTokRedirectUrl('https://www.tiktok.com/?lang=en'), 'https://www.tiktok.com/?lang=en');
  assert.equal(resolveTikTokRedirectUrl('/foryou'), 'https://www.tiktok.com/foryou');
  assert.equal(resolveTikTokRedirectUrl(''), undefined);

  assert.equal(
    hasSessionIdInSetCookieHeaders(['ttwid=123; Path=/', 'sessionid=abcdef1234567890; Domain=.tiktok.com']),
    true
  );
  assert.equal(
    hasSessionIdInSetCookieHeaders(['sessionid=""; Max-Age=0', 'ttwid=xyz']),
    false
  );
});
