import { useState } from "react";
import { useSiteContent } from "../context/SiteContentContext";
import { CheckCircle2, Mail, Phone, MapPin, ArrowUpRight } from "lucide-react";
import { countries } from "../data/countries";
import { pickContactText } from "../data/contactDefaults";

const WhatsAppIcon = ({ size = 16, className = "" }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="currentColor"
    className={className}
    style={{ display: "inline-block", verticalAlign: "middle" }}
  >
    <path d="M.057 24l1.687-6.163c-1.041-1.804-1.588-3.849-1.587-5.946.003-6.556 5.338-11.891 11.893-11.891 3.181.001 6.167 1.24 8.413 3.488 2.245 2.248 3.481 5.236 3.48 8.414-.003 6.557-5.338 11.892-11.893 11.892-1.99-.001-3.951-.5-5.688-1.448l-5.805 1.654zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884-.001 2.225.651 3.891 1.746 5.634l-.999 3.648 3.742-.981zm11.387-5.464c-.074-.124-.272-.198-.57-.347-.297-.149-1.758-.868-2.031-.967-.272-.099-.47-.149-.669.149-.198.297-.768.967-.941 1.165-.173.198-.347.223-.644.074-.297-.149-1.255-.462-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.297-.347.446-.521.151-.172.2-.296.3-.495.099-.198.05-.372-.025-.521-.075-.148-.669-1.611-.916-2.206-.242-.579-.487-.501-.669-.51l-.57-.01c-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.876 1.213 3.074c.149.198 2.095 3.2 5.076 4.487.709.306 1.263.489 1.694.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.695.248-1.29.173-1.414z" />
  </svg>
);

const DEFAULT_STUDIO_PHONE = "+91 7051490997";
const ALLOWED_WHATSAPP_HOSTS = new Set([
  "wa.me",
  "api.whatsapp.com",
  "chat.whatsapp.com",
  "www.whatsapp.com"
]);

function normalizePhoneLink(rawPhone) {
  if (typeof rawPhone !== "string") return "";
  const trimmed = rawPhone.trim();
  const digits = trimmed.replace(/[^0-9]/g, "");
  if (digits.length < 7 || digits.length > 15) return "";
  return `${trimmed.startsWith("+") ? "+" : ""}${digits}`;
}

function resolveWhatsAppLink(content, greetingMessage) {
  const customLink = typeof content?.whatsappLink === "string" ? content.whatsappLink.trim() : "";
  if (customLink) {
    try {
      const parsed = new URL(customLink);
      if (parsed.protocol === "https:" && ALLOWED_WHATSAPP_HOSTS.has(parsed.hostname)) {
        return parsed.toString();
      }
    } catch {
      // Fall through to number-based link
    }
  }

  const rawNumber =
    (typeof content?.whatsappNumber === "string" && content.whatsappNumber.trim()) ||
    (typeof content?.contactPhone === "string" && content.contactPhone.trim()) ||
    "";
  const digits = rawNumber.replace(/[^0-9]/g, "");
  if (digits.length >= 7 && digits.length <= 15) {
    return `https://wa.me/${digits}?text=${encodeURIComponent(greetingMessage)}`;
  }

  return `https://wa.me/917051490997?text=${encodeURIComponent(greetingMessage)}`;
}

const INITIAL_FORM_STATE = {
  name: "",
  email: "",
  phone: "",
  country: "",
  message: "",
  website: ""
};

