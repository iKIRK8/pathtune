import type {
  TreeAscendancyBg,
  TreeClassMeta,
  TreeDynamicState,
  TreeEdge,
  TreeGroup,
  TreeJewelSocket,
  TreeNode,
  TreePowerEntry,
  TreePowerReport,
  TreeStaticNode,
  TreeStaticPayload,
  TreeWatermark,
} from "./types";

export interface TreeCanvasOptions {
  onHoverNode: (node: TreeNode | null) => void;
  onClickNode: (node: TreeNode) => void;
}

type FrameRect = [number, number, number, number];

export class TreeCanvasController {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private staticTree: TreeStaticPayload | null = null;
  private curClassId = 0;
  private curAscendClassId = 0;
  private curAscendName = "";
  private visibleNodes: TreeNode[] = [];
  private visibleGroups: TreeGroup[] = [];
  private visibleWatermarks: TreeWatermark[] = [];
  private visibleEdges: TreeEdge[] = [];
  private allocGroups = new Set<number>();
  private nodeMap = new Map<number, TreeNode>();
  private jewelSockets = new Map<number, TreeJewelSocket>();
  private jewelRadii = new Map<number, number>();
  private heatmapScores: Record<string, number> = {};
  private heatmapTop = new Map<number, TreePowerEntry>();
  private heatmapTrailIds = new Set<number>();
  private previewPathIds = new Set<number>();
  private diffOnlyMine = new Set<number>();
  private diffOnlyRef = new Set<number>();
  private searchTerms: string[] = [];
  private searchMatchIds: number[] = [];
  private searchMatchSet = new Set<number>();
  private searchCursor = -1;
  private hoveredId: number | null = null;
  private cx = 0;
  private cy = 0;
  private scale = 0.12;
  private dragging = false;
  private dragMoved = false;
  private lastX = 0;
  private lastY = 0;
  private opts: TreeCanvasOptions;
  private ro: ResizeObserver;

  private backdropMode: "obsidian" | "paper" = "obsidian";
  private centerAscendancy = true;
  private lastDynamicTree: TreeDynamicState | null = null;

  private atlasLoadedVer = "";
  private atlasTileSize = 64;
  private atlasIcons = new Map<string, [number, number]>();
  private atlasIconsLower = new Map<string, [number, number]>();
  private atlasFrames = new Map<string, FrameRect>();
  private atlasFramesLower = new Map<string, FrameRect>();
  private atlasImg: HTMLImageElement | null = null;
  private framesImg: HTMLImageElement | null = null;

  constructor(canvas: HTMLCanvasElement, opts: TreeCanvasOptions) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas unavailable");
    this.ctx = ctx;
    this.opts = opts;

