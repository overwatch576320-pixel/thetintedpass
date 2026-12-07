import { useState, useRef, useEffect, useMemo } from "react";
import { Plus, Minus, RotateCcw, Crosshair } from "lucide-react";
import "./ladakh-illustrated-map.css";

/**
 * Natural dimensions of `/editorial/ladakh-expedition-map.jpg` (1200 x 896).
 * All vector routes, markers, labels, and compass elements share this exact
 * coordinate system so nothing drifts across desktop, tablet, or mobile.
 */
const MAP_W = 1200;
const MAP_H = 896;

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

export default function LadakhIllustratedMap({
  activeRouteId = "overview",
  routeTitle = "All Destination Overview",
  activeRouteStationIds = ["sham", "leh", "nubra", "pangong", "nyoma", "hanle", "tsomoriri"],
  activeStationId = "sham",
  onSelectStation,
  isMobile = false
}) {
  const [hoveredId, setHoveredId] = useState(null);

  // Mobile defaults to focused pan/zoom when inspecting or user-toggled; desktop starts full overview
  const [zoom, setZoom] = useState(isMobile ? 1.5 : 1);
  const [viewBox, setViewBox] = useState(() =>
    isMobile ? getStationFocusBox(activeStationId, 1.5) : { x: 0, y: 0, w: MAP_W, h: MAP_H }
  );

  const svgRef = useRef(null);
  const dragStateRef = useRef({
    active: false,
    moved: false,
    startClientX: 0,
    startClientY: 0,
    startBoxX: 0,
    startBoxY: 0
  });

  const activeStation = useMemo(
    () => ILLUSTRATED_STATIONS.find((s) => s.id === activeStationId) || ILLUSTRATED_STATIONS[0],
    [activeStationId]
  );

  // Keep mobile view gently centered when activeStationId changes while zoomed
  useEffect(() => {
    if (zoom > 1.05 && isMobile) {
      setViewBox(getStationFocusBox(activeStationId, zoom));
    }
  }, [activeStationId, isMobile]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reset zoom cleanly if switching between mobile/desktop breakpoints
  useEffect(() => {
    if (isMobile) {
      setZoom(1.5);
      setViewBox(getStationFocusBox(activeStationId, 1.5));
    } else {
      setZoom(1);
      setViewBox({ x: 0, y: 0, w: MAP_W, h: MAP_H });
    }
  }, [isMobile]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleZoomChange = (nextZoom, centerStationId = activeStationId) => {
    const clampedZoom = Math.min(2.6, Math.max(1, Number(nextZoom.toFixed(2))));
    setZoom(clampedZoom);
    if (clampedZoom <= 1.01) {
      setViewBox({ x: 0, y: 0, w: MAP_W, h: MAP_H });
      return;
    }
    const target = ILLUSTRATED_STATIONS.find((s) => s.id === centerStationId);
    const centerX = target ? target.x : viewBox.x + viewBox.w / 2;
    const centerY = target ? target.y : viewBox.y + viewBox.h / 2;
    const vw = MAP_W / clampedZoom;
    const vh = MAP_H / clampedZoom;
    setViewBox(clampViewBox(centerX - vw / 2, centerY - vh / 2, vw, vh));
  };

  const handleResetView = () => {
    setZoom(1);
    setViewBox({ x: 0, y: 0, w: MAP_W, h: MAP_H });
  };

  const handleFocusActive = () => {
    const targetZoom = 1.85;
    setZoom(targetZoom);
    setViewBox(getStationFocusBox(activeStationId, targetZoom));
  };

  // Pointer drag panning when zoomed in
  const handlePointerDown = (e) => {
    if (zoom <= 1.02 || !svgRef.current) return;
    if (e.target.closest("[data-station-node='true']")) return;
    dragStateRef.current = {
      active: true,
      moved: false,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startBoxX: viewBox.x,
      startBoxY: viewBox.y
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events
    }
  };

  const handlePointerMove = (e) => {
    const drag = dragStateRef.current;
    if (!drag.active || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const dxPx = e.clientX - drag.startClientX;
    const dyPx = e.clientY - drag.startClientY;
    if (Math.hypot(dxPx, dyPx) > 4) {
      drag.moved = true;
    }

    const scaleX = viewBox.w / rect.width;
    const scaleY = viewBox.h / rect.height;
    setViewBox((prev) =>
      clampViewBox(
        drag.startBoxX - dxPx * scaleX,
        drag.startBoxY - dyPx * scaleY,
        prev.w,
        prev.h
      )
    );
  };

  const handlePointerUp = () => {
    dragStateRef.current.active = false;
  };

  const handleStationActivate = (stationId) => {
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

        {/* LAYER 1: Continuous Hand-Illustrated Ladakh Landscape Artwork */}
        <image
          href="./editorial/ladakh-expedition-map.jpg"
          x="0"
          y="0"
          width={MAP_W}
          height={MAP_H}
          preserveAspectRatio="none"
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

        {/* Delicate double-hairline explorer journal border */}
        <g pointerEvents="none" opacity="0.48">
          <rect
            x="16"
            y="16"
            width={MAP_W - 32}
            height={MAP_H - 32}
            fill="none"
            stroke="#5a4532"
            strokeWidth="1.1"
          />
          <rect
            x="22"
            y="22"
            width={MAP_W - 44}
            height={MAP_H - 44}
            fill="none"
            stroke="#5a4532"
            strokeWidth="0.55"
            strokeDasharray="6 3"
          />
        </g>

        {/* Subtle vintage expedition title seal (top-left, open parchment sky) */}
        <g transform="translate(36, 36)" pointerEvents="none">
          <rect
            x="0"
            y="0"
            width="216"
            height="42"
            rx="2"
            fill="#b23a25"
            fillOpacity="0.9"
            filter="url(#expeditionInkWobble)"
          />
          <rect
            x="3"
            y="3"
            width="210"
            height="36"
            rx="1"
            fill="none"
            stroke="#f5ecdc"
            strokeWidth="0.7"
            strokeOpacity="0.75"
          />
          <text
            x="108"
            y="18"
            textAnchor="middle"
            className="carto-seal-title"
          >
            THE TINTED PASS · LADAKH
          </text>
          <text
            x="108"
            y="31"
            textAnchor="middle"
            className="carto-seal-sub"
          >
            {routeTitle.toUpperCase()}
          </text>
        </g>

        {/* Hand-drawn vintage compass rose (top-right, open parchment sky) */}
        <g transform="translate(1130, 78)" pointerEvents="none" opacity="0.82">
          <circle
            cx="0"
            cy="0"
            r="24"
            fill="none"
            stroke="#4a3b2c"
            strokeWidth="0.85"
            filter="url(#expeditionInkWobble)"
          />
          <circle cx="0" cy="0" r="19" fill="none" stroke="#4a3b2c" strokeWidth="0.45" strokeDasharray="2 2" />
          {/* Cardinal lines */}
          <line x1="0" y1="-29" x2="0" y2="29" stroke="#4a3b2c" strokeWidth="0.9" />
          <line x1="-29" y1="0" x2="29" y2="0" stroke="#4a3b2c" strokeWidth="0.9" />
          {/* North pointer in vermilion red */}
          <polygon points="0,-24 -4.5,-4 0,-8 4.5,-4" fill="#b23a25" />
          <polygon points="0,24 -3.5,4 0,7 3.5,4" fill="#4a3b2c" fillOpacity="0.7" />
          <text x="0" y="-32" textAnchor="middle" className="carto-compass-letter">
            N
          </text>
        </g>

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
            const labelX = st.x + st.labelDx;
            const labelY = st.y + st.labelDy;

            return (
              <g
                key={st.id}
                data-station-node="true"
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
                  x2={st.leaderTo.x}
                  y2={st.leaderTo.y}
                  stroke={isSelected ? "#b23a25" : "#4a3b2c"}
                  strokeWidth={isSelected ? "1.05" : "0.75"}
                  strokeOpacity={isOnRoute ? 0.65 : 0.35}
                />

                {/* Selected state: hand-drawn double cartographic ring (no modern glow) */}
                {isSelected && (
                  <g className="carto-selection-ring" filter="url(#expeditionInkWobble)">
                    <circle
                      cx={st.x}
                      cy={st.y}
                      r={st.isPrimary ? 21 : 18}
                      fill="none"
                      stroke="#b23a25"
                      strokeWidth="1.4"
                      strokeDasharray="4 3"
                    />
                    <circle
                      cx={st.x}
                      cy={st.y}
                      r={st.isPrimary ? 15.5 : 13}
                      fill="#f5ecdc"
                      fillOpacity="0.45"
                      stroke="#34261b"
                      strokeWidth="0.9"
                    />
                  </g>
                )}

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

                {/* Primary destination (ALCHI) distinguished cartographic emblem */}
                {st.isPrimary && (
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

                {/* Standard hand-drawn cartographic circle + vermilion location dot */}
                <circle
                  cx={st.x}
                  cy={st.y}
                  r={st.isPrimary ? 8.2 : isSelected ? 7.6 : 6.4}
                  fill="#f5ecdc"
                  fillOpacity="0.92"
                  stroke={isSelected ? "#b23a25" : isOnRoute ? "#2e2218" : "#6f5d4b"}
                  strokeWidth={st.isPrimary || isSelected ? "1.55" : "1.2"}
                  filter="url(#expeditionInkWobble)"
                />
                <circle
                  cx={st.x}
                  cy={st.y}
                  r={st.isPrimary ? 4.4 : isSelected ? 4.2 : 3.2}
                  fill={isOnRoute || isSelected ? "#b23a25" : "#7e6b58"}
                />

                {/* Vintage Serif Station Label */}
                <text
                  x={labelX}
                  y={labelY}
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
                    x={labelX}
                    y={labelY + 14}
                    textAnchor={st.anchor}
                    className={`carto-station-sublabel ${isSelected ? "is-selected-sub" : ""}`}
                  >
                    {st.sublabel}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>

      {/* Subtle Vintage Ink Zoom / Pan Controls */}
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
