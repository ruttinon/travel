'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawn} = require('node:child_process');
const {setTimeout: pause} = require('node:timers/promises');
const {verifyBackup} = require('../backup-lib');

const root = path.resolve(__dirname, '..');
const mode = process.argv[2] || 'check';
const dataDir = process.env.UNFOLD_DATA_DIR;
const backupDir = process.env.UNFOLD_BACKUP_DIR;
const healthUrl = process.env.UNFOLD_HEALTH_URL || 'http://127.0.0.1:5173/api/health';
const intervalMs = Number(process.env.UNFOLD_OPS_POLL_SECONDS || 30) * 1000;
const backupMs = Number(process.env.UNFOLD_BACKUP_HOURS || 24) * 3600000;
const to = (process.env.UNFOLD_OPS_ALERT_TO || '').split(',').map(email => email.trim()).filter(Boolean);

function readState(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if(error.code!=='ENOENT') throw error; return {}; }
}

function writeState(file, state) {
  const temporary = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(state, null, 2), {mode:0o600});
  fs.renameSync(temporary, file);
}

async function healthy() {
  try {
    const result = await fetch(healthUrl, {redirect:'error',signal:AbortSignal.timeout(5000)});
    return result.ok && (await result.json()).ok===true;
  } catch { return false; }
}

async function snapshot() {
  const name = new Date().toISOString().replace(/[:.]/g,'-')+'-'+crypto.randomBytes(3).toString('hex');
  const target = path.resolve(backupDir,'goaround-'+name);
  await new Promise((resolve,reject) => {
    const child = spawn(process.execPath,[path.join(root,'backup.js'),target],{env:process.env,stdio:'inherit',windowsHide:true});
    const timer = setTimeout(()=>child.kill(),120000);
    child.once('error',error=>{clearTimeout(timer);reject(error);});
    child.once('exit',code=>{
      clearTimeout(timer);
      if(code===0)resolve(); else reject(new Error('Backup process did not complete'));
    });
  });
  verifyBackup(target);
  return target;
}

async function alertEmail(subject, body) {
  if (!to.length) return;
  const response = await fetch('https://api.resend.com/emails',{
    method:'POST',
    headers:{Authorization:'Bearer '+process.env.UNFOLD_RESEND_API_KEY,'Content-Type':'application/json'},
    signal:AbortSignal.timeout(10000),
    body:JSON.stringify({from:process.env.UNFOLD_EMAIL_FROM,to,subject,text:body})
  });
  if (!response.ok) throw new Error('Ops alert delivery failed: HTTP '+response.status);
}

async function observe(file, runBackup) {
  const state = readState(file);
  const up = await healthy();
  const current = new Date().toISOString();
  const due = !Number.isFinite(Date.parse(state.lastBackupAt)) || Date.now()-Date.parse(state.lastBackupAt)>=backupMs;
  if (runBackup && up && due) {
    try {
      state.lastBackup = await snapshot();
      state.lastBackupAt = new Date().toISOString();
      state.backupProblem = false;
    } catch (error) {
      console.error('[OPS BACKUP ERROR]', error.message);
      state.backupProblem = true;
    }
  }
  const old = state.signal;
  const expired = !!backupDir && (!Number.isFinite(Date.parse(state.lastBackupAt)) ||
    Date.now()-Date.parse(state.lastBackupAt)>backupMs+Math.max(intervalMs*2,60000));
  state.up=up;
  state.checkedAt=current;
  state.signal=!up?'unreachable':state.backupProblem||expired?'backup overdue':'healthy';
  if (old!==state.signal || state.pendingAlert) {
    if (old!==state.signal) console.log('[OPS]',current,state.signal);
    try{
      if(state.signal!=='healthy'||old) await alertEmail('GoAround: '+state.signal,
        'Status at '+current+': '+state.signal+'. Check the server and snapshot logs.');
      state.pendingAlert=false;
    }catch(error){state.pendingAlert=true;console.error('[OPS ALERT ERROR]',error.message);}
  }
  writeState(file,state);
  return state.signal==='healthy';
}

async function main() {
  if (!['check','backup','watch'].includes(mode))throw new Error('Use check, backup, or watch');
  const url=new URL(healthUrl);
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw new Error('Set a valid health URL');
  if(!dataDir)throw new Error('Set UNFOLD_DATA_DIR for the service being monitored');
  if(mode!=='check'&&!backupDir)throw new Error('Set UNFOLD_BACKUP_DIR outside the data directory');
  if(!Number.isFinite(intervalMs)||intervalMs<5000||!Number.isFinite(backupMs)||backupMs<=0){
    throw new Error('Set a positive backup interval and a health poll of at least five seconds');
  }
  if(to.length&&(!process.env.UNFOLD_RESEND_API_KEY||!process.env.UNFOLD_EMAIL_FROM)){
    throw new Error('Configure Resend and sender before enabling email alerts');
  }
  fs.mkdirSync(dataDir,{recursive:true});
  const file=path.resolve(dataDir,'ops-status.json');
  if(mode==='backup'){
    const state=readState(file);
    state.lastBackup=await snapshot();
    state.lastBackupAt=new Date().toISOString();
    state.backupProblem=false;
    writeState(file,state);
    return;
  }
  if(mode==='check'){
    if(!await observe(file,false)) process.exitCode=1;
    return;
  }
  while(true){
    await observe(file,true);
    await pause(intervalMs);
  }
}
main().catch(error=>{console.error('[OPS ERROR]',error.message);process.exitCode=1;});
