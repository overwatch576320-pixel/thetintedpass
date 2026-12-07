import React, { useEffect, useRef, useState, useCallback } from "react";
import Swiper from "swiper/bundle";
import "swiper/css/bundle";
import {
  getResponsiveBookDimensions,
  calculateBookDimensions,
  getDesktopCoverflowMetrics,
  getDesktopCoverflowScale,
  DESKTOP_BOOK_DEPTH_PX,
} from "./responsive-dimensions";
import PhysicalBook3D from "./PhysicalBook3D";
import ReferenceSketchbookReader from "./ReferenceSketchbookReader";
import "./swiper-coverflow.css";

/**
 * 1. THE FIVE SELECTED HOMEPAGE CAROUSEL BOOKS
 * Structured as separate, identifiable collections ready for independent content and folios.
 * No titles, labels, or captions are displayed on the website — only the pure hardcover artwork.
 */
export const VISIBLE_BOOKS = [
  {
    id: "the-artist-behind-the-pass",
    title: "The Artist Behind the Pass",
    image: "/editorial/cover-the-artist-behind-the-pass.jpg",
    coverColor: "#54524d",
    edgeColor: "#2d2c28",
    pages: [
      { id: "abp-1", pageNumber: 1, title: "The Artist Behind the Pass Study", image: "/editorial/cover-the-artist-behind-the-pass.jpg", isBlank: false },
      { id: "abp-2", pageNumber: 2, title: "Lapis Lazuli Mineral Wash", image: "/editorial/sketch-placeholder-2.png", isBlank: false },
      { id: "abp-3", pageNumber: 3, title: "Courtyard Samovar", image: "/editorial/sketch-tea-stall.png", isBlank: false },
      { id: "abp-4", pageNumber: 4, title: "Monastic Window Herbs", image: "/editorial/sketch-window-plants.png", isBlank: false },
      { id: "abp-5", pageNumber: 5, title: "Village Dog Sunning", image: "/editorial/sketch-sleeping-dog.png", isBlank: false },
      { id: "abp-6", pageNumber: 6, title: "Archival Cotton Folio", isBlank: true },
    ],
  },
  {
    id: "the-living-atlas",
    title: "The Living Atlas",
    image: "/editorial/cover-the-living-atlas.jpg",
    coverColor: "#7a1c14",
    edgeColor: "#420d09",
    pages: [
      { id: "tla-1", pageNumber: 1, title: "The Living Atlas Study", image: "/editorial/cover-the-living-atlas.jpg", isBlank: false },
      { id: "tla-2", pageNumber: 2, title: "Lapis Mineral Wash", image: "/editorial/sketch-placeholder-2.png", isBlank: false },
      { id: "tla-3", pageNumber: 3, title: "Living Landscape Folio", isBlank: true },
    ],
  },
  {
    id: "the-journeys",
    title: "The Journeys",
    image: "/editorial/cover-the-journeys.jpg",
    coverColor: "#142621",
    edgeColor: "#091411",
    pages: [
      { id: "j-1", pageNumber: 1, title: "The Journeys Trailhead", image: "/editorial/cover-the-journeys.jpg", isBlank: false },
      { id: "j-2", pageNumber: 2, title: "Meltwater Stream Studies", image: "/editorial/oil-clouds.jpg", isBlank: false },
      { id: "j-3", pageNumber: 3, title: "Sanctuary Tea Stall", image: "/editorial/sketch-tea-stall.png", isBlank: false },
      { id: "j-4", pageNumber: 4, title: "Valley Trail Bench", image: "/editorial/sketch-park-bench.png", isBlank: false },
      { id: "j-5", pageNumber: 5, title: "Pure Archival Paper", isBlank: true },
    ],
  },
  {
    id: "the-artists-fieldwork",
    title: "The Artist's Fieldwork",
    image: "/editorial/cover-the-artists-fieldwork.jpg",
    coverColor: "#1e2c3a",
    edgeColor: "#0e1720",
    pages: [
      { id: "taf-1", pageNumber: 1, title: "The Artist's Fieldwork Study", image: "/editorial/cover-the-artists-fieldwork.jpg", isBlank: false },
      { id: "taf-2", pageNumber: 2, title: "Obsidian Slate Journal", image: "/editorial/mountain-notes.jpg", isBlank: false },
      { id: "taf-3", pageNumber: 3, title: "High Pass Ridge Path", image: "/editorial/contour-route.jpg", isBlank: false },
      { id: "taf-4", pageNumber: 4, title: "Plein Air Trail Marker", image: "/editorial/traveler-trail.png", isBlank: false },
      { id: "taf-5", pageNumber: 5, title: "Archival Field Folio", isBlank: true },
    ],
  },
  {
    id: "field-notes-and-stories",
    title: "Field Notes & Stories",
    image: "/editorial/cover-field-notes-and-stories.jpg",
    coverColor: "#261d17",
    edgeColor: "#140f0b",
    pages: [
      { id: "fns-1", pageNumber: 1, title: "Field Notes & Stories Study", image: "/editorial/cover-field-notes-and-stories.jpg", isBlank: false },
      { id: "fns-2", pageNumber: 2, title: "Raven at Approach", image: "/editorial/sketch-utility-pole.png", isBlank: false },
      { id: "fns-3", pageNumber: 3, title: "Cotton Paper Folio", isBlank: true },
    ],
  },
];

