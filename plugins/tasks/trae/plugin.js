
// Trae (China) provider plugin.
//
// A type-61 channel bound to this plugin serves OpenAI chat completions against
// the Trae SOLO channel. Tools travel natively: the request carries `tools`
// (parameters stringified), history keeps `function_call`, and responses stream
// tool_calls fragments accumulated by index. Marker text is only a fallback for
// a model that echoes a call as content; history never contains it, because a
// model that sees the marker in its own history learns to print it.
// Reference: D:/zyq/model-hub/hub/engines/trae.

export const meta = {
  apiVersion: 1,
  key: "trae",
  name: {en: "Trae", zh: "Trae"},
  version: "1.1.0",
  author: {name: "New API"},
  baseUrl: "https://trae-api-cn.mchost.guru",
  allowedHosts: [
    "www.trae.cn",
    "api.trae.cn",
    "api.trae.com.cn",
    "trae-api-cn.mchost.guru",
    "www.trae.ai",
    "api.trae.ai",
    "api-sg-central.trae.ai",
    "api-us-east.trae.ai",
    "grow-normal.trae.ai",
    "growsg-normal.trae.ai",
    "grow-normal.traeapi.us",
    "ug-normal.trae.ai",
    "ug-normal.us.trae.ai",
    "core-normal.trae.ai",
    "coresg-normal.trae.ai",
    "core-normal.traeapi.us",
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
    {incoming_path: "/v1/chat/completions", upstream_path: "/api/agent/v3/llm_utils_chat", converter: "plugin"},
    {incoming_path: "/v1/models", upstream_path: "/api/ide/v1/get_detail_param", converter: "plugin"},
  ],
};

const CLIENT_ID = "ono9krqynydwx5";
const CLIENT_SECRET = "-";
const APP_VERSION_CN = "3.3.100";
const APP_VERSION_INTL = "3.5.51";
const AUTH_URL_CN = "https://www.trae.cn/authorization";
const AUTH_URL_INTL = "https://www.trae.ai/authorization";
const EXCHANGE_PATH = "/trae/api/v3/oauth/ExchangeToken";
const REFRESH_PATH = "/cloudide/api/v3/trae/oauth/ExchangeToken";
const REFRESH_URL_CN = "https://api.trae.com.cn" + REFRESH_PATH;
const REFRESH_URLS_INTL = [
  "https://grow-normal.trae.ai" + REFRESH_PATH,
  "https://grow-normal.traeapi.us" + REFRESH_PATH,
];
const USER_INFO_URL_CN = "https://api.trae.com.cn/cloudide/api/v3/trae/GetUserInfo";
const USER_INFO_URL_INTL = "https://grow-normal.trae.ai/cloudide/api/v3/trae/GetUserInfo";
// The SOLO channel carries the current model generation (config_name list from
// get_detail_param); legacy CN IDE models and INTL use /api/ide/v1/llm_raw_chat.
const CHAT_PATH = "/api/agent/v3/llm_utils_chat";
const IDE_CHAT_PATH = "/api/ide/v1/llm_raw_chat";
const INTL_CHAT_URL = "https://core-normal.trae.ai/api/agent/v3/llm_utils_chat";
const MODEL_LIST_PATH = "/api/ide/v1/get_detail_param";
const INTL_MODEL_LIST_URL = "https://core-normal.trae.ai/api/remote/v1/models?functions=chat_v3,builder_v3,builder";
const STATIC_INTL_MODELS = [
  "gemini-2.5-pro-latest",
  "aws_claude_4.7_opus",
  "aws_claude_4.6_sonnet",
  "gemini_2.5_flash_premium",
  "gemini_3_flash",
  "gemini_3.1_pro",
  "gpt-5.5",
  "gpt-6-astra",
  "grok-4",
  "kimi-k2",
];
// The upstream gates model availability by client version: 0.1.52 exposes the
// full config list, older builds answer 4001 for models they do not know.
const IDE_VERSION = "0.1.52";
const IDE_VERSION_INTL = "3.6.2";
const IDE_VERSION_CODE = "20260811";
const IDE_FUNCTION = "solo_work_lite";
const SOLO_AGENT_REMOTE_FUNCTION = "solo_agent_remote";
const SOLO_AGENT_ONLY = {
  "doubao-seed-code": "Doubao-Seed-Code",
  "seed-code": "Doubao-Seed-Code",
  "qwen3.8-flash": "qwen3.8-flash",
  "deepseek-v4.1-flash-1214": "deepseek-v4.1-flash-1214",
};
const SOLO_NO_CONFIG_NAME = {"deepseek-v4.1-flash-1214": true};
const CN_IDE_MODELS = {
  "deepseek-v3": true,
  "deepseek-v3-0324": true,
  "doubao_1_5_thinking_pro": true,
  "seed_m8": true,
};
const MAX_SOLO_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_SOLO_TOTAL_IMAGE_BYTES = 10 * 1024 * 1024;

const PLATFORM = "windows";
const DEVICE_BRAND = "PC";
const HOST_ALLOWLIST_CN = ["api.trae.cn", "api.trae.com.cn"];
const HOST_ALLOWLIST_INTL = [
  "api.trae.ai",
  "api-sg-central.trae.ai",
  "api-us-east.trae.ai",
  "grow-normal.trae.ai",
  "growsg-normal.trae.ai",
  "grow-normal.traeapi.us",
  "ug-normal.trae.ai",
  "ug-normal.us.trae.ai",
];
const DEFAULT_HOST_CN = "https://api.trae.cn";
const DEFAULT_HOST_INTL = "https://grow-normal.trae.ai";

const TOOL_BEGIN = "<|FunctionCallBegin|>";
const TOOL_END = "<|FunctionCallEnd|>";
const TOOL_BUFFER_LIMIT = 256 * 1024;
const LEAK_MARKER = "[assistant 请求调用工具]";
const LEAK_MARKER_ALT = "<assistant 请求调用工具>";
const JSON_FENCE = "```";

const ERROR_STATUS = {
  1001: 401, 1005: 403, 4001: 400, 4023: 400, 4008: 429, 4011: 429, 4015: 403, 4019: 403, 3003: 502,
};

function hex32() {
  return utils.uuid().replace(/-/g, "");
}

function numericId(length) {
  // A digit string from the uuid's hex digits: no reliance on Math.random.
  const digits = hex32().split("").map((char) => String(parseInt(char, 16) % 10));
  digits[0] = String(1 + (parseInt(digits[0], 10) % 9));
  return digits.join("").slice(0, length);
}

