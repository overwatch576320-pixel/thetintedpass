import React, { useRef, useEffect, useCallback, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import { createReferenceBookRenderer } from "./reference-book-engine";
import {
  buildPaddedSketchbookPages,
  generateReferenceTextures,
  isSketchbookPageFullBleed,
} from "./reference-textures";
import { getOptimizedImageUrl } from "../../config/imagekit";
import "./reference-sketchbook-reader.css";

function isZoomablePageRecord(page) {
  return Boolean(
    page && !page.isBlank && (page.imageUrl || page.image || page.text || page.caption)
  );
}

/**
 * Geometry state calculator ported directly from NiyamaX reference:
 * Function I(spread, totalSpreads)
 */
function getSpreadState(n, totalSpreads) {
  if (n === 0) {
    return { center: -0.5, left: 1, width: 1, leftRadius: 0, rightRadius: 2, leftContact: 0, rightContact: 1 };
  }
  if (n === totalSpreads) {
    return { center: 0.5, left: 0, width: 1, leftRadius: 2, rightRadius: 0, leftContact: 1, rightContact: 0 };
  }
  return { center: 0, left: 0, width: 2, leftRadius: 2, rightRadius: 2, leftContact: 1, rightContact: 1 };
}

/**
 * State interpolator during page turns:
 * Function he(spread, totalSpreads, progress)
 */
function interpolateState(fromSpread, toSpread, progress, totalSpreads) {
  const w = getSpreadState(fromSpread, totalSpreads);
  const m = getSpreadState(toSpread, totalSpreads);
  const P = Math.max(0, Math.min(1, progress));
  const lerp = (g, f) => g + (f - g) * P;
  const ease = (g) => {
    const f = Math.max(0, Math.min(1, g));
    return f * f * (3 - 2 * f);
  };
  const contactLerp = (g, f) => (g === f ? g : g < f ? ease((P - 0.82) / 0.18) : 1 - ease(P / 0.18));

  return {
    center: lerp(w.center, m.center),
    left: lerp(w.left, m.left),
    width: lerp(w.width, m.width),
    leftRadius: lerp(w.leftRadius, m.leftRadius),
    rightRadius: lerp(w.rightRadius, m.rightRadius),
    leftContact: contactLerp(w.leftContact, m.leftContact),
    rightContact: contactLerp(w.rightContact, m.rightContact),
  };
}

/**
 * ReferenceSketchbookReader
 * Directly ported from https://github.com/niyamax/sketchbook
 *
 * Implements:
 * 1. Reference's exact touch/pointer drag tracking and gesture recognition
 * 2. 64x40 Three.js mesh paper deformation with travelling fold and lift in Z
 * 3. Corner-based grabbing tilt
 * 4. Two-sided physical paper material
 * 5. Dynamic moving drop shadow
 * 6. Hardcover opening around spine hinge
 * 7. Two-page desktop layout on mobile (scaled to 95% width, preserving ISO A4 ratio)
 * 8. Zero added buttons or navigation overlays
 */
export function ReferenceSketchbookReader({
  book = {},
  dimensions = {
    closedWidth: 280,
    closedHeight: 396,
    isMobile: false,
  },
  onClose = () => {},
  onProgressChange = () => {},
}) {
  const frameRef = useRef(null);
  const shadowRef = useRef(null);
  const canvasContainerRef = useRef(null);
  const rendererRef = useRef(null);
  const renderRestRef = useRef(null);

  const isMobile = dimensions.isMobile || (typeof window !== "undefined" && window.innerWidth <= 768);
  const winWidth = typeof window !== "undefined" ? window.innerWidth : 1280;

  // Responsive page sizing:
  // On desktop: closedWidth (280) x closedHeight (396)
  // On mobile: 370px spread width (185px single page) x 262px height (ISO A4 1:1.414)
  const { singlePageWidth, singlePageHeight } = useMemo(() => {
    if (isMobile) {
      const maxSpreadW = Math.min(370, winWidth - 20);
      const pW = Math.round(maxSpreadW / 2);
      const pH = Math.round(pW * 1.414);
      return { singlePageWidth: pW, singlePageHeight: pH };
    }
    return {
      singlePageWidth: dimensions.closedWidth || 280,
      singlePageHeight: dimensions.closedHeight || 396,
    };
  }, [isMobile, winWidth, dimensions.closedWidth, dimensions.closedHeight]);

  const spreadWidth = singlePageWidth * 2;
  const spreadHeight = singlePageHeight;

  const paddedPages = useMemo(() => buildPaddedSketchbookPages(book.pages), [book.pages]);
  const zoomableIndices = useMemo(
    () =>
      paddedPages
        .map((page, idx) => (isZoomablePageRecord(page) ? idx : -1))
        .filter((idx) => idx >= 0),
    [paddedPages]
  );

  const [zoomedPageIdx, setZoomedPageIdx] = useState(null);
  const [hoverZoomable, setHoverZoomable] = useState(false);

  // Generate crisp textures for all pages (front cover, inside cover, content pages, inside back cover, back cover)
  const textures = useMemo(
    () =>
      generateReferenceTextures(book, singlePageWidth, singlePageHeight, {
        isMobile,
        onTextureUpdate: () => {
          if (rendererRef.current && !turnRef.current && renderRestRef.current) {
            renderRestRef.current(currentSpreadRef.current);
          }
        },
      }),
    [book, singlePageWidth, singlePageHeight, isMobile]
  );

  const totalSpreads = Math.floor(textures.length / 2);

  // Sizing scale ratio between resting carousel closed book and open spread single page
  // On mobile: e.g. 176px / 185px ~ 0.95135 (matches resting card width to the exact pixel)
  // On desktop: 280px / 280px = 1.0
  const scaleClosed = useMemo(() => {
    const targetW = dimensions.closedWidth || singlePageWidth;
    return targetW / singlePageWidth;
  }, [dimensions.closedWidth, singlePageWidth]);

  const currentScaleRef = useRef(1.0);

  // Calculates continuous physical scale across resting spreads and active turns
  const getScaleForState = useCallback(
    (spread, turn) => {
      if (Math.abs(scaleClosed - 1.0) < 0.001) return 1.0;

      if (!turn) {
        if (spread === 0 || spread === totalSpreads) {
          return scaleClosed;
        }
        return 1.0;
      }

      const t = Math.max(0, Math.min(1, turn.progress));
      const ease = (n) => n * n * (3 - 2 * n);
      const easedT = ease(t);

      if (turn.lower === 0) {
        // Turning front cover: 0 (closed) -> 1 (open)
        return scaleClosed + (1.0 - scaleClosed) * easedT;
      }

      if (turn.lower === totalSpreads - 1) {
        // Turning back cover: 0 (open) -> 1 (closed)
        return 1.0 + (scaleClosed - 1.0) * easedT;
      }

      return 1.0;
    },
    [scaleClosed, totalSpreads]
  );

  const currentSpreadRef = useRef(0);
  const turnRef = useRef(null);
  const dragRef = useRef(null);
  const animFrameRef = useRef(null);
  const isReadyRef = useRef(false);

  // Apply continuous scaling, positioning, and ambient ground shadow opacity
  const applyLayoutTransform = useCallback(
    (spreadState, scale = 1.0, openProgress = 1.0) => {
      currentScaleRef.current = scale;
      if (frameRef.current) {
        frameRef.current.style.transform = `scale(${scale})`;
      }
      if (shadowRef.current) {
        shadowRef.current.style.transform = `translateX(${spreadState.center * singlePageWidth * scale}px) scale(${scale})`;
        shadowRef.current.style.opacity = `${Math.max(0, Math.min(1, openProgress))}`;
      }
    },
    [singlePageWidth]
  );

  // Render resting spread
  const renderRest = useCallback(
    (spread) => {
      if (!rendererRef.current) return;
      const state = getSpreadState(spread, totalSpreads);
      const scale = getScaleForState(spread, null);
      const openProgress = spread === 0 || spread === totalSpreads ? 0 : 1;
      applyLayoutTransform(state, scale, openProgress);
      rendererRef.current.showRest(spread, state);
    },
    [applyLayoutTransform, totalSpreads, getScaleForState]
  );
  renderRestRef.current = renderRest;

  // Render active turn
  const renderTurn = useCallback(
    (turn) => {
      if (!rendererRef.current) return;
      const targetSpread = turn.lower + 1;
      const state = interpolateState(turn.lower, targetSpread, turn.progress, totalSpreads);
      const scale = getScaleForState(null, turn);
      const openProgress =
        turn.lower === 0
          ? turn.progress
          : turn.lower === totalSpreads - 1
          ? 1 - turn.progress
          : 1;

      applyLayoutTransform(state, scale, openProgress);
      rendererRef.current.showTurn(turn.lower, turn.progress, turn.grab, state);

      if (turn.lower === 0) {
        onProgressChange(turn.progress);
      } else if (turn.lower === totalSpreads - 1) {
        onProgressChange(1 - turn.progress);
      }
    },
    [applyLayoutTransform, totalSpreads, getScaleForState, onProgressChange]
  );

  // Reference settling loop (function G)
  const settleTurn = useCallback(
    (turn, targetProgress, velocity = 0.8) => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      turnRef.current = turn;

      const start = performance.now();
      const startProgress = turn.progress;
      const duration = Math.max(140, Math.min(420, 1000 * Math.abs(targetProgress - startProgress)));
      const ease = (n) => n * n * (3 - 2 * n); // reference smooth cubic ease

      function step(now) {
        const t = Math.min(1, (now - start) / duration);
        turn.progress = startProgress + (targetProgress - startProgress) * ease(t);
        renderTurn(turn);

        if (t < 1) {
          animFrameRef.current = requestAnimationFrame(step);
          return;
        }

        animFrameRef.current = null;
        const finalSpread = targetProgress === 1 ? turn.lower + 1 : turn.lower;
        currentSpreadRef.current = finalSpread;
        turnRef.current = null;
        renderRest(finalSpread);

        if (finalSpread === 0) {
          onProgressChange(0);
          onClose("front");
        } else if (finalSpread === totalSpreads) {
          onProgressChange(0);
          onClose("back");
        } else {
          onProgressChange(1);
        }
      }

      animFrameRef.current = requestAnimationFrame(step);
    },
    [renderTurn, renderRest, totalSpreads, onProgressChange, onClose]
  );

  // Reference start turn (function V)
  const startTurn = useCallback(
    (direction) => {
      const from = currentSpreadRef.current;
      const to = from + direction;
      if (to < 0 || to > totalSpreads) return null;

      const turn = {
        from,
        to,
        lower: Math.min(from, to),
        progress: direction === 1 ? 0 : 1,
        grab: 0,
      };
      turnRef.current = turn;
      renderTurn(turn);
      return turn;
    },
    [totalSpreads, renderTurn]
  );

  // Turn in direction (tap or keyboard)
  const turnToDirection = useCallback(
    (direction) => {
      if (!isReadyRef.current || turnRef.current) return;
      const turn = startTurn(direction);
      if (!turn) return;
      settleTurn(turn, direction === 1 ? 1 : 0);
    },
    [startTurn, settleTurn]
  );

  // Mount and initialize Three.js book renderer
  useEffect(() => {
    if (!canvasContainerRef.current) return;

    const renderer = createReferenceBookRenderer(
      canvasContainerRef.current,
      singlePageWidth,
      singlePageHeight,
      textures,
      book.edgeColor || "#080808"
    );
    rendererRef.current = renderer;

    // Start with book closed at front cover (Spread 0)
    currentSpreadRef.current = 0;
    renderRest(0);
    isReadyRef.current = true;

    // Initial smooth opening around spine hinge from Spread 0 to Spread 1
    const openTurn = {
      from: 0,
      to: 1,
      lower: 0,
      progress: 0,
      grab: 0,
    };
    settleTurn(openTurn, 1, 0.8);

    return () => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      renderer.dispose();
      rendererRef.current = null;
      textures.forEach((t) => t.dispose());
    };
  }, [book, singlePageWidth, singlePageHeight, textures, renderRest, settleTurn]);

  // Reference pointer event handling
  const resolveTapTarget = useCallback(
    (clientX, rect) => {
      const currentScale = currentScaleRef.current || 1.0;
      const s = (clientX - rect.left) / currentScale;
      const center = singlePageWidth;
      const current = currentSpreadRef.current;

      if (current <= 0 || current >= totalSpreads) {
        return { action: "turn", pageIdx: null, isEdge: true };
      }

      const isLeftSide = s < center;
      const distFromOuterEdge = isLeftSide ? s : spreadWidth - s;
      const isOuterEdge = distFromOuterEdge <= singlePageWidth * 0.16;
      const textureIdx = isLeftSide ? 2 * current - 1 : 2 * current;
      const pageIdx = textureIdx - 2;
      const page = pageIdx >= 0 && pageIdx < paddedPages.length ? paddedPages[pageIdx] : null;

      if (!isOuterEdge && isZoomablePageRecord(page)) {
        return { action: "zoom", pageIdx, isEdge: false };
      }
      return { action: "turn", pageIdx: null, isEdge: isOuterEdge };
    },
    [singlePageWidth, spreadWidth, totalSpreads, paddedPages]
  );

  const handlePointerDown = (e) => {
    if (!e.isPrimary || (e.button !== undefined && e.button !== 0) || !isReadyRef.current || turnRef.current || zoomedPageIdx !== null) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const currentScale = currentScaleRef.current || 1.0;
    const s = (e.clientX - rect.left) / currentScale;
    const center = singlePageWidth; // spine position
    const current = currentSpreadRef.current;
    const spreadState = getSpreadState(current, totalSpreads);

    // Check if pointer is within the active book's width
    if (Math.abs(s - center) > (spreadState.width * singlePageWidth) / 2) return;

    const direction = current === 0 ? 1 : current === totalSpreads ? -1 : s > center ? 1 : -1;

    dragRef.current = {
      id: e.pointerId,
      startX: e.clientX,
      y: e.clientY,
      direction,
      moved: false,
      lastX: e.clientX,
      lastTime: performance.now(),
      velocity: 0,
    };

    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e) => {
    const drag = dragRef.current;
    if (!drag) {
      if (isReadyRef.current && !turnRef.current && zoomedPageIdx === null) {
        const rect = e.currentTarget.getBoundingClientRect();
        const hit = resolveTapTarget(e.clientX, rect);
        setHoverZoomable(hit.action === "zoom");
      }
      return;
    }
    if (drag.id !== e.pointerId || !rendererRef.current) return;

    const dx = e.clientX - drag.startX;
    const now = performance.now();
    const dt = now - drag.lastTime;
    if (dt > 0) drag.velocity = (e.clientX - drag.lastX) / dt;
    drag.lastX = e.clientX;
    drag.lastTime = now;

    if (!drag.moved && Math.abs(dx) < 6) return;
    drag.moved = true;
    setHoverZoomable(false);

    const turn = turnRef.current ?? startTurn(drag.direction);
    if (!turn) return;

    // Direct finger-to-paper tracking across the spread in screen pixels
    const currentScale = currentScaleRef.current || 1.0;
    const effectivePageWidth = singlePageWidth * currentScale;
    const h = Math.max(0, Math.min(1, (-dx * drag.direction) / (effectivePageWidth * 1.8)));
    turn.progress = drag.direction === 1 ? h : 1 - h;

    // Corner-based grabbing tilt based on initial touch Y
    const rect = e.currentTarget.getBoundingClientRect();
    turn.grab = 1 - 2 * ((drag.y - rect.top) / rect.height);

    renderTurn(turn);
  };

  const handlePointerUp = (e) => {
    const drag = dragRef.current;
    if (!drag || drag.id !== e.pointerId) return;
    dragRef.current = null;

    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    const turn = turnRef.current;
    if (!drag.moved) {
      const rect = e.currentTarget.getBoundingClientRect();
      const tapTarget = resolveTapTarget(e.clientX, rect);
      if (tapTarget.action === "zoom" && tapTarget.pageIdx !== null) {
        setZoomedPageIdx(tapTarget.pageIdx);
        return;
      }
      // Tap on outer edge or non-artwork page turns in tapped direction
      turnToDirection(drag.direction);
      return;
    }

    if (!turn) return;

    // Reference release evaluation: 15% threshold or velocity flick
    const progress = drag.direction === 1 ? turn.progress : 1 - turn.progress;
    const willAdvance = progress > 0.15 || -drag.velocity * drag.direction > 0.35;
    const target = willAdvance ? (drag.direction === 1 ? 1 : 0) : drag.direction === 1 ? 0 : 1;

    settleTurn(turn, target, drag.velocity);
  };

  const handlePointerCancel = (e) => {
    if (dragRef.current) handlePointerUp(e);
  };

  const navigateZoomedPage = useCallback(
    (delta) => {
      if (zoomedPageIdx === null || zoomableIndices.length === 0) return;
      const pos = zoomableIndices.indexOf(zoomedPageIdx);
      if (pos === -1) return;
      const nextPos = pos + delta;
      if (nextPos < 0 || nextPos >= zoomableIndices.length) return;
      const nextPageIdx = zoomableIndices[nextPos];
      setZoomedPageIdx(nextPageIdx);
      // Keep the open 3D book synced to the exact spread of this page
      const targetSpread = Math.max(
        1,
        Math.min(totalSpreads - 1, Math.floor((nextPageIdx + 3) / 2))
      );
      currentSpreadRef.current = targetSpread;
      renderRest(targetSpread);
    },
    [zoomedPageIdx, zoomableIndices, totalSpreads, renderRest]
  );

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.target.closest("input, textarea")) return;
      if (zoomedPageIdx !== null) {
        if (e.key === "Escape") {
          e.preventDefault();
          setZoomedPageIdx(null);
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          navigateZoomedPage(1);
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          navigateZoomedPage(-1);
        }
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        turnToDirection(1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        turnToDirection(-1);
      } else if (e.key === "Escape") {
        e.preventDefault();
        onClose("front");
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [zoomedPageIdx, navigateZoomedPage, turnToDirection, onClose]);

  const zoomedPage =
    zoomedPageIdx !== null && zoomedPageIdx >= 0 && zoomedPageIdx < paddedPages.length
      ? paddedPages[zoomedPageIdx]
      : null;
  const zoomedPos = zoomedPageIdx !== null ? zoomableIndices.indexOf(zoomedPageIdx) : -1;
  const zoomedImgUrl = zoomedPage
    ? getOptimizedImageUrl(zoomedPage.imageUrl || zoomedPage.image, 1400, {
        transform: true,
        quality: 90,
      })
    : null;
  const zoomedIsFullBleed = zoomedPage ? isSketchbookPageFullBleed(zoomedPage) : false;

  return (
    <div
      className={`reference-sketchbook-root ${isMobile ? "is-mobile" : "is-desktop"}`}
      style={{
        width: `${spreadWidth}px`,
        height: `${spreadHeight}px`,
      }}
      role="region"
      aria-label={`${book.title || "Sketchbook"}. Two-page 3D physical reading book.`}
    >
      {/* Centering and Gesture Frame */}
      <div
        ref={frameRef}
        className={`reference-sketchbook-frame ${hoverZoomable ? "is-zoomable-hover" : ""}`}
        style={{
          width: `${spreadWidth}px`,
          height: `${spreadHeight}px`,
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onPointerLeave={() => setHoverZoomable(false)}
      >
        {/* Canvas Container positioned at top -30%, left -17.5%, width 135%, height 160% */}
        <div ref={canvasContainerRef} className="reference-sketchbook-canvas" />
      </div>

      {/* Ambient spread ground shadow */}
      <div ref={shadowRef} className="reference-spread-ambient-shadow" />

      {/* Enlarged Single-Page Lightbox with Side Margins & Return to Same Spread */}
      {zoomedPage &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="page-zoom-overlay"
            role="dialog"
            aria-modal="true"
            aria-label={zoomedPage.title || `Page ${zoomedPage.order || zoomedPageIdx + 1}`}
            onClick={(e) => {
              e.stopPropagation();
              if (e.target === e.currentTarget) {
                setZoomedPageIdx(null);
              }
            }}
          >
            <div className="page-zoom-topbar" onClick={(e) => e.stopPropagation()}>
              <div className="page-zoom-meta">
                <span className="page-zoom-book-title">{book.title}</span>
                <span className="page-zoom-counter">
                  Page {zoomedPage.order ?? zoomedPage.pageNumber ?? zoomedPageIdx + 1}
                </span>
              </div>
            </div>

            <div
              className="page-zoom-stage"
              onClick={(e) => {
                e.stopPropagation();
                if (e.target === e.currentTarget) {
                  setZoomedPageIdx(null);
                }
              }}
            >
              {zoomableIndices.length > 1 && (
                <button
                  type="button"
                  className="page-zoom-nav-btn page-zoom-nav-prev"
                  aria-label="Previous page"
                  disabled={zoomedPos <= 0}
                  onClick={() => navigateZoomedPage(-1)}
                >
                  <ChevronLeft size={20} strokeWidth={1.75} />
                </button>
              )}

              <div
                className={`page-zoom-sheet ${zoomedIsFullBleed ? "is-fullbleed" : "is-framed"}`}
                onClick={(e) => e.stopPropagation()}
              >
                {zoomedImgUrl && (
                  <img
                    src={zoomedImgUrl}
                    alt={zoomedPage.title || `Sketchbook page ${zoomedPageIdx + 1}`}
                    className="page-zoom-image"
                  />
                )}
                {(!zoomedIsFullBleed || !zoomedImgUrl) &&
                  (zoomedPage.title || zoomedPage.caption || zoomedPage.text) && (
                    <div className="page-zoom-notes">
                      {zoomedPage.title && <h3 className="page-zoom-notes-title">{zoomedPage.title}</h3>}
                      {zoomedPage.caption && <p className="page-zoom-notes-caption">{zoomedPage.caption}</p>}
                      {zoomedPage.text && <p className="page-zoom-notes-text">{zoomedPage.text}</p>}
                    </div>
                  )}
              </div>

              {zoomableIndices.length > 1 && (
                <button
                  type="button"
                  className="page-zoom-nav-btn page-zoom-nav-next"
                  aria-label="Next page"
                  disabled={zoomedPos < 0 || zoomedPos >= zoomableIndices.length - 1}
                  onClick={() => navigateZoomedPage(1)}
                >
                  <ChevronRight size={20} strokeWidth={1.75} />
                </button>
              )}
            </div>

            <div className="page-zoom-bottom-bar" onClick={(e) => e.stopPropagation()}>
              {zoomableIndices.length > 1 && (
                <button
                  type="button"
                  className="page-zoom-nav-pill page-zoom-mobile-only"
                  aria-label="Previous page"
                  disabled={zoomedPos <= 0}
                  onClick={() => navigateZoomedPage(-1)}
                >
                  <ChevronLeft size={17} strokeWidth={1.75} />
                </button>
              )}

              <button
                type="button"
                className="page-zoom-back-btn"
                onClick={() => setZoomedPageIdx(null)}
              >
                <ArrowLeft size={16} strokeWidth={1.75} />
                <span>Back to book</span>
              </button>

              {zoomableIndices.length > 1 && (
                <button
                  type="button"
                  className="page-zoom-nav-pill page-zoom-mobile-only"
                  aria-label="Next page"
                  disabled={zoomedPos < 0 || zoomedPos >= zoomableIndices.length - 1}
                  onClick={() => navigateZoomedPage(1)}
                >
                  <ChevronRight size={17} strokeWidth={1.75} />
                </button>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

export default ReferenceSketchbookReader;
