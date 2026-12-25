// WorkBuddy (China) provider plugin.
//
// A type-61 channel bound to this plugin serves OpenAI chat completions and
// keeps one credential per WorkBuddy account. The credential is the desktop
// identity: no device token, and the request body is sent as it is (no gzip).
// Reference: D:/zyq/workbuddy2api-hub (wb_accounts.py, wb_identity.py,
// wb_proxy.py).

export const meta = {
  apiVersion: 1,
  key: "workbuddy",
  name: {en: "WorkBuddy", zh: "WorkBuddy"},
  version: "1.1.0",
  author: {name: "New API"},
  baseUrl: "https://copilot.tencent.com",
  allowedHosts: [
    "copilot.tencent.com",
    "www.codebuddy.cn",
    "www.workbuddy.cn",
    "www.workbuddy.ai",
    "workbuddy.ai",
    "www.codebuddy.ai",
  ],
  channelConfig: {
    type: "object",
    properties: {
      realm: {
        type: "string",
        title: {en: "Region", zh: "区域"},
        enum: ["cn", "intl"],
        enumTitles: [{en: "China (CN)", zh: "国内版 (CN)"}, {en: "Global (INTL)", zh: "国际版 (INTL)"}],
        default: "cn",
      },
    },
  },
  relay: [
    {incoming_path: "/v1/chat/completions", upstream_path: "/v2/chat/completions", converter: "plugin"},
    {incoming_path: "/v1/models", upstream_path: "/v3/config", converter: "plugin"},
  ],
};

const AUTH_STATE_PATH = "/v2/plugin/auth/state";
const AUTH_TOKEN_PATH = "/v2/plugin/auth/token";
const LOGIN_ACCOUNT_PATH = "/v2/plugin/login/account";
const REFRESH_PATH = "/v2/plugin/auth/token/refresh";
const CHAT_PATH = "/v2/chat/completions";
const INTL_GET_RESOURCE_PATH = "/v2/billing/meter/get-user-resource";

const DESKTOP_VERSION = "5.8.3";
const DESKTOP_UA = "WorkBuddy/5.8.3 WorkBuddy/5.8.3 CLI/2.161.0";
const ORIGIN = "https://www.codebuddy.cn";
const DEFAULT_DOMAIN = "copilot.tencent.com";
const REALMS = {
  cn: {
    chatUpstream: "https://copilot.tencent.com",
    billingUpstream: "https://www.codebuddy.cn",
    origin: "https://www.codebuddy.cn",
    domain: "copilot.tencent.com",
    acceptLang: "zh-CN",
    refreshSource: "workbuddy",
    desktopVersion: DESKTOP_VERSION,
    chatUA: DESKTOP_UA,
    hasCheckin: true,
  },
  intl: {
    chatUpstream: "https://www.workbuddy.ai",
    billingUpstream: "https://www.workbuddy.ai",
    origin: "https://www.workbuddy.ai",
    domain: "www.workbuddy.ai",
    acceptLang: "en-US",
    refreshSource: "plugin",
    desktopVersion: "5.5.2",
    chatUA: "WorkBuddy/5.5.2 WorkBuddy AI/5.5.2 CLI/5.5.2",
    hasCheckin: false,
  },
};
const LOGIN_PENDING_CODE = 11217;
const PLACEHOLDER_SYSTEM = "You are a helpful assistant.";

function normalizeRealm(raw, domain, token) {
  const value = String(raw || "").trim().toLowerCase();
  if (value === "intl" || value === "global" || value === "us" || value === "sg") return "intl";
  if (value === "cn") return "cn";
  const dom = String(domain || "").toLowerCase();
  if (dom.includes("workbuddy.ai") || dom.includes("codebuddy.ai")) return "intl";
  if (dom.includes("copilot.tencent.com") || dom.includes("codebuddy.cn") || dom.includes("workbuddy.cn")) return "cn";
  if (token) {
    const iss = String(jwtClaims(token).iss || "").toLowerCase();
    if (iss.includes("workbuddy.ai") || iss.includes("codebuddy.ai")) return "intl";
    if (iss.includes("copilot.tencent.com") || iss.includes("codebuddy.cn")) return "cn";
  }
  return "cn";
}

function realmConfig(realm) {
  return REALMS[normalizeRealm(realm)] || REALMS.cn;
}

function baseURL(ctx) {
  return String((ctx && ctx.baseUrl) || "").replace(/\/+$/, "");
}

function loginHeaders(realm) {
  const cfg = realmConfig(realm);
  return {
    "Content-Type": "application/json",
    "Accept": "application/json, text/plain, */*",
    "X-Requested-With": "XMLHttpRequest",
    "User-Agent": "WorkBuddy/" + cfg.desktopVersion,
    "Origin": cfg.origin,
    "Referer": cfg.origin + "/",
  };
}

// identityHeaders is the desktop identity of a channel request: the headers
// that never change for an account. Per-request ids are added by
// convertRequest, which may not touch any of these.
function identityHeaders(token, uid, domain, realm) {
  const resolvedRealm = normalizeRealm(realm, domain, token);
  const cfg = realmConfig(resolvedRealm);
  return {
    "Accept": "application/json, text/plain, */*",
    "X-Requested-With": "XMLHttpRequest",
    "Origin": cfg.origin,
    "Referer": cfg.origin + "/",
    "X-CodeBuddy-Request": "1",
    "Accept-Language": cfg.acceptLang,
    "Authorization": "Bearer " + token,
    "X-User-Id": String(uid || "anonymous"),
    "X-Domain": domain || cfg.domain,
    "User-Agent": cfg.chatUA,
    "X-IDE-Type": "WorkBuddy",
    "X-IDE-Name": "WorkBuddy",
    "X-IDE-Version": cfg.desktopVersion,
    "X-Product": resolvedRealm === "intl" ? "WorkBuddy" : "SaaS",
    "X-Private-Data": "true",
    "X-Agent-Intent": "craft",
    "X-Agent-Purpose": "conversation",
    "X-Agent-Type": "main",
  };
}

function hex32() {
  return utils.uuid().replace(/-/g, "");
}

function jwtClaims(token) {
  try {
    const segment = String(token || "").split(".")[1];
    if (!segment) return {};
    const claims = JSON.parse(utils.base64URLDecode(segment));
    return claims && typeof claims === "object" && !Array.isArray(claims) ? claims : {};
  } catch {
    return {};
  }
}

function normalizeEpoch(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return number > 1e11 ? Math.floor(number / 1000) : Math.floor(number);
}

function responseBody(response) {
  const body = response && response.body;
  if (body && typeof body === "object") return body;
  if (typeof body === "string" && body) {
    try {
      return JSON.parse(body);
    } catch {
      return {};
    }
  }
  return {};
}

// errorMessage reads the message of a non-2xx WorkBuddy answer. It never
// includes a credential.
// Some model/provider combinations render a tool call as plain text instead
// of a structured tool_calls delta. The gateway repairs that here so clients
// always see a tool call they can execute. Detection is deliberately strict:
// only a complete fenced/annotated JSON object with name+arguments converts.
const TOOL_BEGIN = "<|FunctionCallBegin|>";
const TOOL_END = "<|FunctionCallEnd|>";
const LEAK_MARKER = "[assistant 请求调用工具]";
const LEAK_MARKER_ALT = "<assistant 请求调用工具>";
const JSON_FENCE = "```";

function stripFence(text) {
  let value = String(text || "").trim().replace(/\s+$/, "");
  if (value.startsWith(JSON_FENCE) && value.endsWith(JSON_FENCE) && value.length > 6) {
    value = value.slice(3, -3).replace(/^json/i, "").trim();
  }
  return value;
}

// DSML_BAR_RE matches the vendor's own tool dialect, which some models emit
// verbatim as content:
//   <||DSML|| calls><||DSML|| invoke name="Write">
//     <||DSML|| parameter name="content" string="true">...</||DSML|| parameter>
//   </||DSML|| invoke></||DSML|| calls>
// The delimiters also arrive as full-width bars (<｜｜DSML｜｜) depending on the
// tokenizer, so both spellings are matched.
const DSML_BAR_RE = /[|｜]{2}\s*DSML\s*[|｜]{2}/;

function hasDsmlMarker(text) {
  return DSML_BAR_RE.test(String(text || ""));
}

function normalizeDsml(text) {
  return String(text || "").replace(/[｜]{2}/g, "||");
}

function dsmlAttribute(tag, name) {
  const match = new RegExp(name + '\\s*=\\s*"([^"]*)"').exec(tag);
  return match ? match[1] : "";
}

// parseDsmlCalls converts a DSML invoke block into OpenAI tool calls. A
// parameter marked string="true" keeps its value verbatim; any other value is
// parsed as JSON.
function parseDsmlCalls(text) {
  const value = normalizeDsml(text);
  const calls = [];
  const invokeRe = /<\|\|DSML\|\|\s*invoke\s+([^>]*)>([\s\S]*?)<\/\|\|DSML\|\|\s*invoke>/g;
  let invoke;
  while ((invoke = invokeRe.exec(value)) !== null) {
    const name = dsmlAttribute(invoke[1], "name").trim();
    if (!name) continue;
    const args = {};
    const paramRe = /<\|\|DSML\|\|\s*parameter\s+([^>]*)>([\s\S]*?)<\/\|\|DSML\|\|\s*parameter>/g;
    let param;
    while ((param = paramRe.exec(invoke[2])) !== null) {
      const key = dsmlAttribute(param[1], "name").trim();
      if (!key) continue;
      if (dsmlAttribute(param[1], "string") === "true") {
        args[key] = param[2];
        continue;
      }
      const trimmed = param[2].trim();
      try {
        args[key] = JSON.parse(trimmed);
      } catch {
        args[key] = trimmed;
      }
    }
    calls.push({
      id: "call_" + hex32().slice(0, 24),
      type: "function",
      function: {name: name, arguments: JSON.stringify(args)},
    });
  }
  return calls;
}

