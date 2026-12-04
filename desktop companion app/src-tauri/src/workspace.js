(() => {
  if (window !== window.top || location.origin !== 'https://squadhub.in') return;
  const key = 'squadhub-auth';
  const signOutMarker = 'squadhub-desktop-sign-out';
  if (sessionStorage.getItem(signOutMarker)) {
    localStorage.removeItem(key);
    sessionStorage.removeItem(signOutMarker);
  }
  let previous;
  let pending = false;

  async function publish() {
    if (pending) return;
    let state;
    try { state = JSON.parse(localStorage.getItem(key))?.state; } catch { return; }
    const user = state?.user;
    const session = state?.isAuthenticated && state.accessToken && user?.id
      ? { accessToken: state.accessToken, userId: user.id, userEmail: user.email ?? null,
          displayName: user.display_name ?? null, userType: user.user_type ?? null }
      : null;
    const snapshot = JSON.stringify(session);
    if (snapshot === previous) return;
    pending = true;
    try {
      await window.__TAURI_INTERNALS__.invoke('publish_workspace_session', { session });
      previous = snapshot;
    } catch {
      // A navigation or startup may interrupt the first submission.
    } finally {
      pending = false;
    }
  }

  document.addEventListener('click', (event) => {
    if (!event.isTrusted || event.defaultPrevented || event.button !== 0) return;
    const anchor = event.target.closest?.('a[href]');
    if (!anchor || anchor.hasAttribute('download')) return;
    const url = new URL(anchor.href, location.href);
    if (url.origin === location.origin || !['https:', 'http:', 'mailto:', 'tel:'].includes(url.protocol)) return;
    event.preventDefault();
    window.open(url.href, '_blank', 'noopener,noreferrer');
  });
  window.addEventListener('storage', publish);
  window.addEventListener('focus', publish);
  window.setInterval(publish, 750);
  void publish();
})();
