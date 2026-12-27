import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCdpUserAgentMetadata,
  CHROME_FULL_VERSION,
  CHROME_MAJOR_VERSION,
  extractOriginLocalStorageFromStorageStateJson,
  filterTikTokStorageSnapshot,
  getStealthProfileForSeed,
  hasTicketGuardSignKeys,
} from './browserStealthProfile';

test('getStealthProfileForSeed aligns UA/CDP metadata to Chromium 155 and avoids UTC timezone', () => {
  const kzProfile = getStealthProfileForSeed({ seedKey: 'ps_kz_1', countryCode: 'KZ' });
  assert.equal(kzProfile.timezoneId, 'Asia/Almaty');
  assert.notEqual(kzProfile.timezoneId, 'UTC');
  assert.match(kzProfile.userAgent, new RegExp(`Chrome/${CHROME_MAJOR_VERSION}\\.0\\.0\\.0`));
  assert.doesNotMatch(kzProfile.webglRenderer, /SwiftShader/i);

  const meta = buildCdpUserAgentMetadata(kzProfile);
  assert.equal(meta.mobile, false);
  assert.equal(meta.fullVersionList[0].version, CHROME_FULL_VERSION);

  const unknownCountry = getStealthProfileForSeed({ countryCode: '' });
  assert.equal(unknownCountry.timezoneId, 'Europe/Berlin');
});

test('getStealthProfileForSeed returns deterministic hardware presets per vault seed', () => {
  const a1 = getStealthProfileForSeed({ seedKey: 'ps_alpha', countryCode: 'DE' });
  const a2 = getStealthProfileForSeed({ seedKey: 'ps_alpha', countryCode: 'DE' });
  assert.deepEqual(a1, a2);
  assert.equal(a1.timezoneId, 'Europe/Berlin');
});

test('filterTikTokStorageSnapshot and hasTicketGuardSignKeys preserve TicketGuard/WebMSSDK keys', () => {
  const filtered = filterTikTokStorageSnapshot({
    'security-sdk/s_sdk_sign_data_key/web_protect': '{"data":{"ts_sign":"abc12345678901234567890"}}',
    'security-sdk/s_sdk_crypt_sdk': '{"data":{"ec_privateKey":"priv12345678901234567890"}}',
    xmst: 'mstoken_value',
    SLARDARwebmssdk: '{"userId":"123"}',
    unrelated_ad_key: 'skip_me',
  });

  assert.ok(filtered['security-sdk/s_sdk_sign_data_key/web_protect']);
  assert.ok(filtered['security-sdk/s_sdk_crypt_sdk']);
  assert.equal(filtered.xmst, 'mstoken_value');
  assert.equal(filtered.unrelated_ad_key, undefined);

  assert.deepEqual(hasTicketGuardSignKeys(filtered), {
    hasWebProtect: true,
    hasCryptKey: true,
  });
});

test('extractOriginLocalStorageFromStorageStateJson extracts tiktok.com localStorage cleanly', () => {
  const stateJson = JSON.stringify({
    cookies: [{ name: 'sessionid', value: 'tok123456789' }],
    origins: [
      {
        origin: 'https://www.tiktok.com',
        localStorage: [
          {
            name: 'security-sdk/s_sdk_sign_data_key/web_protect',
            value: '{"data":{"ts_sign":"valid_ts_sign_value_123456"}}',
          },
          { name: 'xmst', value: 'xmst_token_123' },
        ],
      },
    ],
  });

  const extracted = extractOriginLocalStorageFromStorageStateJson(stateJson);
  assert.ok(extracted);
  assert.equal(extracted?.xmst, 'xmst_token_123');
  assert.equal(hasTicketGuardSignKeys(extracted).hasWebProtect, true);
});
