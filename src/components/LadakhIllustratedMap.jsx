import { useState, useRef, useEffect, useMemo } from "react";
import { Plus, Minus, RotateCcw, Crosshair } from "lucide-react";
import { useSiteContent } from "../context/SiteContentContext";
import {
  DEFAULT_EXPLORE_MAP_SRC,
  DEFAULT_EXPLORE_MARKER_SRC,
  preloadExploreMapAssets,
  resolveCmsImageUrl,
} from "../config/imagekit";
import "./ladakh-illustrated-map.css";

/**
 * Natural dimensions of the hand-drawn Ladakh expedition painting
 * `./editorial/himalayan_landscape_painting_v2_1796665678063.jpg` (1200 x 896),
 * sharing the exact 1200 x 896 geographical coordinate frame of the preserved
 * `/editorial/ladakh-expedition-map.jpg` reference map so vector routes, markers,
 * labels, and compass elements remain accurately aligned across all viewports.
 */
const MAP_W = 1200;
const MAP_H = 896;

// Uncropped custom artist illustration (1024x764 RGBA PNG, transparent background)
// Anchored at the bottom-center of the artist's feet (pixel 546, 650) so the figure stands on the map coordinate.
const ARTIST_MARKER_SRC = DEFAULT_EXPLORE_MARKER_SRC;
const ARTIST_NATURAL_W = 1024;
const ARTIST_NATURAL_H = 764;
const ARTIST_FEET_X_RATIO = 546 / ARTIST_NATURAL_W;
const ARTIST_FEET_Y_RATIO = 650 / ARTIST_NATURAL_H;

export const ILLUSTRATED_STATIONS = [
  {
    id: "sham",
    label: "ALCHI",
    sublabel: "Sham Valley · 3,120 m",
    x: 242,
    y: 472,
    labelDx: -18,
    labelDy: -46,
    anchor: "end",
    leaderTo: { x: 226, y: 434 },
    isPrimary: true
  },
  {
    id: "leh",
    label: "LEH",
    sublabel: "Old Town · 3,524 m",
    x: 536,
    y: 488,
    labelDx: 56,
    labelDy: 10,
    anchor: "start",
    leaderTo: { x: 586, y: 496 }
  },
  {
    id: "nubra",
    label: "DISKIT",
    sublabel: "Nubra Valley · 3,100 m",
    x: 590,
    y: 248,
    labelDx: 28,
    labelDy: -16,
    anchor: "start",
    leaderTo: { x: 614, y: 236 }
  },
  {
    id: "pangong",
    label: "PANGONG",
    sublabel: "Pangong Tso · 4,250 m",
    x: 912,
    y: 416,
    labelDx: 20,
    labelDy: 46,
    anchor: "start",
    leaderTo: { x: 928, y: 454 }
  },
  {
    id: "nyoma",
    label: "NYOMA",
    sublabel: "Changthang · 4,180 m",
    x: 952,
    y: 598,
    labelDx: -24,
    labelDy: -22,
    anchor: "end",
    leaderTo: { x: 934, y: 580 }
  },
  {
    id: "hanle",
    label: "HANLE",
    sublabel: "Dark Sky · 4,300 m",
    x: 1038,
    y: 786,
    labelDx: 18,
    labelDy: -44,
    anchor: "end",
    leaderTo: { x: 1044, y: 748 }
  },
  {
    id: "tsomoriri",
    label: "TSO",
    sublabel: "Tso Moriri · 4,522 m",
    x: 706,
    y: 706,
    labelDx: 28,
    labelDy: -10,
    anchor: "start",
    leaderTo: { x: 730, y: 698 }
  }
];

/**
 * Hand-crafted landscape-following expedition trails in 1200x896 space.
 * Each itinerary follows the real Himalayan corridors (Indus Valley,
 * Khardung La, Shyok Gorge, Chang La, Changthang Plateau).
 */
const EXPEDITION_PATHS = {
  overview: [
    // Alchi -> Leh (Indus Valley via Basgo)
    "M 242 472 C 306 466, 352 504, 418 506 C 468 508, 502 496, 536 488",
    // Leh -> Diskit (over Khardung La ridge)
    "M 536 488 C 512 436, 506 382, 526 338 C 544 298, 566 268, 590 248",
    // Diskit -> Pangong (along Shyok River & Tangtse valley)
    "M 590 248 C 652 254, 718 286, 774 334 C 824 376, 868 404, 912 416",
    // Pangong -> Nyoma (across Changthang borderlands)
    "M 912 416 C 932 474, 944 532, 952 598",
    // Nyoma -> Hanle (across Nilamkhul plateau)
    "M 952 598 C 978 656, 1012 720, 1038 786",
    // Hanle -> Tso Moriri (west across high Changthang plains)
    "M 1038 786 C 958 776, 864 748, 784 724 C 750 714, 728 710, 706 706"
  ].join(" "),
  "route-10": [
    // Leh -> Alchi -> Leh -> Diskit -> Pangong
    "M 536 488 C 502 496, 468 508, 418 506 C 352 504, 306 466, 242 472",
    "M 242 472 C 318 446, 434 452, 512 372 C 538 345, 564 286, 590 248",
    "M 590 248 C 652 254, 718 286, 774 334 C 824 376, 868 404, 912 416"
  ].join(" "),
  "route-13": [
    "M 536 488 C 502 496, 468 508, 418 506 C 352 504, 306 466, 242 472",
    "M 242 472 C 318 446, 434 452, 512 372 C 538 345, 564 286, 590 248",
    "M 590 248 C 652 254, 718 286, 774 334 C 824 376, 868 404, 912 416"
  ].join(" "),
  "route-14": [
    // Leh -> Alchi -> Pangong (via Chang La) -> Nyoma
    "M 536 488 C 502 496, 468 508, 418 506 C 352 504, 306 466, 242 472",
    "M 242 472 C 344 532, 474 534, 596 486 C 708 442, 816 424, 912 416",
    "M 912 416 C 932 474, 944 532, 952 598"
  ].join(" "),
  "route-15": [
    // Leh -> Alchi -> Pangong -> Hanle -> Tso Moriri
    "M 536 488 C 502 496, 468 508, 418 506 C 352 504, 306 466, 242 472",
    "M 242 472 C 344 532, 474 534, 596 486 C 708 442, 816 424, 912 416",
    "M 912 416 C 958 518, 998 638, 1038 786",
    "M 1038 786 C 958 776, 864 748, 784 724 C 750 714, 728 710, 706 706"
  ].join(" ")
};

