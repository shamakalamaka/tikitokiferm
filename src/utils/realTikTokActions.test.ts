import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildActionQueueKey,
  classifyTikTokActionOutcome,
  extractTikTokVideoId,
  isRealTikTokVideoUrl,
  normalizePlaywrightCookies,
  shouldDispatchAutonomousRealCycle,
} from './realTikTokActions';

test('isRealTikTokVideoUrl accepts valid TikTok video URLs and rejects local/invalid URLs', () => {
  assert.equal(
    isRealTikTokVideoUrl('https://www.tiktok.com/@tiktok/video/7106594312292453675'),
    true
  );
  assert.equal(
    isRealTikTokVideoUrl('https://www.tiktok.com/@tiktok/photo/7106594312292453675'),
    true
  );
  assert.equal(isRealTikTokVideoUrl('https://vm.tiktok.com/ZMjKx1234/'), true);
  assert.equal(isRealTikTokVideoUrl('https://vt.tiktok.com/ZS8abc123/'), true);
  assert.equal(isRealTikTokVideoUrl('https://www.tiktok.com/t/ZP8N12345/'), true);

  assert.equal(isRealTikTokVideoUrl(''), false);
  assert.equal(isRealTikTokVideoUrl('blob:http://localhost:3000/1234'), false);
  assert.equal(isRealTikTokVideoUrl('https://www.tiktok.com/'), false);
  assert.equal(isRealTikTokVideoUrl('https://youtube.com/watch?v=123'), false);
});

test('extractTikTokVideoId extracts numeric video ID', () => {
  assert.equal(
    extractTikTokVideoId('https://www.tiktok.com/@creator/video/7146572296656456965?lang=en'),
    '7146572296656456965'
  );
  assert.equal(
    extractTikTokVideoId('https://www.tiktok.com/@creator/photo/7146572296656456965'),
    '7146572296656456965'
  );
  assert.equal(extractTikTokVideoId('https://vm.tiktok.com/ZMjKx1234/'), null);
});

test('normalizePlaywrightCookies preserves valid fields and drops empty entries', () => {
  const normalized = normalizePlaywrightCookies([
    {
      name: 'sessionid',
      value: 'abc123456789',
      domain: '.tiktok.com',
      path: '/',
      expires: -1,
      sameSite: 'None',
    },
    {
      name: 'empty_cookie',
      value: '   ',
      domain: '.tiktok.com',
      path: '/',
    },
  ]);

  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].name, 'sessionid');
  assert.equal(normalized[0].expires, undefined);
  assert.equal(normalized[0].sameSite, 'None');
  assert.equal(normalized[0].secure, true);
});

test('classifyTikTokActionOutcome reports SESSION_EXPIRED when login modal appears', () => {
  const res = classifyTikTokActionOutcome({
    action: 'like',
    loginModalVisible: true,
    apiRespondedOk: false,
  });
  assert.equal(res.ok, false);
  assert.equal(res.executedOnTikTok, false);
  assert.equal(res.code, 'SESSION_EXPIRED');
});

test('classifyTikTokActionOutcome reports CAPTCHA_REQUIRED when captcha appears', () => {
  const res = classifyTikTokActionOutcome({
    action: 'bookmark',
    captchaVisible: true,
  });
  assert.equal(res.ok, false);
  assert.equal(res.code, 'CAPTCHA_REQUIRED');
});

test('classifyTikTokActionOutcome reports unavailable TikTok video clearly', () => {
  const res = classifyTikTokActionOutcome({
    action: 'bookmark',
    videoUnavailable: true,
  });
  assert.equal(res.ok, false);
  assert.equal(res.code, 'ACTION_REJECTED');
  assert.match(res.error || '', /недоступно на TikTok/i);
});

test('classifyTikTokActionOutcome keeps alive session on IP/guest login gate instead of SESSION_EXPIRED', () => {
  const res = classifyTikTokActionOutcome({
    action: 'bookmark',
    loginModalVisible: false,
    loginGateWithAliveSession: true,
  });
  assert.equal(res.ok, false);
  assert.equal(res.code, 'ACTION_REJECTED');
  assert.match(res.error || '', /куки профиля живы/i);
});

