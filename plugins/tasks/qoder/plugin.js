// Qoder (CN & INTL) provider plugin via COSY protocol.

export const meta = {
  apiVersion: 1,
  key: "qoder",
  name: {en: "Qoder", zh: "Qoder"},
  version: "1.0.0",
  author: {name: "New API"},
  description: {
    en: "Qoder CN/Global multi-model chat gateway via COSY protocol",
    zh: "通过 COSY 协议接入 Qoder 国内版与国际版对话模型",
  },
  baseUrl: "https://gateway.qoder.com.cn",
  allowedHosts: [
    "qoder.com.cn",
    "openapi.qoder.com.cn",
    "gateway.qoder.com.cn",
    "qoder.com",
    "openapi.qoder.sh",
    "api3.qoder.sh",
    "api2.qoder.sh",
    "api1.qoder.sh",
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
    {
      incoming_path: "/v1/chat/completions",
      upstream_path: "/algo/api/v2/service/pro/sse/agent_chat_generation?FetchKeys=llm_model_result&AgentId=agent_common&Encode=1",
      converter: "plugin",
    },
    {
      incoming_path: "/v1/models",
      upstream_path: "/algo/api/v2/model/list?Encode=1",
      converter: "plugin",
    },
  ],
};

const REALMS = {
  cn: {
    website: "https://qoder.com.cn",
    openapi: "https://openapi.qoder.com.cn",
    gateway: "https://gateway.qoder.com.cn",
    clientId: "1c5e33e1-364d-4ce6-b02c-acaa81274a5c",
    redirectUri: "qoder-work-cn://",
    ua: "QoderWork/1.1.75",
  },
  intl: {
    website: "https://qoder.com",
    openapi: "https://openapi.qoder.sh",
    gateway: "https://api3.qoder.sh",
    gatewayFallbacks: ["https://api2.qoder.sh", "https://api1.qoder.sh"],
    clientId: "e883ade2-e6e3-4d6d-adf7-f92ceff5fdcb",
    redirectUri: "",
    ua: "Qoder/1.1.75",
  },
};

const COSY_VERSION = "1.1.75";
const COSY_CLIENT_TYPE = "5";
const COSY_USER_AGENT = "undici";
const DEFAULT_USER_TYPE = "personal_professional_trial";

const CHAT_PATH = "/algo/api/v2/service/pro/sse/agent_chat_generation?FetchKeys=llm_model_result&AgentId=agent_common&Encode=1";
const MODEL_LIST_PATH = "/algo/api/v2/model/list?Encode=1";

const SERVER_PUB_PEM = [
  "-----BEGIN PUBLIC KEY-----",
  "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDA8iMH5c02LilrsERw9t6Pv5Nc",
  "4k6Pz1EaDicBMpdpxKduSZu5OANqUq8er4GM95omAGIOPOh+Nx0spthYA2BqGz+l",
  "6HRkPJ7S236FZz73In/KVuLnwI8JJ2CbuJap8kvheCCZpmAWpb/cPx/3Vr/J6I17",
  "XcW+ML9FoCI6AOvOzwIDAQAB",
  "-----END PUBLIC KEY-----",
].join("\n");

const QODER_CUSTOM_ALPHABET = "_doRTgHZBKcGVjlvpC,@aFSx#DPuNJme&i*MzLOEn)sUrthbf%Y^w.(kIQyXqWA!";
const QODER_STD_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const STD2CUSTOM = {};
for (let i = 0; i < 64; i++) {
  STD2CUSTOM[QODER_STD_ALPHABET[i]] = QODER_CUSTOM_ALPHABET[i];
}
STD2CUSTOM["="] = "$";

const MODEL_ALIASES = {
  // General & Qwen
  "auto": "auto",
  "qoder-auto": "auto",
  "ultimate": "ultimate",
  "performance": "performance",
  "efficient": "efficient",
  "sonus": "smodel",
  "cantus": "cmodel",
  "qoduck": "lmodel",
  "hungerg": "HungerG",
  "qwen3.8-max": "qmodel_38max",
  "qwen3.8-max-preview": "qmodel_38max",
  "qmodel_preview": "qmodel_38max",
  "qwen3.8-flash": "qfmodel",
  "qwen3.7-max": "qmodel_latest",
  "qwen4-max": "qmodel_latest",
  "qwen3.7-plus": "qmodel",
  "qwen3.7-flash": "q37fmodel",
  "qwen3.6-flash": "q36fmodel",
  // DeepSeek
  "deepseek-v4-pro": "dmodel",
  "deepseek-v4-flash": "dfmodel",
  "deepseek-flash": "dfmodel",
  // GLM
  "glm-5.3": "gmodel",
  "glm-5.3-flash": "gfmodel",
  "glm-5.2": "gm51model",
  // Kimi
  "kimi-k3": "kmodel_latest",
  "kimi-k3.1-pro": "kmodel_latest",
  "kimi-k2.8-preview": "kmodel",
  "kimi-k2.7": "kmodel",
  "kimi-k2.7-code": "kmodel",
  // MiniMax
  "minimax-m3": "mmodel",
  "minimax-m2.7": "mmodel",
  "minimax-m2.5": "mmodel",
};

const STRUCTURED_TOOL_HISTORY_WHITELIST = [
  "qwen", "glm", "gm4", "gm5",
  "deepseek", "dfmodel", "minimax", "mmodel",
];

const DEEPSEEK_MODEL_KEYS = {dmodel: true, dfmodel: true};
const ALWAYS_THINKING_KEYS = {dmodel: true};

const TOOL_RESULT_MARKER = "[工具结果";
const LEAK_MARKER = "[assistant 请求调用工具]";
const LEAK_MARKER_ALT = "<assistant 请求调用工具>";
const TOOL_BEGIN = "<|FunctionCallBegin|>";
const TOOL_END = "<|FunctionCallEnd|>";
const JSON_FENCE = "```";

const RETRYABLE_GATEWAY_STATUSES = {404: true, 502: true, 503: true, 504: true};

function gatewayCandidates(realm) {
  const cfg = realmConfig(realm);
  const out = [cfg.gateway];
  if (Array.isArray(cfg.gatewayFallbacks)) {
    for (const host of cfg.gatewayFallbacks) {
      if (host && out.indexOf(host) < 0) out.push(host);
    }
  }
  return out;
}

function hex32() {
  return utils.uuid().replace(/-/g, "");
}

function normalizeRealm(raw, domain) {
  const val = String(raw || "").trim().toLowerCase();
  if (val === "intl" || val === "global" || val === "us" || val === "sg") return "intl";
  if (val === "cn") return "cn";
  const dom = String(domain || "").toLowerCase();
  if (dom.includes("qoder.com") && !dom.includes("qoder.com.cn")) return "intl";
  if (dom.includes("qoder.sh")) return "intl";
  return "cn";
}

function realmConfig(realm) {
  return REALMS[normalizeRealm(realm)] || REALMS.cn;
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

function msToSeconds(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return num > 1e11 ? Math.floor(num / 1000) : Math.floor(num);
}

function resolveExpiresAt(expiresInRaw) {
  const num = Number(expiresInRaw);
  if (!Number.isFinite(num) || num <= 0) return utils.unixNow() + 86400;
  // Qoder returns expires_in as a millisecond duration (e.g. 2592000000 = 30d).
  if (num > 1e11) return Math.floor(num / 1000);
  if (num > 1e7) return utils.unixNow() + Math.floor(num / 1000);
  return utils.unixNow() + Math.floor(num);
}

function safeLabel(text, fallback) {
  const cleaned = String(text || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  return (cleaned || String(fallback || "")).slice(0, 128);
}

function jsonSortedCompact(obj) {
  const keys = Object.keys(obj).sort();
  const parts = [];
  for (const k of keys) {
    const v = obj[k] === undefined || obj[k] === null ? "" : obj[k];
    parts.push(JSON.stringify(String(k)) + ":" + JSON.stringify(v));
  }
  return "{" + parts.join(",") + "}";
}

export function qoderEncode(plainText) {
  const std = utils.base64(String(plainText || ""));
  const n = std.length;
  const a = Math.floor(n / 3);
  const rearranged = std.slice(n - a) + std.slice(a, n - a) + std.slice(0, a);
  let out = "";
  for (let i = 0; i < rearranged.length; i++) {
    const ch = rearranged[i];
    out += STD2CUSTOM[ch] !== undefined ? STD2CUSTOM[ch] : ch;
  }
  return out;
}

function deriveId(uid, salt) {
  let h = utils.md5(salt + ":" + (uid || "anonymous"), "hex");
  h = h.slice(0, 12) + "4" + h.slice(13, 16) + "a" + h.slice(17);
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20, 32)].join("-");
}

