import React, { useRef, useState, useEffect, useCallback, useMemo } from "react";
import "./physical-book-3d.css";

/**
 * PhysicalBook3D Component
 *
 * Unified 3D physical closed and open hardcover book architecture.
 *
 * Implements:
 * 1. True 3D closed hardcover book for carousel browsing:
 *    - Front Cover Board (cover art, debossed title, spine groove, board bevel)
 *    - Back Cover Board (bookcloth texture, cover overhang squares)
 *    - 3D Spine (curved cylindrical lighting, vertical title, woven headbands)
 *    - 3D Page Block (fore-edge, top edge, bottom edge with micro-ruled stacked paper striations)
 * 2. 100% Continuous Object Identity:
 *    - The book instance in the active slide is the exact book that opens into reading mode.
 *    - No separate component mounted on top.
 *    - Front hardcover hinges open around physical spine hinge.
 *    - Two-page spread expands smoothly to 95% of mobile screen width.
 *    - Interactive gesture-responsive page turning with paper curl and reverse midway.
 *    - Front and back cover closing with smooth return to carousel.
 */
export function PhysicalBook3D({
  book = {},
  dimensions = {
    cardWidth: 280,
    cardHeight: 396,
    closedWidth: 280,
    closedHeight: 396,
    spreadScale: 1,
    isMobile: false,
  },
  isActive = false,
  isReading = false,
  onOpen = () => {},
  onClose = () => {},
  onProgressChange = () => {},
}) {
  const rootRef = useRef(null);
  const assemblyRef = useRef(null);

  // Spread state: 0 = closed front, 1..last-1 = open spreads, last = closed back
  const [currentSpread, setCurrentSpread] = useState(0);

  // Content Pages assembly
  const contentPages = useMemo(() => {
    const list =
      book.pages && book.pages.length > 0
        ? [...book.pages]
        : [
            { id: "p1", pageNumber: 1, title: "Alchi Monastery Study", image: "/editorial/sketch-placeholder-1.png", isBlank: false },
            { id: "p2", pageNumber: 2, title: "Lapis Lazuli Mineral Wash", image: "/editorial/sketch-placeholder-2.png", isBlank: false },
            { id: "p3", pageNumber: 3, title: "Courtyard Samovar", image: "/editorial/sketch-tea-stall.png", isBlank: false },
            { id: "p4", pageNumber: 4, title: "Monastic Window Herbs", image: "/editorial/sketch-window-plants.png", isBlank: false },
            { id: "p5", pageNumber: 5, title: "Village Dog Sunning", image: "/editorial/sketch-sleeping-dog.png", isBlank: false },
            { id: "p6", pageNumber: 6, title: "Archival Rag Folio", image: null, isBlank: true },
          ];

    while (list.length < 6) {
      const idx = list.length + 1;
      list.push({ id: `p${idx}`, pageNumber: idx, title: `Blank Folio ${idx}`, isBlank: true });
    }
    if (list.length % 2 !== 0) {
      const idx = list.length + 1;
      list.push({ id: `p${idx}`, pageNumber: idx, title: `Blank Folio ${idx}`, isBlank: true });
    }
    return list;
  }, [book]);

  const totalSheets = Math.ceil(contentPages.length / 2) + 1; // Front Cover + Content Sheets + Back Cover
  const lastSpread = totalSheets; // 0 = closed front, 1..lastSpread-1 = open spreads, lastSpread = closed back
  const lastTurn = lastSpread - 1;

  // Physical 3D thickness (T)
  const isMobile = dimensions.isMobile || (typeof window !== "undefined" && window.innerWidth <= 768);
  const bookDepth = isMobile ? 14 : 18;
  const halfDepth = bookDepth / 2;
  const closedW = dimensions.closedWidth || 280;
  const closedH = dimensions.closedHeight || 396;
  const spreadScale = dimensions.spreadScale || 1.0;

  // Gesture and animation tracking
  const gestureRef = useRef({
    pointerId: null,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastTime: 0,
    velocityX: 0,
    active: false,
    mode: null, // "opening" | "turning_forward" | "turning_backward" | "closing_front" | "closing_back"
    currentProgress: 0,
  });

  const animFrameRef = useRef(null);
  const spreadRef = useRef(0);

  // References to 3D DOM sheets
  const frontCoverRef = useRef(null);
  const backCoverRef = useRef(null);
  const sheetRefs = useRef([]);

  // Helper to apply dynamic transforms to the book assembly
  const applyBookTransform = useCallback(
    (openProg, turnIndex = null, turnProg = 0, turnCurl = 0) => {
      const assembly = assemblyRef.current;
      if (!assembly) return;

      // Sizing: shift center so spine is at center of open spread
      const targetShiftX = (closedW / 2) * openProg;
      const targetScale = 1.0 + (spreadScale - 1.0) * openProg;

      assembly.style.transform = `translate3d(${targetShiftX.toFixed(2)}px, 0px, 0px) scale(${targetScale.toFixed(4)})`;

      // Front Cover rotation (Sheet 0)
      if (frontCoverRef.current) {
        const angle = -180 * openProg;
        frontCoverRef.current.style.transform = `translate3d(0, 0, ${halfDepth}px) rotateY(${angle.toFixed(2)}deg)`;
      }

      // Turning Sheet rotation
      if (turnIndex !== null && sheetRefs.current[turnIndex]) {
        const sheet = sheetRefs.current[turnIndex];
        const angle = -180 * turnProg;
        const curlSkew = turnCurl * 5;
        const tiltZ = turnCurl * 2;
        sheet.style.transform = `translate3d(0, 0, 1px) rotateY(${angle.toFixed(2)}deg) skewY(${curlSkew.toFixed(2)}deg) rotateZ(${tiltZ.toFixed(2)}deg)`;

        // Dynamic shadow penumbra on turning sheet
        const shadowEl = sheet.querySelector(".sheet-turn-shadow");
        if (shadowEl) {
          const shadowOpacity = Math.sin(Math.PI * turnProg) * 0.45;
          shadowEl.style.opacity = shadowOpacity.toFixed(3);
        }
      }
    },
    [closedW, spreadScale, halfDepth]
  );

  // Smooth settling animation loop using single requestAnimationFrame
  const settle = useCallback(
    (startProgress, targetProgress, velocity, onUpdate, onDone) => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);

      const distance = Math.abs(targetProgress - startProgress);
      if (distance < 0.001) {
        onUpdate(targetProgress);
        onDone?.();
        return;
      }

      const duration = Math.max(180, Math.min(420, (distance * 320) / Math.max(0.4, Math.abs(velocity))));
      const startTime = performance.now();

      function step(now) {
        const elapsed = now - startTime;
        const t = Math.min(1, elapsed / duration);
        // Smooth cubic ease-out
        const ease = 1 - Math.pow(1 - t, 3);
        const current = startProgress + (targetProgress - startProgress) * ease;

        onUpdate(current);

        if (t < 1) {
          animFrameRef.current = requestAnimationFrame(step);
        } else {
          animFrameRef.current = null;
          onUpdate(targetProgress);
          onDone?.();
        }
      }

      animFrameRef.current = requestAnimationFrame(step);
    },
    []
  );

  // Watch for isReading prop changes from Swiper parent
  useEffect(() => {
    if (isReading && spreadRef.current === 0) {
      // Begin smooth front cover opening around spine hinge
      gestureRef.current.mode = "opening";
      onOpen();

      settle(
        0,
        1,
        0.8,
        (p) => {
          applyBookTransform(p);
          onProgressChange(p);
        },
        () => {
          spreadRef.current = 1;
          setCurrentSpread(1);
          gestureRef.current.mode = null;
          applyBookTransform(1);
          onProgressChange(1);
        }
      );
    } else if (!isReading && spreadRef.current !== 0) {
      // Revert to closed resting state if closed externally
      spreadRef.current = 0;
      setCurrentSpread(0);
      applyBookTransform(0);
      onProgressChange(0);
    }
  }, [isReading, applyBookTransform, onOpen, onProgressChange, settle]);

  // Pointer Gesture Handlers for interactive page turning
  const handlePointerDown = (e) => {
    if (!isReading) return; // In carousel state, Swiper handles dragging
    if (e.button !== undefined && e.button !== 0) return;

    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }

    const now = performance.now();
    gestureRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastTime: now,
      velocityX: 0,
      active: true,
      mode: null,
      currentProgress: 0,
    };

    rootRef.current?.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e) => {
    const g = gestureRef.current;
    if (!g.active || e.pointerId !== g.pointerId) return;

    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    const now = performance.now();
    const dt = now - g.lastTime;
    if (dt > 0) g.velocityX = (e.clientX - g.lastX) / dt;
    g.lastX = e.clientX;
    g.lastTime = now;

    // Movement threshold to engage page turn
    if (!g.mode && Math.abs(dx) > 8) {
      const spread = spreadRef.current;
      if (spread === 1 && dx > 0) {
        g.mode = "closing_front";
      } else if (spread === lastTurn && dx < 0) {
        g.mode = "closing_back";
      } else if (dx < 0 && spread < lastTurn) {
        g.mode = "turning_forward";
      } else if (dx > 0 && spread > 1) {
        g.mode = "turning_backward";
      }
    }

    if (!g.mode) return;

    e.preventDefault();
    const dragDistance = closedW * 1.5;
    const curl = Math.max(-1, Math.min(1, dy / (closedH * 0.5)));

    if (g.mode === "closing_front") {
      const p = Math.max(0, Math.min(1, 1 - dx / dragDistance));
      g.currentProgress = p;
      applyBookTransform(p);
      onProgressChange(p);
    } else if (g.mode === "closing_back") {
      const p = Math.max(0, Math.min(1, -dx / dragDistance));
      g.currentProgress = p;
      applyBookTransform(1 - p);
      onProgressChange(1 - p);
    } else if (g.mode === "turning_forward") {
      const p = Math.max(0, Math.min(1, -dx / dragDistance));
      g.currentProgress = p;
      applyBookTransform(1, spreadRef.current, p, curl);
    } else if (g.mode === "turning_backward") {
      const p = Math.max(0, Math.min(1, dx / dragDistance));
      g.currentProgress = p;
      applyBookTransform(1, spreadRef.current - 1, 1 - p, -curl);
    }
  };

  const handlePointerUp = (e) => {
    const g = gestureRef.current;
    if (!g.active || e.pointerId !== g.pointerId) return;
    g.active = false;

    if (rootRef.current?.hasPointerCapture(e.pointerId)) {
      rootRef.current.releasePointerCapture(e.pointerId);
    }

    if (!g.mode) return;

    const mode = g.mode;
    const progress = g.currentProgress;
    const v = g.velocityX;

    if (mode === "closing_front") {
      const willClose = progress < 0.65 || v > 0.3;
      settle(
        progress,
        willClose ? 0 : 1,
        v,
        (p) => {
          applyBookTransform(p);
          onProgressChange(p);
        },
        () => {
          if (willClose) {
            spreadRef.current = 0;
            setCurrentSpread(0);
            applyBookTransform(0);
            onProgressChange(0);
            onClose("front");
          } else {
            spreadRef.current = 1;
            setCurrentSpread(1);
            applyBookTransform(1);
            onProgressChange(1);
          }
        }
      );
    } else if (mode === "closing_back") {
      const willClose = progress > 0.35 || v < -0.3;
      settle(
        progress,
        willClose ? 1 : 0,
        v,
        (p) => {
          applyBookTransform(1 - p);
          onProgressChange(1 - p);
        },
        () => {
          if (willClose) {
            spreadRef.current = lastSpread;
            setCurrentSpread(lastSpread);
            applyBookTransform(0);
            onProgressChange(0);
            onClose("back");
          } else {
            applyBookTransform(1);
            onProgressChange(1);
          }
        }
      );
    } else if (mode === "turning_forward") {
      const willAdvance = progress > 0.35 || v < -0.3;
      const turnIdx = spreadRef.current;
      settle(
        progress,
        willAdvance ? 1 : 0,
        v,
        (p) => applyBookTransform(1, turnIdx, p, 0),
        () => {
          if (willAdvance) {
            const next = spreadRef.current + 1;
            spreadRef.current = next;
            setCurrentSpread(next);
          }
          applyBookTransform(1);
        }
      );
    } else if (mode === "turning_backward") {
      const willRevert = progress > 0.35 || v > 0.3;
      const turnIdx = spreadRef.current - 1;
      settle(
        progress,
        willRevert ? 1 : 0,
        v,
        (p) => applyBookTransform(1, turnIdx, 1 - p, 0),
        () => {
          if (willRevert) {
            const prev = spreadRef.current - 1;
            spreadRef.current = prev;
            setCurrentSpread(prev);
          }
          applyBookTransform(1);
        }
      );
    }
  };

  const handlePointerCancel = (e) => {
    if (gestureRef.current.active) handlePointerUp(e);
  };

  // Helper to render page content inside a sheet face
  const renderPageFace = (pageIndex) => {
    if (pageIndex < 0 || pageIndex >= contentPages.length) {
      return (
        <div className="page-blank-cotton">
          <div className="blank-watermark">Archival Fine Art Folio</div>
          <div className="blank-folio-num">§ {pageIndex + 1}</div>
        </div>
      );
    }

    const p = contentPages[pageIndex];
    if (p.isBlank) {
      return (
        <div className="page-blank-cotton">
          <div className="blank-watermark">{p.title || "Archival Rag Folio"}</div>
          <div className="blank-folio-num">{p.pageNumber || pageIndex + 1}</div>
        </div>
      );
    }

    return (
      <div className="page-sheet-content">
        <img src={p.image || book.image} alt={p.title || "Artwork"} className="page-sheet-image" draggable={false} />
        {p.title && (
          <div className="page-sheet-caption">
            <strong>{p.title}</strong>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      ref={rootRef}
      className={`physical-book-3d-root ${isReading ? "is-reading-active" : ""}`}
      style={{
        width: `${closedW}px`,
        height: `${closedH}px`,
        "--book-cover-color": book.coverColor || "#1b3358",
        "--book-depth": `${bookDepth}px`,
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      role="region"
      aria-label={`${book.title || "Sketchbook"}. 3D Hardcover Book.`}
    >
      <div ref={assemblyRef} className="physical-book-3d-assembly">
        {/* ============================================================
            1. BACK COVER BOARD (At z = -halfDepth)
            ============================================================ */}
        <div
          ref={backCoverRef}
          className="book-cover-back-board"
          style={{ transform: `translate3d(0, 0, -${halfDepth}px)` }}
        >
          {/* Back Exterior Face */}
          <div className="back-cover-exterior">
            <div className="back-cover-imprint">TP</div>
            <div className="back-cover-text">The Tinted Pass · Archival Atelier</div>
          </div>
          {/* Back Interior Face (Inside Back Cover) */}
          <div className="back-cover-interior">
            <div className="endpaper-footer">
              <span>FINIS</span>
              <span>LADAKH EXPEDITION</span>
            </div>
          </div>
        </div>

        {/* ============================================================
            2. 3D VISIBLE PAGE BLOCK (Fore-edge, Head, Tail)
            ============================================================ */}
        <div className="book-page-block-3d">
          {/* Fore-Edge (Right paper edge) */}
          <div
            className="page-block-fore"
            style={{
              width: `${bookDepth - 3}px`,
              right: "2px",
              transform: `translateX(50%) rotateY(90deg)`,
            }}
          />
          {/* Head (Top paper edge) */}
          <div
            className="page-block-head"
            style={{
              height: `${bookDepth - 3}px`,
              top: "2px",
              transform: `translateY(-50%) rotateX(90deg)`,
            }}
          />
          {/* Tail (Bottom paper edge) */}
          <div
            className="page-block-tail"
            style={{
              height: `${bookDepth - 3}px`,
              bottom: "2px",
              transform: `translateY(50%) rotateX(-90deg)`,
            }}
          />
        </div>

        {/* ============================================================
            3. 3D PHYSICAL SPINE (Left Edge)
            ============================================================ */}
        <div
          className="book-spine-3d"
          style={{
            width: `${bookDepth}px`,
            left: "0px",
            transform: `translateX(-50%) rotateY(-90deg)`,
          }}
        >
          <div className="spine-lighting-gradient" />
          <div className="spine-headband spine-headband-top" />
          <div className="spine-title-text">{book.title || "SKETCHBOOK"}</div>
          <div className="spine-headband spine-headband-bottom" />
        </div>

        {/* ============================================================
            4. OPEN SPREAD BASE PAGES (Visible when reading)
            ============================================================ */}
        {isReading && (
          <>
            {/* Base Left Page (Spread Page (currentSpread-1)*2 - 1) */}
            {currentSpread > 1 && (
              <div className="open-spread-leaf spread-base-left">
                {renderPageFace((currentSpread - 1) * 2 - 1)}
              </div>
            )}

            {/* Base Right Page (Spread Page currentSpread*2) */}
            <div className="open-spread-leaf spread-base-right">
              {currentSpread >= lastTurn ? (
                /* Inside Back Cover paste-down */
                <div className="back-cover-interior" style={{ transform: "none" }}>
                  <div className="endpaper-footer">
                    <span>FINIS</span>
                    <span>LADAKH EXPEDITION</span>
                  </div>
                </div>
              ) : (
                renderPageFace(currentSpread * 2)
              )}
            </div>

            {/* Central Gutter Spine Shadow */}
            <div className="spread-center-gutter" />
          </>
        )}

        {/* ============================================================
            5. TURNING SHEETS (Content Sheets)
            ============================================================ */}
        {Array.from({ length: totalSheets - 1 }, (_, i) => {
          const sheetNum = i + 1; // 1..N
          const isTurned = currentSpread > sheetNum;
          const isCurrentTurning = currentSpread === sheetNum;
          const defaultAngle = isTurned ? -180 : 0;

          return (
            <div
              key={sheetNum}
              ref={(el) => (sheetRefs.current[sheetNum] = el)}
              className="open-spread-leaf spread-turning-sheet"
              style={{
                display: isReading ? "block" : "none",
                transform: `translate3d(0, 0, ${sheetNum}px) rotateY(${defaultAngle}deg)`,
                zIndex: isCurrentTurning ? 45 : isTurned ? sheetNum : 40 - sheetNum,
              }}
            >
              {/* Front Face of Turning Sheet (Right Page in Spread) */}
              <div className="sheet-face-front">
                {renderPageFace((sheetNum - 1) * 2)}
                <div className="sheet-turn-shadow" />
              </div>
              {/* Back Face of Turning Sheet (Left Page in Next Spread) */}
              <div className="sheet-face-back">
                {renderPageFace((sheetNum - 1) * 2 + 1)}
                <div className="sheet-turn-shadow" />
              </div>
            </div>
          );
        })}

        {/* ============================================================
            6. FRONT HARDCOVER BOARD (Hinged around left spine edge)
            ============================================================ */}
        <div
          ref={frontCoverRef}
          className="book-cover-front-board"
          style={{ transform: `translate3d(0, 0, ${halfDepth}px) rotateY(0deg)` }}
        >
          {/* Front Exterior Face (Cover Artwork) */}
          <div className="cover-face-exterior">
            <img
              src={book.image}
              alt={book.title || "Sketchbook Cover"}
              className="cover-stock-image"
              draggable={false}
            />
            {/* Debossed Spine Hinge Groove */}
            <div className="cover-spine-groove" />
            {/* Board Bevel Highlight */}
            <div className="cover-board-highlight" />
          </div>

          {/* Front Interior Face (Inside Front Cover) */}
          <div className="cover-face-interior">
            <div className="endpaper-header">
              <div className="endpaper-tag">Expedition Journal · Plein Air</div>
              <div className="endpaper-title">{book.title || "Ladakh Atelier"}</div>
            </div>
            <div className="endpaper-body">
              {book.subtitle || "Mineral Pigment & Graphite Studies in the Trans-Himalayas."}
            </div>
            <div className="endpaper-footer">
              <span>ARCHIVAL COTTON</span>
              <span>FOLIO NO. 1</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default PhysicalBook3D;
