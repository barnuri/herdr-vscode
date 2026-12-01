// Assumed Herdr API: herdr languageService.create({ root, server, onMessage }) returns a client with
// send(message), close(), and ready promise. The current herdr.d.ts has no long-lived byte-stream API.
export function languageServiceCapability(api) {
  if (typeof api?.languageService?.create !== "function") {
    return null;
  }
  return api.languageService;
}
