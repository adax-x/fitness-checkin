const test = require('node:test')
const assert = require('node:assert/strict')
const { createService, validDate, PALETTE } = require('../cloudfunctions/group/service')
const { FakeDB } = require('./fake-db')
const member = (openid, color=PALETTE[0]) => ({ openid, color, joinAt:new Date('2020-01-01'), sharingVersion:2 })
function setup(members=[member('owner')]) {
  const db = new FakeDB().seed('groups','g',{ creator:'owner',name:'Group',inviteCode:'123456',members })
  const storage = { getTempFileURL:async ({fileList})=>({fileList:fileList.map(fileID=>({fileID,tempFileURL:'https://example.test/avatar',status:0}))}) }
  return { db, run:createService(db,storage) }
}
const list = run => run({action:'listCheckins',groupId:'g',year:2025,month:1},'owner')
const set = (run,openid,date,checked=true,parts=[])=>run({action:'setCheckin',date,checked,parts},openid)
async function allPersonal(run, openid) {
  const records=new Map();let after=''
  do {
    const result=await run({action:'listPersonal',after},openid)
    for(const row of result.checkins) {
      const old=records.get(row.date)
      if(!old || row.priority>old.priority || (row.priority===old.priority&&row.stamp>=old.stamp)) records.set(row.date,row)
    }
    after=result.next
  }while(after)
  return [...records.values()].filter(r=>r.checked)

}

