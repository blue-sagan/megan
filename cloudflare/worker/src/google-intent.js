export function detectGoogleContextRequest(message) {
  const text = typeof message === "string" ? message : "";
  return {
    gmail: /\b(?:gmail|my inbox|inbox messages|unread emails|recent emails|latest emails|email messages)\b/i.test(text),
    calendar: /\b(?:my calendar|upcoming events|calendar events|my schedule|appointments|meetings this week|events this week)\b/i.test(text)
  };
}
