/**
 * stay-guide.js -- /stay/download-your-smart-guide (step 3).
 * Add as a <script type="module"> embed in Webflow (page settings → Before </body>).
 *
 * Handled here:
 *   data-ak="nav-logo"            — swapped for the guest's hotel logo (same as stay-verify.js)
 *   data-ak="trip-heading"        — trip heading line, guest's name (and city) filled in
 *   data-ak="trip-heading-date"   — travel date range, filled in
 *   The Smart Guide is also emailed to the guest once on landing (same as the hotel download-guide pages).
 *   data-ak="download-smart-guide-mobile" / "download-smart-guide-print" — Mobile / Print guides (getSmartGuideTemplate)
 *
 * NOT handled here (wiring them again would double-fire on click):
 *   data-ak-download-guide / data-ak="download-flagship-smart-guide" — stripe-purchase.js reveals and
 *     wires these; on /stay/ pages it sends the guest's hotel (ak-stay-hotel) so the guide is free.
 *   data-ak="download-google-maps-btn" — wired by the KMLExport scripts.js embed
 *     (window.akWireGoogleMapsBtn) through stripe-purchase.js; that embed and its kml-export/*.js
 *     helpers, JSZip and alertify (its toasts) must be on this page.
 * Both read the trip from Firestore/localStorage, which syncWithDB() below fills in when missing.
 */

import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";