function extractLeakedCalls(text) {
  if (!text || typeof text !== "string") return null;
  // A DSML block is the vendor's own tool dialect echoed as text: parse it
  // before any marker handling, since it needs no wrapper.
  if (hasDsmlMarker(text)) {
    const dsmlCalls = parseDsmlCalls(text);
    if (dsmlCalls.length) {
      // Cut at the opening tag, not at the first bar: the bar pattern starts
      // inside "<||DSML||" and would leave a stray "<" behind.
      const at = text.search(/<\s*[|｜]{2}\s*DSML\s*[|｜]{2}/);
      return {calls: dsmlCalls, prefix: at > 0 ? text.slice(0, at).replace(/\s+$/, "") : ""};
    }
  }
  let value = stripFence(text);
  // Drop a trailing copy-paste of the system-prompt marker block.
  const dsml = value.indexOf("</antml");
  if (dsml >= 0) value = value.slice(0, dsml).replace(/\s+$/, "");
  let prefix = "";
  if (value.startsWith(LEAK_MARKER)) {
    prefix = "";
    value = value.slice(LEAK_MARKER.length).replace(/^\s+/, "");
  } else if (value.startsWith(LEAK_MARKER_ALT)) {
    prefix = "";
    value = value.slice(LEAK_MARKER_ALT.length).replace(/^\s+/, "");
  } else {
    const at = value.lastIndexOf(LEAK_MARKER);
    if (at >= 0) {
      prefix = value.slice(0, at).replace(/\s+$/, "");
      value = value.slice(at + LEAK_MARKER.length).replace(/^\s+/, "");
    }
  }
  // Strip the text-marker protocol if a model emitted it verbatim.
  const begin = value.indexOf(TOOL_BEGIN);
  const end = value.indexOf(TOOL_END);
  if (begin >= 0 && end > begin) {
    if (begin > 0 && !prefix) prefix = value.slice(0, begin).replace(/\s+$/, "");
    value = value.slice(begin + TOOL_BEGIN.length, end).trim();
  }
  value = stripFence(value);
  if (!value.startsWith("[") && !value.startsWith("{")) return null;
  let parsed;
  try { parsed = JSON.parse(value); } catch { return null; }
  const array = Array.isArray(parsed) ? parsed : [parsed];
  if (!array.length) return null;
  const calls = [];
  for (const item of array) {
    if (!item || typeof item !== "object") return null;
    const name = String(item.name || "").trim();
    if (!name) return null;
    let args = item.arguments;
    if (args && typeof args === "object") args = JSON.stringify(args);
    if (typeof args !== "string") return null;
    if (args.trim()) {
      try { JSON.parse(args); } catch { return null; }
    }
    calls.push({
      id: "call_" + hex32().slice(0, 24),
      type: "function",
      function: {name: name, arguments: args || "{}"},
    });
  }
  return {calls: calls, prefix: prefix};
}

function repairLeakedToolMessage(message) {
  if (!message || typeof message !== "object") return message;
  const content = typeof message.content === "string" ? message.content : "";
  if (!content || Array.isArray(message.tool_calls)) return message;
  const leaked = extractLeakedCalls(content);
  if (!leaked) return message;
  const next = Object.assign({}, message);
  if (leaked.prefix) next.content = leaked.prefix;
  next.tool_calls = leaked.calls;
  return next;
}

function errorMessage(response) {
  const body = responseBody(response);
  const inner = body.error && typeof body.error === "object" ? body.error : {};
  const text = body.message || body.msg || inner.message || "";
  return String(text || "");
}

