import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  generateUniqueFingerprint,
  generateUniqueMobileProfile,
  generateUniqueProxy,
  rotateAccountIdentity,
  applyCustomProxyToAccount,
  applyResolvedProxyToAccount,
  buildRegionFallbackOrder,
} from './fingerprint';
import {
  extractSessionCookieToken,
  normalizeCommentsList,
  parseAccountsFromBuffer,
  parseBulkAccountsText,
  parseCommentsFromBuffer,
  parseProxyPoolText,
  parseProxyString,
} from './excelParser';
import {
  advanceAccountTick,
  completeVideoCycle,
  formatMinutesToHoursText,
  hasVerifiedTikTokSession,
  isAccountWorking,
  normalizePersistedAccount,
  pickNextVideoAssignment,
  pickRepeatTarget,
  pickWatchDurationSec,
  shouldTriggerWithRandomization,
} from './simulationEngine';
import {
  createAccountRecord,
  generateUniqueDailySchedule,
  INITIAL_FARM_SETTINGS,
} from '../data/seedFarm';
import type { OrganicVideo, TargetVideo } from '../types/farm';

const FIXTURE_TARGETS: TargetVideo[] = [
  {
    id: 'tv_test_1',
    url: 'https://www.tiktok.com/@creator/video/123456',
    title: 'Тестовое видео 1',
    authorHandle: '@creator',
    soundTitle: 'Sound 1',
    thumbnailUrl: 'data:image/jpeg;base64,test',
    durationSec: 20,
    stats: { views: 0, likes: 0, comments: 0, shares: 0 },
    engagement: {
      likesEnabled: true,
      likePercent: 100,
      commentsEnabled: true,
      commentPercent: 100,
      randomizationPercent: 0,
      commentsPool: ['Отличное видео!'],
    },
    userComments: [],
  },
];

const FIXTURE_ORGANICS: OrganicVideo[] = [
  {
    id: 'org_test_1',
    title: 'Случайный ролик',
    authorHandle: '@fyp_user',
    soundTitle: 'Sound 2',
    thumbnailUrl: 'data:image/jpeg;base64,test2',
    durationSec: 18,
    baseLikes: 100,
    baseComments: 12,
    userComments: [],
  },
];

test('unique fingerprint and proxy rotation generates distinct IP and canvas hash', () => {
  const ips = new Set<string>();
  const hashes = new Set<string>();
  const account = createAccountRecord(
    {
      username: '@tester_one',
      displayName: 'Tester One',
      preferredModel: 'iPhone 15 Pro',
      initialVideoId: 'tv_test_1',
    },
    ips,
    hashes
  );

  const rotated = rotateAccountIdentity(account, {
    rotateIp: true,
    rotateFingerprint: true,
    switchMobileModel: 'Galaxy S24 Ultra',
    existingIps: ips,
    existingHashes: hashes,
  });

  assert.notEqual(rotated.proxy.ip, account.proxy.ip);
  assert.notEqual(rotated.fingerprint.canvasHash, account.fingerprint.canvasHash);
  assert.equal(rotated.deviceProfile.model, 'Galaxy S24 Ultra');
  assert.equal(rotated.deviceProfile.os, 'Android');
  assert.equal(rotated.videosSinceRotation, 0);
});

test('mobile device profile emulates realistic touch and WebGL properties', () => {
  const profile = generateUniqueMobileProfile('Pixel 9 Pro');
  assert.equal(profile.os, 'Android');
  assert.ok(profile.maxTouchPoints >= 5);
  assert.ok(profile.userAgent.includes('Mobile'));
  const fp = generateUniqueFingerprint(profile);
  assert.ok(fp.canvasHash.startsWith('cv_'));
  assert.ok(fp.advertisingId.length > 20);
  const { proxy } = generateUniqueProxy();
  assert.match(proxy.ip, /^\d+\.\d+\.\d+\.\d+$/);
});

test('Excel (.xlsx) comment and account parsers extract and deduplicate rows', () => {
  const commentRows = [
    ['Комментарии'],
    ['Крутой ролик!'],
    ['Крутой ролик!'],
    ['Где снято?'],
    ['   '],
    ['Супер монтаж'],
  ];
  const sheet = XLSX.utils.aoa_to_sheet(commentRows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, 'Sheet1');
  const arr: Uint8Array = XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' });
  const buffer = new Uint8Array(arr).buffer;

  const parsed = parseCommentsFromBuffer(buffer, 'comments.xlsx');
  assert.deepEqual(parsed, ['Крутой ролик!', 'Где снято?', 'Супер монтаж']);

  const accRows = [
    ['username', 'token', 'proxy'],
    ['@real_user_1', 'session_abc', '95.165.10.22'],
  ];
  const accSheet = XLSX.utils.aoa_to_sheet(accRows);
  const accWb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(accWb, accSheet, 'Accounts');
  const accArr: Uint8Array = XLSX.write(accWb, { bookType: 'xlsx', type: 'buffer' });
  const accParsed = parseAccountsFromBuffer(new Uint8Array(accArr).buffer, 'accounts.xlsx');
  assert.equal(accParsed.length, 1);
  assert.equal(accParsed[0].username, '@real_user_1');
  assert.equal(accParsed[0].proxyIp, '95.165.10.22');
});

