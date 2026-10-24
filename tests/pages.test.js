const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path')
const date=require('../utils/date')
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
function setup(file,call=async()=>({checkins:[],next:''}),saved={}) {
  let page;const errors=[],notices=[],pending=[]
  const wx={
    getStorageSync:key=>saved[key],setStorageSync:(key,value)=>{saved[key]=value},removeStorageSync:key=>delete saved[key],
    setNavigationBarColor:()=>{},showToast:x=>notices.push(x),showLoading:()=>{},hideLoading:()=>{},
    showModal:options=>pending.push(options),cloud:{uploadFile:async()=>({fileID:'cloud://env/avatars/me/a.png'})}
  }
  const api={call,showError:(err,msg)=>errors.push([err,msg])}
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'..',file+'.js'),'utf8'),{
    Page:p=>page=p,wx,console,require:name=>name.endsWith('/date')?date:api
  })
  page.data=structuredClone(page.data)
  page.setData=function(data,callback){for(const [key,value]of Object.entries(data)){const parts=key.split('.');let obj=this.data;for(const p of parts.slice(0,-1))obj=obj[p];obj[parts.at(-1)]=value}if(callback)callback()}
  page.onLoad({})
  return {page,wx,errors,notices,pending}
}
const tap=(date)=>({currentTarget:{dataset:{date}}})
const plain=x=>JSON.parse(JSON.stringify(x))
const group=(id)=>({_id:id,name:id,inviteCode:'123456',creator:'me',members:[{openid:'me',color:'#00C853',nickname:id+' name'}]})
test('all template event handlers exist and calendar keys are unique, including empty cells',()=>{
  for(const file of ['pages/index/index','pages/group/group']){
    const {page}=setup(file)
    const handlers=[...fs.readFileSync(path.join(__dirname,'..',file+'.wxml'),'utf8').matchAll(/(?:bind|catch)[\w:]*="([A-Za-z]\w*)"/g)].map(m=>m[1])
    for(const handler of handlers)assert.equal(typeof page[handler],'function',file+' '+handler)
  }
  const cells=date.monthCells(2024,2)
  assert.equal(cells.filter(c=>!c.isEmpty).length,29)
  assert.equal(new Set(cells.map(c=>c.key)).size,cells.length)
})
test('parallel different dates merge; repeated click of same pending date does not send another write',async()=>{
  const requests=[]
  const {page}=setup('pages/index/index',(action,data)=>{const d=deferred();requests.push({...d,data});return d.promise})
  page._loaded=true
  const a=page.toggleDay(tap('2025-01-01')),b=page.toggleDay(tap('2025-01-02'))
  await page.toggleDay(tap('2025-01-01'))
  assert.equal(requests.length,2)
  requests[1].resolve({date:'2025-01-02',checked:true,parts:[]});await b
  requests[0].resolve({date:'2025-01-01',checked:true,parts:['肩']});await a
  assert.deepEqual(Object.keys(page.data.checkins).sort(),['2025-01-01','2025-01-02'])
})
test('personal pagination loads all pages; a failed load prevents untrusted writes',async()=>{
  const calls=[]
  const {page}=setup('pages/index/index',async(action,data)=>{
    calls.push(action)
    if(action==='listPersonal')return data.after?{checkins:[{date:'2025-01-02',parts:[]}],next:''}:{checkins:[{date:'2025-01-01',parts:['肩']}],next:'cursor'}
    throw Error('Unexpected write')
  })
  await page.loadCheckins()
  assert.equal(Object.keys(page.data.checkins).length,2)
  assert.equal(calls.length,2)
  const bad=setup('pages/index/index',async()=>{throw Error('network')})
  await bad.page.loadCheckins()
  await bad.page.toggleDay(tap('2025-01-01'))
  assert.equal(bad.errors.length,1)
  assert.equal(bad.page._loaded,false)
})
test('month navigation updates statistics; deleted custom parts remain in historical statistics',()=>{
  const {page}=setup('pages/index/index',undefined,{customParts:[]})
  assert.equal(page.data.partsList.length,0)
  page.setData({year:2025,month:1,checkins:{'2025-01-01':['已删除部位'],'2025-02-01':[],'2025-02-02':[]}})
  page.refreshViews();assert.equal(page.data.stats.month,1)
  page.nextMonth();assert.equal(page.data.stats.month,2)
  page.prevMonth();page.showPartDetail({currentTarget:{dataset:{range:'month'}}})
  assert.equal(page.data.partStats[0].name,'已删除部位')
  assert.equal(page.data.partStats[0].count,1)
})
test('calendar updates today after a stale day boundary',async()=>{
  const {page}=setup('pages/index/index',async()=>({checkins:[],next:''}))
  page.data.today='2000-01-01';page.onShow();await new Promise(r=>setImmediate(r))
  assert.equal(page.data.today,date.fmt(new Date()))
})
test('old group/month responses cannot overwrite the current selection',async()=>{
  const requests=[]
  const {page}=setup('pages/group/group',(action,data)=>{if(action==='listCheckins'){const d=deferred();requests.push({...d,data});return d.promise}return Promise.resolve({groups:[]})})
  page.applyGroup(group('a'),'me');page.setData({year:2025,month:1})
  const first=page.loadGroupCheckins();page.setData({month:2})
  const second=page.loadGroupCheckins()
  requests[1].resolve({checkins:{'2025-02-01':['me']}});await second
  requests[0].resolve({checkins:{'2025-01-01':['me']}});await first
  assert.deepEqual(plain(page.data.groupCheckins),{'2025-02-01':['me']})
  const old=page.loadGroupCheckins();page.applyGroup(group('b'),'me')
  requests[2].resolve({checkins:{'2025-02-01':['me']}});await old
  assert.deepEqual(plain(page.data.groupCheckins),{})
})
test('create initializes personal identity; profile changes stay in the selected group',async()=>{
  const groups=[group('a'),group('b')],calls=[]
  const {page,pending}=setup('pages/group/group',async(action,data)=>{
    calls.push([action,data])
    if(action==='create')return {group:groups[1],groupId:'b',openid:'me'}
    if(action==='myGroups')return {groups,openid:'me'}
    if(action==='listCheckins')return {checkins:{}}
    return {ok:true}
  })
  await page.confirmCreate()
  assert.equal(page.data.myOpenid,'me')
  assert.equal(page.data.myNickname,'b name')
  assert.equal(page.data.myColor,'#00C853')
  assert.equal(pending.length,1)
  await page.updateProfile('nickname','New')
  assert.equal(page.data.group._id,'b')
  assert.ok(calls.find(([action,data])=>action==='updateMember'&&data.groupId==='b'))
})
test('missing invite code reads the result payload and ignores stale responses',async()=>{
  const requests=[]
  const {page}=setup('pages/group/group',()=>{const d=deferred();requests.push(d);return d.promise})
  const g=group('a');delete g.inviteCode
  page.applyGroup(g,'me');requests[0].resolve({inviteCode:'654321'});await new Promise(r=>setImmediate(r))
  assert.equal(page.data.group.inviteCode,'654321')
  page.applyGroup(g,'me');page.applyGroup(group('b'),'me')
  requests[1].resolve({inviteCode:'111111'});await new Promise(r=>setImmediate(r))
  assert.equal(page.data.group.inviteCode,'123456')
})
test('reset waits for current writes and confirmed reset clears own view',async()=>{
  const actions=[]
  const {page,pending}=setup('pages/index/index',async(action)=>{actions.push(action);return action==='listPersonal'?{checkins:[],next:''}:{reset:true}})
  page._pending.add('2025-01-01');page.resetAll();assert.equal(pending.length,0);page._pending.clear()
  page.data.checkins={'2025-01-01':['肩']};page.resetAll()
  await pending[0].success({confirm:true})
  assert.deepEqual(Object.keys(page.data.checkins),[])
  assert.ok(actions.includes('resetPersonal'))
})
test('nickname save failures are caught and double create requests are suppressed',async()=>{
  let writes=0;const d=deferred()
  const {page,errors}=setup('pages/group/group',async(action)=>{if(action==='create'){writes++;return d.promise}throw Error('network')})
  page.applyGroup(group('a'),'me')
  await page.onNicknameInput({detail:{value:'changed'}})
  assert.equal(errors.length,1)
  const first=page.confirmCreate();await page.confirmCreate();assert.equal(writes,1)
  d.reject(Error('network'));await first;assert.equal(errors.length,2)
})