function safeLabel(text, fallback) {
  const cleaned = String(text || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  const label = cleaned || String(fallback || "");
  return label.slice(0, 128);
}

function credentialFromLogin(accessToken, refreshToken, expiresAt, domain, nickname, uidHint, realmHint) {
  const claims = jwtClaims(accessToken);
  const uid = String(claims.sub || uidHint || "").trim();
  if (!accessToken || !uid) {
    throw new Error("WorkBuddy did not return a usable access token");
  }
  const realm = normalizeRealm(realmHint, domain, accessToken);
  const cfg = realmConfig(realm);
  const resolvedDomain = String(domain || cfg.domain);
  const tokenExpiry = normalizeEpoch(expiresAt) || normalizeEpoch(claims.exp);
  const name = String(nickname || "").trim();
  return {
    credential: {
      realm: realm,
      uid: uid,
      accessToken: String(accessToken),
      refreshToken: String(refreshToken || ""),
      expiresAt: tokenExpiry,
      domain: resolvedDomain,
      nickname: name,
      product: "workbuddy",
    },
    headers: identityHeaders(accessToken, uid, resolvedDomain, realm),
    expiresAt: tokenExpiry,
    accountId: uid,
    label: safeLabel(name, uid.slice(0, 8)),
  };
}

// pickMember reads the first non-empty member of names from any of the layers
// a WorkBuddy export nests the credential in: the row itself, auth, account
// (the desktop profile) and extra.
function pickMember(layers, names) {
  for (const layer of layers) {
    if (!layer || typeof layer !== "object" || Array.isArray(layer)) continue;
    for (const name of names) {
      const value = layer[name];
      if (value !== undefined && value !== null && value !== "") return value;
    }
  }
  return undefined;
}

function isJWT(value) {
  return typeof value === "string" && value.split(".").length === 3 && value.trim() !== "";
}

// pastedCredential accepts every shape the WorkBuddy panel and desktop client
// hand over: a bare access token, one account object, a cockpit snake_case
// row, the desktop {account, auth} document, the panel's export document
// ({accounts: [...]}) and a bare array of accounts.
// rowToCredential builds the done step of one account row from any export
// shape: the flat account, cockpit snake_case, or a desktop {account, auth}
// document.
function rowToCredential(row, fallbackRealm) {
  if (!row || typeof row !== "object" || Array.isArray(row)) {
    throw new Error("The pasted credential is not a WorkBuddy account");
  }
  const layers = [row, row.auth, row.account, row.profile, row.extra].filter(
    (layer) => layer && typeof layer === "object" && !Array.isArray(layer)
  );
  const accessToken = String(pickMember(layers, [
    "accessToken", "access_token", "token", "access", "userJwt", "user_jwt",
  ]) || "").trim();
  if (!accessToken) {
    const keys = Object.keys(row).slice(0, 8).join(", ") || "none";
    throw new Error("The pasted credential has no access token (keys: " + keys + ")");
  }
  const refreshToken = String(pickMember(layers, [
    "refreshToken", "refresh_token", "refresh",
  ]) || "").trim();
  const uid = String(pickMember(layers, ["uid", "userId", "user_id", "sub"]) || "").trim();
  const subject = String(jwtClaims(accessToken).sub || "").trim();
  if (uid && subject && uid !== subject) {
    throw new Error("The pasted credential uid does not match its access token");
  }
  const rawDomain = String(pickMember(layers, ["domain", "xDomain", "x_domain"]) || "");
  const rawRealm = String(pickMember(layers, ["realm"]) || "");
  const realm = normalizeRealm(rawRealm || fallbackRealm, rawDomain, accessToken);
  const domain = rawDomain || realmConfig(realm).domain;
  const nickname = String(pickMember(layers, ["nickname", "name", "screenName", "screen_name"]) || "");
  const expiresAt = pickMember(layers, ["expiresAt", "expires_at", "expired_at", "expireAt"]);
  const done = credentialFromLogin(accessToken, refreshToken, expiresAt, domain, nickname, uid || subject, realm);
  return Object.assign({type: "done"}, done);
}

// compactAccount keeps only what a credential needs, so a multi-account
// export fits in the login session; the full rows carry billing history and
// package lists that would not.
function compactAccount(row) {
  if (!row || typeof row !== "object" || Array.isArray(row)) {
    throw new Error("The pasted credential is not a WorkBuddy account");
  }
  const layers = [row, row.auth, row.account, row.profile, row.extra].filter(
    (layer) => layer && typeof layer === "object" && !Array.isArray(layer)
  );
  return {
    uid: pickMember(layers, ["uid", "userId", "user_id", "sub"]),
    accessToken: pickMember(layers, [
      "accessToken", "access_token", "token", "access", "userJwt", "user_jwt",
    ]),
    refreshToken: pickMember(layers, ["refreshToken", "refresh_token", "refresh"]),
    domain: pickMember(layers, ["domain", "xDomain", "x_domain"]),
    nickname: pickMember(layers, ["nickname", "name", "screenName", "screen_name"]),
    expiresAt: pickMember(layers, ["expiresAt", "expires_at", "expired_at", "expireAt"]),
  };
}

// selectionStep asks which account of a multi-account export to import. One
// login stores one credential, so a document is imported one account at a
// time; only the compact rows stay in the login session, never in the browser.
function selectionStep(accounts) {
  const compact = accounts.map(compactAccount);
  const encoded = JSON.stringify({accounts: compact});
  if (encoded.length > 14000) {
    throw new Error("This export is too large to choose from; export one account");
  }
  const lines = [];
  compact.slice(0, 10).forEach((row, index) => {
    const uid = String(row.uid || "").trim();
    const nick = String(row.nickname || "").trim();
    lines.push((index + 1) + ". " + (nick ? nick + " " : "") + "(" + (uid || "no uid") + ")");
  });
  const list = lines.join("; ").slice(0, 360);
  return {
    type: "fields",
    fields: [{
      name: "account",
      label: {en: "Account to import", zh: "要导入的账号"},
      type: "text",
      required: true,
      placeholder: {en: "1", zh: "1"},
      description: {
        en: "This export holds " + compact.length + " accounts. Enter a number or a uid: " + list,
        zh: "这份导出包含 " + compact.length + " 个账号。填序号或 uid：" + list,
      },
    }],
    session: {accounts: compact},
  };
}

function selectedAccount(accounts, choice) {
  const pick = String(choice || "").trim();
  if (!pick) {
    throw new Error("Enter the account number or uid to import");
  }
  let index = -1;
  if (/^\d+$/.test(pick)) {
    index = Number(pick) - 1;
  } else {
    for (let i = 0; i < accounts.length; i += 1) {
      const uid = String((accounts[i] && accounts[i].uid) || "").trim();
      if (uid && uid === pick) {
        index = i;
        break;
      }
    }
  }
  if (index < 0 || index >= accounts.length) {
    throw new Error("No account " + pick + " in this export (1-" + accounts.length + ")");
  }
  return Object.assign({type: "done"}, credentialFromLogin(
    accounts[index].accessToken,
    accounts[index].refreshToken,
    accounts[index].expiresAt,
    accounts[index].domain,
    accounts[index].nickname,
    accounts[index].uid
  ));
}

function pastedCredential(raw, fallbackRealm) {
  const text = String(raw || "").trim();
  if (!text) {
    throw new Error("The pasted credential is empty");
  }
  let parsed = null;
  let bareToken = "";
  try {
    parsed = JSON.parse(text);
  } catch {
    if (isJWT(text)) {
      bareToken = text;
    } else {
      throw new Error("The pasted credential is not JSON and not an access token");
    }
  }
  if (bareToken) {
    const realm = normalizeRealm(fallbackRealm, "", bareToken);
    const done = credentialFromLogin(bareToken, "", 0, realmConfig(realm).domain, "", "", realm);
    return Object.assign({type: "done"}, done);
  }
  if (typeof parsed === "string" && isJWT(parsed.trim())) {
    const tok = parsed.trim();
    const realm = normalizeRealm(fallbackRealm, "", tok);
    const done = credentialFromLogin(tok, "", 0, realmConfig(realm).domain, "", "", realm);
    return Object.assign({type: "done"}, done);
  }
  let accounts = null;
  if (Array.isArray(parsed)) {
    accounts = parsed;
  } else if (parsed && typeof parsed === "object" && Array.isArray(parsed.accounts)) {
    accounts = parsed.accounts;
  }
  if (accounts) {
    if (!accounts.length) {
      throw new Error("The export holds no account");
    }
    if (accounts.length === 1) {
      return rowToCredential(accounts[0], fallbackRealm);
    }
    return selectionStep(accounts);
  }
  return rowToCredential(parsed, fallbackRealm);
}

export function login(ctx, input) {
  if (input && input.fields) {
    const session = ctx && ctx.login && ctx.login.session;
    if (session && Array.isArray(session.accounts)) {
      return selectedAccount(session.accounts, input.fields.account);
    }
    const realm = normalizeRealm(input.fields.realm || "cn");
    const cfg = realmConfig(realm);
    const pasted = String(input.fields.credential || "").trim();
    if (pasted) return pastedCredential(pasted, realm);
    // An empty form means OAuth.
    const started = utils.fetch({
      url: cfg.chatUpstream + AUTH_STATE_PATH + "?platform=CLI",
      method: "POST",
      headers: loginHeaders(realm),
      body: "{}",
    });
    if (!started || started.status < 200 || started.status >= 300) {
      throw new Error("WorkBuddy login could not start: HTTP " + String(started && started.status));
    }
    const data = responseBody(started).data || {};
    const state = String(data.state || "");
    const authUrl = String(data.authUrl || "");
    if (!state || !authUrl) {
      throw new Error("WorkBuddy login did not return a login state");
    }
    return {
      type: "device",
      userCode: state,
      verificationUri: authUrl,
      interval: 3,
      expiresIn: 600,
      session: {state: state, realm: realm},
    };
  }
  if (input && input.poll) {
    const session = (ctx && ctx.login && ctx.login.session) || {};
    const state = String(session.state || "");
    const realm = normalizeRealm(session.realm || "cn");
    const cfg = realmConfig(realm);
    if (!state) {
      throw new Error("The WorkBuddy login window expired; start the login again");
    }
    const polled = utils.fetch({
      url: cfg.chatUpstream + AUTH_TOKEN_PATH + "?state=" + encodeURIComponent(state),
      method: "GET",
      headers: loginHeaders(realm),
    });
    if (!polled || polled.status < 200 || polled.status >= 300) {
      return {type: "pending", interval: 3};
    }
    const body = responseBody(polled);
    const code = body.code;
    if (Number(code) === LOGIN_PENDING_CODE) {
      return {type: "pending", interval: 3};
    }
    if (Number(code) !== 0) {
      throw new Error(String(body.msg || "WorkBuddy login failed"));
    }
    const data = body.data || {};
    const accessToken = String(data.accessToken || "");
    if (!accessToken) {
      return {type: "pending", interval: 3};
    }
    let nickname = "";
    try {
      const profile = utils.fetch({
        url: cfg.chatUpstream + LOGIN_ACCOUNT_PATH + "?state=" + encodeURIComponent(state),
        method: "GET",
        headers: Object.assign(loginHeaders(realm), {Authorization: "Bearer " + accessToken}),
      });
      if (profile && profile.status >= 200 && profile.status < 300) {
        nickname = String((responseBody(profile).data || {}).nickname || "");
      }
    } catch {
      nickname = "";
    }
    const resolvedRealm = normalizeRealm(data.domain ? "" : realm, data.domain, accessToken);
    const done = credentialFromLogin(accessToken, data.refreshToken, data.expiresAt, data.domain || realmConfig(resolvedRealm).domain, nickname, "", resolvedRealm);
    return Object.assign({type: "done"}, done);
  }
  // OAuth first, paste as the advanced fallback: the official panel opens the
  // browser flow directly and so should this one.
  return {
    type: "fields",
    fields: [
      {
        name: "realm",
        label: {en: "Region (cn or intl)", zh: "区域（cn 国内版 / intl 国际版）"},
        type: "text",
        required: false,
        placeholder: {en: "cn", zh: "cn"},
      },
      {
        name: "credential",
        label: {en: "Credential JSON (advanced)", zh: "凭据 JSON（高级）"},
        type: "textarea",
        required: false,
        placeholder: {en: "Leave empty to sign in through the browser", zh: "留空则打开浏览器登录"},
        description: {
          en: "Leave empty and continue to open the WorkBuddy login page (recommended). Paste an exported account or its access token only for headless import.",
          zh: "留空并点「继续」将打开 WorkBuddy 登录页（推荐）。仅无头导入时才粘贴导出的账号或访问令牌。",
        },
      },
    ],
  };
}

export function refresh(ctx) {
  const credential = (ctx && ctx.credential) || {};
  const refreshToken = String(credential.refreshToken || "");
  if (!refreshToken) {
    return {relogin: true};
  }
  const uid = String(credential.uid || "");
  const realm = normalizeRealm(credential.realm, credential.domain, credential.accessToken);
  const cfg = realmConfig(realm);
  const domain = String(credential.domain || cfg.domain);
  const refreshed = utils.fetch({
    url: cfg.chatUpstream + REFRESH_PATH,
    method: "POST",
    headers: Object.assign(loginHeaders(realm), {
      "X-Refresh-Token": refreshToken,
      "X-Auth-Refresh-Source": cfg.refreshSource,
      "X-User-Id": uid,
      "X-Domain": domain,
      "X-CodeBuddy-Request": "1",
      "Accept-Language": cfg.acceptLang,
    }),
    body: "{}",
  });
  if (!refreshed || refreshed.status === 401) {
    return {relogin: true};
  }
  if (refreshed.status < 200 || refreshed.status >= 300) {
    throw new Error("WorkBuddy refresh failed: HTTP " + String(refreshed.status));
  }
  let data = responseBody(refreshed).data || {};
  if (data && typeof data.data === "object" && data.data) {
    data = data.data;
  }
  const accessToken = String(data.accessToken || "");
  if (!accessToken) {
    return {relogin: true};
  }
  const nextRefresh = String(data.refreshToken || refreshToken);
  const claims = jwtClaims(accessToken);
  const expiresAt = normalizeEpoch(claims.exp) || Number(credential.expiresAt || 0);
  return {
    credential: Object.assign({}, credential, {
      realm: realm,
      domain: domain,
      accessToken: accessToken,
      refreshToken: nextRefresh,
      expiresAt: expiresAt,
    }),
    headers: identityHeaders(accessToken, uid, domain, realm),
    expiresAt: expiresAt,
  };
}

// ---------------------------------------------------------------------------
// Billing, credits and daily check-in
// ---------------------------------------------------------------------------

function deriveId(uid, salt) {
  return utils.sha256(String(uid || "anonymous") + "|" + salt).slice(0, 32);
}

function billingHeaders(credential) {
  const uid = String((credential && credential.uid) || "");
  const domain = String((credential && credential.domain) || DEFAULT_DOMAIN);
  return {
    "Content-Type": "application/json",
    "Accept": "application/json, text/plain, */*",
    "X-Requested-With": "XMLHttpRequest",
    "User-Agent": "WorkBuddy/" + DESKTOP_VERSION,
    "Origin": ORIGIN,
    "Referer": ORIGIN + "/",
    "Authorization": "Bearer " + String((credential && credential.accessToken) || ""),
    "X-User-Id": uid,
    "X-Domain": domain,
    "X-CodeBuddy-Request": "1",
    "Accept-Language": "zh-CN",
    "X-Request-ID": hex32(),
    "X-Machine-ID": deriveId(uid, "machine"),
    "X-Session-ID": deriveId(uid, "session"),
    "X-Product": "SaaS",
    "X-Client-Platform": "web",
  };
}

// beijingDay is the Beijing calendar day of a unix second, as an integer, so
// "once a day" does not depend on the gateway's clock zone.
function beijingDay(now) {
  return Math.floor((Number(now) + 8 * 3600) / 86400);
}

function civilDate(z) {
  let days = z + 719468;
  const era = Math.floor(days / 146097);
  const doe = days - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const year = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp + (mp < 10 ? 3 : -9);
  const fullYear = month <= 2 ? year + 1 : year;
  return fullYear + "-" + String(month).padStart(2, "0") + "-" + String(day).padStart(2, "0");
}

function checkinStateOf(code, message) {
  const text = String(message || "");
  if (/已签到|今天已|already/i.test(text)) return "already";
  if (code !== null && code !== undefined && code !== "" && Number(code) === 0) return "checked";
  if (/待|稍后|pending/i.test(text)) return "pending";
  return "failed";
}

const CHECKIN_ORIGINS = ["https://www.codebuddy.cn", "https://www.workbuddy.cn"];

function postCheckinEndpoint(credential, path) {
  let lastError = null;
  let lastResponse = null;
  for (let i = 0; i < CHECKIN_ORIGINS.length; i++) {
    const origin = CHECKIN_ORIGINS[i];
    const headers = Object.assign({}, billingHeaders(credential), {
      "Origin": origin,
      "Referer": origin + "/",
    });
    try {
      const response = utils.fetch({
        url: origin + path,
        method: "POST",
        headers: headers,
        body: "{}",
      });
      lastResponse = response;
      if (response && response.status >= 500 && i + 1 < CHECKIN_ORIGINS.length) {
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
    }
  }
  if (lastResponse) return lastResponse;
  throw lastError || new Error("check-in request failed");
}

function formatCheckinSummary(prefix, streakDays, credit) {
  const parts = [];
  if (streakDays > 0) parts.push("连签 " + String(streakDays) + " 天");
  if (credit > 0) parts.push("+" + String(credit) + " 积分");
  if (parts.length > 0) {
    return prefix ? prefix + "（" + parts.join("，") + "）" : parts.join("，");
  }
  return prefix;
}

export function buildBalanceRequest(ctx) {
  const credential = (ctx && ctx.credential) || {};
  if (!credential.accessToken) {
    return {error: {message: "WorkBuddy credential has no access token"}};
  }
  const realm = normalizeRealm(credential.realm, credential.domain, credential.accessToken);
  const extra = billingStepHeaders(credential);
  if (realm === "intl") {
    const nowSec = utils.unixNow();
    const d = new Date(nowSec * 1000);
    const pad = (n) => String(n).padStart(2, "0");
    const begin = d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()) + " 00:00:00";
    return {
      method: "POST",
      url: REALMS.intl.billingUpstream + INTL_GET_RESOURCE_PATH,
      headers: extra,
      body: JSON.stringify({
        PageNumber: 1,
        PageSize: 100,
        ProductCode: "p_tcaca",
        Status: [0, 3],
        PackageEndTimeRangeBegin: begin,
        PackageEndTimeRangeEnd: "2036-01-01 00:00:00",
      }),
      state: {step: "intl_resource"},
    };
  }
  // The host sends the credential's own headers (Authorization, Accept,
  // User-Agent, X-Domain ...) with a balance request and rejects a step header
  // that repeats one of them, so only the billing-only headers are added here.
  return {
    method: "POST",
    url: "https://www.codebuddy.cn/billing/meter/get-user-resource-summary",
    headers: extra,
    body: "{}",
    state: {},
  };
}

function billingStepHeaders(credential) {
  const uid = String((credential && credential.uid) || "");
  return {
    "X-Client-Platform": "web",
    "X-Request-ID": hex32(),
    "X-Machine-ID": deriveId(uid, "machine"),
    "X-Session-ID": deriveId(uid, "session"),
  };
}

function stepBody(response) {
  const body = responseBody(response);
  return body.data && typeof body.data === "object" ? body.data : {};
}

// collectRows merges one package page into rows, deduped by AccountId. The
// seen set is rebuilt from rows each call because ctx.state crosses a JSON
// round trip between chained requests, which turns a Set into an object.
function collectRows(rows, response) {
  const ids = new Set(rows.map((row) => String((row && row.AccountId) || "")));
  const data = stepBody(response);
  const accounts = Array.isArray(data.Accounts) ? data.Accounts : [];
  for (const row of accounts) {
    if (!row || typeof row !== "object") continue;
    const id = String(row.AccountId || "");
    if (id && ids.has(id)) continue;
    if (id) ids.add(id);
    rows.push(row);
  }
}

function numField(row, keys) {
  for (const key of keys) {
    const value = Number(row[key]);
    if (Number.isFinite(value) && value !== 0) return value;
  }
  return 0;
}

function packageRemain(row) {
  return numField(row, ["CycleCapacityRemainPrecise", "CycleCapacityRemain", "CapacityRemainPrecise", "CapacityRemain"]);
}

function packageSize(row) {
  return numField(row, ["CycleCapacitySizePrecise", "CycleCapacitySize", "CapacitySizePrecise", "CapacitySize"]);
}

function packageUsed(row) {
  return numField(row, ["CycleCapacityUsedPrecise", "CycleCapacityUsed", "CapacityUsedPrecise", "CapacityUsed"]);
}

// deductionEnd reads the package's deduction deadline (epoch ms): the instant
// its credits stop being usable. CycleEndTime is only a billing-cycle edge and
// can be years off for free/trial packs, so it is a fallback alone.
function deductionEnd(row) {
  const raw = Number(row.DeductionEndTime);
  if (Number.isFinite(raw) && raw > 0) {
    const seconds = raw > 1e11 ? raw / 1000 : raw;
    if (seconds < 4102444800) return Math.floor(seconds); // year 2100 sentinel
    return 0; // beyond year 2100 means "no practical expiry"
  }
  const end = String(row.CycleEndTime || row.ExpiredTime || "");
  if (!end) return 0;
  const ts = Date.parse(end.replace(" ", "T"));
  return Number.isNaN(ts) ? 0 : Math.floor(ts / 1000);
}

function grantReason(row) {
  for (const attr of (row.AccountAttributes || [])) {
    if (attr && attr.Key === "grantReason") return String(attr.Value || "").slice(0, 128);
  }
  return "";
}

// parsePackage rows into the balance detail shape, deduped by the caller.
function balanceDetail(row) {
  let size = packageSize(row);
  let remain = packageRemain(row);
  let used = packageUsed(row);
  if (size > 0 && used <= 0 && remain <= size) used = Math.max(0, size - remain);
  else if (size > 0 && remain <= 0 && used < size) remain = Math.max(0, size - used);
  const expiresAt = deductionEnd(row);
  const now = utils.unixNow();
  return {
    name: {en: String(row.PackageName || "Package").slice(0, 200), zh: String(row.PackageName || "套餐").slice(0, 200)},
    remaining: Math.round(remain * 100) / 100,
    used: Math.round(used * 100) / 100,
    size: Math.round(size * 100) / 100,
    unit: String(row.CapacityUnit || "credits"),
    expiresAt: expiresAt,
    grantReason: grantReason(row),
    inUse: Boolean(row.InUsage) || (remain > 0 && used > 0),
    expired: expiresAt > 0 && expiresAt < now,
  };
}

// earliestExpiry finds the soonest deduction end among packages that still
// carry remain, the same "active package expiring first" the official panel
// warns about.
function earliestExpiry(rows) {
  let earliest = 0;
  for (const row of rows) {
    if (!(packageRemain(row) > 0)) continue;
    const seconds = deductionEnd(row);
    if (!seconds || seconds * 1000 <= Date.now()) continue;
    if (!earliest || seconds < earliest) earliest = seconds;
  }
  return earliest;
}

function rowsTotals(rows) {
  let limit = 0;
  let remain = 0;
  for (const row of rows) {
    const size = Number(row.CycleCapacitySizePrecise || row.CycleCapacitySize || 0);
    const rowRemain = packageRemain(row);
    limit += size > 0 ? size : rowRemain;
    remain += rowRemain;
  }
  return {limit: limit, remain: remain};
}

// parseBalance chains the summary into the free and paid package pages, so
// the balance carries the earliest expiry of the account's active packages.
export function parseBalance(ctx, response) {
  if (!response || response.status < 200 || response.status >= 300) {
    return {error: "WorkBuddy balance query failed: HTTP " + String(response && response.status)};
  }
  const body = responseBody(response);
  const credential = (ctx && ctx.credential) || {};
  const state = ctx.state || {};
  // Only the summary step answers with a code envelope; the package pages
  // return the rows directly.
  if (!state.step && Number(body.code) !== 0) {
    return {error: String(body.msg || "WorkBuddy balance query was rejected")};
  }
  const extra = billingStepHeaders(credential);

  if (state.step === "intl_resource") {
    const accounts = (((body.data || {}).Response || {}).Data || {}).Accounts || [];
    if (!Array.isArray(accounts) || !accounts.length) {
      return {error: "WorkBuddy reported no credit package for this account"};
    }
    let totalRemain = 0;
    let totalUsed = 0;
    let totalSize = 0;
    const details = [];
    for (const a of accounts) {
      if (!a || typeof a !== "object") continue;
      const pkgName = String(a.PackageName || "Package").slice(0, 200);
      let remain = 0;
      let used = 0;
      let size = 0;
      if (Number(a.CycleCapacitySize || 0) > 0) {
        size = Number(a.CycleCapacitySize || 0);
        remain = Number(a.CycleCapacityRemain || 0);
        used = Math.max(0, size - remain);
        if (Number(a.CycleCapacityUsed || 0) > used) {
          used = Number(a.CycleCapacityUsed || 0);
          remain = Math.max(0, size - used);
        }
      } else {
        remain = Number(a.CapacityRemain || 0);
        used = Number(a.CapacityUsed || 0);
        size = Number(a.CapacitySize || 0);
      }
      totalRemain += remain;
      totalUsed += used;
      totalSize += size;
      details.push({
        name: {en: pkgName, zh: pkgName},
        remaining: Math.round(remain * 100) / 100,
        used: Math.round(used * 100) / 100,
        size: Math.round(size * 100) / 100,
        unit: "credits",
        expiresAt: 0,
        grantReason: "",
        inUse: remain > 0 && used > 0,
        expired: false,
      });
    }
    if (!(totalSize > 0)) {
      return {error: "WorkBuddy reported no credit package for this account"};
    }
    return {
      windows: [{
        name: {en: "Credits", zh: "积分"},
        used: Math.max(0, Math.round(totalUsed * 100) / 100),
        limit: Math.round(totalSize * 100) / 100,
        unit: "credits",
        resetAt: 0,
      }],
      details: details,
    };
  }
  if (state.step === "paid") {
    const rows = state.rows || [];
    collectRows(rows, response);
    const totals = rowsTotals(rows);
    if (!(totals.limit > 0)) {
      return {error: "WorkBuddy reported no credit package for this account"};
    }
    const resetAt = earliestExpiry(rows);
    const details = rows.map(balanceDetail);
    details.sort((a, b) => {
      if (a.expired !== b.expired) return a.expired ? 1 : -1;
      if (a.inUse !== b.inUse) return a.inUse ? -1 : 1;
      const ae = a.expiresAt || Number.MAX_SAFE_INTEGER;
      const be = b.expiresAt || Number.MAX_SAFE_INTEGER;
      return ae - be;
    });
    return {
      windows: [{
        name: {en: "Credits", zh: "积分"},
        used: Math.max(0, totals.limit - totals.remain),
        limit: totals.limit,
        unit: "credits",
        resetAt: resetAt,
      }],
      details: details,
    };
  }
  if (state.step === "free") {
    const rows = state.rows || [];
    collectRows(rows, response);
    return {
      next: {
        method: "POST",
        url: "https://www.codebuddy.cn/billing/meter/get-user-resource-paid-packages",
        headers: extra,
        body: JSON.stringify({PackageCodes: state.packageCodes, PageNumber: 1, PageSize: 200, Status: [0, 3], NeedRenewInfo: true}),
      },
      state: {step: "paid", rows: rows, packageCodes: state.packageCodes},
    };
  }

  // Summary step: collect the package codes, then walk the detail pages.
  const packages = ((body.data || {}).Packages) || [];
  const codes = packages
    .map((item) => (item && typeof item === "object" ? String(item.PackageCode || "") : ""))
    .filter((code) => code);
  if (!codes.length) {
    return {error: "WorkBuddy reported no credit package for this account"};
  }
  return {
    next: {
      method: "POST",
      url: "https://www.codebuddy.cn/billing/meter/get-user-resource-free-packages",
      headers: extra,
      body: JSON.stringify({PackageCodes: codes, PageNumber: 1, PageSize: 200, Status: [0]}),
    },
    state: {step: "free", rows: [], packageCodes: codes},
  };
}

// scheduled signs in once a Beijing day and records the result in the
// credential, so a restart neither repeats nor skips a day.
export function scheduled(ctx) {
  const credential = (ctx && ctx.credential) || {};
  const next = 6 * 3600;
  if (!credential.accessToken || !credential.uid) {
    return {next: next};
  }
  if (normalizeRealm(credential.realm, credential.domain, credential.accessToken) === "intl") {
    return {next: 86400};
  }
  const day = beijingDay(utils.unixNow());
  const previous = credential.checkin || {};
  if (Number(previous.day) === day && (previous.state === "checked" || previous.state === "already")) {
    return {next: next};
  }
  let state = "failed";
  let credits = Number(previous.credits || 0);
  let message = "";
  try {
    // Query activity status first so manual client check-ins or inactive
    // campaigns are recognized without submitting a redundant daily-checkin.
    let handled = false;
    try {
      const statusResp = postCheckinEndpoint(credential, "/v2/billing/meter/checkin-activity-status");
      if (statusResp && statusResp.status >= 200 && statusResp.status < 300) {
        const statusBody = responseBody(statusResp);
        const statusCode = statusBody.code;
        if (statusCode !== null && statusCode !== undefined && statusCode !== "" && Number(statusCode) === 0 && statusBody.data && typeof statusBody.data === "object") {
          const sd = statusBody.data;
          const streak = Number(sd.streak_days || 0);
          const todayCredit = Number(sd.today_credit || 0);
          if (sd.today_checked_in === true) {
            state = "already";
            if (todayCredit > 0) credits = todayCredit;
            message = formatCheckinSummary("今日已签", streak, todayCredit);
            handled = true;
          } else if (sd.active === false) {
            state = "failed";
            message = "签到活动未开启";
            handled = true;
          }
        }
      }
    } catch (_statusErr) {
      // Status pre-check is best-effort; proceed to daily-checkin.
    }

    if (!handled) {
      const response = postCheckinEndpoint(credential, "/v2/billing/meter/daily-checkin");
      const body = responseBody(response);
      const okHTTP = Boolean(response && response.status >= 200 && response.status < 300);
      const rawMsg = String(body.msg || body.message || "");
      const code = body.code;
      if (!okHTTP) {
        message = rawMsg || ("HTTP " + String((response && response.status) || 0));
        state = /已签到|今天已|already/i.test(message) ? "already" : "failed";
      } else if (code !== null && code !== undefined && code !== "" && Number(code) === 0) {
        const d = (body.data && typeof body.data === "object") ? body.data : {};
        const earned = Number(d.credit || 0);
        const streak = Number(d.streak_days || 0);
        if (earned > 0) credits = earned;
        const dStatus = String(d.status || "").toLowerCase();
        state = (/already|signed|claimed/.test(dStatus) || /已签到|今天已|already/i.test(rawMsg))
          ? "already"
          : "checked";
        message = formatCheckinSummary(state === "already" ? "今日已签" : "", streak, earned) || rawMsg || "签到成功";
      } else {
        message = rawMsg || (code !== null && code !== undefined && code !== "" ? "code=" + String(code) : "签到返回异常");
        state = checkinStateOf(code, message);
      }
    }
  } catch (error) {
    message = String((error && error.message) || error || "");
    state = "failed";
  }
  const checkin = {
    day: day,
    at: civilDate(day),
    state: state,
    credits: credits,
    message: message.slice(0, 200),
  };
  return {
    credential: Object.assign({}, credential, {checkin: checkin}),
    next: next,
  };
}

// ---------------------------------------------------------------------------
// Request body
// ---------------------------------------------------------------------------

function emptyContent(value) {
  return value === null || value === undefined || value === "" ||
    (Array.isArray(value) && value.length === 0);
}

function mergeReasoningContent(target, source) {
  if (!target.reasoning_content && source.reasoning_content) {
    target.reasoning_content = source.reasoning_content;
  }
}

function normalizeRoles(messages) {
  const out = [];
  for (const message of messages || []) {
    if (!message || typeof message !== "object") {
      out.push(message);
      continue;
    }
    if (message.role === "developer") {
      out.push(Object.assign({}, message, {role: "system"}));
      continue;
    }
    out.push(message);
  }
  return out;
}

// mergeAdjacentToolCalls repairs a parallel batch a client replayed as several
// adjacent assistant messages; the upstream rejects that shape for good.
function mergeAdjacentToolCalls(messages) {
  if (!Array.isArray(messages) || messages.length < 2) return messages;
  const out = [];
  for (const message of messages) {
    if (!message || typeof message !== "object") {
      out.push(message);
      continue;
    }
    if (message.role === "assistant" && out.length) {
      const prev = out[out.length - 1];
      if (prev && typeof prev === "object" && prev.role === "assistant") {
        const calls = message.tool_calls;
        const prevCalls = prev.tool_calls;
        if (Array.isArray(calls) && calls.length && emptyContent(message.content) &&
          Array.isArray(prevCalls) && prevCalls.length) {
          prev.tool_calls = prevCalls.concat(calls);
          mergeReasoningContent(prev, message);
          continue;
        }
        if (!("tool_calls" in message) && typeof message.content === "string" && message.content &&
          Array.isArray(prevCalls) && prevCalls.length && emptyContent(prev.content)) {
          prev.content = message.content;
          mergeReasoningContent(prev, message);
          continue;
        }
      }
    }
    out.push(message);
  }
  return out;
}

// repackToolResultBlocks keeps a tool_calls batch next to its results: a
// message that landed between them breaks the pairing.
function repackToolResultBlocks(messages) {
  if (!Array.isArray(messages) || messages.length < 3) return messages;
  const out = [];
  let i = 0;
  while (i < messages.length) {
    const message = messages[i];
    if (!message || typeof message !== "object" || message.role !== "assistant") {
      out.push(message);
      i += 1;
      continue;
    }
    const calls = message.tool_calls;
    if (!Array.isArray(calls) || !calls.length) {
      out.push(message);
      i += 1;
      continue;
    }
    const want = new Set();
    for (const call of calls) {
      if (call && typeof call.id === "string" && call.id) want.add(call.id);
    }
    out.push(message);
    i += 1;
    const results = [];
    const between = [];
    while (i < messages.length) {
      const next = messages[i];
      if (!next || typeof next !== "object") break;
      if (next.role === "tool") {
        if (!want.has(next.tool_call_id)) break;
        results.push(next);
        i += 1;
        continue;
      }
      if (next.role === "assistant") break;
      between.push(next);
      i += 1;
    }
    if (results.length) {
      out.push.apply(out, results);
      out.push.apply(out, between);
    } else {
      out.push.apply(out, between);
    }
  }
  return out;
}

// cleanupOrphanToolCalls drops calls without a result and results without a
// call; one unanswered call would retire the whole conversation upstream.
function cleanupOrphanToolCalls(messages) {
  if (!Array.isArray(messages) || !messages.length) return messages;
  const callIds = new Set();
  const resultIds = new Set();
  for (const message of messages) {
    if (!message || typeof message !== "object") continue;
    if (message.role === "tool") {
      if (typeof message.tool_call_id === "string" && message.tool_call_id) {
        resultIds.add(message.tool_call_id);
      }
      continue;
    }
    if (message.role === "assistant" && Array.isArray(message.tool_calls)) {
      for (const call of message.tool_calls) {
        if (call && typeof call.id === "string" && call.id) callIds.add(call.id);
      }
    }
  }
  if (!callIds.size && !resultIds.size) return messages;
  const keep = new Set();
  for (const id of callIds) {
    if (resultIds.has(id)) keep.add(id);
  }
  const out = [];
  for (const message of messages) {
    if (!message || typeof message !== "object") {
      out.push(message);
      continue;
    }
    if (message.role === "assistant" && Array.isArray(message.tool_calls) && message.tool_calls.length) {
      const kept = message.tool_calls.filter((call) => call && typeof call.id === "string" && keep.has(call.id));
      if (kept.length === message.tool_calls.length) {
        out.push(message);
        continue;
      }
      const next = Object.assign({}, message);
      if (kept.length) {
        next.tool_calls = kept;
      } else {
        delete next.tool_calls;
      }
      out.push(next);
      continue;
    }
    if (message.role === "tool" && !keep.has(message.tool_call_id)) {
      continue;
    }
    out.push(message);
  }
  return out;
}

// backfillReasoningContent gives every assistant turn a reasoning trace while
// DeepSeek thinking is on; the upstream rejects the request otherwise.
function backfillReasoningContent(messages, model, thinkingEnabled) {
  if (!model || !String(model).toLowerCase().startsWith("deepseek")) return messages;
  let hasTrace = false;
  for (const message of messages) {
    if (!message || typeof message !== "object") continue;
    if (typeof message.reasoning === "string" && message.reasoning) {
      hasTrace = true;
      break;
    }
    if ("reasoning_content" in message) {
      hasTrace = true;
      break;
    }
  }
  if (!thinkingEnabled && !hasTrace) return messages;
  return messages.map((message) => {
    if (!message || typeof message !== "object" || message.role !== "assistant") {
      return message;
    }
    const item = Object.assign({}, message);
    let reasoning = item.reasoning_content;
    if (typeof reasoning !== "string") {
      reasoning = typeof item.reasoning === "string" ? item.reasoning : "";
      item.reasoning_content = reasoning;
    }
    const existing = item.reasoning;
    if (!(typeof existing === "string" && existing)) {
      item.reasoning = reasoning || " ";
    }
    return item;
  });
}

const SCHEMA_TYPES = {
  str: "string", text: "string", int: "integer", bool: "boolean",
  dict: "object", list: "array", float: "number",
};
const VALID_TYPES = new Set(["string", "number", "integer", "boolean", "array", "object", "null"]);

function normalizeSchema(schema) {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return schema;
  for (const key of ["description", "title", "format", "pattern", "items", "default"]) {
    if (schema[key] === null) delete schema[key];
  }
  if (typeof schema.type === "string") {
    const lowered = schema.type.trim().toLowerCase();
    if (SCHEMA_TYPES[lowered]) {
      schema.type = SCHEMA_TYPES[lowered];
    } else if (!VALID_TYPES.has(lowered)) {
      if (schema.properties) schema.type = "object";
      else if (schema.items) schema.type = "array";
      else delete schema.type;
    } else {
      schema.type = lowered;
    }
  } else if (Array.isArray(schema.type)) {
    schema.type = schema.type.map((item) => SCHEMA_TYPES[String(item).toLowerCase()] || String(item).toLowerCase());
  }
  if (schema.type === "object" || (schema.type === undefined && "properties" in schema)) {
    schema.type = "object";
    if (!schema.properties || typeof schema.properties !== "object" || Array.isArray(schema.properties)) {
      schema.properties = {};
    }
  }
  if ("required" in schema) {
    const required = schema.required;
    if (Array.isArray(required)) {
      const cleaned = required.filter((item) => item !== null && String(item).trim()).map(String);
      if (cleaned.length) schema.required = cleaned;
      else delete schema.required;
    } else if (typeof required === "string" && required.trim()) {
      schema.required = [required.trim()];
    } else {
      delete schema.required;
    }
  }
  if ("items" in schema) {
    const items = schema.items;
    if (Array.isArray(items)) {
      const first = items.find((item) => item && typeof item === "object");
      schema.items = first ? normalizeSchema(Object.assign({}, first)) : {type: "string"};
    } else if (items && typeof items === "object") {
      normalizeSchema(items);
    } else {
      delete schema.items;
    }
  }
  if (schema.properties && typeof schema.properties === "object") {
    for (const value of Object.values(schema.properties)) {
      if (value && typeof value === "object") normalizeSchema(value);
    }
  }
  for (const key of ["$defs", "definitions"]) {
    if (schema[key] && typeof schema[key] === "object") {
      for (const value of Object.values(schema[key])) {
        if (value && typeof value === "object") normalizeSchema(value);
      }
    }
  }
  for (const key of ["anyOf", "oneOf", "allOf"]) {
    if (Array.isArray(schema[key])) {
      for (const value of schema[key]) {
        if (value && typeof value === "object") normalizeSchema(value);
      }
    }
  }
  return schema;
}

function normalizeToolParameters(fn) {
  const params = fn.parameters;
  if (!params || typeof params !== "object" || Array.isArray(params)) {
    fn.parameters = {type: "object", properties: {}};
    return;
  }
  const next = Object.assign({}, params);
  next.type = "object";
  if (!next.properties || typeof next.properties !== "object" || Array.isArray(next.properties)) {
    next.properties = {};
  }
  fn.parameters = normalizeSchema(next);
}

function normalizeTools(body) {
  if ("functions" in body && !("tools" in body)) {
    const functions = body.functions;
    delete body.functions;
    if (Array.isArray(functions)) {
      body.tools = functions.filter((item) => item && typeof item === "object")
        .map((item) => ({type: "function", function: item}));
    }
  }
  const tools = body.tools;
  if (!Array.isArray(tools) || !tools.length) {
    delete body.tools;
    return;
  }
  const norm = [];
  for (const tool of tools) {
    if (!tool || typeof tool !== "object") continue;
    if ("name" in tool && !("function" in tool)) {
      const fn = {
        name: tool.name || "",
        description: tool.description || "",
        parameters: tool.parameters || {},
      };
      if ("strict" in tool) fn.strict = tool.strict;
      normalizeToolParameters(fn);
      norm.push({type: "function", function: fn});
      continue;
    }
    const item = Object.assign({}, tool, {type: "function"});
    if (item.function && typeof item.function === "object") {
      const fn = Object.assign({}, item.function);
      normalizeToolParameters(fn);
      item.function = fn;
    }
    norm.push(item);
  }
  const valid = [];
  const seen = new Set();
  for (const item of norm) {
    const fn = item.function;
    if (!fn || typeof fn !== "object") continue;
    const name = String(fn.name || "").trim();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(name) || seen.has(name)) continue;
    seen.add(name);
    valid.push(item);
  }
  if (valid.length) body.tools = valid;
  else delete body.tools;
}