function baseURL(ctx) {
  return String((ctx && ctx.baseUrl) || "").replace(/\/+$/, "");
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

function resultObject(body) {
  const result = body && body.Result;
  return result && typeof result === "object" ? result : body || {};
}

function failure(body) {
  if (!body || typeof body !== "object") return true;
  if (body.Error || body.error) return true;
  const metadata = body.ResponseMetadata;
  if (metadata && typeof metadata === "object" && metadata.Error) return true;
  const code = body.Code !== undefined ? body.Code : body.code;
  return code !== undefined && code !== null && code !== "" && Number(code) !== 0;
}

function normalizeRealm(raw, host) {
  const value = String(raw || "").trim().toLowerCase();
  if (value === "intl" || value === "global" || value === "us" || value === "sg") return "intl";
  if (value === "cn") return "cn";
  const hostText = String(host || "").toLowerCase();
  if (hostText && (hostText.includes("trae.ai") || hostText.includes("traeapi.us"))) return "intl";
  return "cn";
}

function isEnterpriseAccount(value) {
  if (!value || typeof value !== "object") return false;
  const nodes = [value];
  for (const key of ["account", "profile", "extra", "UserInfo", "userInfo"]) {
    if (value[key] && typeof value[key] === "object") nodes.push(value[key]);
  }
  for (const key of ["Data", "data", "Result", "result"]) {
    const wrapper = value[key];
    if (!wrapper || typeof wrapper !== "object") continue;
    nodes.push(wrapper);
    if (wrapper.TenantInfoBase && typeof wrapper.TenantInfoBase === "object" && Object.keys(wrapper.TenantInfoBase).length > 0) {
      return true;
    }
    for (const inner of ["UserInfo", "userInfo", "account", "profile"]) {
      if (wrapper[inner] && typeof wrapper[inner] === "object") nodes.push(wrapper[inner]);
    }
  }
  for (const node of nodes) {
    const r = String(node.realm || "").trim().toLowerCase();
    if (r === "enterprise" || r === "saas") return true;
    for (const k of ["scope", "Scope", "loginScope"]) {
      if (String(node[k] || "").trim().toLowerCase() === "saas") return true;
    }
    if (node.saasBootConfig && typeof node.saasBootConfig === "object" && Object.keys(node.saasBootConfig).length > 0) {
      return true;
    }
  }
  return false;
}

function apiOrigin(raw, realm) {
  const targetRealm = normalizeRealm(realm, raw);
  const fallback = targetRealm === "intl" ? DEFAULT_HOST_INTL : DEFAULT_HOST_CN;
  const allowlist = targetRealm === "intl" ? HOST_ALLOWLIST_INTL : HOST_ALLOWLIST_CN;
  let text = String(raw || "").trim();
  if (!text) return fallback;
  if (!/^https?:\/\//i.test(text)) text = "https://" + text;
  const match = text.match(/^(https?):\/\/([^\/?#]+)/i);
  if (!match || match[1].toLowerCase() !== "https") {
    throw new Error("Trae returned an unusable token host");
  }
  const hostname = match[2].toLowerCase();
  if (allowlist.indexOf(hostname) < 0) {
    throw new Error("Trae returned a token host this plugin does not call");
  }
  return "https://" + hostname;
}

function msToSeconds(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return number > 1e11 ? Math.floor(number / 1000) : Math.floor(number);
}

function chatHeaders(token, uid, deviceId, machineId, realm) {
  const isIntl = normalizeRealm(realm) === "intl";
  const ideVersion = isIntl ? IDE_VERSION_INTL : IDE_VERSION;
  return {
    "X-App-Id": "6eefa01c-1036-4c7e-9ca5-d891f63bfcd8",
    "X-App-Version": "default",
    "x-plugin-channel": "icube-ai",
    "x-ide-token": token,
    "X-Ide-Token": token,
    "X-Cloudide-Token": token,
    "Authorization": "Cloud-IDE-JWT " + token,
    "X-Uid": String(uid || ""),
    "Accept": "application/json",
    "User-Agent": "Trae/" + ideVersion,
    "X-Ide-Version": ideVersion,
    "X-Ide-Version-Code": IDE_VERSION_CODE,
    "X-App-Version-Code": IDE_VERSION_CODE,
    "X-Ide-Version-Type": "stable",
    "Request-Traffic-Type": "prod",
    "X-Device-Cpu": "Intel",
    "X-Device-Id": String(deviceId || numericId(19)),
    "X-Machine-Id": String(machineId || hex32()),
    "X-Device-Brand": encodeURIComponent(DEVICE_BRAND),
    "X-Device-Type": PLATFORM,
    "X-Os-Version": encodeURIComponent(PLATFORM),
  };
}

function safeLabel(text, fallback) {
  const cleaned = String(text || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  const label = cleaned || String(fallback || "");
  return label.slice(0, 128);
}

function credentialDone(uid, token, refreshToken, expiredAt, refreshExpiredAt, host, device, realm) {
  const resolvedRealm = normalizeRealm(realm, host);
  return {
    type: "done",
    credential: {
      realm: resolvedRealm,
      uid: String(uid),
      token: String(token),
      refresh_token: String(refreshToken || ""),
      expired_at: Number(expiredAt || 0),
      refresh_expired_at: Number(refreshExpiredAt || 0),
      host: host,
      device_id: String(device.deviceId),
      machine_id: String(device.machineId),
      privateKeyPEM: String(device.privateKeyPEM || ""),
    },
    headers: chatHeaders(token, uid, device.deviceId, device.machineId, resolvedRealm),
    expiresAt: Number(expiredAt || 0),
    accountId: String(uid),
    label: safeLabel("", uid),
  };
}

function userInfo(token, realm) {
  const isIntl = normalizeRealm(realm) === "intl";
  const url = isIntl ? USER_INFO_URL_INTL : USER_INFO_URL_CN;
  const appVersion = isIntl ? APP_VERSION_INTL : APP_VERSION_CN;
  const response = utils.fetch({
    url: url,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-cloudide-token": token,
      "X-Cloudide-Token": token,
      "Authorization": "Cloud-IDE-JWT " + token,
    },
    body: JSON.stringify({ReqSource: "IDE", IDEVersion: appVersion}),
  });
  if (!response || response.status < 200 || response.status >= 300) {
    return {uid: "", name: "", enterprise: false};
  }
  const body = responseBody(response);
  if (isEnterpriseAccount(body)) {
    return {uid: "", name: "", enterprise: true};
  }
  const data = resultObject(body);
  return {
    uid: String(data.UserID || data.userId || data.user_id || ""),
    name: String(data.ScreenName || data.screenName || ""),
    enterprise: false,
  };
}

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

// pastedCredential accepts this plugin's own credential shape and the account
// rows the Trae gateway exports: uid / token / refresh_token / host, with the
// device identity under extra.
function pastedCredential(raw, fallbackRealm) {
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("The pasted credential is not JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("The pasted credential is not an object");
  }
  if (isEnterpriseAccount(parsed)) {
    throw new Error("Trae enterprise/SaaS accounts are not supported");
  }
  const layers = [parsed, parsed.extra, parsed.account, parsed.profile, parsed.auth].filter(
    (layer) => layer && typeof layer === "object" && !Array.isArray(layer)
  );
  const token = String(pickMember(layers, ["token", "accessToken", "access_token"]) || "").trim();
  const uid = String(pickMember(layers, ["uid", "userId", "user_id"]) || "").trim();
  if (!token || !uid) {
    throw new Error("The pasted credential needs a token and a uid");
  }
  const device = {
    deviceId: String(pickMember(layers, ["device_id", "deviceId"]) || numericId(19)),
    machineId: String(pickMember(layers, ["machine_id", "machineId"]) || hex32()),
    privateKeyPEM: String(pickMember(layers, ["privateKeyPEM", "devicePrivateKeyPEM", "private_key_pem"]) || ""),
  };
  const rawHost = String(pickMember(layers, ["host"]) || "");
  const realm = normalizeRealm(pickMember(layers, ["realm"]) || fallbackRealm, rawHost);
  const host = rawHost || (realm === "intl" ? DEFAULT_HOST_INTL : DEFAULT_HOST_CN);
  return credentialDone(
    uid,
    token,
    pickMember(layers, ["refresh_token", "refreshToken"]),
    pickMember(layers, ["expired_at", "expiredAt", "tokenExpireAt"]),
    pickMember(layers, ["refresh_expired_at", "refreshExpiredAt"]),
    host,
    device,
    realm
  );
}

export function login(ctx, input) {
  if (input && input.fields) {
    const realm = normalizeRealm(input.fields.realm || "cn");
    const pasted = String(input.fields.credential || "").trim();
    if (pasted) return pastedCredential(pasted, realm);
    const appVersion = realm === "intl" ? APP_VERSION_INTL : APP_VERSION_CN;
    const authUrl = realm === "intl" ? AUTH_URL_INTL : AUTH_URL_CN;
    const key = utils.generateP256();
    const device = {
      deviceId: numericId(16),
      machineId: hex32(),
      privateKeyPEM: key.privateKeyPEM,
      publicKeyPEM: key.publicKeyPEM,
    };
    const params = [
      ["client_id", CLIENT_ID],
      ["login_version", "1"],
      ["auth_from", "trae"],
      ["login_channel", "native_ide"],
      ["plugin_version", "2.3.83560"],
      ["auth_type", "local"],
      ["hide_saas_login", "true"],
      ["redirect", "0"],
      ["login_trace_id", ctx.login.state],
      ["auth_callback_url", ctx.login.redirectUri],
      ["machine_id", device.machineId],
      ["device_id", device.deviceId],
      ["x_device_id", device.deviceId],
      ["x_machine_id", device.machineId],
      ["x_device_type", PLATFORM],
      ["x_device_brand", DEVICE_BRAND],
      ["x_os_version", PLATFORM],
      ["x_env", ""],
      ["x_app_version", appVersion],
      ["x_app_type", "stable"],
      ["code_challenge", ctx.login.codeChallenge],
      ["code_challenge_method", "S256"],
      ["channel_name", "common"],
    ];
    const query = params.map((pair) => encodeURIComponent(pair[0]) + "=" + encodeURIComponent(pair[1])).join("&");
    return {
      type: "redirect",
      url: authUrl + "?" + query,
      session: {
        realm: realm,
        deviceId: device.deviceId,
        machineId: device.machineId,
        privateKeyPEM: device.privateKeyPEM,
        publicKeyPEM: device.publicKeyPEM,
      },
    };
  }
  if (input && input.callback) {
    const session = (ctx && ctx.login && ctx.login.session) || {};
    const callback = input.callback;
    if (callback.error || (callback.error_code && callback.error_code !== "0")) {
      throw new Error("Trae authorization was declined");
    }
    const callbackRealm = callback.host ? normalizeRealm("", callback.host) : "";
    const realm = callbackRealm && String(callback.host).toLowerCase().includes("trae")
      ? callbackRealm
      : normalizeRealm(session.realm, callback.host);
    const appVersion = realm === "intl" ? APP_VERSION_INTL : APP_VERSION_CN;
    const host = apiOrigin(callback.host, realm);
    let nickname = "";
    if (callback.userInfo) {
      try {
        const info = JSON.parse(callback.userInfo);
        if (isEnterpriseAccount(info)) {
          throw new Error("Trae enterprise/SaaS accounts are not supported");
        }
        nickname = String(info.ScreenName || info.screenName || info.UserName || "");
      } catch (err) {
        if (String(err && err.message || "").includes("enterprise")) throw err;
        nickname = "";
      }
    }
    const device = {
      deviceId: String(session.deviceId || numericId(19)),
      machineId: String(session.machineId || hex32()),
      privateKeyPEM: String(session.privateKeyPEM || ""),
      publicKeyPEM: String(session.publicKeyPEM || ""),
    };
    let token = String(callback.accessToken || callback.access_token || "");
    let refreshToken = String(callback.refreshToken || callback.refresh_token || "");
    let uid = "";
    let expiredAt = 0;
    let refreshExpiredAt = 0;
    if (!token) {
      if (!callback.authCodeInfo) {
        throw new Error("Trae returned no authorization code");
      }
      let code = "";
      try {
        const info = JSON.parse(callback.authCodeInfo);
        code = String(info.AuthCode || info.authCode || info.code || "");
      } catch {
        throw new Error("Trae returned an unreadable authorization code");
      }
      if (!code) {
        throw new Error("Trae returned an empty authorization code");
      }
      const exchangePaths = realm === "intl"
        ? [REFRESH_PATH, EXCHANGE_PATH]
        : [EXCHANGE_PATH, REFRESH_PATH];
      const exchangeBody = JSON.stringify({
        ClientID: CLIENT_ID,
        AuthCode: code,
        CodeVerifier: ctx.login.codeVerifier,
        IDEVersion: appVersion,
        DeviceInfo: {
          DeviceID: device.deviceId,
          MachineID: device.machineId,
          PlatformCode: "IDE_PC",
          DeviceType: "PC",
          ClientVersion: appVersion,
          DeviceName: "",
          DeviceModel: "",
          DeviceCPU: "",
          OSInfo: PLATFORM,
          OSVersion: PLATFORM,
          DeviceBrand: DEVICE_BRAND,
          DevicePublicKey: device.publicKeyPEM,
          AppType: "stable",
          ChannelName: "common",
        },
      });
      let exchanged = null;
      for (const path of exchangePaths) {
        exchanged = utils.fetch({
          url: host + path,
          method: "POST",
          headers: {"Content-Type": "application/json", "x-cloudide-token": ""},
          body: exchangeBody,
        });
        if (!exchanged || exchanged.status !== 404) break;
      }
      if (!exchanged || exchanged.status < 200 || exchanged.status >= 300) {
        throw new Error("Trae token exchange failed: HTTP " + String(exchanged && exchanged.status));
      }
      const body = responseBody(exchanged);
      if (isEnterpriseAccount(body)) {
        throw new Error("Trae enterprise/SaaS accounts are not supported");
      }
      if (failure(body)) {
        throw new Error("Trae token exchange was rejected");
      }
      const result = resultObject(body);
      token = String(result.Token || result.token || result.AccessToken || result.accessToken || "");
      refreshToken = String(result.RefreshToken || result.refreshToken || "");
      uid = String(result.UserID || result.userId || result.uid || "");
      nickname = nickname || String(result.ScreenName || result.screenName || "");
      expiredAt = msToSeconds(result.TokenExpireAt || result.tokenExpireAt);
      refreshExpiredAt = msToSeconds(result.RefreshExpireAt || result.refreshExpireAt);
    }
    if (!token) {
      throw new Error("Trae returned no access token");
    }
    if (!uid) {
      const info = userInfo(token, realm);
      if (info.enterprise) {
        throw new Error("Trae enterprise/SaaS accounts are not supported");
      }
      uid = info.uid;
      nickname = nickname || info.name;
    }
    if (!uid) {
      throw new Error("Trae returned no account id");
    }
    const done = credentialDone(uid, token, refreshToken, expiredAt, refreshExpiredAt, host, device, realm);
    if (nickname) done.label = safeLabel(nickname, uid);
    return done;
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
        label: {en: "Credential JSON", zh: "凭据 JSON"},
        type: "textarea",
        required: false,
        placeholder: {en: "Leave empty to sign in through the browser", zh: "留空则打开浏览器登录"},
        description: {
          en: "Paste an existing Trae credential, or leave it empty to get a login link.",
          zh: "粘贴已有的 Trae 凭据；留空则生成一个登录链接。",
        },
      },
    ],
  };
}

export function refresh(ctx) {
  const credential = (ctx && ctx.credential) || {};
  if (isEnterpriseAccount(credential)) {
    return {relogin: true};
  }
  const realm = normalizeRealm(credential.realm, credential.host);
  const refreshToken = String(credential.refresh_token || credential.refreshToken || "");
  const uid = String(credential.uid || "");
  if (!refreshToken || !uid) {
    return {relogin: true};
  }
  const payload = {
    ClientID: CLIENT_ID,
    RefreshToken: refreshToken,
    ClientSecret: CLIENT_SECRET,
    UserID: uid,
  };
  const privatePEM = String(credential.privateKeyPEM || credential.devicePrivateKeyPEM || "");
  if (realm === "intl" && privatePEM) {
    const stampMs = utils.unixNow() * 1000;
    const nonce = hex32();
    const message = ["POST", REFRESH_PATH, CLIENT_ID, refreshToken, String(stampMs), nonce].join(" ");
    payload.DeviceInfo = {
      DeviceId: String(credential.device_id || numericId(19)),
      MachineId: String(credential.machine_id || hex32()),
      DeviceType: PLATFORM,
      OsVersion: PLATFORM,
      DeviceBrand: DEVICE_BRAND,
    };
    payload.DeviceProof = {
      Signature: utils.signES256(message, privatePEM, "base64"),
      Timestamp: stampMs,
      Nonce: nonce,
    };
  }
  const urls = [];
  if (realm === "intl") {
    if (credential.host) {
      try {
        urls.push(apiOrigin(credential.host, "intl") + REFRESH_PATH);
      } catch {
        // Ignore unapproved stored host and fall through to defaults.
      }
    }
    for (const u of REFRESH_URLS_INTL) {
      if (urls.indexOf(u) < 0) urls.push(u);
    }
  } else {
    urls.push(REFRESH_URL_CN);
  }
  const ua = realm === "intl" ? "Trae/" + IDE_VERSION_INTL : "Trae CN/3.4.3";
  let exchanged = null;
  let lastErr = null;
  for (const url of urls) {
    try {
      exchanged = utils.fetch({
        url: url,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "User-Agent": ua,
        },
        body: JSON.stringify(payload),
      });
    } catch (err) {
      lastErr = err;
      exchanged = null;
      continue;
    }
    if (exchanged && exchanged.status >= 200 && exchanged.status < 300) break;
    if (exchanged && exchanged.status === 401) break;
  }
  if (!exchanged) {
    if (lastErr) throw lastErr;
    return {relogin: true};
  }
  if (exchanged.status === 401) {
    return {relogin: true};
  }
  if (exchanged.status < 200 || exchanged.status >= 300) {
    throw new Error("Trae refresh failed: HTTP " + String(exchanged.status));
  }
  const body = responseBody(exchanged);
  if (failure(body)) {
    return {relogin: true};
  }
  const result = resultObject(body);
  const token = String(result.Token || result.token || "");
  if (!token) {
    return {relogin: true};
  }
  const nextRefresh = String(result.RefreshToken || result.refreshToken || refreshToken);
  const expiredAt = msToSeconds(result.TokenExpireAt || result.tokenExpireAt) || Number(credential.expired_at || 0);
  const refreshExpiredAt = msToSeconds(result.RefreshExpireAt || result.refreshExpireAt) || Number(credential.refresh_expired_at || 0);
  return {
    credential: Object.assign({}, credential, {
      realm: realm,
      token: token,
      refresh_token: nextRefresh,
      expired_at: expiredAt,
      refresh_expired_at: refreshExpiredAt,
    }),
    headers: chatHeaders(token, uid, credential.device_id, credential.machine_id, realm),
    expiresAt: expiredAt,
  };
}

// ---------------------------------------------------------------------------
// Balance (check-in credits)
// ---------------------------------------------------------------------------

// buildBalanceRequest asks the check-in credit status, whose credits value is
// the account's current point balance. The credential's own headers carry the
// auth; only the per-request trace id is added.
export function buildBalanceRequest(ctx) {
  const credential = (ctx && ctx.credential) || {};
  if (!credential.token) {
    return {error: {message: "Trae credential has no access token"}};
  }
  const realm = normalizeRealm(credential.realm, credential.host);
  let url;
  if (realm === "intl") {
    let origin = DEFAULT_HOST_INTL;
    if (credential.host) {
      try {
        origin = apiOrigin(credential.host, "intl");
      } catch {
        origin = DEFAULT_HOST_INTL;
      }
    }
    url = origin + "/trae/api/v1/pay/ide_user_ent_usage";
  } else {
    url = "https://api.trae.cn/trae/api/v2/pay/ide_user_ent_usage";
  }
  // The credential's own headers (Authorization, x-ide-token, device ids ...)
  // already go upstream with every request; a balance step may only add
  // headers the credential does not carry.
  return {
    method: "POST",
    url: url,
    headers: {"X-Request-Id": utils.uuid()},
    body: JSON.stringify({req_source: 1}),
    state: {},
  };
}

// parseBalance maps the entitlement usage response to the account's SOLO/IDE
// credit balance and per-package breakdown.
export function parseBalance(ctx, response) {
  if (!response || response.status < 200 || response.status >= 300) {
    return {error: "Trae balance query failed: HTTP " + String(response && response.status)};
  }
  const body = responseBody(response);
  const now = utils.unixNow();
  const packs = Array.isArray(body && body.user_entitlement_pack_list)
    ? body.user_entitlement_pack_list
    : [];
  const isDollar = Boolean(body && body.is_dollar_usage_billing);
  const unit = isDollar ? "USD" : "credits";
  const details = [];
  let packLimitSum = 0;
  let packUsedSum = 0;
  let earliest = 0;
  for (const pack of packs) {
    if (!pack || typeof pack !== "object" || pack.is_hide) continue;
    const base = (pack.entitlement_base_info && typeof pack.entitlement_base_info === "object")
      ? pack.entitlement_base_info
      : {};
    const quota = (base.quota && typeof base.quota === "object") ? base.quota : {};
    const packUsage = (pack.usage && typeof pack.usage === "object") ? pack.usage : {};
    let size = Number(quota.credits_limit || 0);
    let usedVal = Math.max(0, Number(packUsage.credits_amount || 0));
    let packUnit = "credits";
    if (!(size > 0) && isDollar) {
      size = Number(quota.basic_usage_limit || 0) + Number(quota.bonus_usage_limit || 0);
      usedVal = Math.max(0, Number(packUsage.basic_usage_amount || 0) + Number(packUsage.bonus_usage_amount || 0));
      packUnit = "USD";
    }
    if (!(size > 0)) continue;
    const remainVal = Math.max(0, size - usedVal);
    const expiresAt = Number(pack.expire_time || base.end_time || 0);
    const expired = expiresAt > 0 && expiresAt < now;
    const nameText = String(pack.display_desc || pack.group_name || (packUnit === "USD" ? "Quota" : "Credits")).slice(0, 200);
    details.push({
      name: {en: nameText, zh: nameText},
      remaining: Math.round(remainVal * 100) / 100,
      used: Math.round(usedVal * 100) / 100,
      size: Math.round(size * 100) / 100,
      unit: packUnit,
      expiresAt: expiresAt,
      grantReason: String(pack.group_name || "").slice(0, 128),
      inUse: !expired && remainVal > 0 && usedVal > 0,
      expired: expired,
    });
    if (!expired) {
      packLimitSum += size;
      packUsedSum += usedVal;
      if (remainVal > 0 && expiresAt > 0 && (!earliest || expiresAt < earliest)) {
        earliest = expiresAt;
      }
    }
  }
  details.sort((a, b) => {
    if (a.expired !== b.expired) return a.expired ? 1 : -1;
    if (a.inUse !== b.inUse) return a.inUse ? -1 : 1;
    const ae = a.expiresAt || Number.MAX_SAFE_INTEGER;
    const be = b.expiresAt || Number.MAX_SAFE_INTEGER;
    return ae - be;
  });

  const usage = body && body.usage_summary;
  let limit = Number((usage && usage.total_amount) || body.total_amount || packLimitSum || 0);
  let used = Number((usage && usage.consumed_amount) || body.consumed_amount || packUsedSum || 0);
  // Prefer the IDE/SOLO source (source=1) balance when balance_summary splits
  // balances by product source, so non-IDE packages do not inflate the figure.
  const summaries = Array.isArray(body && body.balance_summary) ? body.balance_summary : [];
  const ideSummary = summaries.find((item) => item && Number(item.source) === 1 && Number.isFinite(Number(item.total_balance)));
  if (ideSummary) {
    const ideRemain = Math.max(0, Number(ideSummary.total_balance));
    if (limit < ideRemain) limit = ideRemain;
    used = Math.max(0, Math.round((limit - ideRemain) * 100) / 100);
  }
  if (!(limit > 0)) {
    return {error: "Trae returned no credit balance for this account"};
  }
  return {
    windows: [{
      name: isDollar ? {en: "Quota", zh: "额度"} : {en: "Credits", zh: "积分"},
      used: used,
      limit: limit,
      unit: unit,
      resetAt: earliest,
    }],
    details: details,
  };
}

// buildModelListRequest is the first step of the model list fetch: the
// vendor's model_list only accepts POST, so the route's GET is replaced.
// The reply still goes through convertResponse on /v1/models.
export function buildModelListRequest(ctx) {
  const credential = (ctx && ctx.credential) || {};
  if (!credential.token) {
    return {error: {message: "Trae credential has no access token"}};
  }
  const configRealm = ctx && ctx.config && ctx.config.realm;
  const realm = normalizeRealm(credential.realm || configRealm, credential.host || (ctx && ctx.baseUrl));
  if (realm === "intl") {
    return {
      method: "GET",
      url: INTL_MODEL_LIST_URL,
      headers: {"X-Request-Id": utils.uuid()},
      state: {realm: "intl"},
    };
  }
  // get_detail_param answers 400 unless the whole envelope is present: the
  // empty-field keys are part of the contract, not optional noise.
  return {
    method: "POST",
    path: MODEL_LIST_PATH,
    headers: {"X-Request-Id": utils.uuid()},
    body: {
      function: IDE_FUNCTION,
      config_names: null,
      need_prompt: false,
      current_config_info: null,
      poly_prompt: true,
      mode_type: null,
      agent_type: null,
    },
    state: {realm: "cn"},
  };
}

// ---------------------------------------------------------------------------
// Daily check-in
// ---------------------------------------------------------------------------

// beijingDay is the Beijing calendar day of a unix second, so "once a day"
// does not depend on the gateway's clock zone.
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

// scheduled claims the daily check-in once a Beijing day and records the
// result in the credential, so a restart neither repeats nor skips a day.
export function scheduled(ctx) {
  const credential = (ctx && ctx.credential) || {};
  const next = 6 * 3600;
  if (!credential.token || !credential.uid) {
    return {next: next};
  }
  if (normalizeRealm(credential.realm, credential.host) === "intl") {
    return {next: 86400};
  }
  const day = beijingDay(utils.unixNow());
  const previous = credential.checkin || {};
  if (Number(previous.day) === day && (previous.state === "checked" || previous.state === "already")) {
    return {next: next};
  }
  const headers = Object.assign(chatHeaders(
    credential.token, credential.uid, credential.device_id, credential.machine_id
  ), {"X-Request-Id": utils.uuid(), "Content-Type": "application/json"});
  const call = (path) => utils.fetch({
    url: "https://api.trae.cn" + path,
    method: "POST",
    headers: Object.assign({}, headers, {"X-Request-Id": utils.uuid()}),
    body: JSON.stringify({req_source: 1}),
  });
  let state = "failed";
  let credits = Number(previous.credits || 0);
  let message = "";
  try {
    const beforeResp = call("/trae/api/v2/ug/checkin_credits/status");
    if (!beforeResp || beforeResp.status < 200 || beforeResp.status >= 300) {
      message = "status HTTP " + String((beforeResp && beforeResp.status) || 0);
    } else {
      const before = responseBody(beforeResp);
      if (before.checked_in) {
        state = "already";
        credits = Number(before.credits || credits);
      } else {
        const claimResp = call("/trae/api/v2/ug/checkin_credits/claim");
        const claim = responseBody(claimResp);
        const claimHTTP = Number((claimResp && claimResp.status) || 0);
        const claimCode = claim.code !== undefined && claim.code !== null ? Number(claim.code) : NaN;
        const claimOk = claimHTTP >= 200 && claimHTTP < 300 && claimCode === 0;
        const afterResp = call("/trae/api/v2/ug/checkin_credits/status");
        const after = responseBody(afterResp);
        credits = Number(after.credits || claim.credits || credits);
        // The claim result is authoritative: the follow-up status query can lag
        // behind the claim for a while and still report unchecked.
        if (after.checked_in || claimOk) {
          state = "checked";
          message = String(claim.message || after.message || "");
        } else {
          state = "failed";
          const claimMsg = String(claim.message || "").trim();
          if (claimMsg && Number.isFinite(claimCode)) {
            message = claimMsg + " (" + String(claimCode) + ")";
          } else if (claimMsg) {
            message = claimMsg;
          } else if (Number.isFinite(claimCode)) {
            message = "code " + String(claimCode);
          } else {
            message = "claim HTTP " + String(claimHTTP);
          }
        }
      }
    }
  } catch (error) {
    message = String((error && error.message) || error || "");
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

function normalizeRoles(messages) {
  const out = [];
  for (const message of messages || []) {
    if (!message || typeof message !== "object") continue;
    const role = String(message.role || "user").trim().toLowerCase();
    if (role === "human") out.push(Object.assign({}, message, {role: "user"}));
    else if (role === "ai" || role === "model") out.push(Object.assign({}, message, {role: "assistant"}));
    else out.push(message);
  }
  return out;
}

function contentParts(content) {
  const parts = [];
  const pushText = (text) => {
    if (typeof text === "string" && text.trim()) parts.push({type: "text", text: text});
  };
  if (typeof content === "string") {
    pushText(content);
    return {parts: parts, images: false};
  }
  if (content && typeof content === "object" && !Array.isArray(content)) {
    return contentParts([content]);
  }
  let images = false;
  if (Array.isArray(content)) {
    for (const piece of content) {
      if (typeof piece === "string") {
        pushText(piece);
        continue;
      }
      if (!piece || typeof piece !== "object") continue;
      const type = String(piece.type || "");
      if (type === "text" || type === "input_text" || type === "output_text") {
        pushText(piece.text);
        continue;
      }
      if (type === "image_url" || type === "input_image" || type === "image") {
        let url = piece.image_url;
        if (url && typeof url === "object") url = url.url;
        if (!url) url = piece.url;
        if (url) {
          parts.push({type: "image_url", image_url: {url: String(url)}});
          images = true;
        }
      }
    }
  }
  return {parts: parts, images: images};
}

function toolSpecs(tools) {
  const specs = [];
  for (const tool of tools || []) {
    if (!tool || typeof tool !== "object") continue;
    const fn = tool.function && typeof tool.function === "object" ? tool.function : tool;
    const name = String(fn.name || "").trim();
    if (!name) continue;
    const parameters = fn.parameters && typeof fn.parameters === "object"
      ? fn.parameters : {type: "object", properties: {}};
    specs.push({
      name: name,
      description: String(fn.description || "").slice(0, 500),
      parameters: parameters,
    });
  }
  return specs;
}

function flattenMessages(messages) {
  const systemTexts = [];
  const flat = [];
  for (const message of messages) {
    const role = String(message.role || "user");
    if (role === "system" || role === "developer") {
      const {parts} = contentParts(message.content);
      const text = parts.filter((part) => part.type === "text").map((part) => part.text).join("");
      if (text) systemTexts.push(text);
      continue;
    }
    if (role === "tool") {
      const {parts} = contentParts(message.content);
      const callId = String(message.tool_call_id || "").trim();
      if (!callId) {
        // Without the call id the result cannot be attached to its call, so it
        // travels as plain context instead of a tool message.
        if (parts.length) flat.push({role: "user", content: parts});
        continue;
      }
      flat.push({
        role: "tool",
        tool_call_id: callId,
        content: parts.length ? parts : [{type: "text", text: ""}],
      });
      continue;
    }
    if (role === "assistant" && Array.isArray(message.tool_calls) && message.tool_calls.length) {
      const {parts} = contentParts(message.content);
      const calls = [];
      for (const call of message.tool_calls) {
        if (!call || typeof call !== "object") continue;
        const fn = call.function && typeof call.function === "object" ? call.function : {};
        const name = String(fn.name || "").trim();
        // The vendor rejects a tool call whose name is empty (FunctionCall.Name
        // is required in its reader), so only named calls go upstream.
        if (!name) continue;
        let args = fn.arguments;
        if (args && typeof args === "object") args = JSON.stringify(args);
        if (typeof args !== "string" || !args.trim()) args = "{}";
        calls.push({
          index: calls.length,
          id: String(call.id || ("call_" + hex32().slice(0, 24))),
          type: "function",
          function_call: {name: name, arguments: args},
        });
      }
      if (!calls.length) {
        if (parts.length) flat.push({role: "assistant", content: parts});
        continue;
      }
      // Native history: the vendor keeps the call in its own function_call
      // field, and the model then answers in kind instead of echoing a marker.
      flat.push({role: "assistant", content: parts, tool_calls: calls});
      continue;
    }
    if (role === "user" || role === "assistant") {
      const {parts} = contentParts(message.content);
      if (!parts.length) continue;
      flat.push({role: role, content: parts});
      continue;
    }
    const {parts} = contentParts(message.content);
    if (parts.length) flat.push({role: "user", content: parts});
  }
  return {systemTexts: systemTexts, flat: flat};
}

// nativeTools maps OpenAI tools onto the vendor's shape. The vendor requires
// function.parameters as a JSON STRING: passing the object answers 400.
function nativeTools(tools) {
  const out = [];
  for (const tool of tools || []) {
    if (!tool || typeof tool !== "object") continue;
    const fn = tool.function && typeof tool.function === "object" ? tool.function : tool;
    const name = String(fn.name || "").trim();
    if (!name) continue;
    let parameters = fn.parameters;
    if (parameters && typeof parameters === "object") {
      parameters = JSON.stringify(parameters);
    } else if (typeof parameters !== "string" || !parameters.trim()) {
      parameters = "{}";
    }
    const entry = {type: "function", function: {name: name, parameters: parameters}};
    if (typeof fn.description === "string" && fn.description) {
      entry.function.description = fn.description;
    }
    out.push(entry);
  }
  return out;
}

function soloRoutingFor(model) {
  const raw = String(model || "").trim();
  const base = raw.replace(/-solo$/i, "");
  const lower = base.toLowerCase();
  if (CN_IDE_MODELS[lower]) {
    return {mode: "ide", model: raw};
  }
  const agentKey = SOLO_AGENT_ONLY[lower];
  if (agentKey) {
    return {
      mode: "solo",
      fn: SOLO_NO_CONFIG_NAME[agentKey] ? "solo_agent" : SOLO_AGENT_REMOTE_FUNCTION,
      model: agentKey,
      omitConfigName: !!SOLO_NO_CONFIG_NAME[agentKey],
    };
  }
  return {mode: "solo", fn: IDE_FUNCTION, model: raw, omitConfigName: false};
}

function validateSoloImages(messages) {
  let totalBytes = 0;
  for (const msg of messages || []) {
    if (!msg || !Array.isArray(msg.content)) continue;
    for (const part of msg.content) {
      if (!part || part.type !== "image_url" || !part.image_url) continue;
      const url = String(part.image_url.url || "").trim();
      const match = url.match(/^data:image\/[^;]+;base64,([A-Za-z0-9+/=]+)$/i);
      if (!match) {
        throw new Error("Trae SOLO only supports inline base64 data:image/... URLs");
      }
      const approxBytes = Math.floor((match[1].length * 3) / 4);
      if (approxBytes > MAX_SOLO_IMAGE_BYTES) {
        throw new Error("Trae SOLO single image exceeds 5 MiB limit");
      }
      totalBytes += approxBytes;
      if (totalBytes > MAX_SOLO_TOTAL_IMAGE_BYTES) {
        throw new Error("Trae SOLO total image payload exceeds 10 MiB limit");
      }
    }
  }
}

function buildTraeBody(payload, model, isIntl) {
  // Shallow copy: the host hands this hook a fresh object graph per call.
  const body = Object.assign({}, payload || {});
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error("The request body must be a JSON object");
  }
  const messages = sanitizeMessages(normalizeRoles(body.messages || []));
  const flattened = flattenMessages(messages);
  const systemParts = [];
  if (flattened.systemTexts.length) systemParts.push(flattened.systemTexts.join("\n\n"));
  // Tools go upstream natively (request.tools), so the text-marker protocol is
  // gone: keeping its prompt makes the model print marker text as ordinary
  // content instead of returning a function call.

  const out = [];
  if (systemParts.length) {
    out.push({role: "system", content: [{type: "text", text: systemParts.join("\n\n")}]});
  }
  out.push.apply(out, flattened.flat);
  if (!out.length) {
    out.push({role: "user", content: [{type: "text", text: "hi"}]});
  }

  const routing = isIntl ? {mode: "intl", model: model} : soloRoutingFor(model);
  if (routing.mode === "solo") {
    validateSoloImages(out);
  }

  let request;
  if (routing.mode === "ide") {
    request = {
      model_name: routing.model,
      messages: out,
      stream: true,
    };
  } else if (routing.mode === "intl") {
    request = {
      function: "chat_v3",
      config_name: routing.model,
      model: routing.model,
      messages: out,
      stream: true,
    };
  } else {
    request = {
      function: routing.fn,
      model: routing.model,
      messages: out,
      stream: true,
    };
    if (!routing.omitConfigName) {
      request.config_name = routing.model;
    }
  }
  const parameters = {};
  const maxTokens = body.max_tokens !== undefined ? body.max_tokens : body.max_completion_tokens;
  if (maxTokens !== undefined && maxTokens !== null) {
    const value = Number(maxTokens);
    if (Number.isFinite(value) && value > 0) parameters.max_tokens = Math.floor(value);
  }
  if (typeof body.reasoning_effort_level === "string" && body.reasoning_effort_level) {
    parameters.reasoning_effort_level = body.reasoning_effort_level;
  } else if (typeof body.reasoning_effort === "string" && body.reasoning_effort) {
    parameters.reasoning_effort = body.reasoning_effort;
  }
  for (const key of ["temperature", "top_p"]) {
    if (body[key] !== undefined && body[key] !== null) parameters[key] = body[key];
  }
  if (body.stop) parameters.stop = Array.isArray(body.stop) ? body.stop : [body.stop];
  if (Object.keys(parameters).length) request.parameters = parameters;
  const tools = nativeTools(body.tools);
  if (tools.length) request.tools = tools;
  return {request: request, mode: routing.mode};
}

export function convertRequest(ctx, request) {
  const model = String(request.model || "");
  const isIntl = normalizeRealm(ctx && ctx.config && ctx.config.realm, ctx && ctx.baseUrl) === "intl";
  const built = buildTraeBody(request.body, model, isIntl);
  const allowed = toolSpecs((request.body && request.body.tools) || []).map((spec) => spec.name);
  const target = built.mode === "intl"
    ? {url: INTL_CHAT_URL}
    : {path: built.mode === "ide" ? IDE_CHAT_PATH : CHAT_PATH};
  return Object.assign(target, {
    body: built.request,
    method: "POST",
    stream: true,
    contentType: "application/json",
    headers: {"X-Request-Id": utils.uuid()},
    state: {
      clientStream: !!request.stream,
      id: "chatcmpl-trae-" + hex32().slice(0, 24),
      created: utils.unixNow(),
      model: model,
      // Tool names the client declared: the unmarked-JSON repair uses this to
      // tell a leaked call apart from a plain JSON answer.
      allowed: allowed,
      buf: "",
      inCall: false,
      emitted: 0,
      roleSent: false,
      content: "",
      reasoning: "",
      calls: {},
      callOrder: [],
      usage: null,
      finish: "",
    },
  });
}

function errorFor(code, message, error) {
  const numeric = Number(code);
  const status = ERROR_STATUS[numeric] || 502;
  let text = typeof message === "string" ? message.trim() : "";
  if (!text && error && typeof error === "object") text = String(error.message || "");
  if (!text && typeof error === "string") text = error.trim();
  return {
    error: {
      status: status,
      message: text || ("Trae upstream error " + String(code || "")),
      type: "upstream_error",
      code: String(code || "upstream_error"),
    },
  };
}

// get_detail_param mixes chat models with internal configs: sub-agent
// transports, client-side custom slots, and entries whose display name is a
// placeholder. Those never answer a chat completion, so they stay hidden.
const INTERNAL_CONFIG_PREFIXES = ["custom_model_", "computer_use_", "browser_use_"];
const INTERNAL_CONFIG_NAMES = ["sagitta", "aquila", "summary"];

function isChatConfig(name, displayName) {
  if (!name) return false;
  for (const prefix of INTERNAL_CONFIG_PREFIXES) {
    if (name.indexOf(prefix) === 0) return false;
  }
  if (INTERNAL_CONFIG_NAMES.indexOf(name) >= 0) return false;
  if (name.indexOf("_agent") >= 0) return false;
  const label = String(displayName || "").trim();
  return label !== "" && label !== "-";
}

// modelListOf reads config_info_list[].config_name from get_detail_param.
function modelListOf(node, out, seen) {
  if (!node || typeof node !== "object" || seen.has(node)) return;
  seen.add(node);
  for (const key of Object.keys(node)) {
    const value = node[key];
    if (key === "config_info_list" && Array.isArray(value)) {
      for (const entry of value) {
        if (!entry || typeof entry !== "object") continue;
        const id = String(entry.config_name || "").trim();
        const display = entry.display_config && typeof entry.display_config === "object"
          ? entry.display_config.display_name
          : "";
        if (isChatConfig(id, display) && !out.includes(id)) out.push(id);
      }
      continue;
    }
    modelListOf(value, out, seen);
  }
}

export function convertResponse(ctx, response) {
  if (String((ctx && ctx.path) || "") === "/v1/models") {
    const stateRealm = ctx && ctx.state && ctx.state.realm;
    const isIntl = normalizeRealm(stateRealm || (ctx && ctx.config && ctx.config.realm), ctx && ctx.baseUrl) === "intl";
    const intlFallback = () => ({
      body: {
        object: "list",
        data: STATIC_INTL_MODELS.map((id) => ({id: id, object: "model", created: utils.unixNow(), owned_by: "trae"})),
      },
      contentType: "application/json",
    });
    if (!response || response.status < 200 || response.status >= 300) {
      if (isIntl) return intlFallback();
      return {error: {status: response && response.status ? response.status : 502, message: "Trae model list failed: HTTP " + String(response && response.status), type: "upstream_error"}};
    }
    let body = {};
    try {
      body = JSON.parse(String(response.body || "{}"));
    } catch {
      if (isIntl) return intlFallback();
      return {error: {status: 502, message: "Trae returned an unreadable model list", type: "upstream_error"}};
    }
    const ids = [];
    modelListOf(body, ids, new Set());
    if (!ids.length && body && body.data && Array.isArray(body.data.list)) {
      for (const group of body.data.list) {
        if (!group || !Array.isArray(group.models)) continue;
        for (const item of group.models) {
          const id = String((item && (item.name || item.id || item.model_name)) || "").trim();
          if (id && !ids.includes(id)) ids.push(id);
        }
      }
    }
    if (!ids.length && Array.isArray(body && body.models)) {
      for (const item of body.models) {
        const id = String((item && (item.id || item.name || item.model_name)) || item || "").trim();
        if (id && !ids.includes(id)) ids.push(id);
      }
    }
    if (!ids.length && Array.isArray(body && body.data)) {
      for (const item of body.data) {
        const id = String((item && (item.id || item.name || item.model_name)) || item || "").trim();
        if (id && !ids.includes(id)) ids.push(id);
      }
    }
    if (!ids.length) {
      if (isIntl) return intlFallback();
      return {error: {status: 502, message: "Trae returned no models for this account", type: "upstream_error"}};
    }
    return {
      body: {
        object: "list",
        data: ids.map((id) => ({id: id, object: "model", created: utils.unixNow(), owned_by: "trae"})),
      },
      contentType: "application/json",
    };
  }
  if (response.status >= 200 && response.status < 300) {
    const body = responseBody(response);
    if (body && typeof body === "object" && (body.choices || body.code)) {
      if (body.code !== undefined && Number(body.code) !== 0) {
        return errorFor(body.code, body.message, body.error);
      }
      const choices = Array.isArray(body.choices) ? body.choices.map((choice) => {
        if (!choice || typeof choice !== "object") return choice;
        const message = choice.message && typeof choice.message === "object" ? choice.message : null;
        if (!message || !message.content || Array.isArray(message.tool_calls)) return choice;
        const restored = restoreLeakedToolCalls(message.content, null);
        if (!restored.calls.length) return choice;
        const nextMessage = Object.assign({}, message, {tool_calls: restored.calls});
        if (restored.prefix) nextMessage.content = restored.prefix;
        return Object.assign({}, choice, {message: nextMessage, finish_reason: "tool_calls"});
      }) : body.choices;
      return {body: Object.assign({}, body, {choices: choices}), contentType: "application/json"};
    }
    return {error: {status: 502, message: "Trae returned an unexpected body", type: "upstream_error"}};
  }
  let text = "";
  let code = "";
  const body = responseBody(response);
  if (body && typeof body === "object") {
    code = body.code !== undefined ? body.code : "";
    text = String(body.message || (body.error && body.error.message) || body.error || "");
  }
  if (!text && typeof response.body === "string") text = response.body.slice(0, 500);
  const numeric = Number(code);
  const status = numeric ? (ERROR_STATUS[numeric] || response.status) : response.status;
  return {
    error: {
      status: status >= 400 && status <= 599 ? status : 502,
      message: text || ("Trae upstream returned HTTP " + String(response.status)),
      type: "upstream_error",
      code: code ? String(code) : "upstream_error",
    },
  };
}

// ---------------------------------------------------------------------------
// Tool markers and frames
// ---------------------------------------------------------------------------

function markerPrefixHold(buffer) {
  const limit = Math.min(buffer.length, TOOL_BEGIN.length - 1);
  for (let length = limit; length > 0; length -= 1) {
    if (TOOL_BEGIN.startsWith(buffer.slice(-length))) return length;
  }
  return 0;
}

function normalizeCalls(raw, allowed) {
  let value = raw;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const key of ["calls", "tool_calls", "function_calls"]) {
      if (Array.isArray(value[key])) {
        value = value[key];
        break;
      }
    }
    if (!Array.isArray(value)) value = [value];
  }
  if (!Array.isArray(value) || !value.length) return null;
  const calls = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const fn = item.function && typeof item.function === "object" ? item.function : {};
    const name = String(item.name || item.tool || item.tool_name || fn.name || "").trim();
    if (!name) return null;
    if (allowed && allowed.length && allowed.indexOf(name) < 0) return null;
    let args;
    for (const key of ["parameters", "arguments", "input", "args"]) {
      if (key in item && item[key] !== undefined && item[key] !== null) {
        args = item[key];
        break;
      }
    }
    if (args === undefined) args = fn.arguments;
    let text;
    if (typeof args === "string") text = args.trim() || "{}";
    else if (args === undefined || args === null) text = "{}";
    else text = JSON.stringify(args);
    calls.push({name: name, arguments: text});
  }
  return calls.length ? calls : null;
}

