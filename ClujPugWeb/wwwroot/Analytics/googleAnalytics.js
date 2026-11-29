// Google Analytics 4. The tag is only loaded on the live site, so local runs (dotnet run,
// the PUZ pipeline's headless screenshots) stay out of the statistics. Elsewhere gtag()
// still queues into dataLayer, harmlessly; add ?analytics=log to the URL to see in the
// console what would be sent. On the live site, ?ga_debug=1 shows the visit in GA4's
// DebugView (Admin > DebugView).
(function () {
    var MEASUREMENT_ID = 'G-ELQQXF1BL6';
    var LIVE_HOSTS = ['clujpug.ro', 'www.clujpug.ro'];
    var params = new URLSearchParams(window.location.search);

    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };

    if (LIVE_HOSTS.indexOf(window.location.hostname) < 0) {
        if (params.get('analytics') === 'log') {
            window.gtag = function () {
                console.log('[analytics]', Array.prototype.slice.call(arguments));
                window.dataLayer.push(arguments);
            };
        }
        return;
    }

    var script = document.createElement('script');
    script.async = true;
    script.src = 'https://www.googletagmanager.com/gtag/js?id=' + MEASUREMENT_ID;
    document.head.appendChild(script);

    window.gtag('js', new Date());
    // debug_mode turns DebugView on whatever its value, so it is only passed when wanted.
    window.gtag('config', MEASUREMENT_ID, params.has('ga_debug') ? { debug_mode: true } : {});
})();
