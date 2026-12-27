import type {
  GlobalFarmSettings,
  OrganicVideo,
  TargetVideo,
  TikTokAccount,
  VideoCommentItem,
} from '../types/farm';
import { getTodayDateKey } from '../data/seedFarm';
import { rotateAccountIdentity } from './fingerprint';

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function hasVerifiedTikTokSession(
  account: Partial<
    Pick<
      TikTokAccount,
      'authStatus' | 'isAuthorized' | 'verifiedSession' | 'hasPassword' | 'authLabel' | 'username' | 'sessionVaultId'
    >
  >
): boolean {
  const statusAuth = account.authStatus ?? (account.isAuthorized ? 'authorized' : 'logged_out');
  if (statusAuth !== 'authorized' || account.isAuthorized === false) {
    return false;
  }
  if (account.hasPassword === true) {
    return false;
  }
  const username = (account.username || '').trim();
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(username)) {
    return false;
  }
  return (
    account.verifiedSession === true ||
    Boolean(account.sessionVaultId) ||
    account.authLabel === 'Вход подтверждён (TikTok Cookie)' ||
    account.authLabel === 'Сессия сгенерирована (TikTok)' ||
    account.authLabel === 'Вход по QR-коду (TikTok)'
  );
}

export function normalizePersistedAccount(acc: TikTokAccount): TikTokAccount {
  const isVerified = hasVerifiedTikTokSession(acc);
  if (!isVerified) {
    return {
      ...acc,
      authStatus: 'logged_out',
      isAuthorized: false,
      verifiedSession: false,
      hasPassword: false,
      status: 'paused',
      authLabel: 'Требуется вход (сессия не подтверждена)',
      lastActionText: 'Сессия не подтверждена · требуется sessionid',
      currentRepeatCount: acc.currentRepeatCount ?? 1,
      currentRepeatTarget: acc.currentRepeatTarget ?? 1,
    };
  }
  return {
    ...acc,
    authStatus: 'authorized',
    isAuthorized: true,
    verifiedSession: true,
    hasPassword: false,
    currentRepeatCount: acc.currentRepeatCount ?? 1,
    currentRepeatTarget: acc.currentRepeatTarget ?? 1,
  };
}

export function isAccountWorking(
  account: Pick<TikTokAccount, 'authStatus' | 'status'> &
    Partial<Pick<TikTokAccount, 'isAuthorized' | 'verifiedSession' | 'hasPassword'>>
): boolean {
  return (
    account.authStatus === 'authorized' &&
    account.isAuthorized !== false &&
    account.verifiedSession !== false &&
    account.hasPassword !== true &&
    account.status !== 'paused' &&
    account.status !== 'resting'
  );
}

export function formatMinutesToHoursText(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hours === 0) return `${mins}м`;
  return `${hours}ч ${String(mins).padStart(2, '0')}м`;
}

export function pickRepeatTarget(
  rewatchEnabled: boolean,
  rng: () => number = Math.random
): number {
  if (!rewatchEnabled) return 1;
  const r = rng();
  if (r < 0.55) return 1;
  if (r < 0.83) return 2;
  return 3;
}

export function shouldTriggerWithRandomization(
  basePercent: number,
  randomizationPercent: number,
  rng: () => number = Math.random
): boolean {
  if (basePercent <= 0) return false;
  if (basePercent >= 100 && randomizationPercent === 0) return true;
  const shift = (rng() * 2 - 1) * randomizationPercent;
  const effectiveProbability = clamp(basePercent + shift, 0, 100) / 100;
  return rng() < effectiveProbability;
}

export function pickWatchDurationSec(
  minSec: number,
  maxSec: number,
  randomizationPercent: number,
  rng: () => number = Math.random
): number {
  const safeMin = Math.max(3, Math.min(minSec, maxSec));
  const safeMax = Math.max(safeMin, maxSec);
  const base = safeMin + rng() * (safeMax - safeMin);
  const jitterFactor = 1 + ((rng() * 2 - 1) * randomizationPercent) / 100;
  return Math.max(3, Math.round(base * jitterFactor));
}

