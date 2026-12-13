'use strict';

(() => {
  function query({page=1,status='all',q=''}={}) {
    return new URLSearchParams({page,limit:25,status,q:q.trim()});
  }

  function mount(pager,pagination,loadPage) {
    pager.replaceChildren();
    if (!pagination) return;
    const {page,pages,total} = pagination;
    const summary = document.createElement('span');
    summary.setAttribute('role','status');
    summary.textContent = `หน้า ${page.toLocaleString('th-TH')} / ${pages.toLocaleString('th-TH')} · ${total.toLocaleString('th-TH')} รายการ`;
    pager.append(summary);
    if (pages<=1) return;

    for (const [label,step] of [['ก่อนหน้า',-1],['ถัดไป',1]]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      const next = page+step;
      button.disabled = next<1 || next>pages;
      button.addEventListener('click',() => loadPage(next));
      pager.append(button);
    }
  }

  window.GoAroundAdminPagination = {query,mount};
})();
