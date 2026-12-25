import { useEffect, useRef } from "react";

const CYCLE_MS = 4300;

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const easeInOutCubic = (t) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const smoothStep = (edge0, edge1, x) => {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;
const f = (n) => Number(n.toFixed(2));

/**
 * Unified 60/120fps line-art SVG overlay animation:
 * Resting Closed Book -> Crisp Line Tap & Concentric Ripples -> Soft Spring Cushion
 * -> Organic Book Open -> 3 Curved Paper Page Turns -> Smooth Close back to Rest.
 */
export default function BookCueAnimation() {
  const rootRef = useRef(null);
  const stageRef = useRef(null);
  const spineRef = useRef(null);
  const rightCoverRef = useRef(null);
  const leftCoverRef = useRef(null);
  const leaf1Ref = useRef(null);
  const leaf2Ref = useRef(null);
  const leaf3Ref = useRef(null);
  const tapDotRef = useRef(null);
  const tapRingRef = useRef(null);
  const wave1Ref = useRef(null);
  const wave2Ref = useRef(null);

  useEffect(() => {
    const svg = rootRef.current;
    if (!svg) return undefined;

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const renderFrame = (u) => {
      // Phase envelopes over normalized cycle u in [0, 1]
      // 0.00 - 0.06: calm closed rest
      // 0.06 - 0.16: tap strikes center of closed book
      // 0.14 - 0.34: concentric white-line ripples expand & drive book opening
      // 0.18 - 0.36: book opens smoothly
      // 0.32 - 0.72: 3 curved paper leaves fan across
      // 0.74 - 0.90: book folds smoothly shut into identical closed rest pose
      const openPhase =
        u < 0.74
          ? easeInOutCubic(clamp01((u - 0.18) / 0.18))
          : 1 - easeInOutCubic(clamp01((u - 0.74) / 0.16));

      // Subtle tactile cushion right when tap strikes at u = 0.14
      let bookScale = 1;
      if (u >= 0.10 && u <= 0.24) {
        const tapDelta = (u - 0.10) / 0.14;
        bookScale = 1 - Math.sin(tapDelta * Math.PI) * 0.085;
      }

      // Smooth center-of-mass horizontal glide so closed & open silhouettes are both dead-centered around x = 48
      const cx = lerp(38, 48, openPhase);
      const baseY = 46;

      if (stageRef.current) {
        stageRef.current.setAttribute(
          "transform",
          `translate(48 ${baseY}) scale(${f(bookScale)}) translate(-48 -${baseY})`
        );
      }

      // 1. Continuous morphing spine: closed left C-spine (openPhase=0) -> open center U-cradle (openPhase=1)
      const closedTopY = lerp(37.5, baseY, openPhase);
      const spineStartX = lerp(cx, cx - 5, openPhase);
      const spineEndX = lerp(cx, cx + 5, openPhase);
      const ctrl1X = lerp(cx - 5.5, cx - 4.5, openPhase);
      const ctrl1Y = lerp(37.5, baseY + 4.8, openPhase);
      const ctrl2X = lerp(cx - 5.5, cx + 4.5, openPhase);
      const ctrl2Y = lerp(baseY, baseY + 4.8, openPhase);

      if (spineRef.current) {
        spineRef.current.setAttribute(
          "d",
          `M ${f(spineStartX)} ${f(closedTopY)} C ${f(ctrl1X)} ${f(ctrl1Y)}, ${f(ctrl2X)} ${f(ctrl2Y)}, ${f(spineEndX)} ${baseY}`
        );
      }

      // 2. Right Base Cover (connects smoothly to spineEndX)
      const rightTipX = lerp(cx + 21, cx + 24.5, openPhase);
      if (rightCoverRef.current) {
        rightCoverRef.current.setAttribute(
          "d",
          `M ${f(spineEndX)} ${baseY} L ${f(rightTipX)} ${baseY}`
        );
      }

      // 3. Top / Left Cover (starts closed at y=37.5 above baseY, arcs smoothly left to open flat at left)
      const coverAngle = openPhase * Math.PI;
      const coverLen = lerp(21, 19.5, openPhase);
      const coverTipX = spineStartX + Math.cos(coverAngle) * coverLen;
      const coverTipY = closedTopY - Math.sin(coverAngle) * 16.5 + openPhase * 0;
      const coverBend = Math.sin(coverAngle) * 2.2;
      const coverCtrlX = (spineStartX + coverTipX) / 2 + coverBend;
      const coverCtrlY = (closedTopY + coverTipY) / 2 - Math.sin(coverAngle) * 3.2;

      if (leftCoverRef.current) {
        leftCoverRef.current.setAttribute(
          "d",
          `M ${f(spineStartX)} ${f(closedTopY)} Q ${f(coverCtrlX)} ${f(coverCtrlY)}, ${f(coverTipX)} ${f(coverTipY)}`
        );
      }

      // 4. Inner Pages (when closed: tidy horizontal middle bar; when open: 3 soft curved flipping leaves)
      const leafConfigs = [
        { ref: leaf1Ref, start: 0.30, dur: 0.22, closeStart: 0.74, len: 18.5, restY: 41.8 },
        { ref: leaf2Ref, start: 0.40, dur: 0.22, closeStart: 0.76, len: 17.5, restY: 42.2 },
        { ref: leaf3Ref, start: 0.50, dur: 0.22, closeStart: 0.78, len: 16.5, restY: 42.6 },
      ];

      leafConfigs.forEach((cfg, idx) => {
        if (!cfg.ref.current) return;
        let turn = 0;
        if (u >= cfg.start && u < 0.74) {
          turn = easeInOutCubic(clamp01((u - cfg.start) / cfg.dur));
        } else if (u >= 0.74) {
          turn = 1 - easeInOutCubic(clamp01((u - cfg.closeStart) / 0.14));
        }

        // Closed inset pages rest cleanly at y = 41.8 inside spine; open pages rise slightly from spine center
        const originX = lerp(cx + 0.5, cx + (1 - turn * 2) * 3.2, openPhase);
        const originY = lerp(cfg.restY, baseY - 0.8, openPhase);

        // Slight spread on right stack when open, then graceful elliptical flip across to left
        const restTilt = openPhase * (0.06 * (2 - idx));
        const endTilt = Math.PI - openPhase * (0.08 + idx * 0.05);
        const theta = lerp(restTilt, endTilt, turn);

        const len = lerp(17.5 - idx * 0.6, cfg.len, openPhase);
        const tipX = originX + Math.cos(theta) * len;
        const tipY = originY - Math.sin(theta) * 16.5;

        // Soft paper bow trailing motion direction
        const bow = Math.sin(turn * Math.PI) * 5.2;
        const qx = (originX + tipX) / 2 + bow;
        const qy = (originY + tipY) / 2 - Math.sin(theta) * 3.5;

        cfg.ref.current.setAttribute(
          "d",
          `M ${f(originX)} ${f(originY)} Q ${f(qx)} ${f(qy)}, ${f(tipX)} ${f(tipY)}`
        );
        // Subtle fade so all 3 lines blend into one crisp mid-page line when completely shut
        const leafAlpha = idx === 0 ? 1 : lerp(0.25, 0.96, clamp01(openPhase * 1.4));
        cfg.ref.current.setAttribute("stroke-opacity", f(leafAlpha));
      });

      // 5. Line-Art Tap Approach, Touch Ring & Concentric Ripple Waves (centered right on closed book center x=48, y=41)
      const tapCx = 48;
      const tapCy = 41;

      if (tapDotRef.current) {
        const dotIn = smoothStep(0.04, 0.12, u);
        const dotOut = 1 - smoothStep(0.16, 0.24, u);
        const dotAlpha = dotIn * dotOut;
        const dotR = lerp(1.5, 3.2, easeOutCubic(clamp01((u - 0.04) / 0.1)));
        tapDotRef.current.setAttribute("cx", String(tapCx));
        tapDotRef.current.setAttribute("cy", String(tapCy));
        tapDotRef.current.setAttribute("r", f(dotR));
        tapDotRef.current.setAttribute("opacity", f(dotAlpha));
      }

      if (tapRingRef.current) {
        const p = clamp01((u - 0.03) / 0.16);
        const alpha =
          u < 0.03 || u > 0.22
            ? 0
            : smoothStep(0.03, 0.09, u) * (1 - smoothStep(0.14, 0.21, u));
        // Contracts gently onto book cover on touch
        const r = lerp(11.5, 4.5, easeOutCubic(p));
        tapRingRef.current.setAttribute("cx", String(tapCx));
        tapRingRef.current.setAttribute("cy", String(tapCy));
        tapRingRef.current.setAttribute("r", f(r));
        tapRingRef.current.setAttribute("opacity", f(alpha * 0.95));
      }

      const renderWave = (el, startU, durU, maxR, maxAlpha) => {
        if (!el || typeof el.setAttribute !== "function") return;
        if (u < startU || u > startU + durU) {
          el.setAttribute("opacity", "0");
          return;
        }
        const p = clamp01((u - startU) / durU);
        const eased = easeOutCubic(p);
        const r = lerp(5.5, maxR, eased);
        const alpha = Math.sin(Math.min(p * 1.1, 1) * Math.PI) * (1 - p * 0.35) * maxAlpha;
        const sw = lerp(2.0, 0.85, eased);
        el.setAttribute("cx", String(tapCx));
        el.setAttribute("cy", String(tapCy));
        el.setAttribute("r", f(r));
        el.setAttribute("stroke-width", f(sw));
        el.setAttribute("opacity", f(Math.max(0, alpha)));
      };

      renderWave(wave1Ref.current, 0.125, 0.22, 27, 0.88);
      renderWave(wave2Ref.current, 0.165, 0.24, 34, 0.62);
    };

    if (prefersReduced) {
      renderFrame(0.42);
      return undefined;
    }

    // Start cycle cleanly just before the first tap wave so visitors immediately see action
    let rafId = 0;
    let startTime = null;
    let wasActive = false;

    const tick = (now) => {
      const slide = svg.closest(".swiper-slide");
      const container = svg.closest(".coverflow-carousel-container");
      const isActive =
        (!slide || slide.classList.contains("swiper-slide-active")) &&
        (!container ||
          (!container.classList.contains("is-reading") &&
            !container.classList.contains("has-tapped-book")));

      if (isActive) {
        if (!wasActive || startTime === null) {
          startTime = now - CYCLE_MS * 0.04;
          wasActive = true;
        }
        const elapsed = (now - startTime) % CYCLE_MS;
        renderFrame(elapsed / CYCLE_MS);
      } else {
        if (wasActive) {
          wasActive = false;
          startTime = null;
          renderFrame(0);
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    renderFrame(0.05);
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  return (
    <svg
      ref={rootRef}
      className="book-unified-cue-svg"
      viewBox="0 0 96 72"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      {/* Matching White-Line Tap & Concentric Ripples */}
      <g className="bf-tap-group">
        <circle ref={wave2Ref} className="bf-tap-wave-2" cx="48" cy="41" r="14" strokeWidth="1.2" opacity="0" />
        <circle ref={wave1Ref} className="bf-tap-wave-1" cx="48" cy="41" r="10" strokeWidth="1.6" opacity="0" />
        <circle ref={tapRingRef} className="bf-tap-ring" cx="48" cy="41" r="7" strokeWidth="2" opacity="0" />
        <circle ref={tapDotRef} className="bf-tap-dot" cx="48" cy="41" r="3" fill="rgba(255,255,255,0.98)" stroke="none" opacity="0" />
      </g>

      {/* Smooth 60fps Morphing Book Lines */}
      <g ref={stageRef} className="bf-book-stage">
        <path ref={spineRef} d="M 38 37.5 C 32.5 37.5, 32.5 46, 38 46" />
        <path ref={rightCoverRef} d="M 38 46 L 59 46" />
        <path ref={leaf3Ref} d="M 38.5 42.6 Q 47 42.6, 55 42.6" />
        <path ref={leaf2Ref} d="M 38.5 42.2 Q 47 42.2, 55.5 42.2" />
        <path ref={leaf1Ref} d="M 38.5 41.8 Q 47 41.8, 56 41.8" />
        <path ref={leftCoverRef} d="M 38 37.5 Q 48.5 37.5, 59 37.5" />
      </g>
    </svg>
  );
}