function clampViewBox(vx, vy, vw, vh) {
  const minX = 0;
  const minY = 0;
  const maxX = Math.max(0, MAP_W - vw);
  const maxY = Math.max(0, MAP_H - vh);
  return {
    x: Math.min(maxX, Math.max(minX, vx)),
    y: Math.min(maxY, Math.max(minY, vy)),
    w: vw,
    h: vh
  };
}

function getStationFocusBox(stationId, zoomLevel = 1.95) {
  const st = ILLUSTRATED_STATIONS.find((s) => s.id === stationId) || ILLUSTRATED_STATIONS[0];
  const vw = MAP_W / zoomLevel;
  const vh = MAP_H / zoomLevel;
  return clampViewBox(st.x - vw / 2, st.y - vh / 2, vw, vh);
}

// Tasteful local label offsets when a destination displays the enlarged artist illustration
const SELECTED_LABEL_OFFSETS = {
  sham: { dx: -44, dy: -36 },
  leh: { dx: 60, dy: 12 },
  nubra: { dx: 58, dy: -24 },
  pangong: { dx: 22, dy: 46 },
  nyoma: { dx: -44, dy: -12 },
  hanle: { dx: -42, dy: -44 },
  tsomoriri: { dx: 58, dy: -10 }
};

function resolveStationLabelLayout(st, isSelected, artistWidth, artistHeight) {
  const offset = isSelected && SELECTED_LABEL_OFFSETS[st.id]
    ? SELECTED_LABEL_OFFSETS[st.id]
    : { dx: st.labelDx, dy: st.labelDy };

  let x = st.x + offset.dx;
  let y = st.y + offset.dy;

  const estWidth = Math.max(st.label.length * 16, st.sublabel.length * 7.6);
  const labelTop = y - 22;
  const labelBottom = y + 20;

  // Collision guard against the upright artist illustration when selected
  if (isSelected) {
    const artistLeft = st.x - artistWidth * (ARTIST_FEET_X_RATIO - 379 / ARTIST_NATURAL_W);
    const artistRight = st.x + artistWidth * (820 / ARTIST_NATURAL_W - ARTIST_FEET_X_RATIO);
    const artistTop = st.y - artistHeight * (ARTIST_FEET_Y_RATIO - 60 / ARTIST_NATURAL_H);
    const artistBottom = st.y;
    const padX = 10;
    const padY = 4;

    const textLeft = st.anchor === "end" ? x - estWidth : x;
    const textRight = st.anchor === "end" ? x : x + estWidth;
    const overlapsY = labelBottom >= artistTop - padY && labelTop <= artistBottom + padY;
    const overlapsX = textRight >= artistLeft - padX && textLeft <= artistRight + padX;

    if (overlapsX && overlapsY) {
      x = st.anchor === "end" ? Math.min(x, artistLeft - padX) : Math.max(x, artistRight + padX);
    }
  }

  // Clamp strictly within visible parchment frame margins
  const marginX = 34;
  if (st.anchor === "end") {
    x = Math.max(marginX + estWidth, Math.min(MAP_W - marginX, x));
  } else {
    x = Math.max(marginX, Math.min(MAP_W - marginX - estWidth, x));
  }
  y = Math.max(46, Math.min(MAP_H - 42, y));

  const leaderX = isSelected ? (st.anchor === "end" ? x + 5 : x - 5) : st.leaderTo.x;
  const leaderY = isSelected ? y + 4 : st.leaderTo.y;

  return { x, y, leaderX, leaderY };
}

const MOBILE_MIN_ZOOM = 1;
const MOBILE_MAX_ZOOM = 2.8;
const DOUBLE_TAP_WINDOW_MS = 310;
const DOUBLE_TAP_MAX_DIST_PX = 40;
const SINGLE_TAP_DELAY_MS = 230;
const TAP_MOVE_THRESHOLD_PX = 8;

function getTouchPairMetrics(t0, t1) {
  return {
    midX: (t0.clientX + t1.clientX) / 2,
    midY: (t0.clientY + t1.clientY) / 2,
    dist: Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY)
  };
}

