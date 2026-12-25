import React, { useEffect, useRef } from "react";
import { cacheDecodedImage, getResponsiveBookCoverUrl } from "../../config/imagekit";
import BookCueAnimation from "./BookCueAnimation";
import "./physical-book-3d.css";

/**
 * PhysicalBook3D Component
 *
 * True 3D closed hardcover book architecture for Swiper Coverflow carousel browsing:
 * - Front Cover Board (original brightness artwork, debossed title, spine groove, board bevel)
 * - Back Cover Board (bookcloth texture, archival imprint)
 * - 3D Spine (curved cylindrical lighting, vertical title, woven headbands)
 * - 3D Page Block (fore-edge, head, tail with stacked paper striations)
 */
export function PhysicalBook3D({
  book = {},
  dimensions = {
    cardWidth: 280,
    cardHeight: 396,
    closedWidth: 280,
    closedHeight: 396,
    isMobile: false,
  },
  isActive = false,
}) {
  const rootRef = useRef(null);
  const assemblyRef = useRef(null);
  const coverImgRef = useRef(null);

  const isMobile = dimensions.isMobile || (typeof window !== "undefined" && window.innerWidth <= 768);
  const bookDepth = isMobile ? 14 : 18;
  const halfDepth = bookDepth / 2;
  const closedW = dimensions.closedWidth || 280;
  const closedH = dimensions.closedHeight || 396;
  const coverSrc = getResponsiveBookCoverUrl(book, isMobile);

  useEffect(() => {
    const imgEl = coverImgRef.current;
    if (!imgEl || !imgEl.complete || imgEl.naturalWidth <= 0) return;
    const activeKey =
      imgEl.dataset.fallbackApplied === "1" ? book.fallbackCover : coverSrc;
    cacheDecodedImage(activeKey, imgEl);
  }, [coverSrc, book.fallbackCover]);

  return (
    <div
      ref={rootRef}
      className={`physical-book-3d-root ${isActive ? "is-active-slide" : ""}`}
      style={{
        width: `${closedW}px`,
        height: `${closedH}px`,
        "--book-cover-color": book.coverColor || "#1b3358",
        "--book-depth": `${bookDepth}px`,
      }}
      role="region"
      aria-label={`${book.title || "Sketchbook"}. 3D Hardcover Book.`}
    >
      <div ref={assemblyRef} className="physical-book-3d-assembly">
        {/* ============================================================
            1. BACK COVER BOARD (At z = -halfDepth)
            ============================================================ */}
        <div
          className="book-cover-back-board"
          style={{ transform: `translate3d(0, 0, -${halfDepth}px)` }}
        >
          {/* Back Exterior Face */}
          <div className="back-cover-exterior">
            <div className="back-cover-imprint">TP</div>
            <div className="back-cover-text">The Tinted Pass · Archival Atelier</div>
          </div>
          {/* Back Interior Face */}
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
          {book.spineTitle && <div className="spine-title-text">{book.spineTitle}</div>}
          <div className="spine-headband spine-headband-bottom" />
        </div>

        {/* ============================================================
            4. FRONT HARDCOVER BOARD (At z = +halfDepth)
            ============================================================ */}
        <div
          className="book-cover-front-board"
          style={{ transform: `translate3d(0, 0, ${halfDepth}px)` }}
        >
          {/* Front Exterior Face (Cover Artwork) */}
          <div className="cover-face-exterior">
            <img
              ref={coverImgRef}
              src={coverSrc}
              alt={book.title || "Sketchbook Cover"}
              className="cover-stock-image"
              crossOrigin="anonymous"
              decoding="async"
              draggable={false}
              onLoad={(e) => {
                const activeKey =
                  e.currentTarget.dataset.fallbackApplied === "1"
                    ? book.fallbackCover
                    : coverSrc;
                cacheDecodedImage(activeKey, e.currentTarget);
              }}
              onError={(e) => {
                if (book.fallbackCover && e.currentTarget.dataset.fallbackApplied !== "1") {
                  e.currentTarget.dataset.fallbackApplied = "1";
                  e.currentTarget.src = book.fallbackCover;
                }
              }}
            />
            {/* Debossed Spine Hinge Groove */}
            <div className="cover-spine-groove" />
            {/* Board Bevel Highlight */}
            <div className="cover-board-highlight" />
            {/* Unified 60fps Line-Art Graphic Cue: Tap -> Ripple -> Book Opens -> Curved Pages Flip -> Closes */}
            <div className="book-tap-ripple-cue" aria-hidden="true">
              <BookCueAnimation />
            </div>
          </div>

          {/* Front Interior Face */}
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