function deriveMachineType(uid) {
  return deriveId(uid, "machinetype").replace(/-/g, "").slice(0, 18);
}

function deriveMachineToken(uid) {
  return utils.sha256("machinetoken:" + (uid || ""), "base64url").slice(0, 43);
}

function deriveHostname(uid) {
  return "DESKTOP-" + utils.md5("hostname:" + (uid || "anonymous"), "hex").slice(0, 7).toUpperCase();
}

function buildCosySession(cred) {
  const uid = String(cred.uid || "");
  const machineId = String(cred.machineId || deriveId(uid, "machine"));
  const machineToken = String(cred.machineToken || deriveMachineToken(uid));
  const machineType = String(cred.machineType || deriveMachineType(uid));
  const machineHostname = String(cred.machineHostname || deriveHostname(uid));
  const tempKey = hex32().slice(0, 16);
  const cosyKey = utils.rsaEncryptPKCS1v15(tempKey, SERVER_PUB_PEM, "base64");
  const identity = {
    name: String(cred.nickname || ""),
    aid: uid,
    uid: uid,
    yx_uid: "",
    organization_id: String(cred.organizationId || ""),
    organization_name: String(cred.organizationName || ""),
    user_type: String(cred.userType || DEFAULT_USER_TYPE),
    security_oauth_token: String(cred.accessToken || ""),
    refresh_token: String(cred.refreshToken || ""),
  };
  const cosyInfo = utils.aesCBCEncrypt(jsonSortedCompact(identity), tempKey, tempKey, "base64");
  return Object.assign({}, cred, {
    machineId: machineId,
    machineToken: machineToken,
    machineType: machineType,
    machineHostname: machineHostname,
    cosyKey: cosyKey,
    cosyInfo: cosyInfo,
  });
}

function credentialResult(cred) {
  const sessionCred = buildCosySession(cred);
  return {
    type: "done",
    credential: sessionCred,
    headers: {},
    expiresAt: Number(sessionCred.expiresAt || 0),
    accountId: String(sessionCred.uid),
    label: safeLabel(sessionCred.nickname, sessionCred.uid),
  };
}

function fetchUserInfo(openapi, accessToken, ua) {
  const resp = utils.fetch({
    url: openapi + "/api/v1/userinfo",
    method: "GET",
    headers: {
      "Authorization": "Bearer " + accessToken,
      "Accept": "application/json",
      "User-Agent": ua,
    },
  });
  if (!resp || resp.status < 200 || resp.status >= 300) {
    throw new Error("Qoder userinfo failed: HTTP " + String((resp && resp.status) || 0));
  }
  const body = responseBody(resp);
  const data = (body && body.data && typeof body.data === "object") ? body.data : body;
  const uid = String(data.id || data.uid || data.user_id || data.userId || "").trim();
  if (!uid) {
    throw new Error("Qoder userinfo returned no account id");
  }
  return {
    uid: uid,
    nickname: String(data.name || data.nickname || data.username || ""),
    userType: String(data.user_type || data.userType || DEFAULT_USER_TYPE),
    organizationId: String(data.organization_id || data.organizationId || ""),
    organizationName: String(data.organization_name || data.organizationName || ""),
  };
}

function exchangePat(openapi, pat, ua) {
  const resp = utils.fetch({
    url: openapi + "/api/v1/jobToken/exchange",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Accept": "application/json",
      "User-Agent": ua,
    },
    body: JSON.stringify({personal_token: pat}),
  });
  if (!resp || resp.status < 200 || resp.status >= 300) {
    throw new Error("Qoder PAT exchange failed: HTTP " + String((resp && resp.status) || 0));
  }
  const body = responseBody(resp);
  const data = (body && body.data && typeof body.data === "object") ? body.data : body;
  const accessToken = String(data.token || data.access_token || data.accessToken || "").trim();
  const refreshToken = String(data.refresh_token || data.refreshToken || "").trim();
  if (!accessToken) {
    throw new Error("Qoder PAT exchange returned no access token");
  }
  return {
    accessToken: accessToken,
    refreshToken: refreshToken,
    expiresAt: resolveExpiresAt(data.expires_in || data.expiresIn),
  };
}

function pastedJsonCredential(raw, fallbackRealm) {
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("The pasted credential is not JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("The pasted credential is not an object");
  }
  const realm = normalizeRealm(parsed.realm || fallbackRealm, parsed.domain);
  const cfg = realmConfig(realm);
  let accessToken = String(parsed.accessToken || parsed.access_token || parsed.token || "").trim();
  let refreshToken = String(parsed.refreshToken || parsed.refresh_token || "").trim();
  const personalToken = String(parsed.personalToken || parsed.personal_token || "").trim();
  let expiresAt = msToSeconds(parsed.expiresAt || parsed.expires_at || parsed.expired_at);

  if (!accessToken && personalToken) {
    const exchanged = exchangePat(cfg.openapi, personalToken, cfg.ua);
    accessToken = exchanged.accessToken;
    refreshToken = refreshToken || exchanged.refreshToken;
    expiresAt = exchanged.expiresAt;
  }
  if (!accessToken) {
    throw new Error("The pasted credential needs an accessToken or personalToken");
  }
  let uid = String(parsed.uid || parsed.userId || parsed.user_id || "").trim();
  let nickname = String(parsed.nickname || parsed.name || "");
  let userType = String(parsed.userType || parsed.user_type || DEFAULT_USER_TYPE);
  let orgId = String(parsed.organizationId || parsed.organization_id || "");
  let orgName = String(parsed.organizationName || parsed.organization_name || "");
  if (!uid) {
    const info = fetchUserInfo(cfg.openapi, accessToken, cfg.ua);
    uid = info.uid;
    nickname = nickname || info.nickname;
    userType = info.userType || userType;
    orgId = info.organizationId || orgId;
    orgName = info.organizationName || orgName;
  }
  return credentialResult({
    realm: realm,
    uid: uid,
    nickname: nickname,
    accessToken: accessToken,
    refreshToken: refreshToken,
    personalToken: personalToken,
    userType: userType,
    organizationId: orgId,
    organizationName: orgName,
    expiresAt: expiresAt,
    machineId: parsed.machineId || parsed.machine_id || "",
  });
}

// ---------------------------------------------------------------------------
// Login & Refresh
// ---------------------------------------------------------------------------

