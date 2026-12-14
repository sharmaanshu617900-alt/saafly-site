// Verifies Razorpay Checkout signature: HMAC_SHA256(payment_id|subscription_id, secret).
// Entitlement itself is granted by the webhook (source of truth), not here.
const crypto = require('crypto');
module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!secret) return res.status(503).json({ error: 'Checkout is being set up.' });
  const { razorpay_payment_id, razorpay_subscription_id, razorpay_signature } = req.body || {};
  if (!razorpay_payment_id || !razorpay_subscription_id || !razorpay_signature)
    return res.status(400).json({ error: 'Missing payment details.' });
  const expected = crypto.createHmac('sha256', secret)
    .update(`${razorpay_payment_id}|${razorpay_subscription_id}`).digest('hex');
  const ok = expected.length === razorpay_signature.length &&
    crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(razorpay_signature));
  return res.status(ok ? 200 : 400).json({ verified: ok });
};
