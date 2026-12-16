// Site settings. Edit this file, then commit and push.
window.VOTE_CONFIG = Object.freeze({
  // Web App URL from Apps Script → Deploy → Manage deployments (ends in /exec).
  scriptUrl: 'https://script.google.com/macros/s/AKfycbxAk1FK0RXM6ACgIr97PoyCg3Estl8N6xR6PVRxsV0Ff9QMxBr1VDewYmDZpaS31LmWgg/exec',

  title: 'Yearbook Art Vote',
  intro: 'Eleven pieces made the shortlist. Pick the one you want in the yearbook.',

  // Exactly 11 entries; ids 1–11 must match ART_COUNT in apps-script/Code.gs.
  // Images live in images/ (resized from yearbook-cover/). Edit title/artist here.
  artworks: Object.freeze([
    { id: 1, title: 'Artwork 1', artist: '', file: 'images/01.jpg' },
    { id: 2, title: 'Artwork 2', artist: '', file: 'images/02.jpg' },
    { id: 3, title: 'Artwork 3', artist: '', file: 'images/03.jpg' },
    { id: 4, title: 'Artwork 4', artist: '', file: 'images/04.jpg' },
    { id: 5, title: 'Artwork 5', artist: '', file: 'images/05.jpg' },
    { id: 6, title: 'Artwork 6', artist: '', file: 'images/06.jpg' },
    { id: 7, title: 'Artwork 7', artist: '', file: 'images/07.jpg' },
    { id: 8, title: 'Artwork 8', artist: '', file: 'images/08.jpg' },
    { id: 9, title: 'Artwork 9', artist: '', file: 'images/09.jpg' },
    { id: 10, title: 'Artwork 10', artist: '', file: 'images/10.jpg' },
    { id: 11, title: 'Artwork 11', artist: '', file: 'images/11.jpg' },
  ]),
});
