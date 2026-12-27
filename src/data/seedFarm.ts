import type {
  DailyWatchSchedule,
  GlobalFarmSettings,
  OrganicVideo,
  TargetVideo,
  TikTokAccount,
} from '../types/farm';
import {
  generateUniqueFingerprint,
  generateUniqueMobileProfile,
  generateUniqueProxy,
  type ResolvedWorkingProxyPayload,
} from '../utils/fingerprint';

import { parseProxyString } from '../utils/excelParser';

export const INITIAL_TARGET_VIDEOS: TargetVideo[] = [];

export const INITIAL_ORGANIC_VIDEOS: OrganicVideo[] = [];

export function getTodayDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function generateUniqueDailySchedule(
  rng: () => number = Math.random,
  isAuthorized = true
): DailyWatchSchedule {
  // Unique random daily organic watch goal per account: 60..240 min (1 to 4 hours/day)
  const targetMinutesPerDay = Math.round((60 + rng() * 180) / 5) * 5;
  // Unique session duration per wake-up: 12..35 min
  const sessionDurationMin = Math.round(12 + rng() * 23);
  return {
    enabled: true,
    targetMinutesPerDay,
    watchedSecondsToday: 0,
    sessionDurationMin,
    sessionRemainingSec: isAuthorized ? sessionDurationMin * 60 : 0,
    cooldownRemainingSec: 0,
    sessionsToday: isAuthorized ? 1 : 0,
    scheduleDate: getTodayDateKey(),
  };
}