test('normalizeCommentsList and parseBulkAccountsText handle multiline batch inputs', () => {
  assert.deepEqual(normalizeCommentsList(['  Привет ', 'Привет', '', 'Огонь']), ['Привет', 'Огонь']);

  const accounts = parseBulkAccountsText('anna_top:pass123:95.165.10.22\nhttps://www.tiktok.com/@dima_vlog');
  assert.equal(accounts.length, 2);
  assert.equal(accounts[0].username, '@anna_top');
  assert.equal(accounts[0].proxyIp, '95.165.10.22');
  assert.equal(accounts[1].username, '@dima_vlog');
});

test('simulation engine respects watch bounds, engagement randomization, and organic mixing', () => {
  const dur = pickWatchDurationSec(10, 20, 0, () => 0.5);
  assert.equal(dur, 15);

  assert.equal(shouldTriggerWithRandomization(100, 0, () => 0.99), true);
  assert.equal(shouldTriggerWithRandomization(0, 0, () => 0.01), false);

  const organicOnlySettings = { ...INITIAL_FARM_SETTINGS, organicMixEnabled: true, organicRatioPercent: 95 };
  const pickedOrganic = pickNextVideoAssignment(
    FIXTURE_TARGETS,
    FIXTURE_ORGANICS,
    organicOnlySettings,
    'tv_test_1',
    () => 0.1
  );
  assert.equal(pickedOrganic.isOrganic, true);

  const targetOnlySettings = { ...INITIAL_FARM_SETTINGS, organicMixEnabled: false };
  const pickedTarget = pickNextVideoAssignment(
    FIXTURE_TARGETS,
    FIXTURE_ORGANICS,
    targetOnlySettings,
    'tv_test_1',
    () => 0.1
  );
  assert.equal(pickedTarget.isOrganic, false);
});

test('advanceAccountTick increments views, triggers likes/comments, and auto-rotates after N videos', () => {
  const ips = new Set<string>();
  const hashes = new Set<string>();
  const account = createAccountRecord(
    {
      username: '@worker_1',
      displayName: 'Worker 1',
      initialVideoId: 'tv_test_1',
      isOrganic: false,
      watchTargetSec: 5,
    },
    ips,
    hashes
  );
  account.watchElapsedSec = 4;
  account.currentRepeatTarget = 1;
  account.rotateEveryVideos = 1;
  account.videosSinceRotation = 0;

  const result = advanceAccountTick(
    account,
    FIXTURE_TARGETS,
    FIXTURE_ORGANICS,
    { ...INITIAL_FARM_SETTINGS, organicMixEnabled: false },
    ips,
    hashes,
    () => 0.2
  );

  assert.equal(result.viewedTargetVideoId, 'tv_test_1');
  assert.equal(result.likedTargetVideoId, 'tv_test_1');
  assert.equal(result.commentedTargetVideo?.videoId, 'tv_test_1');
  assert.equal(result.commentedTargetVideo?.comment.text, 'Отличное видео!');
  assert.equal(result.account.viewsDelivered, 1);
  assert.equal(result.account.likesDelivered, 1);
  assert.equal(result.account.commentsDelivered, 1);
  assert.notEqual(result.account.proxy.ip, account.proxy.ip);
});

test('logged_out accounts stay paused and batch parser detects password presence', () => {
  const ips = new Set<string>();
  const hashes = new Set<string>();
  const loggedOutAcc = createAccountRecord(
    {
      username: '@needs_login',
      displayName: 'Needs Login',
      authStatus: 'logged_out',
      hasPassword: false,
      initialVideoId: 'tv_test_1',
      watchTargetSec: 5,
    },
    ips,
    hashes
  );
  loggedOutAcc.watchElapsedSec = 4;

  assert.equal(loggedOutAcc.status, 'paused');
  assert.equal(loggedOutAcc.isAuthorized, false);

  const tickRes = advanceAccountTick(
    loggedOutAcc,
    FIXTURE_TARGETS,
    FIXTURE_ORGANICS,
    { ...INITIAL_FARM_SETTINGS, organicMixEnabled: false },
    ips,
    hashes
  );
  assert.equal(tickRes.viewedTargetVideoId, undefined);
  assert.equal(tickRes.account.viewsDelivered, 0);

  const parsedBatch = parseBulkAccountsText('@with_pass:Secret123:95.165.10.22\n@without_pass');
  assert.equal(parsedBatch[0].hasPassword, true);
  assert.equal(parsedBatch[0].authLabel, 'Логин + пароль');
  assert.equal(parsedBatch[1].hasPassword, false);
  assert.equal(parsedBatch[1].authLabel, 'Требуется вход');
});

