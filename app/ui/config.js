// Saṅgīti connection. The publishable key is public by design: it ships inside every
// APK, and Saṅgīti's row-level security allows it to read content and nothing else
// (writes need a signed-in scholar account). Never put a secret key here.
window.STYLUS_CONFIG = {
  url: "https://iaxohimkaenwydlzivij.supabase.co",
  key: "sb_publishable_OLm-jNnsziRG_l4hmkwV1w_0ZBc2Bqx",
  // "preview": the whole library, work in progress included (GitHub preview APKs).
  // "store": only courses an admin marked store-ready in Saṅgīti (Play Store, App Store).
  // Set at build time by the workflow's channel input; preview when built by hand.
  channel: "preview",
};
