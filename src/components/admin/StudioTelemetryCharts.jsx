function toLocalDayKey(dateInput) {
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function buildEnquiryBuckets(enquiries = []) {
  const days = [];
  const now = new Date();
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - i);
    const key = toLocalDayKey(d);
    const label = d.toLocaleDateString(undefined, { weekday: "short" }).slice(0, 2);
    days.push({ key, label, count: 0 });
  }

  for (const item of enquiries) {
    if (!item?.createdAt) continue;
    const key = toLocalDayKey(item.createdAt);
    const match = days.find((d) => d.key === key);
    if (match) match.count += 1;
  }
  return days;
}

function buildSmoothPath(points) {
  if (!points.length) return "";
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const midX = (p0.x + p1.x) / 2;
    d += ` C ${midX} ${p0.y}, ${midX} ${p1.y}, ${p1.x} ${p1.y}`;
  }
  return d;
}

export default function StudioTelemetryCharts({
  enquiries = [],
  enquiriesSummary = { total: 0, new: 0, contacted: 0, resolved: 0 },
  content = {},
  sketchbook = null,
}) {
  // 1. 7-day enquiry trajectory (1.6px monochrome line, 7% area tint, accent latest dot, no gridlines)
  const buckets = buildEnquiryBuckets(enquiries);
  const maxBucket = Math.max(2, ...buckets.map((b) => b.count));
  const chartW = 300;
  const chartH = 84;
  const padX = 14;
  const padTop = 12;
  const padBot = 20;
  const plotW = chartW - padX * 2;
  const plotH = chartH - padTop - padBot;

  const linePoints = buckets.map((b, idx) => {
    const x = padX + (idx / Math.max(1, buckets.length - 1)) * plotW;
    const normalized = b.count / maxBucket;
    const y = padTop + plotH - normalized * plotH;
    return { ...b, x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
  });

  const linePath = buildSmoothPath(linePoints);
  const areaPath = linePoints.length
    ? `${linePath} L ${linePoints[linePoints.length - 1].x} ${chartH - padBot} L ${linePoints[0].x} ${chartH - padBot} Z`
    : "";

  const latestPoint = linePoints[linePoints.length - 1] || null;
  const weekTotal = buckets.reduce((sum, b) => sum + b.count, 0);

  // 2. Tick-mark dial for Website Media Slots & Five-Book Collection
  const assetList = Object.values(content?.assets || {});
  const totalSlots = Math.max(1, assetList.length);
  const configuredSlots = assetList.filter((s) => Boolean(s?.src)).length;
  const slotPct = Math.round((configuredSlots / totalSlots) * 100);

  const books = Array.isArray(sketchbook?.books) ? sketchbook.books : [];
  const totalBookPages = books.reduce(
    (sum, b) => sum + (Array.isArray(b.pages) ? b.pages.length : 0),
    0
  );
  const publishedBooks = books.filter((b) => b.published).length;

  const totalTicks = 36;
  const activeTicks = Math.round((slotPct / 100) * totalTicks);
  const dialTicks = Array.from({ length: totalTicks }, (_, idx) => {
    const angleDeg = -90 + (idx / totalTicks) * 360;
    const rad = (angleDeg * Math.PI) / 180;
    const rInner = 40;
    const rOuter = 49;
    return {
      idx,
      x1: Number((60 + Math.cos(rad) * rInner).toFixed(2)),
      y1: Number((60 + Math.sin(rad) * rInner).toFixed(2)),
      x2: Number((60 + Math.cos(rad) * rOuter).toFixed(2)),
      y2: Number((60 + Math.sin(rad) * rOuter).toFixed(2)),
      filled: idx < activeTicks,
      isTip: activeTicks > 0 && idx === activeTicks - 1,
    };
  });

  return (
    <section className="tp-bento-grid tp-telemetry-grid" aria-label="Studio insights">
      {/* Tile 1: 7-day Enquiry Line Chart */}
      <article className="tp-card tp-chart-card tp-bento-span-2">
        <div className="tp-bento-head">
          <span className="tp-bento-label">Enquiries this week</span>
          <span className="tp-pill neutral">{enquiriesSummary.total || 0} total</span>
        </div>

        <div className="tp-bento-value-row">
          <span className="tp-bento-num">{weekTotal}</span>
          <span className="tp-bento-unit">7d</span>
        </div>

        <div className="tp-chart-svg-wrap">
          <svg
            viewBox={`0 0 ${chartW} ${chartH}`}
            className="tp-chart-svg"
            role="img"
            aria-label={`7-day enquiry trend showing ${weekTotal} enquiries`}
          >
            {areaPath && <path d={areaPath} fill="var(--studio-chart-area)" />}
            {linePath && (
              <path
                d={linePath}
                fill="none"
                stroke="var(--studio-chart-line)"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}

            {linePoints.map((pt) => (
              <text
                key={pt.key}
                x={pt.x}
                y={chartH - 4}
                textAnchor="middle"
                fontSize="9.5"
                fontFamily="var(--font-sans)"
                fill="var(--studio-ink-secondary)"
              >
                {pt.label}
              </text>
            ))}

            {latestPoint && (
              <g>
                <circle
                  cx={latestPoint.x}
                  cy={latestPoint.y}
                  r="8"
                  fill="var(--studio-accent-halo)"
                  className="tp-chart-beacon-halo"
                />
                <circle
                  cx={latestPoint.x}
                  cy={latestPoint.y}
                  r="4"
                  fill="var(--studio-accent)"
                  stroke="var(--studio-surface)"
                  strokeWidth="1.5"
                />
              </g>
            )}
          </svg>
        </div>

        <div className="tp-bento-detail">
          {enquiriesSummary.new > 0
            ? `${enquiriesSummary.new} awaiting reply · ${enquiriesSummary.resolved} resolved`
            : "All incoming enquiries are up to date"}
        </div>
      </article>

      {/* Tile 2: Tick-Mark Dial (Visual Slots & 5-Book Coverage) */}
      <article className="tp-card tp-chart-card tp-bento-span-2">
        <div className="tp-bento-head">
          <span className="tp-bento-label">Media &amp; sketchbook readiness</span>
          <span className="tp-pill neutral">
            {publishedBooks}/{books.length || 5} books live
          </span>
        </div>

        <div className="tp-radial-layout">
          <div className="tp-radial-ring-box">
            <svg
              viewBox="0 0 120 120"
              className="tp-radial-svg"
              role="img"
              aria-label={`${slotPct} percent of website image slots assigned`}
            >
              {dialTicks.map((tick) => (
                <line
                  key={tick.idx}
                  x1={tick.x1}
                  y1={tick.y1}
                  x2={tick.x2}
                  y2={tick.y2}
                  stroke={
                    tick.isTip
                      ? "var(--studio-accent)"
                      : tick.filled
                      ? "var(--studio-ink)"
                      : "var(--studio-hairline)"
                  }
                  strokeWidth={tick.isTip ? "2.4" : "1.8"}
                  strokeLinecap="round"
                />
              ))}
            </svg>
            <div className="tp-radial-center">
              <div className="tp-bento-value-row">
                <span className="tp-radial-num">{slotPct}</span>
                <span className="tp-bento-unit" style={{ fontSize: "11px", marginTop: "2px" }}>
                  %
                </span>
              </div>
              <span className="tp-radial-sub">slots</span>
            </div>
          </div>

          <div className="tp-radial-legend">
            <div className="tp-dotted-row">
              <span className="tp-dotted-label">Image slots</span>
              <span className="tp-dotted-val">
                {configuredSlots}/{totalSlots}
              </span>
            </div>
            <div className="tp-dotted-row">
              <span className="tp-dotted-label">Sketchbooks</span>
              <span className="tp-dotted-val">
                {publishedBooks}/{books.length || 5} visible
              </span>
            </div>
            <div className="tp-dotted-row">
              <span className="tp-dotted-label">Total folios</span>
              <span className="tp-dotted-val">{totalBookPages}</span>
            </div>

            {books.length > 0 && (
              <div style={{ display: "flex", gap: "6px", alignItems: "center", paddingTop: "2px" }}>
                {books.map((book, idx) => (
                  <span
                    key={book.id}
                    title={`Vol 0${idx + 1}: ${book.title} (${book.published ? "Visible" : "Hidden"})`}
                    style={{
                      flex: 1,
                      height: "6px",
                      borderRadius: "999px",
                      background: book.published ? "var(--studio-ink)" : "var(--studio-hairline)",
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="tp-bento-detail">
          {configuredSlots} of {totalSlots} page image slots assigned across {books.length || 5} books
        </div>
      </article>
    </section>
  );
}
