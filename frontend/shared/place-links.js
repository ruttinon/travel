'use strict';

(function (root) {
  function webUrl(value) {
    try {
      const url = new URL(String(value || '').trim());
      return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
    } catch {
      return '';
    }
  }

  function lineUrl(value) {
    const text = String(value || '').trim();
    if (/^@?[a-z0-9_.-]{1,80}$/i.test(text)) {
      return 'https://line.me/R/ti/p/' + encodeURIComponent(text.startsWith('@') ? text : '@' + text);
    }
    const href = webUrl(text);
    if (!href) return '';
    const url = new URL(href);
    return url.protocol === 'https:' && ['line.me', 'lin.ee', 'www.line.me'].includes(url.hostname) ? href : '';
  }

  function contactLinks(place) {
    const numbers=String(place.phone||'').split(/[;,]/).map(value=>value.replace(/[()\s-]/g,''));
    const number=numbers.find(value=>/^\+?[0-9]{3,20}$/.test(value));
    return [
      {type:'phone',href:number?'tel:'+number:''},
      {type:'line', href:lineUrl(place.line)},
      {type:'website', href:webUrl(place.website)}
    ].filter(link => link.href);
  }

  function send(path, data) {
    return fetch(path, {
      method:'POST',
      credentials:'same-origin',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify(data),
      keepalive:true
    }).catch(() => {});
  }

  function track(placeId,eventType) {
    return send('/api/analytics/event',{placeId,eventType});
  }

  function trackCampaign(campaignId,eventType) {
    return send('/api/campaigns/events',{campaignId,eventType});
  }

  let observer;
  const seen = new Set();

  function observeImpressions(scope) {
    if (!scope || typeof root.IntersectionObserver !== 'function') return;
    if (!observer) {
      observer = new root.IntersectionObserver((entries,watcher) => {
        for (const entry of entries) {
          if (!entry.isIntersecting || entry.intersectionRatio < 0.5) continue;
          const {campaignId,placeImpression} = entry.target.dataset;
          const key = campaignId ? 'campaign:' + campaignId : 'place:' + placeImpression;
          watcher.unobserve(entry.target);
          if (seen.has(key)) continue;
          seen.add(key);
          if (campaignId) trackCampaign(campaignId,'impression');
          else track(placeImpression,'sme_impression');
        }
      },{threshold:0.5});
    }
    observer.disconnect();
    for (const card of scope.querySelectorAll('[data-campaign-id],[data-place-impression]')) {
      observer.observe(card);
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('click', event => {
      const campaign = event.target.closest?.('a[data-campaign-id]');
      if (campaign) trackCampaign(campaign.dataset.campaignId,'click');
      const link = event.target.closest?.('a[data-place-event]');
      if (!link) return;
      const placeId = link.closest('[data-event-place]')?.dataset.eventPlace;
      if (placeId) track(placeId, link.dataset.placeEvent);
    });
  }

  const api = {contactLinks,webUrl,track,observeImpressions};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GoAroundPlace = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
