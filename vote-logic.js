// Pure helpers shared by app.js, admin.js and the tests (no DOM access here).
(function (root) {
  'use strict';

  const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const BACKEND_PATTERN = /^https:\/\/script\.google\.com\//;
  const IMAGE_DATA_URL_PATTERN = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
  const MAX_NAME_LENGTH = 80;
  const MAX_TITLE_LENGTH = 80;
  const VOTED_KEY_PREFIX = 'yearbook-vote:';

  /** Returns an error message, or null when the ballot is complete. */
  function validateBallot(ballot, artCount) {
    const name = (ballot.name || '').trim();
    const email = (ballot.email || '').trim();
    if (!Number.isInteger(ballot.artId) || ballot.artId < 1 || ballot.artId > artCount) {
      return 'Please choose one artwork.';
    }
    if (name.length === 0 || name.length > MAX_NAME_LENGTH) return 'Please enter your name.';
    if (!EMAIL_PATTERN.test(email)) return 'Please enter a valid email address.';
    return null;
  }

  function formatDeadline(iso, locale) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString(locale || 'en-US', {
      weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit',
    });
  }

  function votedKey(email) {
    return VOTED_KEY_PREFIX + email.trim().toLowerCase();
  }

  /** True when config.scriptUrl points at a deployed Apps Script Web App. */
  function isBackendUrl(url) {
    return typeof url === 'string' && BACKEND_PATTERN.test(url);
  }

  /**
   * Scales width × height down so the longer side is at most maxSide (never enlarges).
   * @returns {{ width: number, height: number }}
   */
  function fitWithin(width, height, maxSide) {
    const scale = Math.min(1, maxSide / Math.max(width, height));
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
  }

  /** Returns an error message, or null when an admin artwork form is valid. */
  function validateArtworkForm(fields) {
    const title = (fields.title || '').trim();
    const artist = (fields.artist || '').trim();
    if (title.length === 0 || title.length > MAX_TITLE_LENGTH) {
      return 'Please enter a title (up to ' + MAX_TITLE_LENGTH + ' characters).';
    }
    if (artist.length > MAX_TITLE_LENGTH) return 'Artist name must be ' + MAX_TITLE_LENGTH + ' characters or fewer.';
    return null;
  }

  /**
   * Overlays artwork saved by the admin (server list) on the config.js defaults.
   * Slots the admin has not filled keep their default title and placeholder image.
   * @returns {ReadonlyArray<{ id: number, title: string, artist: string, file: string }>}
   */
  function mergeArtworks(defaults, uploaded) {
    const saved = new Map((Array.isArray(uploaded) ? uploaded : []).map((a) => [Number(a && a.id), a]));
    return Object.freeze(defaults.map((art) => {
      const entry = saved.get(art.id);
      if (!entry) return art;
      const hasTitle = typeof entry.title === 'string' && entry.title.trim() !== '';
      const hasImage = typeof entry.image === 'string' && IMAGE_DATA_URL_PATTERN.test(entry.image);
      return Object.freeze({
        id: art.id,
        title: hasTitle ? entry.title : art.title,
        artist: hasTitle ? (typeof entry.artist === 'string' ? entry.artist : '') : art.artist,
        file: hasImage ? entry.image : art.file,
      });
    }));
  }

  const api = Object.freeze({
    validateBallot, formatDeadline, votedKey, isBackendUrl, fitWithin, validateArtworkForm, mergeArtworks,
    VOTED_KEY_PREFIX,
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VoteLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
