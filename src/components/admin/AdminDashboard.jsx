import {
  ArrowUpRight,
  BookOpen,
  Compass,
  Globe,
  Image as ImageIcon,
  Inbox,
  Map as MapIcon,
  Phone,
  RefreshCw,
  Settings,
  Sparkles,
  UploadCloud,
} from "lucide-react";
import StudioTelemetryCharts from "./StudioTelemetryCharts";

function formatDisplayDate(iso) {
  if (!iso) return "Not yet recorded";
  try {
    return new Date(iso).toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}

function getInitials(name = "") {
  return (
    String(name)
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || "")
      .join("") || "?"
  );
}

export default function AdminDashboard({
  admin,
  content,
  sketchbook,
  analytics,
  enquiries,
  enquiriesSummary = { total: 0, new: 0, contacted: 0, resolved: 0 },
  backendStatus,
  draftMeta,
  publishedMeta,
  mediaSummary = { totalCount: 0, activeCount: 0, archivedCount: 0, referencedCount: 0 },
  hasUnsavedChanges,
  hasUnpublishedChanges,
  legacyImport,
  isImportingLegacy,
  onImportLegacyDraft,
  onDismissLegacyImport,
  onNavigate,
  onOpenPreview,
  onRefreshBackend,
}) {
  const assetList = Object.values(content?.assets || {});
  const configuredAssets = assetList.filter((slot) => Boolean(slot?.src)).length;
  const recentEnquiries = (enquiries || []).slice(0, 4);

  const quickSections = [
    {
      id: "content:home",
      title: "Homepage",
      hint: "Hero heading & backdrop",
      icon: Globe,
    },
    {
      id: "content:philosophy",
      title: "Philosophy",
      hint: "Manifesto & studio visuals",
      icon: Sparkles,
    },
    {
      id: "content:journeys",
      title: "Journeys",
      hint: "Four curated itineraries",
      icon: Compass,
    },
    {
      id: "content:explore",
      title: "Explore Ladakh",
      hint: "Map stations & notes",
      icon: MapIcon,
    },
    {
      id: "content:contact",
      title: "Contact",
      hint: "Address & dispatch copy",
      icon: Phone,
    },
    {
      id: "sketchbook",
      title: "Sketchbook",
      hint: "Five hardcover books",
      icon: BookOpen,
    },
    {
      id: "media",
      title: "Media Library",
      hint: "Upload & assign photos",
      icon: ImageIcon,
    },
    {
      id: "settings",
      title: "Settings",
      hint: "Phone, email & 2FA",
      icon: Settings,
    },
  ];

  const publishedVersion = publishedMeta?.exists
    ? publishedMeta.version
    : backendStatus.publishedVersion;
  const lastPublishedAt = publishedMeta?.publishedAt || backendStatus.lastPublishedAt;

  const totalVisits = analytics?.summary?.totalViews ?? 0;
  const viewsToday = analytics?.summary?.viewsToday ?? 0;
  const conversionPct = analytics?.summary?.conversionRatePct ?? 0;
  const topCountryName = analytics?.topCountries?.[0]?.name || "No visits yet";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      {/* Primary Bento Grid: 1 Solid Standout Card + 4 Headline Tiles */}
      <section className="tp-bento-grid" aria-label="Studio status summary">
        {/* ONE Solid Black Standout Tile (Inverts to off-white in dark mode) */}
        <article className="tp-card tp-card-solid tp-bento-tile tp-bento-span-2">
          <div className="tp-bento-head">
            <span className="tp-bento-label">
              Live website · {backendStatus.backendConnected ? "Connected" : "Offline"}
            </span>
            <span className="tp-pill dark-glass">
              {hasUnsavedChanges
                ? "Unsaved edits"
                : hasUnpublishedChanges
                ? "Draft ready"
                : "Up to date"}
            </span>
          </div>

          <div className="tp-bento-value-row">
            <span className="tp-bento-num">
              {publishedVersion ? `v${publishedVersion}` : "Ready"}
            </span>
            <span className="tp-bento-unit">live</span>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "10px",
              flexWrap: "wrap",
            }}
          >
            <span className="tp-bento-detail" style={{ color: "var(--studio-solid-muted)" }}>
              {lastPublishedAt
                ? `Published ${formatDisplayDate(lastPublishedAt)}`
                : `Signed in as ${admin?.name || admin?.email || "Admin"}`}
            </span>
            <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
              <button
                type="button"
                className="tp-btn tp-btn-glass-dark"
                style={{ minHeight: "38px", padding: "0 14px", fontSize: "13px" }}
                onClick={onRefreshBackend}
              >
                <RefreshCw size={14} strokeWidth={1.5} />
                Refresh
              </button>
              <button
                type="button"
                className="tp-btn tp-btn-glass-dark"
                style={{ minHeight: "38px", padding: "0 14px", fontSize: "13px" }}
                onClick={onOpenPreview}
              >
                Preview
                <ArrowUpRight size={14} strokeWidth={1.5} />
              </button>
            </div>
          </div>
        </article>

        {/* Tile 1: Website Visits (Tappable -> Audience) */}
        <button
          type="button"
          className="tp-card tp-bento-tile tp-bento-tappable tp-bento-span-1"
          style={{ textAlign: "left" }}
          onClick={() => onNavigate("audience")}
        >
          <div className="tp-bento-head">
            <span className="tp-bento-label">Visits (30d)</span>
            <span className="tp-bento-arrow" aria-hidden="true">
              <ArrowUpRight size={14} strokeWidth={1.5} />
            </span>
          </div>

          <div className="tp-bento-value-row">
            <span className="tp-bento-num">{totalVisits}</span>
            <span className="tp-bento-unit">views</span>
          </div>

          <span className="tp-bento-detail">
            {viewsToday} today · {topCountryName}
          </span>
        </button>

        {/* Tile 2: New Enquiries (Tappable -> Enquiries) */}
        <button
          type="button"
          className="tp-card tp-bento-tile tp-bento-tappable tp-bento-span-1"
          style={{ textAlign: "left" }}
          onClick={() => onNavigate("enquiries")}
        >
          <div className="tp-bento-head">
            <span className="tp-bento-label">
              Enquiries
              {enquiriesSummary.new > 0 && (
                <span
                  className="tp-status-dot"
                  style={{ marginLeft: "6px", verticalAlign: "middle" }}
                  aria-label="New leads"
                />
              )}
            </span>
            <span className="tp-bento-arrow" aria-hidden="true">
              <ArrowUpRight size={14} strokeWidth={1.5} />
            </span>
          </div>

          <div className="tp-bento-value-row">
            <span className="tp-bento-num">
              {enquiriesSummary.new > 0 ? enquiriesSummary.new : enquiriesSummary.total}
            </span>
            <span className="tp-bento-unit">
              {enquiriesSummary.new > 0 ? "new" : "total"}
            </span>
          </div>

          <span className="tp-bento-detail">
            {conversionPct}% visitor conversion
          </span>
        </button>
      </section>

      {/* Non-destructive Legacy localStorage Import Card */}
      {legacyImport?.hasImportableChanges && (
        <section className="tp-card" style={{ background: "var(--studio-amber-bg)" }}>
          <div className="tp-card-header" style={{ marginBottom: "10px" }}>
            <div>
              <h3 className="tp-card-title">Import previous local edits?</h3>
              <p className="tp-card-desc">
                Your browser has older edits stored in <code>localStorage</code> that differ from the
                current D1 draft. Importing saves them only into D1 Draft—your live site stays unchanged.
              </p>
            </div>
          </div>

          <div
            style={{
              background: "var(--studio-surface)",
              borderRadius: "16px",
              padding: "12px 14px",
              fontSize: "13px",
              marginBottom: "14px",
            }}
          >
            <div>
              <strong>Changed fields:</strong> {legacyImport.changedKeys.join(", ")}
            </div>
            {legacyImport.excludedBase64Slots.length > 0 && (
              <div style={{ marginTop: "4px", color: "var(--studio-amber)" }}>
                Skipped inline base64 blobs ({legacyImport.excludedBase64Slots.join(", ")}); use HTTPS
                URLs in Media Library.
              </div>
            )}
          </div>

          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <button
              type="button"
              className="tp-btn tp-btn-primary"
              disabled={isImportingLegacy}
              onClick={onImportLegacyDraft}
            >
              <UploadCloud size={15} strokeWidth={1.5} />
              {isImportingLegacy ? "Importing…" : "Import to D1 Draft"}
            </button>
            <button type="button" className="tp-btn" onClick={onDismissLegacyImport}>
              Dismiss
            </button>
          </div>
        </section>
      )}

      {/* Calm Telemetry Charts (Line Chart + Tick-Mark Dial) */}
      <StudioTelemetryCharts
        enquiries={enquiries}
        enquiriesSummary={enquiriesSummary}
        content={content}
        sketchbook={sketchbook}
      />

      {/* Quick Action Shortcuts */}
      <section className="tp-card">
        <div className="tp-card-header">
          <div>
            <h3 className="tp-card-title">Edit website sections</h3>
            <p className="tp-card-desc">Jump straight to any page, book, photo slot, or setting.</p>
          </div>
        </div>

        <div className="tp-quick-grid">
          {quickSections.map((section) => {
            const Icon = section.icon;
            return (
              <button
                key={section.id}
                type="button"
                onClick={() => onNavigate(section.id)}
                className="tp-shortcut-btn"
              >
                <div className="tp-shortcut-top">
                  <span className="tp-shortcut-icon-circle">
                    <Icon size={17} strokeWidth={1.5} />
                  </span>
                  <ArrowUpRight size={15} strokeWidth={1.5} color="var(--studio-ink-secondary)" />
                </div>
                <div>
                  <div className="tp-shortcut-title">{section.title}</div>
                  <div className="tp-shortcut-hint">{section.hint}</div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Bottom Split: Recent Enquiries & Media Overview */}
      <div className="tp-grid-2">
        <section className="tp-card">
          <div className="tp-card-header">
            <div>
              <h3 className="tp-card-title">Recent enquiries</h3>
              <p className="tp-card-desc">
                {enquiriesSummary.total} total · {enquiriesSummary.new} new · {enquiriesSummary.resolved}{" "}
                resolved
              </p>
            </div>
            <button type="button" className="tp-btn" onClick={() => onNavigate("enquiries")}>
              <Inbox size={15} strokeWidth={1.5} />
              View all
            </button>
          </div>

          {recentEnquiries.length === 0 ? (
            <p className="tp-card-desc">No enquiries recorded yet.</p>
          ) : (
            <div className="tp-list-stack">
              {recentEnquiries.map((enq) => (
                <div key={enq.id} className="tp-list-row">
                  <div style={{ display: "flex", alignItems: "center", gap: "12px", minWidth: 0 }}>
                    <span className="tp-list-avatar">{getInitials(enq.name)}</span>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: "14px", fontWeight: 500, color: "var(--studio-ink)" }}>
                        {enq.name}
                      </div>
                      <div
                        style={{
                          fontSize: "13px",
                          color: "var(--studio-ink-secondary)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {enq.expedition || enq.email}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`tp-pill ${
                      enq.status === "new"
                        ? "warning"
                        : enq.status === "contacted"
                        ? "info"
                        : "success"
                    }`}
                  >
                    {enq.status === "new"
                      ? "New"
                      : enq.status === "contacted"
                      ? "Contacted"
                      : "Resolved"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="tp-card">
          <div className="tp-card-header">
            <div>
              <h3 className="tp-card-title">Media overview</h3>
              <p className="tp-card-desc">
                {configuredAssets} of {assetList.length} page slots filled · {mediaSummary.activeCount}{" "}
                active files
              </p>
            </div>
            <button type="button" className="tp-btn" onClick={() => onNavigate("media")}>
              <ImageIcon size={15} strokeWidth={1.5} />
              View all
            </button>
          </div>

          <div className="tp-list-stack">
            {assetList.slice(0, 4).map((slot) => (
              <div key={slot.id} className="tp-list-row">
                <div style={{ display: "flex", alignItems: "center", gap: "12px", minWidth: 0 }}>
                  <div
                    className="tp-list-thumb"
                    style={{ background: slot.placeholderColor || "var(--studio-surface-soft)" }}
                  >
                    {slot.src && <img src={slot.src} alt={slot.alt || slot.title} />}
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: "14px",
                        fontWeight: 500,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {slot.title}
                    </div>
                    <div style={{ fontSize: "13px", color: "var(--studio-ink-secondary)" }}>
                      {slot.page}
                    </div>
                  </div>
                </div>
                <span className={`tp-pill ${slot.src ? "success" : "neutral"}`}>
                  {slot.src ? "Assigned" : "Empty"}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
