// Site settings. Edit this file, then commit and push.
window.VOTE_CONFIG = Object.freeze({
  // Web App URL from Apps Script → Deploy → Manage deployments (ends in /exec).
  scriptUrl: 'https://script.google.com/macros/s/AKfycbxAk1FK0RXM6ACgIr97PoyCg3Estl8N6xR6PVRxsV0Ff9QMxBr1VDewYmDZpaS31LmWgg/exec',

  title: 'Yearbook Art Vote',
  intro: 'Eleven pieces made the shortlist. Pick the one you want in the yearbook.',

  // Exactly 11 entries; ids 1–11 must match ART_COUNT in apps-script/Code.gs.
  // Put image files in the images/ folder and update "file" to match (e.g. images/01.jpg).
  artworks: Object.freeze([
    { id: 1, title: 'Artwork 1', artist: '', file: 'images/01.svg' },
    { id: 2, title: 'Artwork 2', artist: '', file: 'images/02.svg' },
    { id: 3, title: 'Artwork 3', artist: '', file: 'images/03.svg' },
    { id: 4, title: 'Artwork 4', artist: '', file: 'images/04.svg' },
    { id: 5, title: 'Artwork 5', artist: '', file: 'images/05.svg' },
    { id: 6, title: 'Artwork 6', artist: '', file: 'images/06.svg' },
    { id: 7, title: 'Artwork 7', artist: '', file: 'images/07.svg' },
    { id: 8, title: 'Artwork 8', artist: '', file: 'images/08.svg' },
    { id: 9, title: 'Artwork 9', artist: '', file: 'images/09.svg' },
    { id: 10, title: 'Artwork 10', artist: '', file: 'images/10.svg' },
    { id: 11, title: 'Artwork 11', artist: '', file: 'images/11.svg' },
  ]),
});