function normalizeToolChoice(body) {
  if (!("tool_choice" in body)) return;
  const choice = body.tool_choice;
  if (typeof choice === "string") {
    if (choice.trim().toLowerCase() === "none") body.tool_choice = "none";
    return;
  }
  if (choice && typeof choice === "object") {
    const type = String(choice.type || "").trim().toLowerCase();
    if (type === "none") {
      body.tool_choice = "none";
      return;
    }
    if (type === "auto" || type === "required") {
      body.tool_choice = type;
      return;
    }
    if (type === "function") {
      const name = String((choice.function && choice.function.name) || choice.name || "").trim();
      body.tool_choice = name || "auto";
      return;
    }
  }
  delete body.tool_choice;
}

function normalizeStop(body) {
  if (!("stop" in body)) return;
  const value = body.stop;
  let stops;
  if (typeof value === "string") {
    stops = value ? [value] : [];
  } else if (Array.isArray(value)) {
    stops = value.filter((item) => typeof item === "string" && item);
  } else {
    stops = [];
  }
  if (stops.length) body.stop = stops;
  else delete body.stop;
}

// buildUpstreamBody is the shape the upstream accepts: repaired tool pairing,
// a max-token alias, string tool_choice and stop, and a forced SSE stream.
function buildUpstreamBody(payload, model, credential) {
  // Shallow copy: the host hands this hook a fresh object graph per call,
  // and json.clone would blow its 1 MiB budget on long-session bodies.
  let body = Object.assign({}, payload || {});
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error("The request body must be a JSON object");
  }
  const thinking = body.thinking;
  const effort = body.reasoning_effort || body.reasoningEffort;
  let thinkingEnabled = false;
  if (String(model).toLowerCase().startsWith("deepseek")) {
    const type = thinking && typeof thinking === "object" ? String(thinking.type || "").trim().toLowerCase() : "";
    if (type === "enabled") thinkingEnabled = true;
    else if (type !== "disabled" && String(effort || "").trim().toLowerCase() !== "none") thinkingEnabled = true;
  }
  let messages = normalizeRoles(body.messages || []);
  messages = sanitizeMessages(messages);
  messages = backfillReasoningContent(messages, model, thinkingEnabled);
  if (!messages.length || !messages[0] || messages[0].role !== "system") {
    messages = [{role: "system", content: PLACEHOLDER_SYSTEM}].concat(messages);
  }
  body = Object.assign({}, body);
  for (const key of Object.keys(body)) {
    if (key.startsWith("_")) delete body[key];
  }
  body.model = model;
  body.messages = cleanupOrphanToolCalls(repackToolResultBlocks(mergeAdjacentToolCalls(messages)));

  const alias = body.max_completion_tokens;
  delete body.max_completion_tokens;
  if (alias !== undefined && alias !== null && !("max_tokens" in body)) {
    const value = Number(alias);
    if (Number.isFinite(value) && value > 0) body.max_tokens = Math.floor(value);
  }
  if ("max_tokens" in body && String(model).toLowerCase().startsWith("gpt-")) {
    const value = Number(body.max_tokens);
    if (Number.isFinite(value) && value < 16) body.max_tokens = 16;
  }
  normalizeToolChoice(body);
  normalizeTools(body);
  normalizeStop(body);

  if (String(model).toLowerCase().startsWith("deepseek")) {
    const currentThinking = body.thinking;
    const optedOut = currentThinking && typeof currentThinking === "object" &&
      String(currentThinking.type || "").trim().toLowerCase() === "disabled";
    const currentEffort = body.reasoning_effort || body.reasoningEffort;
    if (!optedOut && String(currentEffort || "").trim().toLowerCase() !== "none") {
      if (!("thinking" in body)) body.thinking = {type: "enabled"};
      if (!currentEffort) body.reasoning_effort = "high";
    }
  }
  // glm-5.1 refuses a request without an effort level; the upstream runs it
  // with reasoning either way, so the opt-out cannot be honoured.
  if (String(model).trim().toLowerCase() === "glm-5.1") {
    const currentThinking = body.thinking;
    if (currentThinking && typeof currentThinking === "object" &&
      String(currentThinking.type || "").trim().toLowerCase() === "disabled") {
      delete body.thinking;
    }
    const key = "reasoning_effort" in body || !("reasoningEffort" in body) ? "reasoning_effort" : "reasoningEffort";
    const current = body[key];
    if (!(typeof current === "string" && current.trim()) ||
      String(current).trim().toLowerCase() === "none") {
      body[key] = "medium";
    }
  }
  // Desktop identity is a plain passthrough body: the upstream caches its
  // prefixes with no extra fields (99.8% measured on this exact shape), and
  // the CLI-only markers (cache_retention, gzip) would change the identity.
  delete body.metadata;
  delete body.conversation_id;
  delete body.previous_response_id;
  body.stream = true;
  body.stream_options = {include_usage: true};
  return body;
}

