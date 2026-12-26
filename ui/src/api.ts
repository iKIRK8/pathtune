import type {
  AskResponse,
  BuildSnapshot,
  CachedResponse,
  GoldenBuildMeta,
  HealthStatus,
  ItemPreviewPayload,
  TreePreviewPayload,
} from "./types";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: {
      invoke?<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
    };
    __TAURI__?: {
      core?: {
        invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
      };
    };
  }
}

function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> | null {
  const fn = window.__TAURI__?.core?.invoke ?? window.__TAURI_INTERNALS__?.invoke;
  if (typeof fn === "function") {
    return fn<T>(cmd, args);
  }
  return null;
}

async function httpJson<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  const json = await resp.json();
  if (!resp.ok) {
    throw new Error(json?.error || `HTTP ${resp.status}`);
  }
  return json as T;
}

export const api = {
  async health(): Promise<HealthStatus> {
    const t = tauriInvoke<HealthStatus>("engine_health");
    if (t) return t;
    return httpJson<HealthStatus>("/api/health");
  },

  async listGolden(): Promise<GoldenBuildMeta[]> {
    const t = tauriInvoke<GoldenBuildMeta[]>("list_golden");
    if (t) return t;
    const res = await httpJson<{ builds: GoldenBuildMeta[] }>("/api/golden");
    return res.builds;
  },

  async loadGolden(id: string): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("load_golden", { id });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/build/load-golden", {
      method: "POST",
      body: JSON.stringify({ id }),
    });
  },

  async loadCode(code: string, name?: string): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("load_code", { code, name });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/build/load-code", {
      method: "POST",
      body: JSON.stringify({ code, name }),
    });
  },

  async loadXml(xml: string, name?: string): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("load_xml", { xml, name });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/build/load-xml", {
      method: "POST",
      body: JSON.stringify({ xml, name }),
    });
  },

  async loadUrl(url: string, name?: string): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("load_url", { url, name });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/build/load-url", {
      method: "POST",
      body: JSON.stringify({ url, name }),
    });
  },

  async loadCharacterJson(json: string, name?: string): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("load_character_json", { json, name });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/build/load-json", {
      method: "POST",
      body: JSON.stringify({ json, name }),
    });
  },

  async oauthPrepare(clientId: string, redirectUri?: string): Promise<import("./types").OAuthAuthorizationRequest> {
    const t = tauriInvoke<import("./types").OAuthAuthorizationRequest>("oauth_prepare", {
      clientId,
      redirectUri: redirectUri || null,
    });
    if (t) return t;
    return httpJson<import("./types").OAuthAuthorizationRequest>("/api/oauth/prepare", {
      method: "POST",
      body: JSON.stringify({ clientId, redirectUri: redirectUri || undefined }),
    });
  },

  async getSnapshot(): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("get_snapshot");
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/build/snapshot");
  },

  async exportCode(): Promise<{ code: string; bytes: number }> {
    const t = tauriInvoke<{ code: string; bytes: number }>("export_code");
    if (t) return t;
    return httpJson<{ code: string; bytes: number }>("/api/build/export-code");
  },

  async exportXml(): Promise<{ xml: string }> {
    const t = tauriInvoke<{ xml: string }>("export_xml");
    if (t) return t;
    return httpJson<{ xml: string }>("/api/build/export-xml");
  },

  async exportPoe2Planner(): Promise<{ buildTable: unknown; json: string }> {
    const t = tauriInvoke<{ buildTable: unknown; json: string }>("export_poe2_planner");
    if (t) return t;
    return httpJson<{ buildTable: unknown; json: string }>("/api/build/export-poe2-planner");
  },

  async previewItem(rawText: string, slotName?: string): Promise<CachedResponse<ItemPreviewPayload>> {
    const t = tauriInvoke<CachedResponse<ItemPreviewPayload>>("preview_item", {
      rawText,
      slotName: slotName || null,
    });
    if (t) return t;
    return httpJson<CachedResponse<ItemPreviewPayload>>("/api/item/preview", {
      method: "POST",
      body: JSON.stringify({ rawText, slotName: slotName || undefined }),
    });
  },

  async equipItem(rawText: string, slotName?: string): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("equip_item", {
      rawText,
      slotName: slotName || null,
    });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/item/equip", {
      method: "POST",
      body: JSON.stringify({ rawText, slotName: slotName || undefined }),
    });
  },

  async setWeaponSet(set: number): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("set_weapon_set", { set });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/weapon-set", {
      method: "POST",
      body: JSON.stringify({ set }),
    });
  },

  async setConfig(params: Record<string, unknown>): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("set_config", { params });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/config", {
      method: "POST",
      body: JSON.stringify(params),
    });
  },

  async skillAction(params: Record<string, unknown>): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("skill_action", { params });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/skill", {
      method: "POST",
      body: JSON.stringify(params),
    });
  },

  async previewTreeNode(nodeId: number): Promise<CachedResponse<TreePreviewPayload>> {
    const t = tauriInvoke<CachedResponse<TreePreviewPayload>>("tree_preview", { nodeId });
    if (t) return t;
    return httpJson<CachedResponse<TreePreviewPayload>>("/api/tree/preview", {
      method: "POST",
      body: JSON.stringify({ nodeId }),
    });
  },

  async toggleTreeNode(nodeId: number): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("tree_toggle", { nodeId });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/tree/toggle", {
      method: "POST",
      body: JSON.stringify({ nodeId }),
    });
  },

  async ask(query: string): Promise<AskResponse> {
    const t = tauriInvoke<AskResponse>("ask", { query });
    if (t) return t;
    return httpJson<AskResponse>("/api/ask", {
      method: "POST",
      body: JSON.stringify({ query }),
    });
  },
};