test('per-account daily organic schedules span 1-4 hours, differ per account, and auto-rest/wake', () => {
  const schedA = generateUniqueDailySchedule(() => 0.1, true);
  const schedB = generateUniqueDailySchedule(() => 0.9, true);
  assert.ok(schedA.targetMinutesPerDay >= 60 && schedA.targetMinutesPerDay <= 240);
  assert.ok(schedB.targetMinutesPerDay >= 60 && schedB.targetMinutesPerDay <= 240);
  assert.notEqual(schedA.targetMinutesPerDay, schedB.targetMinutesPerDay);
  assert.equal(formatMinutesToHoursText(135), '2ч 15м');

  const ips = new Set<string>();
  const hashes = new Set<string>();
  const organicAcc = createAccountRecord(
    {
      username: '@human_viewer',
      displayName: 'Human Viewer',
      initialVideoId: 'org_test_1',
      isOrganic: true,
      watchTargetSec: 5,
      dailySchedule: {
        enabled: true,
        targetMinutesPerDay: 120,
        sessionDurationMin: 20,
        sessionRemainingSec: 1,
        watchedSecondsToday: 100,
        cooldownRemainingSec: 0,
      },
    },
    ips,
    hashes
  );
  organicAcc.watchElapsedSec = 4;
  organicAcc.currentRepeatTarget = 1;

  // Session finishes -> transitions into resting with cooldown
  const restingTick = advanceAccountTick(
    organicAcc,
    [],
    FIXTURE_ORGANICS,
    INITIAL_FARM_SETTINGS,
    ips,
    hashes,
    () => 0.5
  );
  assert.equal(restingTick.account.status, 'resting');
  assert.ok(restingTick.account.dailySchedule.cooldownRemainingSec > 0);

  // Cooldown reaches 0 -> wakes up automatically into watching_organic
  const readyToWake = {
    ...restingTick.account,
    dailySchedule: {
      ...restingTick.account.dailySchedule,
      cooldownRemainingSec: 1,
    },
  };
  const wakeTick = advanceAccountTick(
    readyToWake,
    [],
    FIXTURE_ORGANICS,
    INITIAL_FARM_SETTINGS,
    ips,
    hashes,
    () => 0.5
  );
  assert.equal(wakeTick.account.status, 'watching_organic');
  assert.equal(wakeTick.account.dailySchedule.sessionsToday, readyToWake.dailySchedule.sessionsToday + 1);
  assert.ok(wakeTick.account.dailySchedule.sessionRemainingSec >= 60);
});

test('completeVideoCycle rewatches 1-3 times when scheduled, then swipes to next video', () => {
  assert.equal(pickRepeatTarget(false, () => 0.99), 1);
  assert.equal(pickRepeatTarget(true, () => 0.2), 1);
  assert.equal(pickRepeatTarget(true, () => 0.7), 2);
  assert.equal(pickRepeatTarget(true, () => 0.95), 3);

  const ips = new Set<string>();
  const hashes = new Set<string>();
  const orgPool: OrganicVideo[] = [
    ...FIXTURE_ORGANICS,
    {
      id: 'org_test_2',
      title: 'Второй ролик',
      authorHandle: '@fyp_two',
      soundTitle: 'Sound 3',
      thumbnailUrl: 'data:image/jpeg;base64,test3',
      durationSec: 15,
      baseLikes: 200,
      baseComments: 10,
      userComments: [],
    },
  ];

  const acc = createAccountRecord(
    {
      username: '@repeater',
      displayName: 'Repeater',
      initialVideoId: 'org_test_1',
      isOrganic: true,
      watchTargetSec: 5,
    },
    ips,
    hashes
  );
  acc.currentRepeatCount = 1;
  acc.currentRepeatTarget = 3;
  acc.watchElapsedSec = 4;

  // waitForDomVideoEnd=true holds just before watchTargetSec instead of swiping early
  const held = advanceAccountTick(
    acc,
    [],
    orgPool,
    INITIAL_FARM_SETTINGS,
    ips,
    hashes,
    () => 0.5,
    true
  );
  assert.equal(held.account.currentVideoId, 'org_test_1');
  assert.equal(held.account.currentRepeatCount, 1);

  // 1st end -> repeat 2/3 on same video
  const rep2 = completeVideoCycle(acc, [], orgPool, INITIAL_FARM_SETTINGS, ips, hashes, () => 0.5);
  assert.equal(rep2.rewatched, true);
  assert.equal(rep2.account.currentVideoId, 'org_test_1');
  assert.equal(rep2.account.currentRepeatCount, 2);

  // 2nd end -> repeat 3/3 on same video
  const rep3 = completeVideoCycle(rep2.account, [], orgPool, INITIAL_FARM_SETTINGS, ips, hashes, () => 0.5);
  assert.equal(rep3.rewatched, true);
  assert.equal(rep3.account.currentVideoId, 'org_test_1');
  assert.equal(rep3.account.currentRepeatCount, 3);

  // 3rd end -> swipes to next video
  const swiped = completeVideoCycle(rep3.account, [], orgPool, INITIAL_FARM_SETTINGS, ips, hashes, () => 0.5);
  assert.equal(swiped.rewatched, undefined);
  assert.equal(swiped.account.currentVideoId, 'org_test_2');
  assert.equal(swiped.account.currentRepeatCount, 1);
});

