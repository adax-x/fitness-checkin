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
    Page:p=>page=p,wx,console,setTimeout,clearTimeout,require:name=>name.endsWith('/date')?date:name.endsWith('/calendar-layout')?require('../utils/calendar-layout'):name.endsWith('/parts')?require('../utils/parts'):name.endsWith('/color')?require('../utils/color'):name.endsWith('/group-calendar')?require('../utils/group-calendar'):api
  })
  page.data=structuredClone(page.data)
  page.setData=function(data,callback){for(const [key,value]of Object.entries(data)){const parts=key.match(/[^.[\]]+/g);let obj=this.data;for(const p of parts.slice(0,-1))obj=obj[p];obj[parts.at(-1)]=value}if(callback)callback()}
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
  page.nextMonth();assert.equal(page.data.stats.month,2);page.finishCalendarTransition()
  page.prevMonth();page.finishCalendarTransition();page.showPartDetail({currentTarget:{dataset:{range:'month'}}})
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

test('year layout has exactly three columns and four rows with a matching expanded card',()=>{
  const {calendarLayout}=require('../utils/calendar-layout')
  const layout=calendarLayout(326,0.5,'year',10)
  assert.equal(layout.cards.length,12)
  const points=layout.cards.map(card=>card.style.match(/translate3d\(([-\d.]+)px,([-\d.]+)px/).slice(1).map(Number))
  assert.equal(new Set(points.map(p=>p[0])).size,3)
  assert.equal(new Set(points.map(p=>p[1])).size,4)
  const month=calendarLayout(326,0.5,'month',10)
  assert.ok(month.cards[9].style.includes('translate3d(0.000px,0.000px,0) scale(1.00000)'))
})
test('month-year-month keeps twelve cards and selects the clicked month without cloud writes',()=>{
  let calls=0
  const {page}=setup('pages/index/index',async()=>{calls++;return {}})
  page.switchViewMode({currentTarget:{dataset:{mode:'year'}}})
  assert.equal(page.data.viewMode,'year')
  assert.equal(page.data.viewAnimating,true)
  assert.equal(page.data.yearGrid.length,12)
  assert.ok(page.data.yearGrid.every(m=>m.cells.length===42))
  page.selectYearMonth({currentTarget:{dataset:{month:3}}})
  assert.equal(page.data.viewMode,'year','repeat input during transition must be ignored')
  page.finishCalendarTransition()
  page.selectYearMonth({currentTarget:{dataset:{month:3}}})
  assert.equal(page.data.viewMode,'month')
  assert.equal(page.data.month,3)
  assert.equal(page.data.yearGrid.filter(m=>m.isCurrent)[0].month,3)
  assert.equal(calls,0)
  page.finishCalendarTransition()
})
test('horizontal swipe navigates across years and does not accidentally check in',async()=>{
  let calls=0
  const {page}=setup('pages/index/index',async()=>{calls++;return {}})
  page._loaded=true;page.setData({year:2025,month:12})
  page.onCalendarTouchStart({touches:[{clientX:250,clientY:100,identifier:1}]})
  page.onCalendarTouchMove({touches:[{clientX:100,clientY:110,identifier:1}]})
  page.onCalendarTouchEnd({changedTouches:[{clientX:100,clientY:110,identifier:1}]})
  assert.equal(page.data.year,2026);assert.equal(page.data.month,1)
  await page.toggleDay(tap('2025-12-01'))
  assert.equal(calls,0)
  page.finishCalendarTransition()
})
test('vertical scrolling, short drags and canceled multi-touch do not change months',()=>{
  const {page}=setup('pages/index/index')
  const original=page.data.month
  for(const [dx,dy]of [[20,2],[60,100],[5,120]]) {
    page.onCalendarTouchStart({touches:[{clientX:100,clientY:100,identifier:1}]})
    page.onCalendarTouchEnd({changedTouches:[{clientX:100+dx,clientY:100+dy,identifier:1}]})
    assert.equal(page.data.month,original)
  }
  page.onCalendarTouchStart({touches:[{clientX:100,clientY:100,identifier:1}]})
  page.onCalendarTouchCancel()
  page.onCalendarTouchEnd({changedTouches:[{clientX:0,clientY:100,identifier:1}]})
  assert.equal(page.data.month,original)
})
test('year arrows navigate years and transition timers are cleaned up on hide/unload',()=>{
  const {page}=setup('pages/index/index')
  page.switchViewMode({currentTarget:{dataset:{mode:'year'}}})
  page.onHide()
  assert.equal(page._calendarTimer,null)
  assert.equal(page.data.viewAnimating,false)
  const year=page.data.year
  page.nextMonth();assert.equal(page.data.year,year+1)
  page.prevMonth();assert.equal(page.data.year,year)
  page.switchViewMode({currentTarget:{dataset:{mode:'month'}}})
  page.onUnload()
  assert.equal(page._calendarDisposed,true)
})

test('month height follows four-to-six real weeks while year cards keep stable six-row geometry',()=>{
  const {page}=setup('pages/index/index')
  page.setData({year:2021,month:2});page.refreshViews()
  assert.equal(page.data.calendarStageStyle,'height:240.000px;')
  page.setData({year:2020,month:8});page.refreshViews()
  assert.equal(page.data.calendarStageStyle,'height:352.000px;')
  assert.ok(page.data.yearGrid.every(m=>m.cells.length===42))
})

test('parts can be dragged without delete mode; drop persists order and preserves selection',async()=>{
  const {page,wx}=setup('pages/index/index')
  page.setData({partsList:[{name:'肩',selected:false},{name:'背',selected:true},{name:'腿',selected:false}],selectedParts:['背']})
  page._partRects=['肩','背','腿'].map((name,i)=>({left:i*100,right:i*100+90,top:0,bottom:50,width:90,height:50,dataset:{part:name}}))
  page.onPartTouchStart({touches:[{clientX:20,clientY:20,identifier:1}]})
  await page.startPartDrag({currentTarget:{dataset:{part:'肩'}}})
  assert.equal(page.data.draggingPart,'肩')
  assert.equal(page.data.partsDeleteMode,false)
  page.onPartTouchMove({touches:[{clientX:250,clientY:20,identifier:1}]})
  page.onPartTouchEnd({changedTouches:[{clientX:250,clientY:20,identifier:1}]})
  assert.deepEqual(plain(page.data.partsList.map(p=>p.name)),['背','腿','肩'])
  assert.deepEqual(plain(wx.getStorageSync('customParts')),['背','腿','肩'])
  assert.deepEqual(plain(page.data.selectedParts),['背'])
  page.togglePart({currentTarget:{dataset:{part:'肩'}}})
  assert.deepEqual(plain(page.data.selectedParts),['背'],'release must not select the dragged part')
})
test('canceling a drag restores order and does not save a half-finished gesture',async()=>{
  const {page,wx}=setup('pages/index/index')
  page.setData({partsList:[{name:'肩',selected:false},{name:'腿',selected:false}]})
  page._partRects=['肩','腿'].map((name,i)=>({left:i*100,right:i*100+90,top:0,bottom:50,width:90,height:50,dataset:{part:name}}))
  page.onPartTouchStart({touches:[{clientX:20,clientY:20,identifier:1}]})
  await page.startPartDrag({currentTarget:{dataset:{part:'肩'}}})
  page.onPartTouchMove({touches:[{clientX:150,clientY:20,identifier:1}]})
  page.onPartTouchCancel()
  assert.deepEqual(plain(page.data.partsList.map(p=>p.name)),['肩','腿'])
  assert.equal(page.data.draggingPart,'')
  assert.equal(wx.getStorageSync('customParts'),undefined)
})
test('delete mode disables drag and removes the part from both order and selection',async()=>{
  const {page,wx}=setup('pages/index/index')
  page.setData({partsList:[{name:'肩',selected:true},{name:'腿',selected:false}],selectedParts:['肩']})
  page.toggleDeleteParts()
  page.onPartTouchStart({touches:[{clientX:20,clientY:20,identifier:1}]})
  await page.startPartDrag({currentTarget:{dataset:{part:'肩'}}})
  assert.equal(page.data.draggingPart,'')
  page.removePart({currentTarget:{dataset:{part:'肩'}}})
  assert.deepEqual(plain(wx.getStorageSync('customParts')),['腿'])
  assert.deepEqual(plain(page.data.selectedParts),[])
})
test('invite copy uses the six-digit code and native success/failure feedback',()=>{
  const {page,wx,notices}=setup('pages/group/group')
  let request
  wx.setClipboardData=x=>request=x
  page.setData({group:{inviteCode:'654321'}})
  page.copyInviteCode()
  assert.equal(request.data,'654321')
  request.success();assert.equal(notices.at(-1).title,'已复制到粘贴板')
  request.fail();assert.equal(notices.at(-1).title,'复制失败，请重试')
  request=undefined;page.setData({group:{}})
  page.copyInviteCode();assert.equal(request,undefined)
})
test('all name forms reject more than ten characters before making cloud mutations',async()=>{
  let calls=0
  const {page,notices}=setup('pages/group/group',async()=>{calls++;return {}})
  page.setData({newGroupName:'12345678901',groupNameInput:'12345678901'})
  await page.confirmCreate()
  await page.confirmGroupName()
  await page.onNicknameInput({detail:{value:'12345678901'}})
  assert.equal(calls,0)
  assert.equal(notices.length,3)
})

test('checkin feedback is immediate but success is withheld until personal persistence',async()=>{
  const network=deferred()
  const {page,notices}=setup('pages/index/index',()=>network.promise)
  page._loaded=true;page.setData({year:2025,month:1});page.refreshViews()
  const updates=[],setData=page.setData
  page.setData=function(patch,cb){updates.push(patch);return setData.call(this,patch,cb)}
  const action=page.toggleDay(tap('2025-01-01'))
  assert.ok(page.data.checkins['2025-01-01'])
  assert.equal(page.data.pendingDates['2025-01-01'],true)
  const index=page.data.calendar.findIndex(c=>c.date==='2025-01-01')
  assert.equal(page.data.calendar[index].isPending,true)
  assert.equal(notices.length,0)
  assert.ok(!updates.some(patch=>Object.hasOwn(patch,'yearGrid')),'one date must not resend the whole year')
  network.resolve({date:'2025-01-01',checked:true,parts:[]});await action
  assert.equal(page.data.pendingDates['2025-01-01'],undefined)
  assert.equal(page.data.calendar[index].isPending,false)
  assert.equal(notices.at(-1).title,'已打卡')
})
test('failed optimistic save restores the date while preserving another successful date',async()=>{
  const requests=[]
  const {page,errors}=setup('pages/index/index',(action,data)=>{
    if(action==='listPersonal')return Promise.resolve({checkins:[{date:'2025-01-02',parts:[]}],next:''})
    const d=deferred();requests.push({...d,data});return d.promise
  })
  page._loaded=true;page.setData({year:2025,month:1});page.refreshViews()
  const first=page.toggleDay(tap('2025-01-01')),second=page.toggleDay(tap('2025-01-02'))
  requests[1].resolve({date:'2025-01-02',checked:true,parts:[]});await second
  requests[0].reject(Error('network'));await first
  assert.equal(page.data.checkins['2025-01-01'],undefined)
  assert.ok(page.data.checkins['2025-01-02'])
  assert.equal(Object.keys(page.data.pendingDates).length,0)
  assert.equal(errors.length,1)
})


test('group colors follow displayed avatars despite shuffled and duplicate checkins',()=>{
  const {page}=setup('pages/group/group')
  const g=group('g');g.members=[{openid:'friend',color:'#2979FF'},{openid:'me',color:'#00C853'},{openid:'third',color:'#FF1744'},{openid:'fourth',color:'#FFAB00'}]
  page.applyGroup(g,'me');page.setData({year:2025,month:1,groupCheckins:{'2025-01-01':['third','friend','me','friend','gone'],'2025-01-02':['fourth','third','me','friend']}});page.renderCalendar()
  assert.deepEqual(plain(page.data.group.members.map(m=>m.openid)),['me','friend','third','fourth'])
  const three=page.data.calendar.find(c=>c.date==='2025-01-01').cellStyle
  assert.equal(three,'background:conic-gradient(from 0deg at 50% 50%,#00C853 0deg 120deg,#2979FF 120deg 240deg,#FF1744 240deg 360deg);')
  const four=page.data.calendar.find(c=>c.date==='2025-01-02').cellStyle
  assert.equal(four,'background:linear-gradient(to right,#00C853 50%,#2979FF 50%) top/100% 50% no-repeat,linear-gradient(to right,#FF1744 50%,#FFAB00 50%) bottom/100% 50% no-repeat;')
})

test('occupied group colors warn before any saving indicator or network mutation',async()=>{
  let calls=0,loading=0
  const {page,notices,wx}=setup('pages/group/group',async()=>{calls++;return {}})
  wx.showLoading=()=>loading++
  const g=group('g');g.members.push({openid:'friend',color:'#aabbcc'})
  page.applyGroup(g,'me');page.openColorWheel()
  await page.chooseColor({currentTarget:{dataset:{color:'#AABBCC'}}})
  await page.confirmWheelColor({detail:{color:'#aabbcc'}})
  assert.equal(calls,0);assert.equal(loading,0)
  assert.equal(notices.length,2);assert.ok(notices.every(n=>n.title==='主题颜色已被选择'))
  assert.equal(page.data.myColor,'#00C853');assert.equal(page.data.showColorWheel,true);assert.equal(page.data.colorSaving,false)
})

test('personal color wheel saves locally, survives reload and cancels without a change',()=>{
  let calls=0;const saved={}
  const {page}=setup('pages/index/index',async()=>{calls++;return {}},saved)
  page.openColorWheel();page.closeColorWheel();assert.equal(saved.themeKey,undefined)
  page.confirmWheelColor({detail:{color:'#a37fd9'}})
  assert.equal(page.data.theme.main,'#A37FD9');assert.equal(page.data.themeKey,'custom')
  assert.equal(page.data.showColorWheel,false);assert.equal(calls,0)
  const again=setup('pages/index/index',undefined,saved).page
  assert.equal(again.data.theme.main,'#A37FD9')
  again.switchTheme({currentTarget:{dataset:{key:'green'}}});assert.equal(saved.themeKey,'green')
  assert.equal(setup('pages/index/index',undefined,{themeKey:'custom',customThemeColor:'broken'}).page.data.themeKey,'green')
})

test('wheel previews hue saturation and brightness without saving, rejects occupied confirm',()=>{
  const color=require('../utils/color'),notices=[],events=[];let component
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../components/color-wheel/color-wheel.js'),'utf8'),{require:()=>color,Component:c=>component=c,wx:{showToast:n=>notices.push(n)}})
  const c={...component.methods,data:structuredClone(component.data),properties:{color:'#00C853',occupied:['#ff0000'],busy:false},setData(d){Object.assign(this.data,d)},triggerEvent:(name,d)=>events.push({name,d})}
  component.lifetimes.attached.call(c)
  c._rect={left:10,top:20,width:200,height:200};c.pick({clientX:110,clientY:20});c.changeBrightness({detail:{value:100}})
  assert.equal(c.data.draft,'#FF0000');assert.equal(c.data.taken,true)
  c.confirm();assert.equal(events.length,0);assert.equal(notices[0].title,'主题颜色已被选择')
  c.pick({clientX:110,clientY:120});assert.equal(c.data.draft,'#FFFFFF');assert.equal(events.length,0)
  c.changeBrightness({detail:{value:50}});assert.equal(c.data.draft,'#808080')
  c.confirm();assert.equal(events.length,1);assert.equal(events[0].d.color,'#808080')
  c.properties.busy=true;c.close();c.confirm();assert.equal(events.length,1)
})

test('color conversions round trip arbitrary custom colors and keep theme text dark',()=>{
  const {hexToHsv,hsvToHex,normalizeColor,customTheme,colorInk}=require('../utils/color')
  for(const hex of ['#000000','#FFFFFF','#a37fd9','#00C853','#E3A01F','#123456']){
    const h=hexToHsv(hex);assert.equal(hsvToHex(h.h,h.s,h.v),hex.toUpperCase())
    assert.equal(customTheme(hex).main,hex.toUpperCase())
  }
  assert.equal(normalizeColor('red'), '');assert.equal(normalizeColor('#fff'), '')
  assert.equal(colorInk('#FFFFFF'),'#14362A');assert.equal(colorInk('#000000'),'#FFFFFF')
})
