// Vercel Serverless Function — proxy aman ke Supabase (Sampah Pintar).
// Kunci Supabase TIDAK pernah dikirim ke browser; dibaca dari Environment Variables Vercel.
//
// Endpoint ini dipanggil oleh dashboard sebagai:  GET /api/sampah
//
// Wajib set 2 environment variable di Vercel (Settings > Environment Variables):
//   SUPABASE_URL       = https://<project-ref>.supabase.co
//   SUPABASE_ANON_KEY  = (anon / public key dari Supabase, diawali eyJ...)

export default async function handler(req, res) {
  const SUPABASE_URL = String(process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const SUPABASE_ANON_KEY = String(process.env.SUPABASE_ANON_KEY || "").trim();

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return res.status(500).json({
      error: "Konfigurasi Supabase belum lengkap.",
      detail:
        "Environment variable SUPABASE_URL dan/atau SUPABASE_ANON_KEY belum di-set di Vercel. " +
        "Buka Settings > Environment Variables, tambahkan keduanya, lalu Redeploy.",
    });
  }

  const limit = Math.min(parseInt(req.query.limit, 10) || 1000, 5000);
  const target =
    `${SUPABASE_URL}/rest/v1/sampah_records` +
    `?select=*&order=tanggal.desc&limit=${limit}`;

  try {
    const upstream = await fetch(target, {
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      },
    });

    if (!upstream.ok) {
      const text = await upstream.text();
      return res.status(upstream.status).json({
        error: `Supabase menolak permintaan (HTTP ${upstream.status}).`,
        detail:
          upstream.status === 401
            ? "Anon key salah, atau Row Level Security belum mengizinkan SELECT pada tabel sampah_records."
            : text.slice(0, 500),
      });
    }

    const data = await upstream.json();

    // Cache di edge Vercel: 60 detik segar, 5 menit boleh basi sambil refresh.
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=300");
    return res.status(200).json(data);
  } catch (e) {
    const host = SUPABASE_URL.replace(/^https?:\/\//i, "").split("/")[0];
    return res.status(502).json({
      error: "Database Supabase Sampah Pintar tidak dapat dijangkau.",
      detail:
        `Host "${host}" tidak merespons (${e.message}). Kemungkinan besar proyek Supabase Free Tier sedang dalam status Paused — ` +
        `buka supabase.com lalu klik "Restore Project", atau perbarui SUPABASE_URL & SUPABASE_ANON_KEY di Vercel.`,
    });
  }
}
