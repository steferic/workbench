//! Dark-mode Repository Map UI: HTML5 Canvas Zoomable Squarified Treemap
//! (scales to 25,000+ files at 60fps with Language / Hotspots / Git Changes
//! lenses) + Collapsed Static Module Dependency Graph + File Preview Drawer.

pub(super) const HTML: &str = r##"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Workbench · Repository Map</title>
<style>
:root{
  color-scheme:dark;
  --bg:#13141a;
  --surface:#181921;
  --surface-2:#20222c;
  --border:rgba(255,255,255,0.08);
  --border-strong:rgba(255,255,255,0.15);
  --fg:#eceff6;
  --fg-dim:#9599ab;
  --fg-faint:#636779;
  --accent:#8ea8f8;
  --success:#4ade80;
  --warning:#e8b878;
  --error:#f47885;
  --special:#b692f6;
  --selection:rgba(255,255,255,0.09);
  --mono:"SF Mono","JetBrains Mono","Fira Code",ui-monospace,Menlo,Monaco,monospace;
  --sans:-apple-system,BlinkMacSystemFont,"SF Pro Text","Inter","Segoe UI",sans-serif;
}
*{box-sizing:border-box}
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:var(--bg);color:var(--fg);font-family:var(--sans);-webkit-font-smoothing:antialiased}
button,select,input{font:inherit;color:inherit}
button{cursor:pointer}
.app{display:flex;flex-direction:column;width:100%;height:100%;overflow:hidden}
.topbar{height:44px;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:0 12px;background:var(--surface);border-bottom:1px solid var(--border);flex-shrink:0}
.group{display:flex;align-items:center;gap:8px;min-width:0}
.select{background:var(--bg);border:1px solid var(--border);border-radius:7px;padding:4px 8px;font-size:12px;font-weight:500;color:var(--fg);outline:none;max-width:200px}
.select:focus{border-color:var(--accent)}
.seg{display:inline-flex;background:var(--bg);border:1px solid var(--border);border-radius:7px;padding:2px;gap:2px}
.seg button{border:0;background:transparent;color:var(--fg-dim);padding:3px 9px;border-radius:5px;font-size:11.5px;font-weight:500;transition:background .12s,color .12s}
.seg button:hover{color:var(--fg)}
.seg button.active{background:var(--selection);color:var(--fg)}
.search-wrap{display:flex;align-items:center;gap:6px;background:var(--bg);border:1px solid var(--border);border-radius:7px;padding:4px 8px;width:220px}
.search-wrap:focus-within{border-color:var(--accent)}
.search-wrap input{border:0;background:transparent;outline:none;font-size:11.5px;width:100%;color:var(--fg)}
.search-wrap input::placeholder{color:var(--fg-faint)}
.match-badge{font-family:var(--mono);font-size:10px;color:var(--accent);white-space:nowrap}
.icon-btn{border:1px solid var(--border);background:var(--bg);color:var(--fg-dim);border-radius:7px;padding:4px 9px;font-size:11.5px;transition:background .12s,color .12s}
.icon-btn:hover{background:var(--surface-2);color:var(--fg)}
.subbar{height:34px;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:0 12px;background:rgba(24,25,33,0.65);border-bottom:1px solid var(--border);flex-shrink:0;font-size:11.5px}
.crumbs{display:flex;align-items:center;gap:4px;overflow-x:auto;white-space:nowrap;min-width:0}
.crumb{border:0;background:transparent;color:var(--fg-dim);padding:2px 6px;border-radius:5px;font-family:var(--mono);font-size:11px}
.crumb:hover{background:var(--selection);color:var(--fg)}
.crumb.current{color:var(--fg);font-weight:600}
.crumb-sep{color:var(--fg-faint);font-size:11px}
.stats{display:flex;align-items:center;gap:12px;font-family:var(--mono);font-size:11px;color:var(--fg-dim);flex-shrink:0}
.legend{display:flex;align-items:center;gap:8px;font-size:10.5px;color:var(--fg-dim);flex-shrink:0}
.leg-item{display:inline-flex;align-items:center;gap:4px}
.leg-dot{width:8px;height:8px;border-radius:2px;display:inline-block}
.main{flex:1;display:flex;min-height:0;position:relative;overflow:hidden}
.stage{flex:1;position:relative;min-width:0;min-height:0;overflow:hidden;background:var(--bg)}
canvas#treemapCanvas{width:100%;height:100%;display:block;cursor:pointer}
.modules-stage{position:absolute;inset:0;overflow:hidden;display:none}
.modules-stage.active{display:block}
svg#modulesSvg{width:100%;height:100%;display:block}
.drawer{width:390px;max-width:45vw;background:var(--surface);border-left:1px solid var(--border);display:none;flex-direction:column;min-height:0;flex-shrink:0}
.drawer.open{display:flex}
.drawer-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;border-bottom:1px solid var(--border)}
.drawer-title{font-family:var(--mono);font-size:12px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.drawer-meta{display:flex;flex-wrap:wrap;gap:6px;padding:8px 12px;border-bottom:1px solid var(--border);font-size:11px;color:var(--fg-dim)}
.pill{background:var(--bg);border:1px solid var(--border);border-radius:5px;padding:2px 6px;font-family:var(--mono);font-size:10.5px}
.pill.dirty{border-color:rgba(232,184,120,0.45);color:var(--warning)}
.pill.hot{border-color:rgba(244,120,133,0.45);color:var(--error)}
.drawer-body{flex:1;overflow:auto;padding:10px 12px;font-family:var(--mono);font-size:11px;line-height:1.52;white-space:pre;color:#d6d9e6;user-select:text}
.drawer-actions{display:flex;gap:6px;padding:8px 12px;border-top:1px solid var(--border)}
.btn-primary{border:0;background:var(--accent);color:#0d0e13;border-radius:6px;padding:5px 10px;font-size:11.5px;font-weight:600}
.btn-primary:hover{filter:brightness(1.08)}
.mod-list{display:flex;flex-direction:column;gap:6px;padding:10px 12px;overflow:auto;flex:1}
.mod-edge-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border-radius:6px;background:var(--bg);border:1px solid var(--border);font-size:11px}
.mod-edge-row:hover{border-color:var(--border-strong)}
.tooltip{position:fixed;pointer-events:none;z-index:50;background:rgba(24,25,33,0.96);border:1px solid var(--border-strong);border-radius:8px;padding:7px 10px;font-size:11px;box-shadow:0 12px 32px rgba(0,0,0,0.6);max-width:340px;display:none}
.tooltip .tt-path{font-family:var(--mono);font-weight:600;color:var(--fg);word-break:break-all;margin-bottom:3px}
.tooltip .tt-meta{font-family:var(--mono);font-size:10px;color:var(--fg-dim);display:flex;flex-wrap:wrap;gap:8px}
.empty-overlay{position:absolute;inset:0;display:none;align-items:center;justify-content:center;flex-direction:column;gap:8px;color:var(--fg-dim);font-size:12.5px;background:rgba(19,20,26,0.75)}
.empty-overlay.show{display:flex}
</style>
</head>
<body>
<div class="app">
  <header class="topbar">
    <div class="group">
      <select id="workspaceSelect" class="select" aria-label="Workspace"></select>
      <div class="seg" role="tablist" aria-label="View Mode">
        <button id="viewTreemap" class="active" data-view="treemap">Treemap</button>
        <button id="viewModules" data-view="modules">Modules</button>
      </div>
      <div id="lensGroup" class="seg" role="group" aria-label="Color Lens">
        <button class="active" data-lens="language">Language</button>
        <button data-lens="hotspots">Hotspots</button>
        <button data-lens="dirty">Git Changes</button>
      </div>
      <select id="metricSelect" class="select" title="Tile area metric">
        <option value="size">Area: Size</option>
        <option value="files">Area: File count</option>
        <option value="churn">Area: Git churn</option>
      </select>
    </div>
    <div class="group">
      <div class="search-wrap">
        <input id="searchInput" type="search" placeholder="Filter files or folders (/)" autocomplete="off">
        <span id="matchBadge" class="match-badge"></span>
      </div>
      <button id="refreshBtn" class="icon-btn" title="Rescan repository">Refresh</button>
    </div>
  </header>

  <div class="subbar">
    <div id="crumbs" class="crumbs"></div>
    <div style="display:flex;align-items:center;gap:14px">
      <div id="legend" class="legend"></div>
      <div id="stats" class="stats"></div>
    </div>
  </div>

  <div class="main">
    <div class="stage" id="stage">
      <canvas id="treemapCanvas"></canvas>
      <div id="modulesStage" class="modules-stage">
        <svg id="modulesSvg"></svg>
      </div>
      <div id="statusOverlay" class="empty-overlay show">Loading repository map...</div>
    </div>

    <aside id="drawer" class="drawer">
      <div class="drawer-head">
        <div id="drawerTitle" class="drawer-title"></div>
        <button id="drawerClose" class="icon-btn">Close</button>
      </div>
      <div id="drawerMeta" class="drawer-meta"></div>
      <div id="drawerBody" class="drawer-body"></div>
      <div id="drawerActions" class="drawer-actions"></div>
    </aside>
  </div>
</div>
<div id="tooltip" class="tooltip"></div>

<script>
(() => {
  const $ = (id) => document.getElementById(id);

  const LANG_COLORS = {
    ts: '#5b8def', tsx: '#7aa2f7', js: '#d9a74a', jsx: '#e6b85c', mjs: '#d9a74a', cjs: '#d9a74a',
    rs: '#d97757', py: '#6db582', go: '#58b8c9', rb: '#d66b7d', java: '#c98a5b', swift: '#e07a5f',
    c: '#7e96b8', h: '#7e96b8', cpp: '#6e89b8', cc: '#6e89b8', hpp: '#6e89b8', cs: '#8f84d6',
    css: '#a78bfa', scss: '#b692f6', html: '#e08468', vue: '#5fb88c', svelte: '#df7857',
    json: '#6c7a89', toml: '#7a869a', yaml: '#7a869a', yml: '#7a869a',
    md: '#5da8a2', mdx: '#5da8a2', sql: '#c9935b', sh: '#68a67d', bash: '#68a67d', zsh: '#68a67d',
    svg: '#c97e9a', png: '#b8728c', jpg: '#b8728c', webp: '#b8728c', glsl: '#9b7fd6', wgsl: '#9b7fd6'
  };

  const STATUS_COLORS = {
    modified: '#e8b878',
    added: '#4ade80',
    untracked: '#4ade80',
    deleted: '#f47885',
    renamed: '#8ea8f8',
    changed: '#e8b878'
  };

  const state = {
    workspaces: [],
    workspaceId: new URLSearchParams(location.search).get('workspace') || '',
    view: 'treemap', // 'treemap' | 'modules'
    lens: 'language', // 'language' | 'hotspots' | 'dirty'
    metric: 'size', // 'size' | 'files' | 'churn'
    query: '',
    treeData: null,
    rootNode: null,
    zoomPath: '',
    maxCommits: 1,
    hitBoxes: [], // flat drawn rects for fast O(n) reverse hit-testing
    hoverRect: null,
    selectedFile: null,
    modulesData: null,
    selectedModuleId: null,
    hoveredModuleId: null,
    modTransform: { x: 0, y: 0, k: 1 },
  };

  const canvas = $('treemapCanvas');
  const ctx = canvas.getContext('2d');

  function formatBytes(b) {
    if (!b || b < 1024) return `${b || 0} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  }

  function langColor(ext) {
    return LANG_COLORS[(ext || '').toLowerCase()] || '#4f5569';
  }

  function heatColor(commits, maxCommits) {
    if (!commits) return '#222531';
    const t = Math.min(1, Math.log1p(commits) / Math.log1p(Math.max(maxCommits, 4)));
    if (t < 0.45) {
      const u = t / 0.45;
      return `rgb(${Math.round(45 + 115 * u)}, ${Math.round(52 + 80 * u)}, ${Math.round(78 - 10 * u)})`;
    }
    const u = (t - 0.45) / 0.55;
    return `rgb(${Math.round(160 + 84 * u)}, ${Math.round(132 - 32 * u)}, ${Math.round(68 + 18 * u)})`;
  }

  function fileFillColor(node) {
    if (state.lens === 'dirty') {
      return node.status ? (STATUS_COLORS[node.status] || '#e8b878') : '#1c1e28';
    }
    if (state.lens === 'hotspots') {
      return heatColor(node.commits || 0, state.maxCommits);
    }
    return langColor(node.extension);
  }

  function buildHierarchy(treeData) {
    const root = {
      name: treeData.name,
      path: '',
      isDir: true,
      children: [],
      childMap: new Map(),
      size: 0,
      files: 0,
      dirty: 0,
      commits: 0,
    };
    let maxCommits = 1;

    for (const entry of treeData.entries) {
      const parts = entry.path.split('/');
      let cur = root;
      let acc = '';
      for (let i = 0; i < parts.length - 1; i++) {
        acc = acc ? `${acc}/${parts[i]}` : parts[i];
        let dir = cur.childMap.get(parts[i]);
        if (!dir) {
          dir = {
            name: parts[i],
            path: acc,
            isDir: true,
            children: [],
            childMap: new Map(),
            size: 0,
            files: 0,
            dirty: 0,
            commits: 0,
          };
          cur.childMap.set(parts[i], dir);
          cur.children.push(dir);
        }
        cur = dir;
      }
      const commits = entry.commits || 0;
      if (commits > maxCommits) maxCommits = commits;
      const fileNode = {
        name: entry.name,
        path: entry.path,
        isDir: false,
        extension: entry.extension || '',
        size: Math.max(entry.size || 0, 128),
        rawSize: entry.size || 0,
        files: 1,
        dirty: entry.status ? 1 : 0,
        status: entry.status || null,
        commits,
        children: [],
      };
      cur.children.push(fileNode);
    }

    function rollup(node) {
      if (!node.isDir) return;
      let size = 0, files = 0, dirty = 0, commits = 0;
      for (const ch of node.children) {
        rollup(ch);
        size += ch.size;
        files += ch.files;
        dirty += ch.dirty;
        commits += ch.commits;
      }
      node.size = Math.max(size, 1);
      node.files = files;
      node.dirty = dirty;
      node.commits = commits;
      node.children.sort((a, b) => nodeWeight(b) - nodeWeight(a));
    }
    state.maxCommits = maxCommits;
    rollup(root);
    return root;
  }

  function nodeWeight(node) {
    if (state.metric === 'files') return Math.max(node.files || 1, 1);
    if (state.metric === 'churn') return Math.max((node.commits || 0) + 0.35, 0.35);
    return Math.max(node.size || 1, 1);
  }

  function resortHierarchy(node) {
    if (!node || !node.isDir) return;
    for (const ch of node.children) resortHierarchy(ch);
    node.children.sort((a, b) => nodeWeight(b) - nodeWeight(a));
  }

  function findNodeByPath(root, path) {
    if (!root || !path) return root;
    const parts = path.split('/');
    let cur = root;
    for (const part of parts) {
      if (!cur.childMap) return root;
      const next = cur.childMap.get(part);
      if (!next) return root;
      cur = next;
    }
    return cur;
  }

  // Squarified treemap layout (Bruls, Huizing, van Wijk)
  function squarify(items, x, y, w, h) {
    if (!items.length || w <= 1 || h <= 1) return [];
    const total = items.reduce((s, it) => s + it.w, 0);
    if (total <= 0) return [];
    const areaScale = (w * h) / total;
    const scaled = items.map((it) => ({ node: it.node, area: it.w * areaScale }));
    const rects = [];

    let rx = x, ry = y, rw = w, rh = h;
    let idx = 0;

    function worstRatio(row, side) {
      if (!row.length || side <= 0) return Infinity;
      let sum = 0, minA = Infinity, maxA = 0;
      for (const r of row) {
        sum += r.area;
        if (r.area < minA) minA = r.area;
        if (r.area > maxA) maxA = r.area;
      }
      if (minA <= 0 || sum <= 0) return Infinity;
      const s2 = side * side;
      const sum2 = sum * sum;
      return Math.max((s2 * maxA) / sum2, sum2 / (s2 * minA));
    }

    while (idx < scaled.length && rw > 1 && rh > 1) {
      const horiz = rw >= rh;
      const side = horiz ? rh : rw;
      const row = [scaled[idx++]];
      let best = worstRatio(row, side);
      while (idx < scaled.length) {
        row.push(scaled[idx]);
        const nextRatio = worstRatio(row, side);
        if (nextRatio <= best) {
          best = nextRatio;
          idx++;
        } else {
          row.pop();
          break;
        }
      }
      const rowArea = row.reduce((s, r) => s + r.area, 0);
      const thick = side > 0 ? rowArea / side : 0;
      let offset = 0;
      for (const r of row) {
        const len = thick > 0 ? r.area / thick : 0;
        if (horiz) {
          rects.push({ node: r.node, x: rx, y: ry + offset, w: thick, h: len });
        } else {
          rects.push({ node: r.node, x: rx + offset, y: ry, w: len, h: thick });
        }
        offset += len;
      }
      if (horiz) {
        rx += thick;
        rw -= thick;
      } else {
        ry += thick;
        rh -= thick;
      }
    }
    return rects;
  }

  function renderTreemap() {
    if (state.view !== 'treemap' || !state.rootNode) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    ctx.fillStyle = '#13141a';
    ctx.fillRect(0, 0, rect.width, rect.height);

    const focusNode = findNodeByPath(state.rootNode, state.zoomPath) || state.rootNode;
    const q = state.query.trim().toLowerCase();
    const hitBoxes = [];
    let matchCount = 0;

    function matchesQuery(node) {
      if (!q) return true;
      return node.path.toLowerCase().includes(q) || node.name.toLowerCase().includes(q);
    }

    function drawDir(dirNode, x, y, w, h, depth) {
      if (w < 3 || h < 3) return;
      const pad = depth === 0 ? 6 : 2;
      const headerH = depth > 0 && w > 54 && h > 26 ? 18 : 0;

      if (depth > 0) {
        ctx.fillStyle = depth === 1 ? '#1a1c26' : '#171922';
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = depth === 1 ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.07)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1));

        if (headerH > 0) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(x + 3, y + 1, Math.max(0, w - 6), headerH);
          ctx.clip();
          ctx.font = depth === 1 ? '600 11px -apple-system, sans-serif' : '500 10px -apple-system, sans-serif';
          ctx.fillStyle = dirNode.dirty > 0 && state.lens === 'dirty' ? '#e8b878' : '#c8cddf';
          const badge = dirNode.files > 1 ? ` (${dirNode.files})` : '';
          ctx.fillText(dirNode.name + badge, x + 5, y + 13);
          ctx.restore();
          hitBoxes.push({ node: dirNode, x, y, w, h: headerH, isHeader: true });
        } else {
          hitBoxes.push({ node: dirNode, x, y, w, h, isHeader: false });
        }
      }

      const ix = x + pad;
      const iy = y + headerH + (depth === 0 ? pad : 2);
      const iw = w - pad * 2;
      const ih = h - headerH - (depth === 0 ? pad * 2 : pad + 2);
      if (iw < 3 || ih < 3 || !dirNode.children.length) return;

      // Stop recursing if the sub-box is already tiny so 25k files draw in <12ms.
      if (depth >= 4 || (iw < 24 && ih < 24)) {
        if (depth > 0 && headerH === 0) return;
        ctx.fillStyle = state.lens === 'dirty'
          ? (dirNode.dirty > 0 ? 'rgba(232,184,120,0.45)' : '#1e202b')
          : state.lens === 'hotspots'
            ? heatColor(dirNode.commits, state.maxCommits * 3)
            : '#2c3142';
        ctx.fillRect(ix, iy, iw, ih);
        hitBoxes.push({ node: dirNode, x: ix, y: iy, w: iw, h: ih, isHeader: false });
        return;
      }

      const items = dirNode.children.map((ch) => ({ node: ch, w: nodeWeight(ch) }));
      const boxes = squarify(items, ix, iy, iw, ih);

      for (const box of boxes) {
        const ch = box.node;
        if (box.w < 1.5 || box.h < 1.5) continue;
        if (ch.isDir) {
          drawDir(ch, box.x + 1, box.y + 1, box.w - 2, box.h - 2, depth + 1);
        } else {
          const isMatch = matchesQuery(ch);
          if (q && isMatch) matchCount++;
          const fill = fileFillColor(ch);
          const bx = box.x + 1, by = box.y + 1, bw = Math.max(1, box.w - 2), bh = Math.max(1, box.h - 2);
          ctx.save();
          if (q && !isMatch) ctx.globalAlpha = 0.14;
          else if (state.lens === 'dirty' && !ch.status) ctx.globalAlpha = 0.55;
          else ctx.globalAlpha = 0.86;
          ctx.fillStyle = fill;
          ctx.fillRect(bx, by, bw, bh);
          ctx.restore();

          if (q && isMatch) {
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.5;
            ctx.strokeRect(bx + 0.5, by + 0.5, Math.max(0, bw - 1), Math.max(0, bh - 1));
          } else if (state.selectedFile === ch.path) {
            ctx.strokeStyle = '#8ea8f8';
            ctx.lineWidth = 2;
            ctx.strokeRect(bx + 1, by + 1, Math.max(0, bw - 2), Math.max(0, bh - 2));
          } else if (bw > 4 && bh > 4) {
            ctx.strokeStyle = 'rgba(12,13,18,0.55)';
            ctx.lineWidth = 1;
            ctx.strokeRect(bx + 0.5, by + 0.5, Math.max(0, bw - 1), Math.max(0, bh - 1));
          }

          if (bw > 46 && bh > 16) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(bx + 3, by + 2, bw - 6, bh - 4);
            ctx.clip();
            ctx.font = '500 10.5px "SF Mono", Menlo, monospace';
            ctx.fillStyle = (q && !isMatch) ? 'rgba(236,239,246,0.22)' : 'rgba(13,14,19,0.92)';
            if (state.lens === 'dirty' && !ch.status) ctx.fillStyle = 'rgba(149,153,171,0.55)';
            if (state.lens === 'hotspots' && !ch.commits) ctx.fillStyle = 'rgba(149,153,171,0.55)';
            ctx.fillText(ch.name, bx + 4, by + 13);
            if (bh > 30 && bw > 64) {
              ctx.font = '400 9.5px "SF Mono", Menlo, monospace';
              ctx.globalAlpha = 0.72;
              const sub = state.lens === 'hotspots'
                ? `${ch.commits} commits`
                : state.lens === 'dirty' && ch.status
                  ? ch.status
                  : formatBytes(ch.rawSize);
              ctx.fillText(sub, bx + 4, by + 25);
            }
            ctx.restore();
          }

          hitBoxes.push({ node: ch, x: bx, y: by, w: bw, h: bh, isHeader: false });
        }
      }
    }

    drawDir(focusNode, 0, 0, rect.width, rect.height, 0);
    state.hitBoxes = hitBoxes;

    // Hover outline
    if (state.hoverRect) {
      const hr = state.hoverRect;
      ctx.strokeStyle = '#eceff6';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(hr.x + 0.5, hr.y + 0.5, Math.max(0, hr.w - 1), Math.max(0, hr.h - 1));
    }

    $('matchBadge').textContent = q ? `${matchCount} match${matchCount === 1 ? '' : 'es'}` : '';
    renderCrumbs(focusNode);
    renderLegend();
    renderStats(focusNode);
  }

  function renderCrumbs(focusNode) {
    const el = $('crumbs');
    el.innerHTML = '';
    if (state.view === 'modules') {
      const span = document.createElement('span');
      span.className = 'crumb current';
      span.textContent = `${state.modulesData?.name || ''} · Static Module Dependencies (click a box to focus edges, double-click to inspect in Treemap)`;
      el.appendChild(span);
      return;
    }
    const parts = state.zoomPath ? state.zoomPath.split('/') : [];
    const rootBtn = document.createElement('button');
    rootBtn.className = 'crumb' + (parts.length === 0 ? ' current' : '');
    rootBtn.textContent = state.rootNode ? state.rootNode.name : 'root';
    rootBtn.onclick = () => { state.zoomPath = ''; renderTreemap(); };
    el.appendChild(rootBtn);
    let acc = '';
    parts.forEach((p, idx) => {
      const sep = document.createElement('span');
      sep.className = 'crumb-sep';
      sep.textContent = '/';
      el.appendChild(sep);
      acc = acc ? `${acc}/${p}` : p;
      const target = acc;
      const btn = document.createElement('button');
      btn.className = 'crumb' + (idx === parts.length - 1 ? ' current' : '');
      btn.textContent = p;
      btn.onclick = () => { state.zoomPath = target; renderTreemap(); };
      el.appendChild(btn);
    });
  }

  function renderLegend() {
    const el = $('legend');
    if (state.view === 'modules') {
      el.innerHTML = `<span class="leg-item"><span class="leg-dot" style="background:#8ea8f8"></span>Imports</span>
        <span class="leg-item"><span class="leg-dot" style="background:#4ade80"></span>Imported by</span>`;
      return;
    }
    if (state.lens === 'dirty') {
      el.innerHTML = `<span class="leg-item"><span class="leg-dot" style="background:#e8b878"></span>Modified</span>
        <span class="leg-item"><span class="leg-dot" style="background:#4ade80"></span>Added/New</span>
        <span class="leg-item"><span class="leg-dot" style="background:#f47885"></span>Deleted</span>`;
    } else if (state.lens === 'hotspots') {
      el.innerHTML = `<span class="leg-item"><span class="leg-dot" style="background:#222531"></span>Quiet</span>
        <span class="leg-item"><span class="leg-dot" style="background:#a08444"></span>Active</span>
        <span class="leg-item"><span class="leg-dot" style="background:#f46456"></span>Hotspot</span>`;
    } else {
      el.innerHTML = `<span class="leg-item"><span class="leg-dot" style="background:#5b8def"></span>TS</span>
        <span class="leg-item"><span class="leg-dot" style="background:#d97757"></span>Rust</span>
        <span class="leg-item"><span class="leg-dot" style="background:#6db582"></span>Py</span>
        <span class="leg-item"><span class="leg-dot" style="background:#a78bfa"></span>CSS</span>
        <span class="leg-item"><span class="leg-dot" style="background:#5da8a2"></span>MD</span>`;
    }
  }

  function renderStats(focusNode) {
    const el = $('stats');
    if (state.view === 'modules' && state.modulesData) {
      el.textContent = `${state.modulesData.modules.length} modules · ${state.modulesData.edges.length} links`;
      return;
    }
    if (!focusNode) { el.textContent = ''; return; }
    const trunc = state.treeData?.truncated ? ' (capped 25k)' : '';
    el.textContent = `${focusNode.files.toLocaleString()} files · ${formatBytes(focusNode.size)} · ${focusNode.dirty} dirty${trunc}`;
  }

  function hitTest(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    // Reverse order so deepest/front-most child wins
    for (let i = state.hitBoxes.length - 1; i >= 0; i--) {
      const b = state.hitBoxes[i];
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        return b;
      }
    }
    return null;
  }

  canvas.addEventListener('mousemove', (e) => {
    const hit = hitTest(e.clientX, e.clientY);
    const prev = state.hoverRect;
    state.hoverRect = hit;
    if (hit !== prev) renderTreemap();
    const tt = $('tooltip');
    if (!hit) {
      tt.style.display = 'none';
      return;
    }
    const n = hit.node;
    tt.innerHTML = `<div class="tt-path">${escapeHtml(n.path || n.name)}</div>
      <div class="tt-meta">
        <span>${n.isDir ? `${n.files.toLocaleString()} files` : (n.extension || 'file')}</span>
        <span>${formatBytes(n.isDir ? n.size : n.rawSize)}</span>
        ${n.commits ? `<span>${n.commits} commits</span>` : ''}
        ${n.status ? `<span style="color:${STATUS_COLORS[n.status] || '#e8b878'}">${n.status}</span>` : ''}
        ${n.isDir && n.dirty ? `<span style="color:#e8b878">${n.dirty} dirty</span>` : ''}
        <span style="color:#8ea8f8">${n.isDir ? 'Click to zoom' : 'Click to preview'}</span>
      </div>`;
    tt.style.display = 'block';
    const left = Math.min(window.innerWidth - 350, e.clientX + 14);
    const top = Math.min(window.innerHeight - 90, e.clientY + 14);
    tt.style.left = `${Math.max(8, left)}px`;
    tt.style.top = `${Math.max(8, top)}px`;
  });

  canvas.addEventListener('mouseleave', () => {
    state.hoverRect = null;
    $('tooltip').style.display = 'none';
    renderTreemap();
  });

  canvas.addEventListener('click', (e) => {
    const hit = hitTest(e.clientX, e.clientY);
    if (!hit) return;
    if (hit.node.isDir) {
      state.zoomPath = hit.node.path;
      state.hoverRect = null;
      $('tooltip').style.display = 'none';
      renderTreemap();
    } else {
      openFilePreview(hit.node);
    }
  });

  async function openFilePreview(node) {
    state.selectedFile = node.path;
    renderTreemap();
    const drawer = $('drawer');
    drawer.classList.add('open');
    $('drawerTitle').textContent = node.path;
    $('drawerMeta').innerHTML = `<span class="pill">${formatBytes(node.rawSize)}</span>
      ${node.commits ? `<span class="pill hot">${node.commits} commits</span>` : ''}
      ${node.status ? `<span class="pill dirty">${node.status}</span>` : ''}`;
    $('drawerBody').textContent = 'Loading file...';
    $('drawerActions').innerHTML = `<button class="icon-btn" id="copyPathBtn">Copy path</button>`;
    $('copyPathBtn').onclick = () => navigator.clipboard?.writeText(node.path).catch(() => {});

    try {
      const res = await fetch(`/api/file?workspace=${encodeURIComponent(state.workspaceId)}&path=${encodeURIComponent(node.path)}`);
      if (!res.ok) {
        $('drawerBody').textContent = await res.text();
        return;
      }
      const file = await res.json();
      $('drawerMeta').innerHTML = `<span class="pill">${escapeHtml(file.language)}</span>
        <span class="pill">${formatBytes(file.bytes)}</span>
        ${node.commits ? `<span class="pill hot">${node.commits} commits</span>` : ''}
        ${node.status ? `<span class="pill dirty">${node.status}</span>` : ''}
        ${file.truncated ? `<span class="pill">truncated</span>` : ''}`;
      const lines = file.content.split('\n');
      const pad = String(lines.length).length;
      $('drawerBody').textContent = lines.map((l, i) => `${String(i + 1).padStart(pad, ' ')}  ${l}`).join('\n');
    } catch (err) {
      $('drawerBody').textContent = String(err);
    }
  }

  // --- Collapsed Static Module Dependency Graph ---
  async function loadModules() {
    if (!state.workspaceId) return;
    showStatus('Analyzing module dependencies...');
    try {
      const res = await fetch(`/api/modules?workspace=${encodeURIComponent(state.workspaceId)}`);
      if (!res.ok) throw new Error(await res.text());
      state.modulesData = await res.json();
      hideStatus();
      renderModules();
    } catch (err) {
      showStatus(`Failed to analyze modules: ${err.message || err}`);
    }
  }

  function renderModules() {
    if (state.view !== 'modules' || !state.modulesData) return;
    const svg = $('modulesSvg');
    const stage = $('modulesStage');
    const W = stage.clientWidth || 960;
    const H = stage.clientHeight || 640;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);

    const mods = state.modulesData.modules;
    const edges = state.modulesData.edges;
    renderCrumbs(null);
    renderLegend();
    renderStats(null);

    if (!mods.length) {
      svg.innerHTML = '';
      showStatus('No modules found in this workspace.');
      return;
    }

    // Layered grid ordered by (out_degree - in_degree) so entrypoints sit at top
    // and shared foundation libraries sit near the bottom.
    const sorted = [...mods].sort((a, b) => (b.out_degree - b.in_degree) - (a.out_degree - a.in_degree) || b.bytes - a.bytes);
    const cols = Math.max(2, Math.min(5, Math.ceil(Math.sqrt(sorted.length * 1.25))));
    const rows = Math.ceil(sorted.length / cols);
    const nodeW = Math.min(200, Math.max(138, Math.floor((W - 80) / cols) - 28));
    const nodeH = 66;
    const gapX = Math.max(24, Math.floor((W - 60 - cols * nodeW) / Math.max(cols - 1, 1)));
    const gapY = Math.max(36, Math.floor((H - 80 - rows * nodeH) / Math.max(rows - 1, 1)));
    const startX = Math.max(30, Math.floor((W - (cols * nodeW + (cols - 1) * gapX)) / 2));
    const startY = Math.max(36, Math.floor((H - (rows * nodeH + (rows - 1) * gapY)) / 2));

    const pos = new Map();
    sorted.forEach((m, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = startX + col * (nodeW + gapX);
      const y = startY + row * (nodeH + gapY);
      pos.set(m.id, { x, y, cx: x + nodeW / 2, cy: y + nodeH / 2, m });
    });

    const activeId = state.hoveredModuleId || state.selectedModuleId;
    const connected = new Set();
    if (activeId) {
      connected.add(activeId);
      for (const e of edges) {
        if (e.from === activeId) connected.add(e.to);
        if (e.to === activeId) connected.add(e.from);
      }
    }

    const parts = [];
    parts.push(`<defs>
      <marker id="arr-out" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#8ea8f8"/></marker>
      <marker id="arr-in" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#4ade80"/></marker>
      <marker id="arr-dim" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="rgba(149,153,171,0.35)"/></marker>
    </defs>`);

    // Draw edges first (quiet when unfocused, crisp on focus)
    for (const e of edges) {
      const a = pos.get(e.from), b = pos.get(e.to);
      if (!a || !b) continue;
      const isOut = activeId && e.from === activeId;
      const isIn = activeId && e.to === activeId;
      const dx = b.cx - a.cx, dy = b.cy - a.cy;
      const dist = Math.hypot(dx, dy) || 1;
      const nx = -dy / dist, ny = dx / dist;
      const bend = Math.min(48, dist * 0.16);
      const mx = (a.cx + b.cx) / 2 + nx * bend;
      const my = (a.cy + b.cy) / 2 + ny * bend;

      const stroke = isOut ? '#8ea8f8' : isIn ? '#4ade80' : 'rgba(149,153,171,0.22)';
      const opacity = activeId ? (isOut || isIn ? 0.92 : 0.06) : 0.45;
      const width = isOut || isIn ? Math.min(3.5, 1.4 + Math.log2(e.weight + 1) * 0.7) : 1.1;
      const marker = isOut ? 'url(#arr-out)' : isIn ? 'url(#arr-in)' : 'url(#arr-dim)';
      parts.push(`<path d="M ${a.cx} ${a.cy} Q ${mx} ${my} ${b.cx} ${b.cy}" fill="none" stroke="${stroke}" stroke-opacity="${opacity}" stroke-width="${width}" marker-end="${marker}" />`);
      if (isOut || isIn) {
        parts.push(`<text x="${mx}" y="${my - 4}" text-anchor="middle" fill="${stroke}" font-size="10" font-family="var(--mono)">${e.weight}</text>`);
      }
    }

    // Draw module cards
    for (const { x, y, m } of pos.values()) {
      const isActive = m.id === activeId;
      const isDim = activeId && !connected.has(m.id);
      const accent = m.dirty_files > 0 ? '#e8b878' : '#8ea8f8';
      const border = isActive ? '#8ea8f8' : m.dirty_files > 0 ? 'rgba(232,184,120,0.45)' : 'rgba(255,255,255,0.12)';
      parts.push(`<g class="mod-node" data-id="${escapeAttr(m.id)}" style="cursor:pointer;opacity:${isDim ? 0.25 : 1}">
        <rect x="${x}" y="${y}" width="${nodeW}" height="${nodeH}" rx="9" fill="#1b1d28" stroke="${border}" stroke-width="${isActive ? 2 : 1}" />
        <rect x="${x}" y="${y}" width="3.5" height="${nodeH}" rx="2" fill="${accent}" opacity="0.85" />
        <text x="${x + 12}" y="${y + 23}" fill="#eceff6" font-size="12" font-weight="600" font-family="var(--mono)">${escapeHtml(truncate(m.label, 22))}</text>
        <text x="${x + 12}" y="${y + 41}" fill="#9599ab" font-size="10" font-family="var(--mono)">${m.files} files · ${formatBytes(m.bytes)}</text>
        <text x="${x + 12}" y="${y + 56}" fill="#636779" font-size="9.5" font-family="var(--mono)">${escapeHtml(m.primary_lang)}${m.dirty_files ? ` · ${m.dirty_files} dirty` : ''}</text>
      </g>`);
    }

    svg.innerHTML = parts.join('');
    svg.querySelectorAll('.mod-node').forEach((g) => {
      const id = g.getAttribute('data-id');
      g.addEventListener('mouseenter', () => { state.hoveredModuleId = id; renderModules(); });
      g.addEventListener('mouseleave', () => { state.hoveredModuleId = null; renderModules(); });
      g.addEventListener('click', () => {
        state.selectedModuleId = state.selectedModuleId === id ? null : id;
        renderModules();
        openModuleDrawer(id);
      });
      g.addEventListener('dblclick', () => {
        drillModuleToTreemap(id);
      });
    });
  }

  function drillModuleToTreemap(moduleId) {
    state.zoomPath = moduleId || '';
    setView('treemap');
  }

  function openModuleDrawer(moduleId) {
    const m = state.modulesData?.modules.find((x) => x.id === moduleId);
    if (!m) { $('drawer').classList.remove('open'); return; }
    $('drawer').classList.add('open');
    $('drawerTitle').textContent = m.label;
    $('drawerMeta').innerHTML = `<span class="pill">${m.files} files</span>
      <span class="pill">${formatBytes(m.bytes)}</span>
      <span class="pill">${escapeHtml(m.primary_lang)}</span>
      ${m.manifest ? `<span class="pill">${escapeHtml(m.manifest)}</span>` : ''}
      ${m.dirty_files ? `<span class="pill dirty">${m.dirty_files} dirty</span>` : ''}
      ${m.commits ? `<span class="pill hot">${m.commits} commits</span>` : ''}`;

    const outgoing = state.modulesData.edges.filter((e) => e.from === moduleId);
    const incoming = state.modulesData.edges.filter((e) => e.to === moduleId);
    const body = $('drawerBody');
    body.style.whiteSpace = 'normal';
    body.style.fontFamily = 'var(--sans)';
    body.innerHTML = `
      <div style="margin-bottom:12px">
        <div style="font-size:11px;font-weight:600;color:#8ea8f8;margin-bottom:6px">Depends on (${outgoing.length})</div>
        ${outgoing.length ? outgoing.map((e) => `<div class="mod-edge-row">
          <span style="font-family:var(--mono)">${escapeHtml(e.to || '(root)')}</span>
          <span class="pill">${e.weight} imports</span>
        </div>`).join('') : '<div style="color:var(--fg-faint);font-size:11px">No internal outgoing imports detected</div>'}
      </div>
      <div>
        <div style="font-size:11px;font-weight:600;color:#4ade80;margin-bottom:6px">Imported by (${incoming.length})</div>
        ${incoming.length ? incoming.map((e) => `<div class="mod-edge-row">
          <span style="font-family:var(--mono)">${escapeHtml(e.from || '(root)')}</span>
          <span class="pill">${e.weight} imports</span>
        </div>`).join('') : '<div style="color:var(--fg-faint);font-size:11px">No internal incoming imports detected</div>'}
      </div>`;
    $('drawerActions').innerHTML = `<button class="btn-primary" id="drillModBtn">Open in Treemap</button>`;
    $('drillModBtn').onclick = () => drillModuleToTreemap(m.path);
  }

  function showStatus(msg) {
    const el = $('statusOverlay');
    el.textContent = msg;
    el.classList.add('show');
  }
  function hideStatus() {
    $('statusOverlay').classList.remove('show');
  }

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function escapeAttr(s) {
    return escapeHtml(s).replace(/"/g, '&quot;');
  }
  function truncate(s, n) {
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }

  function setView(view) {
    state.view = view;
    $('viewTreemap').classList.toggle('active', view === 'treemap');
    $('viewModules').classList.toggle('active', view === 'modules');
    $('lensGroup').style.display = view === 'treemap' ? 'inline-flex' : 'none';
    $('metricSelect').style.display = view === 'treemap' ? '' : 'none';
    canvas.style.display = view === 'treemap' ? 'block' : 'none';
    $('modulesStage').classList.toggle('active', view === 'modules');
    $('drawerBody').style.whiteSpace = 'pre';
    $('drawerBody').style.fontFamily = 'var(--mono)';
    if (view === 'treemap') {
      hideStatus();
      renderTreemap();
    } else if (state.modulesData && state.modulesData.workspace === state.workspaceId) {
      hideStatus();
      renderModules();
    } else {
      void loadModules();
    }
  }

  async function loadTree() {
    if (!state.workspaceId) return;
    showStatus('Scanning repository...');
    state.modulesData = null;
    state.selectedModuleId = null;
    state.zoomPath = '';
    try {
      const res = await fetch(`/api/tree?workspace=${encodeURIComponent(state.workspaceId)}`);
      if (!res.ok) throw new Error(await res.text());
      state.treeData = await res.json();
      state.rootNode = buildHierarchy(state.treeData);
      hideStatus();
      if (state.view === 'treemap') renderTreemap();
      else void loadModules();
    } catch (err) {
      showStatus(`Failed to load workspace: ${err.message || err}`);
    }
  }

  async function init() {
    try {
      const res = await fetch('/api/workspaces');
      state.workspaces = await res.json();
      const sel = $('workspaceSelect');
      sel.innerHTML = '';
      for (const ws of state.workspaces) {
        const opt = document.createElement('option');
        opt.value = ws.id;
        opt.textContent = ws.name;
        sel.appendChild(opt);
      }
      if (!state.workspaceId || !state.workspaces.some((w) => w.id === state.workspaceId)) {
        state.workspaceId = state.workspaces[0]?.id || '';
      }
      sel.value = state.workspaceId;
      sel.onchange = () => {
        state.workspaceId = sel.value;
        $('drawer').classList.remove('open');
        void loadTree();
      };
      if (state.workspaceId) await loadTree();
      else showStatus('No workspaces registered.');
    } catch (err) {
      showStatus(`Failed to connect to repository map server: ${err.message || err}`);
    }
  }

  // Controls
  $('viewTreemap').onclick = () => setView('treemap');
  $('viewModules').onclick = () => setView('modules');
  $('lensGroup').querySelectorAll('button').forEach((btn) => {
    btn.onclick = () => {
      state.lens = btn.dataset.lens;
      $('lensGroup').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
      renderTreemap();
    };
  });
  $('metricSelect').onchange = (e) => {
    state.metric = e.target.value;
    resortHierarchy(state.rootNode);
    renderTreemap();
  };
  $('searchInput').oninput = (e) => {
    state.query = e.target.value;
    if (state.view === 'treemap') renderTreemap();
  };
  $('refreshBtn').onclick = () => void loadTree();
  $('drawerClose').onclick = () => {
    $('drawer').classList.remove('open');
    state.selectedFile = null;
    if (state.view === 'treemap') renderTreemap();
  };

  window.addEventListener('keydown', (e) => {
    if (e.key === '/' && document.activeElement !== $('searchInput')) {
      e.preventDefault();
      $('searchInput').focus();
    } else if (e.key === 'Escape') {
      if (document.activeElement === $('searchInput')) {
        $('searchInput').blur();
      } else if ($('drawer').classList.contains('open')) {
        $('drawer').classList.remove('open');
      } else if (state.zoomPath) {
        const idx = state.zoomPath.lastIndexOf('/');
        state.zoomPath = idx >= 0 ? state.zoomPath.slice(0, idx) : '';
        renderTreemap();
      }
    } else if (e.key === 'Backspace' && document.activeElement !== $('searchInput') && state.zoomPath) {
      const idx = state.zoomPath.lastIndexOf('/');
      state.zoomPath = idx >= 0 ? state.zoomPath.slice(0, idx) : '';
      renderTreemap();
    }
  });

  window.addEventListener('resize', () => {
    if (state.view === 'treemap') renderTreemap();
    else renderModules();
  });

  void init();
})();
</script>
</body>
</html>
"##;

#[cfg(test)]
mod tests {
    use super::HTML;

    #[test]
    fn treemap_and_module_graph_page_contains_required_views_and_apis() {
        for id in [
            "workspaceSelect",
            "viewTreemap",
            "viewModules",
            "lensGroup",
            "metricSelect",
            "searchInput",
            "treemapCanvas",
            "modulesSvg",
            "drawer",
            "crumbs",
        ] {
            assert!(HTML.contains(&format!("id=\"{id}\"")), "missing {id}");
        }
        assert!(HTML.contains("function squarify("));
        assert!(HTML.contains("/api/tree?workspace="));
        assert!(HTML.contains("/api/modules?workspace="));
        assert!(HTML.contains("/api/file?workspace="));
        assert!(HTML.contains("color-scheme:dark"));
    }
}
