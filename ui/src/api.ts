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
      window?: {
        getCurrentWindow(): {
          onCloseRequested(handler: (event: { preventDefault(): void }) => void): Promise<() => void>;
          destroy(): Promise<void>;
        };
      };
    };
  }
}

function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> | null {
  const fn = window.__TAURI__?.core?.invoke ?? window.__TAURI_INTERNALS__?.invoke;
  if (typeof fn === "function") {
    // Tauri commands reject with plain text; every caller reads `.message`
    return fn<T>(cmd, args).catch((e: unknown) => {
      throw e instanceof Error ? e : new Error(String(e));
    });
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

  async oauthStatus(): Promise<import("./types").OAuthSessionStatus> {
    const t = tauriInvoke<import("./types").OAuthSessionStatus>("oauth_status");
    if (t) return t;
    return httpJson<import("./types").OAuthSessionStatus>("/api/oauth/status");
  },

  async oauthStartLogin(clientId?: string, openBrowser = true): Promise<import("./types").OAuthSessionStatus> {
    const t = tauriInvoke<import("./types").OAuthSessionStatus>("oauth_start_login", {
      clientId: clientId || null,
      openBrowser,
    });
    if (t) return t;
    return httpJson<import("./types").OAuthSessionStatus>("/api/oauth/start", {
      method: "POST",
      body: JSON.stringify({ clientId: clientId || undefined, openBrowser }),
    });
  },

  async oauthLogout(): Promise<import("./types").OAuthSessionStatus> {
    const t = tauriInvoke<import("./types").OAuthSessionStatus>("oauth_logout");
    if (t) return t;
    return httpJson<import("./types").OAuthSessionStatus>("/api/oauth/logout", { method: "POST" });
  },

  async oauthListCharacters(): Promise<{ characters: import("./types").PoeCharacterSummary[] }> {
    const t = tauriInvoke<{ characters: import("./types").PoeCharacterSummary[] }>("oauth_list_characters");
    if (t) return t;
    return httpJson<{ characters: import("./types").PoeCharacterSummary[] }>("/api/oauth/characters");
  },

  async oauthImportCharacter(characterName: string): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("oauth_import_character", { characterName });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/oauth/import-character", {
      method: "POST",
      body: JSON.stringify({ characterName }),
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

  async getTreeStatic(): Promise<import("./types").TreeStaticPayload> {
    const t = tauriInvoke<import("./types").TreeStaticPayload>("get_tree_static");
    if (t) return t;
    return httpJson<import("./types").TreeStaticPayload>("/api/tree/static");
  },

  async previewTreeNode(nodeId: number): Promise<CachedResponse<TreePreviewPayload>> {
    const t = tauriInvoke<CachedResponse<TreePreviewPayload>>("tree_preview", { nodeId });
    if (t) return t;
    return httpJson<CachedResponse<TreePreviewPayload>>("/api/tree/preview", {
      method: "POST",
      body: JSON.stringify({ nodeId }),
    });
  },

  async toggleTreeNode(nodeId: number, allocMode?: number): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("tree_toggle", {
      nodeId,
      allocMode: allocMode ?? null,
    });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/tree/toggle", {
      method: "POST",
      body: JSON.stringify({ nodeId, allocMode }),
    });
  },

  async treeSetAllocMode(allocMode: number): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("tree_set_alloc_mode", { allocMode });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/tree/alloc-mode", {
      method: "POST",
      body: JSON.stringify({ allocMode }),
    });
  },

  async treeSetAttribute(nodeId: number, attribute: string, allocMode?: number): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("tree_set_attribute", {
      nodeId,
      attribute,
      allocMode: allocMode ?? null,
    });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/tree/attribute", {
      method: "POST",
      body: JSON.stringify({ nodeId, attribute, allocMode }),
    });
  },

  async treeSetQuestVariant(nodeId: number, effectId: number): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("tree_set_quest_variant", { nodeId, effectId });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/tree/quest-variant", {
      method: "POST",
      body: JSON.stringify({ nodeId, effectId }),
    });
  },

  async treePowerReport(
    stat: string = "CombinedDPS",
    maxDepth = 4,
    limit = 15
  ): Promise<CachedResponse<import("./types").TreePowerReport>> {
    const t = tauriInvoke<CachedResponse<import("./types").TreePowerReport>>("tree_power_report", {
      stat,
      maxDepth,
      limit,
    });
    if (t) return t;
    return httpJson<CachedResponse<import("./types").TreePowerReport>>("/api/tree/power-report", {
      method: "POST",
      body: JSON.stringify({ stat, maxDepth, limit }),
    });
  },

  async newBlankBuild(classId: number, name: string): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("new_blank_build", { classId, name });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/build/new", {
      method: "POST",
      body: JSON.stringify({ classId, name }),
    });
  },

  async setCharacter(params: {
    name?: string;
    level?: number;
    classId?: number;
    ascendClassId?: number;
  }): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("set_character", { params });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/build/character", {
      method: "POST",
      body: JSON.stringify(params),
    });
  },

  async setLoadout(params: {
    name?: string;
    specIndex?: number;
    skillSetId?: number;
    itemSetId?: number;
    configSetId?: number;
  }): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("set_loadout", { params });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/build/loadout", {
      method: "POST",
      body: JSON.stringify(params),
    });
  },

  async undo(steps = 1): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("build_undo", { steps });
    if (t) return t;
    return httpJson<BuildSnapshot>(`/api/build/undo?steps=${steps}`, { method: "POST" });
  },

  async redo(): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("build_redo");
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/build/redo", { method: "POST" });
  },

  async libraryList(): Promise<import("./types").LibraryState> {
    const t = tauriInvoke<import("./types").LibraryState>("library_list");
    if (t) return t;
    return httpJson<import("./types").LibraryState>("/api/library");
  },

  async librarySave(
    relPath: string,
    name?: string
  ): Promise<{ saved: import("./types").SavedBuildMeta; library: import("./types").LibraryState }> {
    const t = tauriInvoke<{ saved: import("./types").SavedBuildMeta; library: import("./types").LibraryState }>(
      "library_save",
      { relPath, name: name ?? null }
    );
    if (t) return t;
    return httpJson("/api/library/save", {
      method: "POST",
      body: JSON.stringify({ relPath, name }),
    });
  },

  async libraryOpen(relPath: string): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("library_open", { relPath });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/library/open", {
      method: "POST",
      body: JSON.stringify({ relPath }),
    });
  },

  async libraryOpenPob2(relPath: string): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("library_open_pob2", { relPath });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/library/open-pob2", {
      method: "POST",
      body: JSON.stringify({ relPath }),
    });
  },

  async libraryDelete(relPath: string): Promise<import("./types").LibraryState> {
    const t = tauriInvoke<import("./types").LibraryState>("library_delete", { relPath });
    if (t) return t;
    return httpJson<import("./types").LibraryState>("/api/library/delete", {
      method: "POST",
      body: JSON.stringify({ relPath }),
    });
  },

  async libraryDuplicate(relPath: string, newName?: string): Promise<import("./types").LibraryState> {
    const t = tauriInvoke<import("./types").LibraryState>("library_duplicate", {
      relPath,
      newName: newName ?? null,
    });
    if (t) return t;
    return httpJson<import("./types").LibraryState>("/api/library/duplicate", {
      method: "POST",
      body: JSON.stringify({ relPath, newName }),
    });
  },

  async libraryCreateFolder(relFolder: string): Promise<import("./types").LibraryState> {
    const t = tauriInvoke<import("./types").LibraryState>("library_create_folder", { relFolder });
    if (t) return t;
    return httpJson<import("./types").LibraryState>("/api/library/folder", {
      method: "POST",
      body: JSON.stringify({ relFolder }),
    });
  },

  async libraryImportPob2(
    sourceDir?: string
  ): Promise<{ import: import("./types").Pob2ImportResult; library: import("./types").LibraryState }> {
    const t = tauriInvoke<{ import: import("./types").Pob2ImportResult; library: import("./types").LibraryState }>(
      "library_import_pob2",
      { sourceDir: sourceDir || null }
    );
    if (t) return t;
    return httpJson("/api/library/import-pob2", {
      method: "POST",
      body: JSON.stringify({ sourceDir: sourceDir || undefined }),
    });
  },

  async librarySetFolder(customDir: string | null): Promise<import("./types").LibraryState> {
    const t = tauriInvoke<import("./types").LibraryState>("library_set_folder", { customDir });
    if (t) return t;
    return httpJson<import("./types").LibraryState>("/api/library/set-folder", {
      method: "POST",
      body: JSON.stringify({ customDir }),
    });
  },

  async libraryRename(oldRelPath: string, newRelPath: string): Promise<import("./types").LibraryState> {
    const t = tauriInvoke<import("./types").LibraryState>("library_rename", {
      oldRelPath,
      newRelPath,
    });
    if (t) return t;
    return httpJson<import("./types").LibraryState>("/api/library/rename", {
      method: "POST",
      body: JSON.stringify({ oldRelPath, newRelPath }),
    });
  },

  async manageSets(params: Record<string, unknown>): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("manage_sets", { params });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/build/manage-sets", {
      method: "POST",
      body: JSON.stringify(params),
    });
  },

  async sharePobbin(): Promise<{ url: string; bytes: number }> {
    const t = tauriInvoke<{ url: string; bytes: number }>("share_pobbin");
    if (t) return t;
    return httpJson<{ url: string; bytes: number }>("/api/build/share-pobbin", {
      method: "POST",
    });
  },

  async listGemsRanked(params: Record<string, unknown>): Promise<import("./types").RankedGemsResponse> {
    const t = tauriInvoke<import("./types").RankedGemsResponse>("list_gems_ranked", { params });
    if (t) return t;
    return httpJson<import("./types").RankedGemsResponse>("/api/skills/gems-ranked", {
      method: "POST",
      body: JSON.stringify(params),
    });
  },

  async searchUniquesRanked(params: Record<string, unknown>): Promise<import("./types").RankedUniquesResponse> {
    const t = tauriInvoke<import("./types").RankedUniquesResponse>("search_uniques_ranked", { params });
    if (t) return t;
    return httpJson<import("./types").RankedUniquesResponse>("/api/items/uniques", {
      method: "POST",
      body: JSON.stringify(params),
    });
  },

  async crafterCatalog(params: Record<string, unknown>): Promise<import("./types").CrafterCatalog> {
    const t = tauriInvoke<import("./types").CrafterCatalog>("crafter_catalog", { params });
    if (t) return t;
    return httpJson<import("./types").CrafterCatalog>("/api/items/crafter-catalog", {
      method: "POST",
      body: JSON.stringify(params),
    });
  },

  async crafterBuildItem(params: Record<string, unknown>): Promise<{
    rawText: string;
    item: import("./types").BenchItem;
    equippedItem?: import("./types").BenchItem | null;
    reqWarnings?: string[];
    slotName?: string;
    base?: import("./types").Vitals;
    preview?: import("./types").Vitals;
    deltas?: import("./types").Deltas;
    snapshot?: BuildSnapshot;
  }> {
    const t = tauriInvoke<any>("crafter_build_item", { params });
    if (t) return t;
    return httpJson("/api/items/crafter-build", {
      method: "POST",
      body: JSON.stringify(params),
    });
  },

  async itemBenchAction(params: Record<string, unknown>): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("item_bench_action", { params });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/items/bench", {
      method: "POST",
      body: JSON.stringify(params),
    });
  },

  async getCalcsOverview(): Promise<import("./types").CalcsOverview> {
    const t = tauriInvoke<import("./types").CalcsOverview>("get_calcs_overview");
    if (t) return t;
    return httpJson<import("./types").CalcsOverview>("/api/calcs/overview");
  },

  async getStatBreakdown(stat: string): Promise<import("./types").StatBreakdown> {
    const t = tauriInvoke<import("./types").StatBreakdown>("get_stat_breakdown", { stat });
    if (t) return t;
    return httpJson<import("./types").StatBreakdown>("/api/calcs/breakdown", {
      method: "POST",
      body: JSON.stringify({ stat }),
    });
  },

  async compareLoad(
    source: string,
    value: string,
    name?: string,
    mode?: "normalized" | "as_saved"
  ): Promise<import("./types").CompareReport> {
    const t = tauriInvoke<import("./types").CompareReport>("compare_load", {
      source,
      value,
      name: name ?? null,
      mode: mode ?? "normalized",
    });
    if (t) return t;
    return httpJson<import("./types").CompareReport>("/api/compare/load", {
      method: "POST",
      body: JSON.stringify({ source, value, name, mode: mode ?? "normalized" }),
    });
  },

  async compareCurrent(mode?: "normalized" | "as_saved"): Promise<import("./types").CompareReport> {
    const t = tauriInvoke<import("./types").CompareReport>("compare_current", {
      mode: mode ?? null,
    });
    if (t) return t;
    const qs = mode ? `?mode=${encodeURIComponent(mode)}` : "";
    return httpJson<import("./types").CompareReport>(`/api/compare/current${qs}`);
  },

  /** Why one build is ahead, for the builds of the last comparison */
  async compareSources(): Promise<{ mine: import("./types").DamageSources; reference: import("./types").DamageSources }> {
    type R = { mine: import("./types").DamageSources; reference: import("./types").DamageSources };
    const t = tauriInvoke<R>("compare_sources");
    if (t) return t;
    return httpJson<R>("/api/compare/sources");
  },

  async damageSources(): Promise<import("./types").DamageSources> {
    const params = { mode: "sources" };
    const t = tauriInvoke<import("./types").DamageSources>("support_plan", { params });
    if (t) return t;
    return httpJson<import("./types").DamageSources>("/api/build/support-plan", { method: "POST", body: JSON.stringify(params) });
  },

  async compareClear(): Promise<void> {
    const t = tauriInvoke("compare_clear");
    if (t) {
      await t;
      return;
    }
    await httpJson("/api/compare/clear", { method: "POST" });
  },

  async tradeSuggestSlot(params: Record<string, unknown>): Promise<import("./types").TradeSlotSuggestion> {
    const t = tauriInvoke<import("./types").TradeSlotSuggestion>("trade_suggest_slot", { params });
    if (t) return t;
    return httpJson<import("./types").TradeSlotSuggestion>("/api/trade/suggest", {
      method: "POST",
      body: JSON.stringify(params),
    });
  },

  async tradeGenerateQuery(params: Record<string, unknown>): Promise<import("./types").TradeQueryResult> {
    const t = tauriInvoke<import("./types").TradeQueryResult>("trade_generate_query", { params });
    if (t) return t;
    return httpJson<import("./types").TradeQueryResult>("/api/trade/query", {
      method: "POST",
      body: JSON.stringify(params),
    });
  },

  async tradeBuySimilar(params: Record<string, unknown>): Promise<import("./types").TradeQueryResult> {
    const t = tauriInvoke<import("./types").TradeQueryResult>("trade_buy_similar", { params });
    if (t) return t;
    return httpJson<import("./types").TradeQueryResult>("/api/trade/buy-similar", {
      method: "POST",
      body: JSON.stringify(params),
    });
  },

  async configSearchMods(query: string): Promise<{
    query: string;
    mods: Array<{ line: string; raw: string; source: string; affixType: string }>;
  }> {
    const t = tauriInvoke<any>("config_search_mods", { query });
    if (t) return t;
    return httpJson("/api/config/search-mods", {
      method: "POST",
      body: JSON.stringify({ query }),
    });
  },

  async partyAction(params: Record<string, unknown>): Promise<any> {
    const t = tauriInvoke<any>("party_action", { params });
    if (t) return t;
    return httpJson("/api/party", {
      method: "POST",
      body: JSON.stringify(params),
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

  async oauthResyncCharacter(opts: {
    characterName?: string;
    syncTree: boolean;
    syncItems: boolean;
    syncJewels: boolean;
    syncSkills: boolean;
  }): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("oauth_resync_character", {
      characterName: opts.characterName ?? null,
      syncTree: opts.syncTree,
      syncItems: opts.syncItems,
      syncJewels: opts.syncJewels,
      syncSkills: opts.syncSkills,
    });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/oauth/resync", {
      method: "POST",
      body: JSON.stringify(opts),
    });
  },

  async mergeCharacterJson(params: Record<string, unknown>): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("merge_character_json", { params });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/build/merge-json", {
      method: "POST",
      body: JSON.stringify(params),
    });
  },

  async treeMigrateVersion(version?: string): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("tree_migrate_version", { version: version ?? null });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/tree/migrate", {
      method: "POST",
      body: JSON.stringify({ version }),
    });
  },

  async treeSocketJewelPreview(nodeId: number): Promise<import("./types").TreeJewelPreviewResponse> {
    const t = tauriInvoke<import("./types").TreeJewelPreviewResponse>("tree_socket_jewel_preview", { nodeId });
    if (t) return t;
    return httpJson<import("./types").TreeJewelPreviewResponse>("/api/tree/jewel-preview", {
      method: "POST",
      body: JSON.stringify({ nodeId }),
    });
  },

  async coachAnalyze(): Promise<import("./types").CoachReport> {
    const t = tauriInvoke<import("./types").CoachReport>("coach_analyze");
    if (t) return t;
    return httpJson<import("./types").CoachReport>("/api/build/coach");
  },

  async survivalFixes(): Promise<import("./types").SurvivalFixes> {
    const t = tauriInvoke<import("./types").SurvivalFixes>("survival_fixes");
    if (t) return t;
    return httpJson<import("./types").SurvivalFixes>("/api/build/survival-fixes");
  },

  async budgetPlan(params: Record<string, unknown>): Promise<import("./types").BudgetPlan> {
    const t = tauriInvoke<import("./types").BudgetPlan>("budget_plan", { params });
    if (t) return t;
    return httpJson<import("./types").BudgetPlan>("/api/build/budget-plan", {
      method: "POST",
      body: JSON.stringify(params),
    });
  },

  /** One step of the guided new build, or the leveling stages. */
  async wizard(params: Record<string, unknown>): Promise<import("./types").WizardSnapshot> {
    const t = tauriInvoke<import("./types").WizardSnapshot>("wizard", { params });
    if (t) return t;
    return httpJson<import("./types").WizardSnapshot>("/api/build/wizard", { method: "POST", body: JSON.stringify(params) });
  },

  /** `start`, `status` and `stop` answer with a status, `use` with the build it put in. */
  async longFight<T = import("./types").LongFightStatus>(params: Record<string, unknown>): Promise<T> {
    const t = tauriInvoke<T>("long_fight", { params });
    if (t) return t;
    return httpJson<T>("/api/build/long-fight", { method: "POST", body: JSON.stringify(params) });
  },

  async wizardSkills(kind: string): Promise<{ skills: import("./types").WizardSkill[]; level: number }> {
    const params = { op: "skills", kind };
    const t = tauriInvoke<{ skills: import("./types").WizardSkill[]; level: number }>("wizard", { params });
    if (t) return t;
    return httpJson<{ skills: import("./types").WizardSkill[]; level: number }>("/api/build/wizard", { method: "POST", body: JSON.stringify(params) });
  },

  async supportSwaps(params: { lineage: boolean; groupIndex: number; replaceUnseen: boolean }): Promise<import("./types").SupportSwaps> {
    const t = tauriInvoke<import("./types").SupportSwaps>("support_swaps", { params });
    if (t) return t;
    return httpJson<import("./types").SupportSwaps>("/api/build/support-swaps", {
      method: "POST",
      body: JSON.stringify(params),
    });
  },

  async gemInfo(gemId: string): Promise<import("./types").GemInfo> {
    const t = tauriInvoke<import("./types").GemInfo>("gem_info", { gemId });
    if (t) return t;
    return httpJson<import("./types").GemInfo>("/api/gem/info", { method: "POST", body: JSON.stringify({ gemId }) });
  },

  /** `check` only reads what the build has. Without it, it searches. Nothing in the build changes. */
  async supportPlan(params: import("./types").SupportPlanRequest): Promise<import("./types").SupportPlan> {
    const t = tauriInvoke<import("./types").SupportPlan>("support_plan", { params });
    if (t) return t;
    return httpJson<import("./types").SupportPlan>("/api/build/support-plan", { method: "POST", body: JSON.stringify(params) });
  },

  async supportCheck(parryEvery: number | false): Promise<import("./types").SupportCheck> {
    const params = { mode: "check", parryEvery };
    const t = tauriInvoke<import("./types").SupportCheck>("support_plan", { params });
    if (t) return t;
    return httpJson<import("./types").SupportCheck>("/api/build/support-plan", { method: "POST", body: JSON.stringify(params) });
  },

  /** `neutral` holds every temporary setting, switched off. */
  async averageSettings(neutral: Record<string, unknown>): Promise<import("./types").AverageSettings> {
    const params = { mode: "average", neutral };
    const t = tauriInvoke<import("./types").AverageSettings>("support_plan", { params });
    if (t) return t;
    return httpJson<import("./types").AverageSettings>("/api/build/support-plan", { method: "POST", body: JSON.stringify(params) });
  },

  async defenceAdvice(refunds: number): Promise<import("./types").DefenceAdvice> {
    const params = { mode: "defence", refunds };
    const t = tauriInvoke<import("./types").DefenceAdvice>("build_advice", { params });
    if (t) return t;
    return httpJson<import("./types").DefenceAdvice>("/api/build/advice", { method: "POST", body: JSON.stringify(params) });
  },

  async actGuide(): Promise<import("./types").ActGuide> {
    const params = { mode: "guide" };
    const t = tauriInvoke<import("./types").ActGuide>("build_advice", { params });
    if (t) return t;
    return httpJson<import("./types").ActGuide>("/api/build/advice", { method: "POST", body: JSON.stringify(params) });
  },

  async treePlan(params: { goal: string; points: number; refunds: number }): Promise<import("./types").TreePlans> {
    const t = tauriInvoke<import("./types").TreePlans>("tree_plan", { params });
    if (t) return t;
    return httpJson<import("./types").TreePlans>("/api/tree/plan", { method: "POST", body: JSON.stringify(params) });
  },

  async treeApplyPlan(params: { refunds: number[]; adds: number[] }): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("tree_apply_plan", { params });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/tree/apply-plan", { method: "POST", body: JSON.stringify(params) });
  },

  async sandbox(op: "begin" | "apply" | "discard" | "copy"): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("sandbox", { op });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/build/sandbox", { method: "POST", body: JSON.stringify({ op }) });
  },

  async guidesList(refresh = false): Promise<import("./types").GuidesState> {
    const t = tauriInvoke<import("./types").GuidesState>("guides_list", { refresh });
    if (t) return t;
    return httpJson<import("./types").GuidesState>(`/api/guides${refresh ? "?refresh=1" : ""}`);
  },

  async guidesPinUrl(url: string, title?: string): Promise<import("./types").GuideEntry> {
    const t = tauriInvoke<import("./types").GuideEntry>("guides_pin_url", {
      url,
      title: title ?? null,
    });
    if (t) return t;
    return httpJson<import("./types").GuideEntry>("/api/guides/pin", {
      method: "POST",
      body: JSON.stringify({ url, title }),
    });
  },

  async guidesUnpin(id: string): Promise<void> {
    const t = tauriInvoke("guides_unpin", { id });
    if (t) {
      await t;
      return;
    }
    await httpJson("/api/guides/unpin", {
      method: "POST",
      body: JSON.stringify({ id }),
    });
  },

  async guidesRefreshPinned(id: string): Promise<import("./types").GuideEntry> {
    const t = tauriInvoke<import("./types").GuideEntry>("guides_refresh_pinned", { id });
    if (t) return t;
    return httpJson<import("./types").GuideEntry>("/api/guides/refresh", {
      method: "POST",
      body: JSON.stringify({ id }),
    });
  },

  async guidesOpenCopy(id: string): Promise<BuildSnapshot> {
    const t = tauriInvoke<BuildSnapshot>("guides_open_copy", { id });
    if (t) return t;
    return httpJson<BuildSnapshot>("/api/guides/open", {
      method: "POST",
      body: JSON.stringify({ id }),
    });
  },

  async openExternalUrl(url: string): Promise<void> {
    const t = tauriInvoke<{ ok: boolean; opened: boolean }>("open_external_url", { url });
    if (t) {
      const res = await t;
      if (!res.opened) window.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  },

  async checkAppUpdate(): Promise<import("./types").UpdateCheckResult> {
    const t = tauriInvoke<import("./types").UpdateCheckResult>("check_app_update");
    if (t) return t;
    return httpJson<import("./types").UpdateCheckResult>("/api/app/update-check");
  },
};
