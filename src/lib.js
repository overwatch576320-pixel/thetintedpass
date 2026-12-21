// Legacy Supabase client initialization has been disabled cleanly; Worker + D1 handles runtime data.
// Keep historical exports so unmounted legacy views remain syntactically intact without bundling `@supabase/supabase-js`.
export const supabase = null;

export const contactEmail = import.meta.env.VITE_CONTACT_EMAIL || "thetintedpass@gmail.com";
export const whatsappNumber = (import.meta.env.VITE_WHATSAPP_NUMBER || "917051490997").replace(/\D/g, "");

export function whatsappLink(message = "Hello, I would like to know more about The Tinted Pass journeys.") {
  return `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(message)}`;
}
