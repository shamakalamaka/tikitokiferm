import * as XLSX from 'xlsx';

/**
 * Parses an Excel (.xlsx / .xls), CSV, or plain text file buffer into a clean list of comments.
 */
export function parseCommentsFromBuffer(buffer: ArrayBuffer, fileName: string): string[] {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.txt')) {
    const text = new TextDecoder('utf-8').decode(buffer);
    return normalizeCommentsList(text.split(/\r?\n/));
  }

  const workbook = XLSX.read(buffer, { type: 'array' });
  const extracted: string[] = [];
  const headerKeywords = new Set(['comment', 'comments', 'комментарий', 'комментарии', 'текст', 'text']);

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, blankrows: false });
    rows.forEach((row, rowIndex) => {
      if (!Array.isArray(row)) return;
      for (const cell of row) {
        if (cell === null || cell === undefined) continue;
        const val = String(cell).trim();
        if (!val) continue;
        if (rowIndex === 0 && headerKeywords.has(val.toLowerCase())) {
          continue;
        }
        extracted.push(val);
      }
    });
  }

  return normalizeCommentsList(extracted);
}

export function normalizeCommentsList(lines: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of lines) {
    const cleaned = raw.trim();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    result.push(cleaned);
  }
  return result;
}

export function createSampleCommentsWorkbook(): Blob {
  const rows = [
    ['Комментарии'],
    ['Очень атмосферное видео, досмотрел до конца!'],
    ['Крутой монтаж, сохранил себе'],
    ['Подскажите трек из ролика?'],
    ['Топ контент, продолжайте в том же духе'],
    ['Качество картинки просто супер'],
    ['Это именно то, что искал сегодня'],
  ];
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, 'Comments');
  const out = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
  return new Blob([out], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

export interface ParsedProxyInfo {
  valid: boolean;
  ip: string;
  port: number;
  protocol: 'SOCKS5' | 'HTTP';
  serverUrl: string;
  username?: string;
  password?: string;
  raw: string;
  error?: string;
}

export function parseProxyString(rawInput: string): ParsedProxyInfo {
  const raw = rawInput.trim();
  if (!raw) {
    return {
      valid: false,
      ip: '',
      port: 0,
      protocol: 'HTTP',
      serverUrl: '',
      raw: '',
      error: 'Пустая строка прокси.',
    };
  }

  // Reject private/loopback proxies
  const isPrivateHost = (host: string): boolean => {
    const h = host.toLowerCase();
    return (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '0.0.0.0' ||
      h === '::1' ||
      h.startsWith('10.') ||
      h.startsWith('192.168.') ||
      h.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h)
    );
  };

  // URL syntax: http://user:pass@host:port or socks5://user:pass@host:port
  if (/^(https?|socks[45]?):\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      const host = u.hostname;
      if (!host || isPrivateHost(host)) {
        return {
          valid: false,
          ip: '',
          port: 0,
          protocol: 'HTTP',
          serverUrl: '',
          raw,
          error: 'Некорректный или локальный адрес прокси.',
        };
      }
      const isSocks = u.protocol.toLowerCase().startsWith('socks');
      const port = u.port ? Number(u.port) : isSocks ? 1080 : 8080;
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return {
          valid: false,
          ip: '',
          port: 0,
          protocol: 'HTTP',
          serverUrl: '',
          raw,
          error: 'Некорректный порт прокси (1–65535).',
        };
      }
      const scheme = isSocks ? (u.protocol.toLowerCase().includes('4') ? 'socks4' : 'socks5') : 'http';
      return {
        valid: true,
        ip: host,
        port,
        protocol: isSocks ? 'SOCKS5' : 'HTTP',
        serverUrl: `${scheme}://${host}:${port}`,
        username: u.username ? decodeURIComponent(u.username) : undefined,
        password: u.password ? decodeURIComponent(u.password) : undefined,
        raw,
      };
    } catch {
      return {
        valid: false,
        ip: '',
        port: 0,
        protocol: 'HTTP',
        serverUrl: '',
        raw,
        error: 'Некорректный URL прокси.',
      };
    }
  }

  // user:pass@host:port
  const atMatch = raw.match(/^([^:@\s]+):([^@\s]+)@([a-zA-Z0-9.-]+):(\d{1,5})$/);
  if (atMatch) {
    const [, user, pass, host, portStr] = atMatch;
    const port = Number(portStr);
    if (!isPrivateHost(host) && port >= 1 && port <= 65535) {
      return {
        valid: true,
        ip: host,
        port,
        protocol: 'HTTP',
        serverUrl: `http://${host}:${port}`,
        username: user,
        password: pass,
        raw,
      };
    }
  }

  // Bare IPv4: e.g. 95.165.10.22
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(raw)) {
    if (isPrivateHost(raw)) {
      return {
        valid: false,
        ip: '',
        port: 0,
        protocol: 'HTTP',
        serverUrl: '',
        raw,
        error: 'Локальный IP прокси не поддерживается.',
      };
    }
    return {
      valid: true,
      ip: raw,
      port: 8080,
      protocol: 'HTTP',
      serverUrl: `http://${raw}:8080`,
      raw,
    };
  }

  // host:port or host:port:user:pass
  const parts = raw.split(':');
  if (parts.length === 2 || parts.length === 4) {
    const host = parts[0].trim();
    const port = Number(parts[1].trim());
    const validHost =
      /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || /^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(host);
    if (validHost && !isPrivateHost(host) && Number.isInteger(port) && port >= 1 && port <= 65535) {
      return {
        valid: true,
        ip: host,
        port,
        protocol: 'HTTP',
        serverUrl: `http://${host}:${port}`,
        username: parts[2]?.trim() || undefined,
        password: parts[3]?.trim() || undefined,
        raw,
      };
    }
  }

  return {
    valid: false,
    ip: '',
    port: 0,
    protocol: 'HTTP',
    serverUrl: '',
    raw,
    error: 'Формат прокси: ip:port, ip:port:user:pass или socks5://user:pass@ip:port',
  };
}

