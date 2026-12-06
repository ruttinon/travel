'use strict';

const crypto = require('node:crypto');
const master = {id:'1',username:'admin',name:'ผู้ดูแลหลัก',role:'admin',kind:'admin'};
const fixtures = [
  master,
  {username:'preview-editor',name:'เจ้าหน้าที่ข้อมูลสถานที่',role:'editor',kind:'admin'},
  {username:'preview-moderator',name:'เจ้าหน้าที่ตรวจเนื้อหา',role:'moderator',kind:'admin'},
  {username:'preview-business',name:'เจ้าหน้าที่ตรวจร้านค้า',role:'business',kind:'admin'},
  {username:'owner@preview.example',name:'เจ้าของร้าน',role:'owner',kind:'user',next:'/business.html'},
  {username:'traveler@preview.example',name:'นักท่องเที่ยว',role:'traveler',kind:'user',next:'/#discover'}
];

function provision({db, enabled, publicMode, passwordHash, setupOwner}) {
  const read=db.prepare("SELECT value FROM app_metadata WHERE key='role_preview'");
  const record=read.get();
  if (publicMode && record) throw new Error('Preview-role databases cannot be used in staging');
  if (!enabled) return null;
  if (publicMode || !process.env.UNFOLD_DATA_DIR) {
    throw new Error('Role preview requires an explicit local preview data directory');
  }
  if (record) return JSON.parse(record.value);
  if (db.prepare('SELECT 1 FROM admins LIMIT 1').get() || db.prepare('SELECT 1 FROM users LIMIT 1').get() ||
      db.prepare('SELECT 1 FROM admin_team LIMIT 1').get()) {
    throw new Error('Role preview requires a separate data directory without existing accounts');
  }

  const credentials = fixtures.map(item=>({...item,id:item.id||crypto.randomUUID(),password:crypto.randomBytes(18).toString('base64url')}));
  const now = new Date().toISOString();
  db.exec('BEGIN');
  try {
    for (const account of credentials) {
      const salt=crypto.randomBytes(16).toString('hex');
      const hash=passwordHash(account.password,salt);
      if(account.role==='admin') {
        db.prepare('INSERT INTO admins(id,salt,password_hash,created_at) VALUES(1,?,?,?)').run(salt,hash,now);
      } else if(account.kind==='admin') {
        db.prepare('INSERT INTO admin_team(id,username,name,role,salt,password_hash,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
          .run(account.id,account.username,account.name,account.role,salt,hash,now,now);
      } else {
        db.prepare('INSERT INTO users(id,name,email,salt,password_hash,created_at,email_verified) VALUES(?,?,?,?,?,?,1)')
          .run(account.id,account.name,account.username,salt,hash,now);
        if(account.role==='owner')setupOwner(account.id,now);
      }
    }
    db.prepare("INSERT INTO app_metadata (key,value) VALUES('role_preview',?)").run(JSON.stringify(credentials));
    db.exec('COMMIT');
    return credentials;
  }catch(error){
    db.exec('ROLLBACK');
    throw error;
  }
}

module.exports={provision};