test('organic feed likes obey global organicLikePercent, profile override, and no double-like guard', () => {
  const ips = new Set<string>();
  const hashes = new Set<string>();
  const baseAcc = createAccountRecord(
    {
      username: '@org_liker',
      displayName: 'Organic Liker',
      initialVideoId: 'org_test_1',
      isOrganic: true,
      watchTargetSec: 5,
    },
    ips,
    hashes
  );
  baseAcc.currentRepeatTarget = 1;
  baseAcc.likedCurrentVideo = false;

  // Global 100% triggers organic like when profile has no override
  const global100 = completeVideoCycle(
    baseAcc,
    [],
    FIXTURE_ORGANICS,
    { ...INITIAL_FARM_SETTINGS, organicLikePercent: 100 },
    ips,
    hashes,
    () => 0.99
  );
  assert.equal(global100.likedOrganicVideoId, 'org_test_1');
  assert.equal(global100.account.likesDelivered, 1);

  // Global 0% does not trigger organic like
  const global0 = completeVideoCycle(
    baseAcc,
    [],
    FIXTURE_ORGANICS,
    { ...INITIAL_FARM_SETTINGS, organicLikePercent: 0 },
    ips,
    hashes,
    () => 0.01
  );
  assert.equal(global0.likedOrganicVideoId, undefined);
  assert.equal(global0.account.likesDelivered, 0);

  // Profile override 100% overrides global 0%
  const profileOverride100 = completeVideoCycle(
    { ...baseAcc, organicLikePercent: 100 },
    [],
    FIXTURE_ORGANICS,
    { ...INITIAL_FARM_SETTINGS, organicLikePercent: 0 },
    ips,
    hashes,
    () => 0.99
  );
  assert.equal(profileOverride100.likedOrganicVideoId, 'org_test_1');
  assert.equal(profileOverride100.account.likesDelivered, 1);

  // Profile override 0% overrides global 100%
  const profileOverride0 = completeVideoCycle(
    { ...baseAcc, organicLikePercent: 0 },
    [],
    FIXTURE_ORGANICS,
    { ...INITIAL_FARM_SETTINGS, organicLikePercent: 100 },
    ips,
    hashes,
    () => 0.01
  );
  assert.equal(profileOverride0.likedOrganicVideoId, undefined);
  assert.equal(profileOverride0.account.likesDelivered, 0);

  // Already liked manually -> does not double-like on completion
  const alreadyLiked = completeVideoCycle(
    { ...baseAcc, likedCurrentVideo: true, likesDelivered: 1 },
    [],
    FIXTURE_ORGANICS,
    { ...INITIAL_FARM_SETTINGS, organicLikePercent: 100 },
    ips,
    hashes,
    () => 0.1
  );
  assert.equal(alreadyLiked.likedOrganicVideoId, undefined);
  assert.equal(alreadyLiked.account.likesDelivered, 1);
});

test('pickNextVideoAssignment avoids recently watched videos until full pool is exhausted', () => {
  const pool: OrganicVideo[] = [
    ...FIXTURE_ORGANICS,
    {
      id: 'org_test_2',
      title: 'Ролик 2',
      authorHandle: '@u2',
      soundTitle: 'S2',
      thumbnailUrl: 't2',
      durationSec: 12,
      baseLikes: 10,
      baseComments: 1,
      userComments: [],
    },
    {
      id: 'org_test_3',
      title: 'Ролик 3',
      authorHandle: '@u3',
      soundTitle: 'S3',
      thumbnailUrl: 't3',
      durationSec: 12,
      baseLikes: 10,
      baseComments: 1,
      userComments: [],
    },
  ];

  // Current is org_test_1 and recent is org_test_2 -> must pick org_test_3 even with rng=0
  const picked = pickNextVideoAssignment(
    [],
    pool,
    INITIAL_FARM_SETTINGS,
    'org_test_1',
    () => 0,
    ['org_test_2']
  );
  assert.equal(picked.videoId, 'org_test_3');
});

test('completeVideoCycle keeps >12 recent video IDs so feed scrolling does not loop early', () => {
  const ips = new Set<string>();
  const hashes = new Set<string>();
  const largePool: OrganicVideo[] = Array.from({ length: 24 }, (_, i) => ({
    id: `org_pool_${i + 1}`,
    title: `Ролик ${i + 1}`,
    authorHandle: `@u${i + 1}`,
    soundTitle: `S${i + 1}`,
    thumbnailUrl: `t${i + 1}`,
    durationSec: 12,
    baseLikes: 10,
    baseComments: 1,
    userComments: [],
  }));
  const acc = createAccountRecord(
    {
      username: '@scroller',
      displayName: 'Scroller',
      initialVideoId: largePool[14].id,
      isOrganic: true,
      watchTargetSec: 5,
    },
    ips,
    hashes
  );
  acc.currentRepeatTarget = 1;
  acc.isQuickSkipCurrent = false;
  acc.recentVideoIds = largePool.slice(0, 14).map((v) => v.id);

  const res = completeVideoCycle(
    acc,
    [],
    largePool,
    { ...INITIAL_FARM_SETTINGS, quickSkipPercent: 0 },
    ips,
    hashes,
    () => 0
  );

  assert.equal((res.account.recentVideoIds ?? []).length, 15);
  assert.equal(res.account.currentVideoId, 'org_pool_16');
});

