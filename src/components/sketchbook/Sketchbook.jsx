import { useMemo } from "react";
import { SwiperCoverflowCarousel } from "./SwiperCoverflowCarousel";
import { adaptPublishedSketchbookToSlides } from "../../lib/sketchbookAdapter";
import "./sketchbook.css";

/**
 * THE TINTED PASS — Homepage Carousel Stage
 * Feeds published five-book Sketchbook data through the `adaptPublishedSketchbookToSlides`
 * adapter into the existing 3D `SwiperCoverflowCarousel`, preserving exact geometry,
 * transforms, animations, and interactions without modifying 3D renderer internals.
 */
export default function Sketchbook({
  bookSettings = {},
  pages = [],
  allowUnpublished = false,
}) {
  const adapted = useMemo(
    () => adaptPublishedSketchbookToSlides(bookSettings, { allowUnpublished }),
    [bookSettings, allowUnpublished]
  );

  if (!adapted.slides || adapted.slides.length === 0) {
    return (
      <div
        className="tinted-sketchbook-root"
        aria-label="Interactive 3D Carousel Stage"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          minHeight: "260px",
          color: "#64748b",
          fontSize: "13px",
          fontStyle: "italic",
        }}
      >
        All sketchbook volumes are currently tucked away in the studio draft.
      </div>
    );
  }

  return (
    <div
      className="tinted-sketchbook-root"
      aria-label="Interactive 3D Carousel Stage"
    >
      <SwiperCoverflowCarousel
        key={adapted.isBaselineDefault ? "baseline-five-books" : adapted.signature}
        slides={adapted.slides}
      />
    </div>
  );
}
