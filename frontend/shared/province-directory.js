'use strict';
(function () {
  let request;
  function load() {
    if (!request) {
      request = fetch('/api/map/provinces', {headers: {Accept: 'application/json'}})
        .then(response => {
          if (!response.ok) throw new Error('Province directory unavailable');
          return response.json();
        })
        .then(data => data.provinces || [])
        .catch(error => {
          request = undefined;
          throw error;
        });
    }
    return request;
  }
  function sorted(provinces, language) {
    const locale = language === 'th' ? 'th' : 'en';
    const field = locale === 'th' ? 'th' : 'en';
    return [...provinces].sort((a, b) => a[field].localeCompare(b[field], locale));
  }
  window.GoAroundProvinces = {load, sorted};
})();
