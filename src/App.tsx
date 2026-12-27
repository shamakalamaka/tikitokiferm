import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Smartphone } from 'lucide-react';
import type {
  DailyWatchSchedule,
  GlobalFarmSettings,
  OrganicVideo,
  TargetVideo,
  TikTokAccount,
  VideoEngagementConfig,
} from './types/farm';
import {
  createAccountRecord,
  createInitialAccounts,
  generateUniqueDailySchedule,
  INITIAL_FARM_SETTINGS,
  INITIAL_ORGANIC_VIDEOS,
  INITIAL_TARGET_VIDEOS,
} from './data/seedFarm';
import {
  applyCustomProxyToAccount,
  applyResolvedProxyToAccount,
  PROXY_REGION_OPTIONS,
  rotateAccountIdentity,
} from './utils/fingerprint';
import { parseProxyString } from './utils/excelParser';
import {
  deleteSavedProfileSession,
  executeRealTikTokAction,
  fetchLiveOrganicFeed,
  findWorkingProxy,
  resolveProxyGeo,
  verifySavedProfileSession,
  verifyTikTokCookie,
  verifyTikTokPasswordLogin,
  type AuthVerificationResult,
} from './utils/videoFrame';
import {
  isRealTikTokVideoUrl,
  shouldDispatchAutonomousRealCycle,
  type RealTikTokActionType,
} from './utils/realTikTokActions';
import {
  advanceAccountTick,
  completeVideoCycle,
  isAccountWorking,
  normalizePersistedAccount,
  pickNextVideoAssignment,
  pickRepeatTarget,
  pickVideoWatchPlan,
  pickWatchDurationSec,
} from './utils/simulationEngine';
import { AccountMiniCard } from './components/AccountMiniCard';
import { GlobalBehaviorBar } from './components/GlobalBehaviorBar';
import { GlobalSettingsView } from './components/GlobalSettingsView';
import {
  RightCampaignPanel,
  type AddVideoPayload,
} from './components/RightCampaignPanel';
import { ExpandedDeviceModal } from './components/ExpandedDeviceModal';
import { EngagementSettingsModal } from './components/EngagementSettingsModal';
import {
  BulkAccountModal,
  type AccountAddPayload,
} from './components/BulkAccountModal';
import type { ActiveVideoView } from './components/TikTokViewport';

type TopSectionTab = 'all' | 'paused' | 'settings';

const STORAGE_KEY = 'tokfarm_studio_state_v2';

interface SavedState {
  accounts: TikTokAccount[];
  targetVideos: TargetVideo[];
  organicVideos: OrganicVideo[];
  settings: GlobalFarmSettings;
}

function loadInitialState(): SavedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SavedState>;
      if (
        Array.isArray(parsed.accounts) &&
        Array.isArray(parsed.targetVideos) &&
        parsed.settings
      ) {
        // Strip transient blob: URLs and normalize legacy accounts without authStatus
        const cleanTargets = parsed.targetVideos.map((v) =>
          v.videoSrc?.startsWith('blob:') ? { ...v, videoSrc: undefined } : v
        );
        const normalizedAccounts = parsed.accounts.map((acc) => {
          const normalized = normalizePersistedAccount(acc);
          const inferredRegion =
            normalized.proxy.preferredCountryCode ||
            (normalized.proxy.countryCode &&
            normalized.proxy.countryCode !== 'OWN' &&
            normalized.proxy.countryCode !== 'CUSTOM'
              ? normalized.proxy.countryCode
              : undefined);
          return {
            ...normalized,
            proxy: {
              ...normalized.proxy,
              preferredCountryCode: inferredRegion,
            },
            dailySchedule:
              normalized.dailySchedule ??
              generateUniqueDailySchedule(Math.random, normalized.authStatus === 'authorized'),
          };
        });
        return {
          accounts: normalizedAccounts,
          targetVideos: cleanTargets,
          organicVideos: Array.isArray(parsed.organicVideos)
            ? parsed.organicVideos
            : INITIAL_ORGANIC_VIDEOS,
          settings: {
            ...INITIAL_FARM_SETTINGS,
            ...parsed.settings,
            organicLikePercent:
              typeof parsed.settings.organicLikePercent === 'number'
                ? parsed.settings.organicLikePercent
                : INITIAL_FARM_SETTINGS.organicLikePercent,
            quickSkipPercent:
              typeof parsed.settings.quickSkipPercent === 'number'
                ? parsed.settings.quickSkipPercent
                : INITIAL_FARM_SETTINGS.quickSkipPercent,
            humanBehavior: {
              ...INITIAL_FARM_SETTINGS.humanBehavior,
              ...parsed.settings.humanBehavior,
            },
          },
        };
      }
    }
  } catch {
    // Fallback to clean empty workspace
  }
  return {
    accounts: createInitialAccounts(),
    targetVideos: INITIAL_TARGET_VIDEOS,
    organicVideos: INITIAL_ORGANIC_VIDEOS,
    settings: INITIAL_FARM_SETTINGS,
  };
}