export function login(ctx, input) {
  if (input && input.fields) {
    const realm = normalizeRealm(input.fields.realm || "cn");
    const cfg = realmConfig(realm);
    const raw = String(input.fields.credential || "").trim();
    if (raw) {
      if (raw.startsWith("pt-")) {
        const exchanged = exchangePat(cfg.openapi, raw, cfg.ua);
        const info = fetchUserInfo(cfg.openapi, exchanged.accessToken, cfg.ua);
        return credentialResult({
          realm: realm,
          uid: info.uid,
          nickname: info.nickname,
          accessToken: exchanged.accessToken,
          refreshToken: exchanged.refreshToken,
          personalToken: raw,
          userType: info.userType,
          organizationId: info.organizationId,
          organizationName: info.organizationName,
          expiresAt: exchanged.expiresAt,
        });
      }
      return pastedJsonCredential(raw, realm);
    }
    const nonce = realm === "intl" ? hex32() : utils.uuid();
    const machineId = hex32();
    const params = [
      ["challenge", ctx.login.codeChallenge],
      ["challenge_method", "S256"],
      ["nonce", nonce],
      ["client_id", cfg.clientId],
      ["machine_id", machineId],
    ];
    if (cfg.redirectUri) {
      params.push(["redirect_uri", cfg.redirectUri]);
    }
    const query = params.map((p) => encodeURIComponent(p[0]) + "=" + encodeURIComponent(p[1])).join("&");
    const verificationUri = cfg.website + "/device/selectAccounts?" + query;
    return {
      type: "device",
      verificationUri: verificationUri,
      verificationUriComplete: verificationUri,
      userCode: nonce,
      interval: 3,
      expiresIn: 600,
      session: {realm: realm, nonce: nonce, machineId: machineId},
    };
  }
  if (input && input.poll) {
    const session = (ctx && ctx.login && ctx.login.session) || {};
    const realm = normalizeRealm(session.realm || "cn");
    const cfg = realmConfig(realm);
    const nonce = String(session.nonce || "");
    if (!nonce) {
      throw new Error("Qoder login session missing nonce");
    }
    const pollUrl = cfg.openapi + "/api/v1/deviceToken/poll?nonce=" + encodeURIComponent(nonce) +
      "&verifier=" + encodeURIComponent(ctx.login.codeVerifier) +
      "&challenge_method=S256";
    const resp = utils.fetch({
      url: pollUrl,
      method: "GET",
      headers: {"Accept": "application/json", "User-Agent": cfg.ua},
    });
    if (!resp || resp.status === 404 || resp.status === 202) {
      return {type: "pending", interval: 3};
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error("Qoder device poll failed: HTTP " + String(resp.status));
    }
    const body = responseBody(resp);
    const data = (body && body.data && typeof body.data === "object") ? body.data : body;
    const accessToken = String(data.token || data.access_token || data.accessToken || "").trim();
    if (!accessToken) {
      return {type: "pending", interval: 3};
    }
    const refreshToken = String(data.refresh_token || data.refreshToken || "").trim();
    const info = fetchUserInfo(cfg.openapi, accessToken, cfg.ua);
    return credentialResult({
      realm: realm,
      uid: info.uid,
      nickname: info.nickname,
      accessToken: accessToken,
      refreshToken: refreshToken,
      personalToken: "",
      userType: info.userType,
      organizationId: info.organizationId,
      organizationName: info.organizationName,
      expiresAt: resolveExpiresAt(data.expires_in || data.expiresIn),
    });
  }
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
        label: {en: "PAT (pt-...) or Credential JSON", zh: "PAT（pt-...）或凭据 JSON"},
        type: "textarea",
        required: false,
        placeholder: {en: "Leave empty to sign in through the browser", zh: "留空则打开浏览器设备授权"},
        description: {
          en: "Paste a Qoder personal access token (pt-...) or exported JSON, or leave empty for browser OAuth.",
          zh: "粘贴 Qoder PAT（pt-...）或导出的账号 JSON；留空则打开浏览器设备授权。",
        },
      },
    ],
  };
}

export function refresh(ctx) {
  const cred = (ctx && ctx.credential) || {};
  const realm = normalizeRealm(cred.realm || "cn");
  const cfg = realmConfig(realm);
  const refreshToken = String(cred.refreshToken || cred.refresh_token || "").trim();
  const personalToken = String(cred.personalToken || cred.personal_token || "").trim();
  if (!refreshToken && !personalToken) {
    return {relogin: true};
  }
  const tryRefresh = (path, payload) => utils.fetch({
    url: cfg.openapi + path,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Accept": "application/json",
      "User-Agent": cfg.ua,
    },
    body: JSON.stringify(payload),
  });

  let resp = null;
  if (refreshToken) {
    const path = refreshToken.startsWith("drt-")
      ? "/api/v1/deviceToken/refresh"
      : "/api/v1/jobToken/refresh";
    resp = tryRefresh(path, {refresh_token: refreshToken});
  }
  if ((!resp || resp.status < 200 || resp.status >= 300) && personalToken) {
    resp = tryRefresh("/api/v1/jobToken/exchange", {personal_token: personalToken});
  }
  if (!resp) {
    return {relogin: true};
  }
  const rawText = typeof resp.body === "string" ? resp.body : JSON.stringify(resp.body || {});
  if (
    resp.status === 401 ||
    resp.status === 403 ||
    rawText.includes("TOKEN_EXPIRE") ||
    rawText.includes("12153") ||
    rawText.includes("Offline user session not found")
  ) {
    return {relogin: true};
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error("Qoder refresh failed: HTTP " + String(resp.status));
  }
  const body = responseBody(resp);
  const data = (body && body.data && typeof body.data === "object") ? body.data : body;
  const accessToken = String(data.token || data.access_token || data.accessToken || "").trim();
  if (!accessToken) {
    return {relogin: true};
  }
  const nextRefresh = String(data.refresh_token || data.refreshToken || refreshToken).trim();
  const updated = buildCosySession(Object.assign({}, cred, {
    realm: realm,
    accessToken: accessToken,
    refreshToken: nextRefresh,
    expiresAt: resolveExpiresAt(data.expires_in || data.expiresIn),
  }));
  return {
    credential: updated,
    headers: {},
    expiresAt: updated.expiresAt,
  };
}

// ---------------------------------------------------------------------------
// Request signing (COSY)
// ---------------------------------------------------------------------------

function extractUrlPath(rawUrl) {
  const withoutQuery = String(rawUrl || "").split("?")[0].split("#")[0];
  const match = withoutQuery.match(/^https?:\/\/[^\/]+(\/.*)?$/i);
  let path = match ? (match[1] || "/") : (withoutQuery.startsWith("/") ? withoutQuery : "/" + withoutQuery);
  if (path.startsWith("/algo")) {
    path = path.slice(5) || "/";
  }
  return path;
}

export function signRequest(ctx, request) {
  const cred = (ctx && ctx.credential) || {};
  if (!cred.cosyKey || !cred.cosyInfo || !cred.uid) {
    return {};
  }
  const url = String((request && request.url) || "");
  if (!url.includes("/algo/")) {
    return {};
  }
  const path = extractUrlPath(url);
  const payload = jsonSortedCompact({
    cosyVersion: COSY_VERSION,
    ideVersion: "",
    info: cred.cosyInfo,
    requestId: utils.uuid(),
    version: "v1",
  });
  const payloadB64 = utils.base64(payload);
  const date = String(utils.unixNow());
  const body = String((request && request.body) || "");
  const sig = utils.md5([payloadB64, cred.cosyKey, date, body, path].join("\n"), "hex");
  const isSse = url.includes("agent_chat_generation");
  const headers = {
    "cosy-data-policy": "agree",
    "cosy-business-product": "cli",
    "cosy-business-type": "agent",
    "cosy-scene": "assistant",
    "cosy-clienttype": COSY_CLIENT_TYPE,
    "cosy-date": date,
    "cosy-user": String(cred.uid),
    "cosy-key": String(cred.cosyKey),
    "authorization": "Bearer COSY." + payloadB64 + "." + sig,
    "cosy-version": COSY_VERSION,
    "cosy-machineid": String(cred.machineId || ""),
    "cosy-machinetoken": String(cred.machineToken || ""),
    "cosy-machinetype": String(cred.machineType || ""),
    "cosy-machineos": "x86_64_linux",
    "cosy-clientip": "169.254.198.161",
    "login-version": "v2",
    "user-agent": COSY_USER_AGENT,
    "accept": isSse ? "text/event-stream" : "application/json",
  };
  if (isSse) {
    headers["cosy-machinehostname"] = String(cred.machineHostname || deriveHostname(cred.uid));
    headers["cache-control"] = "no-cache";
  }
  return {headers: headers};
}

// ---------------------------------------------------------------------------
// Models & Balance & Scheduled check-in
// ---------------------------------------------------------------------------

