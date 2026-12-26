/**
 * Firebase session lifecycle. The LMS coordinator invalidates its own context
 * when authenticated identity changes.
 */
(function () {
  function createLmsAuth({ contextError, invalidateContexts }) {
    const JWT_SESSION_KEY = 'mindx_lms_jwt_session';
    const AUTH_DISCONNECTED_KEY = 'mindx_lms_auth_disconnected';
    const FIREBASE_TOKEN_URL = 'https://securetoken.googleapis.com/v1/token';
    function decodeBase64Url(str) {
      const padded = str.replace(/-/g, '+').replace(/_/g, '/').padEnd(str.length + ((4 - (str.length % 4)) % 4), '=');
      if (typeof atob === 'function') {
        const bin = atob(padded);
        const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
        return new TextDecoder('utf-8').decode(bytes);
      }
      return Buffer.from(padded, 'base64').toString('utf8');
    }

    function parseJwtPayload(token) {
      if (!token || typeof token !== 'string') return null;
      const parts = token.split('.');
      if (parts.length < 2) return null;
      try {
        return JSON.parse(decodeBase64Url(parts[1]));
      } catch (_) {
        return null;
      }
    }

    function getSessionStorageArea() {
      if (typeof chrome !== 'undefined' && chrome.storage) {
        return chrome.storage.local || chrome.storage.session || null;
      }
      return null;
    }

    async function getStoredAuth() {
      const area = getSessionStorageArea();
      if (!area) return null;
      try {
        const res = await area.get(JWT_SESSION_KEY);
        return res ? res[JWT_SESSION_KEY] || null : null;
      } catch (_) {
        return null;
      }
    }

    let authWrites = Promise.resolve();
    let latestAuth = null;

    function updateAuth(write) {
      const operation = authWrites.then(write);
      authWrites = operation.catch(() => {});
      return operation;
    }

    function jwtOwner(payload) {
      return payload?.id || payload?.user_id || payload?.sub || null;
    }

    function sameFirebaseProject(a, b) {
      return (!a?.iss || !b?.iss || a.iss === b.iss) &&
        (!a?.aud || !b?.aud || a.aud === b.aud);
    }

    function saveJwtToken(token, extra = {}, { expectedToken = null, expectedRefreshToken = null } = {}) {
      if (!token) return Promise.resolve(null);
      return updateAuth(async () => {
        const area = getSessionStorageArea();
        const payload = parseJwtPayload(token);
        if (!jwtOwner(payload)) return null;
        const existing = await getStoredAuth();
        if (expectedToken && (existing?.token !== expectedToken || (expectedRefreshToken && existing?.firebaseRefreshToken !== expectedRefreshToken))) {
          if (!existing || existing.userId !== jwtOwner(payload) || !sameFirebaseProject(payload, parseJwtPayload(existing.token))) throw contextError();
          return existing;
        }
        if (!existing && (await area?.get(AUTH_DISCONNECTED_KEY))?.[AUTH_DISCONNECTED_KEY]) return null;
        const nextUserId = jwtOwner(payload);
        const priorPayload = parseJwtPayload(existing?.token);
        const sameUser = Boolean(existing && nextUserId === existing.userId && sameFirebaseProject(payload, priorPayload));
        const prior = sameUser ? existing : {};
        const newLogin = Boolean(sameUser && payload.auth_time && priorPayload?.auth_time && payload.auth_time > priorPayload.auth_time);
        const hasFirebaseCredentials = Boolean(extra.firebaseRefreshToken && extra.firebaseApiKey);
        // JWT cũ từ tab LMS không ghi đè JWT vừa được gia hạn trong nền.
        if (sameUser && !newLogin && existing.token !== token && (Number(priorPayload?.iat) > Number(payload.iat) ||
            (priorPayload?.iat === payload.iat && Number(priorPayload?.exp) > Number(payload.exp)))) {
          token = existing.token;
        }
        const tokenPayload = parseJwtPayload(token);
        const useCapturedCredentials = hasFirebaseCredentials && (!sameUser || newLogin || !prior.firebaseRefreshToken || extra.refreshExchange || extra.replaceFirebaseCredentials);
        const record = {
          token,
          expMs: tokenPayload.exp ? tokenPayload.exp * 1000 : null,
          userId: nextUserId,
          email: payload.email || extra.email || prior.email || null,
          teacherId: extra.teacherId || prior.teacherId || null,
          username: extra.username || payload.username || prior.username || '',
          fullName: extra.fullName || payload.name || prior.fullName || '',
          profileResolved: Boolean(extra.profileResolved || prior.profileResolved),
          profileResolvedAt: extra.profileResolved ? Date.now() : (prior.profileResolvedAt || (prior.profileResolved ? prior.savedAt : null)),
          firebaseRefreshToken: useCapturedCredentials ? extra.firebaseRefreshToken : (newLogin ? null : prior.firebaseRefreshToken || null),
          firebaseApiKey: useCapturedCredentials ? extra.firebaseApiKey : (newLogin ? null : prior.firebaseApiKey || null),
          refreshInvalid: useCapturedCredentials || newLogin ? false : Boolean(prior.refreshInvalid),
          savedAt: existing?.savedAt || Date.now()
        };
        if (existing && !sameUser) {
          await invalidateContexts();
          await clearAccountCache(area);
          await area?.set({ mindx_classes_cache: null, mindx_active_teacher_key: '' });
        }
        // Tránh ghi storage cho mọi request có cùng JWT và cùng thông tin phiên.
        if (!existing || Object.keys(record).some(key => key !== 'savedAt' && record[key] !== existing[key])) {
          record.savedAt = Date.now();
          await area?.set({ [JWT_SESSION_KEY]: record });
        }
        latestAuth = record;
        return record;
      });
    }

    function saveTeacherId(teacherId, extraProfile = {}, expectedUser = null) {
      if (!teacherId) return Promise.resolve();
      return updateAuth(async () => {
        const area = getSessionStorageArea();
        const existing = await getStoredAuth();
        if (!existing || !area || (expectedUser && existing.userId !== expectedUser)) return;
        const record = { ...existing, teacherId };
        if (extraProfile.email) record.email = extraProfile.email;
        if (extraProfile.username) record.username = extraProfile.username;
        if (extraProfile.fullName) record.fullName = extraProfile.fullName;
        if (extraProfile.profileResolved || extraProfile.username || extraProfile.fullName) {
          record.profileResolved = true;
          record.profileResolvedAt = Date.now();
        }
        if (Object.keys(record).some(key => record[key] !== existing[key])) await area.set({ [JWT_SESSION_KEY]: record });
        latestAuth = record;
      });
    }

    // Chỉ đọc Firebase persistence từ tab LMS đã được xác thực. Không tải lại trang.
    async function readFirebaseSessions(tabId) {
      if (!Number.isInteger(tabId) || tabId < 0 || !globalThis.chrome?.scripting) return [];
      try {
        const results = await chrome.scripting.executeScript({
          target: { tabId },
          func: async () => {
            if (location.origin !== 'https://lms.mindx.edu.vn') return [];
            const users = [];
            const add = (key, value) => {
              if (!String(key).startsWith('firebase:authUser:')) return;
              const user = typeof value === 'string' ? JSON.parse(value) : value;
              const manager = user?.stsTokenManager;
              if (!manager?.accessToken) return;
              users.push({ token: manager.accessToken, refreshToken: manager.refreshToken,
                apiKey: user.apiKey || String(key).split(':')[2], expMs: manager.expirationTime,
                email: user.email || '', fullName: user.displayName || '', uid: user.uid });
            };
            try {
              await new Promise(resolve => {
                const request = indexedDB.open('firebaseLocalStorageDb');
                request.onerror = request.onblocked = () => resolve();
                request.onupgradeneeded = () => request.transaction.abort();
                request.onsuccess = () => {
                  const db = request.result;
                  try {
                    if (!db.objectStoreNames.contains('firebaseLocalStorage')) { db.close(); resolve(); return; }
                    const tx = db.transaction('firebaseLocalStorage', 'readonly');
                    tx.oncomplete = tx.onabort = tx.onerror = () => { db.close(); resolve(); };
                    const all = tx.objectStore('firebaseLocalStorage').getAll();
                    all.onsuccess = () => {
                      for (const item of all.result || []) {
                        try { add(item?.fbase_key, item?.value); } catch (_) {}
                      }
                    };
                  } catch (_) { db.close(); resolve(); }
                };
              });
            } catch (_) {}
            // Firebase có thể dùng localStorage hoặc sessionStorage tùy persistence của ứng dụng.
            for (const storageName of ['localStorage', 'sessionStorage']) {
              try {
                const storage = globalThis[storageName];
                for (let i = 0; i < storage.length; i++) {
                  const key = storage.key(i);
                  if (key?.startsWith('firebase:authUser:')) {
                    try { add(key, storage.getItem(key)); } catch (_) {}
                  }
                }
              } catch (_) {}
            }
            return users;
          }
        });
        return Array.isArray(results?.[0]?.result) ? results[0].result : [];
      } catch (_) { return []; }
    }

    async function captureFirebaseSession(tabId, { expectedToken = null, expectedEmail = null, replaceCredentials = false } = {}) {
      const current = await getStoredAuth();
      const reference = parseJwtPayload(expectedToken || (!expectedEmail ? current?.token : null));
      const expectedOwner = jwtOwner(reference) || (!expectedEmail ? current?.userId : null);
      if (expectedToken && current?.userId && expectedOwner !== current.userId) return null;
      const email = String(expectedEmail || '').trim().toLowerCase();
      const candidates = (await readFirebaseSessions(tabId)).filter(data => {
        const payload = parseJwtPayload(data.token);
        const owner = jwtOwner(payload);
        return owner && (!data.uid || data.uid === (payload.user_id || payload.sub || owner)) &&
          (!expectedOwner || owner === expectedOwner) && sameFirebaseProject(reference, payload) &&
          (!email || String(payload.email || data.email || '').toLowerCase() === email);
      });
      if (!candidates.length || (!expectedOwner && new Set(candidates.map(c => jwtOwner(parseJwtPayload(c.token)))).size !== 1)) return null;
      candidates.sort((a, b) => Number(Boolean(b.refreshToken && b.apiKey)) - Number(Boolean(a.refreshToken && a.apiKey)) || (Number(b.expMs) || 0) - (Number(a.expMs) || 0));
      const data = candidates[0];
      const priorToken = expectedToken || current?.token;
      const token = /^Bearer\s+/i.test(priorToken || '') ? 'Bearer ' + data.token.replace(/^Bearer\s+/i, '') : data.token;
      return saveJwtToken(token, {
        email: data.email, fullName: data.fullName,
        firebaseRefreshToken: data.refreshToken, firebaseApiKey: data.apiKey,
        replaceFirebaseCredentials: replaceCredentials
      }, { expectedToken: expectedEmail ? null : current?.token || null });
    }

    function isTokenFresh(authRecord, rejectedToken = null) {
      if (!authRecord?.token || authRecord.refreshInvalid || authRecord.token === rejectedToken) return false;
      return !authRecord.expMs || Date.now() < authRecord.expMs;
    }

    function authError(message, code = 'TOKEN_EXPIRED') {
      return Object.assign(new Error(message), { errorCode: code, code });
    }

    async function refreshFirebaseAuth(auth) {
      if (!auth?.firebaseRefreshToken || !auth.firebaseApiKey || auth.refreshInvalid) return null;
      let response;
      try {
        response = await fetch(`${FIREBASE_TOKEN_URL}?key=${encodeURIComponent(auth.firebaseApiKey)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: auth.firebaseRefreshToken }).toString(),
          credentials: 'omit',
          cache: 'no-store',
          signal: AbortSignal.timeout(15000)
        });
      } catch (err) {
        throw authError('Không kết nối được dịch vụ gia hạn phiên MindX. Vui lòng thử lại.', err?.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK_ERROR');
      }
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        const reason = String(body?.error?.message || '').split(' : ')[0];
        if (/^(TOKEN_EXPIRED|INVALID_REFRESH_TOKEN|USER_DISABLED|USER_NOT_FOUND|PROJECT_NUMBER_MISMATCH|API_KEY_INVALID|INVALID_GRANT_TYPE|MISSING_REFRESH_TOKEN)$/.test(reason) || /^API key not valid/i.test(reason) || response.status === 401) {
          await updateAuth(async () => {
            const current = await getStoredAuth();
            if (current?.token !== auth.token || current.firebaseRefreshToken !== auth.firebaseRefreshToken) return;
            const invalid = { ...current, firebaseRefreshToken: null, firebaseApiKey: null, refreshInvalid: true };
            await getSessionStorageArea()?.set({ [JWT_SESSION_KEY]: invalid });
            latestAuth = invalid;
          });
          throw authError('Phiên đăng nhập MindX đã bị thu hồi hoặc hết hạn. Vui lòng đăng nhập lại trong Cấu hình.');
        }
        if (response.status === 403 || response.status === 400) {
          throw authError('Firebase từ chối gia hạn phiên MindX. Hãy kết nối lại trong Cấu hình.', 'AUTH_REFRESH_UNAVAILABLE');
        }
        throw authError('Dịch vụ gia hạn phiên MindX tạm thời không phản hồi.', response.status === 429 ? 'RATE_LIMIT' : 'SERVICE_UNAVAILABLE');
      }
      const next = parseJwtPayload(body?.id_token);
      const prior = parseJwtPayload(auth.token);
      if (!next || jwtOwner(next) !== auth.userId ||
          (body.user_id && body.user_id !== (next.user_id || next.sub || auth.userId)) ||
          !sameFirebaseProject(prior, next) || !next.exp || next.exp * 1000 <= Date.now()) {
        throw authError('Dịch vụ gia hạn trả về phiên MindX không đúng tài khoản.', 'CONTEXT_CHANGED');
      }
      const token = /^Bearer\s+/i.test(auth.token) ? `Bearer ${body.id_token}` : body.id_token;
      return saveJwtToken(token, {
        firebaseRefreshToken: body.refresh_token || auth.firebaseRefreshToken,
        firebaseApiKey: auth.firebaseApiKey,
        refreshExchange: true
      }, { expectedToken: auth.token, expectedRefreshToken: auth.firebaseRefreshToken });
    }

    let authRecovery = null;
    let lastEnrollmentProbe = null;

    async function getValidAuth({ rejectedToken = null } = {}) {
      const stored = await getStoredAuth();
      latestAuth = stored;
      if (isTokenFresh(stored, rejectedToken)) return stored;

      if (!authRecovery) {
        authRecovery = (async () => {
          let current = await getStoredAuth();
          if (isTokenFresh(current, rejectedToken)) return current;
          if (current?.firebaseRefreshToken && !current.refreshInvalid) return refreshFirebaseAuth(current);
          if (current?.refreshInvalid || (!current && (await getSessionStorageArea()?.get(AUTH_DISCONNECTED_KEY))?.[AUTH_DISCONNECTED_KEY])) return null;
          // Migration từ bản cũ: chỉ đọc phiên nếu có tab đã mở, không dò lại liên tục.
          if (lastEnrollmentProbe?.token === (current?.token || null) && Date.now() - lastEnrollmentProbe.at < 60000) return null;
          lastEnrollmentProbe = { token: current?.token || null, at: Date.now() };
          const tabs = await globalThis.chrome?.tabs?.query?.({ url: ['https://lms.mindx.edu.vn/*'] }).catch(() => []);
          for (const tab of tabs || []) {
            const captured = await captureFirebaseSession(tab.id, { expectedToken: current?.token });
            if (isTokenFresh(captured, rejectedToken)) return captured;
            if (captured?.firebaseRefreshToken) return refreshFirebaseAuth(captured);
          }
          return null;
        })().finally(() => { authRecovery = null; });
      }
      const recovered = await authRecovery;
      if (isTokenFresh(recovered, rejectedToken)) {
        if (stored?.userId && recovered.userId !== stored.userId) throw contextError();
        return recovered;
      }
      throw authError('Chưa có phiên MindX có thể gia hạn. Vui lòng đăng nhập một lần trong Cấu hình.');
    }

    function resumeAuthCapture() {
      lastEnrollmentProbe = null;
      return updateAuth(async () => {
        const area = getSessionStorageArea();
        if ((await area?.get(AUTH_DISCONNECTED_KEY))?.[AUTH_DISCONNECTED_KEY]) await area.set({ [AUTH_DISCONNECTED_KEY]: false });
      });
    }

    async function clearAccountCache(area) {
      const allKeys = await area?.get(null);
      const cacheKeys = Object.keys(allKeys || {}).filter(key =>
        key === 'mindx_sessions_cache' || key.startsWith('mindx_sessions_cache:') || key.startsWith('mindx_classes_cache:') || key.startsWith('mindx_fill_partial:'));
      if (cacheKeys.length) await area.remove?.(cacheKeys);
    }

    function disconnectAuth() {
      return updateAuth(async () => {
        latestAuth = null;
        await invalidateContexts();
        const area = getSessionStorageArea();
        await clearAccountCache(area);
        await area?.set({ [JWT_SESSION_KEY]: null, [AUTH_DISCONNECTED_KEY]: true,
          mindx_classes_cache: null, mindx_active_teacher_key: '' });
      });
    }


    return {
      parseJwtPayload, getSessionStorageArea, getStoredAuth, saveJwtToken,
      saveTeacherId, captureFirebaseSession, getValidAuth, resumeAuthCapture,
      disconnectAuth, jwtOwner, sameFirebaseProject, isTokenFresh, authError,
      getLatestAuth: () => latestAuth
    };
  }
  globalThis.createLmsAuth = createLmsAuth;
  if (typeof module !== 'undefined' && module.exports) module.exports = createLmsAuth;
})();