test('quickSkipPercent makes configured fraction of videos skip after 1-2s without liking or hanging on DOM video end', () => {
  const ips = new Set<string>();
  const hashes = new Set<string>();
  const acc = createAccountRecord(
    {
      username: '@skipper',
      displayName: 'Skipper',
      initialVideoId: 'org_test_1',
      isOrganic: true,
      watchTargetSec: 15,
    },
    ips,
    hashes
  );
  acc.currentRepeatTarget = 1;
  acc.watchElapsedSec = 0;

  // Global 100% quickSkipPercent -> next assigned video is a 1-2s quick skip
  const nextSkip = completeVideoCycle(
    acc,
    [],
    [
      ...FIXTURE_ORGANICS,
      {
        id: 'org_test_2',
        title: 'Второй',
        authorHandle: '@u2',
        soundTitle: 'S2',
        thumbnailUrl: 't2',
        durationSec: 15,
        baseLikes: 10,
        baseComments: 1,
        userComments: [],
      },
    ],
    { ...INITIAL_FARM_SETTINGS, quickSkipPercent: 100, organicLikePercent: 100 },
    ips,
    hashes,
    () => 0.1
  );
  assert.equal(nextSkip.account.isQuickSkipCurrent, true);
  assert.ok(nextSkip.account.watchTargetSec <= 2);
  assert.equal(nextSkip.account.currentRepeatTarget, 1);

  // Even when waitForDomVideoEnd=true, a quick-skip video swipes at watchTargetSec (1s) instead of waiting for DOM end
  nextSkip.account.watchTargetSec = 1;
  nextSkip.account.watchElapsedSec = 0;
  const skippedTick = advanceAccountTick(
    nextSkip.account,
    [],
    [
      ...FIXTURE_ORGANICS,
      {
        id: 'org_test_2',
        title: 'Второй',
        authorHandle: '@u2',
        soundTitle: 'S2',
        thumbnailUrl: 't2',
        durationSec: 15,
        baseLikes: 10,
        baseComments: 1,
        userComments: [],
      },
    ],
    { ...INITIAL_FARM_SETTINGS, quickSkipPercent: 0, organicLikePercent: 100 },
    ips,
    hashes,
    () => 0.1,
    true
  );
  // A quick-skipped video does NOT like and DOES swipe immediately
  assert.equal(skippedTick.likedOrganicVideoId, undefined);
  assert.equal(skippedTick.account.likesDelivered, nextSkip.account.likesDelivered);
  assert.equal(skippedTick.account.lastActionText, 'Быстро пролистнул (~1 сек)');

  // Per-profile quickSkipPercent=100 overrides global 0%
  const profileSkip = completeVideoCycle(
    { ...acc, quickSkipPercent: 100 },
    [],
    FIXTURE_ORGANICS,
    { ...INITIAL_FARM_SETTINGS, quickSkipPercent: 0 },
    ips,
    hashes,
    () => 0.5
  );
  assert.equal(profileSkip.account.isQuickSkipCurrent, true);
  assert.ok(profileSkip.account.watchTargetSec <= 2);

  // Per-profile quickSkipPercent=0 overrides global 100%
  const profileNoSkip = completeVideoCycle(
    { ...acc, quickSkipPercent: 0 },
    [],
    FIXTURE_ORGANICS,
    { ...INITIAL_FARM_SETTINGS, quickSkipPercent: 100 },
    ips,
    hashes,
    () => 0.5
  );
  assert.equal(profileNoSkip.account.isQuickSkipCurrent, false);
  assert.ok(profileNoSkip.account.watchTargetSec >= 3);
});
test('extractSessionCookieToken and parseBulkAccountsText handle cookies, JSON exports, Netscape, and emails honestly', () => {
  assert.equal(
    extractSessionCookieToken('sessionid=abc1234567890xyz; tt_csrf_token=foo\r\n'),
    'sessionid=abc1234567890xyz; tt_csrf_token=foo'
  );
  assert.equal(
    extractSessionCookieToken('Cookie: sessionid_ss=ss_tok_987654321; sid_tt=sid_111'),
    'sessionid=ss_tok_987654321; sessionid_ss=ss_tok_987654321; sid_tt=sid_111'
  );
  assert.equal(
    extractSessionCookieToken(
      JSON.stringify([
        { name: 'ttwid', value: 'tw_123' },
        { name: 'sessionid', value: 'json_sess_1234567890' },
        { name: 'unrelated', value: 'ignore' },
      ])
    ),
    'ttwid=tw_123; sessionid=json_sess_1234567890'
  );
  assert.equal(
    extractSessionCookieToken(
      '.tiktok.com\tTRUE\t/\tTRUE\t1800000000\tsessionid\tnetscape_sess_123456'
    ),
    'sessionid=netscape_sess_123456'
  );
  assert.equal(
    extractSessionCookieToken('deadbeef1234567890abcdef12345678'),
    'sessionid=deadbeef1234567890abcdef12345678'
  );
  assert.equal(extractSessionCookieToken('shortpass'), undefined);

  const parsed = parseBulkAccountsText(
    'random@gmail.com:randompass123\n@real_handle:sessionid=tok_1234567890:95.165.10.22'
  );
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].username, 'random@gmail.com');
  assert.equal(parsed[0].hasPassword, true);
  assert.equal(parsed[0].sessionCookie, undefined);
  assert.equal(parsed[1].username, '@real_handle');
  assert.equal(parsed[1].sessionCookie, 'sessionid=tok_1234567890');
  assert.equal(parsed[1].hasPassword, false);
  assert.equal(parsed[1].proxyIp, '95.165.10.22');
});

