(function () {
  'use strict';

  const config = window.VOTE_CONFIG;
  const logic = window.VoteLogic;
  const api = window.VoteApi;
  const $ = (id) => document.getElementById(id);
  const isConfigured = logic.isBackendUrl(config.scriptUrl);

  /** Current ballot entries: config.js defaults, replaced once the admin's artwork has loaded. */
  let artworks = config.artworks;

  function setMessage(text, tone) {
    const el = $('message');
    el.textContent = text;
    el.dataset.tone = tone || '';
  }

  function setInputsDisabled(isDisabled) {
    document.querySelectorAll('#vote-form input').forEach((el) => { el.disabled = isDisabled; });
  }

  function renderHeader() {
    document.title = config.title;
    $('page-title').textContent = config.title;
    $('intro').textContent = config.intro;
  }

  function captionText(art) {
    return art.artist ? art.title + ' — ' + art.artist : art.title;
  }

  function buildCard(art) {
    const item = document.createElement('li');
    item.className = 'card';

    const input = document.createElement('input');
    Object.assign(input, { type: 'radio', name: 'artId', value: String(art.id), id: 'art-' + art.id });

    const label = document.createElement('label');
    label.htmlFor = input.id;

    const img = document.createElement('img');
    Object.assign(img, { id: 'art-img-' + art.id, alt: '', loading: 'lazy', width: 600, height: 450 });

    const caption = document.createElement('span');
    caption.className = 'caption';
    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = String(art.id).padStart(2, '0');
    const title = document.createElement('span');
    title.id = 'art-title-' + art.id;
    caption.append(num, title);
    label.append(img, caption);

    const zoom = document.createElement('button');
    zoom.type = 'button';
    zoom.className = 'zoom';
    zoom.id = 'art-zoom-' + art.id;
    zoom.textContent = 'View larger';
    zoom.addEventListener('click', () => openViewer(art.id));

    item.append(input, label, zoom);
    return item;
  }

  /** Fills a card's image and caption from the current artwork data. */
  function updateCard(art) {
    Object.assign($('art-img-' + art.id), { src: art.file, alt: art.title });
    $('art-title-' + art.id).textContent = captionText(art);
    $('art-zoom-' + art.id).setAttribute('aria-label', 'View ' + art.title + ' larger');
  }

  function showArtworks(list) {
    artworks = list;
    artworks.forEach(updateCard);
    $('gallery').removeAttribute('aria-busy');
  }

  function openViewer(artId) {
    const art = artworks.find((a) => a.id === artId);
    if (!art) return;
    $('viewer-img').src = art.file;
    $('viewer-img').alt = art.title;
    $('viewer-title').textContent = captionText(art);
    $('viewer').showModal();
  }

  function setOpen(isOpen, deadlineIso) {
    const when = logic.formatDeadline(deadlineIso);
    $('deadline').textContent = isOpen
      ? 'Voting closes ' + when + '.'
      : 'Voting closed ' + when + '. Thank you for taking part!';
    $('deadline').dataset.state = isOpen ? 'open' : 'closed';
    $('submit').disabled = !isOpen;
    setInputsDisabled(!isOpen);
  }

  async function loadStatus() {
    if (!isConfigured) {
      $('deadline').textContent = 'Preview mode: the voting backend is not connected yet.';
      $('submit').disabled = false;
      return;
    }
    try {
      const body = await api.getJson(config.scriptUrl + '?action=status');
      if (!body.ok) throw new Error(body.error || 'Bad status response');
      setOpen(body.data.isOpen, body.data.deadline);
    } catch (err) {
      console.error('Could not load voting status', err);
      $('deadline').textContent = 'Could not reach the voting server. Please refresh in a moment.';
    }
  }

  /** Loads the artwork the admin uploaded; falls back to config.js images if that fails. */
  async function loadArtworks() {
    if (!isConfigured) return showArtworks(config.artworks);
    try {
      const body = await api.getJson(config.scriptUrl + '?action=artworks');
      if (!body.ok) throw new Error(body.error || 'Bad artworks response');
      showArtworks(logic.mergeArtworks(config.artworks, body.data.artworks));
    } catch (err) {
      console.error('Could not load artwork from the server; showing defaults', err);
      showArtworks(config.artworks);
    }
  }

  function readBallot(form) {
    const data = new FormData(form);
    return {
      name: String(data.get('name') || ''),
      email: String(data.get('email') || ''),
      artId: Number(data.get('artId')),
    };
  }

  async function submitVote(event) {
    event.preventDefault();
    const ballot = readBallot(event.target);
    const problem = logic.validateBallot(ballot, config.artworks.length);
    if (problem) return setMessage(problem, 'error');
    if (localStorage.getItem(logic.votedKey(ballot.email))) {
      return setMessage('This email has already voted from this device.', 'error');
    }
    if (!isConfigured) return setMessage('Preview mode: votes are not being saved yet.', 'error');

    $('submit').disabled = true;
    setMessage('Sending your vote…', '');
    try {
      const body = await api.postJson(config.scriptUrl, ballot);
      if (!body.ok) {
        $('submit').disabled = false;
        return setMessage(body.error, 'error');
      }
      localStorage.setItem(logic.votedKey(ballot.email), String(ballot.artId));
      setMessage('Thank you! Your vote for #' + ballot.artId + ' is counted.', 'success');
      setInputsDisabled(true);
    } catch (err) {
      console.error('Vote submission failed', err);
      $('submit').disabled = false;
      setMessage('Something went wrong sending your vote. Please try again.', 'error');
    }
  }

  renderHeader();
  $('gallery').setAttribute('aria-busy', 'true');
  config.artworks.forEach((art) => $('gallery').append(buildCard(art)));
  $('vote-form').addEventListener('submit', submitVote);
  $('viewer-close').addEventListener('click', () => $('viewer').close());
  $('viewer').addEventListener('click', (e) => { if (e.target === $('viewer')) $('viewer').close(); });
  loadStatus();
  loadArtworks();
})();