export function pickVideoWatchPlan(
  settings: GlobalFarmSettings,
  account: Pick<TikTokAccount, 'quickSkipPercent'>,
  randomizationPercent = 15,
  rng: () => number = Math.random
): { watchTargetSec: number; currentRepeatTarget: number; isQuickSkipCurrent: boolean } {
  const effectiveQuickSkipPercent = account.quickSkipPercent ?? settings.quickSkipPercent ?? 20;
  const isQuickSkip = shouldTriggerWithRandomization(
    effectiveQuickSkipPercent,
    effectiveQuickSkipPercent <= 0 || effectiveQuickSkipPercent >= 100 ? 0 : 10,
    rng
  );
  if (isQuickSkip) {
    return {
      watchTargetSec: rng() < 0.7 ? 1 : 2,
      currentRepeatTarget: 1,
      isQuickSkipCurrent: true,
    };
  }
  return {
    watchTargetSec: pickWatchDurationSec(settings.watchMinSec, settings.watchMaxSec, randomizationPercent, rng),
    currentRepeatTarget: pickRepeatTarget(Boolean(settings.humanBehavior.rewatchVideos), rng),
    isQuickSkipCurrent: false,
  };
}

export function pickNextVideoAssignment(
  targetVideos: TargetVideo[],
  organicVideos: OrganicVideo[],
  settings: GlobalFarmSettings,
  currentVideoId: string,
  rng: () => number = Math.random,
  recentVideoIds: string[] = []
): { videoId: string; isOrganic: boolean } {
  const hasTarget = targetVideos.length > 0;
  const hasOrganic = organicVideos.length > 0;
  const recentSet = new Set(recentVideoIds);

  const chooseFrom = <T extends { id: string }>(items: T[]): T => {
    const fresh = items.filter((v) => v.id !== currentVideoId && !recentSet.has(v.id));
    if (fresh.length > 0) return fresh[Math.floor(rng() * fresh.length)];
    const nonCurrent = items.filter((v) => v.id !== currentVideoId);
    const pool = nonCurrent.length > 0 ? nonCurrent : items;
    return pool[Math.floor(rng() * pool.length)];
  };

  if (!hasTarget && hasOrganic) {
    return { videoId: chooseFrom(organicVideos).id, isOrganic: true };
  }
  if (hasTarget && !hasOrganic) {
    return { videoId: chooseFrom(targetVideos).id, isOrganic: false };
  }
  if (!hasTarget && !hasOrganic) {
    return { videoId: currentVideoId, isOrganic: false };
  }

  const useOrganic =
    settings.organicMixEnabled && rng() * 100 < clamp(settings.organicRatioPercent, 0, 95);

  if (useOrganic) {
    return { videoId: chooseFrom(organicVideos).id, isOrganic: true };
  }

  return { videoId: chooseFrom(targetVideos).id, isOrganic: false };
}

export interface TickEffects {
  account: TikTokAccount;
  viewedTargetVideoId?: string;
  likedTargetVideoId?: string;
  likedOrganicVideoId?: string;
  commentedTargetVideo?: {
    videoId: string;
    comment: VideoCommentItem;
  };
  rewatched?: boolean;
}

