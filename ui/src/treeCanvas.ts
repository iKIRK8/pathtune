import type {
  TreeDynamicState,
  TreeEdge,
  TreeGroup,
  TreeNode,
  TreeStaticNode,
  TreeStaticPayload,
} from "./types";

export interface TreeCanvasOptions {
  onHoverNode: (node: TreeNode | null) => void;
  onClickNode: (node: TreeNode) => void;
}

export class TreeCanvasController {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private visibleNodes: TreeNode[] = [];
  private visibleGroups: TreeGroup[] = [];
  private visibleEdges: TreeEdge[] = [];
  private nodeMap = new Map<number, TreeNode>();
  private jewelRadii = new Map<number, number>();
  private heatmapScores: Record<string, number> = {};
  private previewPathIds = new Set<number>();
  private diffOnlyMine = new Set<number>();
  private diffOnlyRef = new Set<number>();
  private searchQuery = "";
  private hoveredId: number | null = null;
  private cx = 0;
  private cy = 0;
  private scale = 0.055;
  private dragging = false;
  private dragMoved = false;
  private lastX = 0;
  private lastY = 0;
  private opts: TreeCanvasOptions;
  private ro: ResizeObserver;
  private atlasLoadedVer = "";
  private atlasTileSize = 64;
  private atlasIcons = new Map<string, [number, number]>();
  private atlasIconsLower = new Map<string, [number, number]>();
  private atlasImg: HTMLImageElement | null = null;

