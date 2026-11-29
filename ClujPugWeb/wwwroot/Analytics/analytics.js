// What visitors look at on clujpug.ro, and for how long, sent to Google Analytics 4.
//
// The site is a single page, so on its own GA4 sees one page view and the time spent on
// it. This file tells it which plan is shown, where the map is, which PUZ is open and
// which part of Legendă / UTR-uri is on screen - reached by scrolling or by the links in
// the top bar alike - and for how long. Scripts.js reports what only it knows (the plan,
// the map view, the PUZ plates drawn, the PUZ details window) through cpugAnalytics.*;
// the rest is read from the page here.
//
// Time counts only while the page is in front and the visitor has used it - mouse,
// keys, touch, scrolling - within the last IDLE_MS, so a tab left open overnight counts
// for nothing. Each stretch of time is sent when what is on screen changes, when the
// page goes to the background, or when the visitor goes idle.
//
// Events and their parameters; every *_time event also carries duration_sec.
//   plan_time        plan                                  on the PUG or on the PUZ plates
//   plan_select      plan                                  a click on the PUG / PUZ switch
//   map_time         plan, zoom, map_center ("lat,lng")    one map view, while the map is on screen
//   plate_time       plan, plate                           a plate in view: a locality's PUG from zoom
//                                                          14, a PUZ from zoom 15 (where it is drawn)
//   puz_open         puz_id, opened_from                   a PUZ's details opened from the map, the
//                                                          legend or a ?puz= link
//   puz_info_time    puz_id                                its details open, with the map on screen
//   section_time     section, plan, locality, section_item the part of the page in the middle of the
//                                                          screen: map, legenda, utruri or other; the
//                                                          item is the open UTR group or the PUZ card
//   locality_select  section, locality                     a click on a locality tab (the tabs also
//                                                          follow the map by themselves)
//   utr_open         locality, section_item                a UTR group opened
//   search           search_term, search_results           a PUZ search, once typing stops
//   opacity_change   opacity                               the transparency slider let go
//   ad_view          placement (card | banner)             an ad seen, once per visit
//   ad_click         placement
//   ad_close         placement
// GA4 records page views, scrolling, PDF downloads and outbound clicks by itself.
// Parameters only show in GA4 reports once registered under Admin > Custom definitions:
// each as a custom dimension (event scope), duration_sec as a custom metric in seconds.
// search_term is built in.
var cpugAnalytics = (function () {
    var IDLE_MS = 3 * 60 * 1000;
    var IDLE_CHECK_MS = 15 * 1000;
    var MAX_STRETCH_SEC = 30 * 60;
    var SETTLE_MS = 300;
    var SEARCH_SETTLE_MS = 2000;
    var MAX_VALUE_LENGTH = 100;   // GA4 cuts parameter values longer than this
    var PUG_PLATE_MIN_ZOOM = 14;

    var ready = false;
    var state = {
        plan: null,
        map: null,              // { zoom, center: "lat,lng" }
        localitiesInView: [],
        puzPlatesInView: [],
        openPuz: null
    };

    function send(name, params) {
        if (window.gtag) {
            window.gtag('event', name, params);
        }
    }

    // --- Active time -------------------------------------------------------------

    var activeMs = 0;           // counted up to activeSince
    var activeSince = null;     // start of the stretch being counted; null while paused
    var lastInput = Date.now();

    function clock() {
        return activeMs + (activeSince === null ? 0 : Date.now() - activeSince);
    }

    function resume() {
        if (activeSince === null && document.visibilityState === 'visible') {
            activeSince = Date.now();
        }
    }

    function pause(until) {
        if (activeSince !== null) {
            activeMs += Math.max(0, (until || Date.now()) - activeSince);
            activeSince = null;
        }
    }

    function onInput() {
        lastInput = Date.now();
        resume();
    }

    // Reading without touching anything counts up to IDLE_MS; after that, nothing.
    function checkIdle() {
        if (activeSince !== null && Date.now() - lastInput > IDLE_MS) {
            pause(lastInput + IDLE_MS);
            flushAll();
        }
    }

    function onVisibilityChange() {
        if (document.visibilityState === 'visible') {
            onInput();
        } else {
            pause();
            flushAll();
        }
    }

    // --- Stretches of time -------------------------------------------------------

    // Time on one thing. set() with another key sends the time on the old one and
    // starts counting the new one; a null key counts nothing.
    function Stretch(eventName, minSec) {
        this.eventName = eventName;
        this.minSec = minSec;
        this.key = null;
        this.params = null;
        this.start = 0;
    }

    Stretch.prototype.set = function (key, params) {
        if (key === this.key) {
            return;
        }
        this.flush();
        this.key = key;
        this.params = params;
    };

    Stretch.prototype.flush = function () {
        var now = clock();
        if (this.key !== null) {
            var seconds = Math.min(Math.round((now - this.start) / 1000), MAX_STRETCH_SEC);
            if (seconds >= this.minSec) {
                send(this.eventName, Object.assign({ duration_sec: seconds }, this.params));
            }
        }
        this.start = now;
    };

    // Several things at once - the plates in view - each with its own stretch.
    function Stretches(eventName, minSec) {
        this.eventName = eventName;
        this.minSec = minSec;
        this.items = {};
    }

    // entries: { key: params } for everything in view now.
    Stretches.prototype.set = function (entries) {
        var items = this.items;
        Object.keys(items).forEach(function (key) {
            if (!(key in entries)) {
                items[key].flush();
                delete items[key];
            }
        });
        Object.keys(entries).forEach(function (key) {
            if (!items[key]) {
                items[key] = new Stretch(this.eventName, this.minSec);
                items[key].set(key, entries[key]);
            }
        }, this);
    };

    Stretches.prototype.flush = function () {
        var items = this.items;
        Object.keys(items).forEach(function (key) { items[key].flush(); });
    };

    var planTime = new Stretch('plan_time', 1);
    var mapTime = new Stretch('map_time', 2);
    var plateTime = new Stretches('plate_time', 2);
    var puzInfoTime = new Stretch('puz_info_time', 1);
    var sectionTime = new Stretch('section_time', 2);

    function flushAll() {
        [planTime, mapTime, plateTime, puzInfoTime, sectionTime].forEach(function (stretch) {
            stretch.flush();
        });
    }

    // --- What is on screen -------------------------------------------------------

    function refresh() {
        if (!ready) {
            return;
        }
        var screen = readScreen();
        var plan = state.plan;
        planTime.set(plan, { plan: plan });

        var map = screen.mapOnScreen ? state.map : null;
        mapTime.set(map ? [plan, map.zoom, map.center].join('|') : null,
            map ? { plan: plan, zoom: map.zoom, map_center: map.center } : null);

        // At city zoom every locality is in view, so a PUG plate only counts from
        // PUG_PLATE_MIN_ZOOM, where the map shows one or two of them.
        var plates = {};
        if (map) {
            var inView = plan === 'puz' ? state.puzPlatesInView
                : map.zoom >= PUG_PLATE_MIN_ZOOM ? state.localitiesInView : [];
            inView.forEach(function (id) {
                plates[plan + ':' + id] = { plan: plan, plate: id };
            });
        }
        plateTime.set(plates);

        var openPuz = screen.mapOnScreen ? state.openPuz : null;
        puzInfoTime.set(openPuz, { puz_id: openPuz });

        sectionTime.set([screen.section, plan, screen.locality, screen.item].join('|'), {
            section: screen.section,
            plan: plan,
            locality: screen.locality,
            section_item: screen.item
        });
    }

    var refreshTimer = null;

    function refreshSoon() {
        if (refreshTimer === null) {
            refreshTimer = setTimeout(function () {
                refreshTimer = null;
                refresh();
            }, SETTLE_MS);
        }
    }

    // The map counts as seen while at least a third of the screen shows it. The section
    // read is the one across the middle of the screen.
    function readScreen() {
        var height = window.innerHeight;
        var middle = height / 2;
        var mapElement = document.getElementById('map');
        var mapOnScreen = false;
        if (mapElement) {
            var mapBox = mapElement.getBoundingClientRect();
            mapOnScreen = Math.min(mapBox.bottom, height) - Math.max(mapBox.top, 0) >= height / 3;
        }

        var section = 'other';
        var sectionElement = null;
        ['map', 'legenda', 'utruri'].some(function (id) {
            var element = document.getElementById(id);
            if (element && elementAt([element], middle)) {
                section = id;
                sectionElement = element;
                return true;
            }
            return false;
        });

        // In PUZ mode the legend lists PUZ-uri instead of the localities' PUG legends.
        var puzLegend = section === 'legenda' && state.plan === 'puz';
        var locality = '';
        var item = '';
        if (section === 'utruri' || (section === 'legenda' && !puzLegend)) {
            var tab = sectionElement.querySelector('.locality-tab.active');
            locality = tab ? tab.dataset.locality : '';
        }
        if (section === 'utruri') {
            var group = elementAt(sectionElement.querySelectorAll('.card'), middle);
            if (group && group.querySelector('.collapse.show')) {
                item = groupName(group);
            }
        } else if (puzLegend) {
            var card = elementAt(sectionElement.querySelectorAll('.puz-card'), middle);
            var link = card && card.querySelector('[data-puz-zoom]');
            item = link ? link.dataset.puzZoom : '';
        }
        return { mapOnScreen: mapOnScreen, section: section, locality: locality, item: item };
    }

    // Hidden elements (other localities' panes) have an empty box and are never matched.
    function elementAt(elements, y) {
        for (var i = 0; i < elements.length; i++) {
            var box = elements[i].getBoundingClientRect();
            if (box.height > 0 && box.top <= y && box.bottom > y) {
                return elements[i];
            }
        }
        return null;
    }

    // "M - Zone mixte", from the group's header.
    function groupName(card) {
        var header = card.querySelector('.card-header');
        return header ? header.textContent.replace(/\s+/g, ' ').trim().slice(0, MAX_VALUE_LENGTH) : '';
    }

    function localityOf(element) {
        var tab = element.querySelector('.locality-tab.active');
        return tab ? tab.dataset.locality : '';
    }

    // --- Clicks, UTR groups and ads, read from the page ---------------------------

    function onClick(event) {
        var target = event.target.closest ? event.target : event.target.parentElement;
        if (!target) {
            return;
        }
        var tab = target.closest('.locality-tab');
        if (tab) {
            var section = tab.closest('section');
            send('locality_select', { section: section ? section.id : '', locality: tab.dataset.locality });
            refresh();
        } else if (target.closest('.cpug-ad-card')) {
            send('ad_click', { placement: 'card' });
        } else if (target.closest('.cpug-banner-cta')) {
            send('ad_click', { placement: 'banner' });
        } else if (target.closest('.cpug-banner-close')) {
            send('ad_close', { placement: 'banner' });
        }
    }

    // UTR groups are Bootstrap collapses, whose events are jQuery's.
    function watchUtrGroups() {
        if (!window.jQuery) {
            return;
        }
        window.jQuery(document).on('shown.bs.collapse', '#utruri .collapse', function () {
            var card = this.closest('.card');
            var section = document.getElementById('utruri');
            send('utr_open', { locality: localityOf(section), section_item: card ? groupName(card) : '' });
            refresh();
        });
        window.jQuery(document).on('hidden.bs.collapse', '#utruri .collapse', refresh);
    }

    function watchAds() {
        var banner = document.getElementById('cpugBanner');
        if (banner && window.getComputedStyle(banner).display !== 'none') {
            send('ad_view', { placement: 'banner' });
        }
        var card = document.querySelector('.cpug-ad-card');
        if (card && window.IntersectionObserver) {
            var observer = new IntersectionObserver(function (entries) {
                if (entries.some(function (entry) { return entry.isIntersecting; })) {
                    send('ad_view', { placement: 'card' });
                    observer.disconnect();
                }
            }, { threshold: 0.5 });
            observer.observe(card);
        }
    }

    function init() {
        ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'].forEach(function (type) {
            window.addEventListener(type, onInput, { capture: true, passive: true });
        });
        window.addEventListener('scroll', refreshSoon, { passive: true });
        window.addEventListener('resize', refreshSoon);
        document.addEventListener('visibilitychange', onVisibilityChange);
        window.addEventListener('pagehide', function () {
            pause();
            flushAll();
        });
        document.addEventListener('click', onClick);
        setInterval(checkIdle, IDLE_CHECK_MS);
        watchUtrGroups();
        watchAds();
        resume();
        ready = true;
        refresh();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    // --- Reported by Scripts.js --------------------------------------------------

    var searchTimer = null;
    var lastSearch = '';

    return {
        planChanged: function (plan) {
            if (state.plan && plan !== state.plan) {
                send('plan_select', { plan: plan });
            }
            state.plan = plan;
            refresh();
        },

        // localityIds: the localities whose PUG plates are in view.
        mapViewChanged: function (lat, lng, zoom, localityIds) {
            state.map = { zoom: zoom, center: lat.toFixed(3) + ',' + lng.toFixed(3) };
            state.localitiesInView = localityIds;
            refresh();
        },

        // ids: the PUZ-uri whose plates are drawn now.
        puzPlatesChanged: function (ids) {
            state.puzPlatesInView = ids;
            refresh();
        },

        puzOpened: function (puzId, from) {
            send('puz_open', { puz_id: puzId, opened_from: from });
            state.openPuz = puzId;
            refresh();
        },

        puzClosed: function () {
            state.openPuz = null;
            refresh();
        },

        // Sent once typing stops. Anything that looks like an e-mail address or a phone
        // number stays out: GA4 must not receive personal data.
        puzSearched: function (term, results) {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(function () {
                var text = String(term).trim();
                if (text.length < 2 || text === lastSearch || /@|\d{7,}/.test(text)) {
                    return;
                }
                lastSearch = text;
                send('search', { search_term: text.slice(0, MAX_VALUE_LENGTH), search_results: results });
            }, SEARCH_SETTLE_MS);
        },

        opacityChanged: function (percent) {
            send('opacity_change', { opacity: percent });
        }
    };
})();