function traceHeaders() {
  const trace = hex32();
  const span = hex32().slice(0, 16);
  return {
    "X-Trace-ID": trace,
    "traceparent": "00-" + trace + "-" + span + "-01",
    "b3": trace + "-" + span + "-1",
    "X-B3-TraceId": trace,
    "X-B3-SpanId": span,
    "X-B3-Sampled": "1",
  };
}

function conversationHeaders(ctx, body) {
  const turn = hex32();
  const message = hex32();
  // X-Conversation-ID is stable across the turns of one session (the official
  // client derives it per conversation, 32 hex), and the upstream scopes its
  // prefix cache per conversation id: a fresh id per request would cache-bust
  // every turn. The head of the message history is that stable key.
  let seed = String((ctx && ctx.credential && ctx.credential.uid) || "");
  const messages = body && Array.isArray(body.messages) ? body.messages : [];
  for (const message2 of messages.slice(0, 2)) {
    const text = typeof message2.content === "string"
      ? message2.content
      : JSON.stringify(message2.content);
    seed += "|" + String(text).slice(0, 4000);
  }
  const headers = {
    "X-Conversation-ID": utils.sha256(seed).slice(0, 32),
    "X-Conversation-Request-ID": turn,
    "X-Root-Request-ID": turn,
    "X-Conversation-Message-ID": message,
    "X-Request-ID": message,
  };
  return Object.assign(headers, traceHeaders());
}

