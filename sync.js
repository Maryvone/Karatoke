// Sauvegarde en ligne des favoris et des prénoms, partagée avec un « code famille ».
// Base : Upstash Redis ajoutée depuis l'onglet Storage de Vercel (les variables arrivent toutes seules).
const crypto = require('crypto');

const env = (...ends) => {
  for (const e of ends) for (const k of Object.keys(process.env)) if (k.endsWith(e) && process.env[k]) return process.env[k];
};
const hash = (s) => crypto.createHash('sha256').update('karatoke:' + s).digest('hex');
const pairs = (a) => {
  const o = [];
  for (let i = 0; i < (a || []).length; i += 2) o.push([a[i], a[i + 1]]);
  return o;
};

async function redis(cmds) {
  const url = env('KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL');
  const token = env('KV_REST_API_TOKEN', 'UPSTASH_REDIS_REST_TOKEN');
  if (!url || !token) throw Object.assign(new Error('base absente'), { missing: true });
  const r = await fetch(url.replace(/\/$/, '') + '/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds),
  });
  if (!r.ok) throw new Error('Redis ' + r.status);
  return (await r.json()).map((x) => {
    if (x.error) throw new Error(x.error);
    return x.result;
  });
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    // Passage hebdomadaire (voir vercel.json) : évite la mise en sommeil de la base
    if (req.method === 'GET') {
      await redis([['SET', 'karatoke:actif', String(Date.now())]]);
      return res.status(200).json({ ok: true });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Méthode refusée.' });

    const body = req.body || {};
    const code = String(body.code || '').normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
    if (code.length < 8 || code.length > 40) return res.status(400).json({ error: 'Le code doit avoir entre 8 et 40 caractères.' });
    const ops = Array.isArray(body.ops) ? body.ops.slice(0, 600) : [];

    // Limite les essais de codes au hasard
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    const rl = 'karatoke:rl:' + hash(ip).slice(0, 16) + ':' + Math.floor(Date.now() / 60000);
    const key = 'karatoke:' + hash(code);
    const [hits, , existed, nFavs, nNames] = await redis([
      ['INCR', rl], ['EXPIRE', rl, 120], ['EXISTS', key], ['HLEN', key + ':favs'], ['HLEN', key + ':names'],
    ]);
    if (hits > 60) return res.status(429).json({ error: 'Trop d’essais. Réessaie dans une minute.' });

    const cmds = [['SET', key, '1']];
    for (const o of ops) {
      if (!o || typeof o.id !== 'string') continue;
      const t = Number.isFinite(o.t) ? Math.round(o.t) : Date.now();
      if (o.k === 'fav' && /^[\w-]{11}$/.test(o.id)) {
        if (o.del) cmds.push(['HDEL', key + ':favs', o.id]);
        else if (nFavs < 1000) cmds.push(['HSET', key + ':favs', o.id, JSON.stringify({ title: String(o.title || '').slice(0, 200), channel: String(o.channel || '').slice(0, 100), t })]);
      } else if (o.k === 'name' && o.id.trim() && o.id.length <= 20) {
        if (o.del) cmds.push(['HDEL', key + ':names', o.id]);
        else if (nNames < 60) cmds.push(['HSET', key + ':names', o.id, String(t)]);
      }
    }
    cmds.push(['HGETALL', key + ':favs'], ['HGETALL', key + ':names']);
    const out = await redis(cmds);
    return res.status(200).json({
      existed: !!existed,
      favs: pairs(out[out.length - 2]).map(([id, v]) => ({ id, ...JSON.parse(v) })).sort((a, b) => b.t - a.t),
      names: pairs(out[out.length - 1]).sort((a, b) => a[1] - b[1]).map((x) => x[0]),
    });
  } catch (e) {
    console.error(e);
    return res.status(e.missing ? 503 : 502).json({
      error: e.missing ? 'La base n’est pas encore reliée dans Vercel.' : 'La sauvegarde ne répond pas. Réessaie dans un instant.',
    });
  }
};