  constructor(canvas: HTMLCanvasElement, opts: TreeCanvasOptions) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas unavailable");
    this.ctx = ctx;
    this.opts = opts;

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.bindEvents();
    this.resize();
  }

  private ensureAtlas(treeVersion: string): void {
    const ver = treeVersion || "1_0";
    if (this.atlasLoadedVer === ver) return;
    this.atlasLoadedVer = ver;
    fetch(`/tree-assets/${ver}/manifest.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then((m) => {
        if (!m || !m.icons || !m.atlas) return;
        this.atlasTileSize = Number(m.tileSize) || 64;
        this.atlasIcons.clear();
        this.atlasIconsLower.clear();
        for (const [k, coords] of Object.entries(m.icons as Record<string, [number, number]>)) {
          this.atlasIcons.set(k, coords);
          this.atlasIconsLower.set(k.toLowerCase(), coords);
        }
        const img = new Image();
        img.onload = () => {
          this.atlasImg = img;
          this.draw();
        };
        img.src = m.atlas.startsWith("/") ? m.atlas : `/tree-assets/${ver}/${m.atlas}`;
      })
      .catch(() => {
        // Vector fallback remains active if icon atlas is absent
      });
  }

  public setData(
    staticTree: TreeStaticPayload,
    dynamicTree: TreeDynamicState,
    ascendClassName: string,
    shouldFit = false
  ): void {
    this.ensureAtlas(staticTree.treeVersion);
    const allocMap = new Map<number, number>();
    for (const a of dynamicTree.allocNodes) {
      allocMap.set(a.id, a.allocMode || 0);
    }

    this.jewelRadii.clear();
    for (const j of dynamicTree.jewels || []) {
      if (j.radius > 0) this.jewelRadii.set(j.nodeId, j.radius);
    }

    this.visibleNodes = [];
    this.nodeMap.clear();
    const ascFilter = ascendClassName && ascendClassName !== "None" ? ascendClassName : "";

    for (const sn of staticTree.nodes) {
      if (sn.isAscendancy && (!ascFilter || sn.ascendancyName !== ascFilter)) {
        continue;
      }
      const ov = dynamicTree.overrides?.[String(sn.id)];
      const alloc = allocMap.has(sn.id);
      const merged: TreeNode = {
        ...sn,
        name: ov?.name || sn.name,
        sd: ov?.sd && ov.sd.length > 0 ? ov.sd : sn.sd,
        alloc,
        allocMode: allocMap.get(sn.id) ?? 0,
      };
      this.visibleNodes.push(merged);
      this.nodeMap.set(merged.id, merged);
    }

    this.visibleGroups = staticTree.groups.filter(
      (g) => !g.isAscendancy || (ascFilter !== "" && g.ascendancyName === ascFilter)
    );

    this.visibleEdges = staticTree.edges.filter((e) => {
      const a = this.nodeMap.get(e[0]);
      const b = this.nodeMap.get(e[1]);
      if (!a || !b) return false;
      if (a.isAscendancy !== b.isAscendancy) return false;
      return true;
    });

    if (shouldFit) this.fitAllocated();
    else this.draw();
  }

  public setHeatmap(scores: Record<string, number>): void {
    this.heatmapScores = scores || {};
    this.draw();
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

  public setSearch(query: string): void {
    this.searchQuery = query.trim().toLowerCase();
    this.draw();
  }

  public zoomBy(factor: number, anchorX?: number, anchorY?: number): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const ax = anchorX ?? w / 2;
    const ay = anchorY ?? h / 2;
    const wxBefore = (ax - w / 2) / this.scale + this.cx;
    const wyBefore = (ay - h / 2) / this.scale + this.cy;

    this.scale = Math.max(0.014, Math.min(0.85, this.scale * factor));

    this.cx = wxBefore - (ax - w / 2) / this.scale;
    this.cy = wyBefore - (ay - h / 2) / this.scale;
    this.draw();
  }

  public fitAllocated(): void {
    const pool = this.visibleNodes.filter((n) => n.alloc && !n.isAscendancy);
    this.fitNodes(pool.length >= 2 ? pool : this.visibleNodes.filter((n) => !n.isAscendancy), 1.45, 0.14);
  }

  public fitWholeTree(): void {
    const pool = this.visibleNodes.filter((n) => !n.isAscendancy);
    this.fitNodes(pool.length > 0 ? pool : this.visibleNodes, 1.08, 0.08);
  }

  public focusAscendancy(): void {
    const pool = this.visibleNodes.filter((n) => n.isAscendancy);
    if (pool.length === 0) return;
    this.fitNodes(pool, 1.35, 0.25);
  }

  public focusNode(nodeId: number): void {
    const n = this.nodeMap.get(nodeId);
    if (!n) return;
    this.cx = n.x;
    this.cy = n.y;
    this.scale = Math.max(this.scale, 0.18);
    this.hoveredId = n.id;
    this.draw();
    this.opts.onHoverNode(n);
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
    const spanX = Math.max(800, (maxX - minX) * pad);
    const spanY = Math.max(800, (maxY - minY) * pad);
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

  private nodeWorldRadius(n: TreeNode): number {
    const t = n.type;
    if (t === "ClassStart" || t === "AscendClassStart") return 115;
    if (t === "Keystone") return 76;
    if (t === "Notable") return 56;
    if (t === "Socket" || t === "Mastery") return 50;
    if (n.isQuestReward) return 50;
    return 34;
  }

  private nodeScreenRadius(n: TreeNode): number {
    const r = this.nodeWorldRadius(n) * this.scale;
    const minR = n.type === "Keystone" ? 5 : n.type === "Notable" ? 3.5 : 1.7;
    return Math.max(minR, Math.min(26, r));
  }

  private pickNode(clientX: number, clientY: number): TreeNode | null {
    const rect = this.canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    let best: TreeNode | null = null;
    let bestDist = 20;
    for (const n of this.visibleNodes) {
      const [sx, sy] = this.worldToScreen(n.x, n.y);
      if (Math.abs(mx - sx) > 26 || Math.abs(my - sy) > 26) continue;
      const d = Math.hypot(mx - sx, my - sy);
      const r = this.nodeScreenRadius(n) + 6;
      if (d <= Math.max(r, 11) && d < bestDist) {
        bestDist = d;
        best = n;
      }
    }
    return best;
  }

  private bindEvents(): void {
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

  public draw(): void {
    const cs = getComputedStyle(document.documentElement);
    const isDark = document.documentElement.dataset.theme === "dark";
    const bg = cs.getPropertyValue("--tree-bg").trim() || (isDark ? "#0f1115" : "#dcdfe6");
    const edgeColor = cs.getPropertyValue("--tree-edge").trim() || (isDark ? "#2a3140" : "#b3bac8");
    const edgeAlloc = isDark ? "#d9a94e" : "#8b6318";
    const edgeWs1 = "#c84b3b";
    const edgeWs2 = "#1d7a8a";
    const nodeColor = cs.getPropertyValue("--tree-node").trim() || (isDark ? "#333b4b" : "#9aa3b4");
    const nodeAlloc = isDark ? "#f0c975" : "#9c6d16";
    const pos = cs.getPropertyValue("--positive").trim() || "#1d6b47";
    const caution = cs.getPropertyValue("--caution").trim() || "#d49b35";
    const textCol = cs.getPropertyValue("--text-primary").trim() || (isDark ? "#eceef2" : "#21252e");
    const wheelFill = isDark ? "rgba(255,255,255,0.025)" : "rgba(33,37,46,0.035)";
    const wheelStroke = isDark ? "rgba(255,255,255,0.06)" : "rgba(33,37,46,0.08)";

    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const ctx = this.ctx;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // 1. Subtle wheel group medallions (authentic PoE 2 cluster silhouettes)
    for (const g of this.visibleGroups) {
      const [gx, gy] = this.worldToScreen(g.x, g.y);
      const gr = g.r * this.scale;
      if (gr < 5) continue;
      if (gx + gr < -20 || gy + gr < -20 || gx - gr > w + 20 || gy - gr > h + 20) continue;
      ctx.beginPath();
      ctx.arc(gx, gy, gr + 6 * this.scale * 10, 0, Math.PI * 2);
      ctx.fillStyle = g.isAscendancy
        ? isDark
          ? "rgba(217,169,78,0.05)"
          : "rgba(139,99,24,0.06)"
        : wheelFill;
      ctx.fill();
      ctx.strokeStyle = wheelStroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // 2. Jewel socket radius rings
    for (const [nid, rad] of this.jewelRadii) {
      const n = this.nodeMap.get(nid);
      if (!n) continue;
      const [sx, sy] = this.worldToScreen(n.x, n.y);
      const sr = rad * this.scale;
      if (sr < 6) continue;
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fillStyle = isDark ? "rgba(74, 158, 255, 0.06)" : "rgba(35, 102, 184, 0.07)";
      ctx.fill();
      ctx.strokeStyle = isDark ? "rgba(74, 158, 255, 0.45)" : "rgba(35, 102, 184, 0.45)";
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    // 3. Curved orbital arcs & straight connectors (exact PoB 2 geometry)
    ctx.lineCap = "round";
    for (const e of this.visibleEdges) {
      const a = this.nodeMap.get(e[0]);
      const b = this.nodeMap.get(e[1]);
      if (!a || !b) continue;

      const [ax, ay] = this.worldToScreen(a.x, a.y);
      const [bx, by] = this.worldToScreen(b.x, b.y);
      const pad = 160;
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

      if (inPreview) {
        ctx.strokeStyle = pos;
        ctx.lineWidth = Math.max(2.2, 32 * this.scale);
      } else if (bothAlloc) {
        const mode = a.allocMode || b.allocMode;
        ctx.strokeStyle = mode === 1 ? edgeWs1 : mode === 2 ? edgeWs2 : edgeAlloc;
        ctx.lineWidth = Math.max(1.8, 28 * this.scale);
      } else {
        ctx.strokeStyle = edgeColor;
        ctx.lineWidth = Math.max(0.75, 14 * this.scale);
      }

      ctx.beginPath();
      if (e.length === 7) {
        const [cx, cy] = this.worldToScreen(e[2], e[3]);
        const sr = e[4] * this.scale;
        ctx.arc(cx, cy, sr, e[5], e[6], false);
      } else {
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
      }
      ctx.stroke();
    }

    // 4. Passive Nodes (with Keystone/Notable/Socket/Attribute frames + Heatmap glow)
    const q = this.searchQuery;
    for (const n of this.visibleNodes) {
      const [sx, sy] = this.worldToScreen(n.x, n.y);
      if (sx < -32 || sy < -32 || sx > w + 32 || sy > h + 32) continue;

      const r = this.nodeScreenRadius(n);
      const isHovered = n.id === this.hoveredId;
      const inPreview = this.previewPathIds.has(n.id);
      const heat = this.heatmapScores[String(n.id)] ?? 0;
      const isMatch =
        q.length > 0 &&
        (n.name.toLowerCase().includes(q) || n.sd.some((line) => line.toLowerCase().includes(q)));

      // Build Compare tree diff halos (green = only in mine, red = only in reference)
      const inMineOnly = this.diffOnlyMine.has(n.id);
      const inRefOnly = this.diffOnlyRef.has(n.id);
      if (inMineOnly || inRefOnly) {
        ctx.beginPath();
        ctx.arc(sx, sy, r + 5.5, 0, Math.PI * 2);
        ctx.fillStyle = inMineOnly ? "rgba(29, 107, 71, 0.38)" : "rgba(200, 75, 59, 0.42)";
        ctx.fill();
        ctx.strokeStyle = inMineOnly ? "#1d6b47" : "#c84b3b";
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }

      // Heatmap halo for best next upgrades
      if (heat > 0 && !n.alloc) {
        ctx.beginPath();
        ctx.arc(sx, sy, r + 5 + heat * 6, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(45, 164, 110, ${(0.18 + heat * 0.42).toFixed(2)})`;
        ctx.fill();
      }

      // Search match halo
      if (isMatch) {
        ctx.beginPath();
        ctx.arc(sx, sy, r + 7, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(212, 155, 53, 0.34)";
        ctx.fill();
      }

      // Node shape
      ctx.beginPath();
      if (n.type === "Keystone" || n.isQuestReward) {
        ctx.moveTo(sx, sy - r * 1.15);
        ctx.lineTo(sx + r * 1.15, sy);
        ctx.lineTo(sx, sy + r * 1.15);
        ctx.lineTo(sx - r * 1.15, sy);
        ctx.closePath();
      } else if (n.type === "Socket") {
        const s = r * 0.95;
        ctx.rect(sx - s, sy - s, s * 2, s * 2);
      } else {
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
      }

      // Fill color
      if (n.type === "ClassStart" || n.type === "AscendClassStart") {
        ctx.fillStyle = pos;
      } else if (n.alloc) {
        ctx.fillStyle = n.allocMode === 1 ? edgeWs1 : n.allocMode === 2 ? edgeWs2 : nodeAlloc;
      } else if (inPreview) {
        ctx.fillStyle = pos;
      } else if (heat > 0) {
        ctx.fillStyle = isDark ? "#286b4f" : "#67b790";
      } else {
        ctx.fillStyle =
          n.type === "Keystone" || n.type === "Notable"
            ? isDark
              ? "#434c60"
              : "#7c869a"
            : nodeColor;
      }
      ctx.fill();

      // WebP PoE 2 node icon sprite (clipped circularly inside node when zoomed in)
      const iconPath = n.icon;
      let drewIcon = false;
      if (iconPath && r >= 5.5 && this.atlasImg && this.atlasImg.complete && n.type !== "ClassStart" && n.type !== "AscendClassStart" && n.type !== "Socket") {
        const coords = this.atlasIcons.get(iconPath) ?? this.atlasIconsLower.get(iconPath.toLowerCase());
        if (coords) {
          const [col, row] = coords;
          const ts = this.atlasTileSize;
          ctx.save();
          ctx.beginPath();
          ctx.arc(sx, sy, Math.max(2, r - 1.2), 0, Math.PI * 2);
          ctx.clip();
          ctx.globalAlpha = n.alloc || inPreview || isHovered ? 1 : 0.62;
          ctx.drawImage(this.atlasImg, col * ts, row * ts, ts, ts, sx - r, sy - r, r * 2, r * 2);
          ctx.restore();
          drewIcon = true;
        }
      }

      // Frame ring for Notable / Keystone / Socket / Hover / Search
      if (isHovered || isMatch || n.type === "Keystone" || n.type === "Notable" || n.type === "Socket" || drewIcon) {
        ctx.beginPath();
        if (n.type === "Keystone" || n.isQuestReward) {
          ctx.moveTo(sx, sy - r * 1.15);
          ctx.lineTo(sx + r * 1.15, sy);
          ctx.lineTo(sx, sy + r * 1.15);
          ctx.lineTo(sx - r * 1.15, sy);
          ctx.closePath();
        } else if (n.type === "Socket") {
          const s = r * 0.95;
          ctx.rect(sx - s, sy - s, s * 2, s * 2);
        } else {
          ctx.arc(sx, sy, r, 0, Math.PI * 2);
        }
        ctx.strokeStyle = isHovered
          ? pos
          : isMatch
            ? caution
            : inMineOnly
              ? "#1d6b47"
              : inRefOnly
                ? "#c84b3b"
                : n.alloc
                  ? isDark
                    ? "#fff3d1"
                    : "#9c6d16"
                  : isDark
                    ? "#667188"
                    : "#5e687b";
        ctx.lineWidth = isHovered ? 2.4 : n.alloc && drewIcon ? 2.0 : n.type === "Keystone" ? 1.8 : 1.1;
        ctx.stroke();
      }

      // Attribute letter badge (S / D / I) when zoomed in enough and no sprite icon was drawn
      if (n.isAttribute && r >= 5.2 && !drewIcon) {
        const nm = n.name.toLowerCase();
        const ch = nm.includes("strength") ? "S" : nm.includes("dexterity") ? "D" : nm.includes("intelligence") ? "I" : "+";
        ctx.fillStyle = n.alloc ? (isDark ? "#111317" : "#ffffff") : textCol;
        ctx.font = `700 ${Math.max(8, Math.round(r * 1.15))}px system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(ch, sx, sy + 0.5);
      }

      // Notable / Keystone labels when zoomed in or hovered
      if (
        isHovered ||
        isMatch ||
        (this.scale >= 0.17 && (n.type === "Keystone" || (n.type === "Notable" && (n.alloc || heat > 0))))
      ) {
        ctx.font = "600 11px system-ui, sans-serif";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillStyle = textCol;
        ctx.fillText(n.name, sx + r + 5, sy);
      }
    }
  }
}