function parseCallPayload(payload, allowed) {
  const text = String(payload || "").trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  if (!text) return null;
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  return normalizeCalls(parsed, allowed);
}

// nativeCallsDelta folds the vendor's streamed function_call fragments into
// OpenAI tool_calls deltas. The vendor sends the id and name once, then only
// argument fragments, so the pieces are accumulated by index and every new
// fragment is emitted as a delta; without this the trailing argument pieces
// would be dropped because their name is empty.
function nativeCallsDelta(state, rawCalls, allowed) {
  if (!Array.isArray(rawCalls) || !rawCalls.length) return null;
  const acc = Object.assign({}, state.nativeCalls || {});
  const deltas = [];
  for (const item of rawCalls) {
    if (!item || typeof item !== "object") continue;
    const call = item.function_call && typeof item.function_call === "object" ? item.function_call : {};
    const index = Number.isInteger(item.index) ? item.index : 0;
    const current = acc[index] || {id: "", name: "", arguments: ""};
    if (item.id) current.id = String(item.id);
    if (call.name) current.name = String(call.name);
    if (typeof call.arguments === "string" && call.arguments) {
      current.arguments += call.arguments;
    }
    acc[index] = current;
    if (!current.name) continue;
    if (allowed && allowed.length && allowed.indexOf(current.name) < 0) continue;
    const delta = {index: index};
    if (item.id) delta.id = current.id;
    if (call.name) delta.type = "function";
    delta.function = {};
    if (call.name) delta.function.name = current.name;
    if (typeof call.arguments === "string" && call.arguments) {
      delta.function.arguments = call.arguments;
    }
    if (!delta.function.name && !delta.function.arguments) continue;
    deltas.push(delta);
  }
  if (!deltas.length) return null;
  return {deltas: deltas, accumulator: acc};
}

