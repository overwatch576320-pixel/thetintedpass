import { Globe, RefreshCw, Share2, Smartphone, TrendingUp } from "lucide-react";

function buildSmoothCurve(points) {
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

function countryBadge(code) {
  if (!code || code === "Unknown") return "GL";
  return String(code).slice(0, 2).toUpperCase();
}

export default function AudienceAnalyticsPanel({
  analytics,
  loading = false,
  error = null,
  selectedDays = 30,
  onChangeDays,
  onRefresh,
  backendStatus,
}) {
  const data = analytics || {};
  const summary = data.summary || {
    totalViews: 0,
    uniqueVisitors: 0,
    viewsToday: 0,
    uniqueToday: 0,
    enquiriesInPeriod: 0,
    conversionRatePct: 0,
  };
  const dailySeries = Array.isArray(data.dailySeries) ? data.dailySeries : [];
  const topCountries = Array.isArray(data.topCountries) ? data.topCountries : [];
  const topCities = Array.isArray(data.topCities) ? data.topCities : [];
  const topPages = Array.isArray(data.topPages) ? data.topPages : [];
  const topReferrers = Array.isArray(data.topReferrers) ? data.topReferrers : [];
  const deviceSplit = Array.isArray(data.deviceSplit) ? data.deviceSplit : [];
  const expeditionDemand = Array.isArray(data.expeditionDemand) ? data.expeditionDemand : [];

  // Line chart geometry (1.6px stroke, 7% area tint, no gridlines, accent latest value)
  const chartSeries = dailySeries.slice(-Math.min(dailySeries.length, 30));
  const maxViews = Math.max(2, ...chartSeries.map((d) => d.views || 0));
  const chartW = 360;
  const chartH = 112;
  const padX = 12;
  const padTop = 14;
  const padBot = 22;
  const plotW = chartW - padX * 2;
  const plotH = chartH - padTop - padBot;

  const linePoints = chartSeries.map((pt, idx) => {
    const x = padX + (idx / Math.max(1, chartSeries.length - 1)) * plotW;
    const y = padTop + plotH - ((pt.views || 0) / maxViews) * plotH;
    return { ...pt, x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
  });
  const linePath = buildSmoothCurve(linePoints);
  const areaPath = linePoints.length
    ? `${linePath} L ${linePoints[linePoints.length - 1].x} ${chartH - padBot} L ${linePoints[0].x} ${chartH - padBot} Z`
    : "";
  const latestPoint = linePoints[linePoints.length - 1] || null;
  const peakPoint =
    linePoints.reduce((best, pt) => ((pt.views || 0) >= (best?.views || 0) ? pt : best), linePoints[0]) ||
    null;

  // Device Tick-Mark Circular Dial (primary share highlighted with accent tip)
  const mobileViews = deviceSplit.find((d) => d.device === "mobile")?.views || 0;
  const totalDeviceViews = deviceSplit.reduce((acc, item) => acc + (item.views || 0), 0);
  const mobilePct = totalDeviceViews > 0 ? Math.round((mobileViews / totalDeviceViews) * 100) : 0;
  const totalTicks = 36;
  const activeTicks = Math.round((mobilePct / 100) * totalTicks);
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
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      {/* Period Controls Bar */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "10px",
          flexWrap: "wrap",
        }}
      >
        <div className="tp-subtabs" role="tablist" aria-label="Analytics time range">
          {[
            { id: 7, label: "7 Days" },
            { id: 30, label: "30 Days" },
            { id: 90, label: "90 Days" },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selectedDays === tab.id}
              className={`tp-subtab-btn ${selectedDays === tab.id ? "active" : ""}`}
              onClick={() => onChangeDays?.(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="tp-btn"
          disabled={loading}
          onClick={() => onRefresh?.(selectedDays)}
        >
          <RefreshCw size={14} strokeWidth={1.5} className={loading ? "spin" : ""} />
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {error && (
        <section className="tp-notice-banner error" role="alert">
          {error}
        </section>
      )}

      {/* Bento KPI Row: 1 Solid Standout Tile + 3 White Tiles */}
      <section className="tp-bento-grid" aria-label="Visitor key metrics">
        <article className="tp-card tp-card-solid tp-bento-tile tp-bento-span-1">
          <div className="tp-bento-head">
            <span className="tp-bento-label">Total visits ({selectedDays}d)</span>
            <span className="tp-pill dark-glass">
              {backendStatus?.backendConnected ? "Live" : "Offline"}
            </span>
          </div>
          <div className="tp-bento-value-row">
            <span className="tp-bento-num">{summary.totalViews}</span>
            <span className="tp-bento-unit">views</span>
          </div>
          <span className="tp-bento-detail" style={{ color: "var(--studio-solid-muted)" }}>
            {summary.viewsToday} today
          </span>
        </article>

        <article className="tp-card tp-bento-tile tp-bento-span-1">
          <div className="tp-bento-head">
            <span className="tp-bento-label">Unique visitors</span>
          </div>
          <div className="tp-bento-value-row">
            <span className="tp-bento-num">{summary.uniqueVisitors}</span>
            <span className="tp-bento-unit">people</span>
          </div>
          <span className="tp-bento-detail">{summary.uniqueToday} today</span>
        </article>

        <article className="tp-card tp-bento-tile tp-bento-span-1">
          <div className="tp-bento-head">
            <span className="tp-bento-label">Enquiries ({selectedDays}d)</span>
          </div>
          <div className="tp-bento-value-row">
            <span className="tp-bento-num">{summary.enquiriesInPeriod}</span>
            <span className="tp-bento-unit">leads</span>
          </div>
          <span className="tp-bento-detail">From contact page</span>
        </article>

        <article className="tp-card tp-bento-tile tp-bento-span-1">
          <div className="tp-bento-head">
            <span className="tp-bento-label">Conversion</span>
            <span className="tp-status-dot" aria-hidden="true" />
          </div>
          <div className="tp-bento-value-row">
            <span className="tp-bento-num">{summary.conversionRatePct}</span>
            <span className="tp-bento-unit">%</span>
          </div>
          <span className="tp-bento-detail">Enquiries per visitor</span>
        </article>
      </section>

      {/* Main Charts: Line Chart + Device Dial */}
      <div className="tp-bento-grid tp-telemetry-grid">
        <article className="tp-card tp-chart-card tp-bento-span-2">
          <div className="tp-bento-head">
            <span className="tp-bento-label">Daily page views</span>
            <span className="tp-pill neutral">
              <TrendingUp size={12} strokeWidth={1.5} />
              {peakPoint ? `Peak ${peakPoint.views}` : "No data"}
            </span>
          </div>

          <div className="tp-chart-svg-wrap">
            <svg
              viewBox={`0 0 ${chartW} ${chartH}`}
              className="tp-chart-svg"
              role="img"
              aria-label={`Daily page views chart showing ${summary.totalViews} views`}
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

              {linePoints.length > 1 && (
                <>
                  <text
                    x={padX}
                    y={chartH - 5}
                    fontSize="10"
                    fontFamily="var(--font-sans)"
                    fill="var(--studio-ink-secondary)"
                  >
                    {linePoints[0].date.slice(5)}
                  </text>
                  <text
                    x={chartW - padX}
                    y={chartH - 5}
                    textAnchor="end"
                    fontSize="10"
                    fontFamily="var(--font-sans)"
                    fill="var(--studio-ink-secondary)"
                  >
                    {linePoints[linePoints.length - 1].date.slice(5)}
                  </text>
                </>
              )}
            </svg>
          </div>

          <div className="tp-bento-detail">
            {peakPoint
              ? `Highest day recorded ${peakPoint.views} views on ${peakPoint.date.slice(5)}`
              : "Traffic data appears automatically as visitors open your pages."}
          </div>
        </article>

        {/* Visitor Device Split */}
        <article className="tp-card tp-chart-card tp-bento-span-2">
          <div className="tp-bento-head">
            <span className="tp-bento-label">Mobile share</span>
            <span className="tp-pill neutral">
              <Smartphone size={12} strokeWidth={1.5} />
              {summary.uniqueVisitors} unique
            </span>
          </div>

          <div className="tp-radial-layout">
            <div className="tp-radial-ring-box">
              <svg
                viewBox="0 0 120 120"
                className="tp-radial-svg"
                role="img"
                aria-label={`${mobilePct} percent mobile visitors`}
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
                  <span className="tp-radial-num">{mobilePct}</span>
                  <span className="tp-bento-unit" style={{ fontSize: "11px", marginTop: "2px" }}>
                    %
                  </span>
                </div>
                <span className="tp-radial-sub">mobile</span>
              </div>
            </div>

            <div className="tp-radial-legend">
              {(deviceSplit.length > 0
                ? deviceSplit
                : [
                    { device: "mobile", label: "Mobile", views: 0, sharePct: 0 },
                    { device: "desktop", label: "Desktop", views: 0, sharePct: 0 },
                  ]
              ).map((item) => (
                <div key={item.device} className="tp-dotted-row">
                  <span className="tp-dotted-label">{item.label}</span>
                  <span className="tp-dotted-val">
                    {item.views} ({item.sharePct}%)
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="tp-bento-detail">Device types across all tracked visits</div>
        </article>
      </div>

      {/* Countries + Pages */}
      <div className="tp-grid-2">
        <section className="tp-card" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
          <div className="tp-bento-head">
            <div>
              <h3 className="tp-card-title">Visitors by country</h3>
              <p className="tp-card-desc">Detected automatically by Cloudflare</p>
            </div>
            <Globe size={18} strokeWidth={1.5} color="var(--studio-ink-secondary)" />
          </div>

          {topCountries.length === 0 ? (
            <p className="tp-card-desc">No visitor countries recorded in this period yet.</p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              {topCountries.map((row, idx) => (
                <div key={row.country} style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                  <div className="tp-dotted-row">
                    <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                      <span className="tp-pill neutral" style={{ fontSize: "11px" }}>
                        {countryBadge(row.country)}
                      </span>
                      <span style={{ fontWeight: 500, color: "var(--studio-ink)" }}>{row.name}</span>
                    </span>
                    <span className="tp-dotted-val">
                      {row.views} · {row.sharePct}%
                    </span>
                  </div>
                  <div className="tp-bar-track">
                    <div
                      className={idx === 0 ? "tp-bar-fill-accent" : "tp-bar-fill-ink"}
                      style={{ width: `${Math.max(4, row.sharePct)}%` }}
                    />
                  </div>
                </div>
              ))}

              {topCities.length > 0 && (
                <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", paddingTop: "4px" }}>
                  {topCities.map((c) => (
                    <span key={`${c.city}-${c.country}`} className="tp-pill neutral">
                      {c.city}, {c.country} ({c.views})
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        <section className="tp-card" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
          <div className="tp-bento-head">
            <div>
              <h3 className="tp-card-title">Most visited pages</h3>
              <p className="tp-card-desc">Top routes and referral sources</p>
            </div>
          </div>

          {topPages.length === 0 ? (
            <p className="tp-card-desc">No page views recorded in this period yet.</p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              {topPages.map((pg, idx) => (
                <div key={pg.path} style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                  <div className="tp-dotted-row">
                    <span style={{ fontWeight: 500, color: "var(--studio-ink)" }}>{pg.label}</span>
                    <span className="tp-dotted-val">
                      {pg.views} ({pg.sharePct}%)
                    </span>
                  </div>
                  <div className="tp-bar-track">
                    <div
                      className={idx === 0 ? "tp-bar-fill-accent" : "tp-bar-fill-ink"}
                      style={{ width: `${Math.max(4, pg.sharePct)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}

          {topReferrers.length > 0 && (
            <div style={{ borderTop: "1px solid var(--studio-hairline)", paddingTop: "14px" }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                  fontSize: "12.5px",
                  color: "var(--studio-ink-secondary)",
                  marginBottom: "8px",
                }}
              >
                <Share2 size={13} strokeWidth={1.5} />
                <span>Traffic sources</span>
              </div>
              <div className="tp-list-stack">
                {topReferrers.map((ref) => (
                  <div key={ref.source} className="tp-list-row" style={{ padding: "8px 0" }}>
                    <span style={{ fontSize: "13.5px", color: "var(--studio-ink)" }}>{ref.label}</span>
                    <span className="tp-dotted-val">
                      {ref.views} ({ref.sharePct}%)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Expedition Demand */}
      <section className="tp-card">
        <div className="tp-card-header" style={{ marginBottom: "12px" }}>
          <div>
            <h3 className="tp-card-title">Most requested journeys</h3>
            <p className="tp-card-desc">Enquiry counts grouped by itinerary</p>
          </div>
        </div>

        {expeditionDemand.length === 0 ? (
          <p className="tp-card-desc">No journey-specific enquiries submitted yet.</p>
        ) : (
          <div className="tp-quick-grid">
            {expeditionDemand.map((item, idx) => (
              <div key={item.expedition} className="tp-meter-block">
                <div className="tp-meter-head">
                  <span className="tp-meter-title">{item.expedition}</span>
                  <span className={`tp-pill ${idx === 0 ? "coral" : "neutral"}`}>
                    {item.count} leads
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
