// Tiny fetch wrapper for the Apps Script backend, shared by app.js and admin.js.
(function (root) {
  'use strict';

  /** GET a JSON envelope { ok, data, error }. */
  async function getJson(url) {
    const res = await fetch(url);
    return res.json();
  }

  /** POST a JSON body. text/plain on purpose: Apps Script cannot answer a CORS preflight. */
  async function postJson(url, body) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
    });
    return res.json();
  }

  root.VoteApi = Object.freeze({ getJson, postJson });
})(window);