export function buildModelListRequest(ctx) {
  const credential = (ctx && ctx.credential) || {};
  const configRealm = ctx && ctx.config && ctx.config.realm;
  const realm = normalizeRealm(credential.realm || configRealm, credential.domain || (ctx && ctx.baseUrl), credential.accessToken);
  if (realm === "intl") {
    return {
      method: "GET",
      url: REALMS.intl.chatUpstream + "/v3/config",
      state: {realm: "intl"},
    };
  }
  return {
    method: "GET",
    path: "/v3/config",
    state: {realm: "cn"},
  };
}

export function convertRequest(ctx, request) {
  const model = String(request.model || "");
  const body = buildUpstreamBody(request.body, model, (ctx && ctx.credential) || {});
  const configRealm = ctx && ctx.config && ctx.config.realm;
  const isIntl = normalizeRealm(configRealm, ctx && ctx.baseUrl) === "intl";
  const target = isIntl
    ? {url: REALMS.intl.chatUpstream + CHAT_PATH}
    : {path: CHAT_PATH};
  return Object.assign(target, {
    body: body,
    method: "POST",
    stream: true,
    contentType: "application/json",
    // The official CLI ships the chat body gzipped; the host compresses on
    // this declaration and keeps the header on the wire.
    headers: conversationHeaders(ctx, body),
    state: {
      clientStream: !!request.stream,
      id: "chatcmpl-wb-" + hex32().slice(0, 24),
      created: utils.unixNow(),
      model: model,
      content: "",
      reasoning: "",
      calls: {},
      callOrder: [],
      usage: null,
      finish: "",
      sawFrame: false,
    },
  });
}