export function createAccountRecord(
  input: {
    id?: string;
    username: string;
    loginIdentifier?: string;
    displayName: string;
    avatarUrl?: string;
    preferredModel?: string;
    authLabel?: string;
    authStatus?: 'logged_out' | 'logging_in' | 'authorized';
    verifiedSession?: boolean;
    hasPassword?: boolean;
    sessionVaultId?: string;
    sessionBackup?: import('../utils/profileSessionVault').ProfileSessionBackup;
    cookiesCount?: number;
    cookiesSavedAt?: number;
    customIp?: string;
    customProxyRaw?: string;
    preferredCountryCode?: string;
    preferredCountryName?: string;
    resolvedProxy?: ResolvedWorkingProxyPayload;
    initialVideoId?: string;
    isOrganic?: boolean;
    watchTargetSec?: number;
    dailySchedule?: Partial<DailyWatchSchedule>;
    organicLikePercent?: number;
    quickSkipPercent?: number;
  },
  existingIps: Set<string>,
  existingHashes: Set<string>,
  rng: () => number = Math.random
): TikTokAccount {
  const profile = generateUniqueMobileProfile(input.preferredModel, rng);
  const { proxy, timezone, locale } = generateUniqueProxy(existingIps, rng);
  const parsedCustom = input.customProxyRaw
    ? parseProxyString(input.customProxyRaw)
    : input.customIp
      ? parseProxyString(input.customIp)
      : null;

  if (input.preferredCountryCode && input.preferredCountryCode !== 'AUTO') {
    proxy.preferredCountryCode = input.preferredCountryCode.toUpperCase();
    proxy.preferredCountryName = input.preferredCountryName || input.preferredCountryCode.toUpperCase();
  }

  if (input.resolvedProxy) {
    proxy.ip = input.resolvedProxy.ip;
    proxy.port = input.resolvedProxy.port;
    proxy.protocol = input.resolvedProxy.protocol;
    proxy.country = input.resolvedProxy.country || input.resolvedProxy.countryCode;
    proxy.countryCode = input.resolvedProxy.countryCode;
    proxy.preferredCountryCode =
      input.preferredCountryCode && input.preferredCountryCode !== 'AUTO'
        ? input.preferredCountryCode.toUpperCase()
        : input.resolvedProxy.countryCode;
    proxy.preferredCountryName =
      proxy.preferredCountryCode === input.resolvedProxy.countryCode
        ? input.resolvedProxy.country
        : input.preferredCountryName || input.resolvedProxy.country;
    proxy.city = input.resolvedProxy.city || 'Auto';
    proxy.isp = input.resolvedProxy.isp || 'Auto Proxy Pool';
    proxy.latencyMs = input.resolvedProxy.latencyMs;
    proxy.customProxyRaw = input.resolvedProxy.raw;
    proxy.isCustom = false;
    proxy.isAutoPicked = true;
    proxy.lastCheckedAt = Date.now();
  } else if (parsedCustom?.valid) {
    proxy.ip = parsedCustom.ip;
    proxy.port = parsedCustom.port;
    proxy.protocol = parsedCustom.protocol;
    proxy.username = parsedCustom.username;
    proxy.password = parsedCustom.password;
    proxy.customProxyRaw = parsedCustom.raw;
    proxy.isCustom = true;
    proxy.isAutoPicked = false;
    proxy.country = input.preferredCountryName || 'Свой прокси';
    proxy.countryCode = input.preferredCountryCode || 'OWN';
    if (input.preferredCountryCode && input.preferredCountryCode !== 'AUTO') {
      proxy.preferredCountryCode = input.preferredCountryCode;
      proxy.preferredCountryName = input.preferredCountryName || input.preferredCountryCode;
    }
    proxy.city = parsedCustom.username ? 'Auth' : 'Custom';
    proxy.isp = 'Пользовательский прокси';
  }
  existingIps.add(proxy.ip);

  const fingerprint = generateUniqueFingerprint(
    profile,
    existingHashes,
    timezone,
    locale,
    rng
  );
  existingHashes.add(fingerprint.canvasHash);

  const authStatus = input.authStatus ?? 'authorized';
  const isAuthorized = authStatus === 'authorized';
  const verifiedSession = input.verifiedSession ?? (isAuthorized && !input.hasPassword);
  const baseSchedule = generateUniqueDailySchedule(rng, isAuthorized);
  const dailySchedule: DailyWatchSchedule = {
    ...baseSchedule,
    ...input.dailySchedule,
  };
  const startsOrganic = input.isOrganic ?? true;

  return {
    id: input.id ?? `acc_${Date.now()}_${Math.floor(rng() * 100000)}`,
    username: input.username.startsWith('@') ? input.username : `@${input.username}`,
    loginIdentifier: input.loginIdentifier,
    displayName: input.displayName,
    avatarUrl: input.avatarUrl,
    isAuthorized,
    authStatus,
    verifiedSession,
    hasPassword: input.hasPassword,
    authLabel: input.authLabel ?? (isAuthorized ? 'Авторизован' : 'Требуется вход'),
    sessionVaultId: input.sessionVaultId,
    sessionBackup: input.sessionBackup,
    cookiesCount: input.cookiesCount,
    cookiesSavedAt: input.cookiesSavedAt,
    deviceProfile: profile,
    fingerprint,
    proxy,
    autoRotate: true,
    rotateEveryVideos: 4,
    videosSinceRotation: 0,
    status: !isAuthorized ? 'paused' : startsOrganic ? 'watching_organic' : 'watching_target',
    currentVideoId: input.initialVideoId ?? '',
    isOrganicVideo: startsOrganic,
    watchElapsedSec: 0,
    watchTargetSec: input.watchTargetSec ?? Math.floor(12 + rng() * 10),
    currentRepeatCount: 1,
    currentRepeatTarget: (() => {
      const r = rng();
      return r < 0.55 ? 1 : r < 0.83 ? 2 : 3;
    })(),
    viewsDelivered: 0,
    likesDelivered: 0,
    commentsDelivered: 0,
    lastActionText: !isAuthorized
      ? 'Ожидает входа в аккаунт'
      : input.initialVideoId
        ? startsOrganic
          ? 'Листает ленту «Для вас»'
          : 'Смотрит целевое видео'
        : 'Подключает ленту «Для вас»',
    likedCurrentVideo: false,
    bookmarkedCurrentVideo: false,
    followedCurrentAuthor: false,
    commentsSheetOpen: false,
    humanTapPoint: null,
    dailySchedule,
    organicLikePercent: input.organicLikePercent,
    quickSkipPercent: input.quickSkipPercent,
    isQuickSkipCurrent: false,
    lastTickAt: Date.now(),
  };
}

export function createInitialAccounts(): TikTokAccount[] {
  return [];
}

export const INITIAL_FARM_SETTINGS: GlobalFarmSettings = {
  watchMinSec: 10,
  watchMaxSec: 22,
  organicMixEnabled: true,
  organicRatioPercent: 45,
  organicLikePercent: 25,
  quickSkipPercent: 20,
  humanBehavior: {
    randomClicksAndPauses: true,
    naturalSwipes: true,
    browseCommentsIdle: true,
    profilePeeks: false,
    rewatchVideos: true,
  },
  autoRotationIntervalSec: 180,
};
