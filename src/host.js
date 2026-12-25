// dsh-model-line — host half：只做一件事：目录没给出 inputModalities 时，用 llm.resolveModelInfo 补查模型能力。
// 只保留一件事：目录未给出 inputModalities 时，用 llm.resolveModelInfo 兜底查询当前模型是否支持图像输入。
// 不接触凭据、不落盘、不拉网络、不注册定时器；模型显示本身走客户端 modelDirectories store。
const ROUTE_PREFIX = '/_dsh/dsh-model-line';
const MODEL_CAPABILITY_RETRY_MS = 30 * 1000;

export function modelImageInputCapability(info) {
  if (!info || !Array.isArray(info.inputModalities)) return null;
  return info.inputModalities.indexOf('image') !== -1;
}

export function selectionFromArgs(args) {
  const raw = args && typeof args === 'object' ? args.selection : null;
  const provider = raw && typeof raw.provider === 'string' ? raw.provider.trim() : '';
  const model = raw && typeof raw.model === 'string' ? raw.model.trim() : '';
  if (provider.length > 0 && model.length > 0) return { provider: provider, model: model, resolved: true, reason: 'selected' };
  return { provider: '', model: '', resolved: false, reason: raw ? 'selection-incomplete' : 'selection-required' };
}

export default {
  inject: [],
  apply(ctx) {
    const modelImageInputCache = Object.create(null); // { provider: { modelId: boolean } }
    const capabilityPending = Object.create(null);   // 同一 provider/model 并发去重
    const capabilityRetryAt = Object.create(null);   // 失败/未知后的下一次重试时刻

    function llmService() {
      try {
        return ctx.get && typeof ctx.get === 'function' ? ctx.get('llm') : null;
      } catch (err) {
        return null;
      }
    }

    // 与上游 refreshModelCapability 同一判据：只接受 DSH 明确给出的 inputModalities，null 表示未知。
    async function resolveCapability(provider, model) {
      if (!provider || !model) return null;
      const cacheKey = provider + '\u0000' + model;
      const providerMap = Object.hasOwn(modelImageInputCache, provider) ? modelImageInputCache[provider] : null;
      if (providerMap && Object.hasOwn(providerMap, model)) return providerMap[model];
      if (Date.now() < (capabilityRetryAt[cacheKey] || 0)) return null;
      const llm = llmService();
      if (!llm || typeof llm.resolveModelInfo !== 'function') return null;
      if (capabilityPending[cacheKey]) return capabilityPending[cacheKey];
      const task = (async function () {
        let info = null;
        try {
          info = await llm.resolveModelInfo(provider, model);
        } catch (err) {
          capabilityRetryAt[cacheKey] = Date.now() + MODEL_CAPABILITY_RETRY_MS;
          return null;
        }
        const capability = modelImageInputCapability(info);
        if (capability === null) {
          capabilityRetryAt[cacheKey] = Date.now() + MODEL_CAPABILITY_RETRY_MS;
          return null;
        }
        const next = Object.hasOwn(modelImageInputCache, provider) ? modelImageInputCache[provider] : Object.create(null);
        next[model] = capability;
        modelImageInputCache[provider] = next;
        capabilityRetryAt[cacheKey] = 0;
        return capability;
      })();
      capabilityPending[cacheKey] = task;
      const clear = function () { if (capabilityPending[cacheKey] === task) capabilityPending[cacheKey] = null; };
      task.then(clear, clear);
      return task;
    }

    const ROUTES = {
      getModelInfo: async function (args) {
        const sel = selectionFromArgs(args);
        if (!sel.resolved) return { provider: '', model: '', acceptsImageInput: null, reason: sel.reason };
        const acceptsImageInput = await resolveCapability(sel.provider, sel.model);
        return { provider: sel.provider, model: sel.model, acceptsImageInput: acceptsImageInput, reason: 'resolved' };
      },
    };

    function readBody(req, maxBytes) {
      return new Promise(function (resolve, reject) {
        const chunks = [];
        let size = 0;
        req.on('data', function (chunk) {
          size += chunk.length;
          if (size > maxBytes) {
            const err = new Error('body too large');
            err.status = 413;
            reject(err);
            if (typeof req.destroy === 'function') req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        req.on('end', function () { resolve(Buffer.concat(chunks).toString('utf8')); });
        req.on('error', reject);
      });
    }

    function respond(res, status, payload) {
      const body = JSON.stringify(payload);
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        'Cache-Control': 'no-store',
      });
      res.end(body);
    }

    ctx.inject(['connection', 'webServer'], function (webCtx) {
      webCtx.effect(function () {
        return webCtx.webServer.register({
          kind: 'prefix',
          path: ROUTE_PREFIX,
          handler: async function (req, res) {
            let method = '';
            try {
              const connection = webCtx.connection;
              const rejection = connection && typeof connection.requestRejection === 'function'
                ? connection.requestRejection(req)
                : undefined;
              if (rejection !== undefined) {
                respond(res, rejection, { error: rejection === 401 ? 'authentication required' : 'request rejected' });
                return;
              }
              const url = new URL(req.url || '/', 'http://localhost');
              const path = url.pathname;
              if (!path.startsWith(ROUTE_PREFIX + '/')) {
                respond(res, 404, { error: 'not found' });
                return;
              }
              method = decodeURIComponent(path.slice(ROUTE_PREFIX.length + 1));
              const fn = Object.hasOwn(ROUTES, method) ? ROUTES[method] : null;
              if (typeof fn !== 'function') {
                respond(res, 404, { error: 'unknown method: ' + method });
                return;
              }
              let args = {};
              if (req.method === 'POST' || req.method === 'PUT') {
                const raw = await readBody(req, 64 * 1024);
                if (raw.length > 0) {
                  try { args = JSON.parse(raw); } catch (e) { respond(res, 400, { error: 'invalid JSON body' }); return; }
                }
              }
              const result = await fn(args);
              respond(res, 200, result);
            } catch (err) {
              const status = (err && err.status) || 500;
              if (status === 500) {
                console.warn('[dsh-model-line] RPC ' + (method || 'unknown') + ' failed: ' + String((err && err.stack) || err));
              }
              if (res.headersSent) { if (typeof res.destroy === 'function') res.destroy(err); return; }
              respond(res, status, { error: status === 500 ? 'internal error' : String((err && err.message) || err) });
            }
          },
        });
      }, 'dsh-model-line: Web routes');
    });
  },
};