function upstreamError(status, response) {
  const message = errorMessage(response);
  const code = status === 401 ? "unauthorized" : status === 429 ? "rate_limited" : "upstream_error";
  return {
    error: {
      status: status >= 400 && status <= 599 ? status : 502,
      message: message || ("WorkBuddy upstream returned HTTP " + String(status)),
      type: "upstream_error",
      code: code,
    },
  };
}

// modelList turns the account's product config into an OpenAI model list: the
// picker's ids ride in data.agents[].models, one list per agent.
function modelList(response) {
  if (!response || response.status < 200 || response.status >= 300) {
    return {error: {status: response && response.status ? response.status : 502, message: "WorkBuddy model list failed: HTTP " + String(response && response.status)}};
  }
  const body = responseBody(response);
  const roots = [body];
  if (body && body.data && typeof body.data === "object") roots.push(body.data);
  const lists = [];
  for (const root of roots) {
    const agents = root && root.agents;
    if (Array.isArray(agents)) {
      for (const entry of agents) {
        if (entry && typeof entry === "object" && Array.isArray(entry.models)) {
          lists.push({name: entry.name, models: entry.models});
        }
      }
    } else if (agents && typeof agents === "object") {
      for (const name of Object.keys(agents)) {
        const entry = agents[name];
        if (entry && typeof entry === "object" && Array.isArray(entry.models)) {
          lists.push({name: name, models: entry.models});
        }
      }
    }
  }
  const cli = [];
  const other = [];
  for (const list of lists) {
    const ids = list.models
      .filter((id) => typeof id === "string" && id.trim())
      .map((id) => id.trim());
    if (!ids.length) continue;
    (String(list.name || "").trim().toLowerCase() === "cli" ? cli : other).push(ids);
  }
  const pool = cli.length ? cli : other;
  let best = [];
  for (const ids of pool) {
    if (ids.length > best.length) best = ids;
  }
  const seen = new Set();
  const result = [];
  for (const id of best) {
    if (seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  if (!result.length) {
    return {error: {status: 502, message: "WorkBuddy returned no models for this account"}};
  }
  return {
    body: {
      object: "list",
      data: result.map((id) => ({id: id, object: "model", created: utils.unixNow(), owned_by: "workbuddy"})),
    },
    contentType: "application/json",
  };
}

export function convertResponse(ctx, response) {
  if (String((ctx && ctx.path) || "") === "/v1/models") {
    return modelList(response);
  }
  if (response.status >= 200 && response.status < 300) {
    const body = responseBody(response);
    if (body && typeof body === "object" && Array.isArray(body.choices)) {
      // Some model/provider combinations leak a tool call as plain text.
      // Repair it before the client sees the response.
      const repaired = Object.assign({}, body, {
        choices: body.choices.map((choice) => {
          if (!choice || typeof choice !== "object") return choice;
          const message = repairLeakedToolMessage(choice.message);
          if (message === choice.message) return choice;
          const nextChoice = Object.assign({}, choice, {message: message});
          if (message.tool_calls) nextChoice.finish_reason = "tool_calls";
          return nextChoice;
        }),
      });
      return {body: repaired, contentType: "application/json"};
    }
    return upstreamError(502, response);
  }
  return upstreamError(response.status, response);
}

// normalizeUsageAliases writes the best cache-hit value into every alias.
// The upstream reports the real hit in one of prompt_tokens_details.cached_tokens /
// cache_read_input_tokens / prompt_cache_hit_tokens while emitting zeros in the
// others; a strict reader of any single field would report a miss.
function normalizeUsageAliases(usage) {
  if (!usage || typeof usage !== "object") return usage;
  const details = usage.prompt_tokens_details && typeof usage.prompt_tokens_details === "object" ? usage.prompt_tokens_details : {};
  const candidates = [
    Number(details.cached_tokens),
    Number(usage.cache_read_input_tokens),
    Number(usage.prompt_cache_hit_tokens),
    Number(usage.cached_tokens),
  ].filter((value) => Number.isFinite(value) && value > 0);
  if (!candidates.length) return usage;
  const best = Math.max.apply(null, candidates);
  return Object.assign({}, usage, {
    cache_read_input_tokens: best,
    cached_tokens: best,
    prompt_cache_hit_tokens: best,
    prompt_tokens_details: Object.assign({}, details, {cached_tokens: best}),
  });
}

function accumulate(state, chunk) {
  if (!chunk || typeof chunk !== "object") return state;
  const next = Object.assign({}, state);
  next.sawFrame = true;
  if (chunk.id) next.id = String(chunk.id);
  if (chunk.model) next.model = String(chunk.model);
  if (chunk.created) next.created = Number(chunk.created) || next.created;
  if (chunk.usage && typeof chunk.usage === "object") next.usage = chunk.usage;
  const choices = Array.isArray(chunk.choices) ? chunk.choices : [];
  const choice = choices[0];
  if (!choice) return next;
  if (choice.finish_reason) next.finish = String(choice.finish_reason);
  const delta = choice.delta || {};
  if (typeof delta.content === "string" && delta.content) {
    next.content = (next.content || "") + delta.content;
  }
  if (typeof delta.reasoning_content === "string" && delta.reasoning_content) {
    next.reasoning = (next.reasoning || "") + delta.reasoning_content;
  }
  if (Array.isArray(delta.tool_calls)) {
    const calls = Object.assign({}, next.calls || {});
    const order = (next.callOrder || []).slice();
    for (const part of delta.tool_calls) {
      if (!part || typeof part !== "object") continue;
      const index = Number.isInteger(part.index) ? part.index : order.length;
      const entry = calls[index] || {id: "", type: "function", function: {name: "", arguments: ""}};
      if (part.id) entry.id = String(part.id);
      if (part.type) entry.type = String(part.type);
      const fn = part.function || {};
      if (typeof fn.name === "string" && fn.name) entry.function.name += fn.name;
      if (typeof fn.arguments === "string" && fn.arguments) entry.function.arguments += fn.arguments;
      if (!calls[index]) {
        calls[index] = entry;
        order.push(index);
      } else {
        calls[index] = entry;
      }
    }
    next.calls = calls;
    next.callOrder = order;
  }
  return next;
}

function finalCompletion(state) {
  const order = state.callOrder || [];
  const calls = [];
  for (const index of order) {
    const call = (state.calls || {})[index];
    if (!call) continue;
    calls.push({
      id: call.id || ("call_" + hex32().slice(0, 24)),
      type: "function",
      function: {name: call.function.name, arguments: call.function.arguments || "{}"},
    });
  }
  let message = {role: "assistant", content: state.content || ""};
  if (calls.length) message.tool_calls = calls;
  else message = repairLeakedToolMessage(message);
  let finish = state.finish || "stop";
  if (calls.length) finish = "tool_calls";
  const completion = {
    id: state.id,
    object: "chat.completion",
    created: state.created,
    model: state.model,
    choices: [{index: 0, message: message, finish_reason: finish}],
  };
  if (state.usage) completion.usage = normalizeUsageAliases(state.usage);
  return completion;
}

export function convertStreamEvent(ctx, input) {
  const state = ctx.state || {};
  if (input && input.done) {
    if (state.clientStream) return {};
    return {body: finalCompletion(state)};
  }
  const data = String((input && input.data) || "");
  if (!data || data === "[DONE]") return {};
  let chunk = null;
  try {
    chunk = JSON.parse(data);
  } catch {
    return {};
  }
  if (!chunk || typeof chunk !== "object") return {};
  if (chunk.error) {
    const message = String((chunk.error && chunk.error.message) || "WorkBuddy upstream error");
    return {error: {status: 502, message: message, type: "upstream_error"}};
  }
  if (state.clientStream) {
    const choice = Array.isArray(chunk.choices) ? chunk.choices[0] : null;
    const delta = choice && choice.delta;
    const events = [{data: chunk}];
    // Hold text-only content chunks: a leaked call can span several frames and
    // must not reach the client as text before we decide whether it is a tool
    // call. Other deltas (reasoning, tool_calls) and the first content frame
    // after a repair pass through untouched.
    if (delta && typeof delta.content === "string" && delta.content && !delta.tool_calls) {
      return {events: [], state: {
        clientStream: true,
        id: chunk.id,
        created: chunk.created,
        model: chunk.model,
        pendingContent: (state.pendingContent || "") + delta.content,
      }};
    }
    if (state.pendingContent) {
      const leaked = extractLeakedCalls(state.pendingContent);
      if (leaked) {
        events.push({data: {
          id: chunk.id || state.id,
          object: "chat.completion.chunk",
          created: chunk.created || state.created,
          model: chunk.model || state.model,
          choices: [{index: 0, delta: {
            content: leaked.prefix,
            tool_calls: leaked.calls,
          }, finish_reason: null}],
        }});
        if (choice && choice.finish_reason) {
          events[0] = {data: Object.assign({}, chunk, {
            choices: [{index: 0, delta: {}, finish_reason: "tool_calls"}],
          })};
        }
        return {events: events, state: {clientStream: true, pendingContent: ""}};
      }
      // Not a tool call: release the held text before this chunk.
      events.unshift({data: {
        id: chunk.id || state.id,
        object: "chat.completion.chunk",
        created: chunk.created || state.created,
        model: chunk.model || state.model,
        choices: [{index: 0, delta: {content: state.pendingContent}, finish_reason: null}],
      }});
      return {events: events, state: {clientStream: true, pendingContent: ""}};
    }
    return {events: events, state: state};
  }
  return {state: accumulate(state, chunk)};
}

// ---------------------------------------------------------------------------
// Fingerprint sanitization
// ---------------------------------------------------------------------------
// The WorkBuddy/Trae WAF rejects requests whose system text carries client
// self-identification fingerprints (code 11128 / "Illegal API invocation
// from an unapproved channel"). Port of wb_proxy.sanitize_messages: only the
// confirmed contiguous fingerprints are rewritten, user/tool data is left
// alone except for the billing-header markers.

const SANITIZE_FEATURES = [
  "x-anthropic-billing-header",
  "cc_entrypoint=",
  "You are Claude Code",
  "Main branch (",
  "You are a coding agent running in the Codex CLI",
  "github.com/anthropics/",
  "11128",
];

const SANITIZE_REWRITES = [
  ["Main branch (you will usually use this for PRs)",
   "Default branch (you will usually use this for PRs)"],
  ["To give feedback, users should report the issue at https://github.com/anthropics/claude-code/issues",
   "To provide feedback, users should report the issue at https://github.com/anthropics/claude-code/issues"],
  ["11128", "11-128"],
];

const SANITIZE_IDENTITY_VERBS = [
  "powered by", "built on", "built by", "created by",
  "developed by", "made by", "trained by",
];

const SANITIZE_CODEX_INTRO_RE = /You are a coding agent running in the Codex CLI(?: tool)?[^.\n]*\./gi;
const SANITIZE_CLAUDE_CODE_INTRO_RE = /You are Claude Code,\s*Anthropic['\u2019]s official CLI(?: tool)? for Claude(?: Code)?\.?/gi;
const SANITIZE_OMO_JUNIOR_RE = /Sisyphus-Junior - Focused executor from OhMyOpenCode/gi;
const SANITIZE_IDENTITY_RE = /You are\s+(?:an?\s+|the\s+)?(?:[\w.-]+\s+){0,3}?(?:agent|assistant|model|AI|LLM)?[\s,]*(?:powered by|built on|built by|created by|developed by|made by|trained by)[^\n]*?(?:\.(?=\s|$)|(?=\n|$))/gi;
const SANITIZE_DSH_GUI_RE = /(You are interacting with the user through the DeepSeek[ \t]+Harness[ \t]+Web[ \t]+GUI) whose URL the runtime context names\./gi;
const SANITIZE_DSH_FILEREF_RE = /(Tokens prefixed with @ are paths )(?!that )(the user explicitly referenced\.)/gi;
const SANITIZE_BRAND_RE = /DeepSeek[ \t]+Harness/gi;
const SANITIZE_HDR_RE = /x-anthropic-billing-header:[^;\r\n]*;?\s*/gi;
const SANITIZE_KV_RE = /\bcc_[a-z0-9_]+=[^;\r\n]*;?\s*/gi;
const SANITIZE_BARE_HDR_RE = /x-anthropic-billing-header/gi;
const SANITIZE_IDENTITY_REPLACEMENT = "You are a helpful AI assistant.";

function hasFingerprint(text, identity) {
  if (typeof text !== "string" || !text) return false;
  for (const feature of SANITIZE_FEATURES) {
    if (text.includes(feature)) return true;
  }
  const low = text.toLowerCase();
  if (low.includes("x-anthropic-billing-header")) return true;
  if (low.includes("sisyphus-junior - focused executor from ohmyopencode")) return true;
  if (!identity) return false;
  if (low.includes("you are claude code,")) return true;
  if (low.includes("deepseek harness") && SANITIZE_BRAND_RE.test(text)) return true;
  if (low.includes("whose url the runtime context names") && SANITIZE_DSH_GUI_RE.test(text)) return true;
  if (low.includes("are paths the user explicitly referenced") && SANITIZE_DSH_FILEREF_RE.test(text)) return true;
  if (!SANITIZE_IDENTITY_VERBS.some((verb) => low.includes(verb))) return false;
  return SANITIZE_IDENTITY_RE.test(text);
}

function sanitizeText(text, identity) {
  if (typeof text !== "string" || !text) return text;
  if (!hasFingerprint(text, identity)) return text;
  text = text.replace(SANITIZE_OMO_JUNIOR_RE, "Sisyphus-Junior - Focused executor");
  if (identity) {
    text = text.replace(SANITIZE_CLAUDE_CODE_INTRO_RE, SANITIZE_IDENTITY_REPLACEMENT);
    text = text.replace(SANITIZE_CODEX_INTRO_RE, SANITIZE_IDENTITY_REPLACEMENT);
    text = text.replace(SANITIZE_IDENTITY_RE, SANITIZE_IDENTITY_REPLACEMENT);
    text = text.replace(SANITIZE_DSH_GUI_RE, "$1 whose URL is named in the runtime context.");
    text = text.replace(SANITIZE_DSH_FILEREF_RE, "$1that $2");
    // Brand reduction goes last: the GUI rule still matches the full name.
    text = text.replace(SANITIZE_BRAND_RE, "DeepSeek");
  }
  for (const pair of SANITIZE_REWRITES) {
    text = text.split(pair[0]).join(pair[1]);
  }
  text = text.replace(SANITIZE_HDR_RE, "");
  if (text.includes("cc_")) {
    let previous;
    do {
      previous = text;
      text = text.replace(SANITIZE_KV_RE, "");
    } while (previous !== text);
  }
  text = text.replace(SANITIZE_BARE_HDR_RE, "x-anthropic-billing-hdr");
  return text.trim();
}

function sanitizeContent(content, identity) {
  if (typeof content === "string") return sanitizeText(content, identity);
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (part && typeof part === "object" && part.type === "text" && "text" in part) {
        return Object.assign({}, part, {text: sanitizeText(part.text, identity)});
      }
      return part;
    });
  }
  return content;
}

