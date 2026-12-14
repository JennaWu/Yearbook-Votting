// Pure helpers shared by app.js and the tests (no DOM access here).
(function (root) {
  'use strict';

  const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const MAX_NAME_LENGTH = 80;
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

  const api = Object.freeze({ validateBallot, formatDeadline, votedKey, VOTED_KEY_PREFIX });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VoteLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
