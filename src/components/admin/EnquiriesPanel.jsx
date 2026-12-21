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
    <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
      {/* Security & Backend Header */}
      <section className="tp-card" style={{ background: "var(--studio-surface-soft)" }}>
        <div className="tp-card-header" style={{ marginBottom: "10px" }}>
          <div>
            <h2 className="tp-card-title">Private Enquiries Desk</h2>
            <p className="tp-card-desc">
              Customer enquiries submitted through <code>/contact</code> are stored privately in
              Cloudflare D1 and accessible only to verified administrators.
            </p>
          </div>
          <span className={`tp-pill ${backendStatus?.backendConnected ? "success" : "danger"}`}>
            <ShieldCheck size={12} />
            {backendStatus?.backendConnected ? "D1 Enquiries Connected" : "Worker Offline"}
          </span>
        </div>

        {/* Summary Overview Counters */}
        <div className="tp-grid-auto" style={{ gap: "10px" }}>
          {[
            { label: "Total Enquiries", value: summary.total, tone: "neutral" },
            { label: "New", value: summary.new, tone: "warning" },
            { label: "Contacted", value: summary.contacted, tone: "info" },
            { label: "Resolved", value: summary.resolved, tone: "success" },
          ].map((stat) => (
            <div
              key={stat.label}
              style={{
                background: "var(--studio-surface)",
                border: "1px solid var(--studio-border)",
                borderRadius: "10px",
                padding: "12px 14px",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "8px",
              }}
            >
              <span style={{ fontSize: "12.5px", color: "var(--studio-ink-muted)", fontWeight: 600 }}>
                {stat.label}
              </span>
              <span className={`tp-pill ${stat.tone}`} style={{ fontSize: "12px", fontWeight: 700 }}>
                {stat.value}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* Search, Status, Date Range & Sort Bar */}
      <section className="tp-card" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" }}>
          <div style={{ position: "relative", flex: "1 1 240px" }}>
            <Search
              size={15}
              style={{
                position: "absolute",
                left: "11px",
                top: "50%",
                transform: "translateY(-50%)",
                color: "var(--studio-ink-muted)",
              }}
            />
            <input
              id="enquiries-search-input"
              type="text"
              className="tp-input"
              style={{ paddingLeft: "34px" }}
              maxLength={120}
              placeholder="Search by name, email, phone, country or message..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>

          <select
            id="enquiries-sort-select"
            aria-label="Sort enquiries"
            className="tp-select"
            style={{ width: "auto", minWidth: "155px" }}
            value={sortOrder}
            onChange={(e) => {
              setPage(1);
              setSortOrder(e.target.value);
            }}
          >
            <option value="newest">Newest First</option>
            <option value="oldest">Oldest First</option>
          </select>

          <button
            type="button"
            className="tp-btn"
            disabled={isLoading}
            onClick={() => loadEnquiries()}
          >
            <RefreshCw size={13} className={isLoading ? "spin" : ""} />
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

          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
            <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "12px", color: "var(--studio-ink-muted)" }}>
              <Calendar size={13} />
              From
              <input
                id="enquiries-date-from"
                type="date"
                className="tp-input"
                style={{ width: "auto", minHeight: "32px", padding: "4px 8px" }}
                value={fromDate}
                onChange={(e) => {
                  setPage(1);
                  setFromDate(e.target.value);
                }}
              />
            </label>
            <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "12px", color: "var(--studio-ink-muted)" }}>
              To
              <input
                id="enquiries-date-to"
                type="date"
                className="tp-input"
                style={{ width: "auto", minHeight: "32px", padding: "4px 8px" }}
                value={toDate}
                onChange={(e) => {
                  setPage(1);
                  setToDate(e.target.value);
                }}
              />
            </label>
            {hasActiveFilters && (
              <button type="button" className="tp-btn" onClick={handleClearFilters}>
                <RotateCcw size={13} />
                Clear Filters
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Error State */}
      {loadError && (
        <section
          className="tp-card"
          role="alert"
          style={{
            background: "var(--studio-crimson-bg)",
            borderColor: "#fecaca",
            color: "var(--studio-crimson)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "12px",
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px" }}>
            <AlertTriangle size={16} />
            <span>{loadError}</span>
          </div>
          <button type="button" className="tp-btn" onClick={() => loadEnquiries()}>
            Try Again
          </button>
        </section>
      )}

      {/* Loading / Empty / Master-Detail Workspace */}
      {isLoading && enquiries.length === 0 ? (
        <section className="tp-card" style={{ textAlign: "center", padding: "38px 20px" }}>
          <Loader2 size={22} className="spin" color="var(--studio-earth)" />
          <p className="tp-card-desc" style={{ marginTop: "8px" }}>
            Loading private enquiries from Cloudflare D1...
          </p>
        </section>
      ) : enquiries.length === 0 ? (
        <section className="tp-card" style={{ textAlign: "center", padding: "36px 20px" }}>
          <h3 className="tp-card-title" style={{ marginBottom: "6px" }}>
            {hasActiveFilters ? "No enquiries match current filters" : "No D1 enquiries yet"}
          </h3>
          <p className="tp-card-desc" style={{ maxWidth: "460px", margin: "0 auto" }}>
            {hasActiveFilters
              ? "Try clearing your search, status, or date range filters to see other enquiries."
              : "New visitor enquiries submitted on the public Contact page will appear here automatically."}
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              className="tp-btn tp-btn-primary"
              style={{ marginTop: "14px" }}
              onClick={handleClearFilters}
            >
              Clear Filters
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
                  className="tp-card"
                  style={{
                    textAlign: "left",
                    cursor: "pointer",
                    padding: "14px 16px",
                    borderColor: isSelected ? "var(--studio-cobalt)" : "var(--studio-border)",
                    background: isSelected ? "var(--studio-surface)" : "var(--studio-surface-soft)",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "10px",
                      marginBottom: "4px",
                      flexWrap: "wrap",
                    }}
                  >
                    <strong style={{ fontSize: "14px", color: "var(--studio-ink)" }}>{enq.name}</strong>
                    <span className={`tp-pill ${badge.pillClass}`}>{badge.label}</span>
                  </div>

                  <div style={{ fontSize: "12px", color: "var(--studio-ink-muted)", wordBreak: "break-word" }}>
                    {enq.email}
                    {enq.phone ? ` · ${enq.phone}` : ""}
                  </div>

                  <div className="tp-field-hint" style={{ marginTop: "2px" }}>
                    {formatDateTime(enq.createdAt)}
                    {enq.expedition ? ` · ${enq.expedition}` : ""}
                  </div>

                  {enq.message && (
                    <p
                      style={{
                        fontSize: "12px",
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
                  <ChevronLeft size={14} />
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
                  <ChevronRight size={14} />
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
                  <span className="tp-studio-brand-eyebrow">
                    D1 ENQUIRY RECORD {isLoadingDetail ? "· REFRESHING" : ""}
                  </span>
                  <h3 className="tp-card-title" style={{ wordBreak: "break-word" }}>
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
                  padding: "12px",
                  borderRadius: "9px",
                  background: "var(--studio-surface)",
                  border: "1px solid var(--studio-border)",
                  fontSize: "12.5px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "8px", wordBreak: "break-all" }}>
                  <Mail size={14} color="var(--studio-earth)" style={{ flexShrink: 0 }} />
                  <span>{activeEnquiry.email}</span>
                </div>
                {activeEnquiry.phone && (
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <Phone size={14} color="var(--studio-earth)" style={{ flexShrink: 0 }} />
                    <span>{activeEnquiry.phone}</span>
                  </div>
                )}
                {activeEnquiry.country && (
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <MapPin size={14} color="var(--studio-earth)" style={{ flexShrink: 0 }} />
                    <span>{activeEnquiry.country}</span>
                  </div>
                )}
                {(activeEnquiry.expedition || activeEnquiry.travelPeriod || activeEnquiry.participants) && (
                  <div style={{ fontSize: "12px", color: "var(--studio-ink-secondary)", lineHeight: 1.55 }}>
                    {activeEnquiry.expedition && (
                      <div>
                        <strong>Expedition:</strong> {activeEnquiry.expedition}
                      </div>
                    )}
                    {activeEnquiry.travelPeriod && (
                      <div>
                        <strong>Travel Period:</strong> {activeEnquiry.travelPeriod}
                      </div>
                    )}
                    {activeEnquiry.participants && (
                      <div>
                        <strong>Cohort / Guests:</strong> {activeEnquiry.participants}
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
                <div style={{ fontFamily: "var(--font-mono)", fontSize: "10.5px", color: "var(--studio-ink-muted)", lineHeight: 1.6 }}>
                  <div>Submitted: {formatDateTime(activeEnquiry.createdAt)}</div>
                  {activeEnquiry.contactedAt && (
                    <div>Contacted: {formatDateTime(activeEnquiry.contactedAt)}</div>
                  )}
                  {activeEnquiry.reviewedAt && (
                    <div>
                      Last Updated: {formatDateTime(activeEnquiry.reviewedAt)}
                      {activeEnquiry.reviewedByEmail ? ` by ${activeEnquiry.reviewedByEmail}` : ""}
                    </div>
                  )}
                </div>
              </div>

              {/* Quick Copy & External App Launch Actions (User-Clicked Only) */}
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="tp-btn"
                  onClick={() => handleCopy(`email:${activeEnquiry.id}`, activeEnquiry.email, "Email address")}
                >
                  {copiedField === `email:${activeEnquiry.id}` ? <Check size={13} /> : <Copy size={13} />}
                  {copiedField === `email:${activeEnquiry.id}` ? "Copied" : "Copy Email"}
                </button>

                {activeEnquiry.phone && (
                  <button
                    type="button"
                    className="tp-btn"
                    onClick={() => handleCopy(`phone:${activeEnquiry.id}`, activeEnquiry.phone, "Phone number")}
                  >
                    {copiedField === `phone:${activeEnquiry.id}` ? <Check size={13} /> : <Copy size={13} />}
                    {copiedField === `phone:${activeEnquiry.id}` ? "Copied" : "Copy Phone"}
                  </button>
                )}

                <a
                  href={`mailto:${activeEnquiry.email}`}
                  className="tp-btn"
                  style={{ textDecoration: "none" }}
                >
                  <Mail size={13} />
                  Open Email
                  <ExternalLink size={11} />
                </a>

                {whatsappUrl && (
                  <a
                    href={whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="tp-btn"
                    style={{ textDecoration: "none" }}
                  >
                    <MessageCircle size={13} />
                    Open WhatsApp
                    <ExternalLink size={11} />
                  </a>
                )}
              </div>

              {/* Preserved Original Visitor Message (Read-Only) */}
              <div
                style={{
                  padding: "12px",
                  borderRadius: "9px",
                  background: "var(--studio-surface)",
                  border: "1px solid var(--studio-border)",
                }}
              >
                <div className="tp-label" style={{ marginBottom: "6px" }}>
                  Original Visitor Message (Preserved Read-Only)
                </div>
                <p
                  style={{
                    margin: 0,
                    fontSize: "13px",
                    lineHeight: 1.55,
                    color: "var(--studio-ink-secondary)",
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                  }}
                >
                  {activeEnquiry.message || "No additional message submitted."}
                </p>
              </div>

              {/* Workflow Status Controls */}
              <div className="tp-field-group">
                <span className="tp-label">Update Enquiry Status</span>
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
                        <CheckCircle2 size={13} />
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
                  Internal Studio Notes (Private to Admins)
                </label>
                <textarea
                  id="enquiry-admin-notes"
                  className="tp-textarea"
                  style={{ minHeight: "86px" }}
                  maxLength={2000}
                  placeholder="Add follow-up context, travel dates discussed, or internal reminders..."
                  value={notesDraft}
                  onChange={(e) => setNotesDraft(e.target.value)}
                />
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  <span className="tp-field-hint">
                    {notesDirty ? "Unsaved note changes" : "Notes synced with D1"}
                  </span>
                  <button
                    type="submit"
                    className="tp-btn tp-btn-primary"
                    disabled={!notesDirty || isSavingMutation}
                  >
                    <Save size={13} />
                    {isSavingMutation ? "Saving..." : "Save Notes"}
                  </button>
                </div>
              </form>

              {/* Permanent Deletion (Explicit Two-Step Confirmation) */}
              <div
                style={{
                  borderTop: "1px solid var(--studio-border)",
                  paddingTop: "12px",
                  display: "flex",
                  gap: "8px",
                  flexWrap: "wrap",
                  alignItems: "center",
                }}
              >
                {confirmDeleteId === activeEnquiry.id ? (
                  <>
                    <span style={{ fontSize: "12px", color: "var(--studio-crimson)", fontWeight: 600 }}>
                      Permanently delete this D1 enquiry?
                    </span>
                    <button
                      type="button"
                      className="tp-btn tp-btn-danger"
                      disabled={isDeleting}
                      onClick={handleConfirmDelete}
                    >
                      {isDeleting ? "Deleting..." : "Confirm Delete"}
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
                    <Trash2 size={13} />
                    Delete Record
                  </button>
                )}
              </div>
            </aside>
          )}
        </div>
      )}

      {/* Historical Browser Enquiries (Read-Only Legacy Preservation) */}
      {legacyEnquiries.length > 0 && (
        <section className="tp-card" style={{ background: "var(--studio-surface-soft)" }}>
          <div className="tp-card-header" style={{ marginBottom: showLegacyRecords ? "12px" : 0 }}>
            <div>
              <h3 className="tp-card-title" style={{ fontSize: "16px" }}>
                Preserved Browser-Only History ({legacyEnquiries.length})
              </h3>
              <p className="tp-card-desc">
                Older local records stored in <code>localStorage</code> from before D1 integration are
                kept intact in read-only view.
              </p>
            </div>
            <button
              type="button"
              className="tp-btn"
              onClick={() => setShowLegacyRecords((v) => !v)}
            >
              {showLegacyRecords ? "Hide History" : "View Preserved History"}
            </button>
          </div>

          {showLegacyRecords && (
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              {legacyEnquiries.map((legacy) => (
                <div
                  key={legacy.id}
                  style={{
                    padding: "10px 12px",
                    borderRadius: "8px",
                    background: "var(--studio-surface)",
                    border: "1px solid var(--studio-border)",
                    fontSize: "12.5px",
                  }}
                >
                  <strong>{legacy.name}</strong> · {legacy.email}{" "}
                  <span className="tp-pill neutral" style={{ marginLeft: "6px" }}>
                    {legacy.status || "legacy"}
                  </span>
                  {legacy.message && (
                    <div style={{ marginTop: "4px", color: "var(--studio-ink-muted)" }}>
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
