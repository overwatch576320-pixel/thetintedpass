import { Activity, BookOpen, Layers, TrendingUp } from "lucide-react";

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
  // 1. 7-day enquiry trajectory (real D1 enquiry timestamps)
  const buckets = buildEnquiryBuckets(enquiries);
  const maxBucket = Math.max(2, ...buckets.map((b) => b.count));
  const chartW = 300;
  const chartH = 112;
  const padX = 16;
  const padTop = 16;
  const padBot = 22;
  const plotW = chartW - padX * 2;
  const plotH = chartH - padTop - padBot;

  const linePoints = buckets.map((b, idx) => {
    const x = padX + (idx / Math.max(1, buckets.length - 1)) * plotW;
    // Gentle minimal elevation floor so the beacon rests cleanly on base horizon when count = 0
    const normalized = b.count / maxBucket;
    const y = padTop + plotH - normalized * plotH;
    return { ...b, x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
  });

  const linePath = buildSmoothPath(linePoints);
  const areaPath = linePoints.length
    ? `${linePath} L ${linePoints[linePoints.length - 1].x} ${chartH - padBot} L ${linePoints[0].x} ${chartH - padBot} Z`
    : "";

  // Highlight active beacon on highest recent day or latest day
  const peakPoint = linePoints.reduce(
    (best, pt) => (pt.count >= best.count ? pt : best),
    linePoints[linePoints.length - 1]
  );

  // 2. Donut Telemetry — Enquiry Pipeline (or Asset Slot Readiness when enquiries = 0)
  const assetList = Object.values(content?.assets || {});
  const totalSlots = Math.max(1, assetList.length);
  const configuredSlots = assetList.filter((s) => Boolean(s?.src)).length;
  const missingSlots = Math.max(0, totalSlots - configuredSlots);

  const hasEnquiryActivity = (enquiriesSummary.total || 0) > 0;
  const ringSegments = hasEnquiryActivity
    ? [
        { label: "New Leads", value: enquiriesSummary.new || 0, color: "#E86838" },
        { label: "Contacted", value: enquiriesSummary.contacted || 0, color: "#3B82F6" },
        { label: "Resolved", value: enquiriesSummary.resolved || 0, color: "#10B981" },
      ]
    : [
        { label: "Assigned Slots", value: configuredSlots, color: "#3B82F6" },
        { label: "Placeholders", value: missingSlots, color: "#E86838" },
      ];

  const ringTotal = Math.max(
    1,
    ringSegments.reduce((acc, seg) => acc + seg.value, 0)
  );
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  let runningOffset = 0;

  const arcSlices = ringSegments
    .filter((s) => s.value > 0)
    .map((seg) => {
      const length = (seg.value / ringTotal) * circumference;
      const gap = ringSegments.filter((s) => s.value > 0).length > 1 ? 6 : 0;
      const slice = {
        ...seg,
        dashArray: `${Math.max(2, length - gap)} ${circumference}`,
        dashOffset: -runningOffset,
      };
      runningOffset += length;
      return slice;
    });

  const headlineMetric = hasEnquiryActivity
    ? `${enquiriesSummary.total}`
    : `${Math.round((configuredSlots / totalSlots) * 100)}%`;
  const headlineSub = hasEnquiryActivity ? "ENQUIRIES" : "SLOTS LIVE";

  // 3. Five-Book Collection & Studio Sections coverage bars
  const books = Array.isArray(sketchbook?.books) ? sketchbook.books : [];
  const totalBookPages = books.reduce((sum, b) => sum + (Array.isArray(b.pages) ? b.pages.length : 0), 0);
  const publishedBooks = books.filter((b) => b.published).length;

  const slotPct = Math.round((configuredSlots / totalSlots) * 100);
  const bookPct = books.length ? Math.round((publishedBooks / books.length) * 100) : 0;

  return (
    <section className="tp-telemetry-grid" aria-label="Studio Visual Telemetry">
      {/* Chart 1: Illuminated Area Curve + Coral Beacon */}
      <article className="tp-card tp-chart-card">
        <div className="tp-chart-header">
          <div>
            <div className="tp-studio-brand-eyebrow" style={{ color: "var(--studio-coral)" }}>
              01 // ENQUIRY PULSE
            </div>
            <h3 className="tp-card-title" style={{ fontSize: "21px" }}>
              7-Day Studio Activity
            </h3>
          </div>
          <span className="tp-pill coral">
            <TrendingUp size={11} />
            {enquiriesSummary.total || 0} Total
          </span>
        </div>

        <div className="tp-chart-svg-wrap">
          <svg
            viewBox={`0 0 ${chartW} ${chartH}`}
            className="tp-chart-svg"
            role="img"
            aria-label="7-day enquiry trajectory chart"
          >
            <defs>
              <linearGradient id="tpCoralAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#E86838" stopOpacity="0.34" />
                <stop offset="85%" stopColor="#E86838" stopOpacity="0.03" />
                <stop offset="100%" stopColor="#E86838" stopOpacity="0" />
              </linearGradient>
              <filter id="tpCoralGlow" x="-40%" y="-40%" width="180%" height="180%">
                <feGaussianBlur stdDeviation="3.5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Hairline Horizontal Gridlines */}
            {[0, 0.5, 1].map((ratio) => {
              const y = padTop + ratio * plotH;
              return (
                <line
                  key={ratio}
                  x1={padX}
                  y1={y}
                  x2={chartW - padX}
                  y2={y}
                  stroke="var(--studio-chart-grid, rgba(18, 19, 22, 0.08))"
                  strokeDasharray="2 3"
                  strokeWidth="1"
                />
              );
            })}

            {/* Area Fill + Smooth Terracotta Stroke */}
            {areaPath && <path d={areaPath} fill="url(#tpCoralAreaGrad)" />}
            {linePath && (
              <path
                d={linePath}
                fill="none"
                stroke="#E86838"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}

            {/* Day Labels */}
            {linePoints.map((pt) => (
              <text
                key={pt.key}
                x={pt.x}
                y={chartH - 5}
                textAnchor="middle"
                fontSize="9"
                fontFamily="var(--font-mono)"
                fill="var(--studio-ink-muted)"
              >
                {pt.label}
              </text>
            ))}

            {/* Glowing Focal Beacon */}
            {peakPoint && (
              <g filter="url(#tpCoralGlow)">
                <line
                  x1={peakPoint.x}
                  y1={padTop}
                  x2={peakPoint.x}
                  y2={chartH - padBot}
                  stroke="rgba(232, 104, 56, 0.35)"
                  strokeWidth="1"
                  strokeDasharray="2 2"
                />
                <circle cx={peakPoint.x} cy={peakPoint.y} r="7.5" fill="rgba(232, 104, 56, 0.24)" />
                <circle cx={peakPoint.x} cy={peakPoint.y} r="4" fill="#E86838" stroke="#FAF8F5" strokeWidth="1.6" />
              </g>
            )}
          </svg>
        </div>

        <div className="tp-dotted-row">
          <span className="tp-dotted-label">Recent 7d Window</span>
          <span className="tp-dotted-leader" aria-hidden="true" />
          <span className="tp-dotted-val">
            {buckets.reduce((sum, b) => sum + b.count, 0)} logged
          </span>
        </div>
      </article>

      {/* Chart 2: Dark Obsidian Frosted Radial Ring (Pipeline / Slot Readiness) */}
      <article className="tp-card tp-atelier-obsidian tp-chart-card">
        <div className="tp-chart-header">
          <div>
            <div className="tp-studio-brand-eyebrow" style={{ color: "var(--studio-ice)" }}>
              02 // RADIAL TELEMETRY
            </div>
            <h3 className="tp-card-title" style={{ fontSize: "21px", color: "#FAF8F5" }}>
              {hasEnquiryActivity ? "Enquiry Pipeline" : "Atelier Slot Matrix"}
            </h3>
          </div>
          <span className="tp-pill dark-glass">
            <Activity size={11} />
            Live D1
          </span>
        </div>

        <div className="tp-radial-layout">
          <div className="tp-radial-ring-box">
            <svg viewBox="0 0 120 120" className="tp-radial-svg" role="img" aria-label="Studio status ring">
              <defs>
                <filter id="tpRingGlow" x="-30%" y="-30%" width="160%" height="160%">
                  <feGaussianBlur stdDeviation="2.5" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>
              <circle
                cx="60"
                cy="60"
                r={radius}
                fill="none"
                stroke="rgba(255, 255, 255, 0.09)"
                strokeWidth="12"
              />
              <g transform="rotate(-90 60 60)" filter="url(#tpRingGlow)">
                {arcSlices.map((slice) => (
                  <circle
                    key={slice.label}
                    cx="60"
                    cy="60"
                    r={radius}
                    fill="none"
                    stroke={slice.color}
                    strokeWidth="12"
                    strokeLinecap="round"
                    strokeDasharray={slice.dashArray}
                    strokeDashoffset={slice.dashOffset}
                  />
                ))}
              </g>
            </svg>
            <div className="tp-radial-center">
              <span className="tp-radial-num">{headlineMetric}</span>
              <span className="tp-radial-sub">{headlineSub}</span>
            </div>
          </div>

          <div className="tp-radial-legend">
            {ringSegments.map((seg) => (
              <div key={seg.label} className="tp-dotted-row dark">
                <span style={{ display: "inline-flex", alignItems: "center", gap: "7px" }}>
                  <span
                    style={{
                      width: "8px",
                      height: "8px",
                      borderRadius: "50%",
                      background: seg.color,
                      boxShadow: `0 0 8px ${seg.color}`,
                      flexShrink: 0,
                    }}
                  />
                  <span className="tp-dotted-label dark">{seg.label}</span>
                </span>
                <span className="tp-dotted-leader dark" aria-hidden="true" />
                <span className="tp-dotted-val dark">{seg.value}</span>
              </div>
            ))}
          </div>
        </div>
      </article>

      {/* Chart 3: Thermal Progress Bars & Five-Book Composition (Spans Full Width) */}
      <article className="tp-card tp-chart-card tp-telemetry-span-full">
        <div className="tp-chart-header" style={{ marginBottom: "10px" }}>
          <div>
            <div className="tp-studio-brand-eyebrow">
              03 // EDITORIAL ARCHITECTURE
            </div>
            <h3 className="tp-card-title" style={{ fontSize: "21px" }}>
              Asset Coverage &amp; Five-Book Editions
            </h3>
          </div>
          <span className="tp-pill neutral">
            <Layers size={11} />
            {assetList.length} Visual Slots · {totalBookPages} Folios
          </span>
        </div>

        <div className="tp-bars-grid">
          {/* Media Slots Thermal Meter */}
          <div className="tp-meter-block">
            <div className="tp-meter-head">
              <span className="tp-meter-title">Website Visual Slots Assigned</span>
              <span className="tp-meter-pct" style={{ color: "var(--studio-coral)" }}>
                {slotPct}% <small>({configuredSlots}/{totalSlots})</small>
              </span>
            </div>
            <div className="tp-bar-track">
              <div className="tp-bar-fill-coral" style={{ width: `${Math.max(4, slotPct)}%` }} />
            </div>
          </div>

          {/* Sketchbook Collection Visibility Meter */}
          <div className="tp-meter-block">
            <div className="tp-meter-head">
              <span className="tp-meter-title">Five-Book Volumes Published</span>
              <span className="tp-meter-pct" style={{ color: "var(--studio-cobalt)" }}>
                {bookPct}% <small>({publishedBooks}/{books.length || 5} · {totalBookPages} folios)</small>
              </span>
            </div>
            <div className="tp-bar-track">
              <div className="tp-bar-fill-cobalt" style={{ width: `${Math.max(4, bookPct)}%` }} />
            </div>
          </div>
        </div>

        {/* Mini Per-Book Pill Matrix */}
        {books.length > 0 && (
          <div className="tp-book-matrix">
            {books.map((book, idx) => (
              <div key={book.id} className="tp-book-matrix-cell">
                <div className="tp-book-matrix-top">
                  <span className="tp-field-hint">VOL 0{idx + 1}</span>
                  <span
                    className={`tp-dot-indicator ${book.published ? "live" : "draft"}`}
                    title={book.published ? "Published" : "Hidden"}
                  />
                </div>
                <div className="tp-book-matrix-name">{book.title}</div>
                <div className="tp-field-hint">
                  <BookOpen size={10} style={{ verticalAlign: "-1px", marginRight: "4px" }} />
                  {Array.isArray(book.pages) ? book.pages.length : 0} pages
                </div>
              </div>
            ))}
          </div>
        )}
      </article>
    </section>
  );
}
