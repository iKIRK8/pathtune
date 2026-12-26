import type { TreeNode } from "./types";

export interface TreeCanvasOptions {
  onHoverNode: (node: TreeNode | null) => void;
  onClickNode: (node: TreeNode) => void;
}

export class TreeCanvasController {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private nodes: TreeNode[] = [];
  private nodeMap = new Map<number, TreeNode>();
  private edges: Array<[number, number]> = [];
  private searchQuery = "";
  private hoveredId: number | null = null;
  private cx = 0;
  private cy = 0;
  private scale = 0.08;
  private dragging = false;
  private dragMoved = false;
  private lastX = 0;
  private lastY = 0;
  private opts: TreeCanvasOptions;
  private ro: ResizeObserver;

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

  public setData(nodes: TreeNode[], edges: Array<[number, number]>, shouldFit = false): void {
    this.nodes = nodes;
    this.edges = edges;
    this.nodeMap.clear();
    for (const n of nodes) this.nodeMap.set(n.id, n);
    if (shouldFit) this.fitView();
    else this.draw();
  }

  public setSearch(query: string): void {
    this.searchQuery = query.trim().toLowerCase();
    this.draw();
  }

  public zoomBy(factor: number): void {
    this.scale = Math.max(0.015, Math.min(1.6, this.scale * factor));
    this.draw();
  }

  public fitView(): void {
    const mainNodes = this.nodes.filter((n) => n.alloc);
    const pool = mainNodes.length >= 2 ? mainNodes : this.nodes;
    if (pool.length === 0) return;

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const n of pool) {
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.y > maxY) maxY = n.y;
    }
    const pad = 1.45;
    const spanX = Math.max(200, (maxX - minX) * pad);
    const spanY = Math.max(200, (maxY - minY) * pad);
    this.cx = (minX + maxX) / 2;
    this.cy = (minY + maxY) / 2;
    const w = Math.max(300, this.canvas.clientWidth);
    const h = Math.max(240, this.canvas.clientHeight);
    this.scale = Math.max(0.015, Math.min(1.1, Math.min(w / spanX, h / spanY)));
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

  private pickNode(clientX: number, clientY: number): TreeNode | null {
    const rect = this.canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    let best: TreeNode | null = null;
    let bestDist = 18;
    for (const n of this.nodes) {
      const [sx, sy] = this.worldToScreen(n.x, n.y);
      const d = Math.hypot(mx - sx, my - sy);
      const r = this.nodeRadius(n) + 6;
      if (d <= Math.max(r, 12) && d < bestDist) {
        bestDist = d;
        best = n;
      }
    }
    return best;
  }

  private nodeRadius(n: TreeNode): number {
    const t = n.type;
    if (t === "ClassStart" || t === "AscendClassStart") return 11;
    if (t === "Keystone") return 10;
    if (t === "Notable") return 7.5;
    if (t === "Socket" || t === "Mastery") return 7;
    return 4.6;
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
        this.draw();
        this.opts.onHoverNode(null);
      }
    });

    this.canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.16 : 0.86;
        this.zoomBy(factor);
      },
      { passive: false }
    );
  }

  public draw(): void {
    const cs = getComputedStyle(document.documentElement);
    const bg = cs.getPropertyValue("--tree-bg").trim() || "#0f1115";
    const edgeColor = cs.getPropertyValue("--tree-edge").trim() || "#2c3340";
    const edgeAlloc = cs.getPropertyValue("--tree-edge-alloc").trim() || "#b9c2d0";
    const nodeColor = cs.getPropertyValue("--tree-node").trim() || "#3a4252";
    const nodeAlloc = cs.getPropertyValue("--tree-node-alloc").trim() || "#e6ebf2";
    const pos = cs.getPropertyValue("--positive").trim() || "#2da46e";
    const caution = cs.getPropertyValue("--caution").trim() || "#d49b35";
    const textCol = cs.getPropertyValue("--text-primary").trim() || "#eceef2";

    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const ctx = this.ctx;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Draw edges
    ctx.lineCap = "round";
    for (const [aId, bId] of this.edges) {
      const a = this.nodeMap.get(aId);
      const b = this.nodeMap.get(bId);
      if (!a || !b) continue;
      if (a.isAscendancy !== b.isAscendancy) continue;
      const [ax, ay] = this.worldToScreen(a.x, a.y);
      const [bx, by] = this.worldToScreen(b.x, b.y);
      const bothAlloc = a.alloc && b.alloc;
      ctx.strokeStyle = bothAlloc ? edgeAlloc : edgeColor;
      ctx.lineWidth = bothAlloc ? 2.2 : 1.1;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
    }

    // Draw nodes
    const q = this.searchQuery;
    for (const n of this.nodes) {
      const [sx, sy] = this.worldToScreen(n.x, n.y);
      if (sx < -30 || sy < -30 || sx > w + 30 || sy > h + 30) continue;

      const r = this.nodeRadius(n);
      const isHovered = n.id === this.hoveredId;
      const isMatch =
        q.length > 0 &&
        (n.name.toLowerCase().includes(q) || n.sd.some((line) => line.toLowerCase().includes(q)));

      ctx.beginPath();
      if (n.type === "Keystone") {
        ctx.moveTo(sx, sy - r);
        ctx.lineTo(sx + r, sy);
        ctx.lineTo(sx, sy + r);
        ctx.lineTo(sx - r, sy);
        ctx.closePath();
      } else if (n.type === "Notable") {
        ctx.rect(sx - r, sy - r, r * 2, r * 2);
      } else {
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
      }

      if (n.type === "ClassStart" || n.type === "AscendClassStart") {
        ctx.fillStyle = pos;
        ctx.fill();
        ctx.strokeStyle = bg;
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (n.alloc) {
        ctx.fillStyle = n.isAscendancy ? caution : nodeAlloc;
        ctx.fill();
        ctx.strokeStyle = isHovered ? pos : edgeAlloc;
        ctx.lineWidth = isHovered ? 2.4 : 1.2;
        ctx.stroke();
      } else {
        ctx.fillStyle = isMatch ? caution : bg;
        ctx.fill();
        ctx.strokeStyle = isHovered ? pos : isMatch ? caution : nodeColor;
        ctx.lineWidth = isHovered ? 2.2 : isMatch ? 2.0 : 1.3;
        ctx.stroke();
      }

      if (n.type === "Notable" || n.type === "Keystone" || isHovered) {
        if (this.scale > 0.16 || isHovered || isMatch) {
          ctx.font = isHovered ? "600 11px system-ui, sans-serif" : "500 10px system-ui, sans-serif";
          ctx.fillStyle = textCol;
          ctx.textAlign = "center";
          ctx.fillText(n.name, sx, sy - r - 5);
        }
      }
    }
  }
}
