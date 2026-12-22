// Fonction serveur Vercel : garde la clé YouTube secrète.
// Variable d'environnement à créer dans Vercel : YOUTUBE_API_KEY

const decode = (s = '') =>
  s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&amp;/g, '&');

const LINK = /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/))([\w-]{11})/;

module.exports = async (req, res) => {
  const q = String((req.query && req.query.q) || '').trim().slice(0, 200);
  if (!q) return res.status(400).json({ error: 'Écris un titre ou un artiste.' });

  try {
    // Lien YouTube collé : pas besoin de clé ni de quota
    const link = q.match(LINK);
    if (link) {
      const id = link[1];
      const r = await fetch('https://www.youtube.com/oembed?format=json&url=' +
        encodeURIComponent('https://www.youtube.com/watch?v=' + id));
      if (!r.ok) return res.status(404).json({ error: 'Cette vidéo est introuvable ou ne peut pas être lue ici.' });
      const v = await r.json();
      return res.status(200).json({ items: [{ id, title: v.title, channel: v.author_name }] });
    }

    const key = process.env.YOUTUBE_API_KEY;
    if (!key) {
      return res.status(500).json({ error: 'La clé YouTube manque. Ajoute YOUTUBE_API_KEY dans Vercel, puis redéploie.' });
    }

    const params = new URLSearchParams({
      part: 'snippet', type: 'video', videoEmbeddable: 'true', videoSyndicated: 'true',
      safeSearch: 'moderate', regionCode: 'FR', maxResults: '15',
      q: /karaok/i.test(q) ? q : q + ' karaoke', key,
    });
    const r = await fetch('https://www.googleapis.com/youtube/v3/search?' + params);
    const data = await r.json();

    if (!r.ok) {
      const reason = data?.error?.errors?.[0]?.reason || '';
      console.error('YouTube', r.status, reason, data?.error?.message);
      const quota = r.status === 429 || /quota|rateLimit/i.test(reason);
      return res.status(quota ? 429 : 502).json({
        error: quota
          ? 'Le quota de recherches du jour est atteint. Les favoris et les liens collés marchent toujours.'
          : 'YouTube refuse la clé. Vérifie que YouTube Data API v3 est activée et autorisée pour cette clé.',
      });
    }

    // Même recherche dans la journée : servie par le cache Vercel, sans quota
    res.setHeader('Cache-Control', 's-maxage=86400');
    return res.status(200).json({
      items: (data.items || []).filter((i) => i.id && i.id.videoId).map((i) => ({
        id: i.id.videoId,
        title: decode(i.snippet.title),
        channel: decode(i.snippet.channelTitle),
      })),
    });
  } catch (e) {
    console.error(e);
    return res.status(502).json({ error: 'YouTube ne répond pas. Réessaie dans un instant.' });
  }
};