export function buildModelListRequest(ctx) {
  const cred = (ctx && ctx.credential) || {};
  if (!cred.accessToken) {
    return {error: {message: "Qoder credential has no access token"}};
  }
  const realm = normalizeRealm(cred.realm || (ctx && ctx.config && ctx.config.realm), ctx && ctx.baseUrl);
  const cfg = realmConfig(realm);
  return {
    method: "GET",
    url: cfg.gateway + MODEL_LIST_PATH,
    state: {realm: realm, gatewayIndex: 0},
  };
}

export function buildBalanceRequest(ctx) {
  const cred = (ctx && ctx.credential) || {};
  if (!cred.accessToken) {
    return {error: {message: "Qoder credential has no access token"}};
  }
  const cfg = realmConfig(cred.realm || "cn");
  return {
    method: "GET",
    url: cfg.openapi + "/api/v2/quota/usage",
    headers: {
      "Authorization": "Bearer " + cred.accessToken,
      "Accept": "application/json",
      "User-Agent": cfg.ua,
    },
    state: {},
  };
}

function numOrNull(v) {
  if (v === null || v === undefined || typeof v === "boolean") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function parseBucket(src, kind, fallbackName) {
  if (typeof src === "number" && Number.isFinite(src)) {
    return {name: fallbackName, kind: kind, remain: Math.round(src), used: 0, size: Math.round(src), available: true};
  }
  if (!src || typeof src !== "object" || Array.isArray(src)) return null;
  let remain = numOrNull(src.remaining);
  if (remain === null) remain = numOrNull(src.remain);
  if (remain === null) remain = numOrNull(src.balance);
  const used = numOrNull(src.used);
  let size = kind === "shared" ? numOrNull(src.cap) : null;
  if (size === null) size = numOrNull(src.total);
  if (size === null) size = numOrNull(src.cap);
  if (size === null) size = numOrNull(src.size);
  if (size === null && remain !== null && used !== null) size = remain + used;
  if (remain === null && size !== null && used !== null) remain = Math.max(0, size - used);
  if (remain === null && size === null) return null;

  let label = "";
  if (Array.isArray(src.displayLabels)) {
    for (const dl of src.displayLabels) {
      if (!dl || typeof dl !== "object" || dl.dimension !== "title") continue;
      const i18n = dl.valueI18n && typeof dl.valueI18n === "object" ? dl.valueI18n : {};
      label = String(i18n["zh-CN"] || i18n["en-US"] || dl.value || "").trim();
      if (label) break;
    }
  }
  if (!label) label = String(src.name || "").trim();
  const available = src.available !== undefined ? !!src.available : true;
  let expiresAt = 0;
  for (const k of ["expiresAt", "expireAt", "expires_at", "expiredAt", "validUntil", "dueAt"]) {
    if (src[k] !== undefined && src[k] !== null) {
      expiresAt = msToSeconds(src[k]);
      break;
    }
  }
  return {
    name: label || fallbackName,
    kind: kind,
    remain: Math.round(remain || 0),
    used: Math.round(used || 0),
    size: Math.round(size || 0),
    available: available,
    expiresAt: expiresAt,
  };
}

const QUOTA_BUCKETS = [
  {keys: ["userquota", "planquota", "subscriptionquota", "basequota", "plan"], kind: "plan", label: "Plan Credits"},
  {keys: ["sota", "sotacredits", "sotaquota", "sotaspecial"], kind: "sota", label: "SOTA Credits"},
  {keys: ["addonquota", "resourcepackage", "resourcepackages", "addon", "package", "packages", "bonus"], kind: "pack", label: "Add-on Pack"},
  {keys: ["dedicatedresourcepackages", "dedicatedresourcepackage", "exclusivepackages", "sotapackages"], kind: "sota", label: "Dedicated Pack"},
  {keys: ["orgresourcepackage", "sharedquota", "teamquota", "poolquota", "sharedcredits"], kind: "shared", label: "Shared Pool"},
];

export function parseBalance(ctx, response) {
  if (!response || response.status < 200 || response.status >= 300) {
    return {error: "Qoder balance query failed: HTTP " + String((response && response.status) || 0)};
  }
  const payload = responseBody(response);
  const found = [];
  const seen = new Set();
  const queue = [payload];
  while (queue.length) {
    const node = queue.shift();
    if (!node || typeof node !== "object") continue;
    if (Array.isArray(node)) {
      for (const item of node) {
        if (item && typeof item === "object") queue.push(item);
      }
      continue;
    }
    for (const key of Object.keys(node)) {
      const val = node[key];
      const low = key.toLowerCase();
      let matched = null;
      for (const spec of QUOTA_BUCKETS) {
        if (spec.keys.indexOf(low) >= 0) {
          matched = spec;
          break;
        }
      }
      if (matched && val !== null && val !== undefined && typeof val !== "boolean" && typeof val !== "string") {
        const items = Array.isArray(val) ? val : [val];
        for (let idx = 0; idx < items.length; idx++) {
          const bucket = parseBucket(items[idx], matched.kind, matched.label);
          if (!bucket) continue;
          if (items.length > 1) bucket.name = matched.label + " #" + String(idx + 1);
          const sig = [bucket.kind, bucket.size, bucket.remain, bucket.expiresAt].join(":");
          if (!seen.has(sig)) {
            seen.add(sig);
            found.push(bucket);
          }
        }
      }
      if (val && typeof val === "object") queue.push(val);
    }
  }
  if (!found.length) {
    return {error: "Qoder returned no credit balance for this account"};
  }
  let totalUsed = 0;
  let totalLimit = 0;
  let earliest = 0;
  const now = utils.unixNow();
  const details = [];
  for (const b of found) {
    const expired = b.expiresAt > 0 && b.expiresAt < now;
    const isUnlimitedShared = b.kind === "shared" && b.size < 0;
    details.push({
      name: {en: b.name, zh: b.name},
      remaining: Math.max(0, b.remain),
      used: Math.max(0, b.used),
      size: isUnlimitedShared ? 0 : Math.max(0, b.size),
      unit: "credits",
      expiresAt: b.expiresAt,
      grantReason: b.kind,
      inUse: !expired && b.available && b.remain > 0 && b.used > 0,
      expired: expired,
    });
    if (b.kind !== "shared" && b.available && !expired) {
      totalUsed += Math.max(0, b.used);
      totalLimit += Math.max(0, b.size);
      if (b.remain > 0 && b.expiresAt > 0 && (!earliest || b.expiresAt < earliest)) {
        earliest = b.expiresAt;
      }
    }
  }
  return {
    windows: [{
      name: {en: "Credits", zh: "积分"},
      used: totalUsed,
      limit: totalLimit,
      unit: "credits",
      resetAt: earliest,
    }],
    details: details,
  };
}

function beijingDay(now) {
  return Math.floor((Number(now) + 8 * 3600) / 86400);
}

function civilDate(z) {
  const days = z + 719468;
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

export function scheduled(ctx) {
  const cred = (ctx && ctx.credential) || {};
  const next = 6 * 3600;
  if (!cred.accessToken || !cred.uid) {
    return {next: next};
  }
  const day = beijingDay(utils.unixNow());
  const previous = cred.checkin || {};
  if (Number(previous.day) === day && (previous.state === "checked" || previous.state === "already")) {
    return {next: next};
  }
  const realm = normalizeRealm(cred.realm || "cn");
  const cfg = realmConfig(realm);
  const headers = {
    "Authorization": "Bearer " + cred.accessToken,
    "Accept": "application/json",
    "User-Agent": "Qoder",
    "Cosy-ClientType": "10",
    "Cosy-Version": "0.4.8",
  };
  let state = "no_campaign";
  let credits = Number(previous.credits || 0);
  let message = "";
  try {
    const campResp = utils.fetch({
      url: cfg.openapi + "/sash/api/v1/me/campaigns",
      method: "GET",
      headers: headers,
    });
    if (campResp && campResp.status >= 200 && campResp.status < 300) {
      const body = responseBody(campResp);
      const list = Array.isArray(body.campaigns)
        ? body.campaigns
        : (Array.isArray(body.data) ? body.data : (Array.isArray(body) ? body : []));
      let claimedAny = false;
      let alreadyAny = false;
      for (const camp of list) {
        if (!camp || typeof camp !== "object") continue;
        if (String(camp.actionType || "").toUpperCase() === "VIEW_DETAILS") continue;
        const status = String(camp.claimStatus || camp.status || "").toUpperCase();
        const cid = String(camp.campaignId || camp.id || camp.campaign_id || "");
        if (!cid) continue;
        if (status === "CLAIMED") {
          alreadyAny = true;
          continue;
        }
        if (status === "CLAIMABLE") {
          const claimResp = utils.fetch({
            url: cfg.openapi + "/sash/api/v1/me/campaigns/" + encodeURIComponent(cid) + "/claim",
            method: "POST",
            headers: Object.assign({}, headers, {"Content-Type": "application/json"}),
            body: "{}",
          });
          if (claimResp && claimResp.status >= 200 && claimResp.status < 300) {
            claimedAny = true;
          }
        }
      }
      if (claimedAny) {
        state = "checked";
        message = "claimed campaign";
      } else if (alreadyAny) {
        state = "already";
      }
    } else if (realm === "cn") {
      const statusResp = utils.fetch({
        url: cfg.openapi + "/sash/api/v1/me/daily-check-in/status",
        method: "GET",
        headers: headers,
      });
      if (statusResp && statusResp.status >= 200 && statusResp.status < 300) {
        const s = responseBody(statusResp);
        if (s.checked_in) {
          state = "already";
        } else {
          const claimResp = utils.fetch({
            url: cfg.openapi + "/sash/api/v1/me/daily-check-in/claim",
            method: "POST",
            headers: Object.assign({}, headers, {"Content-Type": "application/json"}),
            body: "{}",
          });
          state = (claimResp && claimResp.status >= 200 && claimResp.status < 300) ? "checked" : "failed";
        }
      }
    } else {
      state = "failed";
      message = "HTTP " + String((campResp && campResp.status) || 0);
    }
  } catch (err) {
    state = "failed";
    message = String((err && err.message) || err || "");
  }
  return {
    credential: Object.assign({}, cred, {
      checkin: {
        day: day,
        at: civilDate(day),
        state: state,
        credits: credits,
        message: message.slice(0, 200),
      },
    }),
    next: next,
  };
}

// ---------------------------------------------------------------------------
// Chat conversion
// ---------------------------------------------------------------------------

function resolveModelKey(rawModel) {
  let name = String(rawModel || "").trim();
  if (name.toLowerCase().startsWith("qoder/")) {
    name = name.slice(6).trim();
  }
  const lower = name.toLowerCase();
  if (MODEL_ALIASES[lower]) return MODEL_ALIASES[lower];
  return name || "qmodel_38max";
}

function isDeepSeekModel(modelKey, rawModel) {
  const k = String(modelKey || "").toLowerCase();
  const r = String(rawModel || "").toLowerCase();
  return !!DEEPSEEK_MODEL_KEYS[k] || r.includes("deepseek");
}

function isKimiModel(modelKey, rawModel) {
  for (const cand of [modelKey, rawModel]) {
    const low = String(cand || "").trim().toLowerCase();
    if (!low) continue;
    if (low === "kmodel" || low === "kmodel_latest" || low.startsWith("kimi")) return true;
  }
  return false;
}

function toolIdsOk(messages) {
  for (const msg of messages || []) {
    if (!msg || typeof msg !== "object") continue;
    const role = String(msg.role || "").trim().toLowerCase();
    if (role === "tool") {
      if (!String(msg.tool_call_id || "").trim()) return false;
    } else if (role === "assistant" && Array.isArray(msg.tool_calls) && msg.tool_calls.length) {
      for (const tc of msg.tool_calls) {
        if (!tc || typeof tc !== "object" || !String(tc.id || "").trim()) return false;
      }
    }
  }
  return true;
}

function structuredToolHistoryEnabled(rawModel, modelKey, messages) {
  if (!toolIdsOk(messages)) return false;
  for (const cand of [String(modelKey || ""), String(rawModel || "")]) {
    const low = cand.trim().toLowerCase();
    if (!low) continue;
    if (isKimiModel(cand, "")) return true;
    for (const prefix of STRUCTURED_TOOL_HISTORY_WHITELIST) {
      if (low.startsWith(prefix)) return true;
    }
  }
  return false;
}

function toolSpecNames(tools) {
  const out = [];
  for (const tool of tools || []) {
    if (!tool || typeof tool !== "object") continue;
    const fn = tool.function && typeof tool.function === "object" ? tool.function : tool;
    const name = String(fn.name || "").trim();
    if (name && out.indexOf(name) < 0) out.push(name);
  }
  return out;
}

function normalizeRoles(messages) {
  const out = [];
  for (const msg of messages || []) {
    if (!msg || typeof msg !== "object") continue;
    const role = String(msg.role || "user").trim().toLowerCase();
    if (role === "human") out.push(Object.assign({}, msg, {role: "user"}));
    else if (role === "ai" || role === "model") out.push(Object.assign({}, msg, {role: "assistant"}));
    else out.push(msg);
  }
  return out;
}

function contentParts(content) {
  const parts = [];
  const pushText = (text) => {
    if (typeof text === "string" && text) parts.push({type: "text", text: text});
  };
  if (typeof content === "string") {
    pushText(content);
    return parts;
  }
  if (Array.isArray(content)) {
    for (const p of content) {
      if (typeof p === "string") {
        pushText(p);
        continue;
      }
      if (!p || typeof p !== "object") continue;
      const t = String(p.type || "");
      if (t === "text" || t === "input_text" || t === "output_text") {
        pushText(p.text);
      } else if (t === "image_url" || t === "input_image" || t === "image") {
        let u = p.image_url;
        if (u && typeof u === "object") u = u.url;
        if (!u) u = p.url;
        if (u) parts.push({type: "image_url", image_url: {url: String(u)}});
      }
    }
  }
  return parts;
}

function partsToStringOrArray(parts) {
  if (!parts.length) return "";
  if (parts.every((p) => p.type === "text")) {
    return parts.map((p) => p.text).join("");
  }
  return parts;
}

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
  ["You are Claude Code, Anthropic's official CLI for Claude",
   "You are Claude Code, Anthropic's official CLI tool for Claude"],
  ["You are a coding agent running in the Codex CLI, a terminal-based coding assistant.",
   "You are a coding agent running in the Codex CLI tool, a terminal-based coding assistant."],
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

function flattenMessages(messages, keepReasoning, structured) {
  const systemTexts = [];
  const flat = [];
  for (const msg of messages) {
    const role = String(msg.role || "user");
    const identity = role === "system" || role === "developer" || role === "assistant";
    const parts = contentParts(msg.content).map((p) =>
      p.type === "text" ? {type: "text", text: sanitizeText(p.text, identity)} : p
    );
    if (role === "system" || role === "developer") {
      const txt = parts.filter((p) => p.type === "text").map((p) => p.text).join("");
      if (txt) systemTexts.push(txt);
      continue;
    }
    if (role === "tool") {
      const contentStr = parts.filter((p) => p.type === "text").map((p) => p.text).join("");
      const callId = String(msg.tool_call_id || "").trim();
      if (structured && callId) {
        flat.push({role: "tool", tool_call_id: callId, content: contentStr});
      } else {
        const name = msg.name ? " (" + String(msg.name) + ")" : "";
        flat.push({
          role: "user",
          content: TOOL_RESULT_MARKER + name + "]\n" + contentStr,
        });
      }
      continue;
    }
    if (role === "assistant") {
      const hasCalls = Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0;
      if (hasCalls && structured) {
        const entry = {role: "assistant", content: partsToStringOrArray(parts)};
        entry.tool_calls = msg.tool_calls.map((c) => {
          const fn = (c && c.function) || {};
          let args = fn.arguments;
          if (args && typeof args === "object") args = JSON.stringify(args);
          return {
            id: String((c && c.id) || ("call_" + hex32().slice(0, 24))),
            type: "function",
            function: {name: String(fn.name || ""), arguments: String(args || "{}")},
          };
        });
        if (keepReasoning) {
          entry.reasoning_content = typeof msg.reasoning_content === "string"
            ? sanitizeText(msg.reasoning_content, false)
            : "";
        }
        flat.push(entry);
        continue;
      }
      if (hasCalls && !structured) {
        const calls = msg.tool_calls.map((c) => {
          const fn = (c && c.function) || {};
          let args = fn.arguments;
          if (args && typeof args === "object") args = JSON.stringify(args);
          return {name: String(fn.name || ""), arguments: String(args || "{}")};
        });
        const baseText = parts.filter((p) => p.type === "text").map((p) => p.text).join("");
        const textified = (baseText ? baseText + "\n\n" : "") + LEAK_MARKER + "\n" + JSON.stringify(calls);
        const entry = {role: "assistant", content: textified};
        if (keepReasoning) {
          entry.reasoning_content = typeof msg.reasoning_content === "string"
            ? sanitizeText(msg.reasoning_content, false)
            : "";
        }
        flat.push(entry);
        continue;
      }
      const entry = {role: "assistant", content: partsToStringOrArray(parts)};
      if (keepReasoning) {
        entry.reasoning_content = typeof msg.reasoning_content === "string"
          ? sanitizeText(msg.reasoning_content, false)
          : "";
      }
      flat.push(entry);
      continue;
    }
    flat.push({role: "user", content: partsToStringOrArray(parts)});
  }
  return {systemTexts: systemTexts, flat: flat};
}

export function convertRequest(ctx, request) {
  const rawModel = String(request.model || "");
  const modelKey = resolveModelKey(rawModel);
  const realm = normalizeRealm(ctx && ctx.config && ctx.config.realm, ctx && ctx.baseUrl);
  const cfg = realmConfig(realm);
  const payload = Object.assign({}, request.body || {});
  const messages = normalizeRoles(payload.messages || []);
  const keepReasoning = isDeepSeekModel(modelKey, rawModel);
  const structured = structuredToolHistoryEnabled(rawModel, modelKey, messages);
  const flattened = flattenMessages(messages, keepReasoning, structured);

  const outMessages = [];
  if (flattened.systemTexts.length) {
    outMessages.push({role: "system", content: flattened.systemTexts.join("\n\n")});
  }
  outMessages.push.apply(outMessages, flattened.flat);
  if (!outMessages.length) {
    outMessages.push({role: "user", content: "hi"});
  }

  let lastText = "";
  for (let i = outMessages.length - 1; i >= 0; i--) {
    if (outMessages[i].role === "user" && typeof outMessages[i].content === "string") {
      lastText = outMessages[i].content;
      break;
    }
  }

  const enableThinking = payload.enable_thinking === true || !!payload.reasoning_effort;
  const parameters = {};
  const maxTokens = payload.max_tokens !== undefined ? payload.max_tokens : payload.max_completion_tokens;
  if (maxTokens !== undefined && maxTokens !== null && Number.isFinite(Number(maxTokens)) && Number(maxTokens) > 0) {
    parameters.max_tokens = Math.floor(Number(maxTokens));
  }
  if (enableThinking) {
    parameters.enable_thinking = true;
    if (typeof payload.reasoning_effort === "string" && payload.reasoning_effort) {
      parameters.reasoning_effort = payload.reasoning_effort;
    }
  } else if (!ALWAYS_THINKING_KEYS[modelKey]) {
    parameters.enable_thinking = false;
  }
  if (payload.temperature !== undefined && payload.temperature !== null) parameters.temperature = payload.temperature;
  if (payload.top_p !== undefined && payload.top_p !== null) parameters.top_p = payload.top_p;

  const recordId = utils.uuid();
  const qoderBody = {
    request_id: utils.uuid(),
    request_set_id: recordId,
    chat_record_id: recordId,
    session_id: "qoder-" + utils.uuid(),
    chat_task: "FREE_INPUT",
    is_reply: true,
    is_retry: false,
    source: 1,
    version: "3",
    session_type: "qodercli",
    agent_id: "agent_common",
    task_id: "common",
    code_language: "",
    chat_prompt: "",
    image_urls: null,
    aliyun_user_type: "",
    system: "",
    messages: outMessages,
    tools: Array.isArray(payload.tools) ? payload.tools : [],
    parameters: parameters,
    chat_context: {
      chatPrompt: "",
      imageUrls: null,
      extra: {
        context: [],
        modelConfig: {key: modelKey, is_reasoning: enableThinking},
        originalContent: lastText,
      },
      features: [],
      text: lastText,
    },
    model_config: {key: modelKey, source: "system", is_reasoning: enableThinking},
  };

  const encodedBody = qoderEncode(JSON.stringify(qoderBody));
  const allowed = toolSpecNames(payload.tools);
  const gateways = gatewayCandidates(realm);
  const state = {
    realm: realm,
    gatewayIndex: 0,
    modelKey: modelKey,
    allowed: allowed,
    clientStream: !!request.stream,
    id: "chatcmpl-qoder-" + hex32().slice(0, 24),
    created: utils.unixNow(),
    model: rawModel || modelKey,
    content: "",
    heldContent: "",
    reasoning: "",
    calls: {},
    callOrder: [],
    callIds: {},
    usage: null,
    finish: "",
  };
  if (gateways.length > 1) {
    state.encodedBody = encodedBody;
  }

  return {
    url: gateways[0] + CHAT_PATH,
    method: "POST",
    body: encodedBody,
    contentType: "application/json",
    stream: true,
    headers: {
      "x-model-key": modelKey,
      "x-model-source": "system",
    },
    state: state,
  };
}

function mapQoderError(statusCodeValue, rawText) {
  const text = String(rawText || "");
  if (statusCodeValue === 401 || text.includes("TOKEN_EXPIRE") || text.includes("12153")) {
    return {error: {status: 401, message: text || "Qoder token expired", type: "authentication_error", code: "token_expired"}};
  }
  if (statusCodeValue === 429 || text.includes("isQueued") || text.includes("10605") || text.includes("RESOURCE_LIMIT")) {
    return {error: {status: 429, message: text || "Qoder rate limited", type: "rate_limit_error", code: "rate_limited"}};
  }
  if (statusCodeValue === 430) {
    return {error: {status: 400, message: "Qoder client version too low", type: "invalid_request_error", code: "version_too_low"}};
  }
  if (statusCodeValue === 402 || text.includes('"code":"112"') || text.includes('"code": "112"') || text.includes('"code":"110"') || text.includes('"code": "110"')) {
    return {error: {status: 429, message: text || "Qoder quota exceeded", type: "rate_limit_error", code: "quota_exceeded"}};
  }
  const status = statusCodeValue >= 400 && statusCodeValue <= 599 ? statusCodeValue : 502;
  return {error: {status: status, message: text || ("Qoder upstream error " + String(statusCodeValue)), type: "upstream_error", code: "upstream_error"}};
}

function accumulateNonStream(state, chunk) {
  const choices = Array.isArray(chunk.choices) ? chunk.choices : [];
  for (const ch of choices) {
    const delta = (ch && ch.delta) || {};
    if (typeof delta.content === "string") state.content += delta.content;
    if (typeof delta.reasoning_content === "string") state.reasoning += delta.reasoning_content;
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const idx = Number.isInteger(tc.index) ? tc.index : 0;
        if (!state.calls[idx]) {
          state.calls[idx] = {id: tc.id || ("call_" + hex32().slice(0, 24)), type: "function", function: {name: "", arguments: ""}};
          state.callOrder.push(idx);
        }
        const slot = state.calls[idx];
        if (tc.id) slot.id = tc.id;
        if (tc.function) {
          if (tc.function.name) slot.function.name += tc.function.name;
          if (typeof tc.function.arguments === "string") slot.function.arguments += tc.function.arguments;
        }
      }
    }
    if (ch && ch.finish_reason) state.finish = ch.finish_reason;
  }
  if (chunk.usage) state.usage = chunk.usage;
}