test('all group operations reject outsiders before reading or writing protected data', async()=>{
  const {run}=setup()
  for(const action of ['updateGroupName','importHistory','updateMember','ensureInviteCode','listCheckins','leaveGroup','getGroupAvatars']) {
    await assert.rejects(run({action,groupId:'g',name:'hacked',year:2025,month:1,field:'nickname',value:'hacked'},'outsider'),/不是该小组成员/)
  }
})
test('concurrent attempts cannot overfill a group or duplicate a member',async()=>{
  const {db,run}=setup(Array.from({length:5},(_,i)=>member(i?'u'+i:'owner',PALETTE[i])))
  const result=await Promise.allSettled(['a','b'].map(id=>run({action:'join',groupId:'g'},id)))
  assert.equal(result.filter(r=>r.status==='fulfilled').length,1)
  const group=db.table('groups').get('g')
  assert.equal(group.members.length,6)
  assert.equal(new Set(group.members.map(m=>m.color)).size,6)
  const joined=group.members.find(m=>m.openid==='a'||m.openid==='b').openid
  await Promise.all([1,2].map(()=>run({action:'join',groupId:'g'},joined)))
  assert.equal(db.table('groups').get('g').members.length,6)
  assert.ok(db.retries>0)
})
test('concurrent create/join honors the six-group user limit',async()=>{
  const {db,run}=setup()
  for(let i=0;i<4;i++)db.seed('groups','existing'+i,{creator:'owner',members:[member('owner')]})
  const result=await Promise.allSettled([1,2].map(()=>run({action:'create',name:'New'},'owner')))
  assert.equal(result.filter(r=>r.status==='fulfilled').length,1)
  assert.equal((await run({action:'myGroups'},'owner')).groups.length,6)
})
test('concurrent profile updates retain both users changes; conflicting colors are rejected',async()=>{
  const {db,run}=setup([member('owner'),member('friend',PALETTE[1])])
  await Promise.all(['owner','friend'].map(id=>run({action:'updateMember',groupId:'g',field:'nickname',value:id+'名'},id)))
  assert.deepEqual(db.table('groups').get('g').members.map(m=>m.nickname),['owner名','friend名'])
  await assert.rejects(run({action:'updateMember',groupId:'g',field:'color',value:PALETTE[1]},'owner'),/已被其他成员使用/)
})
test('idempotent checkins, cancellation and reset are reflected in every group',async()=>{
  const {db,run}=setup([member('owner'),member('friend',PALETTE[1])])
  await Promise.all([set(run,'owner','2025-01-01'),set(run,'owner','2025-01-01')])
  assert.equal(db.table('checkins').size,1)
  assert.deepEqual((await list(run)).checkins['2025-01-01'],['owner'])
  await set(run,'owner','2025-01-01',false)
  assert.deepEqual((await list(run)).checkins,{})
  await Promise.all([set(run,'owner','2025-01-01'),set(run,'friend','2025-01-02')])
  await run({action:'resetPersonal'},'owner')
  assert.deepEqual(await allPersonal(run,'owner'),[])
  assert.deepEqual((await list(run)).checkins,{'2025-01-02':['friend']})
  await set(run,'owner','2025-01-03')
  assert.ok((await list(run)).checkins['2025-01-03'])
})
test('legacy duplicates, cached shared dates and reset do not resurrect canceled records',async()=>{
  const old={openid:'owner',color:PALETTE[0],joinAt:new Date('2024-01-01')}
  const {db,run}=setup([old])
  for(const id of ['a','b'])db.seed('checkins',id,{_openid:'owner',date:'2025-01-01',parts:['肩'],createdAt:new Date('2023-01-01')})
  db.seed('group_checkins','legacy',{groupId:'g',openid:'owner',date:'2025-01-01'})
  assert.equal((await allPersonal(run,'owner')).length,1)
  assert.deepEqual((await list(run)).checkins['2025-01-01'],['owner'])
  await set(run,'owner','2025-01-01',false)
  assert.deepEqual((await list(run)).checkins,{})
  assert.equal((await allPersonal(run,'owner')).length,0)
  await run({action:'resetPersonal'},'owner')
  assert.equal((await allPersonal(run,'owner')).length,0)
})
test('history sharing is opt-in and only uses existing personal records',async()=>{
  const {db,run}=setup([{...member('owner'),joinAt:new Date('2026-01-01')}])
  db.seed('checkins','old',{_openid:'owner',date:'2025-01-01',parts:[],createdAt:new Date('2025-01-01')})
  assert.deepEqual((await list(run)).checkins,{})
  await run({action:'importHistory',groupId:'g',dates:['2099-01-01']},'owner')
  assert.deepEqual((await list(run)).checkins,{'2025-01-01':['owner']})
})
test('pagination loads more than 1000 legacy records with user isolation',async()=>{
  const {db,run}=setup()
  for(let i=0;i<1105;i++){
    const date=new Date(Date.UTC(2020,0,i+1)).toISOString().slice(0,10)
    db.seed('checkins','legacy'+String(i).padStart(5,'0'),{_openid:'owner',date,parts:[],createdAt:new Date('2020-01-01')})
  }
  db.seed('checkins','foreign',{_openid:'other',date:'2025-01-01',parts:[]})
  assert.equal((await allPersonal(run,'owner')).length,1105)
})
test('creator dissolution removes group and cache but retains all personal checkins',async()=>{
  const {db,run}=setup([member('owner'),member('friend',PALETTE[1])])
  await set(run,'friend','2025-01-01')
  db.seed('group_checkins','cached',{groupId:'g',openid:'friend',date:'2025-01-01'})
  assert.equal((await run({action:'leaveGroup',groupId:'g'},'owner')).deleted,true)
  assert.equal(db.table('groups').has('g'),false)
  assert.equal(db.table('group_checkins').size,0)
  assert.equal((await allPersonal(run,'friend')).length,1)
  await assert.rejects(list(run),/已解散/)
})
test('ordinary member leaves without dissolving, and rejoin does not restore old shared cache',async()=>{
  const {db,run}=setup([member('owner'),member('friend',PALETTE[1])])
  db.seed('group_checkins','cached',{groupId:'g',openid:'friend',date:'2025-01-01'})
  assert.equal((await run({action:'leaveGroup',groupId:'g'},'friend')).deleted,false)
  assert.equal(db.table('groups').get('g').members.length,1)
  assert.equal(db.table('group_checkins').size,0)
})
test('server validates dates, sizes, colors and arbitrary action requests',async()=>{
  const {run}=setup()
  assert.equal(validDate('2025-02-30'),false)
  assert.equal(validDate('2099-01-01'),false)
  await assert.rejects(set(run,'owner','2025-01-01',true,['a','b','c','d']),/部位不合法/)
  await assert.rejects(run({action:'listCheckins',groupId:'g',year:'2025.*',month:1},'owner'),/年月不合法/)
  await assert.rejects(run({action:'updateMember',groupId:'g',field:'creator',value:'hacked'},'owner'),/字段不合法/)
  await assert.rejects(run({action:'syncCheckin',date:'2099-01-01',checked:true},'owner'),/不合法/)
})
test('avatar signing ignores caller-supplied files and only signs current member avatars',async()=>{
  const {run}=setup([{...member('owner'),avatar:'cloud://env/avatars/owner/a.png'}])
  const result=await run({action:'getGroupAvatars',groupId:'g',fileIDs:['cloud://env/private/secret']},'owner')
  assert.deepEqual(Object.keys(result.urlMap),['cloud://env/avatars/owner/a.png'])
})

