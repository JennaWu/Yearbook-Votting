// Organizer page: log in, then upload an image + title + artist for each ballot slot.
(function () {
  'use strict';

  const config = window.VOTE_CONFIG;
  const logic = window.VoteLogic;
  const api = window.VoteApi;
  const $ = (id) => document.getElementById(id);

  const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  const MAX_SOURCE_BYTES = 25 * 1024 * 1024;
  const MAX_IMAGE_SIDE = 1200;
  const JPEG_QUALITIES = [0.82, 0.7, 0.55];
  const MAX_UPLOAD_BYTES = 750 * 1024; // keep in sync with MAX_IMAGE_BYTES in Code.gs

  /** Login kept in memory only: refreshing or closing the page logs out. */
  let credentials = null;
  /** Resized images waiting to be saved, keyed by artwork id. */
  let pendingImages = Object.freeze({});

  function setMessage(el, text, tone) {
    el.textContent = text;
    el.dataset.tone = tone || '';
  }

  function pad(id) {
    return String(id).padStart(2, '0');
  }

  function errorText(err, fallback) {
    return err instanceof Error && err.message ? err.message : fallback;
  }

  // ----- login ------------------------------------------------------------------

  async function login(event) {
    event.preventDefault();
    const message = $('login-message');
    if (!logic.isBackendUrl(config.scriptUrl)) {
      return setMessage(message, 'The voting server is not connected yet (scriptUrl in config.js).', 'error');
    }
    const data = new FormData(event.target);
    const attempt = Object.freeze({
      username: String(data.get('username') || '').trim(),
      password: String(data.get('password') || ''),
    });
    if (!attempt.username || !attempt.password) {
      return setMessage(message, 'Please enter your username and password.', 'error');
    }

    $('login-submit').disabled = true;
    setMessage(message, 'Checking…', '');
    try {
      const body = await api.postJson(config.scriptUrl, { action: 'adminLogin', ...attempt });
      if (!body.ok) return setMessage(message, body.error, 'error');
      credentials = attempt;
      event.target.reset();
      setMessage(message, '', '');
      openPanel();
    } catch (err) {
      console.error('Admin login failed', err);
      setMessage(message, 'Could not reach the voting server. Please try again.', 'error');
    } finally {
      $('login-submit').disabled = false;
    }
  }

  function logout() {
    credentials = null;
    pendingImages = Object.freeze({});
    $('slots').replaceChildren();
    $('slots-set').disabled = true;
    $('panel').hidden = true;
    $('login').hidden = false;
  }

  // ----- artwork slots ------------------------------------------------------------

  function textInput(name, value, isRequired) {
    const input = document.createElement('input');
    Object.assign(input, { type: 'text', name, value, maxLength: 80, required: isRequired });
    return input;
  }

  function labelled(text, control) {
    const label = document.createElement('label');
    label.append(text, control);
    return label;
  }

  function buildSlot(art) {
    const item = document.createElement('li');
    const form = document.createElement('form');
    form.className = 'slot-form';
    form.noValidate = true;
    form.id = 'slot-' + art.id;

    const heading = document.createElement('h3');
    heading.className = 'slot-num';
    heading.textContent = '#' + pad(art.id);

    const preview = document.createElement('img');
    Object.assign(preview, { className: 'slot-preview', src: art.file, alt: art.title, width: 600, height: 450 });

    const file = document.createElement('input');
    Object.assign(file, { type: 'file', name: 'image', accept: ACCEPTED_TYPES.join(',') });
    file.addEventListener('change', () => previewImage(form, art.id, file.files[0]));

    const save = document.createElement('button');
    Object.assign(save, { type: 'submit', textContent: 'Save #' + pad(art.id) });

    const message = document.createElement('p');
    message.className = 'message';
    message.setAttribute('role', 'status');

    form.append(heading, preview, labelled('Image', file), labelled('Title', textInput('title', art.title, true)),
      labelled('Artist (optional)', textInput('artist', art.artist, false)), save, message);
    form.addEventListener('submit', (event) => saveSlot(event, art.id));
    item.append(form);
    return item;
  }

  async function openPanel() {
    $('login').hidden = true;
    $('panel').hidden = false;
    setMessage($('panel-message'), 'Loading current artwork…', '');
    const current = await loadCurrentArtworks();
    $('slots').replaceChildren(...current.map(buildSlot));
    $('slots-set').disabled = false;
  }

  async function loadCurrentArtworks() {
    try {
      const body = await api.getJson(config.scriptUrl + '?action=artworks');
      if (!body.ok) throw new Error(body.error || 'Bad artworks response');
      setMessage($('panel-message'), '', '');
      return logic.mergeArtworks(config.artworks, body.data.artworks);
    } catch (err) {
      console.error('Could not load current artwork', err);
      setMessage($('panel-message'), 'Could not load the saved artwork; showing the defaults. You can still upload.', 'error');
      return config.artworks;
    }
  }

  // ----- images -------------------------------------------------------------------

  /** Resizes to MAX_IMAGE_SIDE and re-encodes as JPEG, lowering quality until it fits the upload limit. */
  async function prepareImage(file) {
    if (!ACCEPTED_TYPES.includes(file.type)) throw new Error('Please choose a JPG, PNG or WebP image.');
    if (file.size > MAX_SOURCE_BYTES) throw new Error('That file is too large (max 25 MB).');
    let bitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch (err) {
      throw new Error('Could not read that image. Try saving it as JPG first.');
    }
    const size = logic.fitWithin(bitmap.width, bitmap.height, MAX_IMAGE_SIDE);
    const canvas = document.createElement('canvas');
    Object.assign(canvas, size);
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff'; // transparent PNG areas become white, not black
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    bitmap.close();

    for (const quality of JPEG_QUALITIES) {
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      const data = dataUrl.slice(dataUrl.indexOf(',') + 1);
      if (Math.floor(data.length * 3 / 4) <= MAX_UPLOAD_BYTES) {
        return Object.freeze({ mimeType: 'image/jpeg', data, dataUrl });
      }
    }
    throw new Error('This image is still too large after resizing. Try a simpler or smaller image.');
  }

  async function previewImage(form, artId, file) {
    const message = form.querySelector('.message');
    const { [artId]: _dropped, ...rest } = pendingImages;
    pendingImages = Object.freeze(rest);
    if (!file) return setMessage(message, '', '');
    setMessage(message, 'Preparing image…', '');
    try {
      const image = await prepareImage(file);
      pendingImages = Object.freeze({ ...pendingImages, [artId]: image });
      form.querySelector('.slot-preview').src = image.dataUrl;
      setMessage(message, 'Preview ready. Press Save to upload.', '');
    } catch (err) {
      form.querySelector('input[type="file"]').value = '';
      setMessage(message, errorText(err, 'Could not read that image.'), 'error');
    }
  }

  async function saveSlot(event, artId) {
    event.preventDefault();
    const form = event.target;
    const message = form.querySelector('.message');
    const button = form.querySelector('button[type="submit"]');
    const data = new FormData(form);
    const fields = { title: String(data.get('title') || '').trim(), artist: String(data.get('artist') || '').trim() };
    const problem = logic.validateArtworkForm(fields);
    if (problem) return setMessage(message, problem, 'error');
    if (!credentials) return setMessage(message, 'Please log in again.', 'error');

    const image = pendingImages[artId];
    button.disabled = true;
    setMessage(message, image ? 'Uploading…' : 'Saving…', '');
    try {
      const body = await api.postJson(config.scriptUrl, {
        action: 'saveArtwork', ...credentials, artId, ...fields,
        image: image ? { mimeType: image.mimeType, data: image.data } : null,
      });
      if (!body.ok) return setMessage(message, body.error, 'error');
      const { [artId]: _saved, ...rest } = pendingImages;
      pendingImages = Object.freeze(rest);
      form.querySelector('input[type="file"]').value = '';
      setMessage(message, 'Saved. Voters see it when they reload the page.', 'success');
    } catch (err) {
      console.error('Saving artwork failed', err);
      setMessage(message, 'Could not reach the voting server. Please try again.', 'error');
    } finally {
      button.disabled = false;
    }
  }

  $('login-form').addEventListener('submit', login);
  $('logout').addEventListener('click', logout);
})();