test('cross-page cancellations override legacy duplicates whichever page arrives first',async()=>{
  let i=0
  const {page}=setup('pages/index/index',async()=>i++?{checkins:[{date:'2025-01-01',checked:true,priority:0,stamp:1,parts:['old']}],next:'',revision:1}:{checkins:[{date:'2025-01-01',checked:false,priority:1,stamp:2,parts:[]}],next:'next',revision:1})
  await page.loadCheckins()
  assert.deepEqual(Object.keys(page.data.checkins),[])
})
test('cross-device revision changes during pagination fail closed',async()=>{
  let i=0
  const {page,errors}=setup('pages/index/index',async()=>i++?{checkins:[],next:'',revision:2}:{checkins:[{date:'2025-01-01',parts:[]}],next:'next',revision:1})
  await page.loadCheckins()
  assert.equal(page._loaded,false);assert.equal(errors.length,1)
})
test('hiding a group page invalidates unfinished selection reads',async()=>{
  const d=deferred()
  const {page}=setup('pages/group/group',()=>d.promise)
  const request=page.loadMyGroup()
  page.onHide()
  d.resolve({groups:[group('a')],openid:'me'})
  await request
  assert.equal(page.data.group._id,undefined)
})

test('cloud file IDs are never rendered as local image paths while signing is pending',async()=>{
  const d=deferred()
  const {page}=setup('pages/group/group',()=>d.promise)
  const g=group('a');g.members[0].avatar='cloud://env/avatars/me/a.png'
  page.applyGroup(g,'me')
  assert.equal(page.data.group.members[0].avatar,'')
  assert.equal(page.data.myAvatar,'')
  d.resolve({urlMap:{'cloud://env/avatars/me/a.png':'https://example.test/signed.png'}})
  await new Promise(r=>setImmediate(r))
  assert.equal(page.data.group.members[0].avatar,'https://example.test/signed.png')
  assert.equal(page.data.myAvatar,'https://example.test/signed.png')
})
test('missing server identity fails before undefined can enter page state',()=>{
  const {page}=setup('pages/group/group')
  assert.throws(()=>page.applyGroup(group('a'),undefined),/无法获取微信身份/)
  assert.equal(page.data.myOpenid,'')
})
