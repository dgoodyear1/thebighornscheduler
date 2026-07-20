/* Bighorn Scheduler — device sync endpoint (Vercel serverless function).
   Storage: Vercel KV / Upstash Redis via REST. To enable, add a KV store to the
   Vercel project (Storage tab → KV) or set these env vars manually:
     KV_REST_API_URL, KV_REST_API_TOKEN
   Until then this returns 501 and the app shows sync as "not set up yet". */
module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  var url = process.env.KV_REST_API_URL, token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) { res.status(501).json({ error: 'not-configured' }); return; }

  var code = String((req.query && req.query.code) || '').replace(/[^a-zA-Z0-9-]/g, '');
  if (code.length < 8 || code.length > 40) { res.status(400).json({ error: 'bad-code' }); return; }
  var key = 'bps:' + code;
  var auth = { Authorization: 'Bearer ' + token };

  try {
    if (req.method === 'GET') {
      var r = await fetch(url + '/get/' + encodeURIComponent(key), { headers: auth });
      var j = await r.json();
      res.status(200).json({ value: j.result ? JSON.parse(j.result) : null });
    } else if (req.method === 'POST') {
      var body = req.body;
      if (typeof body === 'string') body = JSON.parse(body);
      if (!body || typeof body.ts !== 'number' || !body.data) { res.status(400).json({ error: 'bad-body' }); return; }
      var payload = JSON.stringify(body);
      if (payload.length > 900000) { res.status(413).json({ error: 'too-big' }); return; }
      var w = await fetch(url + '/set/' + encodeURIComponent(key), {
        method: 'POST', headers: auth, body: payload
      });
      if (!w.ok) throw new Error('kv-write-failed');
      res.status(200).json({ ok: true, ts: body.ts });
    } else {
      res.status(405).json({ error: 'method' });
    }
  } catch (e) {
    res.status(502).json({ error: 'kv-error' });
  }
};