function callsDelta(state, parsed) {
  if (!Number.isInteger(state.emitted)) state.emitted = 0;
  const toolCalls = [];
  for (const call of parsed) {
    toolCalls.push({
      index: state.emitted,
      id: "call_" + hex32().slice(0, 24),
      type: "function",
      function: {name: call.name, arguments: call.arguments},
    });
    state.emitted += 1;
  }
  return {tool_calls: toolCalls};
}

// feedMarkers drains the marker buffer and returns the OpenAI delta pieces in
// order. A marker split across frames stays in the buffer until it is complete;
// anything that does not parse goes back out as text, unchanged.
function feedMarkers(state, text) {
  if (text) state.buf = (state.buf || "") + text;
  const out = [];
  for (;;) {
    if (!state.inCall) {
      const index = state.buf.indexOf(TOOL_BEGIN);
      if (index < 0) {
        const hold = markerPrefixHold(state.buf);
        const cut = state.buf.length - hold;
        if (cut > 0) {
          out.push({content: state.buf.slice(0, cut)});
          state.buf = state.buf.slice(cut);
        }
        break;
      }
      if (index > 0) {
        out.push({content: state.buf.slice(0, index)});
        state.buf = state.buf.slice(index);
      }
      state.buf = state.buf.slice(TOOL_BEGIN.length);
      state.inCall = true;
      continue;
    }
    const end = state.buf.indexOf(TOOL_END);
    if (end < 0) {
      if (state.buf.length > TOOL_BUFFER_LIMIT) {
        out.push({content: TOOL_BEGIN + state.buf});
        state.buf = "";
        state.inCall = false;
      }
      break;
    }
    const payload = state.buf.slice(0, end);
    state.buf = state.buf.slice(end + TOOL_END.length);
    state.inCall = false;
    const parsed = parseCallPayload(payload, state.allowed);
    if (parsed) out.push(callsDelta(state, parsed));
    else out.push({content: TOOL_BEGIN + payload + TOOL_END});
  }
  return out;
}