    try {
      const savedBg = localStorage.getItem("pathtune-tree-bg");
      if (savedBg === "paper" || savedBg === "obsidian") {
        this.backdropMode = savedBg;
      } else {
        this.backdropMode = document.documentElement.dataset.theme === "dark" ? "obsidian" : "paper";
      }
      const savedAsc = localStorage.getItem("pathtune-tree-asc-pos");
      if (savedAsc === "outer") {
        this.centerAscendancy = false;
      }
    } catch {
      // ignore storage errors
    }

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.bindEvents();
    this.resize();
  }

  public getBackdropMode(): "obsidian" | "paper" {
    return this.backdropMode;
  }

  public setBackdropMode(mode: "obsidian" | "paper"): void {
    this.backdropMode = mode;
    try {
      localStorage.setItem("pathtune-tree-bg", mode);
    } catch {
      // ignore storage errors
    }
    this.draw();
  }

  public getCenterAscendancy(): boolean {
    return this.centerAscendancy;
  }

  public setCenterAscendancy(center: boolean): void {
    this.centerAscendancy = center;
    try {
      localStorage.setItem("pathtune-tree-asc-pos", center ? "center" : "outer");
    } catch {
      // ignore storage errors
    }
    if (this.staticTree && this.lastDynamicTree) {
      this.setData(this.staticTree, this.lastDynamicTree, this.curAscendName, false);
    } else {
      this.draw();
    }
  }

  private getAscendancyCenterOffset(): [number, number] {
    if (!this.centerAscendancy || !this.staticTree || !this.curAscendName) {
      return [0, 0];
    }
    const classes = this.staticTree.classes || [];
    const curClass = classes.find((c) => c.id === this.curClassId) || classes[0];
    const cbg = curClass?.bg;
    let abg: TreeAscendancyBg | null | undefined = null;
    for (const cls of classes) {
      const found = cls.ascendancies.find((a) => a.name === this.curAscendName);
      if (found?.bg) {
        abg = found.bg;
        break;
      }
    }
    if (!abg) return [0, 0];
    const targetX = cbg ? cbg.x : 0;
    const targetY = cbg ? cbg.y : 0;
    return [targetX - abg.x, targetY - abg.y];
  }

  private ensureAtlas(treeVersion: string): void {
    const ver = treeVersion || "1_0";
    if (this.atlasLoadedVer === ver) return;
    this.atlasLoadedVer = ver;
    fetch(`/tree-assets/${ver}/manifest.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then((m) => {
        if (!m) return;
        this.atlasTileSize = Number(m.tileSize) || 64;
        if (m.icons) {
          this.atlasIcons.clear();
          this.atlasIconsLower.clear();
          for (const [k, coords] of Object.entries(m.icons as Record<string, [number, number]>)) {
            this.atlasIcons.set(k, coords);
            this.atlasIconsLower.set(k.toLowerCase(), coords);
          }
        }
        if (m.frames) {
          this.atlasFrames.clear();
          this.atlasFramesLower.clear();
          for (const [k, rect] of Object.entries(m.frames as Record<string, FrameRect>)) {
            this.atlasFrames.set(k, rect);
            this.atlasFramesLower.set(k.toLowerCase(), rect);
          }
        }
        if (m.atlas) {
          const img = new Image();
          img.onload = () => {
            this.atlasImg = img;
            this.draw();
          };
          img.src = m.atlas.startsWith("/") ? m.atlas : `/tree-assets/${ver}/${m.atlas}`;
        }
        if (m.framesAtlas) {
          const fimg = new Image();
          fimg.onload = () => {
            this.framesImg = fimg;
            this.draw();
          };
          fimg.src = m.framesAtlas.startsWith("/") ? m.framesAtlas : `/tree-assets/${ver}/${m.framesAtlas}`;
        }
      })
      .catch(() => {
        // Vector fallback remains active if icon/frame atlases are absent
      });
  }

  private lookupIcon(key: string | undefined): [number, number] | undefined {
    if (!key) return undefined;
    return this.atlasIcons.get(key) ?? this.atlasIconsLower.get(key.toLowerCase());
  }

  private lookupFrame(key: string | undefined): FrameRect | undefined {
    if (!key) return undefined;
    return this.atlasFrames.get(key) ?? this.atlasFramesLower.get(key.toLowerCase());
  }

  private drawFrameSprite(
    name: string | undefined,
    cx: number,
    cy: number,
    destW: number,
    destH: number,
    alpha = 1,
    angleRad = 0
  ): boolean {
    if (!name || !this.framesImg || !this.framesImg.complete) return false;
    const rect = this.lookupFrame(name);
    if (!rect) return false;
    const [sx, sy, sw, sh] = rect;
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = alpha;
    if (angleRad !== 0) {
      ctx.translate(cx, cy);
      ctx.rotate(angleRad);
      ctx.drawImage(this.framesImg, sx, sy, sw, sh, -destW / 2, -destH / 2, destW, destH);
    } else {
      ctx.drawImage(this.framesImg, sx, sy, sw, sh, cx - destW / 2, cy - destH / 2, destW, destH);
    }
    ctx.restore();
    return true;
  }

  private drawIconSprite(
    name: string | undefined,
    cx: number,
    cy: number,
    destSize: number,
    alpha = 1,
    clipCircle = true
  ): boolean {
    if (!name || !this.atlasImg || !this.atlasImg.complete) return false;
    const coords = this.lookupIcon(name);
    if (!coords) return false;
    const [col, row] = coords;
    const ts = this.atlasTileSize;
    const half = destSize / 2;
    const ctx = this.ctx;
    ctx.save();
    if (clipCircle) {
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(1.5, half * 0.96), 0, Math.PI * 2);
      ctx.clip();
    }
    ctx.globalAlpha = alpha;
    ctx.drawImage(this.atlasImg, col * ts, row * ts, ts, ts, cx - half, cy - half, destSize, destSize);
    ctx.restore();
    return true;
  }

  public setData(
    staticTree: TreeStaticPayload,
    dynamicTree: TreeDynamicState,
    ascendClassName: string,
    shouldFit = false
  ): void {
    this.ensureAtlas(staticTree.treeVersion);
    this.staticTree = staticTree;
    this.lastDynamicTree = dynamicTree;
    this.curClassId = dynamicTree.classId;
    this.curAscendClassId = dynamicTree.ascendClassId;
    this.curAscendName = ascendClassName && ascendClassName !== "None" ? ascendClassName : "";

    const [ascDx, ascDy] = this.getAscendancyCenterOffset();
    const hiddenSet = new Set<number>(dynamicTree.hiddenNodes || []);

    const allocMap = new Map<number, number>();
    for (const a of dynamicTree.allocNodes) {
      allocMap.set(a.id, a.allocMode || 0);
    }

    this.jewelRadii.clear();
    this.jewelSockets.clear();
    for (const j of dynamicTree.jewels || []) {
      this.jewelSockets.set(j.nodeId, j);
      if (j.radius > 0) this.jewelRadii.set(j.nodeId, j.radius);
    }

    this.visibleNodes = [];
    this.nodeMap.clear();
    this.allocGroups.clear();
    const ascFilter = this.curAscendName;

    for (const sn of staticTree.nodes) {
      if (hiddenSet.has(sn.id)) continue;
      if (sn.isAscendancy && (!ascFilter || sn.ascendancyName !== ascFilter)) {
        continue;
      }
      const ov = dynamicTree.overrides?.[String(sn.id)];
      const alloc = allocMap.has(sn.id);
      let resolvedIcon = ov?.icon || sn.icon;
      if (ov && (!resolvedIcon || resolvedIcon === sn.icon) && sn.options) {
        const matchedOpt = sn.options.find((o) => o.id === ov.effectId || o.name === ov.name);
        if (matchedOpt?.icon) resolvedIcon = matchedOpt.icon;
      }
      const isCurAsc = sn.isAscendancy && sn.ascendancyName === ascFilter;
      const merged: TreeNode = {
        ...sn,
        x: isCurAsc ? sn.x + ascDx : sn.x,
        y: isCurAsc ? sn.y + ascDy : sn.y,
        name: ov?.name || sn.name,
        icon: resolvedIcon,
        sd: ov?.sd && ov.sd.length > 0 ? ov.sd : sn.sd,
        alloc,
        allocMode: allocMap.get(sn.id) ?? 0,
      };
      if (alloc && merged.group) {
        this.allocGroups.add(merged.group);
      }
      this.visibleNodes.push(merged);
      this.nodeMap.set(merged.id, merged);
    }

    this.visibleGroups = staticTree.groups
      .filter((g) => !g.isAscendancy || (ascFilter !== "" && g.ascendancyName === ascFilter))
      .map((g) =>
        g.isAscendancy && g.ascendancyName === ascFilter
          ? { ...g, x: g.x + ascDx, y: g.y + ascDy }
          : g
      );

    this.visibleWatermarks = (staticTree.watermarks || [])
      .filter((wm) => !wm.isAscendancy || (ascFilter !== "" && wm.ascendancyName === ascFilter))
      .map((wm) =>
        wm.isAscendancy && wm.ascendancyName === ascFilter
          ? { ...wm, x: wm.x + ascDx, y: wm.y + ascDy }
          : wm
      );

    this.visibleEdges = [];
    for (const e of staticTree.edges) {
      const a = this.nodeMap.get(e[0]);
      const b = this.nodeMap.get(e[1]);
      if (!a || !b) continue;
      if (a.type === "ClassStart" || b.type === "ClassStart") continue;
      if (a.isAscendancy !== b.isAscendancy) continue;
      if (a.isAscendancy && e.length === 7 && (ascDx !== 0 || ascDy !== 0)) {
        this.visibleEdges.push([e[0], e[1], e[2] + ascDx, e[3] + ascDy, e[4], e[5], e[6]]);
      } else {
        this.visibleEdges.push(e);
      }
    }
    this.recomputeSearchMatches();

    if (shouldFit) this.fitAllocated();
    else this.draw();
  }

  public setHeatmap(scores: Record<string, number>): void {
    this.heatmapScores = scores || {};
    this.heatmapTop.clear();
    this.heatmapTrailIds.clear();
    this.draw();
  }

  public setHeatmapReport(report: TreePowerReport | null): void {
    this.heatmapScores = report?.scores ? { ...report.scores } : {};
    this.heatmapTop.clear();
    this.heatmapTrailIds.clear();
    if (report && Array.isArray(report.top)) {
      report.top.forEach((entry, idx) => {
        const rankedEntry = { ...entry, rank: entry.rank || idx + 1 };
        this.heatmapTop.set(entry.nodeId, rankedEntry);
        if (this.heatmapScores[String(entry.nodeId)] === undefined) {
          this.heatmapScores[String(entry.nodeId)] = Math.max(0.25, 1 - idx * 0.06);
        }
        if (idx < 8 && Array.isArray(entry.pathIds)) {
          for (const pid of entry.pathIds) {
            this.heatmapTrailIds.add(pid);
          }
        }
      });
    }
    this.draw();
  }

  public fitHeatmap(): void {
    const pool: TreeStaticNode[] = [];
    for (const n of this.visibleNodes) {
      if (n.type === "ClassStart") continue;
      if ((n.alloc && !n.isAscendancy) || this.heatmapTop.has(n.id)) {
        pool.push(n);
      }
    }
    if (pool.length >= 2) {
      this.fitNodes(pool, 1.32, 0.24);
    } else {
      this.fitAllocated();
    }
  }

  public setCompareDiff(onlyInMine: number[], onlyInRef: number[]): void {
    this.diffOnlyMine = new Set(onlyInMine || []);
    this.diffOnlyRef = new Set(onlyInRef || []);
    this.draw();
  }

  public setPreviewPath(ids: number[]): void {
    this.previewPathIds = new Set(ids);
    this.draw();
  }

  private parseSearchTerms(query: string): string[] {
    const terms: string[] = [];
    const re = /"([^"]+)"|(\S+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(query)) !== null) {
      const tok = (m[1] ?? m[2] ?? "").trim().toLowerCase();
      if (tok) terms.push(tok);
    }
    return terms;
  }

  private recomputeSearchMatches(): void {
    this.searchMatchIds = [];
    this.searchMatchSet.clear();
    if (this.searchTerms.length === 0) {
      this.searchCursor = -1;
      return;
    }
    for (const n of this.visibleNodes) {
      if (n.type === "ClassStart" || n.type === "AscendClassStart") continue;
      const hay = `${n.name} ${n.sd.join(" ")}`.toLowerCase();
      if (this.searchTerms.every((t) => hay.includes(t))) {
        this.searchMatchIds.push(n.id);
        this.searchMatchSet.add(n.id);
      }
    }
    if (this.searchMatchIds.length === 0) {
      this.searchCursor = -1;
    } else if (this.searchCursor >= this.searchMatchIds.length) {
      this.searchCursor = 0;
    }
  }

  public setSearch(query: string): void {
    this.searchTerms = this.parseSearchTerms(query);
    this.searchCursor = -1;
    this.recomputeSearchMatches();
    this.draw();
  }

  public getSearchMatches(): { total: number; cursor: number; ids: number[] } {
    return {
      total: this.searchMatchIds.length,
      cursor: this.searchCursor,
      ids: this.searchMatchIds,
    };
  }

  /** Keystones and notables first, then names that match, then the rest. */
  public getSearchResults(limit: number): TreeNode[] {
    const rank = (n: TreeNode) => (n.type === "Keystone" ? 0 : n.type === "Notable" ? 1 : 2);
    const named = (n: TreeNode) => (this.searchTerms.every((t) => n.name.toLowerCase().includes(t)) ? 0 : 1);
    return this.searchMatchIds
      .map((id) => this.nodeMap.get(id))
      .filter((n): n is TreeNode => Boolean(n))
      .sort((a, b) => rank(a) - rank(b) || named(a) - named(b) || a.name.localeCompare(b.name))
      .slice(0, limit);
  }

  public focusNextSearchMatch(dir: 1 | -1): { index: number; total: number; nodeId: number | null } {
    const total = this.searchMatchIds.length;
    if (total === 0) return { index: -1, total: 0, nodeId: null };
    if (this.searchCursor < 0) {
      this.searchCursor = dir === 1 ? 0 : total - 1;
    } else {
      this.searchCursor = (this.searchCursor + dir + total) % total;
    }
    const nid = this.searchMatchIds[this.searchCursor];
    this.focusNode(nid);
    return { index: this.searchCursor, total, nodeId: nid };
  }

  public zoomBy(factor: number, anchorX?: number, anchorY?: number): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const ax = anchorX ?? w / 2;
    const ay = anchorY ?? h / 2;
    const wxBefore = (ax - w / 2) / this.scale + this.cx;
    const wyBefore = (ay - h / 2) / this.scale + this.cy;

    this.scale = Math.max(0.014, Math.min(0.95, this.scale * factor));

    this.cx = wxBefore - (ax - w / 2) / this.scale;
    this.cy = wyBefore - (ay - h / 2) / this.scale;
    this.draw();
  }

  public fitAllocated(): void {
    const pool = this.visibleNodes.filter(
      (n) => n.alloc && (!n.isAscendancy || this.centerAscendancy) && n.type !== "ClassStart"
    );
    this.fitNodes(
      pool.length >= 2 ? pool : this.visibleNodes.filter((n) => !n.isAscendancy),
      1.3,
      0.27
    );
  }

  public fitWholeTree(): void {
    const pool = this.visibleNodes.filter((n) => !n.isAscendancy);
    this.fitNodes(pool.length > 0 ? pool : this.visibleNodes, 1.12, 0.08);
  }

  public focusAscendancy(): void {
    const pool = this.visibleNodes.filter((n) => n.isAscendancy);
    if (pool.length === 0) return;
    this.fitNodes(pool, 1.45, 0.24);
  }

  public focusNode(nodeId: number): void {
    const n = this.nodeMap.get(nodeId);
    if (!n) return;
    this.cx = n.x;
    this.cy = n.y;
    this.scale = Math.max(this.scale, 0.22);
    this.hoveredId = n.id;
    this.draw();
    this.opts.onHoverNode(n);
  }

  public fitTo(ids: number[]): void {
    this.fitNodes(ids.map((id) => this.nodeMap.get(id)).filter((n): n is TreeNode => Boolean(n)), 1.6, 0.27);
  }

  /** The passive under the mouse or the keyboard. */
  public getCursor(): number | null {
    return this.hoveredId;
  }

  public setCursor(id: number | null): void {
    const n = id === null ? undefined : this.nodeMap.get(id);
    this.hoveredId = n ? n.id : null;
    this.draw();
    this.opts.onHoverNode(n ?? null);
  }

  /** Moves to the nearest passive in one direction, and pans when it is outside the picture. */
  private moveCursor(dx: number, dy: number): void {
    const from = this.hoveredId === null ? undefined : this.nodeMap.get(this.hoveredId);
    const x = from ? from.x : this.cx;
    const y = from ? from.y : this.cy;
    let best: TreeNode | null = null;
    let bestScore = Infinity;
    for (const n of this.visibleNodes) {
      if (n === from || n.type === "ClassStart" || n.type === "AscendClassStart") continue;
      const along = (n.x - x) * dx + (n.y - y) * dy;
      const aside = Math.abs((n.x - x) * dy) + Math.abs((n.y - y) * dx);
      if (from && (along <= 0 || aside > along * 1.5)) continue;
      const score = Math.abs(along) + aside * 2;
      if (score < bestScore) {
        bestScore = score;
        best = n;
      }
    }
    if (!best) return;
    const [sx, sy] = this.worldToScreen(best.x, best.y);
    if (sx < 40 || sy < 40 || sx > this.canvas.clientWidth - 40 || sy > this.canvas.clientHeight - 40) {
      this.cx = best.x;
      this.cy = best.y;
    }
    this.setCursor(best.id);
  }

  private fitNodes(pool: TreeStaticNode[], pad: number, maxScale: number): void {
    if (pool.length === 0) return;
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const n of pool) {
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.y > maxY) maxY = n.y;
    }
    const spanX = Math.max(960, (maxX - minX) * pad);
    const spanY = Math.max(860, (maxY - minY) * pad);
    this.cx = (minX + maxX) / 2;
    this.cy = (minY + maxY) / 2;
    const w = Math.max(300, this.canvas.clientWidth);
    const h = Math.max(240, this.canvas.clientHeight);
    this.scale = Math.max(0.015, Math.min(maxScale, Math.min(w / spanX, h / spanY)));
    this.draw();
  }

  public getCamera(): { cx: number; cy: number; scale: number } {
    return { cx: this.cx, cy: this.cy, scale: this.scale };
  }

  public setCamera(cam: { cx: number; cy: number; scale: number }): void {
    this.cx = cam.cx;
    this.cy = cam.cy;
    this.scale = cam.scale;
    this.draw();
  }

  public destroy(): void {
    this.ro.disconnect();
  }

  private resize(): void {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(200, this.canvas.clientWidth);
    const h = Math.max(200, this.canvas.clientHeight);
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.draw();
  }

  private worldToScreen(wx: number, wy: number): [number, number] {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    return [(wx - this.cx) * this.scale + w / 2, (wy - this.cy) * this.scale + h / 2];
  }

  /**
   * Exact PoB 2 DrawAsset full world diameters (PassiveTree.lua:837-898 * 2 from PassiveTreeView.lua:1505).
   * In PoB 2, `data.width` is the half-extent (`x - width` to `x + width` = `width * 2`).
   */
  private nodeWorldSizes(n: TreeNode): [number, number] {
    const t = n.type;
    if (t === "ClassStart") return [0, 0];
    if (t === "AscendClassStart") return [100, 64];
    if (t === "Keystone") return [240, 164];
    if (t === "Socket") return [152, 112];
    if (n.isQuestReward) return [160, 144];
    if (t === "Notable") return n.isAscendancy ? [200, 108] : [160, 108];
    if (n.isAscendancy) return [160, 74];
    return [108, 74];
  }

  private nodeScreenRadius(n: TreeNode): number {
    if (n.type === "ClassStart") return 0;
    const [ovW] = this.nodeWorldSizes(n);
    const r = (ovW * 0.5) * this.scale;
    const minR = n.type === "Keystone" ? 5.5 : n.type === "Notable" ? 3.8 : 2.1;
    return Math.max(minR, Math.min(52, r));
  }

  private pickNode(clientX: number, clientY: number): TreeNode | null {
    const rect = this.canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    let best: TreeNode | null = null;
    let bestDist = 26;
    for (const n of this.visibleNodes) {
      if (n.type === "ClassStart" || n.type === "AscendClassStart") continue;
      const [sx, sy] = this.worldToScreen(n.x, n.y);
      if (Math.abs(mx - sx) > 38 || Math.abs(my - sy) > 38) continue;
      const d = Math.hypot(mx - sx, my - sy);
      const r = this.nodeScreenRadius(n) + 5;
      if (d <= Math.max(r, 10) && d < bestDist) {
        bestDist = d;
        best = n;
      }
    }
    return best;
  }

  private bindEvents(): void {
    this.canvas.addEventListener("keydown", (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const n = this.hoveredId === null ? undefined : this.nodeMap.get(this.hoveredId);
      if (e.key === "ArrowLeft") this.moveCursor(-1, 0);
      else if (e.key === "ArrowRight") this.moveCursor(1, 0);
      else if (e.key === "ArrowUp") this.moveCursor(0, -1);
      else if (e.key === "ArrowDown") this.moveCursor(0, 1);
      else if (e.key === "+" || e.key === "=") this.zoomBy(1.25);
      else if (e.key === "-") this.zoomBy(0.8);
      else if (e.key === "Home") this.fitAllocated();
      else if (e.key === "Enter" || e.key === " ") {
        if (n) this.opts.onClickNode(n);
      } else return;
      e.preventDefault();
    });

    this.canvas.addEventListener("pointerdown", (e) => {
      this.dragging = true;
      this.dragMoved = false;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.canvas.setPointerCapture(e.pointerId);
    });

    this.canvas.addEventListener("pointermove", (e) => {
      if (this.dragging) {
        const dx = e.clientX - this.lastX;
        const dy = e.clientY - this.lastY;
        if (Math.hypot(dx, dy) > 2) this.dragMoved = true;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        this.cx -= dx / this.scale;
        this.cy -= dy / this.scale;
        this.draw();
        return;
      }
      const hit = this.pickNode(e.clientX, e.clientY);
      const newId = hit ? hit.id : null;
      if (newId !== this.hoveredId) {
        this.hoveredId = newId;
        this.canvas.style.cursor = hit ? "pointer" : "grab";
        if (!hit) this.previewPathIds.clear();
        this.draw();
        this.opts.onHoverNode(hit);
      }
    });

    this.canvas.addEventListener("pointerup", (e) => {
      if (!this.dragging) return;
      this.dragging = false;
      if (!this.dragMoved) {
        const hit = this.pickNode(e.clientX, e.clientY);
        if (hit && hit.type !== "ClassStart" && hit.type !== "AscendClassStart") {
          this.opts.onClickNode(hit);
        }
      }
    });

    this.canvas.addEventListener("pointerleave", () => {
      this.dragging = false;
      if (this.hoveredId !== null) {
        this.hoveredId = null;
        this.previewPathIds.clear();
        this.draw();
        this.opts.onHoverNode(null);
      }
    });

    this.canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        const factor = e.deltaY < 0 ? 1.18 : 0.85;
        this.zoomBy(factor, e.clientX - rect.left, e.clientY - rect.top);
      },
      { passive: false }
    );
  }

  private drawCenterAndAscendancies(w: number, h: number, isObsidian: boolean): void {
    if (!this.staticTree) return;
    const classes = this.staticTree.classes || [];
    const curClass: TreeClassMeta | undefined =
      classes.find((c) => c.id === this.curClassId) || classes[0];

    // 1A. PoE 2 Center Tree Wheel (Classes<Class/Asc> 3000x3000 + rotated BGTreeActive 4000x4000 + BGTree 4000x4000)
    if (curClass?.bg) {
      const cbg = curClass.bg;
      const [cx, cy] = this.worldToScreen(cbg.x, cbg.y);
      const bgW = cbg.bgW * 2 * this.scale;
      const bgH = cbg.bgH * 2 * this.scale;
      if (cx + bgW > -50 && cy + bgH > -50 && cx - bgW < w + 50 && cy - bgH < h + 50 && bgW >= 18) {
        let portraitImg = cbg.image;
        if (this.curAscendClassId > 0) {
          const curAsc = curClass.ascendancies.find((a) => a.id === this.curAscendClassId);
          if (curAsc?.bg?.image) portraitImg = curAsc.bg.image;
        }
        const pW = cbg.width * 2 * this.scale;
        const pH = cbg.height * 2 * this.scale;
        const hasCenteredAsc = this.centerAscendancy && this.curAscendName !== "";
        this.drawFrameSprite(
          portraitImg,
          cx,
          cy,
          pW,
          pH,
          hasCenteredAsc ? (isObsidian ? 0.62 : 0.56) : isObsidian ? 0.92 : 0.82
        );

        // Rotate BGTreeActive wedge toward active class start node
        let angleRad = 0;
        for (const sn of this.staticTree.nodes) {
          if (sn.id === curClass.startNodeId) {
            angleRad = Math.PI / 2 + Math.atan2(sn.y - cbg.y, sn.x - cbg.x);
            break;
          }
        }
        this.drawFrameSprite(
          "BGTreeActive",
          cx,
          cy,
          cbg.activeW * 2 * this.scale,
          cbg.activeH * 2 * this.scale,
          isObsidian ? 0.95 : 0.85,
          angleRad
        );
        this.drawFrameSprite("BGTree", cx, cy, bgW, bgH, isObsidian ? 0.98 : 0.88);
      }
    }

    // 1B. Outer Ring Painted PoE 2 Ascendancy Medallions (3000x3000 world diameter)
    for (const cls of classes) {
      for (const asc of cls.ascendancies) {
        const abg: TreeAscendancyBg | null | undefined = asc.bg;
        if (!abg || !abg.image) continue;
        if (abg.replaceBy && abg.replaceBy === this.curAscendName) continue;
        if (abg.isReplacement && asc.name !== this.curAscendName) continue;

        const isCurrent = this.curAscendName !== "" && asc.name === this.curAscendName;
        // When docked in the center wheel (in-game PoE 2 mode), skip duplicating the active Ascendancy on the outer ring
        if (isCurrent && this.centerAscendancy) continue;

        const [ax, ay] = this.worldToScreen(abg.x, abg.y);
        const aw = abg.width * 2 * this.scale;
        const ah = abg.height * 2 * this.scale;
        if (aw < 14) continue;
        if (ax + aw / 2 < -20 || ay + ah / 2 < -20 || ax - aw / 2 > w + 20 || ay - ah / 2 > h + 20) {
          continue;
        }
        this.drawFrameSprite(
          abg.image,
          ax,
          ay,
          aw,
          ah,
          isCurrent ? (isObsidian ? 0.95 : 0.88) : isObsidian ? 0.24 : 0.18
        );
      }
    }
  }

  public draw(): void {
    const isObsidian = this.backdropMode === "obsidian";
    // Unified Anodized Patchbay (Dark / OLED) <-> Swiss Monograph (Light / Newsprint) tree palette
    const edgeColor = isObsidian ? "rgba(110, 118, 134, 0.42)" : "rgba(17, 17, 16, 0.24)";
    const edgeGlow = isObsidian ? "rgba(242, 163, 44, 0.24)" : "rgba(26, 71, 232, 0.18)";
    const edgeAlloc = isObsidian ? "#f2a32c" : "#111110";
    const edgeWs1 = isObsidian ? "#f25a4c" : "#df3b24";
    const edgeWs2 = isObsidian ? "#3ce3a0" : "#1a47e8";
    const edgeWs3 = isObsidian ? "#9b82f3" : "#6f42c1";
    const nodeColor = isObsidian ? "#3d424e" : "#8c887e";
    const nodeAlloc = isObsidian ? "#f2a32c" : "#111110";
    const pos = isObsidian ? "#3ce3a0" : "#1a47e8";
    const heatBright = isObsidian ? "#3ce3a0" : "#126d48";
    const heatGold = isObsidian ? "#f2a32c" : "#1a47e8";
    const caution = isObsidian ? "#f2a32c" : "#9f7216";
    const textCol = isObsidian ? "#e8e9ec" : "#111110";
    const wheelFill = isObsidian ? "rgba(242, 163, 44, 0.02)" : "rgba(17, 17, 16, 0.028)";
    const wheelStroke = isObsidian ? "rgba(242, 163, 44, 0.075)" : "rgba(17, 17, 16, 0.09)";

    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const ctx = this.ctx;

    // 0. Anodized OLED Dot-Matrix (Dark) / Swiss Newsprint Architectural Grid (Light)
    if (isObsidian) {
      const [ox, oy] = this.worldToScreen(0, 0);
      const gradR = Math.max(w, h) * 0.95;
      const grad = ctx.createRadialGradient(
        Math.max(0, Math.min(w, ox)),
        Math.max(0, Math.min(h, oy)),
        20,
        w / 2,
        h / 2,
        gradR
      );
      grad.addColorStop(0, "#12151b");
      grad.addColorStop(0.55, "#0b0c0e");
      grad.addColorStop(1, "#07080a");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      // Subtle hardware OLED dot matrix
      ctx.fillStyle = "rgba(60, 227, 160, 0.055)";
      const step = 22;
      for (let gx = 11; gx < w; gx += step) {
        for (let gy = 11; gy < h; gy += step) {
          ctx.fillRect(gx, gy, 1, 1);
        }
      }
    } else {
      ctx.fillStyle = "#f5f3ed";
      ctx.fillRect(0, 0, w, h);
      // Faint Swiss architectural ruling grid
      ctx.strokeStyle = "rgba(17, 17, 16, 0.055)";
      ctx.lineWidth = 1;
      const step = 48;
      ctx.beginPath();
      for (let gx = 0; gx < w; gx += step) {
        ctx.moveTo(gx + 0.5, 0);
        ctx.lineTo(gx + 0.5, h);
      }
      for (let gy = 0; gy < h; gy += step) {
        ctx.moveTo(0, gy + 0.5);
        ctx.lineTo(w, gy + 0.5);
      }
      ctx.stroke();
    }

    // 1. Center BGTree wheel + Outer Painted Ascendancy Medallions
    this.drawCenterAndAscendancies(w, h, isObsidian);

    // 2. Subtle cluster orbit medallions + 436 PoE 2 Engraved Cluster Watermarks (OnlyImage)
    for (const g of this.visibleGroups) {
      const [gx, gy] = this.worldToScreen(g.x, g.y);
      const gr = g.r * this.scale;
      if (gr < 6) continue;
      if (gx + gr < -24 || gy + gr < -24 || gx - gr > w + 24 || gy - gr > h + 24) continue;
      ctx.beginPath();
      ctx.arc(gx, gy, gr + 34 * this.scale, 0, Math.PI * 2);
      ctx.fillStyle = this.allocGroups.has(g.id)
        ? isObsidian
          ? "rgba(229, 185, 92, 0.04)"
          : "rgba(156, 109, 22, 0.055)"
        : wheelFill;
      ctx.fill();
      ctx.strokeStyle = wheelStroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    if (this.framesImg && this.framesImg.complete) {
      const wmSize = 760 * this.scale;
      if (wmSize >= 18) {
        for (const wm of this.visibleWatermarks) {
          const [wx, wy] = this.worldToScreen(wm.x, wm.y);
          if (
            wx + wmSize / 2 < -10 ||
            wy + wmSize / 2 < -10 ||
            wx - wmSize / 2 > w + 10 ||
            wy - wmSize / 2 > h + 10
          ) {
            continue;
          }
          const hasAlloc = this.allocGroups.has(wm.group);
          this.drawFrameSprite(wm.image, wx, wy, wmSize, wmSize, hasAlloc ? 0.34 : 0.14);
        }
      }
    }

    // 3. Jewel socket radius rings
    for (const [nid, rad] of this.jewelRadii) {
      const n = this.nodeMap.get(nid);
      if (!n) continue;
      const [sx, sy] = this.worldToScreen(n.x, n.y);
      const sr = rad * this.scale;
      if (sr < 6) continue;
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fillStyle = isObsidian ? "rgba(82, 168, 255, 0.065)" : "rgba(35, 102, 184, 0.07)";
      ctx.fill();
      ctx.strokeStyle = isObsidian ? "rgba(110, 188, 255, 0.52)" : "rgba(35, 102, 184, 0.48)";
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }

    // 4. Curved orbital arcs & straight connectors (exact PoB 2 geometry)
    ctx.lineCap = "round";
    const hasHeatmap = this.heatmapTop.size > 0 || Object.keys(this.heatmapScores).length > 0;
    for (const e of this.visibleEdges) {
      const a = this.nodeMap.get(e[0]);
      const b = this.nodeMap.get(e[1]);
      if (!a || !b) continue;

      const [ax, ay] = this.worldToScreen(a.x, a.y);
      const [bx, by] = this.worldToScreen(b.x, b.y);
      const pad = 180;
      if (
        (ax < -pad && bx < -pad) ||
        (ax > w + pad && bx > w + pad) ||
        (ay < -pad && by < -pad) ||
        (ay > h + pad && by > h + pad)
      ) {
        continue;
      }

      const bothAlloc = a.alloc && b.alloc;
      const inPreview =
        (this.previewPathIds.has(a.id) && (this.previewPathIds.has(b.id) || b.alloc)) ||
        (this.previewPathIds.has(b.id) && (this.previewPathIds.has(a.id) || a.alloc));
      const inHeatTrail =
        !bothAlloc &&
        !inPreview &&
        this.heatmapTrailIds.size > 0 &&
        ((this.heatmapTrailIds.has(a.id) && (this.heatmapTrailIds.has(b.id) || b.alloc)) ||
          (this.heatmapTrailIds.has(b.id) && (this.heatmapTrailIds.has(a.id) || a.alloc)));

      const drawPath = () => {
        ctx.beginPath();
        if (e.length === 7) {
          const [cx, cy] = this.worldToScreen(e[2], e[3]);
          const sr = e[4] * this.scale;
          ctx.arc(cx, cy, sr, e[5], e[6], false);
        } else {
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
        }
      };

      if (bothAlloc && !inPreview) {
        const mode = a.allocMode || b.allocMode;
        if (mode === 0) {
          drawPath();
          ctx.strokeStyle = edgeGlow;
          ctx.lineWidth = Math.max(4.5, 48 * this.scale);
          ctx.stroke();
        }
        drawPath();
        ctx.strokeStyle =
          mode === 1 ? edgeWs1 : mode === 2 ? edgeWs2 : mode === 3 ? edgeWs3 : edgeAlloc;
        ctx.lineWidth = Math.max(2.0, 24 * this.scale);
        ctx.stroke();
      } else if (inPreview) {
        drawPath();
        ctx.strokeStyle = pos;
        ctx.lineWidth = Math.max(2.6, 28 * this.scale);
        ctx.stroke();
      } else if (inHeatTrail) {
        ctx.save();
        drawPath();
        ctx.strokeStyle = isObsidian ? "rgba(66, 245, 155, 0.24)" : "rgba(21, 153, 87, 0.22)";
        ctx.lineWidth = Math.max(5.0, 38 * this.scale);
        ctx.stroke();
        ctx.setLineDash([6, 4]);
        drawPath();
        ctx.strokeStyle = heatBright;
        ctx.lineWidth = Math.max(2.1, 20 * this.scale);
        ctx.stroke();
        ctx.restore();
      } else {
        drawPath();
        ctx.strokeStyle = hasHeatmap
          ? isObsidian
            ? "rgba(132, 120, 96, 0.28)"
            : "rgba(104, 112, 128, 0.30)"
          : edgeColor;
        ctx.lineWidth = Math.max(0.85, 13 * this.scale);
        ctx.stroke();
      }
    }

    // 5. Passive Nodes (PoE 2 skill icons + authentic ornate BC7 node frames)
    const badgeQueue: Array<{ sx: number; sy: number; r: number; entry: TreePowerEntry; name: string }> = [];
    const labelQueue: Array<{ sx: number; sy: number; r: number; name: string; alloc: boolean; prio: number }> = [];

    for (const n of this.visibleNodes) {
      if (n.type === "ClassStart") continue;

      const [sx, sy] = this.worldToScreen(n.x, n.y);
      if (sx < -64 || sy < -64 || sx > w + 64 || sy > h + 64) continue;

      if (n.type === "AscendClassStart") {
        const ascMidSize = Math.max(9, 100 * this.scale);
        if (!this.drawFrameSprite("AscendancyMiddle", sx, sy, ascMidSize, ascMidSize, 0.95)) {
          ctx.beginPath();
          ctx.arc(sx, sy, Math.max(3, ascMidSize * 0.35), 0, Math.PI * 2);
          ctx.fillStyle = edgeAlloc;
          ctx.fill();
        }
        continue;
      }

      const [ovWorldW, icWorldW] = this.nodeWorldSizes(n);
      const r = this.nodeScreenRadius(n);
      const ovPx = Math.max(r * 2, ovWorldW * this.scale);
      const icPx = Math.max(ovPx * (icWorldW / Math.max(1, ovWorldW)), icWorldW * this.scale);

      const isHovered = n.id === this.hoveredId;
      const inPreview = this.previewPathIds.has(n.id);
      const heat = !n.alloc ? (this.heatmapScores[String(n.id)] ?? 0) : 0;
      const topEntry = !n.alloc ? this.heatmapTop.get(n.id) : undefined;
      const isTrailStep = !n.alloc && heat <= 0 && this.heatmapTrailIds.has(n.id);
      const isMatch = this.searchMatchSet.has(n.id);

      // Notable / Keystone effect watermark beneath node when zoomed in
      if (n.effectImage && ovPx >= 18 && (n.alloc || isHovered || inPreview || heat > 0.4)) {
        const effPx = 760 * this.scale;
        this.drawFrameSprite(n.effectImage, sx, sy, effPx, effPx, n.alloc ? 0.36 : 0.22);
      }

      // Build Compare tree diff halos (green = only in mine, red = only in reference)
      const inMineOnly = this.diffOnlyMine.has(n.id);
      const inRefOnly = this.diffOnlyRef.has(n.id);
      if (inMineOnly || inRefOnly) {
        ctx.beginPath();
        ctx.arc(sx, sy, r + 5.5, 0, Math.PI * 2);
        ctx.fillStyle = inMineOnly ? "rgba(46, 196, 122, 0.36)" : "rgba(230, 82, 65, 0.42)";
        ctx.fill();
        ctx.strokeStyle = inMineOnly ? "#2ec47a" : "#e65241";
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }

      // Radiant outer heatmap corona behind node frame
      if (heat > 0) {
        const outerR = Math.max(9, r + 7 + heat * 11);
        const hGrad = ctx.createRadialGradient(sx, sy, Math.max(1, r * 0.4), sx, sy, outerR);
        if (heat >= 0.7) {
          hGrad.addColorStop(0, isObsidian ? "rgba(255, 220, 102, 0.65)" : "rgba(21, 153, 87, 0.48)");
          hGrad.addColorStop(0.55, isObsidian ? "rgba(66, 245, 155, 0.44)" : "rgba(33, 178, 106, 0.30)");
          hGrad.addColorStop(1, "rgba(66, 245, 155, 0)");
        } else {
          hGrad.addColorStop(0, isObsidian ? "rgba(56, 224, 176, 0.50)" : "rgba(21, 153, 87, 0.35)");
          hGrad.addColorStop(1, "rgba(56, 224, 176, 0)");
        }
        ctx.beginPath();
        ctx.arc(sx, sy, outerR, 0, Math.PI * 2);
        ctx.fillStyle = hGrad;
        ctx.fill();
      }

      // Search match halo
      if (isMatch) {
        ctx.beginPath();
        ctx.arc(sx, sy, r + 7, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(232, 173, 58, 0.38)";
        ctx.fill();
        ctx.strokeStyle = caution;
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }

      const stateKey: "alloc" | "path" | "unalloc" =
        n.alloc || isHovered ? "alloc" : inPreview || heat > 0 ? "path" : "unalloc";
      const frameName =
        n.overlay?.[stateKey] ||
        (n.type === "Keystone"
          ? stateKey === "alloc"
            ? "KeystoneFrameAllocated"
            : stateKey === "path"
              ? "KeystoneFrameCanAllocate"
              : "KeystoneFrameUnallocated"
          : n.type === "Notable"
            ? stateKey === "alloc"
              ? "NotableFrameAllocated"
              : stateKey === "path"
                ? "NotableFrameCanAllocate"
                : "NotableFrameUnallocated"
            : n.type === "Socket"
              ? stateKey === "alloc"
                ? "JewelFrameAllocated"
                : stateKey === "path"
                  ? "JewelFrameCanAllocate"
                  : "JewelFrameUnallocated"
              : stateKey === "alloc"
                ? "PSSkillFrameActive"
                : stateKey === "path"
                  ? "PSSkillFrameHighlighted"
                  : "PSSkillFrame");

      // High-detail sprite mode whenever node is >= 5.5px across on screen
      let drewSprites = false;
      if (ovPx >= 5.5 && (this.atlasImg?.complete || this.framesImg?.complete)) {
        if (n.type === "Socket") {
          const drewSocketFrame = this.drawFrameSprite(frameName, sx, sy, ovPx, ovPx, n.alloc || isHovered ? 1 : 0.72);
          const jw = this.jewelSockets.get(n.id);
          if (jw && jw.itemId > 0) {
            const stripped = (jw.baseName || "").replace(/^Time-Lost\s+/i, "");
            const candidates = [jw.title, jw.baseName, stripped].filter(Boolean) as string[];
            let drewGem = false;
            for (const key of candidates) {
              if (this.drawIconSprite(key, sx, sy, ovPx * 0.72, 1, false)) {
                drewGem = true;
                break;
              }
            }
            if (!drewGem) {
              // Crisp faceted-gem diamond fallback colored by jewel type / rarity
              const bLower = (jw.baseName || "").toLowerCase();
              const rLower = (jw.rarity || "").toLowerCase();
              const gemColor =
                rLower === "unique"
                  ? "#e08b44"
                  : bLower.includes("ruby")
                    ? "#e04848"
                    : bLower.includes("emerald")
                      ? "#2ec47a"
                      : bLower.includes("sapphire")
                        ? "#3b9eff"
                        : bLower.includes("time-lost")
                          ? "#7c5cff"
                          : "#a8d8ff";
              const r = Math.max(3.5, ovPx * 0.3);
              ctx.save();
              ctx.beginPath();
              ctx.moveTo(sx, sy - r);
              ctx.lineTo(sx + r * 0.85, sy);
              ctx.lineTo(sx, sy + r);
              ctx.lineTo(sx - r * 0.85, sy);
              ctx.closePath();
              ctx.fillStyle = gemColor;
              ctx.shadowColor = gemColor;
              ctx.shadowBlur = Math.max(4, r * 0.8);
              ctx.fill();
              ctx.shadowBlur = 0;
              ctx.strokeStyle = "rgba(255,255,255,0.75)";
              ctx.lineWidth = Math.max(0.8, r * 0.16);
              ctx.stroke();
              // Inner specular facet
              ctx.beginPath();
              ctx.moveTo(sx, sy - r * 0.55);
              ctx.lineTo(sx + r * 0.35, sy - r * 0.05);
              ctx.lineTo(sx, sy + r * 0.2);
              ctx.lineTo(sx - r * 0.35, sy - r * 0.05);
              ctx.closePath();
              ctx.fillStyle = "rgba(255,255,255,0.42)";
              ctx.fill();
              ctx.restore();
            }
          }
          drewSprites = drewSocketFrame;
        } else if (n.isQuestReward) {
          // Quest reward frames are solid discs drawn below the icon (PassiveTreeView.lua:1165)
          const drewDisc = this.drawFrameSprite(frameName, sx, sy, ovPx, ovPx, n.alloc || isHovered ? 1 : 0.65);
          const drewIc = this.drawIconSprite(n.icon, sx, sy, icPx, n.alloc || isHovered ? 1 : 0.6, true);
          drewSprites = drewDisc || drewIc;
        } else {
          // Dark circular backing behind semi-transparent skill icon
          ctx.beginPath();
          ctx.arc(sx, sy, Math.max(1.5, icPx * 0.48), 0, Math.PI * 2);
          ctx.fillStyle = n.alloc ? "#18140d" : "#0d0f14";
          ctx.fill();

          const dimUnrelated = hasHeatmap && !n.alloc && heat <= 0 && !isTrailStep && !inPreview && !isHovered;
          const iconAlpha = n.alloc || inPreview || isHovered || heat > 0 ? 1 : dimUnrelated ? 0.36 : 0.56;
          const drewIc = this.drawIconSprite(n.icon, sx, sy, icPx, iconAlpha, true);
          const frameAlpha = n.alloc || inPreview || isHovered || heat > 0 ? 1 : dimUnrelated ? 0.5 : 0.76;
          const drewFr = this.drawFrameSprite(frameName, sx, sy, ovPx, ovPx, frameAlpha);
          drewSprites = drewIc || drewFr;

          // Weapon Set I / II / III accent ring when allocated to a specific weapon set
          if (n.alloc && (n.allocMode === 1 || n.allocMode === 2 || n.allocMode === 3)) {
            ctx.beginPath();
            ctx.arc(sx, sy, ovPx * 0.5 + 1.2, 0, Math.PI * 2);
            ctx.strokeStyle = n.allocMode === 1 ? edgeWs1 : n.allocMode === 2 ? edgeWs2 : edgeWs3;
            ctx.lineWidth = 1.8;
            ctx.stroke();
          }
        }
      }

      // Far-zoom crisp medallion fallback (when zoomed all the way out to Full Tree < 5.5px)
      if (!drewSprites) {
        const drawR = heat > 0 ? Math.max(r, 4.6 + heat * 2.6) : r;
        ctx.beginPath();
        if (n.type === "Keystone") {
          ctx.moveTo(sx, sy - drawR * 1.15);
          ctx.lineTo(sx + drawR * 1.15, sy);
          ctx.lineTo(sx, sy + drawR * 1.15);
          ctx.lineTo(sx - drawR * 1.15, sy);
          ctx.closePath();
        } else if (n.type === "Socket") {
          const s = drawR * 0.92;
          ctx.rect(sx - s, sy - s, s * 2, s * 2);
        } else {
          ctx.arc(sx, sy, drawR, 0, Math.PI * 2);
        }
        ctx.fillStyle = n.alloc
          ? n.allocMode === 1
            ? edgeWs1
            : n.allocMode === 2
              ? edgeWs2
              : n.allocMode === 3
                ? edgeWs3
                : nodeAlloc
          : inPreview
            ? pos
            : heat > 0
              ? heat >= 0.7
                ? heatGold
                : heatBright
              : n.type === "Keystone" || n.type === "Notable"
                ? isObsidian
                  ? "#635a49"
                  : "#687286"
                : nodeColor;
        ctx.fill();

        if (n.alloc || heat > 0 || n.type === "Keystone" || n.type === "Notable" || isHovered) {
          ctx.strokeStyle = n.alloc
            ? "#fff0c4"
            : heat > 0
              ? "#ffffff"
              : isObsidian
                ? "#8b7d62"
                : "#565f72";
          ctx.lineWidth = n.alloc || heat > 0 ? 1.5 : 0.8;
          ctx.stroke();
        }
      }

      // High-contrast thermal beacon ring drawn ON TOP OF the ornate frame so upgrades never get buried
      if (heat > 0) {
        const ringR = Math.max(6.5, r + 2.2);
        ctx.beginPath();
        ctx.arc(sx, sy, ringR, 0, Math.PI * 2);
        ctx.strokeStyle = heat >= 0.72 ? heatGold : heatBright;
        ctx.lineWidth = heat >= 0.72 ? 2.8 : 2.1;
        ctx.stroke();

        if (heat >= 0.5) {
          ctx.beginPath();
          ctx.arc(sx, sy, ringR + 3.2, 0, Math.PI * 2);
          ctx.strokeStyle = heatBright;
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }

        if (topEntry && (topEntry.rank ?? 99) <= 8) {
          badgeQueue.push({ sx, sy, r: ringR, entry: topEntry, name: n.name });
        }
      } else if (isTrailStep) {
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(3.5, r + 1.2), 0, Math.PI * 2);
        ctx.strokeStyle = heatBright;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      // Hover ring highlight
      if (isHovered) {
        ctx.beginPath();
        ctx.arc(sx, sy, r + 2.5, 0, Math.PI * 2);
        ctx.strokeStyle = pos;
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      // Names are drawn after the rank pills, so they can keep out of each other's way
      const hasTopBadge = Boolean(topEntry && (topEntry.rank ?? 99) <= 8);
      if (
        !hasTopBadge &&
        (isHovered ||
          isMatch ||
          (this.scale >= 0.19 && (n.type === "Keystone" || (n.type === "Notable" && (n.alloc || heat > 0)))))
      ) {
        const prio = isHovered ? 0 : isMatch ? 1 : n.type === "Keystone" ? 2 : heat > 0 ? 3 : 4;
        labelQueue.push({ sx, sy, r, name: n.name, alloc: n.alloc, prio });
      }
    }

    // Rectangles already used by text. A new one is free when it touches none of them.
    const taken: Array<[number, number, number, number]> = [];
    const isFree = (x: number, y: number, bw: number, bh: number) =>
      !taken.some(([tx, ty, tw, th]) => x < tx + tw && tx < x + bw && y < ty + th && ty < y + bh);

    // 6. Floating Rank + Gain Callout Pills on Top 8 Heatmap Notables (drawn last so they stay 100% legible)
    if (badgeQueue.length > 0) {
      // Best upgrade first, so it gets the place next to its passive
      badgeQueue.sort((a, b) => (a.entry.rank ?? 99) - (b.entry.rank ?? 99));
      ctx.font = "700 11px system-ui, -apple-system, sans-serif";
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      for (const b of badgeQueue) {
        const rnk = b.entry.rank ?? 1;
        const showName = this.scale >= 0.085 || rnk <= 3;
        const shortName = b.name.length > 18 ? `${b.name.slice(0, 17)}…` : b.name;
        const label = showName
          ? `#${rnk} ${shortName} +${b.entry.pct.toFixed(1)}%`
          : `#${rnk} +${b.entry.pct.toFixed(1)}%`;
        const textW = ctx.measureText(label).width;
        const pillW = textW + 12;
        const pillH = 19;
        const right = b.sx + b.r + 6;
        const left = b.sx - b.r - 6 - pillW;
        const sides = right + pillW > w - 6 ? [Math.max(6, left)] : left < 6 ? [right] : [right, left];
        const inside = (y: number) => Math.max(4, Math.min(h - pillH - 4, y));
        let px = sides[0];
        let py = inside(b.sy - pillH / 2);
        // Steps away from the passive until the pill covers no other pill
        search: for (let step = 0; step <= 8; step++) {
          for (const dy of step === 0 ? [0] : [step * (pillH + 3), -step * (pillH + 3)]) {
            for (const x of sides) {
              const y = inside(b.sy - pillH / 2 + dy);
              if (isFree(x, y, pillW, pillH)) {
                px = x;
                py = y;
                break search;
              }
            }
          }
        }
        taken.push([px, py, pillW, pillH]);
        if (Math.abs(py + pillH / 2 - b.sy) > pillH) {
          ctx.beginPath();
          ctx.moveTo(b.sx, b.sy);
          ctx.lineTo(px > b.sx ? px : px + pillW, py + pillH / 2);
          ctx.strokeStyle = heatBright;
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.roundRect(px, py, pillW, pillH, isObsidian ? 3 : 0);
        ctx.fillStyle = isObsidian ? "rgba(11, 12, 14, 0.94)" : "rgba(245, 243, 237, 0.96)";
        ctx.fill();
        ctx.strokeStyle = rnk <= 3 ? heatGold : heatBright;
        ctx.lineWidth = rnk <= 3 ? 1.6 : 1.2;
        ctx.stroke();

        ctx.fillStyle = isObsidian ? (rnk <= 3 ? "#f5c46a" : "#75f7b5") : rnk <= 3 ? "#1a47e8" : "#126d48";
        ctx.fillText(label, px + 6, py + pillH / 2 + 0.5);
      }
    }

    // 7. Names, most important first. One that would cover other text is left out until you zoom in or point at it.
    labelQueue.sort((a, b) => a.prio - b.prio);
    ctx.font = '600 11.5px "IBM Plex Mono", "Cascadia Mono", Consolas, ui-monospace, monospace';
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (const l of labelQueue) {
      const labelX = l.sx + l.r + 6;
      const bw = ctx.measureText(l.name).width;
      if (l.prio > 0 && !isFree(labelX, l.sy - 8, bw, 16)) continue;
      taken.push([labelX, l.sy - 8, bw, 16]);
      if (isObsidian) {
        ctx.lineWidth = 3;
        ctx.strokeStyle = "rgba(7, 8, 10, 0.9)";
        ctx.strokeText(l.name, labelX, l.sy);
      } else {
        ctx.lineWidth = 3;
        ctx.strokeStyle = "rgba(245, 243, 237, 0.9)";
        ctx.strokeText(l.name, labelX, l.sy);
      }
      ctx.fillStyle = l.alloc ? (isObsidian ? "#f5c46a" : "#111110") : textCol;
      ctx.fillText(l.name, labelX, l.sy);
    }
  }
}
