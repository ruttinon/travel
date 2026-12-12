/* GoAround links for opening a pin or a route inside the site. */
(function(global, factory) {
  const api = factory(global);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global) global.TravalLinks = api;
})(typeof window !== 'undefined' ? window : null, function(global) {
  'use strict';

  const ROUTE_PATH = '/route.html';
  const modes = ['driving', 'taxi', 'walking', 'transit'];
  const maxStops = 100;
  const coordinate = value => typeof value === 'number' ||
    (typeof value === 'string' && value.trim() !== '') ? Number(value) : NaN;
  const normalMode = mode => modes.includes(mode) ? mode : 'driving';

  function point(lat, lon, name) {
    lat = coordinate(lat);
    lon = coordinate(lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85 || Math.abs(lon) > 180) return null;
    return {lat:+lat.toFixed(6), lon:+lon.toFixed(6), name:typeof name === 'string' ? name.trim().slice(0,120) : ''};
  }

  function mapUrl(places, mode, pinOnly) {
    const stops = (Array.isArray(places) ? places : [places])
      .map(p => p && point(p.lat, p.lon, p.th || p.en)).filter(Boolean).slice(0,maxStops);
    if (!stops.length) return '';
    const params = new URLSearchParams({
      mode:normalMode(mode), stops:JSON.stringify(stops.map(({lat,lon,name}) => [lat,lon,name]))
    });
    if (pinOnly) params.set('pin','1');
    return ROUTE_PATH + '#' + params;
  }

  function directionsUrl(places, mode) {
    return mapUrl(places, mode, false);
  }

  function placeUrl(place) {
    return mapUrl(place, 'driving', true);
  }

  function parseRoute(hash) {
    if (typeof hash !== 'string' || hash.length > 200000) return null;
    const params = new URLSearchParams(hash.replace(/^#/,''));
    try {
      const rows = JSON.parse(params.get('stops'));
      if (!Array.isArray(rows) || !rows.length || rows.length > maxStops) return null;
      const stops = rows.map(row => Array.isArray(row) ? point(...row.slice(0,3)) : null);
      if (stops.some(stop => !stop)) return null;
      return {stops, mode:normalMode(params.get('mode')), pinOnly:params.get('pin') === '1'};
    } catch {
      return null;
    }
  }

  async function open(url) {
    if (!global || typeof url !== 'string' || !url.startsWith(ROUTE_PATH + '#')) return;
    const route = parseRoute(url.slice(ROUTE_PATH.length));
    if (!route) return;
    try {
      const {openRoute} = await import('/route-map.js');
      await openRoute(route);
    } catch {
      global.location.assign(url);
    }
  }

  if (global) global.document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest?.('a[href^="/route.html#"]');
    if (!link) return;
    event.preventDefault();
    open(link.getAttribute('href'));
  });

  return {directionsUrl, placeUrl, parseRoute, open};
});
