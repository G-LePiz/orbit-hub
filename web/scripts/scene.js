const seasons=['봄','여름','가을','겨울'],times=['아침','낮','노을','밤'];
let manual=null,last='';
try{let s=JSON.parse(loadPref('orbitQuietScene'));if(Array.isArray(s)&&s.length===2&&s.every(x=>Number.isInteger(x)&&x>=0&&x<4))manual=s}catch{}
function nowScene(){let n=new Date,h=n.getHours();return [Math.floor((n.getMonth()+10)%12/3),h<5||h>=20?3:h<9?0:h<17?1:2]}
const motionPref=matchMedia('(prefers-reduced-motion: reduce)');
let intensity=Number(loadPref('skyMotion')??2),skyTimer,skyVisible=true;
if(![0,1,2,3].includes(intensity))intensity=2;
function motionMenu(){
 $('#motionLevels').innerHTML=['끄기','잔잔하게','기본','풍부하게'].map((n,i)=>'<button aria-pressed="'+(intensity===i)+'" onclick="setSkyMotion('+i+')">'+n+'</button>').join('');
 $('#motionInfo').textContent=motionPref.matches?'기기의 동작 줄이기 설정에 따라 정지합니다.':'모바일에서는 효과를 줄이고 다른 탭에서는 멈춥니다.'
}
function setSkyMotion(i){
 intensity=i;try{savePref('skyMotion',String(i))}catch{}motionMenu();sky()
}
motionPref.addEventListener('change',sky);
document.addEventListener('visibilitychange',sky);
new IntersectionObserver(([entry])=>{skyVisible=entry.isIntersecting;sky()}).observe($('#sky'));
function sky(){
clearTimeout(skyTimer);
const [s,t]=manual||nowScene(),dark=document.body.classList.contains('dark');
last=s+'-'+t;
$('#land span').textContent=seasons[s]+' · '+times[t]+'　'+(manual?'미리보기':'자동');
const c=$('canvas'),w=c.offsetWidth,h=c.offsetHeight;
if(!w||!h)return;
const scale=Math.min(2,devicePixelRatio||1);
if(c.width!==Math.floor(w*scale)||c.height!==Math.floor(h*scale)){c.width=w*scale;c.height=h*scale}
const g=c.getContext('2d');g.setTransform(scale,0,0,scale,0,0);g.clearRect(0,0,w,h);
const compact=w<600,pal=[['#f6b8ce','#e990ae','#b55c87'],['#8edcef','#68bccf','#4289bd'],['#f8cc92','#e49a54','#b46936'],['#b0cef8','#88afeb','#517ec1']][s];
function glow(x,y,r,color,a){
const v=g.createRadialGradient(x,y,0,x,y,r);v.addColorStop(0,color);v.addColorStop(1,color+'00');g.globalAlpha=a;g.fillStyle=v;g.fillRect(0,0,w,h)}
const moving=intensity&&!motionPref.matches&&skyVisible&&!document.hidden;
const sec=moving?performance.now()/1000:0,amp=moving?[0,.55,1,1.35][intensity]:0;
const drift=amp*Math.sin(sec*.24),pulse=amp*Math.sin(sec*.41);
if(moving)skyTimer=setTimeout(sky,compact?90:55);
glow((.82+.036*drift)*w,h*.24,w*.63,pal[0],(dark?.16:.46)*(1+.12*pulse));
glow((.56+.06*drift)*w,h*.05,w*.35,['#ffe6bc','#b8e1ff','#ff9961','#6b82c1'][t],(dark?.12:.26)*(1+.24*pulse));
if(t===0)glow((.55+.1*drift)*w,h*.74,w*.32,'#ffffff',.11+.03*pulse);
if(t===3){
 for(let j=0;j<(compact?8:22);j++){
  g.globalAlpha=.44+.24*amp*Math.sin(j*5+sec*(1+j%3*.22));g.fillStyle=dark?'#effaff':'#637cb3';
  g.beginPath();g.arc(w*((compact?.56:.35)+(compact?.43:.64)*(j*.618%1)),h*(.08+.68*(j*.317%1)),j%3?.85:1.4,0,7);g.fill()
 }
 const trail=sec%37-13;
 if(moving&&trail>0&&trail<1.7){g.globalAlpha=.46*Math.sin(trail/1.7*Math.PI);g.strokeStyle=dark?'#fff':'#88a6df';g.beginPath();g.moveTo(w*(.77-.15*trail),h*(.12+.35*trail));g.lineTo(w*(.82-.15*trail),h*(.01+.35*trail));g.stroke()}
}
glow(.88*w,h*.95,w*.3,pal[1],dark?.13:.16);
g.save();g.scale(w,h);g.translate(.015*drift,.029*pulse);
for(let j=0;j<3;j++){
const v=g.createLinearGradient(.21,0,1,0);
v.addColorStop(0,'#ffffff00');v.addColorStop(.6,j===1?pal[1]:'#ffffff');v.addColorStop(1,'#ffffff00');
g.fillStyle=v;g.globalAlpha=(dark?.36:1)*[.5,.12,.48][j];
g.beginPath();g.moveTo(.18,1);g.bezierCurveTo(.58,.99,.59,.12+j*.28,1.06,.64-j*.18);g.lineTo(1.08,.79-j*.1);g.bezierCurveTo(.72,.01+j*.41,.57,1.12,.18,1);g.fill()}
g.restore();
const marks=compact?[[.59,.19,7,-.65],[.68,.65,5,.5],[.94,.19,5,-.3]]:[[.43,.67,6,.52],[.56,.24,9,-.65],[.69,.53,6,1.1],[.74,.16,4,.3],[.94,.28,8,.64],[.97,.72,5,-.5]];
const count=moving?Math.ceil(marks.length*[0,.7,1.45,2.4][intensity]):marks.length;
for(let j=0;j<count;j++){
const [x,y,size,angle]=marks[j%marks.length],speed=.65+size*.055;
const phase=(y+Math.floor(j/marks.length)*.38+sec*(s===1?.026:.043)*speed*amp)%1;
const dx=(j>=marks.length?-.045:0)+.024*amp*Math.sin(sec*.56+j*3);
g.save();g.translate((x+dx)*w,moving?((s===1?1-phase:phase)*(h+24)-12):y*h);
g.rotate(angle+amp*(s===3?sec*.22:Math.sin(j+sec*.83)*.95));g.scale(size,size);
g.globalAlpha=dark?.52:.58;g.fillStyle=dark?pal[0]:pal[1];g.strokeStyle=dark?'#e3f4ff':pal[2];g.lineWidth=.105;g.lineCap='round';
if(s===0){
g.beginPath();g.moveTo(0,1);g.bezierCurveTo(-1.1,.16,-.63,-1.45,-.05,-.66);g.bezierCurveTo(.43,-1.45,1.04,-.06,0,1);g.fill()
}else if(s===1){g.fillStyle='#ffffff';g.beginPath();g.arc(0,0,.52,0,7);g.fill();g.beginPath();g.arc(0,0,1.12,0,7);g.globalAlpha=.25;g.fill()}
else if(s===2){g.beginPath();g.moveTo(0,1);for(let i=0;i<10;i++){let a=-Math.PI*.72+i*Math.PI*.16,r=i%2?.42:1;g.lineTo(Math.sin(a)*r,-Math.cos(a)*r)}g.closePath();g.fill();g.beginPath();g.moveTo(0,.44);g.lineTo(0,1.38);g.stroke()}
else{for(let k=0;k<6;k++){g.rotate(Math.PI/3);g.beginPath();g.moveTo(0,0);g.lineTo(0,1);g.moveTo(-.24,.56);g.lineTo(0,.77);g.lineTo(.24,.56);g.stroke()}}
g.restore()}
g.globalAlpha=1;
}
setInterval(()=>{if(!manual&&nowScene().join('-')!==last)sky()},30000)
function choose(a,b){manual=a===null?null:[a,b];try{savePref("orbitQuietScene",JSON.stringify(manual))}catch{}sky();refresh()}
function refresh(){let [s,t]=manual||nowScene();$('#choices').innerHTML=[seasons,times].map((values,j)=>'<div class="options">'+values.map((v,i)=>'<button aria-pressed="'+(i===[s,t][j])+'" onclick="choose('+(j?s:i)+','+(j?i:t)+')">'+v+'</button>').join('')+'</div>').join('');$('#automatic').setAttribute('aria-pressed',!manual);$('#sceneState').textContent=(manual?'미리보기':'자동')+' · '+seasons[s]+' '+times[t]}
$('#land').onclick=()=>{openBox('배경 설정','<p id="sceneState"></p><button id="automatic" onclick="choose(null)">기기 시간에 맞춰 자동 변경</button><div id="choices"></div><small>한국의 사계절과 기기 시각 기준입니다.<br>05시 아침 · 09시 낮 · 17시 노을 · 20시 밤</small><h3>배경 애니메이션</h3><div class="options" id="motionLevels"></div><small id="motionInfo"></small><br><button class="save" onclick="dlg.close()">완료</button>');refresh();motionMenu()}
$('#device').onclick=()=>openBox('Synology {{model}}','<div class="product"></div>'+lines([['모델','{{model}}'],['운영체제','DSM '+dsmName()],['NAS 연결',''+(data?'연결됨':'대기 중')+'']])+'')
new ResizeObserver(sky).observe($('#sky'));