test('isAccountWorking returns true only when authorized, verified, and actively running', () => {
  assert.equal(isAccountWorking({ authStatus: 'authorized', status: 'watching_organic' }), true);
  assert.equal(isAccountWorking({ authStatus: 'authorized', status: 'watching_target' }), true);
  assert.equal(isAccountWorking({ authStatus: 'authorized', verifiedSession: false, status: 'watching_organic' }), false);
  assert.equal(isAccountWorking({ authStatus: 'authorized', hasPassword: true, status: 'watching_organic' }), false);
  assert.equal(isAccountWorking({ authStatus: 'authorized', status: 'paused' }), false);
  assert.equal(isAccountWorking({ authStatus: 'authorized', status: 'resting' }), false);
  assert.equal(isAccountWorking({ authStatus: 'logged_out', status: 'watching_organic' }), false);
  assert.equal(isAccountWorking({ authStatus: 'logging_in', status: 'paused' }), false);
});

test('normalizePersistedAccount downgrades legacy fake/wrong-password accounts to logged_out and paused', () => {
  const ips = new Set<string>();
  const hashes = new Set<string>();

  // Legacy fake email + wrong password account stored as authorized before cookie verification
  const legacyFakeEmailAcc = createAccountRecord(
    {
      username: 'fake_user@mail.ru',
      displayName: 'fake_user@mail.ru',
      authStatus: 'authorized',
      hasPassword: true,
      authLabel: 'Авторизован',
      initialVideoId: 'org_test_1',
    },
    ips,
    hashes
  );
  // Simulate persisted state from older version where authStatus was authorized
  legacyFakeEmailAcc.verifiedSession = undefined;
  legacyFakeEmailAcc.status = 'watching_organic';

  assert.equal(hasVerifiedTikTokSession(legacyFakeEmailAcc), false);
  const normalizedFake = normalizePersistedAccount(legacyFakeEmailAcc);
  assert.equal(normalizedFake.authStatus, 'logged_out');
  assert.equal(normalizedFake.isAuthorized, false);
  assert.equal(normalizedFake.verifiedSession, false);
  assert.equal(normalizedFake.status, 'paused');
  assert.equal(isAccountWorking(normalizedFake), false);

  // Legacy handle without cookie confirmation
  const legacyUnverifiedHandle = createAccountRecord(
    {
      username: '@some_handle',
      displayName: 'Some Handle',
      authStatus: 'authorized',
      authLabel: 'Авторизован по логину и паролю',
      initialVideoId: 'org_test_1',
    },
    ips,
    hashes
  );
  legacyUnverifiedHandle.verifiedSession = undefined;
  assert.equal(hasVerifiedTikTokSession(legacyUnverifiedHandle), false);
  const normalizedUnverified = normalizePersistedAccount(legacyUnverifiedHandle);
  assert.equal(normalizedUnverified.authStatus, 'logged_out');
  assert.equal(isAccountWorking(normalizedUnverified), false);

  // Real cookie-verified account stays authorized and working
  const realCookieAcc = createAccountRecord(
    {
      username: '@real_tiktok_user',
      displayName: 'Real User',
      authStatus: 'authorized',
      verifiedSession: true,
      authLabel: 'Вход подтверждён (TikTok Cookie)',
      initialVideoId: 'org_test_1',
    },
    ips,
    hashes
  );
  assert.equal(hasVerifiedTikTokSession(realCookieAcc), true);
  const normalizedReal = normalizePersistedAccount(realCookieAcc);
  assert.equal(normalizedReal.authStatus, 'authorized');
  assert.equal(normalizedReal.verifiedSession, true);
  assert.equal(normalizedReal.status, 'watching_organic');
  assert.equal(isAccountWorking(normalizedReal), true);
});