/**
 * 2. PRESERVED ARCHIVAL BOOKS (100% Intact & Recoverable)
 * The other five books preserved for future reintroduction.
 */
export const ARCHIVED_BOOKS = [
  {
    id: "slide-3-hemis",
    title: "Hemis Monastery",
    subtitle: "Monastic Ochre & Murals",
    image: "/editorial/dark-forest.jpg",
    coverColor: "#8f3d2a",
    edgeColor: "#592418",
    pages: [
      { id: "h1", pageNumber: 1, title: "Monastic Ochre Courtyard", image: "/editorial/dark-forest.jpg", isBlank: false },
      { id: "h2", pageNumber: 2, title: "Mural Portrait Observation", image: "/editorial/sketch-placeholder-1.png", isBlank: false },
      { id: "h3", pageNumber: 3, title: "Steaming Brass Samovar", image: "/editorial/sketch-tea-stall.png", isBlank: false },
      { id: "h4", pageNumber: 4, title: "Terra Cotta Herb Pots", image: "/editorial/sketch-window-plants.png", isBlank: false },
      { id: "h5", pageNumber: 5, title: "Khardung La Raven", image: "/editorial/sketch-utility-pole.png", isBlank: false },
      { id: "h6", pageNumber: 6, title: "Handmade Rag Folio", isBlank: true },
    ],
  },
  {
    id: "slide-4-nubra",
    title: "Nubra Valley",
    subtitle: "Himalayan Juniper & Dunes",
    image: "/editorial/artidote-editorial.jpg",
    coverColor: "#1e382b",
    edgeColor: "#102219",
    pages: [
      { id: "n1", pageNumber: 1, title: "Himalayan Juniper & Dunes", image: "/editorial/artidote-editorial.jpg", isBlank: false },
      { id: "n2", pageNumber: 2, title: "Shyok River Transit", image: "/editorial/eiger-path.jpg", isBlank: false },
      { id: "n3", pageNumber: 3, title: "Diskit Roadside Tea", image: "/editorial/sketch-tea-stall.png", isBlank: false },
      { id: "n4", pageNumber: 4, title: "Monastery Flora", image: "/editorial/sketch-window-plants.png", isBlank: false },
      { id: "n5", pageNumber: 5, title: "Resting Dog Study", image: "/editorial/sketch-sleeping-dog.png", isBlank: false },
      { id: "n6", pageNumber: 6, title: "Blank Archival Rag Folio", isBlank: true },
    ],
  },
  {
    id: "slide-6-zanskar",
    title: "Zanskar Gorge",
    subtitle: "Contour & River Study",
    image: "/editorial/contour-route.jpg",
    coverColor: "#2c3e50",
    edgeColor: "#1a252f",
    pages: [
      { id: "z1", pageNumber: 1, title: "Zanskar River Gorge", image: "/editorial/contour-route.jpg", isBlank: false },
      { id: "z2", pageNumber: 2, title: "Topographic Study", image: "/editorial/topographic-relief.jpg", isBlank: false },
      { id: "z3", pageNumber: 3, title: "High Trail Bench", image: "/editorial/sketch-park-bench.png", isBlank: false },
      { id: "z4", pageNumber: 4, title: "Archival Folio", isBlank: true },
    ],
  },
  {
    id: "slide-9-lamayuru",
    title: "Lamayuru Moonland",
    subtitle: "Sedimentary Formations",
    image: "/editorial/vintage-relief.jpg",
    coverColor: "#784212",
    edgeColor: "#4e2a0b",
    pages: [
      { id: "lm1", pageNumber: 1, title: "Moonland Sediments", image: "/editorial/vintage-relief.jpg", isBlank: false },
      { id: "lm2", pageNumber: 2, title: "Monastic Window Study", image: "/editorial/sketch-window-plants.png", isBlank: false },
      { id: "lm3", pageNumber: 3, title: "Handmade Rag Folio", isBlank: true },
    ],
  },
  {
    id: "slide-10-shey",
    title: "Shey Palace",
    subtitle: "Monastic Wall Terraces",
    image: "/editorial/traveler-trail.png",
    coverColor: "#4a235a",
    edgeColor: "#2d1537",
    pages: [
      { id: "s1", pageNumber: 1, title: "Shey Palace Ascent", image: "/editorial/traveler-trail.png", isBlank: false },
      { id: "s2", pageNumber: 2, title: "Sleeping Monastery Dog", image: "/editorial/sketch-sleeping-dog.png", isBlank: false },
      { id: "s3", pageNumber: 3, title: "Pure Field Folio", isBlank: true },
    ],
  },
];

