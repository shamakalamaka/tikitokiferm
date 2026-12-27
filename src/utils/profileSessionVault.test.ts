import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildIsolatedCookieHeader,
  buildProfileSessionBackup,
  createEmptyProfileSessionStore,
  deleteIsolatedProfileSession,
  getIsolatedProfileSession,
  hasValidSessionCookie,
  parseCookieHeaderToEntries,
  restoreIsolatedProfileSessionFromBackup,
  upsertIsolatedProfileSession,
} from './profileSessionVault';

test('keeps distinct cookies strictly isolated per profile across upserts and updates', () => {
  let store = createEmptyProfileSessionStore();

  const first = upsertIsolatedProfileSession(store, {
    accountKey: 'acc_1',
    username: '@alpha_user',
    displayName: 'Alpha',
    avatarUrl: null,
    userId: '101',
    cookies: parseCookieHeaderToEntries('sessionid=alpha_secret_cookie_111; ttwid=tt_alpha_1'),
    countryCode: 'DE',
    now: 1000,
  });
  store = first.store;

  const second = upsertIsolatedProfileSession(store, {
    accountKey: 'acc_2',
    username: '@beta_user',
    displayName: 'Beta',
    avatarUrl: null,
    userId: '202',
    cookies: parseCookieHeaderToEntries('sessionid=beta_secret_cookie_222; ttwid=tt_beta_2; msToken=xyz'),
    countryCode: 'US',
    now: 1000,
  });
  store = second.store;

  assert.notEqual(first.record.vaultId, second.record.vaultId);
  assert.equal(getIsolatedProfileSession(store, first.record.vaultId)?.cookiesCount, 2);
  assert.equal(getIsolatedProfileSession(store, second.record.vaultId)?.cookiesCount, 3);
  assert.match(getIsolatedProfileSession(store, first.record.vaultId)!.cookieHeader, /alpha_secret_cookie_111/);
  assert.doesNotMatch(getIsolatedProfileSession(store, first.record.vaultId)!.cookieHeader, /beta_secret_cookie_222/);
  assert.match(getIsolatedProfileSession(store, second.record.vaultId)!.cookieHeader, /beta_secret_cookie_222/);

  // Updating profile 1 never affects profile 2
  const updatedFirst = upsertIsolatedProfileSession(store, {
    vaultId: first.record.vaultId,
    username: '@alpha_user',
    displayName: 'Alpha Updated',
    avatarUrl: null,
    userId: '101',
    cookies: parseCookieHeaderToEntries('sessionid=alpha_rotated_cookie_333'),
    now: 2000,
  });
  store = updatedFirst.store;

  assert.equal(getIsolatedProfileSession(store, first.record.vaultId)?.cookieHeader, 'sessionid=alpha_rotated_cookie_333');
  assert.equal(getIsolatedProfileSession(store, first.record.vaultId)?.savedAt, 1000);
  assert.equal(getIsolatedProfileSession(store, first.record.vaultId)?.lastVerifiedAt, 2000);
  assert.match(getIsolatedProfileSession(store, second.record.vaultId)!.cookieHeader, /beta_secret_cookie_222/);
});

test('deleteIsolatedProfileSession deletes only target profile vault and keeps others intact', () => {
  let store = createEmptyProfileSessionStore();
  const r1 = upsertIsolatedProfileSession(store, {
    username: '@one',
    displayName: 'One',
    avatarUrl: null,
    userId: '1',
    cookies: parseCookieHeaderToEntries('sessionid=sess_one_123456'),
  });
  store = r1.store;
  const r2 = upsertIsolatedProfileSession(store, {
    username: '@two',
    displayName: 'Two',
    avatarUrl: null,
    userId: '2',
    cookies: parseCookieHeaderToEntries('sessionid=sess_two_123456'),
  });
  store = r2.store;

  store = deleteIsolatedProfileSession(store, r1.record.vaultId);
  assert.equal(getIsolatedProfileSession(store, r1.record.vaultId), null);
  assert.ok(getIsolatedProfileSession(store, r2.record.vaultId));
});

test('buildIsolatedCookieHeader and hasValidSessionCookie handle deduplication and validation', () => {
  const parsed = parseCookieHeaderToEntries('sessionid=valid_token_987654; ttwid=abc; ttwid=def');
  assert.equal(hasValidSessionCookie(parsed), true);
  const header = buildIsolatedCookieHeader(parsed);
  assert.equal(header, 'sessionid=valid_token_987654; ttwid=def');
  assert.equal(hasValidSessionCookie(parseCookieHeaderToEntries('ttwid=only_anon')), false);
});

test('restoreIsolatedProfileSessionFromBackup restores missing server vault while rejecting mismatched vaultId', () => {
  const initial = upsertIsolatedProfileSession(createEmptyProfileSessionStore(), {
    accountKey: 'acc_alpha',
    username: '@alpha',
    displayName: 'Alpha',
    avatarUrl: null,
    userId: '111',
    cookies: parseCookieHeaderToEntries('sessionid=alpha_cookie_token_12345; msToken=abc'),
    proxyRaw: 'socks5://1.2.3.4:1080',
    countryCode: 'US',
    now: 5000,
  });
  const backup = buildProfileSessionBackup(initial.record);

  // Fresh empty server store after container restart
  const freshStore = createEmptyProfileSessionStore();
  assert.equal(getIsolatedProfileSession(freshStore, initial.record.vaultId), null);

  // Mismatched vaultId must never restore into another profile slot
  assert.equal(
    restoreIsolatedProfileSessionFromBackup(freshStore, 'ps_different_profile', backup),
    null
  );

  // Matching vaultId restores exact isolated cookies and originLocalStorage
  const initialWithStorage = upsertIsolatedProfileSession(createEmptyProfileSessionStore(), {
    vaultId: initial.record.vaultId,
    username: '@alpha',
    displayName: 'Alpha',
    avatarUrl: null,
    userId: '111',
    cookies: initial.record.cookies,
    proxyRaw: 'socks5://1.2.3.4:1080',
    countryCode: 'US',
    originLocalStorage: {
      'security-sdk/s_sdk_sign_data_key/web_protect': '{"data":{"ts_sign":"abc"}}',
    },
    now: 5000,
  });
  const backupWithStorage = buildProfileSessionBackup(initialWithStorage.record);
  const restored = restoreIsolatedProfileSessionFromBackup(
    freshStore,
    initial.record.vaultId,
    backupWithStorage
  );
  assert.ok(restored);
  assert.equal(
    getIsolatedProfileSession(restored.store, initial.record.vaultId)?.cookieHeader,
    'sessionid=alpha_cookie_token_12345; msToken=abc'
  );
  assert.equal(
    getIsolatedProfileSession(restored.store, initial.record.vaultId)?.proxyRaw,
    'socks5://1.2.3.4:1080'
  );
  assert.equal(
    getIsolatedProfileSession(restored.store, initial.record.vaultId)?.originLocalStorage?.[
      'security-sdk/s_sdk_sign_data_key/web_protect'
    ],
    '{"data":{"ts_sign":"abc"}}'
  );
});
