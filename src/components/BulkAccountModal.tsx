import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  QrCode,
  RefreshCw,
  Square,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { getAvailableMobileModels, PROXY_REGION_OPTIONS } from '../utils/fingerprint';
import {
  parseAccountsFromBuffer,
  parseBulkAccountsText,
  parseProxyPoolText,
  parseProxyString,
  type ParsedAccountInput,
} from '../utils/excelParser';
import {
  cancelTikTokQrLogin,
  lookupTikTokAccount,
  pollTikTokQrStatus,
  startTikTokQrLogin,
  verifyTikTokCookie,
  verifyTikTokPasswordLogin,
  type AssignedProxyPayload,
  type QrRouteInfo,
} from '../utils/videoFrame';
import { ZoomableQrBox } from './ZoomableQrBox';

export interface AccountAddPayload extends ParsedAccountInput {
  avatarUrl?: string;
  loginIdentifier?: string;
  authStatus?: 'logged_out' | 'logging_in' | 'authorized';
  verifiedSession?: boolean;
  sessionVaultId?: string;
  sessionBackup?: import('../utils/profileSessionVault').ProfileSessionBackup;
  cookiesCount?: number;
  cookiesSavedAt?: number;
  preferredCountryCode?: string;
  assignedProxy?: AssignedProxyPayload;
}

interface BulkAccountModalProps {
  onAddAccounts: (accounts: AccountAddPayload[], preferredModel?: string) => void;
  onClose: () => void;
}

