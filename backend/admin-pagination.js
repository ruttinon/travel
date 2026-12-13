'use strict';

function invalid(message) {
  const error = new Error(message);
  error.status = 400;
  throw error;
}

function positiveNumber(params, name, fallback, max) {
  const raw = params.get(name);
  if (raw===null) return fallback;
  const number = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(number) || number<1 || number>max) {
    invalid(name+' must be a positive number up to '+max);
  }
  return number;
}

function querySource(params, {from,filters=[],search=[]}) {
  const searchText = (params.get('q')||'').trim();
  if (searchText.length>160) invalid('Search must contain at most 160 characters');
  const conditions = filters.map(([condition])=>condition);
  const values = filters.map(([,value])=>value);
  if (searchText && search.length) {
    conditions.push('('+search.map(column=>"instr(lower(coalesce("+column+",'')), lower(?))>0").join(' OR ')+')');
    values.push(...search.map(()=>searchText));
  }
  const source = ' FROM '+from+(conditions.length?' WHERE '+conditions.join(' AND '):'');
  return {source,values};
}

function readAdminRows(db, params, options) {
  const {source,values}=querySource(params,options);
  return db.prepare('SELECT '+options.select+source+' ORDER BY '+options.order).all(...values);
}

function readAdminPage(db, params, options) {
  const {select,order,defaultLimit}=options;
  const limit=positiveNumber(params,'limit',defaultLimit,300);
  const requested=positiveNumber(params,'page',1,Number.MAX_SAFE_INTEGER);
  const {source,values}=querySource(params,options);
  const total = db.prepare('SELECT count(*) AS count'+source).get(...values).count;
  const pages = Math.max(1,Math.ceil(total/limit));
  const page = Math.min(requested,pages);
  const rows = db.prepare('SELECT '+select+source+' ORDER BY '+order+' LIMIT ? OFFSET ?')
    .all(...values,limit,(page-1)*limit);
  return {rows,pagination:{page,pages,total,limit}};
}

module.exports = {readAdminPage,readAdminRows};