function flushMarkers(state) {
  const out = [];
  if (state.inCall) {
    out.push({content: TOOL_BEGIN + (state.buf || "")});
  } else if (state.buf) {
    out.push({content: state.buf});
  }
  state.buf = "";
  state.inCall = false;
  return out;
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

// restoreLeakedToolCalls turns a model's echo of the history format back into
// tool_calls. It requires the whole text to be the marker and a JSON array of
// declared tools, so an answer that merely discusses the format stays text.
function repairLeakedToolObject(item, allowed) {
  if (!item || typeof item !== "object" || Array.isArray(item)) return null;
  const name = String(item.name || item.tool || item.tool_name || "").trim();
  let args = item.arguments;
  if (args === undefined) {
    // The leaked payload is often the tool's own argument object with a
    // description and no name (the gateway's shell tool is the common case).
    // Keep it intact: the client only needs a function name it can dispatch.
    const copy = Object.assign({}, item);
    delete copy.description;
    args = copy;
  }
  if (args && typeof args === "object") args = JSON.stringify(args);
  if (typeof args !== "string" || !args.trim()) return null;
  try { JSON.parse(args); } catch { return null; }
  const toolName = name || "run_command";
  if (allowed && allowed.length && allowed.indexOf(toolName) < 0) return null;
  return {
    id: "call_" + hex32().slice(0, 24),
    type: "function",
    function: {name: toolName, arguments: args},
  };
}

// DSML_OPEN/DSML_CLOSE bracket the vendor's own tool-call dialect, which some
// models emit verbatim as content:
//   <||DSML|| calls><||DSML|| invoke name="Write">
//     <||DSML|| parameter name="content" string="true">...</||DSML|| parameter>
//   </||DSML|| invoke></||DSML|| calls>
// The delimiters also arrive as full-width bars (<｜｜DSML｜｜) depending on the
// tokenizer, so both spellings are matched.
const DSML_BAR_RE = /[|｜]{2}\s*DSML\s*[|｜]{2}/;

function hasDsmlMarker(text) {
  return DSML_BAR_RE.test(String(text || ""));
}

// normalizeDsml rewrites full-width DSML bars to ASCII so one parser handles
// both spellings.
function normalizeDsml(text) {
  return String(text || "").replace(/[｜]{2}/g, "||");
}

// attributeOf reads one attribute from a DSML tag body.
function attributeOf(tag, name) {
  const match = new RegExp(name + '\\s*=\\s*"([^"]*)"').exec(tag);
  return match ? match[1] : "";
}

// parseDsmlCalls converts a DSML invoke block into tool calls. Parameters carry
// their own type: string="true" means the value is used verbatim, otherwise it
// is JSON.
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

// restoreLeakedToolCalls converts a model's echoed tool payload into
// structured tool_calls. Recognition has two tiers:
//   - marked text (an explicit tool marker or fenced JSON) is a tool call;
//   - unmarked JSON counts only when the client declared a matching tool.
// A bare JSON answer to a "reply in JSON" prompt is never a tool call.
function restoreLeakedToolCalls(text, allowed) {
  const original = String(text || "").trim();
  if (!original) return {calls: [], prefix: original};

  // A DSML block is the vendor's own tool dialect echoed as text: parse it
  // before any marker handling, since it needs no wrapper.
  if (hasDsmlMarker(original)) {
    const dsmlCalls = parseDsmlCalls(original);
    if (dsmlCalls.length) {
      // Cut at the opening tag, not at the first bar: the bar pattern starts
      // inside "<||DSML||" and would leave a stray "<" behind.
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

  // Unmarked text with no declared tools is ordinary content, not a call.
  if (!marked && (!allowed || !allowed.length)) return {calls: [], prefix: original};
  if (!value.startsWith("[") && !value.startsWith("{")) return {calls: [], prefix: original};

  let parsed;
  try { parsed = JSON.parse(value); } catch { return {calls: [], prefix: original}; }
  const items = Array.isArray(parsed) ? parsed : [parsed];
  const calls = [];
  for (const item of items) {
    const call = repairLeakedToolObject(item, marked ? null : allowed);
    if (!call) return {calls: [], prefix: original};
    calls.push(call);
  }
  return {calls: calls, prefix: ""};
}

function usageFrom(raw) {
  const usage = raw && typeof raw === "object" ? raw : {};
  const number = (value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.floor(parsed) : 0;
  };
  const prompt = number(usage.prompt_tokens);
  const completion = number(usage.completion_tokens);
  const total = number(usage.total_tokens) || prompt + completion;
  return {
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: total,
    prompt_tokens_details: {cached_tokens: number(usage.cache_read_input_tokens)},
    completion_tokens_details: {reasoning_tokens: number(usage.reasoning_tokens)},
    cache_read_input_tokens: number(usage.cache_read_input_tokens),
    cache_creation_input_tokens: number(usage.cache_creation_input_tokens),
  };
}

function chunk(state, delta, finishReason, usage) {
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

function addCalls(state, deltas) {
  const order = state.callOrder || (state.callOrder = []);
  const calls = state.calls || (state.calls = {});
  for (const delta of deltas) {
    if (!delta || !delta.tool_calls) continue;
    for (const part of delta.tool_calls) {
      // Merge, never replace: the vendor sends a call as fragments, so the
      // trailing argument pieces carry no id or name of their own.
      const current = calls[part.index] || {
        index: part.index, id: "", type: "function", function: {name: "", arguments: ""},
      };
      if (part.id) current.id = part.id;
      if (part.type) current.type = part.type;
      const fn = part.function || {};
      if (fn.name) current.function.name = fn.name;
      if (typeof fn.arguments === "string" && fn.arguments) {
        current.function.arguments = (current.function.arguments || "") + fn.arguments;
      }
      calls[part.index] = current;
      if (order.indexOf(part.index) < 0) order.push(part.index);
    }
  }
}

function finalCompletion(state) {
  const order = state.callOrder || [];
  const calls = [];
  for (const index of order) {
    const call = (state.calls || {})[index];
    if (!call) continue;
    calls.push({
      id: call.id,
      type: "function",
      function: {name: call.function.name, arguments: call.function.arguments || "{}"},
    });
  }
  const message = {role: "assistant", content: state.content || ""};
  if (state.reasoning) message.reasoning_content = state.reasoning;
  if (calls.length) message.tool_calls = calls;
  const completion = {
    id: state.id,
    object: "chat.completion",
    created: state.created,
    model: state.model,
    choices: [{
      index: 0,
      message: message,
      finish_reason: calls.length ? "tool_calls" : (state.finish || "stop"),
    }],
  };
  if (state.usage) completion.usage = state.usage;
  return completion;
}

// finishNonStream restores an echoed history block and folds the buffered
// deltas into the completion the client gets in one piece.
function finishNonStream(state) {
  if (!state.calls) state.calls = {};
  if (!state.callOrder) state.callOrder = [];
  const deltas = flushMarkers(state);
  for (const delta of deltas) {
    if (delta.content) state.content = (state.content || "") + delta.content;
    else if (delta.tool_calls) addCalls(state, [delta]);
  }
  if (!state.emitted && state.content) {
    const restored = restoreLeakedToolCalls(state.content, state.allowed);
    if (restored.calls.length) {
      state.content = restored.prefix;
      for (const call of restored.calls) {
        const index = state.emitted;
        state.calls[index] = {index: index, id: call.id, type: "function", function: call.function};
        (state.callOrder || (state.callOrder = [])).push(index);
        state.emitted += 1;
      }
    }
  }
  return finalCompletion(state);
}

// releaseHeld turns the text held back during streaming into client frames: a
// leaked tool call becomes tool_calls, anything else is emitted as content.
// Both stream endings (the vendor's done event and the transport's end) call
// this, so a held buffer can never be dropped.
function releaseHeld(state, events) {
  if (!state.heldContent) {
    return state.emitted ? "tool_calls" : (state.finish || "stop");
  }
  const restored = restoreLeakedToolCalls(state.heldContent, state.allowed && state.allowed.length ? state.allowed : null);
  state.heldContent = "";
  if (!restored.calls.length) {
    events.push({data: chunk(state, {content: restored.prefix}, null, null)});
    return state.emitted ? "tool_calls" : (state.finish || "stop");
  }
  if (restored.prefix) events.push({data: chunk(state, {content: restored.prefix}, null, null)});
  for (let i = 0; i < restored.calls.length; i += 1) {
    const call = restored.calls[i];
    events.push({data: chunk(state, {tool_calls: [{
      index: i, id: call.id, type: "function", function: call.function,
    }]}, null, null)});
  }
  return "tool_calls";
}

export function convertStreamEvent(ctx, input) {
  const state = ctx.state || {};
  if (input && input.done) {
    if (state.finished) return {};
    if (state.clientStream) {
      const next = Object.assign({}, state);
      next.finished = true;
      const deltas = flushMarkers(next);
      const events = [];
      for (const delta of deltas) {
        if (delta.content) {
          if (next.clientStream) {
            if (!next.heldContent) next.heldContent = "";
            next.heldContent += delta.content;
          } else {
            events.push({data: chunk(next, {content: delta.content}, null, null)});
          }
        }
        if (delta.tool_calls) {
          addCalls(next, [delta]);
          events.push({data: chunk(next, {tool_calls: delta.tool_calls}, null, null)});
        }
      }
      const finishReason = releaseHeld(next, events);
      events.push({data: chunk(next, {}, finishReason, next.usage)});
      return {events: events, state: next};
    }
    return {body: finishNonStream(state), state: state};
  }
  const event = String((input && input.event) || "message");
  let payload = null;
  try {
    payload = JSON.parse(String((input && input.data) || "{}"));
  } catch {
    return {};
  }
  if (!payload || typeof payload !== "object") return {};
  if (event === "error") {
    return errorFor(payload.code, payload.message, payload.error);
  }
  if (event === "metadata") {
    const next = Object.assign({}, state);
    if (payload.session_id) next.id = "chatcmpl-" + String(payload.session_id).replace(/-/g, "").slice(0, 24);
    if (payload.model) next.model = String(payload.model);
    if (next.clientStream && !next.roleSent) {
      next.roleSent = true;
      return {events: [{data: chunk(next, {role: "assistant", content: ""}, null, null)}], state: next};
    }
    next.roleSent = true;
    return {state: next};
  }
  if (event === "output" || event === "message") {
    const next = Object.assign({}, state);
    const events = [];
    if (typeof payload.reasoning_content === "string" && payload.reasoning_content) {
      next.reasoning = (next.reasoning || "") + payload.reasoning_content;
      if (next.clientStream) {
        events.push({data: chunk(next, {reasoning_content: payload.reasoning_content}, null, null)});
      }
    }
    if (Array.isArray(payload.tool_calls) && payload.tool_calls.length) {
      // Native function_call fragments first: the vendor streams the id and
      // name once and the arguments afterwards, so they accumulate by index.
      const native = nativeCallsDelta(next, payload.tool_calls, next.allowed);
      if (native) {
        next.nativeCalls = native.accumulator;
        for (const delta of native.deltas) {
          addCalls(next, [{tool_calls: [delta]}]);
          if (next.clientStream) events.push({data: chunk(next, {tool_calls: [delta]}, null, null)});
        }
      } else {
        const parsed = normalizeCalls(payload.tool_calls, next.allowed);
        if (parsed) {
          const delta = callsDelta(next, parsed);
          addCalls(next, [delta]);
          if (next.clientStream) events.push({data: chunk(next, {tool_calls: delta.tool_calls}, null, null)});
        }
      }
    }
    if (typeof payload.response === "string" && payload.response) {
      const deltas = feedMarkers(next, payload.response);
      for (const delta of deltas) {
        if (delta.content) {
          next.content = (next.content || "") + delta.content;
          // Hold plain text in streaming mode: it may be a tool call that the
          // model emitted as text, and it can span several upstream frames.
          if (!next.clientStream) continue;
          if (!next.heldContent) next.heldContent = "";
          next.heldContent += delta.content;
        } else if (delta.tool_calls) {
          addCalls(next, [delta]);
          if (next.clientStream) events.push({data: chunk(next, {tool_calls: delta.tool_calls}, null, null)});
        }
      }
    }
    const result = {state: next};
    if (events.length) result.events = events;
    return result;
  }
  if (event === "token_usage" || event === "usage") {
    const next = Object.assign({}, state);
    next.usage = usageFrom(payload);
    const result = {state: next};
    if (next.clientStream) {
      result.events = [{data: chunk(next, null, null, next.usage)}];
    }
    return result;
  }
  if (event === "done") {
    const next = Object.assign({}, state);
    next.finish = String(payload.finish_reason || "stop") || "stop";
    next.finished = true;
    if (!next.clientStream) {
      return {body: finishNonStream(next), state: next};
    }
    const deltas = flushMarkers(next);
    const events = [];
    for (const delta of deltas) {
      if (delta.content) {
        if (!next.heldContent) next.heldContent = "";
        next.heldContent += delta.content;
      }
      if (delta.tool_calls) {
        addCalls(next, [delta]);
        events.push({data: chunk(next, {tool_calls: delta.tool_calls}, null, null)});
      }
    }
    const finishReason = releaseHeld(next, events);
    events.push({data: chunk(next, {}, finishReason, next.usage)});
    return {events: events, state: next};
  }
  // progress_notice, notify_usage and unknown events never reach the client.
  return {};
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
