import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Folder,
  GripVertical,
  Image as ImageIcon,
  Layers,
  Plus,
  RotateCcw,
  Save,
  Send,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { bookCollection } from "../../data/bookCollection";
import {
  SKETCHBOOK_PAGE_TYPES,
  inspectLegacySketchbookForImport,
  isSafeSketchbookUrl,
  normalizeFiveBookDocument,
  normalizePageRecord,
} from "../../lib/sketchbookAdapter";
import Sketchbook from "../sketchbook/Sketchbook";
import MediaPickerModal from "./MediaPickerModal";
import SketchbookAdmin from "./SketchbookAdmin";

const BASE_BOOK_MAP = new Map(bookCollection.map((b) => [b.id, b]));

function formatShortTime(iso) {
  if (!iso) return "Not yet recorded";
  try {
    return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  } catch {
    return iso;
  }
}

export default function SketchbookStudio({
  content,
  sketchbookDraft,
  setSketchbookDraft,
  draftMeta,
  publishedMeta,
  hasUnsavedChanges,
  hasUnpublishedChanges,
  isSavingDraft,
  isPublishing,
  isLoadingSketchbook,
  onSaveDraft,
  onPublish,
  mediaAssets = [],
  backendStatus,
  triggerNotice,
}) {
  const [studioMode, setStudioMode] = useState("collection"); // "collection" | "legacy"
  const [selectedBookId, setSelectedBookId] = useState("artist-behind-the-pass");
  const [bookSubTab, setBookSubTab] = useState("pages"); // "pages" | "settings"
  const [editingPageId, setEditingPageId] = useState(null);
  const [confirmDeletePageId, setConfirmDeletePageId] = useState(null);
  const [dragIndex, setDragIndex] = useState(null);

  // Preview modals
  const [is3DPreviewOpen, setIs3DPreviewOpen] = useState(false);
  const [previewIncludeHidden, setPreviewIncludeHidden] = useState(true);
  const [previewPageItem, setPreviewPageItem] = useState(null);

  // Media Picker Modal
  const [mediaPickerState, setMediaPickerState] = useState({
    open: false,
    mode: "cover", // "cover" | "pageMain" | "pageAdditional"
    title: "Select Image from Media Library",
    defaultFolder: "all",
    currentUrl: "",
  });

  // Legacy import state
  const [importTargetBookId, setImportTargetBookId] = useState("artist-behind-the-pass");
  const [legacyDismissed, setLegacyDismissed] = useState(false);
  const [confirmLegacyImport, setConfirmLegacyImport] = useState(false);

  const normalizedDraft = useMemo(
    () => normalizeFiveBookDocument(sketchbookDraft),
    [sketchbookDraft]
  );
  const books = normalizedDraft.books;
  const activeBook = books.find((b) => b.id === selectedBookId) || books[0];
  const activePages = useMemo(() => activeBook?.pages || [], [activeBook]);

  const legacyInspection = useMemo(() => {
    if (legacyDismissed || isLoadingSketchbook) {
      return { hasImportablePages: false, importablePages: [], unmappedBase64Pages: [] };
    }
    return inspectLegacySketchbookForImport(normalizedDraft);
  }, [legacyDismissed, isLoadingSketchbook, normalizedDraft]);

  const mutateActiveBook = (updater) => {
    const now = new Date().toISOString();
    setSketchbookDraft((prev) => {
      const base = normalizeFiveBookDocument(prev);
      const nextBooks = base.books.map((book) => {
        if (book.id !== activeBook.id) return book;
        return { ...updater(book), updatedAt: now };
      });
      return { ...base, books: nextBooks };
    });
  };

  // --- Book Settings Mutations ---
  const handleBookFieldChange = (field, value) => {
    mutateActiveBook((book) => {
      const patch = { [field]: value };
      if (field === "title" && (!book.endpaperTitle || book.endpaperTitle === book.title)) {
        patch.endpaperTitle = value;
      }
      if (field === "cover") {
        patch.coverImage = value;
      }
      return { ...book, ...patch };
    });
  };

  const handleBookDisplayOrderChange = (targetOrderRaw) => {
    const targetOrder = Number(targetOrderRaw);
    if (!Number.isInteger(targetOrder) || targetOrder < 1 || targetOrder > 5) return;
    const now = new Date().toISOString();

    setSketchbookDraft((prev) => {
      const base = normalizeFiveBookDocument(prev);
      const currentOrder = activeBook.displayOrder;
      if (currentOrder === targetOrder) return base;

      const nextBooks = base.books
        .map((book) => {
          if (book.id === activeBook.id) {
            return { ...book, displayOrder: targetOrder, updatedAt: now };
          }
          if (book.displayOrder === targetOrder) {
            return { ...book, displayOrder: currentOrder, updatedAt: now };
          }
          return book;
        })
        .sort((a, b) => a.displayOrder - b.displayOrder);

      return { ...base, books: nextBooks };
    });
    triggerNotice(`Updated carousel position to Slide #${targetOrder} in draft.`, "info");
  };

  // --- Page CRUD & Ordering ---
  const editingPage = activePages.find((p) => p.id === editingPageId) || null;

  const resequencePages = (pagesList) =>
    pagesList.map((p, idx) => ({ ...p, order: idx + 1, pageNumber: idx + 1 }));

  const handleAddPage = () => {
    const existingIds = new Set();
    for (const b of books) {
      for (const p of b.pages || []) existingIds.add(p.id);
    }
    let counter = activePages.length + 1;
    let newId = `${activeBook.id.slice(0, 6)}-p${counter}-${Date.now().toString(36).slice(-4)}`;
    while (existingIds.has(newId)) {
      counter += 1;
      newId = `${activeBook.id.slice(0, 6)}-p${counter}-${Math.random().toString(36).slice(2, 6)}`;
    }

    const newPage = normalizePageRecord(
      {
        id: newId,
        title: `New Folio ${activePages.length + 1}`,
        template: "full_artwork",
        pageType: "full_artwork",
        fullBleed: true,
        text: "",
        caption: "",
        location: "Ladakh, Trans-Himalayas",
        date: "Atelier 2026",
        credits: "",
        imageUrl: null,
        image: null,
        additionalImages: [],
        order: activePages.length + 1,
        pageNumber: activePages.length + 1,
        published: true,
        isBlank: false,
      },
      activePages.length
    );

    mutateActiveBook((book) => ({
      ...book,
      pages: resequencePages([...(book.pages || []), newPage]),
    }));
    setEditingPageId(newId);
    triggerNotice(`Added '${newPage.title}' to ${activeBook.title} draft.`, "info");
  };

  const handleDuplicatePage = (pageToDup) => {
    const copyId = `${pageToDup.id}-copy-${Date.now().toString(36).slice(-4)}`;
    const idx = activePages.findIndex((p) => p.id === pageToDup.id);
    const cloned = {
      ...pageToDup,
      id: copyId,
      title: `${pageToDup.title} (Copy)`,
      additionalImages: Array.isArray(pageToDup.additionalImages)
        ? pageToDup.additionalImages.map((img) => ({ ...img }))
        : [],
    };
    const nextList = [...activePages];
    nextList.splice(idx + 1, 0, cloned);
    mutateActiveBook((book) => ({ ...book, pages: resequencePages(nextList) }));
    setEditingPageId(copyId);
    triggerNotice(`Duplicated '${pageToDup.title}' in draft.`, "info");
  };

  const handleMovePage = (fromIndex, toIndex) => {
    if (toIndex < 0 || toIndex >= activePages.length || fromIndex === toIndex) return;
    const copy = [...activePages];
    const [moved] = copy.splice(fromIndex, 1);
    copy.splice(toIndex, 0, moved);
    mutateActiveBook((book) => ({ ...book, pages: resequencePages(copy) }));
  };

  const handleTogglePagePublished = (pageId) => {
    mutateActiveBook((book) => ({
      ...book,
      pages: (book.pages || []).map((p) =>
        p.id === pageId ? { ...p, published: !p.published } : p
      ),
    }));
  };

  const handleDeletePage = (pageId) => {
    mutateActiveBook((book) => ({
      ...book,
      pages: resequencePages((book.pages || []).filter((p) => p.id !== pageId)),
    }));
    setConfirmDeletePageId(null);
    if (editingPageId === pageId) setEditingPageId(null);
    triggerNotice("Removed page from draft.", "info");
  };

  const updateEditingPage = (patch) => {
    if (!editingPage) return;
    mutateActiveBook((book) => ({
      ...book,
      pages: (book.pages || []).map((p) => {
        if (p.id !== editingPage.id) return p;
        const merged = { ...p, ...patch };
        if (patch.imageUrl !== undefined) merged.image = patch.imageUrl;
        if (patch.pageType !== undefined) merged.template = patch.pageType;
        if (patch.template !== undefined) merged.pageType = patch.template;
        return merged;
      }),
    }));
  };

  const handleMediaSelection = ({ url, mediaId }) => {
    if (mediaPickerState.mode === "cover") {
      mutateActiveBook((book) => ({
        ...book,
        cover: url,
        coverImage: url,
        coverMediaId: mediaId || null,
      }));
      triggerNotice(`Updated cover image for '${activeBook.title}' in draft (Save & Publish to make live).`, "success");
      return;
    }

    if (mediaPickerState.mode === "pageMain" && editingPage) {
      updateEditingPage({
        imageUrl: url,
        image: url,
        imageMediaId: mediaId || null,
        isBlank: false,
      });
      triggerNotice(`Assigned main image to '${editingPage.title}' in draft.`, "success");
      return;
    }

    if (mediaPickerState.mode === "pageAdditional" && editingPage) {
      const nextAdditional = [
        ...(editingPage.additionalImages || []),
        {
          id: `extra-${Date.now().toString(36)}`,
          url,
          mediaId: mediaId || null,
          caption: "",
        },
      ].slice(0, 6);
      updateEditingPage({
        additionalImages: nextAdditional,
        secondaryImage: nextAdditional[0]?.url || null,
      });
      triggerNotice(`Added study image to '${editingPage.title}' in draft.`, "success");
    }
  };

  const handleExecuteLegacyImport = async () => {
    if (!legacyInspection.hasImportablePages) return;
    const now = new Date().toISOString();
    let updatedDoc = null;

    setSketchbookDraft((prev) => {
      const base = normalizeFiveBookDocument(prev);
      const nextBooks = base.books.map((book) => {
        if (book.id !== importTargetBookId) return book;
        const combined = resequencePages([...(book.pages || []), ...legacyInspection.importablePages]);
        return { ...book, pages: combined, updatedAt: now };
      });
      updatedDoc = { ...base, books: nextBooks };
      return updatedDoc;
    });

    setConfirmLegacyImport(false);
    setLegacyDismissed(true);
    setSelectedBookId(importTargetBookId);
    if (updatedDoc) {
      const res = await onSaveDraft?.(updatedDoc);
      if (res?.ok) {
        triggerNotice(
          `Imported ${legacyInspection.importablePages.length} legacy folio(s) into Draft for '${importTargetBookId}'. Existing localStorage was preserved and live website was not altered.`,
          "success"
        );
      }
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
      {/* D1 Status & Publishing Control Header */}
      <section className="tp-card" style={{ background: "var(--studio-surface-soft)" }}>
        <div className="tp-card-header" style={{ marginBottom: "12px" }}>
          <div>
            <div className="tp-studio-brand-eyebrow">UNIFIED FIVE-BOOK D1 ARCHITECTURE</div>
            <h2 className="tp-card-title">Five-Book Atelier Sketchbook Studio</h2>
            <p className="tp-card-desc">
              Manage all five homepage books—covers, visibility, display order, and interior pages.
              Saves persist to D1 <code>sketchbook:draft</code> without affecting the live 3D
              books until you publish.
            </p>
          </div>

          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
            <span className={`tp-pill ${backendStatus?.backendConnected ? "success" : "danger"}`}>
              {backendStatus?.backendConnected ? "D1 Connected" : "Worker Offline"}
            </span>
            <span className={`tp-pill ${hasUnsavedChanges || hasUnpublishedChanges ? "warning" : "success"}`}>
              {hasUnsavedChanges
                ? "Unsaved Changes"
                : hasUnpublishedChanges
                ? `Unpublished Draft v${draftMeta?.version || 1}`
                : `Published v${publishedMeta?.version || 1}`}
            </span>
          </div>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "12px",
            flexWrap: "wrap",
          }}
        >
          <div className="tp-subtabs" style={{ paddingBottom: 0 }}>
            <button
              type="button"
              className={`tp-subtab-btn ${studioMode === "collection" ? "active" : ""}`}
              onClick={() => setStudioMode("collection")}
            >
              <BookOpen size={14} />
              Five-Book Collection (D1 CMS)
            </button>
            <button
              type="button"
              className={`tp-subtab-btn ${studioMode === "legacy" ? "active" : ""}`}
              onClick={() => setStudioMode("legacy")}
            >
              <Layers size={14} />
              Legacy Folio Inspector ({content?.sketchbook?.pages?.length || 0})
            </button>
          </div>

          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <button
              type="button"
              className="tp-btn"
              disabled={isSavingDraft || isPublishing || isLoadingSketchbook}
              onClick={() => onSaveDraft?.()}
            >
              <Save size={14} />
              {isSavingDraft ? "Saving Draft..." : "Save Sketchbook Draft"}
            </button>
            <button
              type="button"
              className="tp-btn"
              onClick={() => setIs3DPreviewOpen(true)}
            >
              <Eye size={14} />
              Preview 3D Draft
            </button>
            <button
              type="button"
              className="tp-btn tp-btn-accent"
              disabled={isPublishing || isSavingDraft || isLoadingSketchbook}
              onClick={() => onPublish?.()}
            >
              <Send size={14} />
              {isPublishing ? "Publishing..." : hasUnsavedChanges ? "Save & Publish Books" : "Publish Books"}
            </button>
          </div>
        </div>

        <div className="tp-field-hint" style={{ marginTop: "10px" }}>
          Draft v{draftMeta?.version || 0} (saved {formatShortTime(draftMeta?.updatedAt)}) ·{" "}
          Published v{publishedMeta?.version || 0} ({formatShortTime(publishedMeta?.publishedAt)})
        </div>
      </section>

      {/* Non-Destructive Legacy Sketchbook Migration Banner */}
      {studioMode === "collection" && legacyInspection.hasImportablePages && (
        <section
          className="tp-card"
          style={{
            background: "var(--studio-amber-bg)",
            borderColor: "#f59e0b",
            display: "flex",
            flexDirection: "column",
            gap: "10px",
          }}
        >
          <div className="tp-card-header" style={{ marginBottom: 0 }}>
            <div>
              <div className="tp-studio-brand-eyebrow" style={{ color: "var(--studio-amber)" }}>
                LEGACY SKETCHBOOK CONTENT AVAILABLE
              </div>
              <h3 className="tp-card-title" style={{ fontSize: "18px" }}>
                Import {legacyInspection.importablePages.length} Legacy Folios into D1 Draft?
              </h3>
              <p className="tp-card-desc" style={{ color: "#78350f" }}>
                Detected {legacyInspection.importablePages.length} folio(s) in{" "}
                <strong>{legacyInspection.sourceLabel}</strong> not yet placed in your five-book D1
                draft. Existing <code>localStorage</code> stays untouched and live public books do
                not change until you publish.
              </p>
            </div>
          </div>

          {legacyInspection.unmappedBase64Pages.length > 0 && (
            <div style={{ fontSize: "12px", color: "var(--studio-amber)" }}>
              <strong>Note on inline local blobs:</strong>{" "}
              {legacyInspection.unmappedBase64Pages.join(", ")} contain browser base64 data URIs and
              will import with empty image slots ready for Media Library assignment.
            </div>
          )}

          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
            <label style={{ fontSize: "12px", fontWeight: 600, color: "#78350f" }}>
              Target Book:
              <select
                className="tp-select"
                style={{ width: "auto", marginLeft: "8px" }}
                value={importTargetBookId}
                onChange={(e) => setImportTargetBookId(e.target.value)}
              >
                {books.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title}
                  </option>
                ))}
              </select>
            </label>

            {confirmLegacyImport ? (
              <>
                <button
                  type="button"
                  className="tp-btn tp-btn-primary"
                  onClick={handleExecuteLegacyImport}
                >
                  <Check size={14} />
                  Confirm Import to Draft
                </button>
                <button
                  type="button"
                  className="tp-btn"
                  onClick={() => setConfirmLegacyImport(false)}
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                className="tp-btn tp-btn-primary"
                onClick={() => setConfirmLegacyImport(true)}
              >
                <UploadCloud size={14} />
                Import Legacy Folios into Draft
              </button>
            )}

            <button
              type="button"
              className="tp-btn"
              onClick={() => {
                setLegacyDismissed(true);
                setConfirmLegacyImport(false);
              }}
            >
              Dismiss
            </button>
          </div>
        </section>
      )}

      {studioMode === "collection" ? (
        <>
          {/* Section A: Five-Book Overview Cards */}
          <section className="tp-card">
            <div className="tp-card-header">
              <div>
                <h3 className="tp-card-title" style={{ fontSize: "18px" }}>
                  The Five Homepage Books
                </h3>
                <p className="tp-card-desc">
                  Select a hardcover volume to edit its cover, carousel order, visibility, and
                  interior pages.
                </p>
              </div>
            </div>

            <div className="tp-book-grid">
              {books.map((book) => {
                const isSelected = book.id === activeBook.id;
                return (
                  <button
                    key={book.id}
                    type="button"
                    data-book-card={book.id}
                    onClick={() => {
                      setSelectedBookId(book.id);
                      setEditingPageId(null);
                      setConfirmDeletePageId(null);
                    }}
                    className="tp-card tp-card-interactive"
                    style={{
                      padding: "12px",
                      textAlign: "left",
                      cursor: "pointer",
                      background: isSelected ? "var(--studio-surface)" : "var(--studio-surface-soft)",
                      boxShadow: isSelected ? "0 0 0 2px var(--studio-ink)" : "none",
                      display: "flex",
                      flexDirection: "column",
                      gap: "8px",
                    }}
                  >
                    <div
                      style={{
                        aspectRatio: "210 / 280",
                        borderRadius: "7px",
                        overflow: "hidden",
                        background: book.coverColor,
                        position: "relative",
                        border: "1px solid var(--studio-border)",
                      }}
                    >
                      <img
                        src={book.cover || book.fallbackCover}
                        onError={(e) => {
                          if (book.fallbackCover && e.currentTarget.src !== book.fallbackCover) {
                            e.currentTarget.src = book.fallbackCover;
                          }
                        }}
                        alt={book.title}
                        style={{ width: "100%", height: "100%", objectFit: "cover" }}
                      />
                      <span
                        className="tp-pill"
                        style={{ position: "absolute", top: "6px", left: "6px", fontSize: "9.5px" }}
                      >
                        Slide #{book.displayOrder}
                      </span>
                    </div>

                    <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--studio-ink)" }}>
                      {book.title}
                    </div>

                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                      <span className={`tp-pill ${book.published ? "success" : "neutral"}`}>
                        {book.published ? <Eye size={10} /> : <EyeOff size={10} />}
                        {book.published ? "Visible" : "Hidden"}
                      </span>
                      <span className="tp-field-hint">
                        {(book.pages || []).length} {(book.pages || []).length === 1 ? "page" : "pages"}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Sections B, C & D: Active Book Editor Workspace */}
          <div className="tp-split-workspace">
            <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
              {/* Subtab Switcher: Pages Management vs Book Settings */}
              <section className="tp-card" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                <div className="tp-card-header" style={{ marginBottom: 0 }}>
                  <div>
                    <span className="tp-studio-brand-eyebrow">EDITING VOLUME · #{activeBook.displayOrder}</span>
                    <h3 className="tp-card-title">{activeBook.title}</h3>
                  </div>

                  <div className="tp-subtabs" style={{ paddingBottom: 0 }}>
                    <button
                      type="button"
                      className={`tp-subtab-btn ${bookSubTab === "pages" ? "active" : ""}`}
                      onClick={() => setBookSubTab("pages")}
                    >
                      Interior Pages ({activePages.length})
                    </button>
                    <button
                      type="button"
                      className={`tp-subtab-btn ${bookSubTab === "settings" ? "active" : ""}`}
                      onClick={() => setBookSubTab("settings")}
                    >
                      Book Settings &amp; Cover
                    </button>
                  </div>
                </div>

                {/* B. Book Settings Workspace */}
                {bookSubTab === "settings" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                    <div className="tp-grid-2">
                      <div className="tp-field-group">
                        <label className="tp-label" htmlFor="book-edit-title">
                          Book Title
                        </label>
                        <input
                          id="book-edit-title"
                          type="text"
                          className="tp-input"
                          maxLength={140}
                          value={activeBook.title || ""}
                          onChange={(e) => handleBookFieldChange("title", e.target.value)}
                        />
                      </div>

                      <div className="tp-field-group">
                        <label className="tp-label" htmlFor="book-edit-subtitle">
                          Subtitle / Endpaper Caption
                        </label>
                        <input
                          id="book-edit-subtitle"
                          type="text"
                          className="tp-input"
                          maxLength={240}
                          value={activeBook.subtitle || ""}
                          onChange={(e) => handleBookFieldChange("subtitle", e.target.value)}
                        />
                      </div>
                    </div>

                    <div className="tp-field-group">
                      <label className="tp-label" htmlFor="book-edit-desc">
                        Description
                      </label>
                      <textarea
                        id="book-edit-desc"
                        className="tp-textarea"
                        style={{ minHeight: "84px" }}
                        maxLength={2500}
                        placeholder="Editorial overview of this volume..."
                        value={activeBook.description || ""}
                        onChange={(e) => handleBookFieldChange("description", e.target.value)}
                      />
                    </div>

                    <div className="tp-grid-2">
                      <div className="tp-field-group">
                        <label className="tp-label" htmlFor="book-edit-order">
                          Carousel Display Order (1–5)
                        </label>
                        <select
                          id="book-edit-order"
                          className="tp-select"
                          value={activeBook.displayOrder}
                          onChange={(e) => handleBookDisplayOrderChange(e.target.value)}
                        >
                          {[1, 2, 3, 4, 5].map((n) => (
                            <option key={n} value={n}>
                              Slide #{n} {n === 1 ? "(Default Center Focus)" : ""}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="tp-field-group">
                        <span className="tp-label">Public Carousel Visibility</span>
                        <button
                          type="button"
                          id="book-toggle-visibility"
                          className={`tp-btn ${activeBook.published ? "tp-btn-primary" : ""}`}
                          onClick={() => handleBookFieldChange("published", !activeBook.published)}
                        >
                          {activeBook.published ? <Eye size={14} /> : <EyeOff size={14} />}
                          {activeBook.published ? "Published (Visible on Site)" : "Hidden (Draft Only)"}
                        </button>
                      </div>
                    </div>

                    {/* Cover Artwork Assignment (Media Library Integration) */}
                    <div
                      className="tp-card"
                      style={{
                        background: "var(--studio-surface-soft)",
                        padding: "14px",
                        display: "flex",
                        flexDirection: "column",
                        gap: "10px",
                      }}
                    >
                      <div className="tp-label">Hardcover Artwork (ImageKit &amp; Media Library)</div>
                      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                        <button
                          type="button"
                          className="tp-btn tp-btn-primary"
                          onClick={() =>
                            setMediaPickerState({
                              open: true,
                              mode: "cover",
                              title: `Select Cover for ${activeBook.title}`,
                              defaultFolder: activeBook.assetFolder || "all",
                              currentUrl: activeBook.cover || "",
                            })
                          }
                        >
                          <ImageIcon size={14} />
                          Choose Cover from Media Library
                        </button>
                        <button
                          type="button"
                          className="tp-btn"
                          onClick={() => {
                            const curated = BASE_BOOK_MAP.get(activeBook.id);
                            if (!curated) return;
                            mutateActiveBook((book) => ({
                              ...book,
                              cover: curated.cover,
                              coverImage: curated.cover,
                              coverMediaId: null,
                            }));
                            triggerNotice("Restored curated hardcover artwork in draft.", "info");
                          }}
                        >
                          <RotateCcw size={13} />
                          Revert Curated Cover
                        </button>
                      </div>

                      <input
                        id="book-edit-cover-url"
                        type="text"
                        className="tp-input"
                        placeholder="https://ik.imagekit.io/thetintedpass/..."
                        value={activeBook.cover || ""}
                        onChange={(e) => handleBookFieldChange("cover", e.target.value)}
                      />
                      {activeBook.cover && !isSafeSketchbookUrl(activeBook.cover) && (
                        <span style={{ fontSize: "12px", color: "var(--studio-crimson)" }}>
                          Enter a valid HTTPS ImageKit URL or relative path.
                        </span>
                      )}

                      <div className="tp-field-hint">
                        <Folder size={12} style={{ verticalAlign: "middle", marginRight: "4px" }} />
                        ID: <code>{activeBook.id}</code> · Folder:{" "}
                        <code>{activeBook.assetFolder}</code> · Updated:{" "}
                        {formatShortTime(activeBook.updatedAt)}
                      </div>
                    </div>
                  </div>
                )}

                {/* C & D. Interior Pages Management & Page Editor */}
                {bookSubTab === "pages" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                      <p className="tp-card-desc" style={{ margin: 0 }}>
                        Reorder pages by dragging rows or using Up/Down buttons. Empty books fall
                        back cleanly to blank cotton rag spreads in the 3D reader.
                      </p>
                      <button type="button" className="tp-btn tp-btn-primary" onClick={handleAddPage}>
                        <Plus size={14} />
                        Add Page
                      </button>
                    </div>

                    {activePages.length === 0 ? (
                      <div
                        style={{
                          padding: "28px 16px",
                          textAlign: "center",
                          border: "1px dashed var(--studio-border-strong)",
                          borderRadius: "10px",
                          background: "var(--studio-surface-soft)",
                        }}
                      >
                        <p className="tp-card-desc" style={{ margin: "0 0 10px 0" }}>
                          No custom pages added to <strong>{activeBook.title}</strong> yet. The 3D
                          reader displays blank archival cotton rag sheets by default.
                        </p>
                        <button type="button" className="tp-btn tp-btn-primary" onClick={handleAddPage}>
                          <Plus size={14} />
                          Create First Page
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                        {activePages.map((page, idx) => {
                          const isEditing = editingPageId === page.id;
                          const thumb = page.imageUrl || page.image;
                          return (
                            <div
                              key={page.id}
                              draggable
                              data-page-row={page.id}
                              onDragStart={() => setDragIndex(idx)}
                              onDragOver={(e) => e.preventDefault()}
                              onDrop={() => {
                                if (dragIndex !== null && dragIndex !== idx) {
                                  handleMovePage(dragIndex, idx);
                                }
                                setDragIndex(null);
                              }}
                              style={{
                                borderRadius: "16px",
                                padding: "12px 14px",
                                background: isEditing ? "var(--studio-surface)" : "var(--studio-surface-soft)",
                                boxShadow: isEditing ? "0 0 0 2px var(--studio-ink)" : "none",
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                gap: "10px",
                                flexWrap: "wrap",
                              }}
                            >
                              <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0, flex: "1 1 210px" }}>
                                <GripVertical size={15} color="var(--studio-ink-muted)" style={{ flexShrink: 0, cursor: "grab" }} />
                                <div
                                  style={{
                                    width: "44px",
                                    height: "54px",
                                    borderRadius: "6px",
                                    overflow: "hidden",
                                    border: "1px solid var(--studio-border)",
                                    background: "#f8f4ea",
                                    flexShrink: 0,
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                  }}
                                >
                                  {thumb ? (
                                    <img
                                      src={thumb}
                                      alt={page.title}
                                      style={{ width: "100%", height: "100%", objectFit: "cover" }}
                                    />
                                  ) : (
                                    <span style={{ fontSize: "9px", color: "var(--studio-ink-muted)" }}>
                                      §{idx + 1}
                                    </span>
                                  )}
                                </div>
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ fontSize: "13px", fontWeight: 600, wordBreak: "break-word" }}>
                                    {idx + 1}. {page.title || "Untitled Page"}
                                  </div>
                                  <div className="tp-field-hint">
                                    {page.pageType || page.template || "full_artwork"} ·{" "}
                                    {page.location || "No location"}
                                  </div>
                                </div>
                              </div>

                              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
                                <button
                                  type="button"
                                  className={`tp-pill ${page.published ? "success" : "neutral"}`}
                                  style={{ cursor: "pointer" }}
                                  onClick={() => handleTogglePagePublished(page.id)}
                                  title="Toggle page visibility"
                                >
                                  {page.published ? <Eye size={11} /> : <EyeOff size={11} />}
                                  {page.published ? "Published" : "Hidden"}
                                </button>

                                <button
                                  type="button"
                                  className="tp-btn"
                                  style={{ minHeight: "32px", padding: "4px 8px" }}
                                  disabled={idx === 0}
                                  onClick={() => handleMovePage(idx, idx - 1)}
                                  aria-label={`Move ${page.title} up`}
                                >
                                  <ArrowUp size={13} />
                                </button>
                                <button
                                  type="button"
                                  className="tp-btn"
                                  style={{ minHeight: "32px", padding: "4px 8px" }}
                                  disabled={idx === activePages.length - 1}
                                  onClick={() => handleMovePage(idx, idx + 1)}
                                  aria-label={`Move ${page.title} down`}
                                >
                                  <ArrowDown size={13} />
                                </button>
                                <button
                                  type="button"
                                  className="tp-btn"
                                  style={{ minHeight: "32px", padding: "4px 10px" }}
                                  onClick={() => setPreviewPageItem(page)}
                                >
                                  Preview
                                </button>
                                <button
                                  type="button"
                                  className="tp-btn tp-btn-primary"
                                  style={{ minHeight: "32px", padding: "4px 10px" }}
                                  onClick={() => setEditingPageId(isEditing ? null : page.id)}
                                >
                                  {isEditing ? "Done" : "Edit"}
                                </button>
                                <button
                                  type="button"
                                  className="tp-btn"
                                  style={{ minHeight: "32px", padding: "4px 8px" }}
                                  onClick={() => handleDuplicatePage(page)}
                                  aria-label={`Duplicate ${page.title}`}
                                >
                                  <Copy size={13} />
                                </button>
                                {confirmDeletePageId === page.id ? (
                                  <>
                                    <button
                                      type="button"
                                      className="tp-btn tp-btn-danger"
                                      style={{ minHeight: "32px", padding: "4px 10px" }}
                                      onClick={() => handleDeletePage(page.id)}
                                    >
                                      Confirm
                                    </button>
                                    <button
                                      type="button"
                                      className="tp-btn"
                                      style={{ minHeight: "32px", padding: "4px 8px" }}
                                      onClick={() => setConfirmDeletePageId(null)}
                                    >
                                      Cancel
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    className="tp-btn tp-btn-danger"
                                    style={{ minHeight: "32px", padding: "4px 8px" }}
                                    onClick={() => setConfirmDeletePageId(page.id)}
                                    aria-label={`Delete ${page.title}`}
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* D. Active Page Detail Editor */}
                    {editingPage && (
                      <div
                        className="tp-card"
                        data-editing-page={editingPage.id}
                        style={{
                          background: "var(--studio-surface-soft)",
                          boxShadow: "0 0 0 1.5px var(--studio-ink)",
                          display: "flex",
                          flexDirection: "column",
                          gap: "12px",
                        }}
                      >
                        <div className="tp-card-header" style={{ marginBottom: 0 }}>
                          <div>
                            <div className="tp-studio-brand-eyebrow">EDITING PAGE #{editingPage.order}</div>
                            <h4 className="tp-card-title" style={{ fontSize: "17px" }}>
                              {editingPage.title || "Untitled Page"}
                            </h4>
                          </div>
                          <button
                            type="button"
                            className="tp-btn"
                            onClick={() => setEditingPageId(null)}
                          >
                            Close Editor
                          </button>
                        </div>

                        <div className="tp-grid-2">
                          <div className="tp-field-group">
                            <label className="tp-label" htmlFor="page-edit-title">
                              Page Title
                            </label>
                            <input
                              id="page-edit-title"
                              type="text"
                              className="tp-input"
                              maxLength={180}
                              value={editingPage.title || ""}
                              onChange={(e) => updateEditingPage({ title: e.target.value })}
                            />
                          </div>

                          <div className="tp-field-group">
                            <label className="tp-label" htmlFor="page-edit-type">
                              Page Layout / Type
                            </label>
                            <select
                              id="page-edit-type"
                              className="tp-select"
                              value={editingPage.pageType || editingPage.template || "full_artwork"}
                              onChange={(e) =>
                                updateEditingPage({
                                  pageType: e.target.value,
                                  template: e.target.value,
                                  isBlank: e.target.value === "blank_cotton",
                                  fullBleed: e.target.value === "full_artwork",
                                })
                              }
                            >
                              {SKETCHBOOK_PAGE_TYPES.map((tpl) => (
                                <option key={tpl.id} value={tpl.id}>
                                  {tpl.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <label
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "8px",
                            fontSize: "13px",
                            fontWeight: 500,
                            cursor: "pointer",
                            userSelect: "none",
                          }}
                        >
                          <input
                            id="page-edit-fullbleed"
                            type="checkbox"
                            checked={editingPage.fullBleed !== false}
                            onChange={(e) => updateEditingPage({ fullBleed: e.target.checked })}
                          />
                          <span>Full-bleed artwork (fill page edge-to-edge with zero margins)</span>
                        </label>

                        <div className="tp-grid-3">
                          <div className="tp-field-group">
                            <label className="tp-label" htmlFor="page-edit-location">
                              Location
                            </label>
                            <input
                              id="page-edit-location"
                              type="text"
                              className="tp-input"
                              maxLength={180}
                              value={editingPage.location || ""}
                              onChange={(e) => updateEditingPage({ location: e.target.value })}
                            />
                          </div>
                          <div className="tp-field-group">
                            <label className="tp-label" htmlFor="page-edit-date">
                              Day / Date
                            </label>
                            <input
                              id="page-edit-date"
                              type="text"
                              className="tp-input"
                              maxLength={100}
                              value={editingPage.date || ""}
                              onChange={(e) => updateEditingPage({ date: e.target.value })}
                            />
                          </div>
                          <div className="tp-field-group">
                            <label className="tp-label" htmlFor="page-edit-credits">
                              Credits / Medium
                            </label>
                            <input
                              id="page-edit-credits"
                              type="text"
                              className="tp-input"
                              maxLength={240}
                              value={editingPage.credits || ""}
                              onChange={(e) => updateEditingPage({ credits: e.target.value })}
                            />
                          </div>
                        </div>

                        <div className="tp-field-group">
                          <label className="tp-label" htmlFor="page-edit-caption">
                            Folio Caption
                          </label>
                          <input
                            id="page-edit-caption"
                            type="text"
                            className="tp-input"
                            maxLength={500}
                            value={editingPage.caption || ""}
                            onChange={(e) => updateEditingPage({ caption: e.target.value })}
                          />
                        </div>

                        <div className="tp-field-group">
                          <label className="tp-label" htmlFor="page-edit-text">
                            Page Text / Narrative
                          </label>
                          <textarea
                            id="page-edit-text"
                            className="tp-textarea"
                            style={{ minHeight: "88px" }}
                            maxLength={8000}
                            value={editingPage.text || ""}
                            onChange={(e) => updateEditingPage({ text: e.target.value })}
                          />
                        </div>

                        {/* Main Page Image via Media Library */}
                        <div className="tp-field-group">
                          <span className="tp-label">Main Artwork / Photograph</span>
                          {(editingPage.imageUrl || editingPage.image) && (
                            <div className="tp-image-preview-frame" style={{ aspectRatio: "16 / 9", maxHeight: "200px" }}>
                              <img
                                src={editingPage.imageUrl || editingPage.image}
                                alt={editingPage.title}
                              />
                            </div>
                          )}
                          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                            <button
                              type="button"
                              className="tp-btn tp-btn-primary"
                              onClick={() =>
                                setMediaPickerState({
                                  open: true,
                                  mode: "pageMain",
                                  title: `Select Image for ${editingPage.title}`,
                                  defaultFolder: activeBook.assetFolder || "all",
                                  currentUrl: editingPage.imageUrl || editingPage.image || "",
                                })
                              }
                            >
                              <ImageIcon size={14} />
                              Select from Media Library
                            </button>
                            {(editingPage.imageUrl || editingPage.image) && (
                              <button
                                type="button"
                                className="tp-btn"
                                onClick={() =>
                                  updateEditingPage({ imageUrl: null, image: null, imageMediaId: null })
                                }
                              >
                                Clear Image
                              </button>
                            )}
                          </div>
                          <input
                            id="page-edit-image-url"
                            type="text"
                            className="tp-input"
                            placeholder="https://ik.imagekit.io/thetintedpass/... or /editorial/..."
                            value={editingPage.imageUrl || editingPage.image || ""}
                            onChange={(e) => {
                              const val = e.target.value.trim();
                              updateEditingPage({
                                imageUrl: val || null,
                                image: val || null,
                                isBlank: val ? false : editingPage.isBlank,
                              });
                            }}
                          />
                        </div>

                        {/* Additional Images Support */}
                        <div className="tp-field-group">
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                            <span className="tp-label">
                              Additional Study Images ({(editingPage.additionalImages || []).length}/6)
                            </span>
                            <button
                              type="button"
                              className="tp-btn"
                              disabled={(editingPage.additionalImages || []).length >= 6}
                              onClick={() =>
                                setMediaPickerState({
                                  open: true,
                                  mode: "pageAdditional",
                                  title: `Add Study Image to ${editingPage.title}`,
                                  defaultFolder: activeBook.assetFolder || "all",
                                  currentUrl: "",
                                })
                              }
                            >
                              <Plus size={13} />
                              Add Study Image
                            </button>
                          </div>

                          {(editingPage.additionalImages || []).length > 0 && (
                            <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
                              {editingPage.additionalImages.map((extra, extraIdx) => (
                                <div
                                  key={extra.id || extraIdx}
                                  style={{
                                    width: "120px",
                                    border: "1px solid var(--studio-border)",
                                    borderRadius: "8px",
                                    padding: "6px",
                                    background: "var(--studio-surface)",
                                    display: "flex",
                                    flexDirection: "column",
                                    gap: "6px",
                                  }}
                                >
                                  <div className="tp-image-preview-frame" style={{ aspectRatio: "4 / 3" }}>
                                    <img src={extra.url} alt={`Study ${extraIdx + 1}`} />
                                  </div>
                                  <button
                                    type="button"
                                    className="tp-btn tp-btn-danger"
                                    style={{ minHeight: "26px", padding: "2px 6px", fontSize: "11px" }}
                                    onClick={() => {
                                      const nextAdditional = editingPage.additionalImages.filter(
                                        (_, idx) => idx !== extraIdx
                                      );
                                      updateEditingPage({
                                        additionalImages: nextAdditional,
                                        secondaryImage: nextAdditional[0]?.url || null,
                                      });
                                    }}
                                  >
                                    Remove
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </section>
            </div>

            {/* Right Column: Live Hardcover Binding & Active Page Preview */}
            <aside className="tp-preview-pane">
              <span className="tp-studio-brand-eyebrow">BOOK &amp; BINDING PREVIEW</span>
              <h3 className="tp-card-title">{activeBook.title}</h3>
              {activeBook.subtitle && (
                <div className="tp-field-hint" style={{ marginTop: "-6px" }}>
                  {activeBook.subtitle}
                </div>
              )}

              <div
                style={{
                  width: "210px",
                  maxWidth: "100%",
                  margin: "0 auto",
                  aspectRatio: "210 / 297",
                  borderRadius: "8px",
                  overflow: "hidden",
                  boxShadow: "0 14px 30px rgba(0,0,0,0.14)",
                  border: "1px solid var(--studio-border)",
                  background: activeBook.coverColor,
                }}
              >
                <img
                  src={activeBook.cover || activeBook.fallbackCover}
                  alt={activeBook.title}
                  style={{ width: "100%", height: "100%", objectFit: "cover" }}
                />
              </div>

              <div style={{ display: "flex", gap: "10px", justifyContent: "center", flexWrap: "wrap", fontSize: "11.5px" }}>
                <span className={`tp-pill ${activeBook.published ? "success" : "neutral"}`}>
                  {activeBook.published ? "Visible on Carousel" : "Hidden in Draft"}
                </span>
                <span className="tp-pill neutral">Slide #{activeBook.displayOrder}</span>
              </div>

              {editingPage && (
                <div
                  className="tp-card"
                  style={{
                    background: "#fbf8f0",
                    borderColor: "#dfd6c4",
                    padding: editingPage.fullBleed !== false && (editingPage.imageUrl || editingPage.image) ? 0 : "12px",
                    overflow: "hidden",
                    marginTop: "6px",
                  }}
                >
                  {!(editingPage.fullBleed !== false && (editingPage.imageUrl || editingPage.image)) && (
                    <div className="tp-studio-brand-eyebrow" style={{ marginBottom: "8px" }}>
                      LIVE FOLIO PREVIEW
                    </div>
                  )}
                  {(editingPage.imageUrl || editingPage.image) && (
                    <div
                      className="tp-image-preview-frame"
                      style={{
                        aspectRatio: "210 / 297",
                        borderRadius: editingPage.fullBleed !== false ? 0 : "10px",
                        marginBottom: editingPage.fullBleed !== false ? 0 : "8px",
                      }}
                    >
                      <img
                        src={editingPage.imageUrl || editingPage.image}
                        alt={editingPage.title}
                        style={{ width: "100%", height: "100%", objectFit: "cover" }}
                      />
                    </div>
                  )}
                  {!(editingPage.fullBleed !== false && (editingPage.imageUrl || editingPage.image)) && (
                    <>
                      <div style={{ fontFamily: "var(--font-serif)", fontSize: "15px", fontWeight: 600 }}>
                        {editingPage.title}
                      </div>
                      {editingPage.caption && (
                        <div style={{ fontSize: "11.5px", color: "#5c5448", marginTop: "4px" }}>
                          {editingPage.caption}
                        </div>
                      )}
                      {editingPage.text && (
                        <div style={{ fontSize: "11.5px", color: "#334155", marginTop: "6px", lineHeight: 1.5 }}>
                          {editingPage.text}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </aside>
          </div>
        </>
      ) : (
        /* Preserved Legacy Folio Inspector */
        <SketchbookAdmin triggerNotice={triggerNotice} />
      )}

      {/* Media Library Picker Modal (Shared with Phase 2B Assets) */}
      <MediaPickerModal
        isOpen={mediaPickerState.open}
        onClose={() => setMediaPickerState((s) => ({ ...s, open: false }))}
        onSelect={handleMediaSelection}
        mediaAssets={mediaAssets}
        defaultFolder={mediaPickerState.defaultFolder}
        title={mediaPickerState.title}
        currentUrl={mediaPickerState.currentUrl}
      />

      {/* Single Page Quick Preview Modal */}
      {previewPageItem && (
        <div className="tp-modal-backdrop" role="dialog" aria-modal="true" aria-label="Page Content Preview">
          <div className="tp-modal-sheet" style={{ maxWidth: "580px" }}>
            <div className="tp-sheet-handle" aria-hidden="true" />
            <div className="tp-modal-header">
              <div>
                <div className="tp-studio-brand-eyebrow">
                  {activeBook.title} · FOLIO §{previewPageItem.order}
                </div>
                <h3 className="tp-card-title">{previewPageItem.title}</h3>
              </div>
              <button
                type="button"
                className="tp-btn"
                onClick={() => setPreviewPageItem(null)}
                aria-label="Close page preview"
              >
                <X size={16} />
              </button>
            </div>
            <div
              className="tp-modal-body"
              style={{
                background: "#fbf8f0",
                borderRadius: "10px",
                padding:
                  previewPageItem.fullBleed !== false && (previewPageItem.imageUrl || previewPageItem.image)
                    ? 0
                    : "18px",
                overflow: "hidden",
              }}
            >
              {(previewPageItem.imageUrl || previewPageItem.image) && (
                <div
                  className="tp-image-preview-frame"
                  style={{
                    aspectRatio: "210 / 297",
                    maxHeight: "72vh",
                    margin: "0 auto",
                    borderRadius: previewPageItem.fullBleed !== false ? 0 : "10px",
                  }}
                >
                  <img
                    src={previewPageItem.imageUrl || previewPageItem.image}
                    alt={previewPageItem.title}
                    style={{ width: "100%", height: "100%", objectFit: "cover" }}
                  />
                </div>
              )}
              {!(previewPageItem.fullBleed !== false && (previewPageItem.imageUrl || previewPageItem.image)) && (
                <>
                  <div style={{ fontSize: "13px", color: "var(--studio-ink-secondary)" }}>
                    {[previewPageItem.location, previewPageItem.date, previewPageItem.credits]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                  {previewPageItem.caption && (
                    <p style={{ margin: 0, fontStyle: "italic", fontSize: "13px" }}>
                      {previewPageItem.caption}
                    </p>
                  )}
                  {previewPageItem.text && (
                    <p style={{ margin: 0, fontSize: "13.5px", lineHeight: 1.65 }}>
                      {previewPageItem.text}
                    </p>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Full Live 3D Draft Preview Modal (Renders the exact Homepage 3D Carousel fed with Draft data) */}
      {is3DPreviewOpen && (
        <div
          className="tp-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="3D Sketchbook Draft Preview"
        >
          <div className="tp-modal-sheet" style={{ maxWidth: "1060px" }}>
            <div className="tp-sheet-handle" aria-hidden="true" />
            <div className="tp-modal-header">
              <div>
                <div className="tp-studio-brand-eyebrow">
                  LIVE 3D CAROUSEL DRAFT PREVIEW · Draft v{draftMeta?.version || 0} (vs Published v
                  {publishedMeta?.version || 0})
                </div>
                <h3 className="tp-card-title">Interactive Five-Book Draft Preview</h3>
              </div>
              <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className={`tp-btn ${previewIncludeHidden ? "tp-btn-primary" : ""}`}
                  onClick={() => setPreviewIncludeHidden((v) => !v)}
                >
                  {previewIncludeHidden ? <Eye size={13} /> : <EyeOff size={13} />}
                  {previewIncludeHidden ? "Showing Hidden Drafts Too" : "Showing Published-Only Filter"}
                </button>
                <button
                  type="button"
                  className="tp-btn"
                  onClick={() => setIs3DPreviewOpen(false)}
                  aria-label="Close 3D preview"
                >
                  <X size={16} />
                </button>
              </div>
            </div>
            <div className="tp-modal-body" style={{ minHeight: "480px", overflow: "hidden" }}>
              <Sketchbook bookSettings={normalizedDraft} allowUnpublished={previewIncludeHidden} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
