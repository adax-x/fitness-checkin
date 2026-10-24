const test=require('node:test'),assert=require('node:assert/strict')
const {createClient}=require('../utils/client')
const {FakeDB}=require('./fake-db')
function deployedFixture(options={}) {
  const db=new FakeDB(), calls=[],storage=new Map()
  let created=0,failSync=options.failSync||false
  const group={_id:'g',creator:'me',name:'Existing',members:[{openid:'me',color:'#00C853',avatar:'cloud://env/avatars/me/a.png'}]}
  const supported=new Set(['whoami','myGroups','getAvatars','syncCheckin','importHistory','create','join','joinByCode','leaveGroup'])
  const runtime={
    getStorageSync:key=>structuredClone(storage.get(key)),
    setStorageSync:(key,value)=>storage.set(key,structuredClone(value)),
    cloud:{
      database:()=>({
        command:db.command,serverDate:()=>new Date(),
        collection:name=>{
          const collection=db.collection(name)
          collection.add=async({data})=>{const id='new'+(++created);db.seed(name,id,{...data,_openid:'me'});return {_id:id}}
          return collection
        }
      }),
      callFunction:async({data})=>{
        calls.push(data)
        if(!supported.has(data.action))throw Error('unknown action: '+data.action)
        if(data.action==='whoami') {
          if(options.failIdentity)throw Error('network')
          return {result:{openid:'me'}}
        }
        if(data.action==='myGroups')return {result:{groups:[group]}}
        if(data.action==='getAvatars')return {result:{urlMap:Object.fromEntries(data.fileIDs.map(id=>[id,'https://example.test/avatar']))}}
        if(data.action==='syncCheckin'&&failSync){failSync=false;throw Error('network')}
        if(data.action==='create'||data.action==='join'||data.action==='joinByCode')return {result:{group,groupId:'g',already:false}}
        return {result:{ok:true,synced:1,deleted:true}}
      }
    }
  }
  return {db,calls,storage,runtime,client:createClient(runtime)}
}
test('the exact old whoami/myGroups contract supplies the missing identity without any new endpoint',async()=>{
  const {client,calls}=deployedFixture()
  const result=await client.call('myGroups')
  assert.equal(result.openid,'me')
  assert.deepEqual(calls.map(c=>c.action),['whoami','myGroups'])
  for(const action of ['create','join','joinByCode'])assert.equal((await client.call(action,{})).openid,'me')
})
test('old backend personal list is paged at the client limit and never calls listPersonal in cloud',async()=>{
  const {db,client,calls}=deployedFixture()
  for(let i=0;i<45;i++)db.seed('checkins',String(i).padStart(3,'0'),{_openid:'me',date:'2025-01-01',parts:[]})
  db.seed('checkins','foreign',{_openid:'other',date:'2025-01-01',parts:[]})
  let after='',total=0
  do {const result=await client.call('listPersonal',{after});total+=result.checkins.length;after=result.next}while(after)
  assert.equal(total,45)
  assert.deepEqual(calls.map(c=>c.action),['whoami'])
})
test('old backend set/cancel use supported database operations and synchronize the real resulting state',async()=>{
  const {db,client,calls}=deployedFixture()
  await client.call('setCheckin',{date:'2025-01-01',checked:true,parts:['肩']})
  assert.equal(db.table('checkins').size,1)
  await client.call('setCheckin',{date:'2025-01-01',checked:true,parts:['背']})
  assert.equal(db.table('checkins').size,1)
  await client.call('setCheckin',{date:'2025-01-01',checked:false,parts:[]})
  assert.equal(db.table('checkins').size,0)
  assert.deepEqual(calls.filter(c=>c.action==='syncCheckin').map(c=>c.checked),[true,true,false])
})
test('failed old group sync is retained and reconciled on the next load',async()=>{
  const {db,client,calls,storage}=deployedFixture({failSync:true})
  await assert.rejects(client.call('setCheckin',{date:'2025-01-01',checked:true,parts:[]}),/network/)
  assert.equal(db.table('checkins').size,1)
  assert.equal(storage.get('pendingGroupSync:me')['2025-01-01'],true)
  const result=await client.call('listPersonal',{})
  assert.equal(result.checkins.length,1)
  assert.deepEqual(storage.get('pendingGroupSync:me'),{})
  assert.equal(calls.filter(c=>c.action==='syncCheckin').length,2)
})
test('old avatars use only current group files and the already-deployed getAvatars action',async()=>{
  const {client,calls}=deployedFixture()
  const result=await client.call('getGroupAvatars',{groupId:'g',fileIDs:['cloud://env/private']})
  assert.deepEqual(Object.keys(result.urlMap),['cloud://env/avatars/me/a.png'])
  assert.ok(!calls.some(c=>c.action==='getGroupAvatars'))
})
test('old import batches actual personal dates; reset synchronizes cancellations and isolates other users',async()=>{
  const {db,client,calls}=deployedFixture()
  for(let i=0;i<23;i++)db.seed('checkins',String(i).padStart(3,'0'),{_openid:'me',date:'2025-01-'+String(i+1).padStart(2,'0'),parts:[]})
  db.seed('checkins','foreign',{_openid:'other',date:'2025-01-01',parts:[]})
  await client.call('importHistory',{groupId:'g'})
  assert.deepEqual(calls.filter(c=>c.action==='importHistory').map(c=>c.dates.length),[10,10,3])
  await client.call('resetPersonal')
  assert.equal(db.table('checkins').size,1)
  assert.equal(db.table('checkins').get('foreign')._openid,'other')
  assert.equal(calls.filter(c=>c.action==='syncCheckin'&&!c.checked).length,23)
})
test('explicit API v2 uses the new endpoints without silently falling back on permission or network errors',async()=>{
  const calls=[]
  const client=createClient({cloud:{
    database:()=>{throw Error('Must not use client DB in API v2')},
    callFunction:async({data})=>{
      calls.push(data.action)
      if(data.action==='whoami')return {result:{openid:'me',apiVersion:2}}
      if(data.action==='setCheckin')throw Error('permission denied')
      return {result:{checkins:[],next:''}}
    }
  }})
  await client.call('listPersonal',{})
  await assert.rejects(client.call('setCheckin',{}),/permission denied/)
  assert.deepEqual(calls,['whoami','listPersonal','setCheckin'])
})
test('identity failure does not make unauthenticated database queries or cache the failure forever',async()=>{
  const {client,calls}=deployedFixture({failIdentity:true})
  await assert.rejects(client.call('myGroups'),/network/)
  await assert.rejects(client.call('listPersonal',{}),/network/)
  assert.deepEqual(calls.map(c=>c.action),['whoami','whoami'])
})

test('the ten-character name cap also protects the still-deployed legacy API',async()=>{
  const {client,calls}=deployedFixture()
  await assert.rejects(client.call('create',{name:'12345678901'}),/10/)
  await assert.rejects(client.call('updateMember',{groupId:'g',field:'nickname',value:'12345678901'}),/10/)
  assert.equal(calls.length,0)
})