export default function Contact() {
  const { content, addEnquiry } = useSiteContent();

  const [formData, setFormData] = useState(INITIAL_FORM_STATE);
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");

  const updateField = (field, value) => {
    if (submitError) {
      setSubmitError("");
    }
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;

    setSubmitError("");
    setSubmitting(true);
    try {
      await addEnquiry({
        name: formData.name.trim(),
        email: formData.email.trim(),
        phone: formData.phone.trim(),
        country: formData.country.trim(),
        message: formData.message.trim(),
        website: formData.website
      });
      setSubmitted(true);
    } catch (err) {
      setSubmitted(false);
      setSubmitError(
        err?.message ||
          "We could not submit your enquiry right now. Please try again or contact us via email or WhatsApp."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const contactAddress =
    (typeof content.contactAddress === "string" && content.contactAddress.trim()) ||
    "Old Town Heritage Precinct, Leh, Ladakh 194101";
  const contactEmail =
    (typeof content.contactEmail === "string" && content.contactEmail.trim()) ||
    "thetintedpass@gmail.com";
  const contactPhone =
    (typeof content.contactPhone === "string" && content.contactPhone.trim()) ||
    DEFAULT_STUDIO_PHONE;
  const t = (key) => pickContactText(content, key);
  const cleanPhone = normalizePhoneLink(contactPhone) || "+917051490997";
  const whatsappLink = resolveWhatsAppLink(content, t("contactWhatsappMessage"));

  return (
    <div className="contact-container">
      {/* Left Column: Editorial Hero over Backdrop + Minimal Bento Quick-Tiles */}
      <div className="contact-left-col">
        <div className="contact-eyebrow">{t("contactEyebrow")}</div>
        <h1 className="contact-title animate-enter-1">
          {content.contactHeading || "Begin Your Journey"}
        </h1>
        <p className="contact-intro animate-enter-2">
          {content.contactIntro ||
            "Every journey begins with an open conversation. Cohorts are strictly limited to 6 to 10 participants to preserve monastic intimacy and individual studio mentoring."}
        </p>

        {/* Bento Liaison Tiles */}
        <div className="contact-bento-grid animate-enter-3">
          {/* Standout Cohort Capacity Tile */}
          <div className="contact-bento-tile contact-bento-solid contact-bento-span2">
            <div className="contact-bento-top">
              <span className="contact-bento-label">{t("contactCohortLabel")}</span>
              <span className="contact-bento-status">
                <span className="contact-bento-dot" aria-hidden="true" />
                {t("contactCohortStatus")}
              </span>
            </div>
            <div className="contact-bento-metric">
              <span className="contact-bento-number">{t("contactCohortCount")}</span>
              <span className="contact-bento-unit">{t("contactCohortUnit")}</span>
            </div>
            <div className="contact-bento-detail">
              <MapPin size={13} strokeWidth={1.5} className="contact-bento-pin" />
              <span>{contactAddress}</span>
            </div>
          </div>

          {/* Tappable Phone Tile */}
          {cleanPhone && (
            <a
              href={`tel:${cleanPhone}`}
              className="contact-bento-tile contact-bento-interactive"
            >
              <div className="contact-bento-top">
                <span className="contact-bento-label">{t("contactPhoneLabel")}</span>
                <span className="contact-bento-arrow" aria-hidden="true">
                  <ArrowUpRight size={14} strokeWidth={1.5} />
                </span>
              </div>
              <div className="contact-bento-heading-sm">
                <Phone size={15} strokeWidth={1.5} />
                <span>{t("contactPhoneTitle")}</span>
              </div>
              <div className="contact-bento-sub">{contactPhone}</div>
            </a>
          )}

          {/* Tappable WhatsApp Tile */}
          {whatsappLink && (
            <a
              href={whatsappLink}
              target="_blank"
              rel="noopener noreferrer"
              className="contact-bento-tile contact-bento-interactive"
              title="Direct chat on WhatsApp"
            >
              <div className="contact-bento-top">
                <span className="contact-bento-label">{t("contactWhatsappLabel")}</span>
                <span className="contact-bento-arrow" aria-hidden="true">
                  <ArrowUpRight size={14} strokeWidth={1.5} />
                </span>
              </div>
              <div className="contact-bento-heading-sm">
                <WhatsAppIcon size={15} />
                <span>{t("contactWhatsappTitle")}</span>
              </div>
              <div className="contact-bento-sub">{t("contactWhatsappSubtitle")}</div>
            </a>
          )}

          {/* Tappable Full-Width Email Tile */}
          <a
            href={`mailto:${contactEmail}`}
            className="contact-bento-tile contact-bento-interactive contact-bento-span2 contact-bento-tile-row"
          >
            <div className="contact-bento-row-copy">
              <span className="contact-bento-label">{t("contactEmailLabel")}</span>
              <div className="contact-bento-email-row">
                <Mail size={15} strokeWidth={1.5} />
                <span className="contact-bento-email">{contactEmail}</span>
              </div>
            </div>
            <span className="contact-bento-arrow" aria-hidden="true">
              <ArrowUpRight size={14} strokeWidth={1.5} />
            </span>
          </a>
        </div>
      </div>

      {/* Right Column: Borderless White Bento Enquiry Card */}
      <div className="contact-right-panel animate-enter-3">
        <div className="contact-panel-header">
          <div>
            <h2 className="contact-form-title">{t("contactFormTitle")}</h2>
            <p className="contact-form-subtitle">{t("contactFormSubtitle")}</p>
          </div>
          <span className="contact-panel-pill">{t("contactFormBadge")}</span>
        </div>

        {submitted ? (
          <div className="contact-success-state">
            <div className="contact-success-badge" aria-hidden="true">
              <CheckCircle2 size={28} strokeWidth={1.5} />
            </div>
            <h3 className="contact-success-title">{t("contactSuccessTitle")}</h3>
            <p className="contact-success-copy">
              Thank you, {formData.name}. {t("contactSuccessBody")}
            </p>
            <button
              type="button"
              className="contact-reset-btn"
              onClick={() => {
                setSubmitted(false);
                setSubmitError("");
                setFormData(INITIAL_FORM_STATE);
              }}
            >
              {t("contactResetButtonLabel")}
            </button>
          </div>
        ) : (
          <form className="contact-form-grid" onSubmit={handleSubmit}>
            <input
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
              className="contact-honeypot-field"
              value={formData.website}
              onChange={(e) => updateField("website", e.target.value)}
            />

            <div className="contact-form-row">
              <div className="contact-field-group">
                <label className="contact-field-label" htmlFor="contact-name">
                  {t("contactFormNameLabel")}
                </label>
                <input
                  id="contact-name"
                  type="text"
                  placeholder={t("contactFormNamePlaceholder")}
                  required
                  minLength={2}
                  maxLength={120}
                  className="contact-input-field"
                  value={formData.name}
                  onChange={(e) => updateField("name", e.target.value)}
                />
              </div>

              <div className="contact-field-group">
                <label className="contact-field-label" htmlFor="contact-email">
                  {t("contactFormEmailLabel")}
                </label>
                <input
                  id="contact-email"
                  type="email"
                  placeholder={t("contactFormEmailPlaceholder")}
                  required
                  maxLength={254}
                  className="contact-input-field"
                  value={formData.email}
                  onChange={(e) => updateField("email", e.target.value)}
                />
              </div>
            </div>

            <div className="contact-form-row">
              <div className="contact-field-group">
                <label className="contact-field-label" htmlFor="contact-phone">
                  {t("contactFormPhoneLabel")}
                </label>
                <input
                  id="contact-phone"
                  type="tel"
                  placeholder={t("contactFormPhonePlaceholder")}
                  maxLength={40}
                  className="contact-input-field"
                  value={formData.phone}
                  onChange={(e) => updateField("phone", e.target.value)}
                />
              </div>

              <div className="contact-field-group">
                <label className="contact-field-label" htmlFor="contact-country">
                  {t("contactFormCountryLabel")}
                </label>
                <select
                  id="contact-country"
                  className="contact-select-field"
                  value={formData.country}
                  onChange={(e) => updateField("country", e.target.value)}
                >
                  <option value="">{t("contactFormCountryPlaceholder")}</option>
                  {countries.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="contact-field-group contact-field-group-grow">
              <label className="contact-field-label" htmlFor="contact-message">
                {t("contactFormNoteLabel")}
              </label>
              <textarea
                id="contact-message"
                placeholder={t("contactFormNotePlaceholder")}
                maxLength={3000}
                className="contact-textarea-field"
                value={formData.message}
                onChange={(e) => updateField("message", e.target.value)}
              />
            </div>

            {submitError && (
              <div className="contact-error-banner" role="alert">
                {submitError}
              </div>
            )}

            <div className="contact-action-row">
              <button
                type="submit"
                disabled={submitting}
                className="contact-submit-btn"
              >
                <span>{submitting ? "Sending..." : t("contactSubmitLabel")}</span>
                {!submitting && <ArrowUpRight size={15} strokeWidth={1.5} />}
              </button>

              {whatsappLink && (
                <a
                  href={whatsappLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="contact-whatsapp-btn"
                  title="Direct chat on WhatsApp"
                >
                  <WhatsAppIcon size={15} />
                  <span>{t("contactWhatsappButtonLabel")}</span>
                </a>
              )}
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
