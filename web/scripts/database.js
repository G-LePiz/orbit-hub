async function databasePanel(){
 openBox('데이터베이스 백업','<div id="dbPanel"><p>PostgreSQL · 계정, 로그인 설정, 접속 이력, 사용 통계</p><p>매일 자동 백업하며 이관본 외에는 30일간 보관합니다. 최초 이관본은 별도 보관합니다.</p><button class="save" id="dbSave">지금 백업</button><p id="dbState" role="status"></p><div id="dbFiles"></div></div>');
 const panel=$('#dbPanel'),state=$('#dbState'),save=$('#dbSave'),files=$('#dbFiles');
 const labels={legacy:'SQLite 이관',manual:'수동',daily:'자동',before:'복구 직전',upgrade:'업데이트 직전'};
 let restoring=false;
 async function run(action,name){
  save.disabled=true;files.replaceChildren();
  state.textContent='요청을 보내고 있습니다.';
  try{
   await accountPost('database',{action,name,confirm:action==='restore'?'복구':''});
   restoring=action==='restore';
   await refresh()
  }catch(e){state.textContent=e.message;save.disabled=false;setTimeout(refresh,5000)}
 }
 async function confirmRestore(f,date){
  if(!await ask('이 백업으로 복구할까요?',date+' 시점으로 모든 계정, 권한, 로그인 설정과 통계가 돌아갑니다. 현재 DB를 먼저 백업하며, 성공하면 모든 사용자가 다시 로그인해야 합니다.','계속',true))return;
  files.replaceChildren();save.disabled=true;
  state.textContent='실행하려면 아래에 복구를 입력하세요.';
  const field=make('input','field','',files);field.setAttribute('aria-label','복구 확인');
  const yes=make('button','save','복구 실행',files);yes.disabled=true;
  field.oninput=()=>yes.disabled=field.value!=='복구';
  yes.onclick=()=>run('restore',f.name);
  make('button','link','취소',files).onclick=refresh;
  field.focus()
 }
 async function refresh(){
  if(!panel.isConnected||!dlg.open)return;
  try{
   const r=await accountPost('database',{action:'list'});
   if(!panel.isConnected||!dlg.open)return;
   save.disabled=r.busy;files.replaceChildren();
   if(r.busy){
    state.textContent=restoring?'복구 중입니다. 완료 후 다시 로그인하세요.':'데이터베이스 작업 중입니다.';
    setTimeout(refresh,1800);return
   }
   restoring=false;
   state.textContent=r.error?'작업 실패 · NAS 로그와 여유 공간을 확인하세요.':'백업 '+r.files.length+'개 · NAS 내부 저장';
   for(const f of r.files){
    const row=make('div','row',null,files),date=new Date(f.at*1000).toLocaleString('ko-KR');
    const text=make('div','',null,row);make('b','',labels[f.name.split('-')[0]]+' · '+size(f.size),text);
    make('div','dim',date,text);make('button','link','복구',row).onclick=()=>confirmRestore(f,date)
   }
  }catch(e){
   state.textContent=restoring?'웹 서비스 재연결 중입니다.':e.message;
   if(restoring)setTimeout(refresh,3000)
  }
 }
 save.onclick=()=>run('manual');
 await refresh()
}