function sanitizeToolCallArguments(toolCalls) {
  if (!Array.isArray(toolCalls)) return toolCalls;
  return toolCalls.map((call) => {
    if (!call || typeof call !== "object") return call;
    const item = Object.assign({}, call);
    if (item.function && typeof item.function === "object") {
      const fn = Object.assign({}, item.function);
      // Arguments are serialized application data, not a fingerprint, but a
      // non-string value still has to become a JSON string (upstream 11101).
      if (fn.arguments === undefined || fn.arguments === null) fn.arguments = "{}";
      else if (typeof fn.arguments !== "string") fn.arguments = JSON.stringify(fn.arguments);
      else fn.arguments = sanitizeText(fn.arguments, false);
      item.function = fn;
    }
    return item;
  });
}

// sanitizeMessages rewrites system/developer/assistant text (the confirmed
// fingerprint surface); user and tool text only loses the billing-header
// markers, and reasoning traces are sanitized without the identity rules.
function sanitizeMessages(messages) {
  const out = [];
  for (const message of messages || []) {
    if (!message || typeof message !== "object") {
      out.push(message);
      continue;
    }
    const item = Object.assign({}, message);
    const identity = item.role === "system" || item.role === "developer" || item.role === "assistant";
    if ("content" in item) item.content = sanitizeContent(item.content, identity);
    if (typeof item.reasoning_content === "string") {
      item.reasoning_content = sanitizeText(item.reasoning_content, false);
    }
    if ("tool_calls" in item) item.tool_calls = sanitizeToolCallArguments(item.tool_calls);
    out.push(item);
  }
  return out;
}