export const ALL_TEN_BOOKS = [...VISIBLE_BOOKS, ...ARCHIVED_BOOKS];
export const DEFAULT_BOOKS = VISIBLE_BOOKS;

/**
 * SwiperCoverflowCarousel
 * Unified architecture combining:
 * 1. Swiper Coverflow carousel with responsive A4 dimensions
 * 2. PhysicalBookSpread WebGL Three.js interactive 3D reading engine
 * 3. Strict separation of tap and drag
 * 4. Continuous background blur and softening during reading
 * 5. Closing from front or back with 100% geometric restoration
 */
export function SwiperCoverflowCarousel({ slides = DEFAULT_BOOKS }) {
  const containerRef = useRef(null);
  const swiperRef = useRef(null);
  const swiperInstance = useRef(null);

  const [activeRealIndex, setActiveRealIndex] = useState(0);
  const [isReading, setIsReading] = useState(false);
  const [readingBook, setReadingBook] = useState(null);

  const stageSizeRef = useRef({ width: 0, height: 0 });
  const [stageWidthState, setStageWidthState] = useState(0);

  // Responsive dimensions calculated from actual desktop carousel stage size & viewport
  const [dimensions, setDimensions] = useState(() =>
    getResponsiveBookDimensions(
      typeof window !== "undefined" ? window.innerWidth : 1280,
      typeof window !== "undefined" ? window.innerHeight : 900,
      null
    )
  );

  // Measure actual carousel stage container via ResizeObserver on desktop + window resize
  useEffect(() => {
    const syncDimensions = (measuredStage) => {
      const w = typeof window !== "undefined" ? window.innerWidth : 1280;
      const h = typeof window !== "undefined" ? window.innerHeight : 900;
      if (measuredStage) {
        stageSizeRef.current = measuredStage;
        setStageWidthState((prev) => (prev !== measuredStage.width ? measuredStage.width : prev));
      }
      const dims = getResponsiveBookDimensions(w, h, stageSizeRef.current);
      setDimensions((prev) =>
        prev.closedWidth === dims.closedWidth &&
        prev.closedHeight === dims.closedHeight &&
        prev.isMobile === dims.isMobile
          ? prev
          : dims
      );
    };

    const el = containerRef.current;
    let observer = null;
    if (el && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const nextW = Math.round(entry.contentRect.width);
        const nextH = Math.round(entry.contentRect.height);
        if (nextW > 0 && nextH > 0) {
          syncDimensions({ width: nextW, height: nextH });
        }
      });
      observer.observe(el);
    }

    const onWindowResize = () => {
      const rect = el ? el.getBoundingClientRect() : null;
      const measured =
        rect && rect.width > 0 && rect.height > 0
          ? { width: Math.round(rect.width), height: Math.round(rect.height) }
          : stageSizeRef.current;
      syncDimensions(measured);
    };

    onWindowResize();
    window.addEventListener("resize", onWindowResize);

    return () => {
      window.removeEventListener("resize", onWindowResize);
      if (observer) observer.disconnect();
    };
  }, []);

  // Keep Swiper slide measurements & desktop coverflow positions synced when stage/book size changes
  useEffect(() => {
    const swiper = swiperInstance.current;
    if (!swiper || swiper.destroyed) return;
    requestAnimationFrame(() => {
      if (!swiper.destroyed) {
        swiper.update();
        swiper.updateSlidesOffset();
        swiper.updateProgress();
        swiper.setTranslate(swiper.translate);
      }
    });
  }, [dimensions.closedWidth, stageWidthState]);

  const openActiveBook = useCallback(() => {
    const swiper = swiperInstance.current;
    if (!swiper) return;
    const realIdx = swiper.realIndex;
    const book = slides[realIdx] || slides[0];
    setReadingBook(book);
    setIsReading(true);
  }, [slides]);

  // Swiper Coverflow initialization
  useEffect(() => {
    if (!swiperRef.current) return;

    // Keep 2 books on each side of the center focal book across desktop widths
    const balanceDesktopFiveSlideOrder = (s) => {
      if (typeof window === "undefined" || window.innerWidth < 1024 || s.destroyed || s.slides.length !== 5) return;
      let guard = 0;
      while (s.activeIndex !== 2 && guard < 4) {
        guard += 1;
        if (s.activeIndex < 2) {
          const last = s.slides[s.slides.length - 1];
          if (!last) break;
          s.slidesEl.prepend(last);
          s.recalcSlides();
          s.updateSlides();
          s.slideTo(s.activeIndex + 1, 0, false, true);
        } else {
          const first = s.slides[0];
          if (!first) break;
          s.slidesEl.append(first);
          s.recalcSlides();
          s.updateSlides();
          s.slideTo(s.activeIndex - 1, 0, false, true);
        }
      }
      s.updateSlidesOffset();
      s.updateProgress();
      s.setTranslate(s.translate);
    };

    // Smooth non-linear 3D geometry on desktop derived directly from actual scale,
    // rotation, book thickness, and CSS perspective(1200px) so all 5 books maintain
    // exact progressive hierarchy (100% -> 77.5% -> 54%) and uniform screen gaps.
    const refineDesktopCoverflowPositions = (s) => {
      if (typeof window === "undefined" || window.innerWidth < 1024 || s.destroyed) return;
      const { width: swiperWidth, slides: slideEls, slidesSizesGrid, translate } = s;
      if (!slideEls || !slideEls.length || !swiperWidth) return;

      const center = -translate + swiperWidth / 2;
      const baseSize = slidesSizesGrid[0] || slideEls[0]?.offsetWidth || 220;
      const { depthStep, rotateStep, quadA, quadB } = getDesktopCoverflowMetrics(
        baseSize,
        DESKTOP_BOOK_DEPTH_PX
      );

      for (let i = 0; i < slideEls.length; i += 1) {
        const slideEl = slideEls[i];
        const slideSize = slidesSizesGrid[i] || baseSize;
        const slideOffset = slideEl.swiperSlideOffset ?? 0;
        const centerOffset = (center - slideOffset - slideSize / 2) / slideSize;
        const d = Math.abs(centerOffset);
        const sign = centerOffset >= 0 ? 1 : -1;

        const desiredDist = quadA * d + quadB * d * d;
        let translateX = sign * (d * slideSize - desiredDist);
        let translateZ = -depthStep * d;
        let rotateY = rotateStep * centerOffset;
        const scale = getDesktopCoverflowScale(d);

        if (Math.abs(translateX) < 0.001) translateX = 0;
        if (Math.abs(translateZ) < 0.001) translateZ = 0;
        if (Math.abs(rotateY) < 0.001) rotateY = 0;

        slideEl.style.transform = `translate3d(${translateX.toFixed(2)}px,0px,${translateZ.toFixed(2)}px) rotateX(0deg) rotateY(${rotateY.toFixed(2)}deg) scale(${scale.toFixed(4)})`;
        slideEl.style.zIndex = String(-Math.round(d) + 1);
      }
    };

    const swiper = new Swiper(swiperRef.current, {
      effect: "coverflow",
      loop: true,
      grabCursor: true,
      centeredSlides: true,
      slidesPerView: "auto",
      slideToClickedSlide: true,
      preventClicks: false,
      preventClicksPropagation: false,

      // Slightly reduced spacing between cards via negative stretch
      coverflowEffect: {
        rotate: 50,
        stretch: -15,
        depth: 100,
        modifier: 1,
        slideShadows: false,
      },

      breakpoints: {
        320: {
          coverflowEffect: {
            rotate: 50,
            stretch: -10, // slightly tighter spacing on mobile
            depth: 100,
            modifier: 1,
            slideShadows: false,
          },
        },
        768: {
          coverflowEffect: {
            rotate: 50,
            stretch: -15,
            depth: 100,
            modifier: 1,
            slideShadows: false,
          },
        },
        1024: {
          coverflowEffect: {
            rotate: 24,
            stretch: -12,
            depth: 112,
            scale: 0.84,
            modifier: 1,
            slideShadows: false,
          },
        },
        1280: {
          coverflowEffect: {
            rotate: 24,
            stretch: -16,
            depth: 120,
            scale: 0.84,
            modifier: 1,
            slideShadows: false,
          },
        },
        1440: {
          coverflowEffect: {
            rotate: 24,
            stretch: -18,
            depth: 125,
            scale: 0.84,
            modifier: 1,
            slideShadows: false,
          },
        },
        1600: {
          coverflowEffect: {
            rotate: 24,
            stretch: -18,
            depth: 130,
            scale: 0.84,
            modifier: 1,
            slideShadows: false,
          },
        },
        1800: {
          coverflowEffect: {
            rotate: 24,
            stretch: -20,
            depth: 135,
            scale: 0.84,
            modifier: 1,
            slideShadows: false,
          },
        },
      },

      on: {
        afterInit(s) {
          balanceDesktopFiveSlideOrder(s);
          refineDesktopCoverflowPositions(s);
        },
        breakpoint(s) {
          requestAnimationFrame(() => {
            if (!s.animating) {
              balanceDesktopFiveSlideOrder(s);
              refineDesktopCoverflowPositions(s);
            }
          });
        },
        slideChange(s) {
          setActiveRealIndex(s.realIndex);
        },
        tap(s, e) {
          // Swiper native tap detection
          const clicked = s.clickedSlide;
          if (clicked && clicked.classList.contains("swiper-slide-active")) {
            openActiveBook();
          }
        },
      },
    });

    // Attach after Swiper initializes modules so this runs immediately after EffectCoverflow's setTranslate
    swiper.on("setTranslate", refineDesktopCoverflowPositions);
    refineDesktopCoverflowPositions(swiper);

    swiperInstance.current = swiper;

    return () => {
      swiper.destroy(true, true);
    };
  }, [openActiveBook]);

  // Lock carousel drag when reading an open book
  useEffect(() => {
    const swiper = swiperInstance.current;
    if (!swiper) return;

    if (isReading) {
      swiper.allowTouchMove = false;
    } else {
      swiper.allowTouchMove = true;
    }
  }, [isReading]);

  // Fallback direct click handler on active slide
  const handleSlideClick = (e, index) => {
    const slideEl = e.currentTarget;
    if (slideEl.classList.contains("swiper-slide-active") && !isReading) {
      openActiveBook();
    }
  };

  // Continuous background blur callback driven directly by gesture progress
  const handleProgressChange = useCallback((prog) => {
    const container = containerRef.current;
    if (!container) return;

    const clamped = Math.max(0, Math.min(1, prog));
    const blurPx = clamped * 14;
    const opacity = 1.0 - clamped * 0.65;
    container.style.setProperty("--reading-blur", `${blurPx.toFixed(1)}px`);
    container.style.setProperty("--reading-opacity", opacity.toFixed(2));
  }, []);

  // Book closing callback
  const handleClose = useCallback((direction) => {
    setIsReading(false);
    setReadingBook(null);

    const container = containerRef.current;
    if (container) {
      container.style.setProperty("--reading-blur", "0px");
      container.style.setProperty("--reading-opacity", "1");
    }
  }, []);

  return (
    <div
      ref={containerRef}
      className={`coverflow-carousel-container ${isReading ? "is-reading" : ""}`}
      style={{
        "--slide-width": `${dimensions.closedWidth}px`,
        "--slide-height": `${dimensions.closedHeight}px`,
      }}
      aria-label="Swiper Coverflow Carousel"
      onClick={(e) => {
        // Close book if clicking background outside reader during reading mode
        if (isReading && !e.target.closest(".reference-sketchbook-root")) {
          handleClose("backdrop");
        }
      }}
    >
      <div ref={swiperRef} className="swiper">
        <div className="swiper-wrapper">
          {slides.map((slide, index) => (
            <div
              key={slide.id}
              className="swiper-slide"
              role="group"
              aria-label={slide.title}
              onClick={(e) => handleSlideClick(e, index)}
            >
              <PhysicalBook3D
                book={slide}
                dimensions={dimensions}
                isActive={index === activeRealIndex}
                isReading={false}
              />
            </div>
          ))}
        </div>
      </div>

      {/* Authentic Reference 3D Sketchbook Reading Engine */}
      {isReading && readingBook && (
        <ReferenceSketchbookReader
          book={readingBook}
          dimensions={dimensions}
          onClose={handleClose}
          onProgressChange={handleProgressChange}
        />
      )}
    </div>
  );
}

export default SwiperCoverflowCarousel;