test('new avatar uploads must belong to the caller avatar namespace',async()=>{
  const {run}=setup()
  await assert.rejects(run({action:'updateMember',groupId:'g',field:'avatar',value:'cloud://env/private/secret.png'},'owner'),/头像不合法/)
  await assert.rejects(run({action:'updateMember',groupId:'g',field:'avatar',value:'cloud://env/avatars/friend/a.png'},'owner'),/头像不合法/)
  await run({action:'updateMember',groupId:'g',field:'avatar',value:'cloud://env/avatars/owner/a.png'},'owner')
})
test('ordinary leave and concurrent profile save do not lose a member or restore the leaver',async()=>{
  const {db,run}=setup([member('owner'),member('friend',PALETTE[1])])
  await Promise.all([run({action:'leaveGroup',groupId:'g'},'friend'),run({action:'updateMember',groupId:'g',field:'nickname',value:'New'},'owner')])
  const members=db.table('groups').get('g').members
  assert.equal(members.length,1);assert.equal(members[0].openid,'owner');assert.equal(members[0].nickname,'New')
})
test('concurrent color selection reserves one winner and no duplicates',async()=>{
  const {db,run}=setup([member('owner'),member('friend',PALETTE[1])])
  const results=await Promise.allSettled(['owner','friend'].map(id=>run({action:'updateMember',groupId:'g',field:'color',value:PALETTE[2]},id)))
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  assert.equal(new Set(db.table('groups').get('g').members.map(m=>m.color)).size,2)
})

test('concurrent reset and write never resurrect earlier personal records',async()=>{
  const {run}=setup()
  await set(run,'owner','2025-01-01')
  await Promise.all([run({action:'resetPersonal'},'owner'),set(run,'owner','2025-01-02')])
  assert.ok(!(await allPersonal(run,'owner')).some(r=>r.date==='2025-01-01'))
})
test('concurrent invite generation reserves distinct codes even after a collision',async()=>{
  const crypto=require('node:crypto'),original=crypto.randomInt
  let i=0;crypto.randomInt=()=>i++<2?654321:654321+i
  try {
    const {run}=setup()
    const groups=await Promise.all(['a','b'].map(id=>run({action:'create',name:id},id)))
    assert.equal(new Set(groups.map(g=>g.group.inviteCode)).size,2)
  } finally {crypto.randomInt=original}
})
test('concurrent backfill of a legacy invite returns one stable code',async()=>{
  const {db,run}=setup([member('owner'),member('friend',PALETTE[1])])
  db.table('groups').get('g').inviteCode=''
  const results=await Promise.all(['owner','friend'].map(id=>run({action:'ensureInviteCode',groupId:'g'},id)))
  assert.equal(results[0].inviteCode,results[1].inviteCode)
})

test('legacy synchronization cannot forge or remove shared records',async()=>{
  const {db,run}=setup()
  await run({action:'syncCheckin',date:'2025-01-01',checked:true},'owner')
  assert.equal(db.table('checkins').size,0)
  assert.equal(db.table('group_checkins').size,0)
  assert.deepEqual((await list(run)).checkins,{})
})

test('server enforces the ten-character cap for group names and nicknames',async()=>{
  const {run}=setup()
  for(const event of [
    {action:'create',name:'12345678901'},
    {action:'updateGroupName',groupId:'g',name:'12345678901'},
    {action:'updateMember',groupId:'g',field:'nickname',value:'12345678901'}
  ])await assert.rejects(run(event,'owner'),/不合法/)
  await run({action:'updateGroupName',groupId:'g',name:'1234567890'},'owner')
})


test('custom hex colors are supported; conflicts ignore case and invalid styles are rejected',async()=>{
  const {run,db}=setup([member('owner'),member('friend','#aabbcc')])
  await assert.rejects(run({action:'updateMember',groupId:'g',field:'color',value:'#AABBCC'},'owner'),/已被其他成员使用/)
  for(const value of ['red','#fff','#123456;display:none',null])await assert.rejects(run({action:'updateMember',groupId:'g',field:'color',value},'owner'),/颜色不合法/)
  await run({action:'updateMember',groupId:'g',field:'color',value:'#A37FD9'},'owner')
  assert.equal(db.table('groups').get('g').members[0].color,'#A37FD9')
})