export function completeVideoCycle(
  account: TikTokAccount,
  targetVideos: TargetVideo[],
  organicVideos: OrganicVideo[],
  settings: GlobalFarmSettings,
  existingIps: Set<string>,
  existingHashes: Set<string>,
  rng: () => number = Math.random,
  options?: { deferStatsToRealExecution?: boolean }
): TickEffects {
  let next = { ...account };
  const currentRepeat = Math.max(1, next.currentRepeatCount || 1);
  const repeatTarget = Math.max(1, next.currentRepeatTarget || 1);

  // If scheduled for 2 or 3 watches on this video, replay it from 0 instead of swiping yet
  if (currentRepeat < repeatTarget) {
    const nextRepeat = currentRepeat + 1;
    return {
      rewatched: true,
      account: {
        ...next,
        watchElapsedSec: 0,
        currentRepeatCount: nextRepeat,
        commentsSheetOpen: false,
        humanTapPoint: null,
        status: next.isOrganicVideo ? 'watching_organic' : 'watching_target',
        lastActionText: `Пересматривает видео (${nextRepeat}/${repeatTarget})`,
        lastTickAt: Date.now(),
      },
    };
  }

  const targetVideo = !next.isOrganicVideo
    ? targetVideos.find((v) => v.id === next.currentVideoId)
    : undefined;
  const randomization = targetVideo ? targetVideo.engagement.randomizationPercent : 15;

  const wasQuickSkip = Boolean(next.isQuickSkipCurrent);
  let viewedTargetVideoId: string | undefined;
  let likedTargetVideoId: string | undefined;
  let likedOrganicVideoId: string | undefined;
  let commentedTargetVideo: TickEffects['commentedTargetVideo'];

  const deferStats = Boolean(options?.deferStatsToRealExecution);
  let intendedLike = false;
  let intendedCommentText: string | undefined;

  if (!wasQuickSkip) {
    if (targetVideo) {
      if (!deferStats) {
        viewedTargetVideoId = targetVideo.id;
        next.viewsDelivered += 1;
      }

      if (
        targetVideo.engagement.likesEnabled &&
        !next.likedCurrentVideo &&
        shouldTriggerWithRandomization(
          targetVideo.engagement.likePercent,
          targetVideo.engagement.randomizationPercent,
          rng
        )
      ) {
        intendedLike = true;
        if (!deferStats) {
          likedTargetVideoId = targetVideo.id;
          next.likesDelivered += 1;
          next.likedCurrentVideo = true;
        }
      }

      if (
        targetVideo.engagement.commentsEnabled &&
        targetVideo.engagement.commentsPool.length > 0 &&
        shouldTriggerWithRandomization(
          targetVideo.engagement.commentPercent,
          targetVideo.engagement.randomizationPercent,
          rng
        )
      ) {
        const pool = targetVideo.engagement.commentsPool;
        const commentText = pool[Math.floor(rng() * pool.length)];
        intendedCommentText = commentText;
        if (!deferStats) {
          commentedTargetVideo = {
            videoId: targetVideo.id,
            comment: {
              id: `c_${Date.now()}_${Math.floor(rng() * 10000)}`,
              author: next.username,
              text: commentText,
              timestamp: 'только что',
              isFromFarm: true,
            },
          };
          next.commentsDelivered += 1;
        }
      }
    } else if (next.isOrganicVideo && next.currentVideoId && !next.likedCurrentVideo) {
      const effectiveOrganicLikePercent =
        next.organicLikePercent ?? settings.organicLikePercent ?? 25;
      if (
        shouldTriggerWithRandomization(
          effectiveOrganicLikePercent,
          effectiveOrganicLikePercent >= 100 ? 0 : 10,
          rng
        )
      ) {
        intendedLike = true;
        if (!deferStats) {
          likedOrganicVideoId = next.currentVideoId;
          next.likesDelivered += 1;
          next.likedCurrentVideo = true;
        }
      }
    }
  }

  next.videosSinceRotation += 1;
  if (next.autoRotate && next.videosSinceRotation >= Math.max(1, next.rotateEveryVideos)) {
    next = rotateAccountIdentity(
      next,
      {
        rotateIp: true,
        rotateFingerprint: true,
        existingIps,
        existingHashes,
      },
      rng
    );
  }

  const dailyCapSec = Math.max(60, next.dailySchedule.targetMinutesPerDay * 60);
  const shouldRestAfterSession =
    next.dailySchedule.enabled &&
    (next.isOrganicVideo || targetVideos.length === 0) &&
    (next.dailySchedule.sessionRemainingSec <= 0 ||
      next.dailySchedule.watchedSecondsToday >= dailyCapSec);

  if (shouldRestAfterSession) {
    const reachedDailyCap = next.dailySchedule.watchedSecondsToday >= dailyCapSec;
    const cooldownSec = reachedDailyCap ? 3600 : Math.round((20 + rng() * 55) * 60);
    return {
      account: {
        ...next,
        watchElapsedSec: 0,
        currentRepeatCount: 1,
        currentRepeatTarget: 1,
        likedCurrentVideo: false,
        bookmarkedCurrentVideo: false,
        followedCurrentAuthor: false,
        commentsSheetOpen: false,
        humanTapPoint: null,
        status: 'resting',
        lastCompletedCycle:
          !wasQuickSkip && next.currentVideoId
            ? {
                id: `${next.id}_${next.videosSinceRotation}_${next.viewsDelivered}_${next.likesDelivered}_${next.watchElapsedSec}_${Math.floor(rng() * 1e6)}`,
                videoId: next.currentVideoId,
                isOrganic: next.isOrganicVideo,
                liked: intendedLike,
                commentText: intendedCommentText,
                watchSec: next.watchTargetSec,
                isQuickSkip: wasQuickSkip,
              }
            : next.lastCompletedCycle,
        dailySchedule: {
          ...next.dailySchedule,
          sessionRemainingSec: 0,
          cooldownRemainingSec: cooldownSec,
        },
        lastActionText: reachedDailyCap
          ? 'Дневная норма ленты выполнена'
          : 'Перерыв между сессиями ленты',
        lastTickAt: Date.now(),
      },
      viewedTargetVideoId,
      likedTargetVideoId,
      likedOrganicVideoId,
      commentedTargetVideo,
    };
  }

  const nextRecentIds = next.currentVideoId
    ? [...(next.recentVideoIds ?? []).filter((id) => id !== next.currentVideoId), next.currentVideoId].slice(-60)
    : next.recentVideoIds ?? [];

  const assignment = pickNextVideoAssignment(
    targetVideos,
    organicVideos,
    settings,
    next.currentVideoId,
    rng,
    nextRecentIds
  );
  const watchPlan = pickVideoWatchPlan(settings, next, randomization, rng);

  return {
    account: {
      ...next,
      currentVideoId: assignment.videoId,
      isOrganicVideo: assignment.isOrganic,
      recentVideoIds: nextRecentIds,
      watchElapsedSec: 0,
      watchTargetSec: watchPlan.watchTargetSec,
      currentRepeatCount: 1,
      currentRepeatTarget: watchPlan.currentRepeatTarget,
      isQuickSkipCurrent: watchPlan.isQuickSkipCurrent,
      likedCurrentVideo: false,
      bookmarkedCurrentVideo: false,
      followedCurrentAuthor: false,
      commentsSheetOpen: false,
      lastCompletedCycle:
        !wasQuickSkip && next.currentVideoId
          ? {
              id: `${next.id}_${next.videosSinceRotation}_${next.viewsDelivered}_${next.likesDelivered}_${next.watchElapsedSec}_${Math.floor(rng() * 1e6)}`,
              videoId: next.currentVideoId,
              isOrganic: next.isOrganicVideo,
              liked: intendedLike,
              commentText: intendedCommentText,
              watchSec: next.watchTargetSec,
              isQuickSkip: wasQuickSkip,
            }
          : next.lastCompletedCycle,
      humanTapPoint: settings.humanBehavior.naturalSwipes
        ? { x: 50, y: 28, label: 'Свайп вверх' }
        : null,
      status: assignment.isOrganic ? 'watching_organic' : 'watching_target',
      lastActionText: wasQuickSkip
        ? 'Быстро пролистнул (~1 сек)'
        : commentedTargetVideo
          ? 'Оставил комментарий и свайпнул'
          : likedTargetVideoId
            ? 'Поставил лайк и свайпнул'
            : likedOrganicVideoId
              ? 'Лайкнул видео в ленте и свайпнул'
              : assignment.isOrganic
                ? 'Переключил на случайное видео'
                : 'Перешёл к целевому видео',
      lastTickAt: Date.now(),
    },
    viewedTargetVideoId,
    likedTargetVideoId,
    likedOrganicVideoId,
    commentedTargetVideo,
  };
}

