// Writes public/config.js from environment variables (run by Vercel at build time).
//   SUPABASE_URL          https://<project>.supabase.co
//   SUPABASE_ANON_KEY     publishable (anon) key; it is public by design, access is limited by RLS + grants
//   YEP_PLAY_URL          optional, URL encoded in the QR code (defaults to the site root)
import { writeFile } from 'node:fs/promises';

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_ANON_KEY;
if (!supabaseUrl || !supabaseKey) {
  console.error('SUPABASE_URL and SUPABASE_ANON_KEY must be set.');
  process.exit(1);
}
const config = { supabaseUrl, supabaseKey, playUrl: process.env.YEP_PLAY_URL || '' };
await writeFile(
  new URL('../public/config.js', import.meta.url),
  `window.YEP_CONFIG = ${JSON.stringify(config)};\n`,
);
console.log('Wrote public/config.js');
