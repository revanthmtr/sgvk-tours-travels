/* SGVK site settings.
   Fill these in to switch on WhatsApp OTP login and personal accounts (see docs/ACCOUNTS.md).
   Both values are safe to publish: the database only lets each person see their own data. */
window.SGVK_CONFIG = {
  supabaseUrl: "",       // e.g. "https://abcdxyz.supabase.co"
  supabaseAnonKey: "",   // Project Settings → API → "anon public" key
  showTrips: false,      // "Your trips / My bookings" section — set true to show it again
  demoLogin: true,       // preview accounts (saved on the visitor's device, code 123456) until Supabase keys are added above

  /* Contact details shown in the "About & contact" section. Leave a line empty to hide it. */
  phone: "",             // e.g. "+91 98765 43210"
  whatsapp: "",          // e.g. "+91 98765 43210"
  email: "",             // e.g. "bookings@sgvktravels.com"
  address: "",           // e.g. "12, MG Road, Bengaluru 560001"
  mapsUrl: "",           // Google Maps link to the office
  hours: "",              // e.g. "24/7" or "6 AM – 10 PM"

  /* Social pages for the floating icons on the right edge. Until set, those icons open the contact section. */
  instagram: "",         // e.g. "https://instagram.com/sgvktravels"
  facebook: "",          // e.g. "https://facebook.com/sgvktravels"
  youtube: ""            // e.g. "https://youtube.com/@sgvktravels"
};