test('parseProxyString and parseBulkAccountsText parse ip:port:user:pass, socks5 URLs, and auto-generated session label', () => {
  const ipPortUserPass = parseProxyString('95.165.44.12:8080:puser:ppass');
  assert.equal(ipPortUserPass.valid, true);
  assert.equal(ipPortUserPass.ip, '95.165.44.12');
  assert.equal(ipPortUserPass.port, 8080);
  assert.equal(ipPortUserPass.username, 'puser');
  assert.equal(ipPortUserPass.password, 'ppass');
  assert.equal(ipPortUserPass.serverUrl, 'http://95.165.44.12:8080');

  const socks5Proxy = parseProxyString('socks5://u1:p1@178.89.10.5:1080');
  assert.equal(socks5Proxy.valid, true);
  assert.equal(socks5Proxy.protocol, 'SOCKS5');
  assert.equal(socks5Proxy.serverUrl, 'socks5://178.89.10.5:1080');
  assert.equal(socks5Proxy.username, 'u1');
  assert.equal(socks5Proxy.password, 'p1');

  const invalidLocal = parseProxyString('127.0.0.1:8080');
  assert.equal(invalidLocal.valid, false);

  const parsedBatch = parseBulkAccountsText(
    'user@mail.ru:Secret123:95.165.44.12:8080:puser:ppass\n@other_acc:Pass999:socks5://u1:p1@178.89.10.5:1080'
  );
  assert.equal(parsedBatch.length, 2);
  assert.equal(parsedBatch[0].username, 'user@mail.ru');
  assert.equal(parsedBatch[0].password, 'Secret123');
  assert.equal(parsedBatch[0].proxyRaw, '95.165.44.12:8080:puser:ppass');
  assert.equal(parsedBatch[0].proxyIp, '95.165.44.12');
  assert.equal(parsedBatch[1].username, '@other_acc');
  assert.equal(parsedBatch[1].password, 'Pass999');
  assert.equal(parsedBatch[1].proxyRaw, 'socks5://u1:p1@178.89.10.5:1080');

  const ips = new Set<string>();
  const hashes = new Set<string>();
  const acc = createAccountRecord(
    {
      username: '@auto_session_acc',
      displayName: 'Auto Session',
      authStatus: 'authorized',
      verifiedSession: true,
      authLabel: 'Сессия сгенерирована (TikTok)',
      customProxyRaw: '95.165.44.12:8080:puser:ppass',
      initialVideoId: 'org_test_1',
    },
    ips,
    hashes
  );
  assert.equal(acc.proxy.isCustom, true);
  assert.equal(acc.proxy.port, 8080);
  assert.equal(acc.proxy.username, 'puser');
  assert.equal(hasVerifiedTikTokSession(acc), true);

  const updated = applyCustomProxyToAccount(acc, socks5Proxy);
  assert.equal(updated.proxy.protocol, 'SOCKS5');
  assert.equal(updated.proxy.ip, '178.89.10.5');
});

test('buildRegionFallbackOrder, applyCustomProxyToAccount GeoIP, and applyResolvedProxyToAccount remember region', () => {
  // Exact preferred country always comes first, followed by neighboring failover countries
  const deOrder = buildRegionFallbackOrder('de');
  assert.equal(deOrder[0], 'DE');
  assert.ok(deOrder.includes('NL'));
  assert.ok(deOrder.includes('FR'));

  const autoOrder = buildRegionFallbackOrder('AUTO');
  assert.ok(autoOrder.length >= 4);
  assert.equal(autoOrder[0], 'DE');

  const ips = new Set<string>();
  const hashes = new Set<string>();
  const base = createAccountRecord(
    {
      username: '@region_tester',
      displayName: 'Region Tester',
      preferredCountryCode: 'DE',
      preferredCountryName: 'Германия',
      initialVideoId: 'org_test_1',
    },
    ips,
    hashes
  );
  assert.equal(base.proxy.preferredCountryCode, 'DE');

  // Saving an auto-picked working proxy in DE sets isAutoPicked=true and keeps preferredCountryCode=DE
  const savedAuto = applyResolvedProxyToAccount(base, {
    ip: '185.15.20.11',
    port: 8080,
    protocol: 'HTTP',
    country: 'Германия',
    countryCode: 'DE',
    city: 'Франкфурт',
    isp: 'Hetzner',
    latencyMs: 140,
    raw: 'http://185.15.20.11:8080',
    exactRegionMatch: true,
    requestedCountryCode: 'DE',
  });
  assert.equal(savedAuto.proxy.isAutoPicked, true);
  assert.equal(savedAuto.proxy.isCustom, false);
  assert.equal(savedAuto.proxy.customProxyRaw, 'http://185.15.20.11:8080');
  assert.equal(savedAuto.proxy.preferredCountryCode, 'DE');

  // Even if temporary regional neighbor NL is used during outage, preferredCountryCode stays DE
  const neighborFailover = applyResolvedProxyToAccount(savedAuto, {
    ip: '145.53.10.9',
    port: 3128,
    protocol: 'HTTP',
    country: 'Нидерланды',
    countryCode: 'NL',
    city: 'Амстердам',
    isp: 'KPN',
    latencyMs: 190,
    raw: 'http://145.53.10.9:3128',
    exactRegionMatch: false,
    requestedCountryCode: 'DE',
  });
  assert.equal(neighborFailover.proxy.countryCode, 'NL');
  assert.equal(neighborFailover.proxy.preferredCountryCode, 'DE');

  // Custom proxy with resolved GeoIP saves and remembers its country
  const customWithGeo = applyCustomProxyToAccount(base, {
    ip: '178.89.10.5',
    port: 1080,
    protocol: 'SOCKS5',
    raw: 'socks5://178.89.10.5:1080',
    country: 'Казахстан',
    countryCode: 'KZ',
    city: 'Алматы',
    isp: 'Beeline KZ',
  });
  assert.equal(customWithGeo.proxy.isCustom, true);
  assert.equal(customWithGeo.proxy.countryCode, 'KZ');
  assert.equal(customWithGeo.proxy.preferredCountryCode, 'KZ');

  // Auto identity rotation keeps remembered preferredCountryCode=KZ
  const rotated = rotateAccountIdentity(customWithGeo, { rotateIp: true, rotateFingerprint: true });
  assert.equal(rotated.proxy.preferredCountryCode, 'KZ');
});

