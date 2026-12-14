// Razorpay webhook -> Supabase entitlement. Source of truth for premium.
// Env: RAZORPAY_WEBHOOK_SECRET, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// Events: subscription.activated / charged / cancelled / halted / completed
// Requires migration 004 (plan_source 'razorpay' + razorpay_subscriptions).
const crypto = require('crypto');
module.exports.config = { api: { bodyParser: false } };

function readRaw(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; req.on('data', c => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks))); req.on('error', reject);
  });
}
async function sb(path, method, body) {
  const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/${path}`, {
    method, headers: {
      apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal',
    }, body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`supabase ${r.status}`);
}
module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).end();
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret || !process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY)
    return res.status(503).json({ error: 'not configured' });
  const raw = await readRaw(req);
  const sig = req.headers['x-razorpay-signature'] || '';
  const expected = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  if (expected.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig)))
    return res.status(400).json({ error: 'bad signature' });

  const evt = JSON.parse(raw.toString('utf8'));
  const sub = evt.payload?.subscription?.entity;
  if (!sub) return res.status(200).json({ ok: true, ignored: evt.event });
  const plan = sub.notes?.plan, email = (sub.notes?.email || '').toLowerCase();
  if (!['pro', 'business'].includes(plan) || !email)
    return res.status(200).json({ ok: true, ignored: 'no plan/email note' });

  const active = ['subscription.activated', 'subscription.charged', 'subscription.resumed'].includes(evt.event);
  const ended = ['subscription.cancelled', 'subscription.completed', 'subscription.halted'].includes(evt.event);
  const expiry = sub.current_end ? new Date(sub.current_end * 1000).toISOString() : null;

  await sb('razorpay_subscriptions?on_conflict=subscription_id', 'POST', {
    subscription_id: sub.id, email, plan, status: sub.status, current_end: expiry,
    updated_at: new Date().toISOString(),
  });
  // profiles has no email (privacy): resolve Auth user by checkout email.
  let userId = null;
  try {
    const r = await fetch(`${process.env.SUPABASE_URL}/auth/v1/admin/users?per_page=200`, {
      headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}` } });
    const data = await r.json().catch(() => ({}));
    userId = (data.users || []).find(u => (u.email || '').toLowerCase() === email)?.id || null;
  } catch { /* pending claim row already stored */ }
  if (userId) {
    await sb(`razorpay_subscriptions?subscription_id=eq.${encodeURIComponent(sub.id)}`, 'PATCH', { user_id: userId });
    if (active) {
      await sb(`profiles?id=eq.${userId}`, 'PATCH', { plan, plan_source: 'razorpay' });
    } else if (ended) {
      // Downgrade only razorpay-sourced plans; Play/founder plans untouched.
      await sb(`profiles?id=eq.${userId}&plan_source=eq.razorpay`, 'PATCH',
        { plan: 'free', plan_source: null });
    }
  }
  return res.status(200).json({ ok: true });
};
