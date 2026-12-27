export type MobileOS = 'iOS' | 'Android';

export interface MobileDeviceProfile {
  model: string;
  brand: string;
  os: MobileOS;
  osVersion: string;
  screenWidth: number;
  screenHeight: number;
  dpr: number;
  userAgent: string;
  webglVendor: string;
  webglRenderer: string;
  maxTouchPoints: number;
  sensors: {
    gyroscope: boolean;
    accelerometer: boolean;
    batteryLevel: number;
    charging: boolean;
  };
}

export interface DeviceFingerprint {
  id: string;
  canvasHash: string;
  audioHash: string;
  webglHash: string;
  advertisingId: string;
  macAddress: string;
  timezone: string;
  locale: string;
  deviceMemoryGb: number;
  cpuCores: number;
  generatedAt: number;
}

export interface ProxyConfig {
  ip: string;
  port: number;
  protocol: 'SOCKS5' | 'HTTP';
  country: string;
  countryCode: string;
  city: string;
  isp: string;
  latencyMs: number;
  username?: string;
  password?: string;
  customProxyRaw?: string;
  isCustom?: boolean;
  isAutoPicked?: boolean;
  preferredCountryCode?: string;
  preferredCountryName?: string;
  lastCheckedAt?: number;
}

export type AccountStatus =
  | 'watching_target'
  | 'watching_organic'
  | 'liking'
  | 'commenting'
  | 'browsing_comments'
  | 'rotating'
  | 'resting'
  | 'paused';

export interface DailyWatchSchedule {
  enabled: boolean;
  targetMinutesPerDay: number;
  watchedSecondsToday: number;
  sessionDurationMin: number;
  sessionRemainingSec: number;
  cooldownRemainingSec: number;
  sessionsToday: number;
  scheduleDate: string;
}

export interface VideoCommentItem {
  id: string;
  author: string;
  text: string;
  timestamp: string;
  isFromFarm?: boolean;
}

export interface VideoEngagementConfig {
  likesEnabled: boolean;
  likePercent: number;
  commentsEnabled: boolean;
  commentPercent: number;
  randomizationPercent: number;
  commentsPool: string[];
}

export interface TargetVideo {
  id: string;
  url: string;
  title: string;
  authorHandle: string;
  soundTitle: string;
  thumbnailUrl: string;
  videoSrc?: string;
  durationSec: number;
  stats: {
    views: number;
    likes: number;
    comments: number;
    shares: number;
  };
  engagement: VideoEngagementConfig;
  userComments: VideoCommentItem[];
}

export interface OrganicVideo {
  id: string;
  url?: string;
  title: string;
  authorHandle: string;
  soundTitle: string;
  thumbnailUrl: string;
  videoSrc?: string;
  durationSec: number;
  baseLikes: number;
  baseComments: number;
  userComments: VideoCommentItem[];
}

export interface TikTokAccount {
  id: string;
  username: string;
  loginIdentifier?: string;
  displayName: string;
  avatarUrl?: string;
  isAuthorized: boolean;
  authStatus: 'logged_out' | 'logging_in' | 'authorized';
  verifiedSession?: boolean;
  hasPassword?: boolean;
  authLabel: string;
  sessionVaultId?: string;
  sessionBackup?: import('../utils/profileSessionVault').ProfileSessionBackup;
  cookiesCount?: number;
  cookiesSavedAt?: number;
  deviceProfile: MobileDeviceProfile;
  fingerprint: DeviceFingerprint;
  proxy: ProxyConfig;
  autoRotate: boolean;
  rotateEveryVideos: number;
  videosSinceRotation: number;
  status: AccountStatus;
  currentVideoId: string;
  isOrganicVideo: boolean;
  watchElapsedSec: number;
  watchTargetSec: number;
  currentRepeatCount: number;
  currentRepeatTarget: number;
  viewsDelivered: number;
  likesDelivered: number;
  commentsDelivered: number;
  lastActionText: string;
  likedCurrentVideo: boolean;
  bookmarkedCurrentVideo?: boolean;
  followedCurrentAuthor: boolean;
  commentsSheetOpen: boolean;
  humanTapPoint: { x: number; y: number; label: string } | null;
  dailySchedule: DailyWatchSchedule;
  organicLikePercent?: number;
  quickSkipPercent?: number;
  isQuickSkipCurrent?: boolean;
  recentVideoIds?: string[];
  realActionStatus?: {
    state: 'idle' | 'running' | 'success' | 'error';
    text: string;
    updatedAt: number;
  };
  lastCompletedCycle?: {
    id: string;
    videoId: string;
    isOrganic: boolean;
    liked: boolean;
    commentText?: string;
    watchSec: number;
    isQuickSkip: boolean;
  };
  lastTickAt: number;
}

export interface HumanBehaviorSettings {
  randomClicksAndPauses: boolean;
  naturalSwipes: boolean;
  browseCommentsIdle: boolean;
  profilePeeks: boolean;
  rewatchVideos: boolean;
}

export interface GlobalFarmSettings {
  watchMinSec: number;
  watchMaxSec: number;
  organicMixEnabled: boolean;
  organicRatioPercent: number;
  organicLikePercent: number;
  quickSkipPercent: number;
  humanBehavior: HumanBehaviorSettings;
  autoRotationIntervalSec: number;
}
