// Vercel serverless function — geocode one place name via OpenStreetMap Nominatim.
//
//   GET /api/geocode?q=Legnica, Poland
//     -> 200 { "lat": 51.2, "lon": 16.16, "display": "Legnica, ..." }
//     -> 200 { "lat": null }              (not found)
//     -> 502 { "lat": null, "error": ".." } (upstream error)
//
// The browser paces requests (~1/sec) and caches results, so this handler keeps
// it simple: check a warm-instance cache, then ask Nominatim, with one fallback
// that drops the ", country" hint if the full query returns nothing.
//
// Nominatim is free but rate-limited and expects a descriptive User-Agent. For
// heavy use, swap `nominatim()` for a keyed provider (Mapbox/Google/LocationIQ)
// or a self-hosted Nominatim — the handler contract stays the same.

const CACHE = new Map(); // query -> {lat,lon,display} | null   (persists on warm instances)
const UA = "cable-supply-chain-dashboard/1.0 (internal supply-chain map)";

async function nominatim(q) {
  const url = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=" + encodeURIComponent(q);
  const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "en" } });
  if (!r.ok) throw new Error("nominatim " + r.status);
  const j = await r.json();
  if (Array.isArray(j) && j.length) {
    const lat = parseFloat(j[0].lat), lon = parseFloat(j[0].lon);
    if (Number.isFinite(lat) && Number.isFinite(lon)) return { lat, lon, display: j[0].display_name };
  }
  return null;
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  if (req.method === "OPTIONS") { res.status(204).end(); return; }

  const q = (req.query && req.query.q ? String(req.query.q) : "").trim();
  if (!q) { res.status(400).json({ error: "missing q", lat: null }); return; }

  if (CACHE.has(q)) { res.status(200).json(CACHE.get(q) || { lat: null }); return; }

  try {
    let hit = await nominatim(q);
    if (!hit && q.includes(",")) {          // retry without the country/region hint
      const base = q.split(",")[0].trim();
      if (base && base !== q) hit = await nominatim(base);
    }
    CACHE.set(q, hit);
    res.setHeader("Cache-Control", "public, max-age=86400, s-maxage=604800");
    res.status(200).json(hit || { lat: null });
  } catch (e) {
    res.status(502).json({ error: String((e && e.message) || e), lat: null });
  }
};
