import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Loader2,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import {
  deleteAdminEnquiry,
  fetchAdminEnquiries,
  fetchAdminEnquiryDetail,
  updateAdminEnquiry,
} from "../../lib/adminStudioApi";

const STATUS_META = {
  new: { label: "New", pillClass: "warning" },
  contacted: { label: "Contacted", pillClass: "info" },
  resolved: { label: "Resolved", pillClass: "success" },
  archived: { label: "Archived", pillClass: "neutral" },
};

function getStatusMeta(status) {
  return STATUS_META[status] || { label: status || "New", pillClass: "neutral" };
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

function formatDateTime(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  } catch {
    return iso;
  }
}

function getValidWhatsAppUrl(phone) {
  if (typeof phone !== "string" || !phone.trim()) return null;
  const digits = phone.replace(/[^0-9]/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  return `https://wa.me/${digits}`;
}

export default function EnquiriesPanel({
  legacyEnquiries = [],
  backendStatus,
  onSummaryChange,
  onSessionInvalidated,
  triggerNotice,
}) {
  const detailRef = useRef(null);

  // Server query filters
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [sortOrder, setSortOrder] = useState("newest");
  const [page, setPage] = useState(1);

  // D1 State
  const [enquiries, setEnquiries] = useState([]);
  const [summary, setSummary] = useState({ total: 0, new: 0, contacted: 0, resolved: 0 });
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20, filteredTotal: 0, totalPages: 1 });
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  // Selection & Detail Inspector State
  const [selectedId, setSelectedId] = useState(null);
  const [selectedDetail, setSelectedDetail] = useState(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [notesDraft, setNotesDraft] = useState("");
  const [isSavingMutation, setIsSavingMutation] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [copiedField, setCopiedField] = useState(null);
  const [showLegacyRecords, setShowLegacyRecords] = useState(false);

  // Debounce search input -> appliedSearch
  useEffect(() => {
    const timer = setTimeout(() => {
      setPage(1);
      setAppliedSearch(searchInput.trim());
    }, 240);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loadEnquiries = useCallback(
    async (signal = null) => {
      setIsLoading(true);
      setLoadError(null);

      const res = await fetchAdminEnquiries(
        {
          q: appliedSearch,
          status: statusFilter,
          from: fromDate,
          to: toDate,
          sort: sortOrder,
          page,
          pageSize: 20,
        },
        { signal }
      );

      if (signal?.aborted || res.aborted) return;

      if (res.authError) {
        setIsLoading(false);
        onSessionInvalidated?.(res.error);
        return;
      }

      if (!res.ok) {
        setIsLoading(false);
        setLoadError(res.error || "Unable to fetch enquiries from Cloudflare D1.");
        return;
      }

      setEnquiries(res.enquiries);
      setSummary(res.summary);
      setPagination(res.pagination);
      onSummaryChange?.(res.summary, res.enquiries.slice(0, 4));
      setIsLoading(false);

      setSelectedId((prevSelected) => {
        if (prevSelected && res.enquiries.some((e) => e.id === prevSelected)) {
          return prevSelected;
        }
        return res.enquiries[0]?.id || null;
      });
    },
    [appliedSearch, statusFilter, fromDate, toDate, sortOrder, page, onSummaryChange, onSessionInvalidated]
  );

  useEffect(() => {
    const controller = new AbortController();
    loadEnquiries(controller.signal);
    return () => controller.abort();
  }, [loadEnquiries]);

  // Fetch authoritative single enquiry detail whenever selectedId changes
  useEffect(() => {
    if (!selectedId) {
      setSelectedDetail(null);
      setNotesDraft("");
      return;
    }

    const listMatch = enquiries.find((e) => e.id === selectedId) || null;
    if (listMatch) {
      setSelectedDetail(listMatch);
      setNotesDraft(listMatch.adminNotes || "");
    }

    const controller = new AbortController();
    setIsLoadingDetail(true);
    fetchAdminEnquiryDetail(selectedId, { signal: controller.signal }).then((res) => {
      if (controller.signal.aborted || res.aborted) return;
      setIsLoadingDetail(false);
      if (res.authError) {
        onSessionInvalidated?.(res.error);
        return;
      }
      if (res.ok && res.enquiry) {
        setSelectedDetail(res.enquiry);
        setNotesDraft(res.enquiry.adminNotes || "");
      }
    });

    return () => controller.abort();
  }, [selectedId, enquiries, onSessionInvalidated]);

  const activeEnquiry = selectedDetail || enquiries.find((e) => e.id === selectedId) || null;
  const whatsappUrl = getValidWhatsAppUrl(activeEnquiry?.phone);
  const notesDirty = activeEnquiry ? notesDraft.trim() !== (activeEnquiry.adminNotes || "").trim() : false;
  const hasActiveFilters =
    Boolean(appliedSearch) || statusFilter !== "all" || Boolean(fromDate) || Boolean(toDate) || sortOrder !== "newest";

  const handleClearFilters = () => {
    setSearchInput("");
    setAppliedSearch("");
    setStatusFilter("all");
    setFromDate("");
    setToDate("");
    setSortOrder("newest");
    setPage(1);
  };

  const handleSelectEnquiry = (id) => {
    setSelectedId(id);
    setConfirmDeleteId(null);
    if (typeof window !== "undefined" && window.innerWidth <= 960) {
      setTimeout(() => {
        detailRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }, 80);
    }
  };

  const handleCopy = async (key, text, label) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(key);
      setTimeout(() => setCopiedField(null), 1800);
      triggerNotice(`${label} copied to clipboard.`, "info");
    } catch {
      triggerNotice("Could not access browser clipboard.", "error");
    }
  };

  const handleStatusChange = async (nextStatus) => {
    if (!activeEnquiry || isSavingMutation || activeEnquiry.status === nextStatus) return;
    setIsSavingMutation(true);
    const res = await updateAdminEnquiry(activeEnquiry.id, { status: nextStatus });
    setIsSavingMutation(false);

    if (res.authError) {
      onSessionInvalidated?.(res.error);
      return;
    }

    if (!res.ok) {
      triggerNotice(res.error || "Failed to update enquiry status.", "error");
      return;
    }

    if (res.enquiry) {
      setSelectedDetail(res.enquiry);
    }
    await loadEnquiries();
    triggerNotice(`Enquiry marked as ${getStatusMeta(nextStatus).label}.`, "success");
  };

  const handleSaveNotes = async (e) => {
    e.preventDefault();
    if (!activeEnquiry || isSavingMutation || !notesDirty) return;
    setIsSavingMutation(true);
    const res = await updateAdminEnquiry(activeEnquiry.id, { adminNotes: notesDraft });
    setIsSavingMutation(false);

    if (res.authError) {
      onSessionInvalidated?.(res.error);
      return;
    }

    if (!res.ok) {
      triggerNotice(res.error || "Failed to save internal notes.", "error");
      return;
    }

    if (res.enquiry) {
      setSelectedDetail(res.enquiry);
      setNotesDraft(res.enquiry.adminNotes || "");
    }
    await loadEnquiries();
    triggerNotice("Internal admin notes saved to Cloudflare D1.", "success");
  };

  const handleConfirmDelete = async () => {
    if (!activeEnquiry || isDeleting) return;
    setIsDeleting(true);
    const deletedId = activeEnquiry.id;
    const res = await deleteAdminEnquiry(deletedId);
    setIsDeleting(false);
    setConfirmDeleteId(null);

    if (res.authError) {
      onSessionInvalidated?.(res.error);
      return;
    }

    if (!res.ok) {
      triggerNotice(res.error || "Failed to delete enquiry record.", "error");
      return;
    }

    if (selectedId === deletedId) {
      setSelectedId(null);
      setSelectedDetail(null);
    }
    await loadEnquiries();
    triggerNotice("Enquiry permanently deleted and recorded in audit logs.", "success");
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      {/* Summary Bento Row: 1 Solid Standout Tile + 3 White Tiles */}
      <section className="tp-bento-grid" aria-label="Enquiry counts">
        <article className="tp-card tp-card-solid tp-bento-tile tp-bento-span-1">
          <div className="tp-bento-head">
            <span className="tp-bento-label">Total enquiries</span>
            <span className="tp-pill dark-glass">
              {backendStatus?.backendConnected ? "Private D1" : "Offline"}
            </span>
          </div>
          <div className="tp-bento-value-row">
            <span className="tp-bento-num">{summary.total}</span>
            <span className="tp-bento-unit">saved</span>
          </div>
          <span className="tp-bento-detail" style={{ color: "var(--studio-solid-muted)" }}>
            Submitted via contact form
          </span>
        </article>

        <article className="tp-card tp-bento-tile tp-bento-span-1">
          <div className="tp-bento-head">
            <span className="tp-bento-label">New</span>
            {summary.new > 0 && <span className="tp-status-dot" aria-hidden="true" />}
          </div>
          <div className="tp-bento-value-row">
            <span className="tp-bento-num">{summary.new}</span>
            <span className="tp-bento-unit">open</span>
          </div>
          <span className="tp-bento-detail">Awaiting first reply</span>
        </article>

        <article className="tp-card tp-bento-tile tp-bento-span-1">
          <div className="tp-bento-head">
            <span className="tp-bento-label">Contacted</span>
          </div>
          <div className="tp-bento-value-row">
            <span className="tp-bento-num">{summary.contacted}</span>
            <span className="tp-bento-unit">active</span>
          </div>
          <span className="tp-bento-detail">In conversation</span>
        </article>

        <article className="tp-card tp-bento-tile tp-bento-span-1">
          <div className="tp-bento-head">
            <span className="tp-bento-label">Resolved</span>
          </div>
          <div className="tp-bento-value-row">
            <span className="tp-bento-num">{summary.resolved}</span>
            <span className="tp-bento-unit">closed</span>
          </div>
          <span className="tp-bento-detail">Completed enquiries</span>
        </article>
      </section>

      {/* Search, Status, Date Range & Sort Bar */}
      <section className="tp-card" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        <div className="tp-filter-row">
          <div style={{ position: "relative", flex: "1 1 240px", minWidth: 0 }}>
            <Search
              size={16}
              strokeWidth={1.5}
              style={{
                position: "absolute",
                left: "14px",
                top: "50%",
                transform: "translateY(-50%)",
                color: "var(--studio-ink-secondary)",
              }}
            />
            <input
              id="enquiries-search-input"
              type="text"
              className="tp-input"
              style={{ paddingLeft: "40px" }}
              maxLength={120}
              placeholder="Search name, email, phone, country or message..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>

          <select
            id="enquiries-sort-select"
            aria-label="Sort enquiries"
            className="tp-select"
            style={{ width: "auto", minWidth: "145px" }}
            value={sortOrder}
            onChange={(e) => {
              setPage(1);
              setSortOrder(e.target.value);
            }}
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>

          <button
            type="button"
            className="tp-btn"
            disabled={isLoading}
            onClick={() => loadEnquiries()}
          >
            <RefreshCw size={14} strokeWidth={1.5} className={isLoading ? "spin" : ""} />
            Refresh
          </button>
        </div>

        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
          <div className="tp-subtabs" style={{ paddingBottom: 0 }}>
            {[
              { id: "all", label: `All (${summary.total})` },
              { id: "new", label: `New (${summary.new})` },
              { id: "contacted", label: `Contacted (${summary.contacted})` },
              { id: "resolved", label: `Resolved (${summary.resolved})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`tp-subtab-btn ${statusFilter === tab.id ? "active" : ""}`}
                onClick={() => {
                  setPage(1);
                  setStatusFilter(tab.id);
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="tp-date-range-row" style={{ width: "100%" }}>
            <label className="tp-date-field">
              <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                <Calendar size={14} strokeWidth={1.5} />
                From
              </span>
              <input
                id="enquiries-date-from"
                type="date"
                className="tp-input"
                style={{ width: "auto", minHeight: "44px", padding: "8px 12px" }}
                value={fromDate}
                onChange={(e) => {
                  setPage(1);
                  setFromDate(e.target.value);
                }}
              />
            </label>
            <label className="tp-date-field">
              <span>To</span>
              <input
                id="enquiries-date-to"
                type="date"
                className="tp-input"
                style={{ width: "auto", minHeight: "44px", padding: "8px 12px" }}
                value={toDate}
                onChange={(e) => {
                  setPage(1);
                  setToDate(e.target.value);
                }}
              />
            </label>
            {hasActiveFilters && (
              <button type="button" className="tp-btn" onClick={handleClearFilters}>
                <RotateCcw size={14} strokeWidth={1.5} />
                Clear filters
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Error State */}
      {loadError && (
        <section
          className="tp-notice-banner error"
          role="alert"
          style={{
            justifyContent: "space-between",
            alignItems: "center",
            gap: "12px",
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "14px" }}>
            <AlertTriangle size={16} strokeWidth={1.5} />
            <span>{loadError}</span>
          </div>
          <button type="button" className="tp-btn" onClick={() => loadEnquiries()}>
            Try again
          </button>
        </section>
      )}

      {/* Loading / Empty / Master-Detail Workspace */}
      {isLoading && enquiries.length === 0 ? (
        <section className="tp-card" style={{ textAlign: "center", padding: "40px 20px" }}>
          <Loader2 size={22} strokeWidth={1.5} className="spin" color="var(--studio-ink-secondary)" />
          <p className="tp-card-desc" style={{ marginTop: "8px" }}>
            Loading private enquiries…
          </p>
        </section>
      ) : enquiries.length === 0 ? (
        <section className="tp-card" style={{ textAlign: "center", padding: "36px 20px" }}>
          <h3 className="tp-card-title" style={{ marginBottom: "6px" }}>
            {hasActiveFilters ? "No matching enquiries" : "No enquiries yet"}
          </h3>
          <p className="tp-card-desc" style={{ maxWidth: "440px", margin: "0 auto" }}>
            {hasActiveFilters
              ? "Try clearing your search, status, or date filters."
              : "Messages submitted through your contact form will appear here."}
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              className="tp-btn tp-btn-primary"
              style={{ marginTop: "14px" }}
              onClick={handleClearFilters}
            >
              Clear filters
            </button>
          )}
        </section>
      ) : (
        <div className="tp-split-workspace">
          {/* Enquiry List */}
          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            {enquiries.map((enq) => {
              const isSelected = activeEnquiry?.id === enq.id;
              const badge = getStatusMeta(enq.status);
              return (
                <button
                  key={enq.id}
                  type="button"
                  data-enquiry-id={enq.id}
                  onClick={() => handleSelectEnquiry(enq.id)}
                  className="tp-card tp-bento-tappable"
                  style={{
                    textAlign: "left",
                    padding: "16px 18px",
                    background: isSelected ? "var(--studio-surface)" : "var(--studio-surface-soft)",
                    boxShadow: isSelected ? "var(--studio-shadow-md)" : "none",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "12px",
                      marginBottom: "6px",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
                      <span className="tp-list-avatar">{getInitials(enq.name)}</span>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: "15px", fontWeight: 600, color: "var(--studio-ink)" }}>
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
                    <span className={`tp-pill ${badge.pillClass}`}>{badge.label}</span>
                  </div>

                  <div className="tp-field-hint">
                    {formatDateTime(enq.createdAt)}
                    {enq.country ? ` · ${enq.country}` : ""}
                  </div>

                  {enq.message && (
                    <p
                      style={{
                        fontSize: "13.5px",
                        color: "var(--studio-ink-secondary)",
                        margin: "8px 0 0 0",
                        display: "-webkit-box",
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: "vertical",
                        overflow: "hidden",
                        lineHeight: 1.45,
                      }}
                    >
                      {enq.message}
                    </p>
                  )}
                </button>
              );
            })}

            {/* Server Pagination Controls */}
            {pagination.totalPages > 1 && (
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "10px",
                  paddingTop: "4px",
                }}
              >
                <button
                  type="button"
                  className="tp-btn"
                  disabled={page <= 1 || isLoading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft size={15} strokeWidth={1.5} />
                  Previous
                </button>
                <span className="tp-field-hint">
                  Page {pagination.page} of {pagination.totalPages} ({pagination.filteredTotal} total)
                </span>
                <button
                  type="button"
                  className="tp-btn"
                  disabled={page >= pagination.totalPages || isLoading}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                  <ChevronRight size={15} strokeWidth={1.5} />
                </button>
              </div>
            )}
          </div>

          {/* Authoritative Detail Inspector */}
          {activeEnquiry && (
            <aside className="tp-preview-pane" ref={detailRef} data-enquiry-detail={activeEnquiry.id}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  gap: "10px",
                  flexWrap: "wrap",
                }}
              >
                <div>
                  <span className="tp-bento-label">
                    Enquiry record {isLoadingDetail ? "· updating" : ""}
                  </span>
                  <h3 className="tp-card-title" style={{ wordBreak: "break-word", marginTop: "2px" }}>
                    {activeEnquiry.name}
                  </h3>
                </div>
                <span className={`tp-pill ${getStatusMeta(activeEnquiry.status).pillClass}`}>
                  {getStatusMeta(activeEnquiry.status).label}
                </span>
              </div>

              {/* Visitor Contact Metadata (Read-Only) */}
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "8px",
                  padding: "14px",
                  borderRadius: "16px",
                  background: "var(--studio-surface-soft)",
                  fontSize: "13.5px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "8px", wordBreak: "break-all" }}>
                  <Mail size={15} strokeWidth={1.5} color="var(--studio-ink-secondary)" style={{ flexShrink: 0 }} />
                  <span>{activeEnquiry.email}</span>
                </div>
                {activeEnquiry.phone && (
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <Phone size={15} strokeWidth={1.5} color="var(--studio-ink-secondary)" style={{ flexShrink: 0 }} />
                    <span>{activeEnquiry.phone}</span>
                  </div>
                )}
                {activeEnquiry.country && (
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <MapPin size={15} strokeWidth={1.5} color="var(--studio-ink-secondary)" style={{ flexShrink: 0 }} />
                    <span>{activeEnquiry.country}</span>
                  </div>
                )}
                {(activeEnquiry.expedition || activeEnquiry.travelPeriod || activeEnquiry.participants) && (
                  <div style={{ fontSize: "13px", color: "var(--studio-ink-secondary)", lineHeight: 1.55 }}>
                    {activeEnquiry.expedition && (
                      <div>
                        <strong>Expedition:</strong> {activeEnquiry.expedition}
                      </div>
                    )}
                    {activeEnquiry.travelPeriod && (
                      <div>
                        <strong>Travel period:</strong> {activeEnquiry.travelPeriod}
                      </div>
                    )}
                    {activeEnquiry.participants && (
                      <div>
                        <strong>Guests:</strong> {activeEnquiry.participants}
                      </div>
                    )}
                  </div>
                )}
                {Array.isArray(activeEnquiry.artInterests) && activeEnquiry.artInterests.length > 0 && (
                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                    {activeEnquiry.artInterests.map((tag) => (
                      <span key={tag} className="tp-pill neutral">
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
                <div style={{ fontSize: "12px", color: "var(--studio-ink-secondary)", lineHeight: 1.6 }}>
                  <div>Submitted {formatDateTime(activeEnquiry.createdAt)}</div>
                  {activeEnquiry.contactedAt && (
                    <div>Contacted {formatDateTime(activeEnquiry.contactedAt)}</div>
                  )}
                  {activeEnquiry.reviewedAt && (
                    <div>
                      Updated {formatDateTime(activeEnquiry.reviewedAt)}
                      {activeEnquiry.reviewedByEmail ? ` by ${activeEnquiry.reviewedByEmail}` : ""}
                    </div>
                  )}
                </div>
              </div>

              {/* Quick Copy & External App Launch Actions */}
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="tp-btn"
                  onClick={() => handleCopy(`email:${activeEnquiry.id}`, activeEnquiry.email, "Email address")}
                >
                  {copiedField === `email:${activeEnquiry.id}` ? <Check size={14} strokeWidth={1.5} /> : <Copy size={14} strokeWidth={1.5} />}
                  {copiedField === `email:${activeEnquiry.id}` ? "Copied" : "Copy email"}
                </button>

                {activeEnquiry.phone && (
                  <button
                    type="button"
                    className="tp-btn"
                    onClick={() => handleCopy(`phone:${activeEnquiry.id}`, activeEnquiry.phone, "Phone number")}
                  >
                    {copiedField === `phone:${activeEnquiry.id}` ? <Check size={14} strokeWidth={1.5} /> : <Copy size={14} strokeWidth={1.5} />}
                    {copiedField === `phone:${activeEnquiry.id}` ? "Copied" : "Copy phone"}
                  </button>
                )}

                <a href={`mailto:${activeEnquiry.email}`} className="tp-btn">
                  <Mail size={14} strokeWidth={1.5} />
                  Open email
                  <ExternalLink size={12} strokeWidth={1.5} />
                </a>

                {whatsappUrl && (
                  <a
                    href={whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="tp-btn"
                  >
                    <MessageCircle size={14} strokeWidth={1.5} />
                    WhatsApp
                    <ExternalLink size={12} strokeWidth={1.5} />
                  </a>
                )}
              </div>

              {/* Preserved Original Visitor Message (Read-Only) */}
              <div
                style={{
                  padding: "14px",
                  borderRadius: "16px",
                  background: "var(--studio-surface-soft)",
                }}
              >
                <div className="tp-label" style={{ marginBottom: "6px" }}>
                  Visitor message
                </div>
                <p
                  style={{
                    margin: 0,
                    fontSize: "14px",
                    lineHeight: 1.55,
                    color: "var(--studio-ink)",
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                  }}
                >
                  {activeEnquiry.message || "No additional message submitted."}
                </p>
              </div>

              {/* Workflow Status Controls */}
              <div className="tp-field-group">
                <span className="tp-label">Status</span>
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                  {[
                    { id: "new", label: "New" },
                    { id: "contacted", label: "Contacted" },
                    { id: "resolved", label: "Resolved" },
                  ].map((opt) => {
                    const isCurrent = activeEnquiry.status === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className={`tp-btn ${isCurrent ? "tp-btn-primary" : ""}`}
                        disabled={isSavingMutation || isCurrent}
                        onClick={() => handleStatusChange(opt.id)}
                      >
                        <CheckCircle2 size={14} strokeWidth={1.5} />
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Internal Admin Notes */}
              <form
                onSubmit={handleSaveNotes}
                style={{ display: "flex", flexDirection: "column", gap: "8px" }}
              >
                <label className="tp-label" htmlFor="enquiry-admin-notes">
                  Studio notes
                </label>
                <textarea
                  id="enquiry-admin-notes"
                  className="tp-textarea"
                  style={{ minHeight: "88px" }}
                  maxLength={2000}
                  placeholder="Add follow-up notes or reminders…"
                  value={notesDraft}
                  onChange={(e) => setNotesDraft(e.target.value)}
                />
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  <span className="tp-field-hint">
                    {notesDirty ? "Unsaved notes" : "Saved"}
                  </span>
                  <button
                    type="submit"
                    className="tp-btn tp-btn-primary"
                    disabled={!notesDirty || isSavingMutation}
                  >
                    <Save size={14} strokeWidth={1.5} />
                    {isSavingMutation ? "Saving…" : "Save notes"}
                  </button>
                </div>
              </form>

              {/* Permanent Deletion (Explicit Two-Step Confirmation) */}
              <div
                style={{
                  borderTop: "1px solid var(--studio-hairline)",
                  paddingTop: "12px",
                  display: "flex",
                  gap: "8px",
                  flexWrap: "wrap",
                  alignItems: "center",
                }}
              >
                {confirmDeleteId === activeEnquiry.id ? (
                  <>
                    <span style={{ fontSize: "13px", color: "var(--studio-crimson)", fontWeight: 500 }}>
                      Permanently delete this enquiry?
                    </span>
                    <button
                      type="button"
                      className="tp-btn tp-btn-danger"
                      disabled={isDeleting}
                      onClick={handleConfirmDelete}
                    >
                      {isDeleting ? "Deleting…" : "Confirm delete"}
                    </button>
                    <button
                      type="button"
                      className="tp-btn"
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="tp-btn tp-btn-danger"
                    onClick={() => setConfirmDeleteId(activeEnquiry.id)}
                  >
                    <Trash2 size={14} strokeWidth={1.5} />
                    Delete record
                  </button>
                )}
              </div>
            </aside>
          )}
        </div>
      )}

      {/* Historical Browser Enquiries (Read-Only Legacy Preservation) */}
      {legacyEnquiries.length > 0 && (
        <section className="tp-card">
          <div className="tp-card-header" style={{ marginBottom: showLegacyRecords ? "12px" : 0 }}>
            <div>
              <h3 className="tp-card-title">Preserved browser history ({legacyEnquiries.length})</h3>
              <p className="tp-card-desc">
                Older local enquiries saved in <code>localStorage</code> before D1 integration.
              </p>
            </div>
            <button
              type="button"
              className="tp-btn"
              onClick={() => setShowLegacyRecords((v) => !v)}
            >
              {showLegacyRecords ? "Hide history" : "View history"}
            </button>
          </div>

          {showLegacyRecords && (
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              {legacyEnquiries.map((legacy) => (
                <div
                  key={legacy.id}
                  style={{
                    padding: "12px 14px",
                    borderRadius: "16px",
                    background: "var(--studio-surface-soft)",
                    fontSize: "13.5px",
                  }}
                >
                  <strong>{legacy.name}</strong> · {legacy.email}{" "}
                  <span className="tp-pill neutral" style={{ marginLeft: "6px" }}>
                    {legacy.status || "legacy"}
                  </span>
                  {legacy.message && (
                    <div style={{ marginTop: "4px", color: "var(--studio-ink-secondary)" }}>
                      {legacy.message}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
