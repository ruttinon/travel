'use strict';

const crypto=require('node:crypto');
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function encodeBase32(bytes){
  let value=0,bits=0,result='';
  for(const byte of bytes){
    value=(value<<8)|byte;
    bits+=8;
    while(bits>=5){
      bits-=5;
      result+=alphabet[(value>>bits)&31];
    }
  }
  return bits?result+alphabet[(value<<(5-bits))&31]:result;
}

function codeAt(secret,step){
  const buffer=Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt(step));
  const digest=crypto.createHmac('sha1',secret).update(buffer).digest();
  const offset=digest.at(-1)&15;
  return String((digest.readUInt32BE(offset)&0x7fffffff)%1000000).padStart(6,'0');
}

function currentStep(now=Date.now()){
  return Math.floor(now/30000);
}

function matchingStep(secret,code,lastStep,now){
  if(!/^\d{6}$/.test(code))return null;
  const step=currentStep(now);
  return [step,step-1,step+1].find(candidate=>candidate>lastStep&&candidate>=0&&
    crypto.timingSafeEqual(Buffer.from(codeAt(secret,candidate)),Buffer.from(code)))??null;
}

function seal(secret,password){
  const salt=crypto.randomBytes(16),iv=crypto.randomBytes(12);
  const key=crypto.scryptSync(password,salt,32);
  const cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
  const encrypted=Buffer.concat([cipher.update(secret),cipher.final()]);
  return JSON.stringify([salt,iv,cipher.getAuthTag(),encrypted].map(value=>value.toString('base64')));
}

function reveal(vault,password){
  const [salt,iv,tag,encrypted]=JSON.parse(vault).map(value=>Buffer.from(value,'base64'));
  const decipher=crypto.createDecipheriv('aes-256-gcm',crypto.scryptSync(password,salt,32),iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted),decipher.final()]);
}

function recoveryDigest(code){
  return crypto.createHash('sha256').update(code.trim().toLowerCase()).digest('hex');
}

function createAdminMfa(db){
  db.exec("CREATE TABLE IF NOT EXISTS admin_mfa (actor_id TEXT PRIMARY KEY, vault TEXT NOT NULL, pending_until INTEGER, last_step INTEGER NOT NULL DEFAULT -1, recovery_json TEXT NOT NULL DEFAULT '[]')");
  const load=db.prepare('SELECT * FROM admin_mfa WHERE actor_id=?');
  const remove=db.prepare('DELETE FROM admin_mfa WHERE actor_id=?');
  const expiresAfter=10*60*1000;

  function begin(actorId,password){
    const secret=crypto.randomBytes(20);
    db.prepare('INSERT INTO admin_mfa(actor_id,vault,pending_until) VALUES(?,?,?) ON CONFLICT(actor_id) DO UPDATE SET vault=excluded.vault,pending_until=excluded.pending_until')
      .run(actorId,seal(secret,password),Date.now()+expiresAfter);
    return encodeBase32(secret);
  }

  function enable(actorId,password,code){
    const row=load.get(actorId);
    if(!row?.pending_until||row.pending_until<Date.now())return null;
    const step=matchingStep(reveal(row.vault,password),code,row.last_step);
    if(step===null)return null;
    const codes=Array.from({length:8},()=>crypto.randomBytes(10).toString('hex'));
    db.prepare('UPDATE admin_mfa SET pending_until=NULL,last_step=?,recovery_json=? WHERE actor_id=?')
      .run(step,JSON.stringify(codes.map(recoveryDigest)),actorId);
    return codes;
  }

  function isEnabled(actorId){
    const row=load.get(actorId);
    return !!row&&row.pending_until===null;
  }

  function consume(actorId,password,code){
    const row=load.get(actorId);
    if(!row||row.pending_until!==null)return false;
    if(/^[a-f0-9]{20}$/i.test(code)){
      const digest=recoveryDigest(code);
      const available=JSON.parse(row.recovery_json);
      if(!available.includes(digest))return false;
      db.prepare('UPDATE admin_mfa SET recovery_json=? WHERE actor_id=?').run(JSON.stringify(available.filter(value=>value!==digest)),actorId);
      return true;
    }
    const step=matchingStep(reveal(row.vault,password),code,row.last_step);
    if(step===null)return false;
    db.prepare('UPDATE admin_mfa SET last_step=? WHERE actor_id=? AND last_step<?').run(step,actorId,step);
    return true;
  }

  return {begin,enable,isEnabled,consume,clear:actorId=>remove.run(actorId)};
}

module.exports={createAdminMfa,codeAt};
