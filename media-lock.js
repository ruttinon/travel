'use strict';

const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');

function withMediaLock(dataDirectory,waitMs,operation){
  const guard=new DatabaseSync(path.join(dataDirectory,'.media-storage.sqlite'));
  try{
    guard.exec('PRAGMA busy_timeout='+waitMs);
    try{
      guard.exec('BEGIN IMMEDIATE');
    }catch(error){
      if(waitMs===0&&error.errcode===5)return false;
      throw error;
    }
    return operation();
  }finally{
    guard.close();
  }
}

module.exports={withMediaLock};