const DSML_BAR_RE = /[|｜]{2}\s*DSML\s*[|｜]{2}/;

function hasDsmlMarker(text) {
  return DSML_BAR_RE.test(String(text || ""));
}

function normalizeDsml(text) {
  return String(text || "").replace(/[｜]{2}/g, "||");
}

function attributeOf(tag, name) {
  const match = new RegExp(name + '\\s*=\\s*"([^"]*)"').exec(tag);
  return match ? match[1] : "";
}

function parseDsmlCalls(text) {
  const value = normalizeDsml(text);
  const calls = [];
  const invokeRe = /<\|\|DSML\|\|\s*invoke\s+([^>]*)>([\s\S]*?)<\/\|\|DSML\|\|\s*invoke>/g;
  let invoke;
  while ((invoke = invokeRe.exec(value)) !== null) {
    const name = attributeOf(invoke[1], "name").trim();
    if (!name) continue;
    const body = invoke[2];
    const args = {};
    const paramRe = /<\|\|DSML\|\|\s*parameter\s+([^>]*)>([\s\S]*?)<\/\|\|DSML\|\|\s*parameter>/g;
    let param;
    while ((param = paramRe.exec(body)) !== null) {
      const key = attributeOf(param[1], "name").trim();
      if (!key) continue;
      const raw = param[2];
      if (attributeOf(param[1], "string") === "true") {
        args[key] = raw;
        continue;
      }
      const trimmed = raw.trim();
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

function stripDsmlTail(text) {
  let current = String(text || "");
  const pattern = /\s*<\/[^>]*DSML[^>]*>\s*$/i;
  for (;;) {
    const next = current.replace(pattern, "");
    if (next === current) return current;
    current = next;
  }
}

function normalizeLeakMarker(text) {
  const leading = String(text || "");
  const body = leading.replace(/^\s+/, "");
  const prefix = leading.slice(0, leading.length - body.length);
  if (body.startsWith(LEAK_MARKER_ALT)) {
    return prefix + LEAK_MARKER + body.slice(LEAK_MARKER_ALT.length);
  }
  return leading;
}

function repairLeakedToolObject(item, allowed) {
  if (!item || typeof item !== "object" || Array.isArray(item)) return null;
  const name = String(item.name || item.tool || item.tool_name || "").trim();
  let args = item.arguments;
  if (args === undefined) {
    const copy = Object.assign({}, item);
    delete copy.description;
    args = copy;
  }
  if (args && typeof args === "object") args = JSON.stringify(args);
  if (typeof args !== "string" || !args.trim()) return null;
  try {
    JSON.parse(args);
  } catch {
    return null;
  }
  const toolName = name || "run_command";
  if (allowed && allowed.length && allowed.indexOf(toolName) < 0) return null;
  return {
    id: "call_" + hex32().slice(0, 24),
    type: "function",
    function: {name: toolName, arguments: args},
  };
}

function restoreLeakedToolCalls(text, allowed) {
  const original = String(text || "").trim();
  if (!original) return {calls: [], prefix: original};

  if (hasDsmlMarker(original)) {
    const dsmlCalls = parseDsmlCalls(original);
    if (dsmlCalls.length) {
      const before = original.search(/<\s*[|｜]{2}\s*DSML\s*[|｜]{2}/);
      const prefix = before > 0 ? original.slice(0, before).replace(/\s+$/, "") : "";
      return {calls: dsmlCalls, prefix: prefix};
    }
  }

  let value = original.replace(/\s*<\/?[A-Za-z][^>]*>\s*$/g, "").replace(/\s+$/, "");
  const marked =
    hasDsmlMarker(value) ||
    value.indexOf(LEAK_MARKER) >= 0 ||
    value.indexOf(LEAK_MARKER_ALT) >= 0 ||
    (value.indexOf(TOOL_BEGIN) >= 0 && value.indexOf(TOOL_END) > value.indexOf(TOOL_BEGIN)) ||
    (value.startsWith(JSON_FENCE) && value.endsWith(JSON_FENCE));

  value = normalizeLeakMarker(value);
  value = stripDsmlTail(value);
  if (value.startsWith(JSON_FENCE) && value.endsWith(JSON_FENCE) && value.length > 6) {
    value = value.slice(3, -3).replace(/^json/i, "").trim();
  }
  const markerAt = value.lastIndexOf(LEAK_MARKER);
  if (markerAt >= 0) value = value.slice(markerAt + LEAK_MARKER.length).replace(/^\s+/, "");
  while (value.startsWith(LEAK_MARKER_ALT)) {
    value = value.slice(LEAK_MARKER_ALT.length).replace(/^\s+/, "");
  }
  value = stripDsmlTail(value);
  if (value.startsWith(TOOL_BEGIN)) {
    const end = value.indexOf(TOOL_END);
    if (end > 0) value = value.slice(TOOL_BEGIN.length, end).trim();
  }
  if (value.endsWith(JSON_FENCE) && value.length > JSON_FENCE.length) {
    value = stripDsmlTail(value.slice(0, -JSON_FENCE.length).replace(/\s+$/, ""));
  }
  value = value.trim();
  if (value.startsWith("<") && value.endsWith(">")) value = value.slice(1, -1).trim();

  if (!marked && (!allowed || !allowed.length)) return {calls: [], prefix: original};
  if (!value.startsWith("[") && !value.startsWith("{")) return {calls: [], prefix: original};

  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch {
    return {calls: [], prefix: original};
  }
  const items = Array.isArray(parsed) ? parsed : [parsed];
  const calls = [];
  for (const item of items) {
    const call = repairLeakedToolObject(item, marked ? null : allowed);
    if (!call) return {calls: [], prefix: original};
    calls.push(call);
  }
  return {calls: calls, prefix: ""};
}

function makeChunk(state, delta, finishReason, usage) {
  const payload = {
    id: state.id,
    object: "chat.completion.chunk",
    created: state.created,
    model: state.model,
    choices: [],
  };
  if (delta) {
    payload.choices = [{index: 0, delta: delta, finish_reason: finishReason || null}];
  }
  if (usage) payload.usage = usage;
  return payload;
}

function releaseHeld(state, events) {
  if (!state.heldContent) {
    return state.callOrder && state.callOrder.length ? "tool_calls" : (state.finish || "stop");
  }
  const allowed = state.allowed && state.allowed.length ? state.allowed : null;
  const restored = restoreLeakedToolCalls(state.heldContent, allowed);
  state.heldContent = "";
  if (!restored.calls.length) {
    events.push({data: makeChunk(state, {content: restored.prefix}, null, null)});
    return state.callOrder && state.callOrder.length ? "tool_calls" : (state.finish || "stop");
  }
  if (restored.prefix) {
    events.push({data: makeChunk(state, {content: restored.prefix}, null, null)});
  }
  for (let i = 0; i < restored.calls.length; i += 1) {
    const call = restored.calls[i];
    events.push({data: makeChunk(state, {tool_calls: [{
      index: i, id: call.id, type: "function", function: call.function,
    }]}, null, null)});
  }
  return "tool_calls";
}

function finishNonStream(state) {
  if (!state.calls) state.calls = {};
  if (!state.callOrder) state.callOrder = [];
  let content = state.content || "";
  if (!state.callOrder.length && content) {
    const allowed = state.allowed && state.allowed.length ? state.allowed : null;
    const restored = restoreLeakedToolCalls(content, allowed);
    if (restored.calls.length) {
      content = restored.prefix;
      for (let i = 0; i < restored.calls.length; i += 1) {
        state.calls[i] = restored.calls[i];
        state.callOrder.push(i);
      }
    }
  }
  const message = {role: "assistant", content: content || null};
  if (state.reasoning) message.reasoning_content = state.reasoning;
  if (state.callOrder.length) {
    message.tool_calls = state.callOrder.map((idx) => state.calls[idx]);
  }
  const resp = {
    id: state.id,
    object: "chat.completion",
    created: state.created,
    model: state.model,
    choices: [{
      index: 0,
      message: message,
      finish_reason: state.callOrder.length ? "tool_calls" : (state.finish || "stop"),
    }],
  };
  if (state.usage) resp.usage = state.usage;
  return resp;
}

export function convertStreamEvent(ctx, input) {
  const state = (ctx && ctx.state) || {};
  if (input && input.done) {
    if (state.finished) return {};
    const next = Object.assign({}, state, {finished: true});
    if (!next.clientStream) {
      return {body: finishNonStream(next), state: next};
    }
    const events = [];
    if (next.heldContent) {
      const finishReason = releaseHeld(next, events);
      events.push({data: makeChunk(next, {}, finishReason, next.usage)});
      return {events: events, state: next};
    }
    return {};
  }
  if (input && input.event === "finish") {
    return {};
  }
  const rawData = String((input && input.data) || "").trim();
  if (!rawData) return {};
  if (rawData === "[DONE]") {
    const next = Object.assign({}, state, {finished: true});
    if (!next.clientStream) {
      return {body: finishNonStream(next), state: next};
    }
    const events = [];
    if (next.heldContent) {
      const finishReason = releaseHeld(next, events);
      events.push({data: makeChunk(next, {}, finishReason, next.usage)});
    }
    events.push({data: "[DONE]"});
    return {events: events, state: next};
  }
  let outer = null;
  try {
    outer = JSON.parse(rawData);
  } catch {
    return {};
  }
  if (outer && typeof outer === "object" && outer.statusCodeValue !== undefined && Number(outer.statusCodeValue) !== 200) {
    const errText = typeof outer.body === "string" ? outer.body : JSON.stringify(outer.body || outer);
    return mapQoderError(Number(outer.statusCodeValue), errText);
  }
  const innerRaw = (outer && typeof outer === "object" && typeof outer.body === "string") ? outer.body.trim() : rawData;
  if (innerRaw === "[DONE]") {
    const next = Object.assign({}, state, {finished: true});
    if (!next.clientStream) {
      return {body: finishNonStream(next), state: next};
    }
    const events = [];
    if (next.heldContent) {
      const finishReason = releaseHeld(next, events);
      events.push({data: makeChunk(next, {}, finishReason, next.usage)});
    }
    events.push({data: "[DONE]"});
    return {events: events, state: next};
  }
  let chunk = null;
  try {
    chunk = JSON.parse(innerRaw);
  } catch {
    return {};
  }
  if (chunk && chunk.error) {
    const errMsg = typeof chunk.error === "object" ? String(chunk.error.message || JSON.stringify(chunk.error)) : String(chunk.error);
    return mapQoderError(Number(chunk.error.code || 502), errMsg);
  }
  const next = Object.assign({}, state, {callIds: Object.assign({}, state.callIds || {})});
  if (Array.isArray(chunk.choices)) {
    for (const ch of chunk.choices) {
      const delta = ch && ch.delta;
      if (delta && Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const idx = Number.isInteger(tc.index) ? tc.index : 0;
          if (tc.id) {
            next.callIds[idx] = tc.id;
          } else if (next.callIds[idx]) {
            tc.id = next.callIds[idx];
          } else {
            const generated = "call_" + hex32().slice(0, 24);
            next.callIds[idx] = generated;
            tc.id = generated;
          }
        }
      }
    }
  }
  if (!next.clientStream) {
    accumulateNonStream(next, chunk);
    return {state: next};
  }
  const outEvents = [];
  if (chunk.usage) next.usage = chunk.usage;
  if (Array.isArray(chunk.choices) && chunk.choices.length) {
    const ch = chunk.choices[0];
    const delta = ch && ch.delta;
    if (ch && ch.finish_reason) next.finish = ch.finish_reason;
    if (delta && typeof delta.content === "string" && delta.content && !delta.tool_calls) {
      const hasCalls = next.callOrder && next.callOrder.length > 0;
      const shouldHold = !hasCalls && (
        Boolean(next.heldContent) ||
        delta.content.indexOf("DSML") >= 0 ||
        delta.content.indexOf("请求调用工具") >= 0 ||
        delta.content.indexOf(TOOL_BEGIN) >= 0 ||
        (next.allowed && next.allowed.length > 0)
      );
      if (shouldHold) {
        next.heldContent = (next.heldContent || "") + delta.content;
        next.content = (next.content || "") + delta.content;
        const stripped = Object.assign({}, delta);
        delete stripped.content;
        if (Object.keys(stripped).length || ch.finish_reason) {
          if (ch.finish_reason && next.heldContent) {
            const fr = releaseHeld(next, outEvents);
            outEvents.push({data: makeChunk(next, stripped, fr, chunk.usage || null)});
          } else if (Object.keys(stripped).length) {
            outEvents.push({data: makeChunk(next, stripped, ch.finish_reason || null, chunk.usage || null)});
          }
        }
        return outEvents.length ? {events: outEvents, state: next} : {state: next};
      }
    }
    if (delta && Array.isArray(delta.tool_calls) && delta.tool_calls.length) {
      const order = Array.isArray(next.callOrder) ? next.callOrder.slice() : [];
      for (const tc of delta.tool_calls) {
        const idx = Number.isInteger(tc.index) ? tc.index : 0;
        if (order.indexOf(idx) < 0) order.push(idx);
      }
      next.callOrder = order;
    }
    if (ch && ch.finish_reason && next.heldContent) {
      const fr = releaseHeld(next, outEvents);
      outEvents.push({data: makeChunk(next, delta || {}, fr, chunk.usage || null)});
      return {events: outEvents, state: next};
    }
  }
  return {events: [{data: chunk}], state: next};
}

function nextGatewayStep(ctx, response, isModels) {
  const state = (ctx && ctx.state) || {};
  const status = Number((response && response.status) || 0);
  if (!RETRYABLE_GATEWAY_STATUSES[status]) return null;
  const realm = normalizeRealm(state.realm || (ctx && ctx.config && ctx.config.realm), ctx && ctx.baseUrl);
  const candidates = gatewayCandidates(realm);
  const currentIdx = Number.isInteger(state.gatewayIndex) ? state.gatewayIndex : 0;
  const nextIdx = currentIdx + 1;
  if (nextIdx >= candidates.length) return null;
  const nextHost = candidates[nextIdx];
  const nextState = Object.assign({}, state, {gatewayIndex: nextIdx});
  if (isModels) {
    return {
      next: {
        method: "GET",
        url: nextHost + MODEL_LIST_PATH,
      },
      state: nextState,
    };
  }
  if (!state.encodedBody) return null;
  return {
    next: {
      method: "POST",
      url: nextHost + CHAT_PATH,
      body: state.encodedBody,
      contentType: "application/json",
      stream: true,
      headers: {
        "x-model-key": String(state.modelKey || ""),
        "x-model-source": "system",
      },
    },
    state: nextState,
  };
}

export function convertResponse(ctx, response) {
  if (String((ctx && ctx.path) || "") === "/v1/models") {
    if (!response || response.status < 200 || response.status >= 300) {
      const retry = nextGatewayStep(ctx, response, true);
      if (retry) return retry;
      return {error: {status: (response && response.status) || 502, message: "Qoder model list failed: HTTP " + String((response && response.status) || 0), type: "upstream_error"}};
    }
    const body = responseBody(response);
    const dataNode = (body && body.data && typeof body.data === "object") ? body.data : body;
    const chatList = Array.isArray(dataNode && dataNode.chat) ? dataNode.chat : (Array.isArray(dataNode) ? dataNode : []);
    const seen = new Set();
    const models = [];
    const now = utils.unixNow();
    for (const item of chatList) {
      if (!item || typeof item !== "object") continue;
      const key = String(item.key || item.name || "").trim();
      const displayName = String(item.display_name || key).trim();
      const id = displayName || key;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      models.push({id: id, object: "model", created: now, owned_by: "qoder"});
    }
    if (!models.length) {
      return {error: {status: 502, message: "Qoder returned no models", type: "upstream_error"}};
    }
    return {body: {object: "list", data: models}, contentType: "application/json"};
  }
  if (response && response.status >= 400) {
    const retry = nextGatewayStep(ctx, response, false);
    if (retry) return retry;
    return mapQoderError(response.status, typeof response.body === "string" ? response.body : JSON.stringify(response.body || {}));
  }
  return {body: responseBody(response), contentType: "application/json"};
}
