/** Short-lived access for the browser-to-Supabase fast path. */
function fastApiBase64Url_(value) {
  var bytes = typeof value === 'string' ? Utilities.newBlob(value).getBytes() : value;
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/g, '');
}

function getFastApiClientConfig_() {
  if (CONFIG.FAST_API_ENABLED !== true || !CONFIG.GREEN_API_WEBHOOK_KEY) return { enabled:false };
  var now = Math.floor(Date.now() / 1000);
  var payload = fastApiBase64Url_(JSON.stringify({ scope:'office', iat:now, exp:now + 3600 }));
  var signature = fastApiBase64Url_(Utilities.computeHmacSha256Signature(payload, CONFIG.GREEN_API_WEBHOOK_KEY));
  return {
    enabled:true,
    url:'https://rtmninsbqilqoenognzn.supabase.co/functions/v1/crm-api',
    publishableKey:'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJ0bW5pbnNicWlscW9lbm9nbnpuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY5ODI5NTAsImV4cCI6MjEwMjU1ODk1MH0.vj7Kk0zDnPApTJX9ZZRO9HaqDc1cH_oWSqyXdX8jNhA',
    token:payload + '.' + signature,
    expiresAt:now + 3600
  };
}