// --- Firebase config ---
const firebaseConfig = {
  apiKey: "AIzaSyBQPqbtlfHPLpB-JYbyxDZiugu4NqwpSeM",
  authDomain: "askkhonsu-map.firebaseapp.com",
  projectId: "askkhonsu-map",
  storageBucket: "askkhonsu-map.appspot.com",
  messagingSenderId: "266031876218",
  appId: "1:266031876218:web:ec93411f1c13d9731e93c3",
  measurementId: "G-Z7F4NJ4PHW"
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

// firebase-firestore.js / firebase-functions.js are only needed after sign-in, so they're loaded
// lazily (same as stay-verify.js) instead of blocking this whole module from running.
let dbPromise = null;
function getDb() {
  if (!dbPromise) {
    dbPromise = import("https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js").then(mod => {
      // Long-polling avoids ad blockers / proxies that kill the default WebChannel streaming
      // connection, which is what causes "Could not reach Cloud Firestore backend" timeouts.
      let db;
      try {
        db = mod.initializeFirestore(app, { experimentalAutoDetectLongPolling: true });
      } catch (e) {
        db = mod.getFirestore(app); // Firestore already initialized for this app elsewhere on the page
      }
      return { ...mod, db };
    });
  }
  return dbPromise;
}

let functionsPromise = null;
function getFunctionsMod() {
  if (!functionsPromise) {
    functionsPromise = import("https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js")
      .then(mod => ({ functions: mod.getFunctions(app), httpsCallable: mod.httpsCallable }));
  }
  return functionsPromise;
}

// Same fixed hotels as stay-itinerary.js, only what the heading's city and the nav logo need.
const FIXED_HOTELS = {
  'carlton-arms': { name: 'Carlton Arms Hotel', center: { lat: 40.7401607, lng: -73.9852042 }, logo: 'https://cdn.prod.website-files.com/671ae7755af1656d8b2ea93c/6a85ac90d9eca4697038d8f9_carlton-arms-hotel-logo1.png' },
  'compton': { name: 'The Compton Bentonville', city: 'Bentonville', center: { lat: 36.3720385, lng: -94.2075697 } },
  'king-frederik-inn': { name: 'King Frederik Inn', city: 'Solvang', center: { lat: 34.5957374, lng: -120.1410645 }, logo: 'https://cdn.prod.website-files.com/6acce3a194a75f2b8b61b509/6adb649a66e0d9459a865763_kfi-logo-words.png' },
};
// firebase-auth.js clears ak-flow-trial-hotel/ak-hotel-referral on sign-in, so the hotel is kept in
// ak-stay-hotel (set by the look-up form and stay-itinerary.js), and saved with the trip as stayHotel
// for other devices -- see syncWithDB(). The old keys still count for anyone who picked a hotel before.
const fixedHotelKey = localStorage['ak-stay-hotel'] || localStorage['ak-flow-trial-hotel'] || localStorage['ak-hotel-referral'];
if (fixedHotelKey && !localStorage['ak-stay-hotel']) localStorage['ak-stay-hotel'] = fixedHotelKey;
// Colours: Carlton Arms, Compton and KFI each have a combo class on .page_main.is-hotel (is-carlton /
// is-compton / is-kfi) that carries their Webflow variable mode (Hotel: isCarlton / isCompton). Any other
// hotel gets none of them, so the page keeps .page_main.is-hotel's default colours. The Reluctant Panther
// (a dashboard hotel, no mode of its own) gets is-reluctant, for page styles set on that combo class.
const HOTEL_THEME_CLASSES = { 'carlton-arms': 'is-carlton', compton: 'is-compton', 'king-frederik-inn': 'is-kfi', 'reluctant-panther': 'is-reluctant' };
const $hotelThemed = document.querySelector('.page_main');
// The page's own scrollbar takes its colour from <html>, above .page_main where the hotel's colour is set
// (by its class or inline), so it'd keep Webflow's default. Once the colour is ready it's copied up to
// <html>, and again if it changes; loader.css holds <html>'s colour transparent until then too.
function syncPageBrand() {
  if (!$hotelThemed?.hasAttribute('data-ak-theme-ready')) return;
  const brand = getComputedStyle($hotelThemed).getPropertyValue('--_hotel---brand').trim();
  if (brand) document.documentElement.style.setProperty('--_hotel---brand', brand);
}
if ($hotelThemed) {
  new MutationObserver(syncPageBrand)
    .observe($hotelThemed, { attributes: true, attributeFilter: ['data-ak-theme-ready', 'class', 'style'] });
  syncPageBrand();
}
// Adds the hotel's class and removes every other one in the list. Run again by syncWithDB() when the
// hotel only comes from the trip, as this page doesn't reload for it (stay-itinerary.js does).
const applyHotelThemeClass = hotelKey => Object.entries(HOTEL_THEME_CLASSES)
  .forEach(([key, cls]) => $hotelThemed?.classList.toggle(cls, key === hotelKey));
applyHotelThemeClass(fixedHotelKey);
// loader.css keeps the brand colour transparent until data-ak-theme-ready is set, so Webflow's default
// colour never flashes up before the hotel's class (as on stay-itinerary.js). Set straight away when
// this browser knows the hotel, else once syncWithDB() has had the chance to find it on the trip, and
// after 10s regardless.
// Hotels set up on the Khonsu dashboard (not in FIXED_HOTELS) have no colour mode of their own: as on
// stay-itinerary.js, the dashboard's public form settings give their brand colour and nav logo, each
// optional. dashboardLook resolves to those settings, or null (a fixed hotel, the demo, a hotel the
// dashboard doesn't know, or no answer within 5s and none saved), and the page then looks as it did before. It is
// replaced by syncWithDB() when the hotel only comes from the trip, and revealHotelTheme() waits for
// whichever is current, so the default colour never shows before the hotel's.
const DASHBOARD_HOTEL_URL = 'https://khonsu-widget-production.up.railway.app/v1/hotels/';
const isDashboardHotelKey = key => !!key && !FIXED_HOTELS[key] && key !== 'demo' && /^[a-z0-9-]{1,64}$/.test(key);
const isHttpsUrl = value => typeof value === 'string' && /^https:\/\/[^\s"'<>]+$/.test(value);
// The settings are also kept in this browser (ak-dashboard-look, shared with the other /stay pages), so
// from the second visit on they apply straight away, whatever the network does, and the server's answer
// only refreshes them. Without saved ones the page waits up to 5s for the server; an answer that comes
// later still applies when it arrives, so a slow load never leaves the default colour for good.
let dashboardLook = Promise.resolve(null);
let dashboardLookKey = '';
let shownLogo; // the logo last shown from the settings, so an identical refresh doesn't load it again
const DASHBOARD_LOOK_STORE = 'ak-dashboard-look';
function savedDashboardLook(key) {
  try {
    const saved = JSON.parse(localStorage[DASHBOARD_LOOK_STORE] || 'null');
    return saved?.key === key && saved.look && typeof saved.look === 'object' ? saved.look : null;
  } catch (e) { return null; }
}
function applyDashboardLook(look) {
  if (/^#[0-9a-f]{6}$/i.test(look?.accent || '')) {
    // Webflow works out the lighter shades (completed steps, map key icons) from the brand colour on each
    // hotel's class; a dashboard hotel has none, so they'd keep the default colour unless worked out here.
    $hotelThemed?.style.setProperty('--_hotel---brand', look.accent);
    $hotelThemed?.style.setProperty('--_hotel---brand-050', 'color-mix(in srgb, var(--_hotel---brand) 85%, transparent)');
    $hotelThemed?.style.setProperty('--_hotel---brand-o15', 'color-mix(in srgb, var(--_hotel---brand) 15%, transparent)');
  }
  showBookingButton(look?.booking);
  const logo = isHttpsUrl(look?.logo) ? look.logo : '';
  if (logo === shownLogo) return;
  shownLogo = logo;
  showHotelLogo(logo ? { logo, name: look.name || '' } : null);
}
function useDashboardHotel(key) {
  dashboardLookKey = key;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  const fresh = fetch(`${DASHBOARD_HOTEL_URL}${key}/form`, { signal: controller.signal })
    .then(res => (res.ok ? res.json() : null))
    .then(data => (data?.success ? data : null))
    .catch(() => null)
    .finally(() => clearTimeout(timer));
  const saved = savedDashboardLook(key);
  dashboardLook = (saved ? Promise.resolve(saved) : Promise.race([fresh, new Promise(resolve => setTimeout(() => resolve(null), 5000))]))
    .then(look => {
      if (dashboardLookKey === key) applyDashboardLook(look);
      return look;
    });
  fresh.then(look => {
    if (!look || dashboardLookKey !== key) return;
    try { localStorage[DASHBOARD_LOOK_STORE] = JSON.stringify({ key, look }); } catch (e) {}
    applyDashboardLook(look);
  });
}
const revealHotelTheme = () => dashboardLook.then(() => $hotelThemed?.setAttribute('data-ak-theme-ready', 'true'));
// Lifted for a known hotel below, once useDashboardHotel() has started (see the nav logo).
if (!fixedHotelKey) setTimeout(revealHotelTheme, 10000);
// Resolves once the colour is revealed (straight away if it already is), so a guide download clicked
// during the hold waits for the hotel's real colour instead of sending none. The 10s reveal above
// means this always resolves.
const hotelThemeReady = new Promise(resolve => {
  if (!$hotelThemed || $hotelThemed.hasAttribute('data-ak-theme-ready')) return resolve();
  const observer = new MutationObserver(() => {
    if (!$hotelThemed.hasAttribute('data-ak-theme-ready')) return;
    observer.disconnect();
    resolve();
  });
  observer.observe($hotelThemed, { attributes: true, attributeFilter: ['data-ak-theme-ready'] });
});
let fixedHotel = FIXED_HOTELS[fixedHotelKey] || null;

// The `hotel` sent to the PDF Cloud Function, which skips its purchase check for these (FREE_GUIDE_HOTELS
// in functions/index.js). Same mapping as stripe-purchase.js's getStayHotel(): 'demo' and anything
// unknown go to the demo hotel.
const FREE_GUIDE_HOTELS = ['carlton-arms', 'compton', 'demo-hotel'];
function getGuideHotel() {
  const key = localStorage['ak-stay-hotel'] || '';
  return FREE_GUIDE_HOTELS.includes(key) ? key : 'demo-hotel';
}

// The nav logo (data-ak="nav-logo", Webflow's inline Khonsu SVG): a fixed hotel with its own logo
// swaps the SVG for an <img> of it; every other hotel keeps the SVG. loader.css keeps the logo
// hidden until data-ak-logo-ready is set here, so the Khonsu logo never flashes up first. If the
// hotel's logo fails to load, the SVG is shown instead. (Mirrors stay-itinerary.js.)
const $navLogo = document.querySelector('[data-ak="nav-logo"]');
function revealNavLogo() {
  $navLogo?.setAttribute('data-ak-logo-ready', 'true');
}
function showHotelLogo(hotel = fixedHotel) {
  if (!$navLogo || !hotel?.logo) return revealNavLogo();
  const $logoImg = new Image();
  $logoImg.onload = () => {
    $logoImg.alt = hotel.name;
    $logoImg.className = 'ak-nav-logo-img';
    $navLogo.replaceChildren($logoImg);
    revealNavLogo();
  };
  $logoImg.onerror = revealNavLogo;
  $logoImg.src = hotel.logo;
}
// The booking button at the right of the nav: just before the guest's avatar when they're signed in,
// and at the far right when not (firebase-nav.js empties the avatar, whose 30px box is then hidden): the hotel's booking engine, in
// a new tab. Only for a hotel with a booking link: a dashboard hotel's (set on the dashboard or in the
// self-serve setup, or its own button copied from its website, sent as booking: { url, label, look? }), or a fixed hotel's booking in FIXED_HOTELS. Every
// other hotel's nav is as it was. The words are the hotel's ("Book Now" when it set none), as text.
// It takes the hotel's brand colour, which is copied up to <html> (see syncPageBrand).
const $navLinks = document.querySelector('.naviti_links');
// The booking button's look: the hotel's own button copied from its website (booking.look, from
// the Khonsu server's bookingCopy.js), else the brand colour. Each value is checked again here and
// set one property at a time, so nothing but that property can come through.
const BOOK_BTN_BASE = 'display:inline-block;max-width:45vw;overflow:hidden;text-overflow:ellipsis;vertical-align:middle;padding:8px 16px;border-radius:6px;'
  + 'background:var(--_hotel---brand, #ff651a);color:#fff;font-family:inherit;font-size:14px;font-weight:400;line-height:1.2;'
  + 'text-decoration:none;white-space:nowrap';
const BOOK_LOOK = {
  background: ['background', /^(rgba?\([\d\s.,]+\)|#[0-9a-f]{3,8})$/i],
  color: ['color', /^(rgba?\([\d\s.,]+\)|#[0-9a-f]{3,8})$/i],
  font_family: ['font-family', /^[\w ,'"-]{1,200}$/],
  font_size: ['font-size', /^\d+(\.\d+)?px$/],
  font_weight: ['font-weight', /^([1-9]00|normal|bold)$/],
  font_style: ['font-style', /^(normal|italic)$/],
  letter_spacing: ['letter-spacing', /^(normal|-?\d+(\.\d+)?px)$/],
  text_transform: ['text-transform', /^(none|uppercase|lowercase|capitalize)$/],
  height: ['height', /^\d+(\.\d+)?px$/],
  radius: ['border-radius', /^\d+(\.\d+)?px$/],
};
function styleBookingButton($btn, look, fontCss) {
  $btn.style.cssText = BOOK_BTN_BASE;
  if (!look || typeof look !== 'object') { delete $btn.dataset.copied; return; }
  $btn.dataset.copied = '';
  // As it sits on the hotel's website: its height, the words in the middle.
  $btn.style.setProperty('display', 'inline-flex');
  $btn.style.setProperty('align-items', 'center');
  $btn.style.setProperty('box-sizing', 'border-box');
  $btn.style.setProperty('border-radius', '0');
  for (const [key, [prop, ok]] of Object.entries(BOOK_LOOK)) {
    if (typeof look[key] === 'string' && ok.test(look[key])) $btn.style.setProperty(prop, look[key]);
  }
  // Also as variables, so the phone-size rule in #ak-book-btn-style can cap them.
  for (const [cssVar, key] of [['--ak-h', 'height'], ['--ak-fs', 'font_size'], ['--ak-px', 'padding_x']]) {
    if (typeof look[key] === 'string' && /^\d+(\.\d+)?px$/.test(look[key])) $btn.style.setProperty(cssVar, look[key]);
  }
  if (typeof look.height === 'string' && /^\d+(\.\d+)?px$/.test(look.height)) {
    $btn.style.setProperty('padding-top', '0');
    $btn.style.setProperty('padding-bottom', '0');
  }
  if (typeof look.padding_x === 'string' && /^\d+(\.\d+)?px$/.test(look.padding_x)) {
    $btn.style.setProperty('padding-left', look.padding_x);
    $btn.style.setProperty('padding-right', look.padding_x);
  }
  if (/^[1-6](\.\d+)?px$/.test(look.border_width || '') && /^(solid|dashed|dotted|double)$/.test(look.border_style || '')) {
    $btn.style.setProperty('border', `${look.border_width} ${look.border_style} ${BOOK_LOOK.color[1].test(look.border_color || '') ? look.border_color : 'currentColor'}`);
  }
  // Its font, when the hotel's website loads it from Google Fonts.
  if (typeof fontCss === 'string' && /^https:\/\/fonts\.googleapis\.com\/css2?\?[\w=&:;,.@+%|-]+$/.test(fontCss)
    && ![...document.querySelectorAll('link[data-ak="book-font"]')].some(($l) => $l.href === fontCss)) {
    const $font = document.createElement('link');
    $font.rel = 'stylesheet';
    $font.href = fontCss;
    $font.dataset.ak = 'book-font';
    document.head.append($font);
  }
}
function showBookingButton(booking) {
  let $btn = $navLinks?.querySelector('[data-ak="book-now"]');
  const url = typeof booking?.url === 'string' && /^https?:\/\/[^\s"'<>]+$/.test(booking.url) ? booking.url : '';
  if (!$navLinks || !url) { $btn?.remove(); return; }
  if (!$btn) {
    $btn = document.createElement('a');
    $btn.dataset.ak = 'book-now';
    $btn.className = 'ak-book-btn';
    $btn.target = '_blank';
    $btn.rel = 'noopener';
    $navLinks.insertBefore($btn, $navLinks.querySelector('[data-ak="user-avatar"]'));
    // Only while the button is there, so a nav without one is as it was. .naviti_links spaces its items
    // 3rem apart; the button and the avatar sit closer, at 1rem. A copied button dims a little on hover.
    if (!document.getElementById('ak-book-btn-style')) {
      const $style = document.createElement('style');
      $style.id = 'ak-book-btn-style';
      $style.textContent = '.naviti_links:has(> [data-ak="book-now"]) > [data-ak="user-avatar"]:empty{display:none}'
        + '.naviti_links > [data-ak="book-now"]:has(+ [data-ak="user-avatar"]:not(:empty)){margin-right:-2rem}'
        + '[data-ak="book-now"][data-copied]:hover{opacity:.88}'
        // On phones a copied button is kept to a nav-friendly size: at most 40px tall, 13px text.
        + '@media (max-width:767px){[data-ak="book-now"][data-copied]{max-height:40px!important;'
        + 'font-size:min(var(--ak-fs,13px),13px)!important;padding-left:min(var(--ak-px,14px),14px)!important;'
        + 'padding-right:min(var(--ak-px,14px),14px)!important}}';
      document.head.append($style);
    }
  }
  styleBookingButton($btn, booking.look, booking.font_css);
  $btn.href = url;
  $btn.textContent = (typeof booking.label === 'string' && booking.label.trim().slice(0, 30)) || 'Book Now';
}
// A dashboard hotel's logo (or the Khonsu one) is shown once its settings arrive, from useDashboardHotel().
if (isDashboardHotelKey(fixedHotelKey)) useDashboardHotel(fixedHotelKey);
else { showHotelLogo(); showBookingButton(fixedHotel?.booking); }
setTimeout(revealNavLogo, 10000);
if (fixedHotelKey) revealHotelTheme();

const $tripHeadingLine = document.querySelector('[data-ak="trip-heading"]');
const $tripDateLine = document.querySelector('[data-ak="trip-heading-date"]');

// Captured once, before restoreTripHeadingName() ever mutates it — the Webflow markup's own
// h2 text (e.g. "My trip to New York City") is the template; only its first word (and the city,
// for a hotel outside NYC) gets swapped.
const $headingH2 = $tripHeadingLine?.querySelector('h2') || null;
const headingTemplateText = $headingH2?.textContent ?? '';

// --- Trip heading ---
// Mirrors stay-itinerary.js's getTripCity(): a fixed hotel's own city wins, otherwise the saved
// hotel's city -- unless that hotel was left over from a fixed-hotel visit.
function isNearHotel(location, hotel) {
  if (!location) return false;
  const { lat, lng } = hotel.center;
  return Math.abs(location.lat - lat) < 0.005 && Math.abs(location.lng - lng) < 0.005;
}

function isLeftoverFixedHotel(hotel) {
  if (hotel.fixedHotel) return true;
  if (hotel.guestPicked) return false;
  return Object.values(FIXED_HOTELS).some(entry => isNearHotel(hotel.location, entry));
}

function getTripCity() {
  if (fixedHotel?.city) return fixedHotel.city;
  let hotel;
  try { hotel = JSON.parse(localStorage['ak-hotel'] || 'null'); } catch (e) { hotel = null; }
  if (!hotel?.city) return '';
  if (fixedHotel ? !isNearHotel(hotel.location, fixedHotel) : isLeftoverFixedHotel(hotel)) return '';
  return hotel.city;
}

// Returns true only if a trip name was actually filled in.
function restoreTripHeadingName() {
  if (!$headingH2 || !headingTemplateText) return false;
  const city = getTripCity();
  let headingText = city ? headingTemplateText.replace(/(\bto\s+).+$/i, `$1${city}`) : headingTemplateText;
  let tripName = localStorage['ak-user-name'] || auth.currentUser?.displayName?.split(/\s+/)[0] || auth.currentUser?.email?.split('@')[0] || '';
  if (tripName) {
    tripName = tripName.charAt(0).toUpperCase() + tripName.slice(1).toLowerCase();
    headingText = headingText.replace(/^\S+/, `${tripName}'s`);
  }
  $headingH2.textContent = headingText;
  return !!tripName;
}

function restoreTripDateLine() {
  const days = getTravelDayDates();
  if (!$tripDateLine || !days.length) return;

  const monthArr = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fmt = d => `${monthArr[d.getMonth()]} ${d.getDate()}`;

  const $children = $tripDateLine.children;
  if ($children.length < 2) return;

  // The dates are straight in the <p> here (Carlton Arms pages wrap them in an <em>).
  const $first = $children[0].querySelector('p em') || $children[0].querySelector('p');
  const $last = $children[$children.length - 1].querySelector('p em') || $children[$children.length - 1].querySelector('p');
  if ($first) $first.textContent = fmt(days[0]);
  if ($last) $last.textContent = fmt(days[days.length - 1]);
}

// --- Saved trip ---
function getTravelDayDates() {
  if (!localStorage['ak-travel-days']) return [];

  let flatpickrDate;
  try {
    ({ flatpickrDate } = JSON.parse(localStorage['ak-travel-days']));
  } catch (e) {
    return [];
  }
  if (!flatpickrDate) return [];

  const [startRaw, endRaw] = flatpickrDate.split(/\s+to\s+/);
  const startDate = new Date(startRaw);
  const endDate = new Date(endRaw || startRaw);
  if (isNaN(startDate) || isNaN(endDate)) return [];

  const msPerDay = 24 * 60 * 60 * 1000;
  const totalDays = Math.round((endDate.getTime() - startDate.getTime()) / msPerDay) + 1;
  if (totalDays < 1) return [];

  const days = [];
  for (let i = 0; i < totalDays; i++) {
    const d = new Date(startDate);
    d.setDate(d.getDate() + i);
    days.push(d);
  }
  return days;
}

// Restores whatever this user last saved to Firestore into localStorage. Nothing gets edited on this
// page, so a value already in localStorage (carried over from the earlier steps) is kept as-is and the
// DB only fills in whatever's missing locally. The Google Maps export (KMLExport scripts.js) reads the
// trip from these same keys, airports included.
async function syncWithDB() {
  const userMail = localStorage['ak-referrer-mail'] || localStorage['ak-userMail'];
  if (!userMail) return;

  const { db, doc, getDoc } = await getDb();
  const docSnap = await getDoc(doc(db, 'locationsData', `user-${userMail}`));
  if (!docSnap.exists()) return;
  const dbData = docSnap.data();

  if (!localStorage['ak-travel-days'] && dbData.travelDates) localStorage['ak-travel-days'] = dbData.travelDates;
  if (!localStorage['ak-user-name'] && dbData.tripName) localStorage['ak-user-name'] = dbData.tripName;
  if (!localStorage['ak-attractions-saved'] && dbData.savedAttractions) localStorage['ak-attractions-saved'] = dbData.savedAttractions;
  if (!localStorage['ak-hotel'] && dbData.hotel) localStorage['ak-hotel'] = dbData.hotel;
  // Only a picked place goes under ak-arrival-airport / ak-departure-airport. An arrival/departure
  // saved with no place (just the mode and typed details) is the itinerary page's draft, and putting
  // it here would make that page take it for a pick and keep a stale draft's mode.
  for (const [storageKey, dbKey] of [['ak-arrival-airport', 'arrivalAirport'], ['ak-departure-airport', 'departureAirport']]) {
    if (localStorage[storageKey] || !dbData[dbKey]) continue;
    let saved = null;
    try {
      saved = JSON.parse(dbData[dbKey]);
    } catch (e) {}
    if (saved?.location) localStorage[storageKey] = dbData[dbKey];
  }

  // This browser doesn't know the trip's hotel (another device, cleared storage): take it from the
  // trip -- stayHotel, or for trips saved before that, the key stay-itinerary.js put on the saved hotel.
  if (!localStorage['ak-stay-hotel']) {
    let savedHotel = null;
    try { savedHotel = JSON.parse(dbData.hotel || 'null'); } catch (e) {}
    const tripHotelKey = dbData.stayHotel || (FIXED_HOTELS[savedHotel?.fixedHotel] ? savedHotel.fixedHotel : '');
    if (tripHotelKey) {
      localStorage['ak-stay-hotel'] = tripHotelKey;
      applyHotelThemeClass(tripHotelKey);
      if (FIXED_HOTELS[tripHotelKey] && !fixedHotel) {
        fixedHotel = FIXED_HOTELS[tripHotelKey];
        showHotelLogo();
        showBookingButton(fixedHotel.booking);
      } else if (isDashboardHotelKey(tripHotelKey)) {
        useDashboardHotel(tripHotelKey);
      }
    }
  }
}

// --- Auto-email the Smart Guide PDF on landing ---
// Same as the hotel download-guide pages: once per browser session, deferred to an idle moment so it
// doesn't compete with the page loading. It calls the same generateAdvancedItineraryPdf Cloud Function
// the Smart Guide button uses; sendEmail:true makes it email the PDF (and the Google Maps file) instead
// of returning it, so nothing downloads here. The server skips a repeat send if the trip hasn't
// changed since the last email (guideEmailedSnapshot), and refuses an empty itinerary.
function emailSmartGuideOnLanding(user) {
  const flagKey = `ak-guide-emailed-${user.email}`;
  if (sessionStorage.getItem(flagKey)) return;
  sessionStorage.setItem(flagKey, '1');

  const fire = async () => {
    try {
      const { functions, httpsCallable } = await getFunctionsMod();
      const generateAdvancedItineraryPdf = httpsCallable(functions, 'generateAdvancedItineraryPdf', { timeout: 120000 });
      await generateAdvancedItineraryPdf({ userId: `user-${user.email}`, sendEmail: true, hotel: getGuideHotel() });
    } catch (err) {
      // Let a later landing in this tab retry (e.g. no saved itinerary yet, or a timeout).
      sessionStorage.removeItem(flagKey);
      console.error('Failed to email Smart Guide on landing:', err);
    }
  };

  if ('requestIdleCallback' in window) {
    requestIdleCallback(fire, { timeout: 5000 });
  } else {
    setTimeout(fire, 2000);
  }
}

// --- Smart Guide templates: Mobile / Print ---
// data-ak="download-smart-guide-mobile" / "download-smart-guide-print" (two of each on the page). The
// getSmartGuideTemplate Cloud Function builds the guest's guide from their saved trip and returns a
// link to it. Its Storage file is marked as a download, so going to the link saves it and the guest
// stays on this page. Webflow hides the buttons with data-ak-hidden.
// Registered before wireDownloadButtonLock() below, in the capture phase, so it sees whether another
// download has these buttons locked before the lock marks the clicked one too.
const TEMPLATE_GUIDE_FORMATS = {
  'download-smart-guide-mobile': 'mobile',
  'download-smart-guide-print': 'print',
};
const TEMPLATE_GUIDE_SELECTOR = Object.keys(TEMPLATE_GUIDE_FORMATS).map(k => `[data-ak="${k}"]`).join(', ');

function injectTemplateSpinnerStyle() {
  if (document.getElementById('ak-template-spinner-style')) return;
  const style = document.createElement('style');
  style.id = 'ak-template-spinner-style';
  style.textContent = `
    @keyframes ak-template-spin { to { transform: rotate(360deg); } }
    .ak-template-loading { display: inline-flex; align-items: center; gap: 8px; }
    .ak-template-spinner {
      display: inline-block; width: 14px; height: 14px; border-radius: 50%;
      border: 2px solid currentColor; border-top-color: transparent;
      animation: ak-template-spin 0.7s linear infinite; opacity: 0.8;
    }`;
  document.head.appendChild(style);
}

// Same wording as stripe-purchase.js's showDownloadError. failed-precondition messages (no saved or
// an empty itinerary) are written for guests and shown as they come.
function showTemplateGuideError(err) {
  const SUPPORT = 'If this keeps happening, email hello@askkhonsu.com.';
  const code = (err?.code || '').replace(/^functions\//, '');
  let message;
  if (!navigator.onLine) {
    message = "You're offline — please check your internet connection and try again.";
  } else if (code === 'failed-precondition' && err.message) {
    message = err.message;
  } else if (code === 'unauthenticated' || code === 'permission-denied') {
    message = 'Your session has expired. Please log in again to download your guide.';
  } else if (code === 'deadline-exceeded' || code === 'unavailable') {
    message = 'Your guide took too long to build. Please try again in a moment.';
  } else {
    message = `Something went wrong creating your guide. Please try again. ${SUPPORT}`;
  }
  if (window.alertify?.alert) window.alertify.alert(message);
  else alert(message);
}

// The brand colour as this page shows it (Webflow's --_hotel---brand on .page_main), sent so the guide
// PDFs use it -- a hotel class's colour, or .page_main's own default when there's no class. Nothing is
// sent (guides keep their orange) only if the variable isn't set. A probe element resolves the variable
// whatever its format (hex, hsl, another variable) to a plain colour, sent as #rrggbb; a see-through
// value (loader.css's hold) is skipped.
function getGuideAccent() {
  if (!$hotelThemed || !getComputedStyle($hotelThemed).getPropertyValue('--_hotel---brand').trim()) return undefined;
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;visibility:hidden;color:var(--_hotel---brand);';
  $hotelThemed.appendChild(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  let rgb, alpha = 1;
  const m = color.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/);
  const s = color.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\s*\)$/);
  if (m) { rgb = [m[1], m[2], m[3]].map(Number); if (m[4] !== undefined) alpha = +m[4]; }
  else if (s) { rgb = [s[1], s[2], s[3]].map(v => +v * 255); if (s[4] !== undefined) alpha = +s[4]; }
  if (!rgb || alpha < 1) return undefined;
  return `#${rgb.map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
}

function wireTemplateGuideButtons() {
  document.querySelectorAll(TEMPLATE_GUIDE_SELECTOR).forEach($btn => $btn.removeAttribute('data-ak-hidden'));

  document.addEventListener('click', async e => {
    const $btn = e.target.closest(TEMPLATE_GUIDE_SELECTOR);
    if (!$btn) return;
    e.preventDefault();
    // Locked by another download in progress (this one, the Smart Guide or the Google Maps export).
    if ($btn.disabled || $btn.hasAttribute('disabled')) return;

    const user = auth.currentUser;
    if (!user) return showTemplateGuideError({ code: 'unauthenticated' });

    // Not marked disabled yet: wireDownloadButtonLock's listener runs after this one on the same click,
    // and it only locks the other buttons if this one isn't disabled; it then marks this one disabled
    // itself, which also blocks a double click. The setTimeout lets it run first -- an await alone
    // isn't enough, as the browser runs this function's continuation before the next listener.
    injectTemplateSpinnerStyle();
    const original = $btn.innerHTML;
    $btn.style.minWidth = `${$btn.getBoundingClientRect().width}px`;
    $btn.innerHTML = '<span class="ak-template-loading"><span class="ak-template-spinner"></span>Creating Guide...</span>';
    try {
      await new Promise(resolve => setTimeout(resolve, 0));
      $btn.disabled = true;
      const [{ functions, httpsCallable }] = await Promise.all([getFunctionsMod(), hotelThemeReady.then(() => dashboardLook)]);
      const getSmartGuideTemplate = httpsCallable(functions, 'getSmartGuideTemplate', { timeout: 130000 });
      const { data } = await getSmartGuideTemplate({
        userId: `user-${user.email}`,
        hotel: getGuideHotel(),
        format: TEMPLATE_GUIDE_FORMATS[$btn.dataset.ak],
        accent: getGuideAccent(),
      });
      if (!data?.url) throw new Error('No guide link returned');
      window.location.href = data.url;
    } catch (err) {
      console.error('Template guide download error:', err);
      showTemplateGuideError(err);
    } finally {
      $btn.innerHTML = original;
      $btn.style.minWidth = '';
      // The lock watches the `disabled` attribute and releases the other buttons once this button's
      // `.disabled` reads false, so toggle the attribute to wake it.
      $btn.disabled = false;
      $btn.setAttribute('disabled', '');
      $btn.removeAttribute('disabled');
    }
  }, true);
}
wireTemplateGuideButtons();

// --- Cross-button click lock: Smart Guide downloads + Google Maps export share this ---
// stripe-purchase.js and KMLExport/scripts.js each disable the buttons in their own group while a
// download runs, and set `.disabled` back to false when done. This extends that lock across all the
// groups, using the clicked button's own `disabled` as the signal that its flow has finished.
// (Same as the hotel download-guide pages, plus the flagship guide and Mobile / Print template buttons.)
function wireDownloadButtonLock() {
  const selector = '[data-ak-download-guide="true"], [data-ak="download-flagship-smart-guide"], [data-ak="download-google-maps-btn"], ' +
    TEMPLATE_GUIDE_SELECTOR;

  document.addEventListener('click', e => {
    const $clicked = e.target.closest(selector);
    if (!$clicked || $clicked.disabled) return;

    const $others = Array.from(document.querySelectorAll(selector)).filter(b => b !== $clicked);
    if (!$others.length) return;

    $others.forEach(b => {
      b.disabled = true;
      b.style.opacity = '0.9';
    });
    $clicked.disabled = true;

    const observer = new MutationObserver(() => {
      if ($clicked.disabled) return;
      $others.forEach(b => {
        b.disabled = false;
        b.style.opacity = '';
      });
      observer.disconnect();
    });
    observer.observe($clicked, { attributes: true, attributeFilter: ['disabled'] });
  }, true);
}
wireDownloadButtonLock();


// --- Redirect when signed out ---
function siblingPagePath(targetSlug) {
  const segments = window.location.pathname.split('/').filter(Boolean);
  segments[segments.length - 1] = targetSlug;
  return '/' + segments.join('/');
}

function redirectToStep1(message) {
  showRedirectLoader(message);
  setTimeout(() => { window.location.href = siblingPagePath('itinerary'); }, 1500);
}

function showRedirectLoader(message) {
  if (!document.getElementById('sg-spinner-style')) {
    const style = document.createElement('style');
    style.id = 'sg-spinner-style';
    style.textContent = "@keyframes sg-spin { to { transform: rotate(360deg); } }";
    document.head.appendChild(style);
  }
  const overlay = document.createElement('div');
  overlay.id = 'sg-loader-overlay';
  Object.assign(overlay.style, {
    position: 'fixed', inset: '0',
    background: 'rgba(255,255,255,0.5)',
    display: 'flex', flexDirection: 'column',
    alignItems: 'center', justifyContent: 'center',
    gap: '12px', zIndex: '9999',
  });
  [ 'Redirecting...', message ].forEach(text => {
    const p = document.createElement('p');
    p.textContent = text;
    Object.assign(p.style, { margin: '0', fontSize: '14px', color: '#111' });
    overlay.appendChild(p);
  });
  const spinner = document.createElement('div');
  Object.assign(spinner.style, {
    width: '40px', height: '40px',
    border: '4px solid #e5e7eb', borderTopColor: '#111',
    borderRadius: '50%', animation: 'sg-spin 0.7s linear infinite',
  });
  overlay.appendChild(spinner);
  document.body.appendChild(overlay);
}

// --- Start ---
// Everything here reads only localStorage, which is already filled in when coming from the earlier
// steps, so render straight away.
restoreTripDateLine();
$tripDateLine?.removeAttribute('data-ak-skeleton-pulse');
if (restoreTripHeadingName()) $tripHeadingLine?.removeAttribute('data-ak-skeleton-pulse');

(async () => {
  const user = await new Promise(resolve => {
    const unsubscribe = onAuthStateChanged(auth, u => { unsubscribe(); resolve(u); });
  });
  if (!user) {
    redirectToStep1('User not logged in');
    return;
  }

  // Bridge: keep ak-userMail consistent with the signed-in account (mirrors stay-itinerary.js).
  localStorage['ak-userMail'] = user.email;
  restoreTripHeadingName();
  $tripHeadingLine?.removeAttribute('data-ak-skeleton-pulse');

  try {
    await syncWithDB();
  } catch (err) {
    console.error('Could not load the saved trip', err);
  } finally {
    revealHotelTheme();
  }
  // Re-run in case travelDates/tripName/hotel only existed in the DB.
  restoreTripHeadingName();
  restoreTripDateLine();

  emailSmartGuideOnLanding(user);
})();