function getSvgContentMetrics(svgEl, vbW, vbH) {
  const rect = svgEl.getBoundingClientRect();
  if (!rect.width || !rect.height) {
    return { rect, contentW: 1, contentH: 1, offsetX: 0, offsetY: 0 };
  }
  const svgAspect = vbW / vbH;
  const boxAspect = rect.width / rect.height;
  let contentW = rect.width;
  let contentH = rect.height;
  let offsetX = 0;
  let offsetY = 0;

  if (boxAspect > svgAspect) {
    contentW = rect.height * svgAspect;
    offsetX = (rect.width - contentW) / 2;
  } else if (boxAspect < svgAspect) {
    contentH = rect.width / svgAspect;
    offsetY = (rect.height - contentH) / 2;
  }

  return { rect, contentW, contentH, offsetX, offsetY };
}

function clientToSvgRel(clientX, clientY, svgEl, vbW, vbH) {
  const { rect, contentW, contentH, offsetX, offsetY } = getSvgContentMetrics(svgEl, vbW, vbH);
  if (!rect.width || !rect.height) return { relX: 0.5, relY: 0.5 };
  return {
    relX: (clientX - rect.left - offsetX) / contentW,
    relY: (clientY - rect.top - offsetY) / contentH
  };
}

export default function LadakhIllustratedMap({
  activeRouteId = "overview",
  routeTitle = "All Destination Overview",
  activeRouteStationIds = ["sham", "leh", "nubra", "pangong", "nyoma", "hanle", "tsomoriri"],
  activeStationId = "sham",
  onSelectStation,
  isMobile = false
}) {
  const { content } = useSiteContent();
  const [hoveredId, setHoveredId] = useState(null);
  const [mapFallbackActive, setMapFallbackActive] = useState(false);

  const optimizedCmsMapSrc = useMemo(
    () =>
      resolveCmsImageUrl(content?.assets?.exploreMapArea?.src, {
        width: isMobile ? 1080 : 1440,
        quality: 84,
      }),
    [content?.assets?.exploreMapArea?.src, isMobile]
  );

  useEffect(() => {
    setMapFallbackActive(false);
    preloadExploreMapAssets(content, isMobile);
  }, [optimizedCmsMapSrc, content, isMobile]);

  const mapArtworkHref =
    !mapFallbackActive && optimizedCmsMapSrc ? optimizedCmsMapSrc : DEFAULT_EXPLORE_MAP_SRC;

  // Mobile defaults to focused pan/zoom when inspecting or user-toggled; desktop starts full overview
  const [zoom, setZoom] = useState(isMobile ? 1.5 : 1);
  const [viewBox, setViewBox] = useState(() =>
    isMobile ? getStationFocusBox(activeStationId, 1.5) : { x: 0, y: 0, w: MAP_W, h: MAP_H }
  );

  const svgRef = useRef(null);
  const zoomRef = useRef(zoom);
  const viewBoxRef = useRef(viewBox);
  const animFrameRef = useRef(null);
  const pendingTapRef = useRef(null);
  const lastTapRef = useRef(null);
  const doubleTapReturnRef = useRef(null);
  const suppressClickUntilRef = useRef(0);
  const onSelectStationRef = useRef(onSelectStation);
  const activeStationIdRef = useRef(activeStationId);
  const touchStateRef = useRef({
    mode: "idle",
    startX: 0,
    startY: 0,
    lastSingleX: 0,
    lastSingleY: 0,
    moved: false,
    hadMultiTouch: false,
    targetStationId: null,
    prevMidX: 0,
    prevMidY: 0,
    prevDist: 0,
    pinchStartZoom: 1
  });
  const dragStateRef = useRef({
    active: false,
    moved: false,
    startClientX: 0,
    startClientY: 0,
    startBoxX: 0,
    startBoxY: 0
  });

  useEffect(() => {
    onSelectStationRef.current = onSelectStation;
  }, [onSelectStation]);

  useEffect(() => {
    activeStationIdRef.current = activeStationId;
  }, [activeStationId]);

  const cancelZoomAnim = () => {
    if (animFrameRef.current !== null) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
  };

  const commitView = (nextZoom, nextBox) => {
    const roundedZoom = Number(nextZoom.toFixed(3));
    zoomRef.current = roundedZoom;
    viewBoxRef.current = nextBox;
    setZoom(roundedZoom);
    setViewBox(nextBox);
  };

  const animateViewTo = (targetZoom, targetBox, durationMs = 240) => {
    cancelZoomAnim();
    const startZoom = zoomRef.current;
    const startBox = viewBoxRef.current;
    const startTime = performance.now();

    const step = (now) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / durationMs);
      const ease = 1 - Math.pow(1 - t, 3);
      const curZoom = startZoom + (targetZoom - startZoom) * ease;
      const curBox = clampViewBox(
        startBox.x + (targetBox.x - startBox.x) * ease,
        startBox.y + (targetBox.y - startBox.y) * ease,
        startBox.w + (targetBox.w - startBox.w) * ease,
        startBox.h + (targetBox.h - startBox.h) * ease
      );
      commitView(curZoom, curBox);
      if (t < 1) {
        animFrameRef.current = requestAnimationFrame(step);
      } else {
        animFrameRef.current = null;
        commitView(targetZoom, targetBox);
      }
    };

    animFrameRef.current = requestAnimationFrame(step);
  };

  const activeStation = useMemo(
    () => ILLUSTRATED_STATIONS.find((s) => s.id === activeStationId) || ILLUSTRATED_STATIONS[0],
    [activeStationId]
  );

  const artistMarkerHeight = isMobile ? 126 : 130;
  const artistMarkerWidth = artistMarkerHeight * (ARTIST_NATURAL_W / ARTIST_NATURAL_H);

  // Keep mobile view gently centered when activeStationId changes while zoomed
  useEffect(() => {
    if (isMobile && zoomRef.current > 1.05) {
      animateViewTo(zoomRef.current, getStationFocusBox(activeStationId, zoomRef.current), 240);
    }
  }, [activeStationId, isMobile]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reset zoom cleanly if switching between mobile/desktop breakpoints
  useEffect(() => {
    cancelZoomAnim();
    doubleTapReturnRef.current = null;
    if (isMobile) {
      commitView(1.5, getStationFocusBox(activeStationIdRef.current, 1.5));
    } else {
      commitView(1, { x: 0, y: 0, w: MAP_W, h: MAP_H });
    }
  }, [isMobile]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mobile native touch gesture engine (non-passive so 2-finger pinch & pan never scroll/zoom the host page)
  useEffect(() => {
    if (!isMobile || !svgRef.current) return undefined;
    const svgEl = svgRef.current;

    const clearPendingTap = () => {
      if (pendingTapRef.current !== null) {
        clearTimeout(pendingTapRef.current);
        pendingTapRef.current = null;
      }
    };

    const getStationIdFromTarget = (target) => {
      const node = target?.closest?.("[data-station-node='true']");
      return node ? node.getAttribute("data-station-id") : null;
    };

    const handleTouchStart = (e) => {
      cancelZoomAnim();
      dragStateRef.current.active = false;
      const g = touchStateRef.current;

      if (e.touches.length >= 2) {
        if (e.cancelable) e.preventDefault();
        clearPendingTap();
        lastTapRef.current = null;
        suppressClickUntilRef.current = performance.now() + 550;

        const { midX, midY, dist } = getTouchPairMetrics(e.touches[0], e.touches[1]);
        g.mode = "pinch-pan";
        g.hadMultiTouch = true;
        g.moved = true;
        g.prevMidX = midX;
        g.prevMidY = midY;
        g.prevDist = dist;
        g.pinchStartZoom = zoomRef.current;
        return;
      }

      if (e.touches.length === 1) {
        const t = e.touches[0];
        const stationId = getStationIdFromTarget(e.target);

        // If a second tap arrives cleanly near the first tap, disarm single-tap selection immediately
        const prev = lastTapRef.current;
        const isSecondTapCandidate =
          prev &&
          performance.now() - prev.time <= DOUBLE_TAP_WINDOW_MS &&
          Math.hypot(t.clientX - prev.x, t.clientY - prev.y) <= DOUBLE_TAP_MAX_DIST_PX;

        if (isSecondTapCandidate) {
          clearPendingTap();
          suppressClickUntilRef.current = performance.now() + 550;
        }

        g.mode = "tap-candidate";
        g.startX = t.clientX;
        g.startY = t.clientY;
        g.lastSingleX = t.clientX;
        g.lastSingleY = t.clientY;
        g.moved = false;
        g.hadMultiTouch = false;
        g.targetStationId = stationId;
      }
    };

    const handleTouchMove = (e) => {
      const g = touchStateRef.current;

      if (e.touches.length >= 2) {
        if (e.cancelable) e.preventDefault();
        clearPendingTap();
        lastTapRef.current = null;
        suppressClickUntilRef.current = performance.now() + 550;

        const { midX, midY, dist } = getTouchPairMetrics(e.touches[0], e.touches[1]);
        if (g.mode !== "pinch-pan") {
          g.mode = "pinch-pan";
          g.hadMultiTouch = true;
          g.moved = true;
          g.prevMidX = midX;
          g.prevMidY = midY;
          g.prevDist = dist;
          g.pinchStartZoom = zoomRef.current;
          return;
        }

        const vb = viewBoxRef.current;
        const curZoom = zoomRef.current;
        const scaleFactor = g.prevDist > 12 ? dist / g.prevDist : 1;
        const nextZoom = Math.min(MOBILE_MAX_ZOOM, Math.max(MOBILE_MIN_ZOOM, curZoom * scaleFactor));
        const nextW = MAP_W / nextZoom;
        const nextH = MAP_H / nextZoom;

        const prevRel = clientToSvgRel(g.prevMidX, g.prevMidY, svgEl, vb.w, vb.h);
        const anchorSvgX = vb.x + prevRel.relX * vb.w;
        const anchorSvgY = vb.y + prevRel.relY * vb.h;
        const curRel = clientToSvgRel(midX, midY, svgEl, nextW, nextH);

        const nextBox = clampViewBox(
          anchorSvgX - curRel.relX * nextW,
          anchorSvgY - curRel.relY * nextH,
          nextW,
          nextH
        );

        commitView(nextZoom, nextBox);
        if (Math.abs(nextZoom - g.pinchStartZoom) > 0.08) {
          doubleTapReturnRef.current = null;
        }

        g.prevMidX = midX;
        g.prevMidY = midY;
        g.prevDist = dist;
        return;
      }

      if (e.touches.length === 1) {
        const t = e.touches[0];

        if (g.mode === "tap-candidate") {
          if (Math.hypot(t.clientX - g.startX, t.clientY - g.startY) <= TAP_MOVE_THRESHOLD_PX) {
            return;
          }
          g.moved = true;
          clearPendingTap();
          lastTapRef.current = null;
          suppressClickUntilRef.current = performance.now() + 500;
          g.lastSingleX = t.clientX;
          g.lastSingleY = t.clientY;
          g.mode = zoomRef.current > 1.02 ? "pan" : "dragged";
        }

        if (g.mode === "pan") {
          if (e.cancelable) e.preventDefault();
          suppressClickUntilRef.current = performance.now() + 500;

          if (zoomRef.current <= 1.02) {
            g.lastSingleX = t.clientX;
            g.lastSingleY = t.clientY;
            return;
          }

          const vb = viewBoxRef.current;
          const { contentW, contentH } = getSvgContentMetrics(svgEl, vb.w, vb.h);
          if (contentW > 1 && contentH > 1) {
            const dxPx = t.clientX - g.lastSingleX;
            const dyPx = t.clientY - g.lastSingleY;
            const scaleX = vb.w / contentW;
            const scaleY = vb.h / contentH;
            const nextBox = clampViewBox(vb.x - dxPx * scaleX, vb.y - dyPx * scaleY, vb.w, vb.h);
            commitView(zoomRef.current, nextBox);
          }

          g.lastSingleX = t.clientX;
          g.lastSingleY = t.clientY;
        }
      }
    };

    const handleTouchEnd = (e) => {
      const g = touchStateRef.current;

      // Transition cleanly from 2 fingers back to 1 remaining finger without triggering taps or jumps
      if (e.touches.length === 1) {
        const rem = e.touches[0];
        if (g.hadMultiTouch || g.mode === "pinch-pan") {
          suppressClickUntilRef.current = performance.now() + 550;
          g.hadMultiTouch = true;
          g.moved = true;
          g.lastSingleX = rem.clientX;
          g.lastSingleY = rem.clientY;
          g.mode = zoomRef.current > 1.02 ? "pan" : "post-pinch-cooldown";
        }
        return;
      }

      if (e.touches.length > 1) {
        if (e.cancelable) e.preventDefault();
        const { midX, midY, dist } = getTouchPairMetrics(e.touches[0], e.touches[1]);
        g.prevMidX = midX;
        g.prevMidY = midY;
        g.prevDist = dist;
        return;
      }

      // All fingers lifted
      if (g.hadMultiTouch || g.moved || g.mode === "pan" || g.mode === "pinch-pan" || g.mode === "post-pinch-cooldown") {
        suppressClickUntilRef.current = performance.now() + 550;
        if (g.hadMultiTouch && zoomRef.current <= 1.02) {
          animateViewTo(1, { x: 0, y: 0, w: MAP_W, h: MAP_H }, 140);
        }
        g.mode = "idle";
        g.moved = false;
        g.hadMultiTouch = false;
        return;
      }

      if (g.mode === "tap-candidate" && !g.moved) {
        if (e.cancelable) e.preventDefault();
        suppressClickUntilRef.current = performance.now() + 500;

        const now = performance.now();
        const prev = lastTapRef.current;
        const isDoubleTap =
          prev &&
          now - prev.time <= DOUBLE_TAP_WINDOW_MS &&
          Math.hypot(g.startX - prev.x, g.startY - prev.y) <= DOUBLE_TAP_MAX_DIST_PX;

        if (isDoubleTap) {
          clearPendingTap();
          lastTapRef.current = null;

          const curZoom = zoomRef.current;
          const curBox = viewBoxRef.current;

          if (doubleTapReturnRef.current || curZoom >= 1.9) {
            const ret = doubleTapReturnRef.current;
            doubleTapReturnRef.current = null;
            if (ret) {
              animateViewTo(ret.zoom, ret.viewBox, 240);
            } else {
              animateViewTo(1, { x: 0, y: 0, w: MAP_W, h: MAP_H }, 240);
            }
          } else {
            doubleTapReturnRef.current = { zoom: curZoom, viewBox: curBox };
            const targetZoom = curZoom < 1.25 ? 1.95 : 2.35;
            const nextW = MAP_W / targetZoom;
            const nextH = MAP_H / targetZoom;
            const rel = clientToSvgRel(g.startX, g.startY, svgEl, curBox.w, curBox.h);
            const focusSvgX = curBox.x + rel.relX * curBox.w;
            const focusSvgY = curBox.y + rel.relY * curBox.h;
            const nextBox = clampViewBox(
              focusSvgX - rel.relX * nextW,
              focusSvgY - rel.relY * nextH,
              nextW,
              nextH
            );
            animateViewTo(targetZoom, nextBox, 240);
          }
          g.mode = "idle";
          return;
        }

        // First tap: record for double-tap detection and schedule single-tap station selection if a station was tapped
        lastTapRef.current = { time: now, x: g.startX, y: g.startY };
        const tappedStationId = g.targetStationId;
        clearPendingTap();
        if (tappedStationId) {
          pendingTapRef.current = setTimeout(() => {
            pendingTapRef.current = null;
            onSelectStationRef.current?.(tappedStationId);
          }, SINGLE_TAP_DELAY_MS);
        }
      }

      g.mode = "idle";
    };

    const handleTouchCancel = () => {
      clearPendingTap();
      touchStateRef.current.mode = "idle";
      touchStateRef.current.moved = false;
      touchStateRef.current.hadMultiTouch = false;
      suppressClickUntilRef.current = performance.now() + 400;
    };

    svgEl.addEventListener("touchstart", handleTouchStart, { passive: false });
    svgEl.addEventListener("touchmove", handleTouchMove, { passive: false });
    svgEl.addEventListener("touchend", handleTouchEnd, { passive: false });
    svgEl.addEventListener("touchcancel", handleTouchCancel, { passive: false });

    return () => {
      clearPendingTap();
      cancelZoomAnim();
      svgEl.removeEventListener("touchstart", handleTouchStart);
      svgEl.removeEventListener("touchmove", handleTouchMove);
      svgEl.removeEventListener("touchend", handleTouchEnd);
      svgEl.removeEventListener("touchcancel", handleTouchCancel);
    };
  }, [isMobile]);

  const handleZoomChange = (nextZoom, centerStationId = activeStationId) => {
    cancelZoomAnim();
    const clampedZoom = Math.min(2.6, Math.max(1, Number(nextZoom.toFixed(2))));
    if (clampedZoom <= 1.01) {
      commitView(1, { x: 0, y: 0, w: MAP_W, h: MAP_H });
      return;
    }
    const target = ILLUSTRATED_STATIONS.find((s) => s.id === centerStationId);
    const curBox = viewBoxRef.current;
    const centerX = target ? target.x : curBox.x + curBox.w / 2;
    const centerY = target ? target.y : curBox.y + curBox.h / 2;
    const vw = MAP_W / clampedZoom;
    const vh = MAP_H / clampedZoom;
    commitView(clampedZoom, clampViewBox(centerX - vw / 2, centerY - vh / 2, vw, vh));
  };

  const handleResetView = () => {
    cancelZoomAnim();
    commitView(1, { x: 0, y: 0, w: MAP_W, h: MAP_H });
  };

  const handleFocusActive = () => {
    cancelZoomAnim();
    const targetZoom = 1.85;
    commitView(targetZoom, getStationFocusBox(activeStationId, targetZoom));
  };

  // Pointer drag panning when zoomed in (desktop/mouse; touch gestures handled above)
  const handlePointerDown = (e) => {
    if (isMobile && e.pointerType === "touch") return;
    if (zoom <= 1.02 || !svgRef.current) return;
    if (e.target.closest("[data-station-node='true']")) return;
    dragStateRef.current = {
      active: true,
      moved: false,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startBoxX: viewBoxRef.current.x,
      startBoxY: viewBoxRef.current.y
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events
    }
  };

  const handlePointerMove = (e) => {
    if (isMobile && e.pointerType === "touch") return;
    const drag = dragStateRef.current;
    if (!drag.active || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const dxPx = e.clientX - drag.startClientX;
    const dyPx = e.clientY - drag.startClientY;
    if (Math.hypot(dxPx, dyPx) > 4) {
      drag.moved = true;
    }

    const curBox = viewBoxRef.current;
    const scaleX = curBox.w / rect.width;
    const scaleY = curBox.h / rect.height;
    const nextBox = clampViewBox(
      drag.startBoxX - dxPx * scaleX,
      drag.startBoxY - dyPx * scaleY,
      curBox.w,
      curBox.h
    );
    viewBoxRef.current = nextBox;
    setViewBox(nextBox);
  };

  const handlePointerUp = () => {
    dragStateRef.current.active = false;
  };

  const handleStationActivate = (stationId) => {
    if (performance.now() < suppressClickUntilRef.current) {
      return;
    }
    if (dragStateRef.current.moved) {
      dragStateRef.current.moved = false;
      return;
    }
    if (onSelectStation) {
      onSelectStation(stationId);
    }
  };

  const activePathData = EXPEDITION_PATHS[activeRouteId] || EXPEDITION_PATHS.overview;
  const isFilteredRoute = activeRouteId !== "overview";
  const viewBoxAttr = `${viewBox.x.toFixed(1)} ${viewBox.y.toFixed(1)} ${viewBox.w.toFixed(1)} ${viewBox.h.toFixed(1)}`;

  return (
    <div
      className={`illustrated-map-shell ${zoom > 1.02 ? "is-zoomed" : ""} ${isMobile ? "is-mobile" : ""}`}
    >
      <svg
        ref={svgRef}
        viewBox={viewBoxAttr}
        preserveAspectRatio="xMidYMid meet"
        className="illustrated-map-svg"
        role="img"
        aria-label={`Hand-illustrated Himalayan expedition map of Ladakh — ${routeTitle}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <defs>
          {/* Subtle hand-drawn ink irregularity filter for routes and cartographic rings */}
          <filter id="expeditionInkWobble" x="-6%" y="-6%" width="112%" height="112%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.032"
              numOctaves="2"
              seed="7"
              result="inkNoise"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="inkNoise"
              scale="1.8"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>

          {/* Subtle vintage parchment paper vignette around edges */}
          <radialGradient id="parchmentEdgeVignette" cx="50%" cy="50%" r="72%">
            <stop offset="72%" stopColor="#efe4cf" stopOpacity="0" />
            <stop offset="100%" stopColor="#b99c74" stopOpacity="0.22" />
          </radialGradient>
        </defs>

        {/* LAYER 1: Continuous Hand-Drawn Ladakh Watercolor Painting */}
        <image
          href={mapArtworkHref}
          x="0"
          y="0"
          width={MAP_W}
          height={MAP_H}
          preserveAspectRatio="xMidYMid meet"
          onError={() => {
            if (!mapFallbackActive && mapArtworkHref !== DEFAULT_EXPLORE_MAP_SRC) {
              setMapFallbackActive(true);
            }
          }}
        />

        {/* Soft antique parchment edge patina */}
        <rect
          x="0"
          y="0"
          width={MAP_W}
          height={MAP_H}
          fill="url(#parchmentEdgeVignette)"
          pointerEvents="none"
        />

        {/* Delicate geographical region annotations integrated into open areas */}
        <g pointerEvents="none" className="carto-region-watermarks">
          <text x="155" y="138" transform="rotate(-12 155 138)">
            INDUS GORGE
          </text>
          <text x="455" y="72">
            KARAKORAM RANGE
          </text>
          <text x="735" y="548">
            CHANGTHANG PLATEAU
          </text>
        </g>

        {/* LAYER 2: Expedition Route (Independently Controllable Vector Layer) */}
        <g className="carto-route-layer" pointerEvents="none">
          {/* Whisper-faint ghost network of the full expedition when viewing a subset route */}
          {isFilteredRoute && (
            <path
              d={EXPEDITION_PATHS.overview}
              fill="none"
              stroke="#6c5640"
              strokeWidth="1.5"
              strokeDasharray="3 5"
              strokeLinecap="round"
              opacity="0.28"
              filter="url(#expeditionInkWobble)"
            />
          )}

          {/* Soft parchment halo beneath vermilion trail for clean legibility over ink ridges */}
          <path
            d={activePathData}
            fill="none"
            stroke="#f3ecde"
            strokeWidth="5.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.58"
          />

          {/* Primary hand-drawn vermilion red expedition trail */}
          <path
            d={activePathData}
            fill="none"
            stroke="#b23a25"
            strokeWidth="2.6"
            strokeDasharray="9 4.5 2.5 4.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="carto-vermilion-trail"
            filter="url(#expeditionInkWobble)"
          />

          {/* Subtle mountain pass markers (Khardung La & Chang La) */}
          <g className="carto-pass-mark" opacity="0.72">
            <text x="502" y="346" textAnchor="end" className="carto-pass-label">
              Khardung La · 5,359 m
            </text>
            {(activeRouteId === "overview" ||
              activeRouteId === "route-14" ||
              activeRouteId === "route-15") && (
              <text x="752" y="424" textAnchor="middle" className="carto-pass-label">
                Chang La · 5,360 m
              </text>
            )}
          </g>
        </g>

        {/* LAYER 3 & 4: Destination Markers, Labels & Interactive Selection States */}
        <g className="carto-stations-layer">
          {ILLUSTRATED_STATIONS.map((st) => {
            const isSelected = activeStationId === st.id;
            const isHovered = hoveredId === st.id;
            const isOnRoute = activeRouteStationIds.includes(st.id);
            const {
              x: labelX,
              y: labelY,
              leaderX,
              leaderY
            } = resolveStationLabelLayout(st, isSelected, artistMarkerWidth, artistMarkerHeight);

            return (
              <g
                key={st.id}
                data-station-node="true"
                data-station-id={st.id}
                role="button"
                tabIndex={0}
                aria-label={`Inspect ${st.label} (${st.sublabel})`}
                aria-pressed={isSelected}
                className={[
                  "carto-station-node",
                  isSelected ? "is-selected" : "",
                  isHovered ? "is-hovered" : "",
                  st.isPrimary ? "is-primary" : "",
                  isOnRoute ? "is-on-route" : "is-off-route"
                ]
                  .filter(Boolean)
                  .join(" ")}
                onClick={() => handleStationActivate(st.id)}
                onMouseEnter={() => setHoveredId(st.id)}
                onMouseLeave={() => setHoveredId(null)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    handleStationActivate(st.id);
                  }
                }}
                style={{ cursor: "pointer" }}
              >
                {/* Invisible generous touch/click target */}
                <circle cx={st.x} cy={st.y} r="28" fill="transparent" />

                {/* Fine connecting hairline from marker to label */}
                <line
                  x1={st.x}
                  y1={st.y}
                  x2={leaderX}
                  y2={leaderY}
                  stroke={isSelected ? "#b23a25" : "#4a3b2c"}
                  strokeWidth={isSelected ? "0.95" : "0.75"}
                  strokeOpacity={isSelected ? 0.52 : isOnRoute ? 0.65 : 0.42}
                />

                {/* Hover feedback ring */}
                {!isSelected && isHovered && (
                  <circle
                    cx={st.x}
                    cy={st.y}
                    r={st.isPrimary ? 17 : 14}
                    fill="none"
                    stroke="#b23a25"
                    strokeWidth="1.1"
                    strokeDasharray="3 2.5"
                    opacity="0.85"
                  />
                )}

                {/* Primary destination (ALCHI) distinguished cartographic emblem when unselected */}
                {!isSelected && st.isPrimary && (
                  <g opacity={isOnRoute ? 0.92 : 0.55} filter="url(#expeditionInkWobble)">
                    <circle
                      cx={st.x}
                      cy={st.y}
                      r="12.5"
                      fill="none"
                      stroke="#34261b"
                      strokeWidth="1.1"
                    />
                    <line x1={st.x - 16} y1={st.y} x2={st.x - 10} y2={st.y} stroke="#34261b" strokeWidth="1" />
                    <line x1={st.x + 10} y1={st.y} x2={st.x + 16} y2={st.y} stroke="#34261b" strokeWidth="1" />
                    <line x1={st.x} y1={st.y - 16} x2={st.x} y2={st.y - 10} stroke="#34261b" strokeWidth="1" />
                    <line x1={st.x} y1={st.y + 10} x2={st.x} y2={st.y + 16} stroke="#34261b" strokeWidth="1" />
                  </g>
                )}

                {/* Understated terracotta-colored dot for unselected destinations; smoothly yields when selected */}
                <g
                  className={`carto-station-dot ${isSelected ? "is-hidden" : ""}`}
                  style={{ transformOrigin: `${st.x}px ${st.y}px` }}
                >
                  <circle
                    cx={st.x}
                    cy={st.y}
                    r={st.isPrimary ? 8.2 : 6.4}
                    fill="#f5ecdc"
                    fillOpacity="0.92"
                    stroke={isOnRoute ? "#2e2218" : "#6f5d4b"}
                    strokeWidth={st.isPrimary ? "1.55" : "1.2"}
                    filter="url(#expeditionInkWobble)"
                  />
                  <circle
                    cx={st.x}
                    cy={st.y}
                    r={st.isPrimary ? 4.4 : 3.2}
                    fill={isOnRoute ? "#b23a25" : "#7e6b58"}
                  />
                </g>

                {/* Selected destination: uncropped custom artist illustration standing on exact coordinates */}
                {isSelected && (
                  <g
                    className="carto-artist-marker"
                    data-artist-marker="true"
                    data-station-id={st.id}
                    transform={`translate(${st.x}, ${st.y})`}
                  >
                    <image
                      className="carto-artist-marker-img"
                      href={ARTIST_MARKER_SRC}
                      x={-artistMarkerWidth * ARTIST_FEET_X_RATIO}
                      y={-artistMarkerHeight * ARTIST_FEET_Y_RATIO}
                      width={artistMarkerWidth}
                      height={artistMarkerHeight}
                      preserveAspectRatio="xMidYMid meet"
                    />
                  </g>
                )}

                {/* Vintage Serif Station Label + Elevation Sublabel (glides smoothly clear of artist marker) */}
                <g
                  className="carto-station-label-group"
                  style={{ transform: `translate(${labelX}px, ${labelY}px)` }}
                >
                  <text
                    x={0}
                    y={0}
                    textAnchor={st.anchor}
                    className={[
                      "carto-station-label",
                      st.isPrimary ? "is-primary-label" : "",
                      isSelected ? "is-selected-label" : "",
                      !isOnRoute ? "is-muted-label" : ""
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    {st.label}
                  </text>

                  {/* Subtle elevation & sublabel when selected, primary, or hovered */}
                  {(isSelected || isHovered || st.isPrimary) && (
                    <text
                      x={0}
                      y={17}
                      textAnchor={st.anchor}
                      className={`carto-station-sublabel ${isSelected ? "is-selected-sub" : ""}`}
                    >
                      {st.sublabel}
                    </text>
                  )}
                </g>
              </g>
            );
          })}
        </g>
      </svg>

      {/* Subtle Vintage Ink Zoom / Pan Controls (Desktop & Laptop only) */}
      {!isMobile && (
        <div className="carto-zoom-controls" aria-label="Map view controls">
          <button
            type="button"
            className="carto-zoom-btn"
            onClick={() => handleZoomChange(zoom + 0.35)}
            title="Zoom in"
            aria-label="Zoom in map"
          >
            <Plus size={13} />
          </button>
          <button
            type="button"
            className="carto-zoom-btn"
            onClick={() => handleZoomChange(zoom - 0.35)}
            disabled={zoom <= 1.02}
            title="Zoom out"
            aria-label="Zoom out map"
          >
            <Minus size={13} />
          </button>
          <button
            type="button"
            className={`carto-zoom-btn ${zoom > 1.02 ? "is-active" : ""}`}
            onClick={zoom > 1.02 ? handleResetView : handleFocusActive}
            title={zoom > 1.02 ? "Show full Himalayan atlas" : `Focus on ${activeStation.label}`}
            aria-label={zoom > 1.02 ? "Reset to full map" : `Focus on ${activeStation.label}`}
          >
            {zoom > 1.02 ? <RotateCcw size={12} /> : <Crosshair size={13} />}
          </button>
        </div>
      )}

      {/* Discreet Cartographer's Footnote */}
      <div className="carto-parchment-footnote">
        <span>
          {zoom > 1.02
            ? "Drag to pan · Select any station marker"
            : "Select any station along the trail to inspect chronicles"}
        </span>
      </div>
    </div>
  );
}