export const BulkAccountModal: React.FC<BulkAccountModalProps> = ({
  onAddAccounts,
  onClose,
}) => {
  const [mode, setMode] = useState<'single' | 'list'>('single');
  const [singleAuthMethod, setSingleAuthMethod] = useState<'password' | 'qr' | 'cookie'>('password');
  const [usernameInput, setUsernameInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [customProxyInput, setCustomProxyInput] = useState('');
  const [cookieInput, setCookieInput] = useState('');
  const [signInImmediately, setSignInImmediately] = useState(true);
  const [preferredModel, setPreferredModel] = useState<string>('auto');
  const [preferredRegion, setPreferredRegion] = useState<string>('AUTO');
  const [rawList, setRawList] = useState('');
  const [proxyPoolText, setProxyPoolText] = useState('');
  const [isChecking, setIsChecking] = useState(false);
  const [statusStep, setStatusStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offerQrRecovery, setOfferQrRecovery] = useState(false);
  const [failedLines, setFailedLines] = useState<string[]>([]);
  const [copiedFailed, setCopiedFailed] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{
    total: number;
    done: number;
    added: number;
    failed: number;
    abortedByUser: boolean;
    abortedByAntiBot: boolean;
  } | null>(null);
  const batchAbortRef = useRef(false);

  // Live QR login state
  const [qrSessionId, setQrSessionId] = useState<string | null>(null);
  const [qrImageUrl, setQrImageUrl] = useState<string | null>(null);
  const [qrState, setQrState] = useState<'idle' | 'loading' | 'new' | 'scanned' | 'confirming' | 'expired' | 'error'>('idle');
  const [qrRouteInfo, setQrRouteInfo] = useState<QrRouteInfo | null>(null);
  const qrSessionRef = useRef<string | null>(null);
  const qrReqCounterRef = useRef(0);
  qrSessionRef.current = qrSessionId;

  const onAddAccountsRef = useRef(onAddAccounts);
  const onCloseRef = useRef(onClose);
  const preferredModelRef = useRef(preferredModel);
  const preferredRegionRef = useRef(preferredRegion);
  const customProxyInputRef = useRef(customProxyInput);
  onAddAccountsRef.current = onAddAccounts;
  onCloseRef.current = onClose;
  preferredModelRef.current = preferredModel;
  preferredRegionRef.current = preferredRegion;
  customProxyInputRef.current = customProxyInput;

  const models = getAvailableMobileModels();
  const parsedProxyPool = mode === 'list' ? parseProxyPoolText(proxyPoolText) : [];
  const parsedListPreview = mode === 'list' && rawList.trim() ? parseBulkAccountsText(rawList) : [];

  const stopActiveQr = () => {
    qrReqCounterRef.current += 1;
    const id = qrSessionRef.current;
    if (id) {
      qrSessionRef.current = null;
      setQrSessionId(null);
      void cancelTikTokQrLogin(id);
    }
  };

  useEffect(() => {
    return () => {
      stopActiveQr();
    };
  }, []);

  const beginQrLogin = async () => {
    stopActiveQr();
    const reqId = qrReqCounterRef.current;
    setError(null);
    setOfferQrRecovery(false);
    setQrImageUrl(null);
    setQrRouteInfo(null);
    setQrState('loading');

    const proxyTrimmed = customProxyInputRef.current.trim();
    let validProxyRaw: string | undefined;
    if (proxyTrimmed) {
      const parsedProxy = parseProxyString(proxyTrimmed);
      if (!parsedProxy.valid) {
        setQrState('error');
        setError(parsedProxy.error || 'Некорректный формат прокси.');
        return;
      }
      validProxyRaw = parsedProxy.raw;
    }

    const regionArg = preferredRegionRef.current === 'AUTO' ? undefined : preferredRegionRef.current;
    const res = await startTikTokQrLogin({
      proxy: validProxyRaw,
      preferredCountryCode: regionArg,
    });
    if (qrReqCounterRef.current !== reqId) {
      if (res.qrSessionId) void cancelTikTokQrLogin(res.qrSessionId);
      return;
    }
    if (!res.ok || !res.qrSessionId || !res.qrImageDataUrl) {
      setQrState('error');
      setError(res.error || 'Не удалось загрузить QR-код TikTok.');
      return;
    }
    setQrSessionId(res.qrSessionId);
    setQrImageUrl(res.qrImageDataUrl);
    setQrRouteInfo(
      res.routeInfo ||
        (res.assignedProxy
          ? {
              mode: 'auto_proxy',
              country: res.assignedProxy.country,
              countryCode: res.assignedProxy.countryCode,
              city: res.assignedProxy.city,
              ip: res.assignedProxy.ip,
              label: `Прокси ${res.assignedProxy.ip}:${res.assignedProxy.port} (${res.assignedProxy.countryCode})`,
            }
          : null)
    );
    setQrState('new');
  };

  useEffect(() => {
    if (mode !== 'single' || singleAuthMethod !== 'qr') {
      stopActiveQr();
      setQrState('idle');
      return;
    }
    void beginQrLogin();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, singleAuthMethod]);

  useEffect(() => {
    if (mode !== 'single' || singleAuthMethod !== 'qr' || !qrSessionId) return;
    if (qrState !== 'new' && qrState !== 'scanned' && qrState !== 'confirming') return;

    let cancelled = false;
    let inFlight = false;
    let transientErrors = 0;
    let timeoutId: number | undefined;

    const tickPoll = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const st = await pollTikTokQrStatus(qrSessionId);
        if (cancelled) return;
        if (st.transientError) {
          transientErrors += 1;
          if (transientErrors >= 4) {
            cancelled = true;
            qrSessionRef.current = null;
            setQrSessionId(null);
            setQrState('error');
            setError(st.error || 'Потеряна связь с сервером при проверке QR-кода.');
            return;
          }
        } else {
          transientErrors = 0;
          if (st.status === 'scanned') {
            setQrState(st.confirming ? 'confirming' : 'scanned');
          } else if (st.status === 'confirmed' && st.verifiedAuth && st.username) {
            cancelled = true;
            qrSessionRef.current = null;
            setQrSessionId(null);
            setQrState('confirming');
            const modelArg =
              preferredModelRef.current === 'auto' ? undefined : preferredModelRef.current;
            const regionArg =
              preferredRegionRef.current === 'AUTO' ? undefined : preferredRegionRef.current;
            const proxyVal = customProxyInputRef.current.trim();
            const parsedProxy = proxyVal ? parseProxyString(proxyVal) : null;
            onAddAccountsRef.current(
              [
                {
                  username: st.username,
                  loginIdentifier: st.username,
                  displayName: st.displayName || st.username.replace(/^@/, ''),
                  avatarUrl: st.avatarUrl || undefined,
                  hasPassword: false,
                  authStatus: 'authorized',
                  verifiedSession: true,
                  sessionVaultId: st.sessionVaultId,
                  sessionBackup: st.sessionBackup,
                  cookiesCount: st.cookiesCount,
                  cookiesSavedAt: st.cookiesSavedAt,
                  authLabel: 'Вход по QR-коду (TikTok)',
                  proxyIp: st.assignedProxy?.ip || (parsedProxy?.valid ? parsedProxy.ip : undefined),
                  proxyRaw: st.assignedProxy
                    ? undefined
                    : parsedProxy?.valid
                      ? parsedProxy.raw
                      : undefined,
                  preferredCountryCode:
                    regionArg || st.assignedProxy?.countryCode || st.routeInfo?.countryCode,
                  assignedProxy: st.assignedProxy,
                },
              ],
              modelArg
            );
            onCloseRef.current();
            return;
          } else if (st.status === 'expired' || st.status === 'error') {
            cancelled = true;
            qrSessionRef.current = null;
            setQrSessionId(null);
            setQrState(st.status === 'error' ? 'error' : 'expired');
            if (st.error) setError(st.error);
            return;
          }
        }
      } finally {
        inFlight = false;
      }
      if (!cancelled) {
        timeoutId = window.setTimeout(() => void tickPoll(), 1400);
      }
    };

    timeoutId = window.setTimeout(() => void tickPoll(), 600);
    return () => {
      cancelled = true;
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    };
  }, [mode, singleAuthMethod, qrSessionId, qrState]);

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const buffer = await file.arrayBuffer();
      const parsed = parseAccountsFromBuffer(buffer, file.name);
      if (parsed.length === 0) {
        setError('В файле не найдено аккаунтов.');
      } else {
        const formatted = parsed
          .map((p) =>
            [p.username, p.sessionCookie || p.password || '', p.proxyRaw || p.proxyIp]
              .filter(Boolean)
              .join(':')
          )
          .join('\n');
        setRawList((prev) => (prev ? `${prev}\n${formatted}` : formatted));
        setMode('list');
      }
    } catch {
      setError('Не удалось прочитать файл аккаунтов (.xlsx, .csv, .txt, .json).');
    } finally {
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setOfferQrRecovery(false);

    const modelArg = preferredModel === 'auto' ? undefined : preferredModel;
    const regionArg = preferredRegion === 'AUTO' ? undefined : preferredRegion;
    const proxyTrimmed = customProxyInput.trim();
    let validProxyRaw: string | undefined;
    let validProxyIp: string | undefined;

    if (proxyTrimmed) {
      const parsedProxy = parseProxyString(proxyTrimmed);
      if (!parsedProxy.valid) {
        setError(
          parsedProxy.error ||
            'Некорректный прокси. Форматы: ip:port, ip:port:user:pass или socks5://user:pass@ip:port'
        );
        return;
      }
      validProxyRaw = parsedProxy.raw;
      validProxyIp = parsedProxy.ip;
    }

    if (mode === 'single') {
      if (singleAuthMethod === 'qr') {
        void beginQrLogin();
        return;
      }

      const rawCookie = cookieInput.trim();
      const rawLogin = usernameInput.trim();
      const rawPass = passwordInput.trim();

      if (singleAuthMethod === 'cookie' || rawCookie) {
        if (!rawCookie) {
          setError('Вставьте строку sessionid=..., токен или JSON из Cookie-Editor.');
          return;
        }
        setIsChecking(true);
        setStatusStep('Проверка переданного Session Cookie / JSON через сервер TikTok...');
        try {
          const authRes = await verifyTikTokCookie(rawCookie, {
            proxy: validProxyRaw,
            preferredCountryCode: regionArg,
          });
          if (!authRes.ok || !authRes.verifiedAuth || !authRes.username) {
            setError(
              authRes.error ||
                'Сервер TikTok отклонил sessionid: сессия недействительна или истекла.'
            );
            return;
          }

          onAddAccounts(
            [
              {
                username: authRes.username,
                loginIdentifier: rawLogin || authRes.username,
                displayName: authRes.displayName || authRes.username.replace(/^@/, ''),
                avatarUrl: authRes.avatarUrl || undefined,
                hasPassword: false,
                authStatus: 'authorized',
                verifiedSession: true,
                sessionVaultId: authRes.sessionVaultId,
                sessionBackup: authRes.sessionBackup,
                cookiesCount: authRes.cookiesCount,
                cookiesSavedAt: authRes.cookiesSavedAt,
                authLabel: 'Вход подтверждён (TikTok Cookie)',
                proxyIp: validProxyIp,
                proxyRaw: validProxyRaw,
                preferredCountryCode: regionArg,
              },
            ],
            modelArg
          );
          onClose();
        } finally {
          setIsChecking(false);
          setStatusStep(null);
        }
        return;
      }

      if (!rawLogin) {
        setError('Введите логин (@username), телефон или email профиля TikTok.');
        return;
      }

      if (signInImmediately) {
        if (!rawPass) {
          setError(
            'Введите пароль от аккаунта для автоматического входа и генерации сессии (или снимите галочку, чтобы добавить профиль без входа).'
          );
          return;
        }

        setIsChecking(true);
        setStatusStep(
          validProxyRaw
            ? `Вход в TikTok через прокси ${validProxyIp} (авто-замена в том же регионе при сбое)...`
            : regionArg
              ? `Авто-подбор рабочего прокси в регионе ${regionArg} и вход в TikTok...`
              : 'Авто-подбор живого прокси для TikTok и генерация сессии...'
        );
        try {
          const passRes = await verifyTikTokPasswordLogin(rawLogin, rawPass, {
            proxy: validProxyRaw,
            preferredCountryCode: regionArg,
            autoPickProxy: true,
            autoFailover: true,
          });
          if (!passRes.ok || !passRes.verifiedAuth || !passRes.username) {
            const proxyNote = passRes.assignedProxy
              ? ` (узел ${passRes.assignedProxy.ip}:${passRes.assignedProxy.port} · ${passRes.assignedProxy.countryCode})`
              : '';
            const isAntiBot =
              passRes.code === 'RATE_LIMITED' ||
              passRes.code === 'CAPTCHA_REQUIRED' ||
              passRes.code === 'TWO_FACTOR_REQUIRED' ||
              passRes.code === 'LOGIN_NOT_CONFIRMED';
            setOfferQrRecovery(isAntiBot);
            setError(
              `${
                passRes.error ||
                'TikTok не подтвердил вход. Проверьте логин, пароль или выберите другой способ.'
              }${proxyNote}`
            );
            return;
          }

          onAddAccounts(
            [
              {
                username: passRes.username,
                loginIdentifier: rawLogin,
                displayName: passRes.displayName || passRes.username.replace(/^@/, ''),
                avatarUrl: passRes.avatarUrl || undefined,
                hasPassword: false,
                authStatus: 'authorized',
                verifiedSession: true,
                sessionVaultId: passRes.sessionVaultId,
                sessionBackup: passRes.sessionBackup,
                cookiesCount: passRes.cookiesCount,
                cookiesSavedAt: passRes.cookiesSavedAt,
                authLabel: passRes.generatedSession
                  ? 'Сессия сгенерирована (TikTok)'
                  : 'Вход подтверждён (TikTok Cookie)',
                proxyIp: passRes.assignedProxy?.ip || validProxyIp,
                proxyRaw: passRes.assignedProxy ? undefined : validProxyRaw,
                preferredCountryCode: regionArg || passRes.assignedProxy?.countryCode,
                assignedProxy: passRes.assignedProxy,
              },
            ],
            modelArg
          );
          onClose();
        } finally {
          setIsChecking(false);
          setStatusStep(null);
        }
        return;
      }

      // Adding profile without logging in yet (validates public @username in TikTok)
      setIsChecking(true);
      setStatusStep('Проверка существования профиля @username на TikTok...');
      try {
        const profile = await lookupTikTokAccount(rawLogin);
        if (!profile.ok || !profile.exists) {
          setError(profile.error || `Профиль ${rawLogin} не найден в TikTok.`);
          return;
        }

        onAddAccounts(
          [
            {
              username: profile.username,
              loginIdentifier: rawLogin,
              displayName: profile.displayName || profile.username.replace(/^@/, ''),
              avatarUrl: profile.avatarUrl || undefined,
              hasPassword: false,
              authStatus: 'logged_out',
              verifiedSession: false,
              authLabel: 'Требуется вход',
              proxyIp: validProxyIp,
              proxyRaw: validProxyRaw,
              preferredCountryCode: regionArg,
            },
          ],
          modelArg
        );
        onClose();
      } finally {
        setIsChecking(false);
        setStatusStep(null);
      }
      return;
    }

    // List / Excel / TXT / JSON mode (supports concurrent batch onboarding up to 1000 accounts)
    const parsed = parseBulkAccountsText(rawList);
    if (parsed.length === 0) {
      setError(
        'Вставьте строки формата логин:пароль, логин:пароль:прокси, sessionid=... или JSON (либо загрузите файл).'
      );
      return;
    }

    const pool = parseProxyPoolText(proxyPoolText);
    batchAbortRef.current = false;
    setFailedLines([]);
    setCopiedFailed(false);
    setIsChecking(true);
    setBatchProgress({
      total: parsed.length,
      done: 0,
      added: 0,
      failed: 0,
      abortedByUser: false,
      abortedByAntiBot: false,
    });
    setStatusStep(
      `Запуск пакетной обработки: ${parsed.length} аккаунтов${
        pool.length > 0 ? ` · пул прокси: ${pool.length}` : ''
      }...`
    );

    const hasBrowserLogins = parsed.some((item) => !item.sessionCookie && Boolean(item.password) && signInImmediately);
    const concurrency = Math.min(parsed.length, hasBrowserLogins ? 4 : 10);

    let nextIndex = 0;
    let doneCount = 0;
    let totalAddedCount = 0;
    let totalPasswordSuccess = 0;
    let consecutiveUnproxiedAntiBot = 0;
    let abortedByAntiBot = false;

    const chunkBuffer: AccountAddPayload[] = [];
    const errors: string[] = [];
    const rejectedRows: string[] = [];

    const formatRejectedRow = (item: ParsedAccountInput, rowProxy?: string) =>
      [item.username, item.sessionCookie || item.password || '', rowProxy].filter(Boolean).join(':');

    const flushChunk = (force = false) => {
      if (chunkBuffer.length >= 5 || (force && chunkBuffer.length > 0)) {
        const batch = chunkBuffer.splice(0, chunkBuffer.length);
        onAddAccounts(batch, modelArg);
      }
    };

    const runWorker = async () => {
      while (!batchAbortRef.current) {
        const idx = nextIndex++;
        if (idx >= parsed.length) break;
        const item = parsed[idx];
        const pooledProxy = pool.length > 0 ? pool[idx % pool.length] : undefined;
        const rowProxy = item.proxyRaw || pooledProxy?.raw || validProxyRaw;
        const rowProxyIp = item.proxyIp || pooledProxy?.ip || validProxyIp;

        setStatusStep(
          `Обработка ${Math.min(doneCount + 1, parsed.length)} / ${parsed.length}: ${item.username}${
            rowProxyIp ? ` (прокси ${rowProxyIp})` : ''
          }...`
        );

        if (item.sessionCookie) {
          const authRes = await verifyTikTokCookie(item.sessionCookie, {
            proxy: rowProxy,
            preferredCountryCode: regionArg,
          });
          if (authRes.ok && authRes.verifiedAuth && authRes.username) {
            totalAddedCount += 1;
            chunkBuffer.push({
              ...item,
              username: authRes.username,
              loginIdentifier: authRes.username,
              displayName: authRes.displayName || authRes.username.replace(/^@/, ''),
              avatarUrl: authRes.avatarUrl || undefined,
              authStatus: 'authorized',
              verifiedSession: true,
              sessionVaultId: authRes.sessionVaultId,
              sessionBackup: authRes.sessionBackup,
              cookiesCount: authRes.cookiesCount,
              cookiesSavedAt: authRes.cookiesSavedAt,
              authLabel: 'Вход подтверждён (TikTok Cookie)',
              hasPassword: false,
              password: undefined,
              proxyRaw: rowProxy,
              proxyIp: rowProxyIp,
              preferredCountryCode: regionArg,
            });
            flushChunk(false);
          } else {
            errors.push(`${item.username}: недействительный sessionid`);
            rejectedRows.push(formatRejectedRow(item, rowProxy));
          }
        } else if (item.password && signInImmediately) {
          const rawLoginId =
            item.username.startsWith('@') && !item.username.includes('@.')
              ? item.username.replace(/^@/, '')
              : item.username;
          const loginRes = await verifyTikTokPasswordLogin(rawLoginId, item.password, {
            proxy: rowProxy,
            preferredCountryCode: regionArg,
            autoPickProxy: !rowProxy,
            autoFailover: true,
          });
          if (loginRes.ok && loginRes.verifiedAuth && loginRes.username) {
            totalAddedCount += 1;
            totalPasswordSuccess += 1;
            consecutiveUnproxiedAntiBot = 0;
            chunkBuffer.push({
              ...item,
              username: loginRes.username,
              loginIdentifier: rawLoginId,
              displayName: loginRes.displayName || loginRes.username.replace(/^@/, ''),
              avatarUrl: loginRes.avatarUrl || undefined,
              authStatus: 'authorized',
              verifiedSession: true,
              sessionVaultId: loginRes.sessionVaultId,
              sessionBackup: loginRes.sessionBackup,
              cookiesCount: loginRes.cookiesCount,
              cookiesSavedAt: loginRes.cookiesSavedAt,
              authLabel: 'Сессия сгенерирована (TikTok)',
              hasPassword: false,
              password: undefined,
              proxyRaw: loginRes.assignedProxy ? undefined : rowProxy,
              proxyIp: loginRes.assignedProxy?.ip || rowProxyIp,
              preferredCountryCode: regionArg || loginRes.assignedProxy?.countryCode,
              assignedProxy: loginRes.assignedProxy,
            });
            flushChunk(false);
          } else {
            errors.push(`${item.username}: ${loginRes.error || 'вход не подтверждён'}`);
            rejectedRows.push(formatRejectedRow(item, rowProxy));
            const isAntiBotBlock =
              loginRes.code === 'RATE_LIMITED' || loginRes.code === 'CAPTCHA_REQUIRED';
            if (!rowProxy && isAntiBotBlock && totalPasswordSuccess === 0) {
              consecutiveUnproxiedAntiBot += 1;
              if (consecutiveUnproxiedAntiBot >= 3 && parsed.length > 3) {
                abortedByAntiBot = true;
                batchAbortRef.current = true;
              }
            } else {
              consecutiveUnproxiedAntiBot = 0;
            }
          }
        } else {
          const info = await lookupTikTokAccount(item.username);
          if (info.ok && info.exists) {
            totalAddedCount += 1;
            chunkBuffer.push({
              ...item,
              username: info.username,
              loginIdentifier: item.username,
              displayName: info.displayName,
              avatarUrl: info.avatarUrl || undefined,
              authStatus: 'logged_out',
              verifiedSession: false,
              authLabel: 'Требуется вход',
              hasPassword: false,
              password: undefined,
              proxyRaw: rowProxy,
              proxyIp: rowProxyIp,
              preferredCountryCode: regionArg,
            });
            flushChunk(false);
          } else {
            errors.push(`${item.username}: профиль не найден в TikTok`);
            rejectedRows.push(formatRejectedRow(item, rowProxy));
          }
        }

        doneCount += 1;
        setBatchProgress({
          total: parsed.length,
          done: doneCount,
          added: totalAddedCount,
          failed: errors.length,
          abortedByUser: batchAbortRef.current && !abortedByAntiBot,
          abortedByAntiBot,
        });
      }
    };

    try {
      await Promise.all(Array.from({ length: concurrency }, () => runWorker()));
      flushChunk(true);
      setFailedLines(rejectedRows);

      const stoppedByUser = batchAbortRef.current && !abortedByAntiBot;
      setBatchProgress({
        total: parsed.length,
        done: doneCount,
        added: totalAddedCount,
        failed: errors.length,
        abortedByUser: stoppedByUser,
        abortedByAntiBot,
      });

      if (abortedByAntiBot) {
        setError(
          `Остановлено после ${doneCount} попыток: TikTok блокирует массовый вход по паролю с серверного/бесплатного IP (error_code: 7). Вставьте свои резидентские/мобильные прокси в «Пул своих прокси» или импортируйте sessionid / JSON.${
            totalAddedCount > 0 ? ` Уже сохранено: ${totalAddedCount}.` : ''
          }`
        );
        return;
      }

      if (totalAddedCount === 0) {
        setError(
          `Не удалось подключить ни один аккаунт (${errors.slice(0, 2).join('; ')}).`
        );
        return;
      }

      if (errors.length > 0 || stoppedByUser) {
        setError(
          `${stoppedByUser ? 'Остановлено пользователем. ' : ''}Добавлено: ${totalAddedCount}. Отклонено (${errors.length}): ${errors.slice(0, 2).join('; ')}`
        );
        return;
      }

      onClose();
    } finally {
      setIsChecking(false);
      setStatusStep(null);
    }
  };

  const handleCloseSafe = () => {
    batchAbortRef.current = true;
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Загрузка и авторизация аккаунтов"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          handleCloseSafe();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 overflow-y-auto"
    >
      <div
        className={`w-full ${
          mode === 'list' ? 'max-w-2xl' : 'max-w-lg'
        } rounded-2xl bg-[#13161E] border border-white/12 p-5 shadow-2xl space-y-4`}
      >
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-white/[0.08]">
          <div>
            <h2 className="text-base font-bold text-white">Добавить профиль TikTok</h2>
            <p className="text-xs text-slate-400">
              Войдите 1 раз по логину с паролем или QR-коду с телефона — свои куки автоматически сохранятся отдельно для этого профиля.
            </p>
          </div>
          <button
            type="button"
            aria-label="Закрыть окно загрузки аккаунтов"
            onClick={handleCloseSafe}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Switch */}
        <div className="flex items-center gap-1 rounded-lg bg-[#0B0D12] p-1 border border-white/[0.07]">
          <button
            type="button"
            onClick={() => setMode('single')}
            className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              mode === 'single' ? 'bg-[#1E2330] text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Один профиль
          </button>
          <button
            type="button"
            onClick={() => setMode('list')}
            className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              mode === 'list' ? 'bg-[#1E2330] text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Списком / Excel / TXT
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === 'single' ? (
            <div className="space-y-3">
              {/* Auth method switcher: Password / QR from phone / Cookie & JSON */}
              <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#0B0D12] p-1 border border-white/[0.06]">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setOfferQrRecovery(false);
                    setSingleAuthMethod('password');
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors ${
                    singleAuthMethod === 'password'
                      ? 'bg-[#FE2C55]/20 text-white border border-[#FE2C55]/40'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Lock className="h-3 w-3" />
                  <span>Пароль</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setOfferQrRecovery(false);
                    setSingleAuthMethod('qr');
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors ${
                    singleAuthMethod === 'qr'
                      ? 'bg-[#FE2C55]/20 text-white border border-[#FE2C55]/40'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <QrCode className="h-3 w-3" />
                  <span>QR с телефона</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setOfferQrRecovery(false);
                    setSingleAuthMethod('cookie');
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors ${
                    singleAuthMethod === 'cookie'
                      ? 'bg-[#FE2C55]/20 text-white border border-[#FE2C55]/40'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <KeyRound className="h-3 w-3" />
                  <span>Cookie / JSON</span>
                </button>
              </div>

              {singleAuthMethod === 'password' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="single-username-input"
                        className="block text-xs font-medium text-slate-200 mb-1"
                      >
                        Логин (@username) или email
                      </label>
                      <input
                        id="single-username-input"
                        type="text"
                        value={usernameInput}
                        onChange={(e) => setUsernameInput(e.target.value)}
                        placeholder="@username или email"
                        className="w-full rounded-lg bg-[#0B0D12] border border-white/15 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#FE2C55]"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="single-password-input"
                        className="block text-xs font-medium text-slate-200 mb-1"
                      >
                        Пароль от TikTok
                      </label>
                      <div className="relative">
                        <Lock className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                        <input
                          id="single-password-input"
                          type={showPassword ? 'text' : 'password'}
                          value={passwordInput}
                          onChange={(e) => setPasswordInput(e.target.value)}
                          placeholder="Пароль профиля"
                          className="w-full rounded-lg bg-[#0B0D12] border border-white/15 pl-9 pr-9 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#FE2C55]"
                        />
                        <button
                          type="button"
                          aria-label={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
                          onClick={() => setShowPassword((prev) => !prev)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                        >
                          {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer pt-0.5">
                    <input
                      type="checkbox"
                      checked={signInImmediately}
                      onChange={(e) => setSignInImmediately(e.target.checked)}
                      className="h-4 w-4 rounded accent-[#FE2C55]"
                    />
                    <span>Автоматически войти и сгенерировать сессию (иначе добавить @username без входа)</span>
                  </label>
                </>
              )}

              {singleAuthMethod === 'qr' && (() => {
                const qrStatusMessage =
                  qrState === 'confirming'
                    ? 'Вход подтверждён! Загружаем профиль TikTok...'
                    : qrState === 'scanned'
                      ? 'QR отсканирован — нажмите «Подтвердить вход» на телефоне!'
                      : qrState === 'error'
                        ? 'TikTok отклонил QR-сессию — введите свой прокси ниже и нажмите «Обновить», либо войдите по Cookie.'
                        : qrState === 'expired'
                          ? 'Срок QR-кода истёк — нажмите «Обновить».'
                          : qrState === 'loading'
                            ? 'Запрос официального QR-кода TikTok...'
                            : 'Ожидание сканирования камерой TikTok...';

                return (
                <div className="rounded-xl bg-[#0B0D12] border border-white/10 p-3.5 flex flex-col sm:flex-row items-center gap-4">
                  <div className="flex flex-col items-center gap-1.5 shrink-0">
                    <ZoomableQrBox
                      qrImageUrl={qrImageUrl}
                      qrState={qrState}
                      onRetry={() => void beginQrLogin()}
                      sizeClassName="h-[144px] w-[144px]"
                      imgAlt="QR-код для входа в TikTok"
                      retryLabel="Обновить QR"
                      statusText={qrStatusMessage}
                      routeLabel={qrRouteInfo?.label}
                    />
                    {qrImageUrl && qrState !== 'loading' && (
                      <span className="text-[10px] text-slate-400">
                        Нажмите на QR, чтобы увеличить
                      </span>
                    )}
                  </div>
                  <div className="flex-1 space-y-2 text-left">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-white">
                        Вход с другого устройства
                      </span>
                      <button
                        type="button"
                        onClick={() => void beginQrLogin()}
                        className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-white"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>Обновить</span>
                      </button>
                    </div>
                    <ol className="text-[11px] text-slate-300 space-y-1 list-decimal list-inside leading-relaxed">
                      <li>Откройте TikTok на телефоне, где аккаунт уже вошёл.</li>
                      <li>Профиль → Меню (≡) → Мой QR-код → Сканер в углу.</li>
                      <li>Наведите камеру и подтвердите вход на экране телефона.</li>
                    </ol>
                    <p
                      className={`text-[11px] font-medium ${
                        qrState === 'scanned' || qrState === 'confirming'
                          ? 'text-emerald-400'
                          : qrState === 'expired' || qrState === 'error'
                            ? 'text-rose-400'
                            : 'text-sky-400'
                      }`}
                    >
                      {qrStatusMessage}
                    </p>
                    {qrRouteInfo && (
                      <p className="text-[10px] text-slate-400 leading-snug">
                        Маршрут QR:{' '}
                        <span className="text-slate-200 font-medium">{qrRouteInfo.label}</span>
                        {qrRouteInfo.mode === 'server' &&
                          ' — без своего прокси TikTok на телефоне покажет вход из этой страны. После ввода прокси нажмите «Обновить».'}
                      </p>
                    )}
                  </div>
                </div>
                );
              })()}

              {singleAuthMethod === 'cookie' && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="single-cookie-input"
                    className="block text-xs font-medium text-slate-200"
                  >
                    Session Cookie (sessionid), Netscape или JSON из Cookie-Editor
                  </label>
                  <textarea
                    id="single-cookie-input"
                    rows={3}
                    aria-label="Готовый Session Cookie или JSON"
                    value={cookieInput}
                    onChange={(e) => setCookieInput(e.target.value)}
                    placeholder={'Вставьте sessionid=..., чистый токен или JSON массив [{"name":"sessionid","value":"..."}] из расширения Cookie-Editor'}
                    className="w-full rounded-lg bg-[#0B0D12] border border-white/15 px-3 py-2 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-[#FE2C55]"
                  />
                  <p className="text-[11px] text-slate-400">
                    Если аккаунт открыт на ПК в браузере, экспортируйте cookies через Cookie-Editor (JSON) и вставьте сюда.
                  </p>
                </div>
              )}

              <div>
                <label
                  htmlFor="single-proxy-input"
                  className="block text-xs font-medium text-slate-300 mb-1"
                >
                  Свой прокси (если есть — иначе подберётся авто-прокси)
                </label>
                <div className="relative">
                  <Globe className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    id="single-proxy-input"
                    type="text"
                    value={customProxyInput}
                    onChange={(e) => setCustomProxyInput(e.target.value)}
                    placeholder="ip:port, ip:port:user:pass или socks5://user:pass@ip:port"
                    className="w-full rounded-lg bg-[#0B0D12] border border-white/15 pl-9 pr-3 py-2 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-[#FE2C55]"
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="accounts-textarea"
                    className="text-xs font-medium text-slate-300"
                  >
                    Список аккаунтов (до 1 000)
                  </label>
                  {parsedListPreview.length > 0 && (
                    <span className="text-[11px] font-medium text-emerald-400">
                      Распознано: {parsedListPreview.length}
                    </span>
                  )}
                </div>
                <label className="inline-flex items-center gap-1 rounded-md bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10 cursor-pointer shrink-0">
                  <Upload className="h-3 w-3" />
                  <span>Excel / TXT / JSON</span>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv,.txt,.json"
                    onChange={handleFileImport}
                    className="hidden"
                  />
                </label>
              </div>
              <textarea
                id="accounts-textarea"
                rows={4}
                value={rawList}
                onChange={(e) => setRawList(e.target.value)}
                placeholder={
                  'user1@mail.ru:MyPass123\nuser2@mail.ru:Pass456:95.165.44.12:8080:puser:ppass\n@acc_three:sessionid=abc123...\n[{"login":"user4@mail.ru","password":"...","proxy":"..."}]'
                }
                className="w-full rounded-xl bg-[#0B0D12] border border-white/15 p-3 font-mono text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#FE2C55]"
              />

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="proxy-pool-textarea"
                    className="text-xs font-medium text-slate-300"
                  >
                    Пул своих прокси для пачки (по 1 на строку, распределятся по аккаунтам)
                  </label>
                  {parsedProxyPool.length > 0 && (
                    <span className="text-[11px] font-medium text-emerald-400 shrink-0">
                      Найдено своих прокси: {parsedProxyPool.length}
                    </span>
                  )}
                </div>
                <textarea
                  id="proxy-pool-textarea"
                  rows={2}
                  value={proxyPoolText}
                  onChange={(e) => setProxyPoolText(e.target.value)}
                  placeholder={
                    '95.165.44.12:8080:user:pass\nsocks5://u:p@178.10.20.30:1080'
                  }
                  className="w-full rounded-xl bg-[#0B0D12] border border-white/15 p-2.5 font-mono text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#FE2C55]"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={signInImmediately}
                  onChange={(e) => setSignInImmediately(e.target.checked)}
                  className="h-4 w-4 rounded accent-[#FE2C55]"
                />
                <span>Автоматически сгенерировать сессию для каждой строки с паролем</span>
              </label>

              <p className="rounded-lg bg-[#0B0D12] border border-white/[0.07] px-3 py-2 text-[11px] text-slate-400 leading-relaxed">
                Для массового входа по <span className="text-slate-200">логин:пароль</span> (4 потока) используйте свои резидентские/мобильные прокси в строке или пуле — бесплатные/серверные IP TikTok блокирует (<span className="text-slate-300">error_code: 7</span>). Импорт через <span className="text-slate-200">sessionid / JSON</span> проверяется мгновенно в 10 потоков.
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="preferred-region-select"
                className="block text-xs font-medium text-slate-300 mb-1"
              >
                Регион авто-прокси (запоминается)
              </label>
              <select
                id="preferred-region-select"
                value={preferredRegion}
                onChange={(e) => setPreferredRegion(e.target.value)}
                className="w-full rounded-lg bg-[#0B0D12] border border-white/15 px-3 py-2 text-xs text-white focus:outline-none focus:border-[#FE2C55]"
              >
                {PROXY_REGION_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="preferred-device-select"
                className="block text-xs font-medium text-slate-300 mb-1"
              >
                Модель эмулируемого телефона
              </label>
              <select
                id="preferred-device-select"
                value={preferredModel}
                onChange={(e) => setPreferredModel(e.target.value)}
                className="w-full rounded-lg bg-[#0B0D12] border border-white/15 px-3 py-2 text-xs text-white focus:outline-none focus:border-[#FE2C55]"
              >
                <option value="auto">Случайная модель (рекомендуется)</option>
                {models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {mode === 'list' && batchProgress && (
            <div className="rounded-lg bg-[#0B0D12] border border-white/10 p-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-slate-200 font-medium">
                  Обработано {batchProgress.done} / {batchProgress.total} · Вошло:{' '}
                  <span className="text-emerald-400">{batchProgress.added}</span> · Отклонено:{' '}
                  <span className="text-rose-400">{batchProgress.failed}</span>
                </span>
                {isChecking && (
                  <button
                    type="button"
                    onClick={() => {
                      batchAbortRef.current = true;
                    }}
                    className="inline-flex items-center gap-1 rounded bg-white/10 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-rose-500/30"
                  >
                    <Square className="h-2.5 w-2.5 fill-current" />
                    <span>Остановить</span>
                  </button>
                )}
              </div>
              <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-[#FE2C55] transition-all duration-200"
                  style={{
                    width: `${
                      batchProgress.total > 0
                        ? Math.round((batchProgress.done / batchProgress.total) * 100)
                        : 0
                    }%`,
                  }}
                />
              </div>
            </div>
          )}

          {statusStep && <p className="text-xs text-sky-400">{statusStep}</p>}
          {error && (
            <div role="alert" className="rounded-lg bg-rose-500/10 border border-rose-500/30 p-2.5 space-y-2">
              <p className="text-xs text-rose-300 leading-relaxed">{error}</p>
              {mode === 'single' && offerQrRecovery && (
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => setSingleAuthMethod('qr')}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#FE2C55] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#e52349]"
                  >
                    <QrCode className="h-3 w-3" />
                    <span>Войти по QR-коду с телефона</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSingleAuthMethod('cookie')}
                    className="inline-flex items-center gap-1.5 rounded-md bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/15"
                  >
                    <KeyRound className="h-3 w-3" />
                    <span>Вставить Cookie / JSON</span>
                  </button>
                </div>
              )}
              {mode === 'list' && failedLines.length > 0 && !isChecking && (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(failedLines.join('\n')).then(() => {
                      setCopiedFailed(true);
                      window.setTimeout(() => setCopiedFailed(false), 2000);
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/15"
                >
                  {copiedFailed ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                  <span>
                    {copiedFailed
                      ? 'Скопировано в буфер'
                      : `Скопировать отклонённые строки (${failedLines.length})`}
                  </span>
                </button>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.08]">
            <button
              type="button"
              onClick={handleCloseSafe}
              className="rounded-lg px-4 py-2 text-xs font-medium text-slate-300 hover:bg-white/5"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={isChecking || (mode === 'single' && singleAuthMethod === 'qr' && qrState === 'loading')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#FE2C55] px-4 py-2 text-xs font-semibold text-white hover:bg-[#e52349] transition-colors disabled:opacity-60"
            >
              {isChecking ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>{mode === 'list' ? 'Обработка пачки...' : 'Генерация сессии...'}</span>
                </>
              ) : mode === 'single' ? (
                singleAuthMethod === 'qr' ? (
                  <>
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Обновить QR-код</span>
                  </>
                ) : (
                  <>
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>
                      {singleAuthMethod === 'cookie'
                        ? 'Войти по Cookie / JSON'
                        : signInImmediately
                          ? 'Войти и создать сессию'
                          : 'Добавить @username'}
                    </span>
                  </>
                )
              ) : (
                <>
                  <Users className="h-3.5 w-3.5" />
                  <span>
                    {parsedListPreview.length > 0
                      ? `Загрузить профили (${parsedListPreview.length})`
                      : 'Загрузить профили'}
                  </span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
