/**
 * Responsive Dimensions Engine for The Tinted Pass 3D Physical Sketchbook
 *
 * Sizing Architecture:
 * 1. Reference Card & Closed Physical Book Dimensions:
 *    - The carousel cards and closed hardcover books are EXACTLY the same width, height, and aspect ratio.
 *    - Desktop: 280px x 396px (ISO A4 1:1.414)
 *    - Laptop: 250px x 354px
 *    - Tablet: 210px x 297px
 *    - Mobile: 175px x 248px
 *    - The book NEVER shrinks when selected or transitioning to closed state.
 *
 * 2. Open Two-Page Spread Dimensions (Separate Sizing Requirement):
 *    - Mobile: Occupies ~94-96% of available mobile screen width with small side margins (~10px).
 *    - Both pages preserve authentic ISO A4 proportions (1:1.414).
 *    - Desktop: 560px x 396px (2 x 280px).
 */

export const ISO_A4_ASPECT = 297 / 210; // 1.4142857...
export const DESKTOP_BOOK_DEPTH_PX = 18;
export const DESKTOP_PERSPECTIVE_PX = 1200;
export const DESKTOP_ROTATE_STEP_DEG = 22;

/**
 * Smooth continuous desktop scale hierarchy:
 * d = 0 -> 1.000 (center focal book)
 * d = 1 -> 0.775 (first neighbors)
 * d = 2 -> 0.540 (outer neighbors)
 */
export function getDesktopCoverflowScale(distance) {
  const d = Math.abs(distance);
  return Math.max(0.42, 1 - 0.22 * d - 0.005 * d * d);
}

/**
 * Computes screen-space horizontal [minX, maxX] span of a rotated 3D book box
 * under CSS perspective(1200px) around stage center.
 */
export function projectDesktopBookScreenXSpan(
  uCenter,
  scale,
  rotateYDeg,
  cardWidth,
  bookDepth,
  translateZ,
  perspectivePx = DESKTOP_PERSPECTIVE_PX
) {
  const hw = (cardWidth * scale) / 2;
  const hd = (bookDepth * scale) / 2;
  const rad = (rotateYDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);

  let minX = Infinity;
  let maxX = -Infinity;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const lx = sx * hw;
      const lz = sz * hd;
      const wx = uCenter + lx * c + lz * s;
      const wz = translateZ - lx * s + lz * c;
      const p = perspectivePx / (perspectivePx - wz);
      const projX = wx * p;
      if (projX < minX) minX = projX;
      if (projX > maxX) maxX = projX;
    }
  }
  return { minX, maxX, width: maxX - minX };
}

