// Supabase connection. Both values are public by design: they identify the
// project, and the database's Row Level Security rules decide what anyone can do.
// Never put the "secret" or "service_role" key here.
//
// Leave them empty to run in browser-only mode (projects saved on this device only).
export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || '';
export const SUPABASE_PUBLISHABLE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || '';