export function advanceAccountTick(
  account: TikTokAccount,
  targetVideos: TargetVideo[],
  organicVideos: OrganicVideo[],
  settings: GlobalFarmSettings,
  existingIps: Set<string>,
  existingHashes: Set<string>,
  rng: () => number = Math.random,
  waitForDomVideoEnd = false,
  options?: { deferStatsToRealExecution?: boolean }
): TickEffects {
  if (
    account.status === 'paused' ||
    account.authStatus !== 'authorized' ||
    account.isAuthorized === false ||
    account.verifiedSession === false
  ) {
    return { account };
  }

  const todayKey = getTodayDateKey();
  const baseSchedule =
    account.dailySchedule.scheduleDate === todayKey
      ? account.dailySchedule
      : {
          ...account.dailySchedule,
          watchedSecondsToday: 0,
          sessionsToday: account.status === 'resting' ? 0 : 1,
          scheduleDate: todayKey,
        };

  // Autonomous periodic wake-up when resting between daily feed sessions
  if (account.status === 'resting') {
    if (!baseSchedule.enabled) {
      return { account: { ...account, dailySchedule: baseSchedule } };
    }
    const dailyCapSec = Math.max(60, baseSchedule.targetMinutesPerDay * 60);
    if (baseSchedule.watchedSecondsToday >= dailyCapSec) {
      return {
        account: {
          ...account,
          dailySchedule: baseSchedule,
          lastActionText: 'Дневная норма ленты выполнена',
        },
      };
    }

    const nextCooldown = Math.max(0, baseSchedule.cooldownRemainingSec - 1);
    if (nextCooldown > 0) {
      return {
        account: {
          ...account,
          dailySchedule: {
            ...baseSchedule,
            cooldownRemainingSec: nextCooldown,
          },
          lastTickAt: Date.now(),
        },
      };
    }

    // Wake up automatically and start browsing random FYP videos
    const wakeAssignment = pickNextVideoAssignment(
      targetVideos,
      organicVideos,
      settings,
      account.currentVideoId,
      rng
    );
    const nextSessionSec = Math.max(
      60,
      Math.round(baseSchedule.sessionDurationMin * 60 * (0.85 + rng() * 0.3))
    );
    const wakePlan = pickVideoWatchPlan(settings, account, 15, rng);
    return {
      account: {
        ...account,
        currentVideoId: wakeAssignment.videoId,
        isOrganicVideo: wakeAssignment.isOrganic,
        watchElapsedSec: 0,
        watchTargetSec: wakePlan.watchTargetSec,
        currentRepeatCount: 1,
        currentRepeatTarget: wakePlan.currentRepeatTarget,
        isQuickSkipCurrent: wakePlan.isQuickSkipCurrent,
        likedCurrentVideo: false,
        bookmarkedCurrentVideo: false,
        followedCurrentAuthor: false,
        commentsSheetOpen: false,
        status: wakeAssignment.isOrganic ? 'watching_organic' : 'watching_target',
        lastActionText: 'Авто-включение: смотрит ленту',
        dailySchedule: {
          ...baseSchedule,
          sessionRemainingSec: nextSessionSec,
          cooldownRemainingSec: 0,
          sessionsToday: baseSchedule.sessionsToday + 1,
        },
        lastTickAt: Date.now(),
      },
    };
  }

  let next = {
    ...account,
    dailySchedule: {
      ...baseSchedule,
      watchedSecondsToday: baseSchedule.watchedSecondsToday + 1,
      sessionRemainingSec: Math.max(0, baseSchedule.sessionRemainingSec - 1),
    },
  };
  const targetVideo = !next.isOrganicVideo
    ? targetVideos.find((v) => v.id === next.currentVideoId)
    : undefined;

  const randomization = targetVideo ? targetVideo.engagement.randomizationPercent : 15;
  const nextElapsed = next.watchElapsedSec + 1;

  // Simulate organic human behavior mid-watch
  let humanTapPoint = next.humanTapPoint;
  let commentsSheetOpen = next.commentsSheetOpen;
  let status: TikTokAccount['status'] = next.isOrganicVideo
    ? 'watching_organic'
    : 'watching_target';
  let lastActionText = next.isOrganicVideo
    ? 'Листает ленту «Для вас»'
    : 'Смотрит целевое видео';

  const holdForDomEnd = waitForDomVideoEnd && !next.isQuickSkipCurrent;
  if (nextElapsed < next.watchTargetSec || holdForDomEnd) {
    if (next.isQuickSkipCurrent) {
      lastActionText = 'Быстрый пролистыватель (~1 сек)';
      humanTapPoint = null;
    } else if (settings.humanBehavior.browseCommentsIdle && rng() < 0.08) {
      commentsSheetOpen = !commentsSheetOpen;
      status = commentsSheetOpen ? 'browsing_comments' : status;
      lastActionText = commentsSheetOpen ? 'Читает комментарии' : lastActionText;
      humanTapPoint = { x: 88, y: 66, label: 'Комментарии' };
    } else if (settings.humanBehavior.randomClicksAndPauses && rng() < 0.07) {
      humanTapPoint = {
        x: Math.round(30 + rng() * 40),
        y: Math.round(35 + rng() * 30),
        label: 'Касание экрана',
      };
      lastActionText = 'Имитация паузы / клика';
    } else if (settings.humanBehavior.profilePeeks && rng() < 0.04) {
      humanTapPoint = { x: 88, y: 48, label: 'Профиль автора' };
      lastActionText = 'Просмотр профиля автора';
    } else {
      humanTapPoint = null;
    }

    return {
      account: {
        ...next,
        watchElapsedSec: holdForDomEnd
          ? Math.min(nextElapsed, Math.max(1, next.watchTargetSec - 1))
          : nextElapsed,
        status,
        commentsSheetOpen,
        humanTapPoint,
        lastActionText,
        lastTickAt: Date.now(),
      },
    };
  }

  return completeVideoCycle(
    next,
    targetVideos,
    organicVideos,
    settings,
    existingIps,
    existingHashes,
    rng,
    options
  );
}