test('classifyTikTokActionOutcome accepts API confirmation and rejects unconfirmed clicks', () => {
  const okLike = classifyTikTokActionOutcome({
    action: 'like',
    apiStatusCode: 0,
    apiRespondedOk: true,
    buttonFound: true,
  });
  assert.equal(okLike.ok, true);
  assert.equal(okLike.executedOnTikTok, true);

  const okBookmark = classifyTikTokActionOutcome({
    action: 'bookmark',
    domStateConfirmed: true,
    buttonFound: true,
    apiStatusCode: null,
  });
  assert.equal(okBookmark.ok, true);
  assert.equal(okBookmark.message, 'Добавлено в закладки TikTok');

  const shadowDroppedBookmark = classifyTikTokActionOutcome({
    action: 'bookmark',
    apiStatusCode: 0,
    apiRespondedOk: true,
    domStateConfirmed: true,
    persistedConfirmed: false,
  });
  assert.equal(shadowDroppedBookmark.ok, false);
  assert.equal(shadowDroppedBookmark.executedOnTikTok, false);
  assert.equal(shadowDroppedBookmark.code, 'ACTION_REJECTED');

  const shadowDroppedLike = classifyTikTokActionOutcome({
    action: 'like',
    apiStatusCode: 0,
    apiRespondedOk: true,
    domStateConfirmed: true,
    persistedConfirmed: false,
  });
  assert.equal(shadowDroppedLike.ok, false);
  assert.equal(shadowDroppedLike.code, 'ACTION_REJECTED');

  const unconfirmed = classifyTikTokActionOutcome({
    action: 'like',
    buttonFound: true,
    apiRespondedOk: false,
    domStateConfirmed: false,
  });
  assert.equal(unconfirmed.ok, false);
  assert.equal(unconfirmed.code, 'ACTION_REJECTED');
});

test('classifyTikTokActionOutcome validates real video watch playback', () => {
  const okWatch = classifyTikTokActionOutcome({
    action: 'watch',
    watchedSeconds: 4,
    videoPlayed: true,
    buttonFound: true,
  });
  assert.equal(okWatch.ok, true);
  assert.equal(okWatch.executedOnTikTok, true);

  const failedWatch = classifyTikTokActionOutcome({
    action: 'watch',
    watchedSeconds: 0,
    videoPlayed: false,
    buttonFound: false,
  });
  assert.equal(failedWatch.ok, false);
  assert.equal(failedWatch.code, 'ELEMENT_NOT_FOUND');

  const ticketGuard1104 = classifyTikTokActionOutcome({
    action: 'bookmark',
    apiStatusCode: 0,
    apiRespondedOk: true,
    domStateConfirmed: true,
    persistedConfirmed: false,
    ticketGuardResult: '1104',
  });
  assert.equal(ticketGuard1104.ok, false);
  assert.equal(ticketGuard1104.code, 'ACTION_REJECTED');
  assert.match(ticketGuard1104.error || '', /TicketGuard 1104/);

  const shadowComment = classifyTikTokActionOutcome({
    action: 'comment',
    apiStatusCode: 0,
    apiRespondedOk: false,
    commentShadowBlocked: true,
  });
  assert.equal(shadowComment.ok, false);
  assert.equal(shadowComment.code, 'ACTION_REJECTED');
  assert.match(shadowComment.message, /отфильтрован/i);
});

test('buildActionQueueKey and shouldDispatchAutonomousRealCycle respect isolation and queue bounds', () => {
  assert.equal(
    buildActionQueueKey('ps_1', 'bookmark', 'https://www.tiktok.com/@a/video/123'),
    'ps_1::bookmark::https://www.tiktok.com/@a/video/123'
  );

  assert.equal(
    shouldDispatchAutonomousRealCycle({
      authStatus: 'authorized',
      verifiedSession: true,
      sessionVaultId: 'ps_1',
      videoUrl: 'https://www.tiktok.com/@a/video/123',
      isQuickSkip: false,
      isTargetVideo: true,
      isInFlight: false,
      pendingQueueLength: 4,
      maxQueueDepth: 6,
    }),
    true
  );

  // Organic cycles yield when queue already has pending target jobs
  assert.equal(
    shouldDispatchAutonomousRealCycle({
      authStatus: 'authorized',
      verifiedSession: true,
      sessionVaultId: 'ps_1',
      videoUrl: 'https://www.tiktok.com/@a/video/123',
      isQuickSkip: false,
      isTargetVideo: false,
      isInFlight: false,
      pendingQueueLength: 3,
      maxQueueDepth: 6,
    }),
    false
  );

  // Missing vault or already in-flight never dispatches
  assert.equal(
    shouldDispatchAutonomousRealCycle({
      authStatus: 'authorized',
      verifiedSession: true,
      sessionVaultId: undefined,
      videoUrl: 'https://www.tiktok.com/@a/video/123',
      isTargetVideo: true,
      isInFlight: false,
      pendingQueueLength: 0,
    }),
    false
  );
});
