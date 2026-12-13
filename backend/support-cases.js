'use strict';

const {randomUUID}=require('node:crypto');
const {readAdminPage}=require('./admin-pagination');
const categories=['place','review','business','other'];
const statuses=['open','waiting','closed'];

function createSupportCases(db){
  db.exec([
    "CREATE TABLE IF NOT EXISTS support_cases (",
    "id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,",
    "category TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open',",
    "created_at TEXT NOT NULL, updated_at TEXT NOT NULL);",
    "CREATE INDEX IF NOT EXISTS support_by_user ON support_cases(user_id,updated_at);",
    "CREATE INDEX IF NOT EXISTS support_by_status ON support_cases(status,updated_at);",
    "CREATE TABLE IF NOT EXISTS support_messages (",
    "id INTEGER PRIMARY KEY, case_id TEXT NOT NULL REFERENCES support_cases(id) ON DELETE CASCADE,",
    "author TEXT NOT NULL CHECK (author IN ('user','team')), message TEXT NOT NULL, created_at TEXT NOT NULL);"
  ].join(' '));
  const summary='c.id,c.category,c.title,c.status,c.created_at AS createdAt,c.updated_at AS updatedAt';
  const find=db.prepare('SELECT '+summary+',c.user_id FROM support_cases c WHERE c.id=?');
  const messages=db.prepare('SELECT author,message,created_at AS createdAt FROM support_messages WHERE case_id=? ORDER BY id');
  const addMessage=db.prepare('INSERT INTO support_messages(case_id,author,message,created_at) VALUES(?,?,?,?)');

  function list(params,userId,fail){
    const status=params.get('status')||'all';
    if(status!=='all'&&!statuses.includes(status))fail(400,'Invalid case status');
    const filters=[];
    if(userId)filters.push(['c.user_id=?',userId]);
    if(status!=='all')filters.push(['c.status=?',status]);
    const {rows,pagination}=readAdminPage(db,params,{select:summary,from:'support_cases c',filters,search:['c.title'],order:'c.updated_at DESC,c.id DESC',defaultLimit:20});
    return {cases:rows,pagination};
  }

  function details(id,userId,fail){
    const row=find.get(id);
    if(!row||(userId&&row.user_id!==userId))fail(404,'ไม่พบเรื่องนี้');
    const {user_id,...item}=row;
    return {...item,messages:messages.all(id)};
  }

  function create(userId,body,validString,fail){
    const category=validString(body?.category,20,'Category',{required:true});
    if(!categories.includes(category))fail(400,'เลือกหัวข้อที่รองรับ');
    const title=validString(body?.title,100,'Title',{required:true});
    const message=validString(body?.message,2000,'Message',{required:true});
    const id=randomUUID(),time=new Date().toISOString();
    db.exec('BEGIN');
    try{
      db.prepare('INSERT INTO support_cases(id,user_id,category,title,created_at,updated_at) VALUES(?,?,?,?,?,?)')
        .run(id,userId,category,title,time,time);
      addMessage.run(id,'user',message,time);
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    return details(id,userId,fail);
  }

  function respond(id,userId,body,validString,fail){
    const actor=userId?'user':'team';
    const current=details(id,userId,fail);
    const message=validString(body?.message,2000,'Message',{required:actor==='user'});
    const status=actor==='user'?'open':body?.status||(message?'waiting':current.status);
    if(!statuses.includes(status))fail(400,'เลือกสถานะที่รองรับ');
    if(actor==='user'&&current.status==='closed')fail(409,'เรื่องนี้ปิดแล้ว');
    if(!message&&status===current.status)fail(400,'กรอกข้อความหรือเปลี่ยนสถานะ');
    if(message&&current.messages.length>=100)fail(409,'เรื่องนี้มีข้อความครบ 100 รายการแล้ว');
    const time=new Date().toISOString();
    db.exec('BEGIN');
    try{
      if(message)addMessage.run(id,actor,message,time);
      db.prepare('UPDATE support_cases SET status=?,updated_at=? WHERE id=?').run(status,time,id);
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    return details(id,userId,fail);
  }

  function accountExport(userId){
    return db.prepare('SELECT '+summary+' FROM support_cases c WHERE c.user_id=? ORDER BY c.created_at').all(userId)
      .map(row=>({...row,messages:messages.all(row.id)}));
  }

  return {list,details,create,respond,accountExport};
}

module.exports={createSupportCases};
