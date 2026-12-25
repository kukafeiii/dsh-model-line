window.__ModuleLoader__.load({ id: "dsh-model-line", factory: (require) => {
var module = { exports: {} }; var exports = module.exports;
// dsh-model-line — client half：在输入框下方单独一行显示当前会话的服务商与模型。
// 数据来源：DSH 模型切换器所用的同一份 per-session 目录 store（ctx.get('modelDirectories')）；
// 模型切换会立即发布到该 store，显示路径无轮询、无 host HTTP。
// 目录未给出 inputModalities 时，向 host 的 getModelInfo（llm.resolveModelInfo）取一次能力兜底。
'use strict';

const React = require('react');
const RPC_BASE = '/_dsh/dsh-model-line';
const RPC_TIMEOUT_MS = 15000;
const LOCALE_NAMESPACE = 'dsh-model-line';
const LOCALES = {"zh":{"meta.title":"底部信息栏（仅模型）","meta.description":"在输入框下方只显示当前会话的服务商与模型。","ui.unknown":"未知","ui.unknownModel":"未知模型","ui.vision":"视觉","ui.supportsImageInput":"当前模型支持图像输入","ui.modelCapabilityPending":"正在确认模型能力","ui.provider":"{provLabel} · {modelLabel}"},"en":{"meta.title":"Bottom info bar (model only)","meta.description":"Shows only the current session provider and model under the composer.","ui.unknown":"Unknown","ui.unknownModel":"Unknown model","ui.vision":"Vision","ui.supportsImageInput":"This model accepts image input","ui.modelCapabilityPending":"Checking model capabilities","ui.provider":"{provLabel} · {modelLabel}"}};

let localeService = null;
const capabilityCache = Object.create(null);

// 宿主自己的 entry（activity / usage）挂在同一个 composer dock 里；
// 观察到它们存在时，根节点标记 data-native-pills，CSS 负责把模型行放到原生那行下面。
const nativeDockState = { pills: false, listeners: new Set() };
function hasNativeDockPills(slots) {
  if (!slots || typeof slots.entries !== 'function') return false;
  const entries = slots.entries('conversation.composer.dock');
  if (!Array.isArray(entries)) return false;
  return entries.some(function (entry) {
    const id = entry && entry.options && entry.options.id;
    return id === 'activity' || id === 'usage';
  });
}
function useNativeDockPills() {
  const [pills, setPills] = React.useState(nativeDockState.pills);
  React.useEffect(function () {
    nativeDockState.listeners.add(setPills);
    setPills(nativeDockState.pills);
    return function () { nativeDockState.listeners.delete(setPills); };
  }, []);
  return pills;
}

function scheduleTimeout(fn, ms) {
  try { if (typeof setTimeout === 'function') return setTimeout(fn, ms); } catch (err) { /* 继续试 window */ }
  if (typeof window !== 'undefined' && window && typeof window.setTimeout === 'function') {
    try { return window.setTimeout(fn, ms); } catch (err) { return null; }
  }
  return null;
}
function cancelTimeout(id) {
  if (id === null || id === undefined) return;
  try { if (typeof clearTimeout === 'function') { clearTimeout(id); return; } } catch (err) { /* 继续试 window */ }
  if (typeof window !== 'undefined' && window && typeof window.clearTimeout === 'function') {
    try { window.clearTimeout(id); } catch (err) { /* 放弃 */ }
  }
}

function languageTag() {
  let tag = '';
  try {
    if (localeService) {
      if (typeof localeService.getLanguage === 'function') tag = String(localeService.getLanguage() || '');
      else if (typeof localeService.language === 'string') tag = localeService.language;
      else if (typeof localeService.locale === 'string') tag = localeService.locale;
    }
  } catch (err) { tag = ''; }
  if (!tag) {
    try { if (typeof navigator !== 'undefined' && navigator && navigator.language) tag = String(navigator.language); } catch (err) { tag = ''; }
  }
  return tag.toLowerCase();
}
function dictionary() {
  const tag = languageTag();
  if (tag.indexOf('zh') === 0) return LOCALES.zh || LOCALES.en || {};
  return LOCALES.en || {};
}
function t(key, params) {
  const d = dictionary();
  const fallback = LOCALES.en || {};
  let text = Object.hasOwn(d, key) ? d[key] : (Object.hasOwn(fallback, key) ? fallback[key] : key);
  if (params && typeof params === 'object') {
    text = String(text).replace(/\{(\w+)\}/g, function (m, name) {
      return Object.hasOwn(params, name) ? String(params[name]) : m;
    });
  }
  return text;
}

function installStyles() {
  if (typeof document === 'undefined' || !document || typeof document.createElement !== 'function') return function () {};
  try {
    if (document.head && typeof document.querySelector === 'function' && document.querySelector('style[data-plugin-css="dsh-model-line"]') !== null) {
      return function () {};
    }
    if (!document.head) return function () {};
    const style = document.createElement('style');
    style.dataset.plugin = 'dsh-model-line';
    style.dataset.pluginCss = 'dsh-model-line';
    style.textContent = [
      '/* 视觉胶囊配色是固定值而非色板变量：色板蓝在深色主题会翻成 #66a3ff，而胶囊的白字对比度是按 #0057ff 实测的，跟随翻转会跌破 4.5:1。 */',
      '.bi-root { --bi-vision-border: #0044cc; --bi-vision-bg: #0057ff; --bi-label-primary: var(--dsw-alias-label-primary, #333); --bi-label-supporting: #3f444a; --bi-line: calc(20px + var(--dsh-content-font-delta-secondary, 0px)); text-align: center; box-sizing: border-box; width: var(--dsh-chat-content-width, 100%); max-width: 100%; padding: 4px 0px 0px; margin: 0 auto; display: flex; flex-direction: column; justify-content: flex-end; align-items: stretch; gap: 0; align-self: center; height: auto; font-size: var(--dsh-content-font-size-secondary, 13px); line-height: var(--bi-line); color: var(--bi-label-supporting); font-variant-numeric: tabular-nums; user-select: none; -webkit-user-select: none; }',
      '/* 模型行单独占第二行：原生统计（data-composer-stat）保持第一行 order 0，模型行 order 1 + flex-basis 100%。 */',
      '[data-composer-dock]:has(.bi-root[data-native-pills="true"]) { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; column-gap: 12px; row-gap: 0; }',
      '[data-composer-dock]:has(.bi-root[data-native-pills="true"]) > [data-slot="conversation.composer.dock"] { display: contents; }',
      '[data-composer-dock] .bi-root[data-native-pills="true"] { flex: 0 0 100%; width: 100%; min-width: 0; order: 1; }',
      '[data-composer-dock]:has(.bi-root[data-native-pills="true"]) [data-composer-stat] { order: 0; min-width: 0; max-width: 100%; max-height: calc(22px + var(--dsh-content-font-delta-secondary, 0px)); overflow: hidden; }',
      '.bi-row { display: inline-flex; align-items: center; justify-content: center; flex-wrap: wrap; max-width: 100%; min-width: 0; }',
      '.bi-model-group { display: inline-flex; align-items: center; justify-content: center; flex-wrap: wrap; max-width: 100%; min-width: 0; min-height: var(--bi-line); vertical-align: top; }',
      '.bi-model-provider, .bi-model-dot { display: inline-flex; align-items: center; height: 16px; line-height: 14px; }',
      '.bi-model-provider { color: var(--bi-label-primary); font-weight: 700; }',
      '.bi-model-detail { display: inline-flex; align-items: center; min-width: 0; max-width: 100%; }',
      '.bi-model-dot { margin: 0 4px; flex: 0 0 auto; }',
      '.bi-model-name { min-width: 0; overflow-wrap: anywhere; }',
      '/* 视觉能力是模型属性，不是告警：电光蓝实色、白字；高度收紧到字形范围内，避免压过同一行文字。 */',
      '.bi-vision { display: inline-flex; align-items: center; box-sizing: border-box; min-width: 0; max-width: 100%; height: 16px; margin: 0; padding: 0 6px; border: 1px solid var(--bi-vision-border); border-radius: 999px; color: #fff; background: var(--bi-vision-bg); font-size: 12px; font-weight: 600; line-height: 14px; white-space: nowrap; }',
      '.bi-vision-model { min-width: 0; overflow: hidden; text-overflow: ellipsis; }',
      '.bi-vision-kind { flex: 0 0 auto; margin-left: 4px; }',
      '.bi-model-capability-pending { pointer-events: none; }',
    ].join('\n');
    document.head.appendChild(style);
    return function () { try { if (style.parentNode) style.parentNode.removeChild(style); } catch (err) { /* 卸载清理失败无害 */ } };
  } catch (err) {
    return function () {};
  }
}

function rpc(method, args) {
  let abortReason = null;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? scheduleTimeout(function () { abortReason = 'request timed out'; controller.abort(); }, RPC_TIMEOUT_MS) : null;
  const request = typeof fetch === 'function' ? fetch(RPC_BASE + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args || {}),
    signal: controller ? controller.signal : undefined,
  }) : Promise.reject(new Error('fetch is unavailable'));
  return request.then(function (res) {
    if (!res.ok) {
      return res.text().then(function (raw) {
        let body = null;
        try { body = JSON.parse(raw); } catch (e) { /* 非 JSON 错误体 */ }
        throw new Error((body && body.error) || ('HTTP ' + res.status));
      });
    }
    return res.text().then(function (raw) {
      try { return JSON.parse(raw); } catch (e) { throw new Error('could not parse response'); }
    });
  }).catch(function (err) {
    if (abortReason !== null) throw new Error(abortReason);
    throw err;
  }).finally(function () { cancelTimeout(timer); });
}

// 目录缺 inputModalities 时的能力兜底：只问 host 一个方法，失败/未知保持 null（占位不误标）。
function requestCapability(provider, model) {
  return rpc('getModelInfo', { selection: { provider: provider, model: model } }).then(function (res) {
    if (res && res.acceptsImageInput === true) return true;
    if (res && res.acceptsImageInput === false) return false;
    return null;
  }).catch(function () { return null; });
}

// 只有目录以分隔符明确写成「服务商 + 模型」时才去重；例如 OpenAICode 不是 OpenAI 的重复前缀。
function modelLabelWithoutProvider(modelLabel, providerLabel) {
  if (!modelLabel || !providerLabel) return modelLabel;
  if (modelLabel.toLowerCase().indexOf(providerLabel.toLowerCase()) !== 0) return modelLabel;
  const suffix = modelLabel.slice(providerLabel.length);
  if (!/^[\s·._/-]+/.test(suffix)) return modelLabel;
  return suffix.replace(/^[\s·._/-]+/, '') || modelLabel;
}

function modelSeparator() {
  return React.createElement('span', { className: 'bi-model-dot', 'aria-hidden': 'true' }, '·');
}

// 仅在 DSH 模型目录明确声明 inputModalities 包含 image 时，将「完整模型名 视觉」合并为一个椭圆。
function modelLabelWithCapability(model) {
  const label = model.modelLabel;
  if (model.acceptsImageInput === null || model.acceptsImageInput === undefined) {
    return React.createElement('span', {
      className: 'bi-model-capability-pending bi-model-name',
      title: t('ui.modelCapabilityPending'),
    }, label);
  }
  if (model.acceptsImageInput !== true) return React.createElement('span', { className: 'bi-model-name' }, label);
  return React.createElement('span', { className: 'bi-vision', title: t('ui.supportsImageInput') },
    React.createElement('span', { className: 'bi-vision-model' }, label),
    React.createElement('span', { className: 'bi-vision-kind' }, t('ui.vision')));
}

function modelDetail(model) {
  return React.createElement('span', { className: 'bi-model-detail' },
    modelSeparator(), modelLabelWithCapability(model));
}

// 服务商 + 具体模型（纯显示）：模型目录名可能重复服务商前缀（如 DeepSeek V4 Flash）；
// 始终拆分为「DeepSeek · V4 Flash」，既保留服务商信息，也不让模型名重复前缀。
function providerGroup(model) {
  const provLabel = model && model.providerDisplay ? model.providerDisplay : t('ui.unknown');
  const fullLabel = model && model.modelDisplay ? model.modelDisplay
    : (model && model.model ? model.model : t('ui.unknownModel'));
  const modelLabel = modelLabelWithoutProvider(fullLabel, provLabel);
  const title = model && model.model
    ? t('ui.provider', { provLabel: provLabel, modelLabel: fullLabel })
    : '';
  const body = model && model.model
    ? modelDetail({ acceptsImageInput: model.acceptsImageInput, modelLabel: modelLabel })
    : React.createElement('span', { className: 'bi-model-name' }, fullLabel);
  return React.createElement('span', { key: 'prov', className: 'bi-model-group', title: title },
    React.createElement('b', { className: 'bi-model-provider' }, provLabel),
    body);
}

function resolveSessionId(props, ctx) {
  try {
    if (props && props.sessionId) return props.sessionId;
    if (props && props.session && props.session.sessionId) return props.session.sessionId;
    const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : null;
    const cur = sessions && sessions.list && sessions.list.getSnapshot().current;
    if (cur) return cur;
  } catch (err) { /* 拿不到会话 ID：保持空态 */ }
  return '';
}

module.exports = {
  inject: ['slots', 'locale'],
  async apply(ctx) {
    try { localeService = ctx.locale || (typeof ctx.get === 'function' ? ctx.get('locale') : null); } catch (err) { localeService = null; }
    if (localeService && typeof localeService.register === 'function') {
      try {
        const disposeDictionaries = localeService.register(LOCALE_NAMESPACE, LOCALES);
        if (typeof ctx.effect === 'function') ctx.effect(function () { return disposeDictionaries; }, 'dsh-model-line: dictionaries');
      } catch (err) { /* 注册失败：退回内置字典 */ }
    }

    let slots = ctx.slots || (typeof ctx.get === 'function' ? ctx.get('slots') : undefined);
    for (let i = 0; slots === undefined && i < 80; i++) {
      await new Promise(function (resolve) {
        const id = scheduleTimeout(resolve, Math.min(300 + i * 20, 1000));
        if (id === null) resolve();
      });
      slots = ctx.slots || (typeof ctx.get === 'function' ? ctx.get('slots') : undefined);
    }
    if (slots === undefined) {
      console.warn('[dsh-model-line] slots 服务 45s 内未就绪，信息栏未注册');
      return;
    }

    ctx.effect(function () { return installStyles(); }, 'dsh-model-line: styles');

    // 监视宿主原生 dock entry 的增删，决定模型行是否单独成行。
    const syncNativeDock = function () {
      const pills = hasNativeDockPills(slots);
      if (nativeDockState.pills === pills) return;
      nativeDockState.pills = pills;
      nativeDockState.listeners.forEach(function (listener) { listener(pills); });
    };
    if (typeof slots.subscribe === 'function') {
      const stopDockWatch = slots.subscribe('conversation.composer.dock', syncNativeDock);
      ctx.effect(function () { return typeof stopDockWatch === 'function' ? stopDockWatch : undefined; }, 'dsh-model-line: native dock watch');
    }
    syncNativeDock();
    ctx.effect(function () {
      return function () {
        nativeDockState.pills = false;
        nativeDockState.listeners.forEach(function (listener) { listener(false); });
      };
    }, 'dsh-model-line: native dock state');

    // 组件：只渲染服务商 · 模型 · 视觉胶囊。
    function BottomInfoBar(props) {
      const nativePills = useNativeDockPills();
      const propsRef = React.useRef(props);
      propsRef.current = props;
      const sessionId = resolveSessionId(propsRef.current, ctx);
      const [sessionModel, setSessionModel] = React.useState(null);

      React.useEffect(function () {
        let active = true;
        let stop = null;
        setSessionModel(null);
        if (!sessionId) return function () { active = false; };
        try {
          let directories = null;
          try { directories = typeof ctx.get === 'function' ? ctx.get('modelDirectories') : null; } catch (err) { directories = null; }
          if (!directories) { try { directories = ctx.modelDirectories || null; } catch (err) { directories = null; } }
          if (!directories || typeof directories.directoryFor !== 'function') {
            return function () { active = false; };
          }
          const directory = directories.directoryFor(sessionId);
          if (!directory || !directory.store || typeof directory.store.getSnapshot !== 'function') {
            return function () { active = false; };
          }
          const requested = Object.create(null);
          const publish = function () {
            if (!active) return;
            const snapshot = directory.store.getSnapshot();
            const selected = snapshot && snapshot.current;
            if (!selected || typeof selected.provider !== 'string' || typeof selected.model !== 'string'
                || selected.provider.trim().length === 0 || selected.model.trim().length === 0) {
              setSessionModel(null);
              return;
            }
            const provider = selected.provider.trim();
            const modelId = selected.model.trim();
            const group = Array.isArray(snapshot.groups)
              ? snapshot.groups.find(function (g) { return g && g.id === provider; }) : null;
            const info = group && Array.isArray(group.models)
              ? group.models.find(function (m) { return m && m.id === modelId; }) : null;
            const inputModalities = info && Array.isArray(info.inputModalities) ? info.inputModalities : null;
            let acceptsImageInput = inputModalities === null ? null : inputModalities.indexOf('image') !== -1;
            const key = provider + '\u0000' + modelId;
            if (acceptsImageInput === null && Object.hasOwn(capabilityCache, key)) acceptsImageInput = capabilityCache[key];
            setSessionModel({
              sessionId: sessionId,
              provider: provider,
              model: modelId,
              providerDisplay: group && typeof group.name === 'string' && group.name.length > 0 ? group.name : provider,
              modelDisplay: info && typeof info.name === 'string' && info.name.length > 0 ? info.name : modelId,
              acceptsImageInput: acceptsImageInput,
            });
            if (acceptsImageInput === null && !requested[key]) {
              requested[key] = true;
              requestCapability(provider, modelId).then(function (value) {
                requested[key] = false;
                if (value === null || !active) return;
                capabilityCache[key] = value;
                publish();
              });
            }
          };
          publish();
          // 模型切换器通常自己会加载目录；信息栏也要能独立识别新会话，否则首帧会一直停在未知态。
          if (typeof directory.load === 'function') {
            Promise.resolve(directory.load()).then(publish, function () { /* 目录加载失败：保持空态 */ });
          }
          if (directory.store && typeof directory.store.subscribe === 'function') stop = directory.store.subscribe(publish);
        } catch (err) { /* 没有可用目录：保持空态，不抛错 */ }
        return function () { active = false; if (typeof stop === 'function') stop(); };
      }, [sessionId]);

      const model = sessionModel && sessionModel.sessionId === sessionId ? sessionModel : null;
      return React.createElement('span', { className: 'bi-root', 'data-model-only': 'true', 'data-native-pills': nativePills ? 'true' : 'false' },
        React.createElement('span', { className: 'bi-row' }, providerGroup(model)));
    }

    let occupantDispose = null;
    function applyMode() {
      if (occupantDispose) { occupantDispose(); occupantDispose = null; }
      occupantDispose = slots.register(
        // 静态注册显式给低 priority（最低者渲染）以遮蔽原生 stats 栏（priority 0）。
        { name: 'conversation.composer.dock', id: 'stats', priority: -1000, locale: LOCALE_NAMESPACE },
        function (slotProps) { return React.createElement(BottomInfoBar, Object.assign({}, slotProps)); }
      );
    }

    slots.inject('conversation.composer.dock', function () {
      applyMode();
      return function () { if (occupantDispose) { occupantDispose(); occupantDispose = null; } };
    });
  },
};

return module.exports;
} });
