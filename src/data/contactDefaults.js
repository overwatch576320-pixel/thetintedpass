// Single source of truth for all editable Contact page copy & defaults.
// Every field maps cleanly into D1 `site_content` and Admin Website Content Editor.

export const CONTACT_CUSTOM_TEXT_DEFAULTS = {
  contactEyebrow: "ATELIER LIAISON & RESERVATIONS",
  contactCohortLabel: "Cohort capacity",
  contactCohortStatus: "2026 Open",
  contactCohortCount: "6–10",
  contactCohortUnit: "artists",
  contactPhoneLabel: "Direct line",
  contactPhoneTitle: "Call studio",
  contactWhatsappLabel: "Instant chat",
  contactWhatsappTitle: "WhatsApp",
  contactWhatsappSubtitle: "Studio liaison",
  contactWhatsappMessage:
    "Hello The Tinted Pass, I would like to enquire about your Ladakh journeys.",
  contactEmailLabel: "Studio dispatch",
  contactFormTitle: "Send an enquiry",
  contactFormSubtitle: "Atelier Season 2026 · Reply within 24 hours",
  contactFormBadge: "Private dossier",
  contactFormNameLabel: "Full name *",
  contactFormNamePlaceholder: "Your name",
  contactFormEmailLabel: "Email address *",
  contactFormEmailPlaceholder: "you@example.com",
  contactFormPhoneLabel: "Phone or WhatsApp",
  contactFormPhonePlaceholder: "+91 ...",
  contactFormCountryLabel: "Country of residence",
  contactFormCountryPlaceholder: "Select country",
  contactFormNoteLabel: "Your note",
  contactFormNotePlaceholder:
    "Tell us what draws you to Ladakh, preferred dates, or any questions...",
  contactSubmitLabel: "Send enquiry",
  contactWhatsappButtonLabel: "Chat on WhatsApp",
  contactSuccessTitle: "Enquiry transmitted to the atelier",
  contactSuccessBody:
    "Our studio director will review your details and reply shortly with the private cohort dossier and availability.",
  contactResetButtonLabel: "Submit another enquiry",
};

export const CONTACT_CUSTOM_TEXT_KEYS = Object.keys(CONTACT_CUSTOM_TEXT_DEFAULTS);

export const CONTACT_EDITOR_GROUPS = [
  {
    title: "Cohort Capacity Card & Enquiry Header",
    fields: [
      { key: "contactCohortLabel", label: "Cohort Card Label", half: true },
      { key: "contactCohortStatus", label: "Season Status Pill", half: true },
      { key: "contactCohortCount", label: "Cohort Size / Number", half: true },
      { key: "contactCohortUnit", label: "Cohort Unit", half: true },
      { key: "contactFormTitle", label: "Enquiry Card Title", half: true },
      { key: "contactFormBadge", label: "Enquiry Badge Pill", half: true },
      { key: "contactFormSubtitle", label: "Enquiry Subtitle", half: false },
    ],
  },
  {
    title: "Liaison Tiles (Call, WhatsApp & Email)",
    fields: [
      { key: "contactPhoneLabel", label: "Phone Tile Label", half: true },
      { key: "contactPhoneTitle", label: "Phone Tile Title", half: true },
      { key: "contactWhatsappLabel", label: "WhatsApp Tile Label", half: true },
      { key: "contactWhatsappTitle", label: "WhatsApp Tile Title", half: true },
      { key: "contactWhatsappSubtitle", label: "WhatsApp Tile Subtext", half: true },
      { key: "contactEmailLabel", label: "Email Tile Label", half: true },
      { key: "contactWhatsappMessage", label: "Default WhatsApp Greeting", half: false },
      { key: "contactEyebrow", label: "Mobile Header Eyebrow", half: false },
    ],
  },
  {
    title: "Form Labels, Placeholders, Buttons & Confirmation",
    collapsible: true,
    fields: [
      { key: "contactFormNameLabel", label: "Name Field Label", half: true },
      { key: "contactFormNamePlaceholder", label: "Name Placeholder", half: true },
      { key: "contactFormEmailLabel", label: "Email Field Label", half: true },
      { key: "contactFormEmailPlaceholder", label: "Email Placeholder", half: true },
      { key: "contactFormPhoneLabel", label: "Phone Field Label", half: true },
      { key: "contactFormPhonePlaceholder", label: "Phone Placeholder", half: true },
      { key: "contactFormCountryLabel", label: "Country Field Label", half: true },
      { key: "contactFormCountryPlaceholder", label: "Country Dropdown Default", half: true },
      { key: "contactFormNoteLabel", label: "Note Field Label", half: true },
      { key: "contactFormNotePlaceholder", label: "Note Placeholder", half: false },
      { key: "contactSubmitLabel", label: "Primary Submit Button", half: true },
      { key: "contactWhatsappButtonLabel", label: "WhatsApp Button Label", half: true },
      { key: "contactSuccessTitle", label: "Success Screen Title", half: false },
      { key: "contactSuccessBody", label: "Success Screen Message", half: false },
      { key: "contactResetButtonLabel", label: "Reset Button Label", half: true },
    ],
  },
];

export function pickContactText(content, key) {
  const val = content?.[key];
  if (typeof val === "string" && val.trim()) {
    return val.trim();
  }
  return CONTACT_CUSTOM_TEXT_DEFAULTS[key] ?? "";
}