function solveCenterOffsetForGap(
  prevScreenRight,
  gap,
  scale,
  rotateYDeg,
  cardWidth,
  bookDepth,
  translateZ,
  perspectivePx
) {
  const targetLeft = prevScreenRight + gap;
  let lo = 0;
  let hi = cardWidth * 3;
  for (let i = 0; i < 24; i += 1) {
    const mid = (lo + hi) / 2;
    const span = projectDesktopBookScreenXSpan(
      mid,
      scale,
      rotateYDeg,
      cardWidth,
      bookDepth,
      translateZ,
      perspectivePx
    );
    if (span.minX < targetLeft) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const u = (lo + hi) / 2;
  const finalSpan = projectDesktopBookScreenXSpan(
    u,
    scale,
    rotateYDeg,
    cardWidth,
    bookDepth,
    translateZ,
    perspectivePx
  );
  return { u, span: finalSpan };
}

/**
 * Shared single source of truth for desktop 5-book 3D coverflow positions and widths.
 */
export function getDesktopCoverflowMetrics(
  cardWidth,
  bookDepth = DESKTOP_BOOK_DEPTH_PX,
  perspectivePx = DESKTOP_PERSPECTIVE_PX
) {
  const gap = Math.round(Math.max(10, Math.min(20, cardWidth * 0.055)));
  const depthStep = Math.round(Math.max(48, Math.min(82, cardWidth * 0.28)));
  const rotateStep = DESKTOP_ROTATE_STEP_DEG;

  const s0 = getDesktopCoverflowScale(0);
  const s1 = getDesktopCoverflowScale(1);
  const s2 = getDesktopCoverflowScale(2);

  const span0 = projectDesktopBookScreenXSpan(0, s0, 0, cardWidth, bookDepth, 0, perspectivePx);
  const sol1 = solveCenterOffsetForGap(
    span0.maxX,
    gap,
    s1,
    -rotateStep,
    cardWidth,
    bookDepth,
    -depthStep,
    perspectivePx
  );
  const sol2 = solveCenterOffsetForGap(
    sol1.span.maxX,
    gap,
    s2,
    -rotateStep * 2,
    cardWidth,
    bookDepth,
    -depthStep * 2,
    perspectivePx
  );

  // Convert screen-projected center targets into pre-perspective translate3d X distances
  const p1 = perspectivePx / (perspectivePx + depthStep);
  const p2 = perspectivePx / (perspectivePx + depthStep * 2);
  const u1 = sol1.u;
  const u2 = sol2.u;

  // Smooth quadratic spacing curve through (0,0), (1,u1), (2,u2)
  const quadB = (u2 - 2 * u1) / 2;
  const quadA = u1 - quadB;

  return {
    gap,
    depthStep,
    rotateStep,
    perspectivePx,
    p1,
    p2,
    u1,
    u2,
    quadA,
    quadB,
    totalSpanWidth: sol2.span.maxX * 2,
  };
}

function getDesktopCardWidthForStage(windowWidth, windowHeight, stageSize) {
  const fallbackStageW = Math.max(420, (windowWidth - 88) * 0.65);
  const fallbackStageH = Math.max(420, windowHeight - 170);
  const stageW = stageSize && stageSize.width > 0 ? stageSize.width : fallbackStageW;
  const stageH = stageSize && stageSize.height > 0 ? stageSize.height : fallbackStageH;

  const minSideMargin = Math.round(Math.max(14, Math.min(34, stageW * 0.03)));
  const maxCompositionW = Math.max(320, stageW - minSideMargin * 2);
  const verticalMargin = Math.round(Math.max(68, Math.min(112, stageH * 0.14)));
  const maxHeightCardW = Math.floor(Math.max(150, stageH - verticalMargin) / ISO_A4_ASPECT);

  const upperBound = Math.min(312, maxHeightCardW);
  if (upperBound <= 150) return 150;

  let lo = 150;
  let hi = upperBound;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const { totalSpanWidth } = getDesktopCoverflowMetrics(mid);
    if (totalSpanWidth <= maxCompositionW) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

export function getResponsiveBookDimensions(
  windowWidth = typeof window !== "undefined" ? window.innerWidth : 1280,
  windowHeight = typeof window !== "undefined" ? window.innerHeight : 900,
  stageSize = null
) {
  const isMobile = windowWidth <= 480;
  const isTablet = windowWidth > 480 && windowWidth <= 768;
  const isTabletLarge = windowWidth > 768 && windowWidth < 1024;

  // 1. CAROUSEL CARD & CLOSED BOOK DIMENSIONS (Exact 1:1 match)
  let cardWidth = 280;
  if (isMobile) {
    // Mobile: 175px reference card width (preserved identically)
    cardWidth = Math.min(180, Math.max(165, Math.round(windowWidth * 0.45)));
  } else if (isTablet) {
    cardWidth = 210;
  } else if (isTabletLarge) {
    cardWidth = 250;
  } else {
    // Desktop (>= 1024px): fit 5-book 3D composition to actual available stage space
    cardWidth = getDesktopCardWidthForStage(windowWidth, windowHeight, stageSize);
  }

  const cardHeight = Math.round(cardWidth * ISO_A4_ASPECT);

  // The closed physical book has EXACTLY the same width and height as the card
  const closedWidth = cardWidth;
  const closedHeight = cardHeight;

  // 2. OPEN TWO-PAGE SPREAD DIMENSIONS (Separate sizing requirement)
  // On mobile: occupies approximately 94–96% of available mobile screen width (~10px side margins)
  let openSpreadWidth;
  let openPageWidth;
  let openSpreadHeight;

  if (isMobile) {
    // Target 95% of screen width (e.g. 370px on 390px screen)
    const targetWidth = Math.round(windowWidth * 0.95);
    openPageWidth = Math.floor(targetWidth / 2);
    openSpreadWidth = openPageWidth * 2;
    openSpreadHeight = Math.round(openPageWidth * ISO_A4_ASPECT);
  } else if (isTablet) {
    openPageWidth = cardWidth;
    openSpreadWidth = cardWidth * 2;
    openSpreadHeight = cardHeight;
  } else {
    // Desktop: spread width = 2 * cardWidth
    openPageWidth = cardWidth;
    openSpreadWidth = cardWidth * 2;
    openSpreadHeight = cardHeight;
  }

  // Scale multiplier between closed book base and open spread
  const spreadScale = openSpreadWidth / (closedWidth * 2);

  return {
    cardWidth,
    cardHeight,
    closedWidth,
    closedHeight,
    pageWidth: cardWidth,
    pageHeight: cardHeight,
    openPageWidth,
    openSpreadWidth,
    openSpreadHeight,
    spreadScale,
    aspectRatio: ISO_A4_ASPECT,
    isMobile,
  };
}

export const calculateBookDimensions = (width, height, stageSize) =>
  getResponsiveBookDimensions(width, height, stageSize);