test('parseProxyPoolText deduplicates proxies and parseBulkAccountsText supports batch cookies, proxies, and JSON arrays', () => {
  const pool = parseProxyPoolText(
    '95.165.10.22:8080\n127.0.0.1:8080\nsocks5://u:p@178.10.20.30:1080\n95.165.10.22:8080, 185.15.20.11:3128:pu:pp'
  );
  assert.equal(pool.length, 3);
  assert.equal(pool[0].ip, '95.165.10.22');
  assert.equal(pool[1].protocol, 'SOCKS5');
  assert.equal(pool[2].username, 'pu');

  const mixedBatch = parseBulkAccountsText(
    [
      'user@mail.ru:pass123:sessionid=tok_abc; sid_tt=999:95.165.10.22:8080',
      'sessionid=tok_only_123456; ttwid=tw1:socks5://u:p@178.10.20.30:1080',
    ].join('\n')
  );
  assert.equal(mixedBatch.length, 2);
  assert.equal(mixedBatch[0].username, 'user@mail.ru');
  assert.equal(mixedBatch[0].sessionCookie, 'sessionid=tok_abc; sid_tt=999');
  assert.equal(mixedBatch[0].proxyIp, '95.165.10.22');
  assert.equal(mixedBatch[1].username, '@cookie_session');
  assert.equal(mixedBatch[1].sessionCookie, 'sessionid=tok_only_123456; ttwid=tw1');
  assert.equal(mixedBatch[1].proxyIp, '178.10.20.30');

  const jsonBatch = parseBulkAccountsText(
    JSON.stringify([
      { login: '@u1', password: 'p1', proxy: '95.1.1.1:8080' },
      { cookie: 'sessionid=tok_2_123456' },
    ])
  );
  assert.equal(jsonBatch.length, 2);
  assert.equal(jsonBatch[0].username, '@u1');
  assert.equal(jsonBatch[0].password, 'p1');
  assert.equal(jsonBatch[0].proxyIp, '95.1.1.1');
  assert.equal(jsonBatch[1].sessionCookie, 'sessionid=tok_2_123456');

  const jsonBuffer = new TextEncoder().encode(
    JSON.stringify([{ login: 'json@mail.ru', password: 'pw9' }])
  ).buffer;
  const fromJsonFile = parseAccountsFromBuffer(jsonBuffer, 'accounts.json');
  assert.equal(fromJsonFile.length, 1);
  assert.equal(fromJsonFile[0].username, 'json@mail.ru');
  assert.equal(fromJsonFile[0].password, 'pw9');
});

test('advanceAccountTick defers view/like/comment counters when deferStatsToRealExecution is true', () => {
  const ips = new Set<string>();
  const hashes = new Set<string>();
  const readyAcc = createAccountRecord(
    {
      username: '@real_worker',
      displayName: 'Real Worker',
      initialVideoId: FIXTURE_TARGETS[0].id,
      isOrganic: false,
      watchTargetSec: 10,
    },
    ips,
    hashes
  );
  readyAcc.watchElapsedSec = 9;
  readyAcc.currentRepeatTarget = 1;
  readyAcc.isQuickSkipCurrent = false;
  readyAcc.viewsDelivered = 3;
  readyAcc.likesDelivered = 1;
  readyAcc.commentsDelivered = 0;

  const targetWithEng: TargetVideo = {
    ...FIXTURE_TARGETS[0],
    engagement: {
      likesEnabled: true,
      likePercent: 100,
      commentsEnabled: true,
      commentPercent: 100,
      randomizationPercent: 0,
      commentsPool: ['Круто!'],
    },
  };

  const deferred = advanceAccountTick(
    readyAcc,
    [targetWithEng],
    FIXTURE_ORGANICS,
    { ...INITIAL_FARM_SETTINGS, quickSkipPercent: 0 },
    ips,
    hashes,
    () => 0.1,
    false,
    { deferStatsToRealExecution: true }
  );

  assert.equal(deferred.account.viewsDelivered, 3);
  assert.equal(deferred.account.likesDelivered, 1);
  assert.equal(deferred.account.commentsDelivered, 0);
  assert.equal(deferred.viewedTargetVideoId, undefined);
  assert.equal(deferred.likedTargetVideoId, undefined);
  assert.equal(deferred.commentedTargetVideo, undefined);
  assert.equal(deferred.account.lastCompletedCycle?.liked, true);
  assert.equal(deferred.account.lastCompletedCycle?.commentText, 'Круто!');
});
