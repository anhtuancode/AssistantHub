/** GraphQL transport and a single authenticated retry. */
(function () {
  function createGraphqlClient({ LMS_GRAPHQL_URL, jwtOwner, parseJwtPayload,
    getLatestAuth, getValidAuth, sameFirebaseProject, isTokenFresh, contextError, authError }) {
    async function graphqlRequest(endpoint, operationName, variables, query, { token, _retriedAuth = false } = {}) {
      const owner = jwtOwner(parseJwtPayload(token));
      const latestAuth = getLatestAuth();
      if (endpoint === LMS_GRAPHQL_URL && owner && latestAuth?.userId) {
        if (owner !== latestAuth.userId || !sameFirebaseProject(parseJwtPayload(token), parseJwtPayload(latestAuth.token))) throw contextError();
        if (isTokenFresh(latestAuth) && latestAuth.token !== token && Number(latestAuth.expMs) >= Number(parseJwtPayload(token)?.exp) * 1000) {
          token = latestAuth.token;
        }
      }
      const headers = { 'Content-Type': 'application/json' };
      if (token) {
        headers.Authorization = token;
      }

      const started = globalThis.performance?.now();
      let res;
      try {
        res = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify({ operationName, variables, query }),
          signal: AbortSignal.timeout(25000)
        });
      } catch (err) {
        throw authError(`Không nhận được phản hồi LMS (${operationName}).`, err?.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK_ERROR');
      }
      if (globalThis.MEO_PERF && started != null) {
        console.debug('[Hub]', operationName, Math.round(performance.now() - started), 'ms', res.status, res.headers?.get('content-length'));
      }
      let json = null;
      try { json = await res.json(); } catch (_) {}
      const errors = Array.isArray(json?.errors) ? json.errors : [];
      const msg = errors.map(e => e.message).filter(Boolean).join('; ') || String(json?.message || json?.error?.message || '');
      const isAuthErr = res.status === 401 || errors.some(e => e.extensions?.code === 'UNAUTHENTICATED') ||
        /unauthenticated|jwt|token expired|invalid token/i.test(msg) || (res.status !== 403 && /unauthorized/i.test(msg));
      if (isAuthErr) {
        // Chỉ gửi lại yêu cầu bị từ chối xác thực. Không lặp mutation khi đã có dữ liệu một phần.
        if (!_retriedAuth && endpoint === LMS_GRAPHQL_URL && !json?.data) {
          const refreshed = await getValidAuth({ rejectedToken: token });
          if (owner && (owner !== refreshed.userId || !sameFirebaseProject(parseJwtPayload(token), parseJwtPayload(refreshed.token)))) throw contextError();
          return graphqlRequest(endpoint, operationName, variables, query, { token: refreshed.token, _retriedAuth: true });
        }
        if (json?.data) throw authError('LMS trả về dữ liệu một phần. Hãy tải lại buổi học để kiểm tra trước khi thử lại.', 'SAVE_UNVERIFIED');
        throw authError('Máy chủ MindX đã từ chối phiên đăng nhập. Vui lòng kiểm tra kết nối trong Cấu hình.');
      }
      if (res.status === 403 || errors.some(e => e.extensions?.code === 'FORBIDDEN')) {
        throw authError(`MindX từ chối quyền thực hiện ${operationName}.`, 'ACCESS_DENIED');
      }
      if (errors.length || !res.ok || json?.data == null) {
        const detail = errors.length ? msg || 'GraphQL error' : `GraphQL HTTP ${res.status ?? 'unknown'}`;
        const err = authError(`[${operationName}] ${detail}`, res.status === 429 ? 'RATE_LIMIT' : 'GRAPHQL_ERROR');
        err.operationName = operationName;
        err.rawMessage = detail;
        throw err;
      }

      return json.data;
    }

    return graphqlRequest;
  }
  globalThis.createGraphqlClient = createGraphqlClient;
  if (typeof module !== 'undefined' && module.exports) module.exports = createGraphqlClient;
})();
