import { useEffect, useState } from "react";
import { Check, Copy, KeyRound, RefreshCw, RotateCcw, Save, ShieldCheck, ShieldOff } from "lucide-react";
import {
  disableAdminMfa,
  fetchAdminMfaStatus,
  regenerateAdminRecoveryCodes,
} from "../../lib/adminAuth";

const VERIFIED_STUDIO_EMAIL = "thetintedpass@gmail.com";
const VERIFIED_STUDIO_PHONE = "+91 7051490997";

function buildWhatsAppPreview(whatsappNumber, customLink) {
  if (typeof customLink === "string" && customLink.trim().startsWith("https://")) {
    return customLink.trim();
  }
  const digits = String(whatsappNumber || VERIFIED_STUDIO_PHONE).replace(/[^0-9]/g, "");
  return digits.length >= 7 ? `https://wa.me/${digits}` : "https://wa.me/917051490997";
}

export default function WebsiteSettings({
  content,
  hasUnsavedChanges,
  isSavingDraft,
  updateDraftFields,
  onSaveDraft,
  triggerNotice,
  onMfaDisabled,
}) {
  const [confirmReset, setConfirmReset] = useState(false);
  const [mfaStatus, setMfaStatus] = useState({
    loading: true,
    mfaEnabled: true,
    remaining: null,
    total: 10,
    error: "",
  });
  const [mfaPanelMode, setMfaPanelMode] = useState("idle"); // idle | regen | disable | show_codes
  const [mfaPassword, setMfaPassword] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaActionError, setMfaActionError] = useState("");
  const [newRecoveryCodes, setNewRecoveryCodes] = useState([]);
  const [copiedCodes, setCopiedCodes] = useState(false);

  useEffect(() => {
    let active = true;
    fetchAdminMfaStatus()
      .then((res) => {
        if (!active) return;
        setMfaStatus({
          loading: false,
          mfaEnabled: Boolean(res.mfaEnabled),
          remaining: typeof res.recoveryCodesRemaining === "number" ? res.recoveryCodesRemaining : 0,
          total: typeof res.recoveryCodesTotal === "number" ? res.recoveryCodesTotal : 10,
          error: "",
        });
      })
      .catch(() => {
        if (!active) return;
        setMfaStatus((prev) => ({
          ...prev,
          loading: false,
          error: "Unable to load live MFA status right now.",
        }));
      });
    return () => {
      active = false;
    };
  }, []);

  const patch = (field, value) => {
    setConfirmReset(false);
    updateDraftFields({ [field]: value });
  };

  const handleSaveSubmit = async (e) => {
    e.preventDefault();
    await onSaveDraft();
  };

  const handleRestoreDefaults = () => {
    updateDraftFields({
      contactEmail: VERIFIED_STUDIO_EMAIL,
      contactPhone: VERIFIED_STUDIO_PHONE,
      whatsappNumber: VERIFIED_STUDIO_PHONE,
      whatsappLink: "",
      contactAddress: "Old Town Heritage Precinct, Leh, Ladakh 194101",
      instagramHandle: "@thetintedpass",
      seasonalLabel: "ATELIER SEASON 2026",
      geoStrip: "LADAKH, TRANS-HIMALAYAS · 34°09′09″ N, 77°34′30″ E · 3,500M - 5,360M",
      headerWordmark: "TTHE TINTED PASS",
    });
    setConfirmReset(false);
    triggerNotice(
      "Restored verified defaults into the editor draft. Click Save Draft to persist to D1.",
      "info"
    );
  };

  const contactEmail = content.contactEmail ?? VERIFIED_STUDIO_EMAIL;
  const contactPhone = content.contactPhone ?? VERIFIED_STUDIO_PHONE;
  const whatsappNumber = content.whatsappNumber ?? VERIFIED_STUDIO_PHONE;
  const waUrl = buildWhatsAppPreview(whatsappNumber, content.whatsappLink);
  const telDigits = String(contactPhone || VERIFIED_STUDIO_PHONE).replace(/[^0-9+]/g, "");

  const resetMfaInputs = () => {
    setMfaPassword("");
    setMfaCode("");
    setMfaActionError("");
    setCopiedCodes(false);
  };

  const handleRegenerateCodes = async (e) => {
    e.preventDefault();
    if (mfaBusy) return;
    setMfaActionError("");
    setMfaBusy(true);
    try {
      const pw = mfaPassword;
      const code = mfaCode;
      setMfaPassword("");
      setMfaCode("");
      const res = await regenerateAdminRecoveryCodes({ currentPassword: pw, code });
      setNewRecoveryCodes(res.recoveryCodes || []);
      setMfaStatus((prev) => ({
        ...prev,
        remaining: res.recoveryCodesRemaining ?? 10,
        total: res.recoveryCodesTotal ?? 10,
      }));
      setMfaPanelMode("show_codes");
      triggerNotice("Generated 10 fresh single-use recovery codes. Previous recovery codes are void.", "success");
    } catch (err) {
      setMfaActionError(err?.message || "Failed to regenerate recovery codes.");
    } finally {
      setMfaBusy(false);
    }
  };

  const handleDisableMfa = async (e) => {
    e.preventDefault();
    if (mfaBusy) return;
    setMfaActionError("");
    setMfaBusy(true);
    try {
      const pw = mfaPassword;
      const code = mfaCode;
      setMfaPassword("");
      setMfaCode("");
      await disableAdminMfa({ currentPassword: pw, code });
      if (typeof onMfaDisabled === "function") {
        onMfaDisabled("Two-factor authentication was disabled. Sign in again to enroll a new authenticator.");
      }
    } catch (err) {
      setMfaActionError(err?.message || "Unable to disable MFA.");
    } finally {
      setMfaBusy(false);
    }
  };

  const handleCopyRecoveryCodes = async () => {
    if (!newRecoveryCodes.length) return;
    try {
      await navigator.clipboard.writeText(newRecoveryCodes.join("\n"));
      setCopiedCodes(true);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
      <form onSubmit={handleSaveSubmit} style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
      <div className="tp-split-workspace">
        <div className="tp-card" style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <div className="tp-card-header" style={{ marginBottom: 0 }}>
            <div>
              <h2 className="tp-card-title">Studio Contact &amp; Global Identity</h2>
              <p className="tp-card-desc">
                Shared contact channels and navigation frame copy persisted to Cloudflare D1 on Save Draft.
              </p>
            </div>
            {hasUnsavedChanges && <span className="tp-pill warning">Unsaved Changes</span>}
          </div>

          <div className="tp-grid-2">
            <div className="tp-field-group">
              <label className="tp-label" htmlFor="ws-contact-email">
                Contact Email
              </label>
              <input
                id="ws-contact-email"
                type="email"
                className="tp-input"
                value={contactEmail}
                onChange={(e) => patch("contactEmail", e.target.value)}
              />
            </div>

            <div className="tp-field-group">
              <label className="tp-label" htmlFor="ws-contact-phone">
                Studio Phone
              </label>
              <input
                id="ws-contact-phone"
                type="text"
                className="tp-input"
                value={contactPhone}
                onChange={(e) => patch("contactPhone", e.target.value)}
              />
            </div>

            <div className="tp-field-group">
              <label className="tp-label" htmlFor="ws-whatsapp-number">
                WhatsApp Number
              </label>
              <input
                id="ws-whatsapp-number"
                type="text"
                className="tp-input"
                value={whatsappNumber}
                onChange={(e) => patch("whatsappNumber", e.target.value)}
              />
            </div>

            <div className="tp-field-group">
              <label className="tp-label" htmlFor="ws-instagram">
                Instagram Handle
              </label>
              <input
                id="ws-instagram"
                type="text"
                className="tp-input"
                value={content.instagramHandle || ""}
                onChange={(e) => patch("instagramHandle", e.target.value)}
              />
            </div>
          </div>

          <div className="tp-field-group">
            <label className="tp-label" htmlFor="ws-whatsapp-link">
              Optional Custom WhatsApp URL Override
            </label>
            <input
              id="ws-whatsapp-link"
              type="url"
              className="tp-input"
              placeholder="Leave empty to auto-generate from WhatsApp Number above"
              value={content.whatsappLink || ""}
              onChange={(e) => patch("whatsappLink", e.target.value)}
            />
          </div>

          <div className="tp-field-group">
            <label className="tp-label" htmlFor="ws-address">
              Studio Heritage Address
            </label>
            <input
              id="ws-address"
              type="text"
              className="tp-input"
              value={content.contactAddress || ""}
              onChange={(e) => patch("contactAddress", e.target.value)}
            />
          </div>

          <hr style={{ border: "none", borderTop: "1px solid var(--studio-border)", margin: "4px 0" }} />

          <div className="tp-grid-2">
            <div className="tp-field-group">
              <label className="tp-label" htmlFor="ws-season">
                Header Seasonal Label
              </label>
              <input
                id="ws-season"
                type="text"
                className="tp-input"
                value={content.seasonalLabel || ""}
                onChange={(e) => patch("seasonalLabel", e.target.value)}
              />
            </div>

            <div className="tp-field-group">
              <label className="tp-label" htmlFor="ws-wordmark">
                Header Wordmark
              </label>
              <input
                id="ws-wordmark"
                type="text"
                className="tp-input"
                value={content.headerWordmark || ""}
                onChange={(e) => patch("headerWordmark", e.target.value)}
              />
            </div>
          </div>

          <div className="tp-field-group">
            <label className="tp-label" htmlFor="ws-geo">
              Bottom Geographical Strip
            </label>
            <input
              id="ws-geo"
              type="text"
              className="tp-input"
              value={content.geoStrip || ""}
              onChange={(e) => patch("geoStrip", e.target.value)}
            />
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", gap: "10px", flexWrap: "wrap", paddingTop: "6px" }}>
            {confirmReset ? (
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button type="button" className="tp-btn tp-btn-danger" onClick={handleRestoreDefaults}>
                  Confirm Restore Defaults
                </button>
                <button type="button" className="tp-btn" onClick={() => setConfirmReset(false)}>
                  Cancel
                </button>
              </div>
            ) : (
              <button type="button" className="tp-btn" onClick={() => setConfirmReset(true)}>
                <RotateCcw size={14} />
                Restore Verified Defaults
              </button>
            )}

            <button type="submit" className="tp-btn tp-btn-primary" disabled={isSavingDraft}>
              <Save size={14} />
              {isSavingDraft ? "Saving Draft..." : "Save Draft"}
            </button>
          </div>
        </div>

        {/* Live Link Verification Preview */}
        <aside className="tp-preview-pane">
          <span className="tp-studio-brand-eyebrow">LIVE CONTACT LINK PREVIEW</span>
          <h3 className="tp-card-title" style={{ marginBottom: "4px" }}>
            Draft Link Output
          </h3>
          <p className="tp-card-desc">
            Verify how visitor links resolve once this draft is saved and published.
          </p>

          <div
            style={{
              background: "var(--studio-surface)",
              border: "1px solid var(--studio-border)",
              borderRadius: "10px",
              padding: "14px",
              display: "flex",
              flexDirection: "column",
              gap: "10px",
              fontSize: "12.5px",
            }}
          >
            <div>
              <div className="tp-field-hint">EMAIL DISPATCH</div>
              <div>{contactEmail}</div>
              <div className="tp-field-hint">href: mailto:{contactEmail}</div>
            </div>
            <div>
              <div className="tp-field-hint">STUDIO PHONE</div>
              <div>{contactPhone}</div>
              <div className="tp-field-hint">href: tel:{telDigits}</div>
            </div>
            <div>
              <div className="tp-field-hint">WHATSAPP LINK</div>
              <div style={{ wordBreak: "break-all" }}>{waUrl}</div>
            </div>
            <div>
              <div className="tp-field-hint">SEASON BADGE</div>
              <div>{content.seasonalLabel}</div>
            </div>
          </div>
        </aside>
      </div>
    </form>

      {/* Administrator Multi-Factor Security Card */}
      <div className="tp-card" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
        <div className="tp-card-header" style={{ marginBottom: 0 }}>
          <div>
            <div className="tp-studio-brand-eyebrow">SECURITY &amp; TWO-FACTOR AUTHENTICATION</div>
            <h2 className="tp-card-title">Authenticator App (TOTP MFA)</h2>
            <p className="tp-card-desc">
              Every administrator session requires email, password, and a time-based 6-digit authenticator code
              (or a single-use recovery code). TOTP secrets are encrypted at rest and never exposed after setup.
            </p>
          </div>
          {!mfaStatus.loading && mfaStatus.mfaEnabled && (
            <span className="tp-pill success">
              <ShieldCheck size={12} />
              MFA Active
            </span>
          )}
        </div>

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "12px",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "12px 14px",
            borderRadius: "9px",
            border: "1px solid var(--studio-border)",
            background: "var(--studio-surface-soft)",
          }}
        >
          <div style={{ fontSize: "13px" }}>
            <strong>One-Time Recovery Codes:</strong>{" "}
            {mfaStatus.loading
              ? "Checking…"
              : mfaStatus.error
              ? mfaStatus.error
              : `${mfaStatus.remaining ?? 0} of ${mfaStatus.total ?? 10} unused remaining`}
          </div>

          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <button
              type="button"
              className="tp-btn"
              onClick={() => {
                resetMfaInputs();
                setNewRecoveryCodes([]);
                setMfaPanelMode((prev) => (prev === "regen" ? "idle" : "regen"));
              }}
            >
              <RefreshCw size={13} />
              Regenerate Recovery Codes
            </button>
            <button
              type="button"
              className="tp-btn tp-btn-danger"
              onClick={() => {
                resetMfaInputs();
                setNewRecoveryCodes([]);
                setMfaPanelMode((prev) => (prev === "disable" ? "idle" : "disable"));
              }}
            >
              <ShieldOff size={13} />
              Reset / Disable MFA
            </button>
          </div>
        </div>

        {mfaPanelMode === "show_codes" && newRecoveryCodes.length > 0 && (
          <div
            style={{
              padding: "14px",
              borderRadius: "10px",
              border: "1px solid var(--studio-border)",
              background: "var(--studio-surface)",
            }}
          >
            <div className="tp-studio-brand-eyebrow">NEW ONE-TIME RECOVERY CODES (SHOWN ONCE)</div>
            <p className="tp-card-desc" style={{ marginTop: "4px" }}>
              Save these 10 single-use backup codes in a password manager. Each code works once.
            </p>
            <div className="tp-studio-recovery-grid">
              {newRecoveryCodes.map((rc) => (
                <div key={rc} className="tp-studio-recovery-code">
                  {rc}
                </div>
              ))}
            </div>
            <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end", flexWrap: "wrap" }}>
              <button type="button" className="tp-btn" onClick={handleCopyRecoveryCodes}>
                {copiedCodes ? <Check size={13} /> : <Copy size={13} />}
                {copiedCodes ? "Copied" : "Copy Codes"}
              </button>
              <button
                type="button"
                className="tp-btn tp-btn-primary"
                onClick={() => {
                  setNewRecoveryCodes([]);
                  resetMfaInputs();
                  setMfaPanelMode("idle");
                }}
              >
                Done
              </button>
            </div>
          </div>
        )}

        {(mfaPanelMode === "regen" || mfaPanelMode === "disable") && (
          <form
            onSubmit={mfaPanelMode === "regen" ? handleRegenerateCodes : handleDisableMfa}
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "12px",
              padding: "14px",
              borderRadius: "10px",
              border: "1px solid var(--studio-border)",
              background: "var(--studio-surface)",
            }}
          >
            <div className="tp-studio-brand-eyebrow">
              {mfaPanelMode === "regen"
                ? "VERIFY IDENTITY TO REGENERATE RECOVERY CODES"
                : "CONFIRM IDENTITY TO DISABLE MFA & END SESSION"}
            </div>
            <p className="tp-card-desc" style={{ margin: 0 }}>
              {mfaPanelMode === "regen"
                ? "Enter your administrator password and current 6-digit authenticator code. All previous recovery codes will be invalidated."
                : "Disabling MFA revokes your current session immediately. You will be required to enroll a new authenticator app at next sign-in."}
            </p>

            <div className="tp-grid-2">
              <div className="tp-field-group">
                <label className="tp-label" htmlFor="mfa-sec-password">
                  Current Password
                </label>
                <input
                  id="mfa-sec-password"
                  type="password"
                  autoComplete="current-password"
                  className="tp-input"
                  value={mfaPassword}
                  onChange={(e) => setMfaPassword(e.target.value)}
                  required
                />
              </div>
              <div className="tp-field-group">
                <label className="tp-label" htmlFor="mfa-sec-code">
                  {mfaPanelMode === "regen" ? "6-Digit Authenticator Code" : "Authenticator or Recovery Code"}
                </label>
                <input
                  id="mfa-sec-code"
                  type="text"
                  autoComplete="one-time-code"
                  className="tp-input"
                  placeholder={mfaPanelMode === "regen" ? "123456" : "123456 or XXXX-XXXX-XXXX"}
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  required
                />
              </div>
            </div>

            {mfaActionError && (
              <div className="tp-studio-login-error" role="alert">
                {mfaActionError}
              </div>
            )}

            <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end", flexWrap: "wrap" }}>
              <button
                type="button"
                className="tp-btn"
                onClick={() => {
                  resetMfaInputs();
                  setMfaPanelMode("idle");
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className={mfaPanelMode === "disable" ? "tp-btn tp-btn-danger" : "tp-btn tp-btn-primary"}
                disabled={mfaBusy}
              >
                <KeyRound size={13} />
                {mfaBusy
                  ? "Verifying…"
                  : mfaPanelMode === "regen"
                  ? "Generate 10 New Codes"
                  : "Disable MFA & Sign Out"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