export default function App() {
  const initial = useMemo(() => loadInitialState(), []);

  const [accounts, setAccounts] = useState<TikTokAccount[]>(initial.accounts);
  const [targetVideos, setTargetVideos] = useState<TargetVideo[]>(initial.targetVideos);
  const [organicVideos, setOrganicVideos] = useState<OrganicVideo[]>(initial.organicVideos);
  const [settings, setSettings] = useState<GlobalFarmSettings>(initial.settings);

  const [activeTab, setActiveTab] = useState<TopSectionTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedVideoId, setSelectedVideoId] = useState<string>(
    initial.targetVideos[0]?.id ?? ''
  );
  const [isRightPanelCollapsed, setIsRightPanelCollapsed] = useState(false);

  const [expandedAccountId, setExpandedAccountId] = useState<string | null>(null);
  const [engagementModalOpen, setEngagementModalOpen] = useState(false);
  const [bulkModalOpen, setBulkModalOpen] = useState(false);

  // Refs for stable 1-second parallel simulation loop
  const accountsRef = useRef(accounts);
  const targetVideosRef = useRef(targetVideos);
  const organicVideosRef = useRef(organicVideos);
  const settingsRef = useRef(settings);
  const expandedAccountIdRef = useRef<string | null>(expandedAccountId);
  const hoveredAccountIdRef = useRef<string | null>(null);
  const brokenVideoIdsRef = useRef<Set<string>>(new Set());
  const refreshingFeedRef = useRef(false);
  const seenOrganicUrlsRef = useRef<Set<string>>(new Set());
  const inFlightRealAccountIdsRef = useRef<Set<string>>(new Set());
  const pendingRealQueueCountRef = useRef(0);
  const dispatchedCycleIdsRef = useRef<Set<string>>(new Set());
  const latestPersistRef = useRef<SavedState>({
    accounts: initial.accounts,
    targetVideos: initial.targetVideos,
    organicVideos: initial.organicVideos,
    settings: initial.settings,
  });

  useEffect(() => {
    accountsRef.current = accounts;
  }, [accounts]);

  useEffect(() => {
    targetVideosRef.current = targetVideos;
  }, [targetVideos]);

  useEffect(() => {
    organicVideosRef.current = organicVideos;
  }, [organicVideos]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    expandedAccountIdRef.current = expandedAccountId;
  }, [expandedAccountId]);

  useEffect(() => {
    latestPersistRef.current = { accounts, targetVideos, organicVideos, settings };
  }, [accounts, targetVideos, organicVideos, settings]);

  const replenishOrganicFeedIfNeeded = (triggerAcc?: TikTokAccount, forceNow = false) => {
    if (refreshingFeedRef.current) return;
    const pool = organicVideosRef.current;
    const recentSet = new Set(triggerAcc?.recentVideoIds ?? []);
    if (triggerAcc?.currentVideoId) recentSet.add(triggerAcc.currentVideoId);
    const unseenCount = pool.filter((v) => !recentSet.has(v.id)).length;
    const hasSeedFallbacks = pool.some((v) => v.id.startsWith('org_live_seed_'));

    if (!forceNow && !hasSeedFallbacks && pool.length >= 12 && unseenCount > 6) {
      return;
    }

    refreshingFeedRef.current = true;
    fetchLiveOrganicFeed(true)
      .then((more) => {
        if (more.length === 0) return;
        const freshUrls = new Set(more.map((v) => v.url).filter(Boolean));
        const activeVideoIds = new Set(
          accountsRef.current.map((a) => a.currentVideoId).filter(Boolean)
        );
        const recentAllSet = new Set(
          accountsRef.current.flatMap((a) => a.recentVideoIds ?? [])
        );

        setOrganicVideos((prev) => {
          const customUserVideos = prev.filter(
            (v) => !v.id.startsWith('org_live_') && (!v.url || !freshUrls.has(v.url))
          );
          const keptLive = prev.filter(
            (v) =>
              v.id.startsWith('org_live_') &&
              !v.id.startsWith('org_live_seed_') &&
              (activeVideoIds.has(v.id) || !recentAllSet.has(v.id))
          );
          const keptIds = new Set([...customUserVideos, ...keptLive].map((v) => v.id));
          const keptUrls = new Set(
            [...customUserVideos, ...keptLive].map((v) => v.url).filter(Boolean)
          );

          const unseenAdditions = more.filter(
            (v) =>
              !keptIds.has(v.id) &&
              (!v.url || (!keptUrls.has(v.url) && !seenOrganicUrlsRef.current.has(v.url)))
          );
          const fallbackAdditions =
            unseenAdditions.length >= 6
              ? unseenAdditions
              : more.filter((v) => !keptIds.has(v.id) && (!v.url || !keptUrls.has(v.url)));

          return [...customUserVideos, ...keptLive, ...fallbackAdditions].slice(-45);
        });
      })
      .finally(() => {
        refreshingFeedRef.current = false;
      });
  };

  // Load live TikTok organic feed videos so authorized accounts always have plenty of fresh real videos
  useEffect(() => {
    let active = true;
    const needsFreshFetch =
      organicVideosRef.current.length < 12 ||
      organicVideosRef.current.some((v) => v.id.startsWith('org_live_seed_'));

    fetchLiveOrganicFeed(needsFreshFetch).then((liveVideos) => {
      if (!active || liveVideos.length === 0) return;

      const liveIds = new Set(liveVideos.map((v) => v.id));
      const liveUrls = new Set(liveVideos.map((v) => v.url).filter(Boolean));
      const hasTrendingBatch = liveVideos.some((v) => !v.id.startsWith('org_live_seed_'));

      setOrganicVideos((prev) => {
        const customUserVideos = prev.filter(
          (v) => !v.id.startsWith('org_live_') && (!v.url || !liveUrls.has(v.url))
        );
        return [...liveVideos, ...customUserVideos];
      });

      setAccounts((prev) =>
        prev.map((acc, idx) => {
          if (acc.authStatus !== 'authorized') return acc;
          const hasValidTarget = targetVideosRef.current.some((v) => v.id === acc.currentVideoId);
          const hasValidLiveOrg = liveIds.has(acc.currentVideoId);
          const hasValidCustomOrg = organicVideosRef.current.some(
            (v) => v.id === acc.currentVideoId && !v.id.startsWith('org_live_')
          );
          const stuckOnStaticSeed =
            hasTrendingBatch && acc.currentVideoId.startsWith('org_live_seed_');
          if (
            acc.currentVideoId &&
            !stuckOnStaticSeed &&
            (hasValidTarget || hasValidLiveOrg || hasValidCustomOrg)
          ) {
            return acc;
          }
          const picked = liveVideos[idx % liveVideos.length];
          return {
            ...acc,
            currentVideoId: picked.id,
            isOrganicVideo: true,
            status: acc.status === 'paused' ? 'watching_organic' : acc.status,
            lastActionText: 'Листает ленту «Для вас»',
          };
        })
      );
    });
    return () => {
      active = false;
    };
  }, []);

  // Debounced workspace persistence so 1-second simulation ticks never stall UI/video decoding
  useEffect(() => {
    const saveTimer = window.setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(latestPersistRef.current));
      } catch {
        // Ignore storage quota errors
      }
    }, 2500);
    return () => window.clearTimeout(saveTimer);
  }, [accounts, targetVideos, organicVideos, settings]);

  useEffect(() => {
    const flushSave = () => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(latestPersistRef.current));
      } catch {
        // Ignore storage quota errors
      }
    };
    window.addEventListener('beforeunload', flushSave);
    return () => window.removeEventListener('beforeunload', flushSave);
  }, []);

  // Parallel Farm Engine Tick (runs all active accounts concurrently every 1000ms)
  useEffect(() => {
    const timer = window.setInterval(() => {
      setAccounts((prevAccounts) => {
        if (prevAccounts.length === 0) return prevAccounts;
        const hasAnyVideo =
          targetVideosRef.current.length > 0 || organicVideosRef.current.length > 0;
        if (!hasAnyVideo) return prevAccounts;

        const existingIps = new Set(prevAccounts.map((a) => a.proxy.ip));
        const existingHashes = new Set(prevAccounts.map((a) => a.fingerprint.canvasHash));

        const viewDelta: Record<string, number> = {};
        const likeDelta: Record<string, number> = {};
        const organicLikeDelta: Record<string, number> = {};
        const addedComments: Record<string, TargetVideo['userComments']> = {};

        const nextAccounts = prevAccounts.map((acc) => {
          const isDomActivePlayer =
            acc.id === expandedAccountIdRef.current || acc.id === hoveredAccountIdRef.current;
          const activeVideoObj = acc.isOrganicVideo
            ? (organicVideosRef.current.find((v) => v.id === acc.currentVideoId) ??
                organicVideosRef.current[0])
            : (targetVideosRef.current.find((v) => v.id === acc.currentVideoId) ??
                targetVideosRef.current[0]);
          const activeHasPlayableVideo =
            isDomActivePlayer &&
            Boolean(activeVideoObj?.videoSrc) &&
            !brokenVideoIdsRef.current.has(activeVideoObj?.id ?? '');

          const deferStatsToRealExecution =
            acc.authStatus === 'authorized' &&
            acc.verifiedSession !== false &&
            Boolean(acc.sessionVaultId) &&
            isRealTikTokVideoUrl(activeVideoObj?.url);

          const effect = advanceAccountTick(
            acc,
            targetVideosRef.current,
            organicVideosRef.current,
            settingsRef.current,
            existingIps,
            existingHashes,
            Math.random,
            activeHasPlayableVideo,
            { deferStatsToRealExecution }
          );
          if (effect.viewedTargetVideoId) {
            viewDelta[effect.viewedTargetVideoId] =
              (viewDelta[effect.viewedTargetVideoId] ?? 0) + 1;
          }
          if (effect.likedTargetVideoId) {
            likeDelta[effect.likedTargetVideoId] =
              (likeDelta[effect.likedTargetVideoId] ?? 0) + 1;
          }
          if (effect.likedOrganicVideoId) {
            organicLikeDelta[effect.likedOrganicVideoId] =
              (organicLikeDelta[effect.likedOrganicVideoId] ?? 0) + 1;
          }
          if (effect.commentedTargetVideo) {
            const vid = effect.commentedTargetVideo.videoId;
            if (!addedComments[vid]) addedComments[vid] = [];
            addedComments[vid].push(effect.commentedTargetVideo.comment);
          }
          existingIps.add(effect.account.proxy.ip);
          existingHashes.add(effect.account.fingerprint.canvasHash);
          return effect.account;
        });

        if (
          Object.keys(viewDelta).length > 0 ||
          Object.keys(likeDelta).length > 0 ||
          Object.keys(addedComments).length > 0
        ) {
          setTargetVideos((prevVideos) =>
            prevVideos.map((v) => {
              const dv = viewDelta[v.id] ?? 0;
              const dl = likeDelta[v.id] ?? 0;
              const dc = addedComments[v.id] ?? [];
              if (!dv && !dl && dc.length === 0) return v;
              return {
                ...v,
                stats: {
                  ...v.stats,
                  views: v.stats.views + dv,
                  likes: v.stats.likes + dl,
                  comments: v.stats.comments + dc.length,
                },
                userComments: [...dc, ...v.userComments].slice(0, 40),
              };
            })
          );
        }

        if (Object.keys(organicLikeDelta).length > 0) {
          setOrganicVideos((prevOrganics) =>
            prevOrganics.map((org) => {
              const dl = organicLikeDelta[org.id] ?? 0;
              return dl > 0 ? { ...org, baseLikes: org.baseLikes + dl } : org;
            })
          );
        }

        return nextAccounts;
      });
    }, 1000);

    return () => window.clearInterval(timer);
  }, []);

  // Dispatch real headless TikTok watch/like/comment runs when autonomous cycles finish on real TikTok URLs
  useEffect(() => {
    for (const acc of accounts) {
      const cycle = acc.lastCompletedCycle;
      if (!cycle || dispatchedCycleIdsRef.current.has(cycle.id)) continue;

      const videoUrl = cycle.isOrganic
        ? organicVideosRef.current.find((v) => v.id === cycle.videoId)?.url
        : targetVideosRef.current.find((v) => v.id === cycle.videoId)?.url;

      if (cycle.isOrganic && videoUrl) {
        seenOrganicUrlsRef.current.add(videoUrl);
        if (seenOrganicUrlsRef.current.size > 180) {
          const oldest = seenOrganicUrlsRef.current.values().next().value;
          if (oldest) seenOrganicUrlsRef.current.delete(oldest);
        }
        replenishOrganicFeedIfNeeded(acc);
      }

      const shouldRun = shouldDispatchAutonomousRealCycle({
        authStatus: acc.authStatus,
        verifiedSession: acc.verifiedSession,
        sessionVaultId: acc.sessionVaultId,
        videoUrl,
        isQuickSkip: cycle.isQuickSkip,
        isTargetVideo: !cycle.isOrganic,
        isInFlight: inFlightRealAccountIdsRef.current.has(acc.id),
        pendingQueueLength: pendingRealQueueCountRef.current,
        maxQueueDepth: 6,
      });

      if (!shouldRun || !videoUrl || !acc.sessionVaultId) {
        dispatchedCycleIdsRef.current.add(cycle.id);
        continue;
      }

      dispatchedCycleIdsRef.current.add(cycle.id);
      if (dispatchedCycleIdsRef.current.size > 400) {
        const firstKey = dispatchedCycleIdsRef.current.values().next().value;
        if (firstKey) dispatchedCycleIdsRef.current.delete(firstKey);
      }

      const followUpActions: Array<{ action: 'like' | 'comment'; commentText?: string }> = [];
      if (cycle.liked) followUpActions.push({ action: 'like' });
      if (cycle.commentText) followUpActions.push({ action: 'comment', commentText: cycle.commentText });

      inFlightRealAccountIdsRef.current.add(acc.id);
      pendingRealQueueCountRef.current += 1;

      const accountId = acc.id;
      const sessionVaultId = acc.sessionVaultId;
      const proxyRaw =
        acc.proxy.isCustom || acc.proxy.isAutoPicked ? acc.proxy.customProxyRaw : undefined;
      const isCustomProxy = Boolean(acc.proxy.isCustom);

      setAccounts((prev) =>
        prev.map((item) =>
          item.id === accountId
            ? {
                ...item,
                realActionStatus: {
                  state: 'running',
                  text: 'Выполняет реальный просмотр в TikTok...',
                  updatedAt: Date.now(),
                },
              }
            : item
        )
      );

      void executeRealTikTokAction({
        sessionVaultId,
        sessionBackup: acc.sessionBackup,
        action: 'watch',
        videoUrl,
        watchDurationSec: Math.min(Math.max(3, cycle.watchSec), 10),
        followUpActions: followUpActions.length > 0 ? followUpActions : undefined,
        proxy: proxyRaw,
        isCustomProxy,
        countryCode: acc.proxy.countryCode || acc.proxy.preferredCountryCode,
      })
        .then((res) => {
          setAccounts((prev) =>
            prev.map((item) => {
              if (item.id !== accountId) return item;
              if (res.code === 'SESSION_EXPIRED' || res.code === 'MISSING_VAULT') {
                const isMissing = res.code === 'MISSING_VAULT';
                return {
                  ...item,
                  authStatus: 'logged_out',
                  isAuthorized: false,
                  verifiedSession: false,
                  sessionVaultId: isMissing ? undefined : item.sessionVaultId,
                  sessionBackup: isMissing ? undefined : item.sessionBackup,
                  status: 'paused',
                  authLabel: isMissing
                    ? 'Требуется повторный вход'
                    : 'Сессия истекла — войдите заново',
                  lastActionText: isMissing
                    ? 'Сессия на сервере сброшена — войдите заново'
                    : 'Куки отклонены TikTok',
                  realActionStatus: {
                    state: 'error',
                    text: isMissing
                      ? 'Изолированная сессия на сервере не найдена после перезапуска — войдите в профиль заново (дальше она будет восстанавливаться автоматически).'
                      : res.error || 'Сессия TikTok истекла — войдите заново',
                    updatedAt: Date.now(),
                  },
                };
              }
              if (!res.ok) {
                return {
                  ...item,
                  cookiesCount: res.updatedCookiesCount ?? item.cookiesCount,
                  sessionBackup: res.sessionBackup ?? item.sessionBackup,
                  lastActionText: res.message || 'Действие отклонено TikTok',
                  realActionStatus: {
                    state: 'error',
                    text: res.error || res.message || 'TikTok не подтвердил действие',
                    updatedAt: Date.now(),
                  },
                };
              }
              const followUps = res.followUpResults ?? [];
              const likeConfirmed = followUps.some(
                (f) => f.action === 'like' && f.ok && f.executedOnTikTok
              );
              const commentConfirmed = followUps.some(
                (f) => f.action === 'comment' && f.ok && f.executedOnTikTok
              );
              const subSuccess = followUps.filter((f) => f.ok).map((f) => f.message);
              const summaryText =
                subSuccess.length > 0
                  ? `${res.message || 'Просмотр засчитан'} · ${subSuccess.join(', ')}`
                  : res.message || 'Просмотр засчитан на TikTok';
              return {
                ...item,
                viewsDelivered: item.viewsDelivered + (res.executedOnTikTok ? 1 : 0),
                likesDelivered: item.likesDelivered + (likeConfirmed ? 1 : 0),
                commentsDelivered: item.commentsDelivered + (commentConfirmed ? 1 : 0),
                cookiesCount: res.updatedCookiesCount ?? item.cookiesCount,
                sessionBackup: res.sessionBackup ?? item.sessionBackup,
                lastActionText: summaryText,
                realActionStatus: {
                  state: 'success',
                  text: summaryText,
                  updatedAt: Date.now(),
                },
              };
            })
          );

          if (res.ok && res.executedOnTikTok) {
            const followUps = res.followUpResults ?? [];
            const likeConfirmed = followUps.some(
              (f) => f.action === 'like' && f.ok && f.executedOnTikTok
            );
            const commentConfirmed = followUps.some(
              (f) => f.action === 'comment' && f.ok && f.executedOnTikTok
            );
            if (!cycle.isOrganic) {
              setTargetVideos((prevVideos) =>
                prevVideos.map((v) => {
                  if (v.id !== cycle.videoId) return v;
                  const newComment =
                    commentConfirmed && cycle.commentText
                      ? [
                          {
                            id: `real_c_${Date.now()}`,
                            author: acc.username,
                            text: cycle.commentText,
                            timestamp: 'только что',
                            isFromFarm: true,
                          },
                          ...v.userComments,
                        ].slice(0, 40)
                      : v.userComments;
                  return {
                    ...v,
                    stats: {
                      ...v.stats,
                      views: v.stats.views + 1,
                      likes: v.stats.likes + (likeConfirmed ? 1 : 0),
                      comments: v.stats.comments + (commentConfirmed ? 1 : 0),
                    },
                    userComments: newComment,
                  };
                })
              );
            } else if (likeConfirmed || commentConfirmed) {
              setOrganicVideos((prevOrganics) =>
                prevOrganics.map((org) => {
                  if (org.id !== cycle.videoId) return org;
                  return {
                    ...org,
                    baseLikes: org.baseLikes + (likeConfirmed ? 1 : 0),
                    baseComments: org.baseComments + (commentConfirmed ? 1 : 0),
                  };
                })
              );
            }
          }
        })
        .finally(() => {
          inFlightRealAccountIdsRef.current.delete(accountId);
          pendingRealQueueCountRef.current = Math.max(0, pendingRealQueueCountRef.current - 1);
        });
    }
  }, [accounts]);

  const resolveActiveVideoForAccount = (account: TikTokAccount): ActiveVideoView | null => {
    if (account.isOrganicVideo) {
      const org =
        organicVideos.find((v) => v.id === account.currentVideoId) ?? organicVideos[0];
      if (org) {
        return {
          id: org.id,
          title: org.title,
          authorHandle: org.authorHandle,
          soundTitle: org.soundTitle,
          thumbnailUrl: org.thumbnailUrl,
          videoSrc: org.videoSrc,
          isOrganic: true,
          likesCount: org.baseLikes,
          commentsCount: org.baseComments,
          sharesCount: 42,
          userComments: org.userComments,
        };
      }
    }

    const tv = targetVideos.find((v) => v.id === account.currentVideoId) ?? targetVideos[0];
    if (tv) {
      return {
        id: tv.id,
        title: tv.title,
        authorHandle: tv.authorHandle,
        soundTitle: tv.soundTitle,
        thumbnailUrl: tv.thumbnailUrl,
        videoSrc: tv.videoSrc,
        isOrganic: false,
        likesCount: tv.stats.likes,
        commentsCount: tv.stats.comments,
        sharesCount: tv.stats.shares,
        userComments: tv.userComments,
      };
    }

    const fallbackOrg = organicVideos[0];
    if (!fallbackOrg) return null;

    return {
      id: fallbackOrg.id,
      title: fallbackOrg.title,
      authorHandle: fallbackOrg.authorHandle,
      soundTitle: fallbackOrg.soundTitle,
      thumbnailUrl: fallbackOrg.thumbnailUrl,
      videoSrc: fallbackOrg.videoSrc,
      isOrganic: true,
      likesCount: fallbackOrg.baseLikes,
      commentsCount: fallbackOrg.baseComments,
      sharesCount: 18,
      userComments: fallbackOrg.userComments,
    };
  };

  const filteredAccounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return accounts.filter((acc) => {
      if (activeTab === 'paused' && acc.status !== 'paused' && acc.status !== 'resting') return false;
      if (!q) return true;
      return (
        acc.username.toLowerCase().includes(q) ||
        acc.proxy.ip.toLowerCase().includes(q) ||
        acc.deviceProfile.model.toLowerCase().includes(q)
      );
    });
  }, [accounts, activeTab, searchQuery]);

  const activeAccountsCount = accounts.filter(isAccountWorking).length;
  const totalViewsDelivered = accounts.reduce((sum, a) => sum + a.viewsDelivered, 0);
  const customOverridesCount = accounts.filter(
    (a) => a.organicLikePercent !== undefined || a.quickSkipPercent !== undefined
  ).length;

  const handleStartAll = () => {
    setAccounts((prev) =>
      prev.map((a) =>
        a.authStatus !== 'authorized' || a.verifiedSession === false
          ? a
          : {
              ...a,
              status: a.isOrganicVideo ? 'watching_organic' : 'watching_target',
              lastActionText: 'Запущен в работу',
            }
      )
    );
  };

  const handlePauseAll = () => {
    setAccounts((prev) =>
      prev.map((a) => ({
        ...a,
        status: 'paused',
        lastActionText: 'На паузе',
      }))
    );
  };

  const handleResetProfileOverrides = () => {
    setAccounts((prev) =>
      prev.map((acc) => ({
        ...acc,
        organicLikePercent: undefined,
        quickSkipPercent: undefined,
      }))
    );
  };

  const handleApplyAutoRotateAll = (enabled: boolean, everyVideos: number) => {
    setAccounts((prev) =>
      prev.map((acc) => ({
        ...acc,
        autoRotate: enabled,
        rotateEveryVideos: Math.max(1, everyVideos),
      }))
    );
  };

  const handleTogglePauseAccount = (accountId: string) => {
    setAccounts((prev) =>
      prev.map((acc) => {
        if (acc.id !== accountId || acc.authStatus !== 'authorized' || acc.verifiedSession === false) return acc;
        if (acc.status === 'paused' || acc.status === 'resting') {
          return {
            ...acc,
            status: acc.isOrganicVideo ? 'watching_organic' : 'watching_target',
            dailySchedule: {
              ...acc.dailySchedule,
              sessionRemainingSec:
                acc.dailySchedule.sessionRemainingSec > 0
                  ? acc.dailySchedule.sessionRemainingSec
                  : acc.dailySchedule.sessionDurationMin * 60,
              cooldownRemainingSec: 0,
            },
            lastActionText: 'Возобновлён просмотр',
          };
        }
        return {
          ...acc,
          status: 'paused',
          lastActionText: 'Остановлен вручную',
        };
      })
    );
  };

  const handleUpdateDailySchedule = (
    accountId: string,
    partial: Partial<DailyWatchSchedule>
  ) => {
    setAccounts((prev) =>
      prev.map((acc) =>
        acc.id === accountId
          ? {
              ...acc,
              dailySchedule: {
                ...acc.dailySchedule,
                ...partial,
              },
            }
          : acc
      )
    );
  };

  const handleUpdateOrganicLikePercent = (accountId: string, percent: number | undefined) => {
    setAccounts((prev) =>
      prev.map((acc) =>
        acc.id === accountId
          ? {
              ...acc,
              organicLikePercent:
                percent === undefined ? undefined : Math.max(0, Math.min(100, percent)),
            }
          : acc
      )
    );
  };

  const handleUpdateQuickSkipPercent = (accountId: string, percent: number | undefined) => {
    setAccounts((prev) =>
      prev.map((acc) => {
        if (acc.id !== accountId) return acc;
        const nextPercent =
          percent === undefined ? undefined : Math.max(0, Math.min(100, percent));
        if (nextPercent === 100) {
          return {
            ...acc,
            quickSkipPercent: 100,
            isQuickSkipCurrent: true,
            watchTargetSec: 1,
            watchElapsedSec: 0,
            currentRepeatTarget: 1,
          };
        }
        if (nextPercent === 0) {
          return {
            ...acc,
            quickSkipPercent: 0,
            isQuickSkipCurrent: false,
          };
        }
        return {
          ...acc,
          quickSkipPercent: nextPercent,
        };
      })
    );
  };

  const handleToggleSessionNow = (accountId: string) => {
    setAccounts((prev) =>
      prev.map((acc) => {
        if (acc.id !== accountId || acc.authStatus !== 'authorized' || acc.verifiedSession === false) return acc;
        if (acc.status === 'resting' || acc.status === 'paused') {
          const assignment = pickNextVideoAssignment(
            targetVideosRef.current,
            organicVideosRef.current,
            settingsRef.current,
            acc.currentVideoId
          );
          const plan = pickVideoWatchPlan(settingsRef.current, acc);
          return {
            ...acc,
            currentVideoId: assignment.videoId || acc.currentVideoId,
            isOrganicVideo: assignment.isOrganic,
            watchElapsedSec: 0,
            watchTargetSec: plan.watchTargetSec,
            currentRepeatCount: 1,
            currentRepeatTarget: plan.currentRepeatTarget,
            isQuickSkipCurrent: plan.isQuickSkipCurrent,
            status: assignment.isOrganic ? 'watching_organic' : 'watching_target',
            dailySchedule: {
              ...acc.dailySchedule,
              sessionRemainingSec: acc.dailySchedule.sessionDurationMin * 60,
              cooldownRemainingSec: 0,
              sessionsToday: acc.dailySchedule.sessionsToday + 1,
            },
            lastActionText: 'Запущена сессия просмотра ленты',
          };
        }
        return {
          ...acc,
          status: 'resting',
          dailySchedule: {
            ...acc.dailySchedule,
            sessionRemainingSec: 0,
            cooldownRemainingSec: 30 * 60,
          },
          lastActionText: 'Перерыв между сессиями ленты',
        };
      })
    );
  };

  const handleUpdatePreferredRegion = (accountId: string, countryCode: string) => {
    const clean = countryCode.trim().toUpperCase();
    const isAuto = !clean || clean === 'AUTO';
    const matchedOpt = PROXY_REGION_OPTIONS.find((opt) => opt.code === clean);
    setAccounts((prev) =>
      prev.map((acc) =>
        acc.id === accountId
          ? {
              ...acc,
              proxy: {
                ...acc.proxy,
                preferredCountryCode: isAuto ? undefined : clean,
                preferredCountryName: isAuto ? undefined : matchedOpt?.label || clean,
              },
            }
          : acc
      )
    );
  };

  const handleFindWorkingProxy = async (
    accountId: string,
    overrideCountryCode?: string
  ): Promise<{ ok: boolean; error?: string; proxyLabel?: string }> => {
    const currentAcc = accounts.find((a) => a.id === accountId);
    const desiredRegion = (
      overrideCountryCode ??
      currentAcc?.proxy.preferredCountryCode ??
      'AUTO'
    )
      .trim()
      .toUpperCase();

    const excludeList = currentAcc?.proxy.customProxyRaw
      ? [currentAcc.proxy.customProxyRaw, `${currentAcc.proxy.ip}:${currentAcc.proxy.port}`]
      : [];

    setAccounts((prev) =>
      prev.map((acc) =>
        acc.id === accountId
          ? {
              ...acc,
              lastActionText:
                desiredRegion && desiredRegion !== 'AUTO'
                  ? `Подбор рабочего прокси (${desiredRegion})...`
                  : 'Подбор рабочего прокси...',
            }
          : acc
      )
    );

    const res = await findWorkingProxy({
      countryCode: desiredRegion === 'AUTO' ? undefined : desiredRegion,
      excludeProxies: excludeList,
    });

    if (!res.ok || !res.proxy) {
      setAccounts((prev) =>
        prev.map((acc) =>
          acc.id === accountId
            ? { ...acc, lastActionText: 'Не найден рабочий прокси в регионе' }
            : acc
        )
      );
      return { ok: false, error: res.error || 'Не удалось найти рабочий прокси.' };
    }

    const foundProxy = res.proxy;
    setAccounts((prev) =>
      prev.map((acc) => {
        if (acc.id !== accountId) return acc;
        const withRequested =
          desiredRegion && desiredRegion !== 'AUTO'
            ? { ...foundProxy, requestedCountryCode: desiredRegion }
            : foundProxy;
        return applyResolvedProxyToAccount(acc, withRequested);
      })
    );

    return {
      ok: true,
      proxyLabel: `${foundProxy.ip}:${foundProxy.port} (${foundProxy.countryCode} · ${foundProxy.latencyMs} мс)`,
    };
  };

  const handleUpdateCustomProxy = (
    accountId: string,
    rawProxy: string
  ): { ok: boolean; error?: string } => {
    const trimmed = rawProxy.trim();
    if (!trimmed) {
      void handleFindWorkingProxy(accountId);
      return { ok: true };
    }
    const parsed = parseProxyString(trimmed);
    if (!parsed.valid) {
      return { ok: false, error: parsed.error || 'Некорректный формат прокси.' };
    }
    setAccounts((prev) =>
      prev.map((acc) => (acc.id === accountId ? applyCustomProxyToAccount(acc, parsed) : acc))
    );

    // Resolve and remember real GeoIP country of custom proxy in background
    void resolveProxyGeo(parsed.raw).then((geoRes) => {
      const geo = geoRes.geo;
      if (!geoRes.ok || !geo?.countryCode) return;
      setAccounts((prev) =>
        prev.map((acc) =>
          acc.id === accountId && acc.proxy.customProxyRaw === parsed.raw
            ? {
                ...acc,
                proxy: {
                  ...acc.proxy,
                  country: geo.country,
                  countryCode: geo.countryCode,
                  preferredCountryCode: geo.countryCode,
                  preferredCountryName: geo.country,
                  city: geo.city || acc.proxy.city,
                  isp: geo.isp || acc.proxy.isp,
                },
                lastActionText: `Свой прокси ${parsed.ip} (${geo.countryCode})`,
              }
            : acc
        )
      );
    });

    return { ok: true };
  };

  const handleLoginAccount = async (
    accountId: string,
    credentials: {
      cookie?: string;
      login?: string;
      password?: string;
      proxy?: string;
      preferredCountryCode?: string;
      verifiedAuthResult?: AuthVerificationResult;
    }
  ): Promise<{ ok: boolean; error?: string; code?: string }> => {
    const rawCookie = credentials.cookie?.trim() || '';
    const rawLogin = credentials.login?.trim() || '';
    const rawPass = credentials.password?.trim() || '';
    const preVerified = credentials.verifiedAuthResult;
    const currentAcc = accounts.find((a) => a.id === accountId);

    const explicitProxy = credentials.proxy?.trim() || '';
    const savedRealProxy =
      currentAcc?.proxy.customProxyRaw &&
      (currentAcc.proxy.isCustom || currentAcc.proxy.isAutoPicked)
        ? currentAcc.proxy.customProxyRaw
        : '';
    const proxyToUse = (explicitProxy || savedRealProxy).trim();
    const preferredRegion = (
      credentials.preferredCountryCode?.trim() ||
      currentAcc?.proxy.preferredCountryCode ||
      ''
    ).toUpperCase();

    if (proxyToUse) {
      const parsedProxy = parseProxyString(proxyToUse);
      if (!parsedProxy.valid) {
        return { ok: false, error: parsedProxy.error || 'Некорректный формат прокси.' };
      }
    }

    if (!preVerified && !rawCookie && (!rawLogin || !rawPass)) {
      return { ok: false, error: 'Введите логин (@username или email) и пароль от TikTok.' };
    }

    if (!preVerified) {
      setAccounts((prev) =>
        prev.map((acc) =>
          acc.id === accountId
            ? {
                ...acc,
                authStatus: 'logging_in',
                verifiedSession: false,
                lastActionText: rawCookie
                  ? 'Проверка сессии на сервере TikTok...'
                  : proxyToUse
                    ? 'Вход через прокси и генерация сессии...'
                    : 'Авто-подбор рабочего прокси и вход...',
              }
            : acc
        )
      );
    }

    const authResult = preVerified
      ? preVerified
      : rawCookie
        ? await verifyTikTokCookie(rawCookie, {
            sessionVaultId: currentAcc?.sessionVaultId,
            accountId,
            proxy: proxyToUse || undefined,
            preferredCountryCode:
              preferredRegion && preferredRegion !== 'AUTO' ? preferredRegion : undefined,
          })
        : await verifyTikTokPasswordLogin(rawLogin, rawPass, {
            proxy: proxyToUse || undefined,
            preferredCountryCode:
              preferredRegion && preferredRegion !== 'AUTO' ? preferredRegion : undefined,
            autoPickProxy: true,
            autoFailover: true,
            sessionVaultId: currentAcc?.sessionVaultId,
            accountId,
          });

    if (!authResult.ok || !authResult.verifiedAuth || !authResult.username) {
      setAccounts((prev) =>
        prev.map((acc) => {
          if (acc.id !== accountId) return acc;
          const baseUpdated = authResult.assignedProxy
            ? applyResolvedProxyToAccount(acc, authResult.assignedProxy)
            : acc;
          return {
            ...baseUpdated,
            authStatus: 'logged_out',
            isAuthorized: false,
            verifiedSession: false,
            status: 'paused',
            lastActionText: authResult.assignedProxy
              ? `Вход не выполнен · сохранён прокси ${authResult.assignedProxy.countryCode}`
              : 'Вход отклонён сервером TikTok',
          };
        })
      );
      return {
        ok: false,
        code: authResult.code,
        error: authResult.error || 'Сервер TikTok отклонил авторизацию.',
      };
    }

    const liveOrganics =
      organicVideosRef.current.length === 0 ? await fetchLiveOrganicFeed() : [];

    const availableOrganics =
      organicVideosRef.current.length > 0 ? organicVideosRef.current : liveOrganics;
    if (liveOrganics.length > 0 && organicVideosRef.current.length === 0) {
      setOrganicVideos(liveOrganics);
    }

    const parsedOverrideProxy = explicitProxy ? parseProxyString(explicitProxy) : null;

    setAccounts((prev) =>
      prev.map((acc) => {
        if (acc.id !== accountId) return acc;
        let withProxy = acc;
        if (authResult.assignedProxy) {
          withProxy = applyResolvedProxyToAccount(acc, authResult.assignedProxy);
        } else if (parsedOverrideProxy?.valid) {
          withProxy = applyCustomProxyToAccount(acc, parsedOverrideProxy);
        }
        const assignment = withProxy.currentVideoId
          ? { videoId: withProxy.currentVideoId, isOrganic: withProxy.isOrganicVideo }
          : pickNextVideoAssignment(targetVideosRef.current, availableOrganics, settingsRef.current, '');
        return {
          ...withProxy,
          username: authResult.username!,
          loginIdentifier: rawLogin || authResult.username!,
          displayName: authResult.displayName || authResult.username!.replace(/^@/, ''),
          avatarUrl: authResult.avatarUrl || withProxy.avatarUrl,
          authStatus: 'authorized',
          isAuthorized: true,
          verifiedSession: true,
          sessionVaultId: authResult.sessionVaultId ?? withProxy.sessionVaultId,
          sessionBackup: authResult.sessionBackup ?? withProxy.sessionBackup,
          cookiesCount: authResult.cookiesCount ?? withProxy.cookiesCount,
          cookiesSavedAt: authResult.cookiesSavedAt ?? withProxy.cookiesSavedAt,
          hasPassword: false,
          authLabel: authResult.generatedSession
            ? 'Сессия сгенерирована (TikTok)'
            : 'Вход подтверждён (TikTok Cookie)',
          currentVideoId: assignment.videoId,
          isOrganicVideo: assignment.isOrganic,
          status: assignment.isOrganic ? 'watching_organic' : 'watching_target',
          dailySchedule: {
            ...withProxy.dailySchedule,
            sessionRemainingSec:
              withProxy.dailySchedule.sessionRemainingSec > 0
                ? withProxy.dailySchedule.sessionRemainingSec
                : withProxy.dailySchedule.sessionDurationMin * 60,
            sessionsToday: Math.max(1, withProxy.dailySchedule.sessionsToday),
          },
          lastActionText: assignment.videoId ? 'Смотрит ленту после входа' : 'Сессия активна',
        };
      })
    );

    if (!authResult.assignedProxy && parsedOverrideProxy?.valid) {
      void resolveProxyGeo(parsedOverrideProxy.raw).then((geoRes) => {
        const geo = geoRes.geo;
        if (!geoRes.ok || !geo?.countryCode) return;
        setAccounts((prev) =>
          prev.map((acc) =>
            acc.id === accountId && acc.proxy.customProxyRaw === parsedOverrideProxy.raw
              ? {
                  ...acc,
                  proxy: {
                    ...acc.proxy,
                    country: geo.country,
                    countryCode: geo.countryCode,
                    preferredCountryCode: geo.countryCode,
                    preferredCountryName: geo.country,
                    city: geo.city || acc.proxy.city,
                    isp: geo.isp || acc.proxy.isp,
                  },
                }
              : acc
          )
        );
      });
    }

    return { ok: true };
  };

  const handleVerifySavedSession = async (
    accountId: string
  ): Promise<{ ok: boolean; error?: string; cookiesCount?: number }> => {
    const target = accounts.find((a) => a.id === accountId);
    if (!target?.sessionVaultId) {
      return { ok: false, error: 'У этого профиля ещё нет сохранённых куки.' };
    }
    const res = await verifySavedProfileSession(target.sessionVaultId, target.sessionBackup);
    if (!res.ok || !res.verifiedAuth) {
      const isMissing = res.code === 'MISSING_VAULT';
      setAccounts((prev) =>
        prev.map((acc) =>
          acc.id === accountId
            ? {
                ...acc,
                authStatus: 'logged_out',
                isAuthorized: false,
                verifiedSession: false,
                sessionVaultId: isMissing ? undefined : acc.sessionVaultId,
                sessionBackup: isMissing ? undefined : acc.sessionBackup,
                status: 'paused',
                authLabel: 'Требуется повторный вход',
                lastActionText: isMissing
                  ? 'Сессия на сервере не найдена — войдите заново'
                  : 'Сохранённые куки истекли',
              }
            : acc
        )
      );
      return { ok: false, error: res.error || 'Сохранённые куки профиля истекли.' };
    }

    setAccounts((prev) =>
      prev.map((acc) =>
        acc.id === accountId
          ? {
              ...acc,
              username: res.username || acc.username,
              displayName: res.displayName || acc.displayName,
              avatarUrl: res.avatarUrl || acc.avatarUrl,
              sessionVaultId: res.sessionVaultId ?? acc.sessionVaultId,
              sessionBackup: res.sessionBackup ?? acc.sessionBackup,
              cookiesCount: res.cookiesCount ?? acc.cookiesCount,
              cookiesSavedAt: res.cookiesSavedAt ?? acc.cookiesSavedAt,
              verifiedSession: true,
              lastActionText: 'Сессия куки подтверждена',
            }
          : acc
      )
    );
    return { ok: true, cookiesCount: res.cookiesCount };
  };

  const handleLogoutAccount = (accountId: string) => {
    const target = accounts.find((a) => a.id === accountId);
    if (target?.sessionVaultId) {
      void deleteSavedProfileSession(target.sessionVaultId);
    }
    setAccounts((prev) =>
      prev.map((acc) =>
        acc.id === accountId
          ? {
              ...acc,
              authStatus: 'logged_out',
              isAuthorized: false,
              verifiedSession: false,
              sessionVaultId: undefined,
              sessionBackup: undefined,
              cookiesCount: undefined,
              cookiesSavedAt: undefined,
              status: 'paused',
              authLabel: 'Требуется вход',
              lastActionText: 'Вышел из аккаунта',
            }
          : acc
      )
    );
  };

  const handleRemoveAccount = (accountId: string) => {
    const target = accounts.find((a) => a.id === accountId);
    if (target?.sessionVaultId) {
      void deleteSavedProfileSession(target.sessionVaultId);
    }
    setAccounts((prev) => prev.filter((a) => a.id !== accountId));
    if (expandedAccountId === accountId) {
      setExpandedAccountId(null);
    }
  };

  const handleRotateIdentity = (
    accountId: string,
    opts: { rotateIp?: boolean; rotateFingerprint?: boolean; switchMobileModel?: string } = {
      rotateIp: true,
      rotateFingerprint: true,
    }
  ) => {
    const target = accounts.find((a) => a.id === accountId);
    const rememberedCode = target?.proxy.preferredCountryCode;
    const oldProxyRaw = target?.proxy.customProxyRaw;

    setAccounts((prev) => {
      const existingIps = new Set(prev.map((a) => a.proxy.ip));
      const existingHashes = new Set(prev.map((a) => a.fingerprint.canvasHash));
      return prev.map((acc) => {
        if (acc.id !== accountId) return acc;
        const rotated = rotateAccountIdentity(acc, { ...opts, existingIps, existingHashes });
        if (opts.rotateIp !== false && rememberedCode) {
          return {
            ...rotated,
            proxy: {
              ...rotated.proxy,
              preferredCountryCode: rememberedCode,
              preferredCountryName: acc.proxy.preferredCountryName,
            },
          };
        }
        return rotated;
      });
    });

    if (opts.rotateIp !== false) {
      void findWorkingProxy({
        countryCode: rememberedCode,
        excludeProxies: oldProxyRaw ? [oldProxyRaw] : [],
      }).then((res) => {
        if (!res.ok || !res.proxy) return;
        const foundProxy = res.proxy;
        setAccounts((prev) =>
          prev.map((acc) =>
            acc.id === accountId
              ? applyResolvedProxyToAccount(acc, {
                  ...foundProxy,
                  requestedCountryCode: rememberedCode || foundProxy.countryCode,
                })
              : acc
          )
        );
      });
    }
  };

  const handleRotateAllNow = () => {
    setAccounts((prev) => {
      const existingIps = new Set<string>();
      const existingHashes = new Set<string>();
      return prev.map((acc) => {
        const updated = rotateAccountIdentity(acc, {
          rotateIp: true,
          rotateFingerprint: true,
          existingIps,
          existingHashes,
        });
        existingIps.add(updated.proxy.ip);
        existingHashes.add(updated.fingerprint.canvasHash);
        return updated;
      });
    });
  };

  const handleUpdateAutoRotate = (accountId: string, enabled: boolean, everyVideos: number) => {
    setAccounts((prev) =>
      prev.map((acc) =>
        acc.id === accountId
          ? { ...acc, autoRotate: enabled, rotateEveryVideos: everyVideos }
          : acc
      )
    );
  };

  const resolveCurrentVideoUrl = (acc: TikTokAccount): string | undefined => {
    if (acc.isOrganicVideo) {
      return (
        organicVideos.find((v) => v.id === acc.currentVideoId)?.url ??
        organicVideos[0]?.url
      );
    }
    return (
      targetVideos.find((v) => v.id === acc.currentVideoId)?.url ??
      targetVideos[0]?.url ??
      organicVideos[0]?.url
    );
  };

  const executeManualRealAction = async (
    accountId: string,
    action: RealTikTokActionType,
    extra?: { commentText?: string; onSuccess?: (res: Awaited<ReturnType<typeof executeRealTikTokAction>>) => void }
  ) => {
    const acc = accounts.find((a) => a.id === accountId);
    if (!acc) return;

    if (!acc.sessionVaultId) {
      setAccounts((prev) =>
        prev.map((item) =>
          item.id === accountId
            ? {
                ...item,
                lastActionText: 'Нет сохранённых куки профиля',
                realActionStatus: {
                  state: 'error',
                  text: 'У профиля нет сохранённых куки — войдите заново по QR, паролю или Cookie.',
                  updatedAt: Date.now(),
                },
              }
            : item
        )
      );
      return;
    }

    const videoUrl = resolveCurrentVideoUrl(acc);
    if (!isRealTikTokVideoUrl(videoUrl) || !videoUrl) {
      setAccounts((prev) =>
        prev.map((item) =>
          item.id === accountId
            ? {
                ...item,
                lastActionText: 'Нет прямой ссылки TikTok у ролика',
                realActionStatus: {
                  state: 'error',
                  text: 'У активного ролика нет ссылки TikTok — нельзя отправить действие на TikTok.',
                  updatedAt: Date.now(),
                },
              }
            : item
        )
      );
      return;
    }

    if (inFlightRealAccountIdsRef.current.has(accountId)) {
      setAccounts((prev) =>
        prev.map((item) =>
          item.id === accountId
            ? {
                ...item,
                lastActionText: 'Завершается предыдущее действие — подождите 2–3 сек',
              }
            : item
        )
      );
      return;
    }

    const runningLabelMap: Record<RealTikTokActionType, string> = {
      watch: 'Смотрим видео на TikTok...',
      like: 'Ставим реальный лайк на TikTok...',
      unlike: 'Снимаем лайк на TikTok...',
      bookmark: 'Сохраняем видео в закладки TikTok...',
      unbookmark: 'Удаляем видео из закладок TikTok...',
      comment: 'Отправляем комментарий на TikTok...',
      follow: 'Подписываемся на автора в TikTok...',
      unfollow: 'Отписываемся от автора в TikTok...',
    };

    inFlightRealAccountIdsRef.current.add(accountId);
    pendingRealQueueCountRef.current += 1;

    setAccounts((prev) =>
      prev.map((item) =>
        item.id === accountId
          ? {
              ...item,
              realActionStatus: {
                state: 'running',
                text: runningLabelMap[action],
                updatedAt: Date.now(),
              },
            }
          : item
      )
    );

    const proxyRaw =
      acc.proxy.isCustom || acc.proxy.isAutoPicked ? acc.proxy.customProxyRaw : undefined;

    try {
      const res = await executeRealTikTokAction({
        sessionVaultId: acc.sessionVaultId,
        sessionBackup: acc.sessionBackup,
        action,
        videoUrl,
        commentText: extra?.commentText,
        proxy: proxyRaw,
        isCustomProxy: Boolean(acc.proxy.isCustom),
        countryCode: acc.proxy.countryCode || acc.proxy.preferredCountryCode,
      });

      if (res.code === 'SESSION_EXPIRED' || res.code === 'MISSING_VAULT') {
        const isMissing = res.code === 'MISSING_VAULT';
        setAccounts((prev) =>
          prev.map((item) =>
            item.id === accountId
              ? {
                  ...item,
                  authStatus: 'logged_out',
                  isAuthorized: false,
                  verifiedSession: false,
                  sessionVaultId: isMissing ? undefined : item.sessionVaultId,
                  sessionBackup: isMissing ? undefined : item.sessionBackup,
                  status: 'paused',
                  authLabel: isMissing
                    ? 'Требуется повторный вход'
                    : 'Сессия истекла — войдите заново',
                  lastActionText: isMissing
                    ? 'Сессия на сервере не найдена — войдите заново'
                    : 'Сессия отклонена TikTok',
                  realActionStatus: {
                    state: 'error',
                    text: isMissing
                      ? 'Сессия на сервере была сброшена после перезапуска — войдите в профиль заново (дальше куки будут автоматически сохраняться и восстанавливаться).'
                      : res.error || 'Сохранённые куки истекли — войдите в профиль заново.',
                    updatedAt: Date.now(),
                  },
                }
              : item
          )
        );
        return;
      }

      if (!res.ok || !res.executedOnTikTok) {
        setAccounts((prev) =>
          prev.map((item) =>
            item.id === accountId
              ? {
                  ...item,
                  cookiesCount: res.updatedCookiesCount ?? item.cookiesCount,
                  sessionBackup: res.sessionBackup ?? item.sessionBackup,
                  lastActionText: res.message || 'TikTok отклонил действие',
                  realActionStatus: {
                    state: 'error',
                    text: res.error || res.message || 'TikTok не подтвердил действие.',
                    updatedAt: Date.now(),
                  },
                }
              : item
          )
        );
        return;
      }

      extra?.onSuccess?.(res);
    } finally {
      inFlightRealAccountIdsRef.current.delete(accountId);
      pendingRealQueueCountRef.current = Math.max(0, pendingRealQueueCountRef.current - 1);
    }
  };

  const handleManualLike = (accountId: string) => {
    const acc = accounts.find((a) => a.id === accountId);
    if (!acc) return;
    const willLike = !acc.likedCurrentVideo;
    const targetVideoId = acc.currentVideoId;
    const isOrganic = acc.isOrganicVideo;

    void executeManualRealAction(accountId, willLike ? 'like' : 'unlike', {
      onSuccess: (res) => {
        setAccounts((prev) =>
          prev.map((item) =>
            item.id === accountId
              ? {
                  ...item,
                  likedCurrentVideo: willLike,
                  likesDelivered: willLike ? item.likesDelivered + 1 : item.likesDelivered,
                  cookiesCount: res.updatedCookiesCount ?? item.cookiesCount,
                  sessionBackup: res.sessionBackup ?? item.sessionBackup,
                  lastActionText: res.message || (willLike ? 'Лайк поставлен на TikTok' : 'Лайк снят на TikTok'),
                  realActionStatus: {
                    state: 'success',
                    text: res.message || (willLike ? 'Лайк поставлен на TikTok' : 'Лайк снят на TikTok'),
                    updatedAt: Date.now(),
                  },
                }
              : item
          )
        );

        if (!isOrganic) {
          setTargetVideos((prev) =>
            prev.map((v) =>
              v.id === targetVideoId
                ? {
                    ...v,
                    stats: {
                      ...v.stats,
                      likes: Math.max(0, v.stats.likes + (willLike ? 1 : -1)),
                    },
                  }
                : v
            )
          );
        }
      },
    });
  };

  const handleToggleBookmark = (accountId: string) => {
    const acc = accounts.find((a) => a.id === accountId);
    if (!acc) return;
    const willBookmark = !acc.bookmarkedCurrentVideo;

    void executeManualRealAction(accountId, willBookmark ? 'bookmark' : 'unbookmark', {
      onSuccess: (res) => {
        setAccounts((prev) =>
          prev.map((item) =>
            item.id === accountId
              ? {
                  ...item,
                  bookmarkedCurrentVideo: willBookmark,
                  cookiesCount: res.updatedCookiesCount ?? item.cookiesCount,
                  sessionBackup: res.sessionBackup ?? item.sessionBackup,
                  lastActionText:
                    res.message ||
                    (willBookmark ? 'Добавлено в закладки TikTok' : 'Удалено из закладок TikTok'),
                  realActionStatus: {
                    state: 'success',
                    text:
                      res.message ||
                      (willBookmark ? 'Добавлено в закладки TikTok' : 'Удалено из закладок TikTok'),
                    updatedAt: Date.now(),
                  },
                }
              : item
          )
        );
      },
    });
  };

  const handleManualComment = (accountId: string, text: string) => {
    const acc = accounts.find((a) => a.id === accountId);
    if (!acc) return;
    const cleanText = text.trim();
    if (!cleanText) return;
    const targetVideoId = acc.currentVideoId;
    const isOrganic = acc.isOrganicVideo;

    void executeManualRealAction(accountId, 'comment', {
      commentText: cleanText,
      onSuccess: (res) => {
        const newComment = {
          id: `manual_c_${Date.now()}`,
          author: acc.username,
          text: cleanText,
          timestamp: 'только что',
          isFromFarm: true,
        };

        setAccounts((prev) =>
          prev.map((item) =>
            item.id === accountId
              ? {
                  ...item,
                  commentsDelivered: item.commentsDelivered + 1,
                  cookiesCount: res.updatedCookiesCount ?? item.cookiesCount,
                  sessionBackup: res.sessionBackup ?? item.sessionBackup,
                  lastActionText: res.message || 'Комментарий опубликован на TikTok',
                  realActionStatus: {
                    state: 'success',
                    text: res.message || 'Комментарий опубликован на TikTok',
                    updatedAt: Date.now(),
                  },
                }
              : item
          )
        );

        if (isOrganic) {
          setOrganicVideos((prev) =>
            prev.map((org) =>
              org.id === targetVideoId
                ? {
                    ...org,
                    baseComments: org.baseComments + 1,
                    userComments: [newComment, ...org.userComments],
                  }
                : org
            )
          );
        } else {
          setTargetVideos((prev) =>
            prev.map((v) =>
              v.id === targetVideoId
                ? {
                    ...v,
                    stats: { ...v.stats, comments: v.stats.comments + 1 },
                    userComments: [newComment, ...v.userComments],
                  }
                : v
            )
          );
        }
      },
    });
  };

  const handleVideoDurationDetected = (accountId: string, durationSec: number) => {
    setAccounts((prev) =>
      prev.map((acc) =>
        acc.id === accountId && !acc.isQuickSkipCurrent && acc.watchTargetSec !== durationSec
          ? { ...acc, watchTargetSec: Math.max(3, durationSec) }
          : acc
      )
    );
  };

  const handleVideoEnded = (accountId: string) => {
    setAccounts((prev) => {
      const existingIps = new Set(prev.map((a) => a.proxy.ip));
      const existingHashes = new Set(prev.map((a) => a.fingerprint.canvasHash));
      const viewDelta: Record<string, number> = {};
      const likeDelta: Record<string, number> = {};
      const organicLikeDelta: Record<string, number> = {};
      const addedComments: Record<string, TargetVideo['userComments']> = {};

      const next = prev.map((acc) => {
        if (acc.id !== accountId || acc.authStatus !== 'authorized' || acc.status === 'paused' || acc.status === 'resting') {
          return acc;
        }
        const effect = completeVideoCycle(
          acc,
          targetVideosRef.current,
          organicVideosRef.current,
          settingsRef.current,
          existingIps,
          existingHashes
        );
        if (effect.viewedTargetVideoId) {
          viewDelta[effect.viewedTargetVideoId] = (viewDelta[effect.viewedTargetVideoId] ?? 0) + 1;
        }
        if (effect.likedTargetVideoId) {
          likeDelta[effect.likedTargetVideoId] = (likeDelta[effect.likedTargetVideoId] ?? 0) + 1;
        }
        if (effect.likedOrganicVideoId) {
          organicLikeDelta[effect.likedOrganicVideoId] =
            (organicLikeDelta[effect.likedOrganicVideoId] ?? 0) + 1;
        }
        if (effect.commentedTargetVideo) {
          const vid = effect.commentedTargetVideo.videoId;
          if (!addedComments[vid]) addedComments[vid] = [];
          addedComments[vid].push(effect.commentedTargetVideo.comment);
        }
        return effect.account;
      });

      if (
        Object.keys(viewDelta).length > 0 ||
        Object.keys(likeDelta).length > 0 ||
        Object.keys(addedComments).length > 0
      ) {
        setTargetVideos((prevVideos) =>
          prevVideos.map((v) => {
            const dv = viewDelta[v.id] ?? 0;
            const dl = likeDelta[v.id] ?? 0;
            const dc = addedComments[v.id] ?? [];
            if (!dv && !dl && dc.length === 0) return v;
            return {
              ...v,
              stats: {
                ...v.stats,
                views: v.stats.views + dv,
                likes: v.stats.likes + dl,
                comments: v.stats.comments + dc.length,
              },
              userComments: [...dc, ...v.userComments].slice(0, 40),
            };
          })
        );
      }

      if (Object.keys(organicLikeDelta).length > 0) {
        setOrganicVideos((prevOrganics) =>
          prevOrganics.map((org) => {
            const dl = organicLikeDelta[org.id] ?? 0;
            return dl > 0 ? { ...org, baseLikes: org.baseLikes + dl } : org;
          })
        );
      }

      return next;
    });
  };

  const handleManualSwipeNext = (accountId: string) => {
    const targetAcc = accounts.find((a) => a.id === accountId);
    if (targetAcc?.isOrganicVideo && targetAcc.currentVideoId) {
      const currentOrg = organicVideos.find((v) => v.id === targetAcc.currentVideoId);
      if (currentOrg?.url) {
        seenOrganicUrlsRef.current.add(currentOrg.url);
      }
    }
    replenishOrganicFeedIfNeeded(targetAcc);

    setAccounts((prev) =>
      prev.map((acc) => {
        if (acc.id !== accountId) return acc;
        const nextRecentIds = acc.currentVideoId
          ? [...(acc.recentVideoIds ?? []).filter((id) => id !== acc.currentVideoId), acc.currentVideoId].slice(-60)
          : acc.recentVideoIds ?? [];
        const nextAssignment = pickNextVideoAssignment(
          targetVideos,
          organicVideos,
          settings,
          acc.currentVideoId,
          Math.random,
          nextRecentIds
        );
        return {
          ...acc,
          currentVideoId: nextAssignment.videoId,
          isOrganicVideo: nextAssignment.isOrganic,
          recentVideoIds: nextRecentIds,
          watchElapsedSec: 0,
          watchTargetSec: pickWatchDurationSec(settings.watchMinSec, settings.watchMaxSec, 15),
          currentRepeatCount: 1,
          currentRepeatTarget: pickRepeatTarget(Boolean(settings.humanBehavior.rewatchVideos)),
          isQuickSkipCurrent: false,
          likedCurrentVideo: false,
          bookmarkedCurrentVideo: false,
          followedCurrentAuthor: false,
          status: nextAssignment.isOrganic ? 'watching_organic' : 'watching_target',
          lastActionText: 'Перелистнул на следующее видео',
        };
      })
    );
  };

  const handleManualSwipePrev = (accountId: string) => {
    setAccounts((prev) =>
      prev.map((acc) => {
        if (acc.id !== accountId) return acc;
        const history = acc.recentVideoIds ?? [];
        let prevVideoId = '';
        let prevIsOrganic = acc.isOrganicVideo;
        let nextHistory = history;

        for (let i = history.length - 1; i >= 0; i--) {
          const candidateId = history[i];
          if (organicVideos.some((v) => v.id === candidateId)) {
            prevVideoId = candidateId;
            prevIsOrganic = true;
            nextHistory = history.slice(0, i);
            break;
          }
          if (targetVideos.some((v) => v.id === candidateId)) {
            prevVideoId = candidateId;
            prevIsOrganic = false;
            nextHistory = history.slice(0, i);
            break;
          }
        }

        if (!prevVideoId) {
          const pool = acc.isOrganicVideo && organicVideos.length > 0 ? organicVideos : targetVideos;
          if (pool.length === 0) return acc;
          const idx = pool.findIndex((v) => v.id === acc.currentVideoId);
          const prevIdx = idx <= 0 ? pool.length - 1 : idx - 1;
          prevVideoId = pool[prevIdx].id;
          prevIsOrganic = pool === organicVideos;
        }

        return {
          ...acc,
          currentVideoId: prevVideoId,
          isOrganicVideo: prevIsOrganic,
          recentVideoIds: nextHistory,
          watchElapsedSec: 0,
          watchTargetSec: pickWatchDurationSec(settings.watchMinSec, settings.watchMaxSec, 15),
          currentRepeatCount: 1,
          currentRepeatTarget: 1,
          isQuickSkipCurrent: false,
          likedCurrentVideo: false,
          bookmarkedCurrentVideo: false,
          followedCurrentAuthor: false,
          status: prevIsOrganic ? 'watching_organic' : 'watching_target',
          lastActionText: 'Вернулся к предыдущему видео',
        };
      })
    );
  };

  const handleToggleFollow = (accountId: string) => {
    const acc = accounts.find((a) => a.id === accountId);
    if (!acc) return;
    const willFollow = !acc.followedCurrentAuthor;

    void executeManualRealAction(accountId, willFollow ? 'follow' : 'unfollow', {
      onSuccess: (res) => {
        setAccounts((prev) =>
          prev.map((item) =>
            item.id === accountId
              ? {
                  ...item,
                  followedCurrentAuthor: willFollow,
                  cookiesCount: res.updatedCookiesCount ?? item.cookiesCount,
                  sessionBackup: res.sessionBackup ?? item.sessionBackup,
                  lastActionText:
                    res.message || (willFollow ? 'Подписался на автора в TikTok' : 'Отписался от автора в TikTok'),
                  realActionStatus: {
                    state: 'success',
                    text:
                      res.message || (willFollow ? 'Подписался на автора в TikTok' : 'Отписался от автора в TikTok'),
                    updatedAt: Date.now(),
                  },
                }
              : item
          )
        );
      },
    });
  };

  const handleBulkAddAccounts = (inputs: AccountAddPayload[], preferredModel?: string) => {
    const existingIps = new Set(accounts.map((a) => a.proxy.ip));
    const existingHashes = new Set(accounts.map((a) => a.fingerprint.canvasHash));

    const created = inputs.map((item, idx) => {
      const assignment = pickNextVideoAssignment(
        targetVideos,
        organicVideos,
        settings,
        targetVideos.length > 0
          ? (targetVideos[idx % targetVideos.length]?.id ?? '')
          : (organicVideos[(idx + 1) % Math.max(1, organicVideos.length)]?.id ?? '')
      );
      const resolvedVideoId =
        assignment.videoId ||
        targetVideos[0]?.id ||
        organicVideos[idx % Math.max(1, organicVideos.length)]?.id ||
        '';
      return createAccountRecord(
        {
          username: item.username,
          loginIdentifier: item.loginIdentifier,
          displayName: item.displayName,
          avatarUrl: item.avatarUrl,
          authLabel: item.authLabel,
          authStatus: item.authStatus,
          verifiedSession: item.verifiedSession ?? false,
          sessionVaultId: item.sessionVaultId,
          sessionBackup: item.sessionBackup,
          cookiesCount: item.cookiesCount,
          cookiesSavedAt: item.cookiesSavedAt,
          hasPassword: item.hasPassword,
          customIp: item.proxyIp,
          customProxyRaw: item.proxyRaw,
          preferredCountryCode: item.preferredCountryCode,
          resolvedProxy: item.assignedProxy,
          preferredModel,
          initialVideoId: resolvedVideoId,
          isOrganic: targetVideos.length === 0 ? true : assignment.isOrganic,
          watchTargetSec: pickWatchDurationSec(settings.watchMinSec, settings.watchMaxSec, 15),
        },
        existingIps,
        existingHashes
      );
    });

    setAccounts((prev) => [...created, ...prev]);

    // In background: resolve GeoIP for custom proxies OR auto-pick a live working proxy for profiles without one
    for (let i = 0; i < created.length; i++) {
      const acc = created[i];
      const payload = inputs[i];
      if (payload.proxyRaw && !payload.assignedProxy) {
        void resolveProxyGeo(payload.proxyRaw).then((geoRes) => {
          const geo = geoRes.geo;
          if (!geoRes.ok || !geo?.countryCode) return;
          setAccounts((prev) =>
            prev.map((a) =>
              a.id === acc.id
                ? {
                    ...a,
                    proxy: {
                      ...a.proxy,
                      country: geo.country,
                      countryCode: geo.countryCode,
                      preferredCountryCode: geo.countryCode,
                      preferredCountryName: geo.country,
                      city: geo.city || a.proxy.city,
                      isp: geo.isp || a.proxy.isp,
                    },
                  }
                : a
            )
          );
        });
      } else if (!payload.proxyRaw && !payload.assignedProxy) {
        void findWorkingProxy({
          countryCode: payload.preferredCountryCode,
        }).then((res) => {
          if (!res.ok || !res.proxy) return;
          const foundProxy = res.proxy;
          setAccounts((prev) =>
            prev.map((a) =>
              a.id === acc.id
                ? applyResolvedProxyToAccount(a, {
                    ...foundProxy,
                    requestedCountryCode: payload.preferredCountryCode || foundProxy.countryCode,
                  })
                : a
            )
          );
        });
      }
    }
  };

  const handleAddTargetVideo = (input: AddVideoPayload) => {
    const newId = `tv_${Date.now()}`;
    const newVideo: TargetVideo = {
      id: newId,
      url: input.url,
      title: input.title,
      authorHandle: input.authorHandle,
      soundTitle: `Оригинальный звук — ${input.authorHandle}`,
      thumbnailUrl: input.thumbnailUrl,
      videoSrc: input.videoSrc,
      durationSec: input.durationSec ?? 20,
      stats: { views: 0, likes: 0, comments: 0, shares: 0 },
      engagement: {
        likesEnabled: true,
        likePercent: 40,
        commentsEnabled: true,
        commentPercent: 20,
        randomizationPercent: 15,
        commentsPool: ['Крутое видео!', 'Топ контент, сохранил себе'],
      },
      userComments: [],
    };

    setTargetVideos((prev) => [newVideo, ...prev]);
    setSelectedVideoId(newId);

    // Assign any waiting accounts without an active video immediately
    setAccounts((prev) =>
      prev.map((acc) =>
        !acc.currentVideoId
          ? {
              ...acc,
              currentVideoId: newId,
              isOrganicVideo: false,
              watchElapsedSec: 0,
              watchTargetSec: pickWatchDurationSec(settings.watchMinSec, settings.watchMaxSec, 15),
              lastActionText: 'Смотрит целевое видео',
            }
          : acc
      )
    );
  };

  const handleAddOrganicVideo = (input: AddVideoPayload) => {
    const newOrg: OrganicVideo = {
      id: `org_${Date.now()}`,
      url: input.url,
      title: input.title,
      authorHandle: input.authorHandle,
      soundTitle: `Оригинальный звук — ${input.authorHandle}`,
      thumbnailUrl: input.thumbnailUrl,
      videoSrc: input.videoSrc,
      durationSec: input.durationSec ?? 18,
      baseLikes: 1200,
      baseComments: 45,
      userComments: [],
    };
    setOrganicVideos((prev) => [newOrg, ...prev]);
  };

  const handleRemoveTargetVideo = (videoId: string) => {
    setTargetVideos((prev) => {
      const next = prev.filter((v) => v.id !== videoId);
      if (selectedVideoId === videoId) {
        setSelectedVideoId(next[0]?.id ?? '');
      }
      return next;
    });
  };

  const handleUpdateVideoEngagement = (videoId: string, config: VideoEngagementConfig) => {
    setTargetVideos((prev) =>
      prev.map((v) => (v.id === videoId ? { ...v, engagement: config } : v))
    );
  };

  const expandedAccount = expandedAccountId
    ? accounts.find((a) => a.id === expandedAccountId) ?? null
    : null;

  return (
    <div className="min-h-screen bg-[#0B0D12] text-[#F2F4F8] flex flex-col">
      {/* Clean 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-4 sm:gap-8 border-b border-white/[0.08] bg-[#0B0D12]/95 px-4 sm:px-6 py-3 backdrop-blur-md">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('all');
          }}
          className="text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
        >
          TokFarm Studio
        </a>

        <nav aria-label="Разделы и фильтр устройств" className="flex items-center gap-5 sm:gap-6 text-sm font-medium">
          {(
            [
              { id: 'all', label: 'Все устройства' },
              { id: 'paused', label: 'На паузе' },
              { id: 'settings', label: 'Настройки' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`whitespace-nowrap shrink-0 pb-1 transition-colors border-b-2 ${
                activeTab === tab.id
                  ? 'border-[#FE2C55] text-white'
                  : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            onClick={() => setBulkModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#FE2C55] px-4 py-2 text-xs font-semibold text-white hover:bg-[#e52349] transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Загрузить аккаунты</span>
          </button>
        </div>
      </header>

      {/* Main Workspace (compresses right panel into shimmering button when collapsed) */}
      <main
        className={`mx-auto w-full max-w-[1600px] flex-1 p-4 lg:p-5 grid grid-cols-1 gap-5 items-start ${
          isRightPanelCollapsed ? 'lg:grid-cols-[1fr_auto]' : 'lg:grid-cols-[1fr_390px]'
        }`}
      >
        {/* Left/Center Column: Either Dedicated Settings Tab OR Clean Devices Toolbar + Grid */}
        {activeTab === 'settings' ? (
          <div className="min-w-0">
            <GlobalSettingsView
              settings={settings}
              accountsCount={accounts.length}
              activeAccountsCount={activeAccountsCount}
              customOverridesCount={customOverridesCount}
              onUpdateSettings={(partial) => setSettings((prev) => ({ ...prev, ...partial }))}
              onStartAll={handleStartAll}
              onPauseAll={handlePauseAll}
              onRotateAllNow={handleRotateAllNow}
              onResetProfileOverrides={handleResetProfileOverrides}
              onApplyAutoRotateAll={handleApplyAutoRotateAll}
              onResetDefaultSettings={() => setSettings(INITIAL_FARM_SETTINGS)}
              onBackToDevices={() => setActiveTab('all')}
            />
          </div>
        ) : (
          <div className="space-y-4 min-w-0">
            <GlobalBehaviorBar
              searchQuery={searchQuery}
              totalAccounts={accounts.length}
              activeAccounts={activeAccountsCount}
              totalViewsDelivered={totalViewsDelivered}
              onSearchChange={setSearchQuery}
              onStartAll={handleStartAll}
              onPauseAll={handlePauseAll}
              onRotateAllNow={handleRotateAllNow}
            />

            {/* Account Farm Mini-Windows Grid */}
            {accounts.length === 0 ? (
              <div
                data-testid="empty-accounts-state"
                className="rounded-2xl bg-[#13161E] border border-white/[0.08] p-12 text-center space-y-3"
              >
                <Smartphone className="h-9 w-9 text-slate-500 mx-auto" />
                <h1 className="text-base font-bold text-white">
                  Нет загруженных аккаунтов
                </h1>
                <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
                  В разделе «Все устройства» отображаются добавленные аккаунты фермы. Загрузите профили по логину и паролю (и своим прокси при желании) — сессия создастся автоматически.
                </p>
                <button
                  type="button"
                  onClick={() => setBulkModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#FE2C55] px-4 py-2 text-xs font-semibold text-white hover:bg-[#e52349] transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Загрузить реальные аккаунты</span>
                </button>
              </div>
            ) : filteredAccounts.length === 0 ? (
              <div className="rounded-2xl bg-[#13161E] border border-white/[0.08] p-12 text-center space-y-3">
                <Smartphone className="h-8 w-8 text-slate-500 mx-auto" />
                <p className="text-sm font-medium text-white">Аккаунты по фильтру не найдены</p>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('all');
                    setSearchQuery('');
                  }}
                  className="rounded-lg bg-white/10 px-4 py-2 text-xs font-medium text-white hover:bg-white/15"
                >
                  Сбросить фильтр
                </button>
              </div>
            ) : (
              <section
                aria-label="Параллельная сетка мобильных устройств"
                data-testid="accounts-grid"
                className={`grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3.5 ${
                  isRightPanelCollapsed
                    ? 'xl:grid-cols-6 2xl:grid-cols-8'
                    : 'xl:grid-cols-5 2xl:grid-cols-6'
                }`}
              >
                {filteredAccounts.map((acc) => (
                  <AccountMiniCard
                    key={acc.id}
                    account={acc}
                    video={resolveActiveVideoForAccount(acc)}
                    onExpand={(id) => setExpandedAccountId(id)}
                    onTogglePause={handleTogglePauseAccount}
                    onQuickRotate={(id) => handleRotateIdentity(id)}
                    onRemove={handleRemoveAccount}
                    onHoverChange={(id, hovered) => {
                      hoveredAccountIdRef.current = hovered ? id : hoveredAccountIdRef.current === id ? null : hoveredAccountIdRef.current;
                    }}
                    onVideoEnded={handleVideoEnded}
                    onVideoDurationDetected={handleVideoDurationDetected}
                  />
                ))}
              </section>
            )}
          </div>
        )}

        {/* Right Column (or Shimmering Iridescent Floating Button when collapsed) */}
        <RightCampaignPanel
          targetVideos={targetVideos}
          organicVideos={organicVideos}
          selectedVideoId={selectedVideoId}
          settings={settings}
          isCollapsed={isRightPanelCollapsed}
          onToggleCollapse={() => setIsRightPanelCollapsed((prev) => !prev)}
          onSelectVideo={(id) => setSelectedVideoId(id)}
          onAddTargetVideo={handleAddTargetVideo}
          onAddOrganicVideo={handleAddOrganicVideo}
          onRemoveTargetVideo={handleRemoveTargetVideo}
          onOpenEngagementModal={(vidId) => {
            if (vidId) setSelectedVideoId(vidId);
            setEngagementModalOpen(true);
          }}
          onUpdateSettings={(partial) => setSettings((prev) => ({ ...prev, ...partial }))}
        />
      </main>

      {/* 2x Enlarged Interactive Device Window */}
      {expandedAccount && (
        <ExpandedDeviceModal
          account={expandedAccount}
          video={resolveActiveVideoForAccount(expandedAccount)}
          onClose={() => setExpandedAccountId(null)}
          onToggleLike={handleManualLike}
          onToggleBookmark={handleToggleBookmark}
          onAddComment={handleManualComment}
          onSwipeNext={handleManualSwipeNext}
          onSwipePrev={handleManualSwipePrev}
          onToggleFollow={handleToggleFollow}
          onRotateIdentity={handleRotateIdentity}
          onUpdateAutoRotate={handleUpdateAutoRotate}
          onLoginAccount={handleLoginAccount}
          onUpdateCustomProxy={handleUpdateCustomProxy}
          onFindWorkingProxy={handleFindWorkingProxy}
          onUpdatePreferredRegion={handleUpdatePreferredRegion}
          onVerifySavedSession={handleVerifySavedSession}
          onLogoutAccount={handleLogoutAccount}
          onUpdateDailySchedule={handleUpdateDailySchedule}
          globalOrganicLikePercent={settings.organicLikePercent}
          onUpdateOrganicLikePercent={handleUpdateOrganicLikePercent}
          globalQuickSkipPercent={settings.quickSkipPercent}
          onUpdateQuickSkipPercent={handleUpdateQuickSkipPercent}
          onToggleSessionNow={handleToggleSessionNow}
          onVideoEnded={handleVideoEnded}
          onVideoDurationDetected={handleVideoDurationDetected}
          onVideoPlaybackFailed={(videoId) => brokenVideoIdsRef.current.add(videoId)}
        />
      )}

      {/* Per-Video Engagement Settings Mini-Window */}
      {engagementModalOpen && (
        <EngagementSettingsModal
          videos={targetVideos}
          selectedVideoId={selectedVideoId}
          onSelectVideo={(id) => setSelectedVideoId(id)}
          onUpdateEngagement={handleUpdateVideoEngagement}
          onClose={() => setEngagementModalOpen(false)}
        />
      )}

      {/* Real Account Loader Modal */}
      {bulkModalOpen && (
        <BulkAccountModal
          onAddAccounts={handleBulkAddAccounts}
          onClose={() => setBulkModalOpen(false)}
        />
      )}
    </div>
  );
}