export interface ParsedAccountInput {
  username: string;
  displayName: string;
  authLabel: string;
  hasPassword?: boolean;
  password?: string;
  sessionCookie?: string;
  proxyIp?: string;
  proxyRaw?: string;
}

export function extractSessionCookieToken(raw: string): string | undefined {
  const trimmed = raw.replace(/\0/g, '').trim();
  if (!trimmed) return undefined;

  // 1. JSON cookie export (e.g. Cookie-Editor / EditThisCookie array or object map)
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const keepNames = new Set([
        'sessionid',
        'sessionid_ss',
        'sid_tt',
        'uid_tt',
        'uid_tt_ss',
        'sid_guard',
        'passport_csrf_token',
        'ttwid',
      ]);
      const pairs: string[] = [];
      let hasSessionId = false;

      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          if (!entry || typeof entry !== 'object') continue;
          const rec = entry as { name?: unknown; value?: unknown };
          const name = typeof rec.name === 'string' ? rec.name.trim() : '';
          const value = typeof rec.value === 'string' ? rec.value.trim() : '';
          if (!name || !value) continue;
          if (/^sessionid(_ss)?$/i.test(name) && value.length >= 8) {
            hasSessionId = true;
          }
          if (keepNames.has(name.toLowerCase())) {
            pairs.push(`${name}=${value}`);
          }
        }
      } else if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v !== 'string' || !v.trim()) continue;
          if (/^sessionid(_ss)?$/i.test(k) && v.trim().length >= 8) {
            hasSessionId = true;
          }
          if (keepNames.has(k.toLowerCase())) {
            pairs.push(`${k}=${v.trim()}`);
          }
        }
      }

      if (hasSessionId && pairs.length > 0) {
        return pairs.join('; ');
      }
    } catch {
      // Fall through to header/token parsing
    }
  }

  // 2. Netscape cookies.txt format (tab-separated columns ending with name\tvalue)
  if (trimmed.includes('\t')) {
    const pairs: string[] = [];
    let hasSessionId = false;
    const keepNames = new Set([
      'sessionid',
      'sessionid_ss',
      'sid_tt',
      'uid_tt',
      'sid_guard',
      'ttwid',
    ]);
    for (const line of trimmed.split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const cols = t.split('\t');
      if (cols.length >= 7) {
        const name = cols[5].trim();
        const value = cols[6].trim();
        if (/^sessionid(_ss)?$/i.test(name) && value.length >= 8) {
          hasSessionId = true;
        }
        if (name && value && keepNames.has(name.toLowerCase())) {
          pairs.push(`${name}=${value}`);
        }
      }
    }
    if (hasSessionId && pairs.length > 0) {
      return pairs.join('; ');
    }
  }

  // 3. Raw Cookie header (with optional "Cookie: " prefix) or raw sessionid token
  const cleaned = trimmed
    .replace(/^cookie:\s*/i, '')
    .replace(/[\r\n]/g, '')
    .trim();
  if (!cleaned) return undefined;
  const match = cleaned.match(/(?:^|;\s*)(sessionid(?:_ss)?)=([^;\s]+)/i);
  if (match?.[2]) {
    if (match[1].toLowerCase() === 'sessionid_ss' && !/(?:^|;\s*)sessionid=/i.test(cleaned)) {
      return `sessionid=${match[2]}; ${cleaned}`;
    }
    return cleaned;
  }
  if (/^[a-zA-Z0-9._-]{24,256}$/.test(cleaned) && !cleaned.includes('@')) {
    return `sessionid=${cleaned}`;
  }
  return undefined;
}

