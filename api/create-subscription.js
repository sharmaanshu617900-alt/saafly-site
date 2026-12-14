// Creates a Razorpay Subscription for Saafly Pro/Business.
// Env (Vercel, set by owner after live keys are generated — never in code):
//   RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET,
//   RAZORPAY_PLAN_PRO (plan_... ₹199/mo), RAZORPAY_PLAN_BUSINESS (plan_... ₹499/mo)
const PLANS = {
  pro: { env: 'RAZORPAY_PLAN_PRO', description: 'Saafly Pro — ₹199/month' },
  business: { env: 'RAZORPAY_PLAN_BUSINESS', description: 'Saafly Business — ₹499/month' },
};
module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const { plan, email } = req.body || {};
  if (!PLANS[plan] || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email || ''))
    return res.status(400).json({ error: 'Choose a plan and enter your Saafly email.' });
  const keyId = process.env.RAZORPAY_KEY_ID, secret = process.env.RAZORPAY_KEY_SECRET;
  const planId = process.env[PLANS[plan].env];
  if (!keyId || !secret || !planId)
    return res.status(503).json({ error: 'Checkout is being set up. Please try again shortly.' });
  const auth = Buffer.from(`${keyId}:${secret}`).toString('base64');
  const r = await fetch('https://api.razorpay.com/v1/subscriptions', {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      plan_id: planId, total_count: 120, quantity: 1, customer_notify: 1,
      notes: { plan, email: email.toLowerCase(), product: 'saafly-windows-premium' },
    }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.id) return res.status(502).json({ error: 'Could not start checkout. Please try again.' });
  return res.status(200).json({ key_id: keyId, subscription_id: data.id, description: PLANS[plan].description });
};
