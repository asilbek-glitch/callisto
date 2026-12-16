// Supabase connection. Both values are public by design: they identify the
// project, and the database's Row Level Security rules decide what anyone can do.
// Never put the "secret" or "service_role" key here.
//
// If the project can't be reached (or the database isn't set up yet), the app
// falls back to browser-only mode (projects saved on this device only).
export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || 'https://pandoqpphcfovyjooppj.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_0U68Su_HSliKH_IeB8i4KA_qXNHcOFB';