export function parseProxyPoolText(rawText: string): ParsedProxyInfo[] {
  const tokens = rawText
    .split(/[\r\n,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const validList: ParsedProxyInfo[] = [];
  for (const token of tokens) {
    const parsed = parseProxyString(token);
    if (parsed.valid && !seen.has(parsed.raw)) {
      seen.add(parsed.raw);
      validList.push(parsed);
    }
  }
  return validList;
}

export function parseBulkAccountsText(rawText: string): ParsedAccountInput[] {
  const trimmedWhole = rawText.trim();
  if (!trimmedWhole) return [];

  // Support JSON batch export (either array of account objects or Cookie-Editor JSON array)
  if (trimmedWhole.startsWith('[') || trimmedWhole.startsWith('{')) {
    try {
      const parsedJson = JSON.parse(trimmedWhole) as unknown;
      if (Array.isArray(parsedJson) && parsedJson.length > 0) {
        const first = parsedJson[0] as Record<string, unknown>;
        // Cookie-Editor JSON array for 1 account: [{ name: "sessionid", value: "..." }, ...]
        if (first && typeof first === 'object' && 'name' in first && 'value' in first) {
          const singleCookie = extractSessionCookieToken(trimmedWhole);
          if (singleCookie) {
            return [
              {
                username: '@cookie_session',
                displayName: 'Проверка Cookie',
                authLabel: 'Session Cookie',
                hasPassword: false,
                sessionCookie: singleCookie,
              },
            ];
          }
        }
        // Array of account objects: [{ login/username/email, password, cookie, proxy }]
        const jsonResults: ParsedAccountInput[] = [];
        for (const item of parsedJson) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as Record<string, unknown>;
          const rawLogin = String(rec.login || rec.username || rec.email || '').trim();
          const rawPass = typeof rec.password === 'string' ? rec.password.trim() : undefined;
          const rawCookieInput =
            typeof rec.cookie === 'string'
              ? rec.cookie
              : Array.isArray(rec.cookies)
                ? JSON.stringify(rec.cookies)
                : '';
          const extractedCookie = rawCookieInput
            ? extractSessionCookieToken(rawCookieInput)
            : undefined;
          const rawProxy = typeof rec.proxy === 'string' ? rec.proxy.trim() : undefined;
          const parsedProxy = rawProxy ? parseProxyString(rawProxy) : undefined;
          if (!rawLogin && !extractedCookie) continue;
          const isEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(rawLogin);
          const formattedUser = !rawLogin
            ? '@cookie_session'
            : isEmail
              ? rawLogin
              : rawLogin.startsWith('@')
                ? rawLogin
                : `@${rawLogin}`;
          jsonResults.push({
            username: formattedUser,
            displayName: formattedUser.replace(/^@/, ''),
            authLabel: extractedCookie
              ? 'Session Cookie'
              : rawPass
                ? 'Логин + пароль'
                : 'Требуется вход',
            hasPassword: Boolean(rawPass && !extractedCookie),
            password: extractedCookie ? undefined : rawPass,
            sessionCookie: extractedCookie,
            proxyIp: parsedProxy?.valid ? parsedProxy.ip : undefined,
            proxyRaw: parsedProxy?.valid ? parsedProxy.raw : undefined,
          });
        }
        if (jsonResults.length > 0) return jsonResults;
      }
    } catch {
      // Fall through to line-by-line parsing
    }
  }

  const lines = trimmedWhole
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const results: ParsedAccountInput[] = [];
  for (const line of lines) {
    const urlMatch = line.match(/https?:\/\/(?:www\.)?tiktok\.com\/@([a-zA-Z0-9._-]+)/i);
    let workingLine = urlMatch ? line.replace(urlMatch[0], `@${urlMatch[1]}`) : line;

    // 1. Extract trailing proxy URL / user:pass@ip:port / ip:port[:user:pass] / bare IP
    let extractedProxyRaw: string | undefined;
    const proxyUrlMatch = workingLine.match(/(?:^|[:;,\t\s])((?:https?|socks[45]?):\/\/[^\s;,]+)$/i);
    if (proxyUrlMatch?.[1]) {
      extractedProxyRaw = proxyUrlMatch[1].trim();
      workingLine = workingLine.slice(0, workingLine.length - proxyUrlMatch[0].length).trim();
    } else {
      const ipTailMatch = workingLine.match(
        /(?:^|[:;,\t\s])((?:[^:@\s]+:[^@\s]+@)?\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5}(?::[^:;\s]+:[^:;\s]+)?)?)$/
      );
      if (ipTailMatch?.[1]) {
        extractedProxyRaw = ipTailMatch[1].trim();
        workingLine = workingLine.slice(0, workingLine.length - ipTailMatch[0].length).trim();
      }
    }

    const parsedProxy = extractedProxyRaw ? parseProxyString(extractedProxyRaw) : undefined;
    const maybeProxyIp = parsedProxy?.valid ? parsedProxy.ip : undefined;

    // 2. Check if the entire remaining string is a cookie header/token (without login prefix)
    if (!workingLine.includes('\t')) {
      const wholeCookie = extractSessionCookieToken(workingLine);
      if (wholeCookie && (/^(?:cookie:\s*)?sessionid/i.test(workingLine) || !workingLine.includes(':'))) {
        results.push({
          username: '@cookie_session',
          displayName: 'Проверка Cookie',
          authLabel: 'Session Cookie',
          hasPassword: false,
          sessionCookie: wholeCookie,
          proxyIp: maybeProxyIp,
          proxyRaw: parsedProxy?.valid ? extractedProxyRaw : undefined,
        });
        continue;
      }
    }

    // 3. Extract inline cookie segment if line contains sessionid=... (so ";" inside cookies is preserved!)
    let extractedInlineCookie: string | undefined;
    const inlineCookieMatch = workingLine.match(
      /(?:^|[:|\t])\s*((?:[^:\t]*;\s*)?sessionid(?:_ss)?=[^|\t]+)$/i
    );
    if (inlineCookieMatch?.[1]) {
      extractedInlineCookie = extractSessionCookieToken(inlineCookieMatch[1]);
      if (extractedInlineCookie) {
        workingLine = workingLine
          .slice(0, workingLine.length - inlineCookieMatch[0].length)
          .trim();
      }
    }

    const parts = workingLine
      .split(/[:\t|,]+/)
      .map((p) => p.trim())
      .filter(Boolean);

    if (parts.length === 0 && extractedInlineCookie) {
      results.push({
        username: '@cookie_session',
        displayName: 'Проверка Cookie',
        authLabel: 'Session Cookie',
        hasPassword: false,
        sessionCookie: extractedInlineCookie,
        proxyIp: maybeProxyIp,
        proxyRaw: parsedProxy?.valid ? extractedProxyRaw : undefined,
      });
      continue;
    }

    if (parts.length === 0) continue;

    const isEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(parts[0]);
    const rawUser = isEmail ? parts[0] : parts[0].startsWith('@') ? parts[0] : `@${parts[0]}`;
    const cleanName = isEmail ? parts[0] : rawUser.replace(/^@/, '');

    const maybeCookie =
      extractedInlineCookie || parts.map((p) => extractSessionCookieToken(p)).find(Boolean);
    const maybePassword = !maybeCookie && parts.length > 1 ? parts[1] : undefined;
    const hasSecret = Boolean(maybePassword);

    results.push({
      username: rawUser,
      displayName: cleanName,
      authLabel: maybeCookie
        ? 'Session Cookie'
        : hasSecret
          ? 'Логин + пароль'
          : 'Требуется вход',
      hasPassword: hasSecret,
      password: maybePassword,
      sessionCookie: maybeCookie,
      proxyIp: maybeProxyIp,
      proxyRaw: parsedProxy?.valid ? extractedProxyRaw : undefined,
    });
  }
  return results;
}

export function parseAccountsFromBuffer(buffer: ArrayBuffer, fileName: string): ParsedAccountInput[] {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.txt') || lower.endsWith('.csv') || lower.endsWith('.json')) {
    const text = new TextDecoder('utf-8').decode(buffer);
    return parseBulkAccountsText(text);
  }

  const workbook = XLSX.read(buffer, { type: 'array' });
  const lines: string[] = [];
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, blankrows: false });
    rows.forEach((row, idx) => {
      if (!Array.isArray(row)) return;
      const cells = row.map((c) => (c === null || c === undefined ? '' : String(c).trim())).filter(Boolean);
      if (cells.length === 0) return;
      if (idx === 0 && /^(username|login|аккаунт|логин)$/i.test(cells[0])) return;
      lines.push(cells.join(':'));
    });
  }
  return parseBulkAccountsText(lines.join('\n'));
}
