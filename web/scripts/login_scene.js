function draw(){
 const cv=document.querySelector('canvas'),w=innerWidth,h=innerHeight,d=Math.min(2,devicePixelRatio,Math.sqrt(4400000/(w*h)));let c=cv.getContext('2d');
 cv.width=w*d;cv.height=h*d;c.scale(d,d);
 const mobile=w<=830,X=mobile?w*.5:Math.min(w*.307,(w*.94-400)*.5),Y=mobile?Math.min(170,h*.184):h*.418,R=mobile?Math.min(w*.155,h*.078):Math.min(w*.102,h*.165,(w*.94-400)*.195),L=mobile?Y+R*2.45:h*.717;
 let seed=453;const rand=()=>((seed=seed*16807%2147483647)/2147483647),tau=Math.PI*2;
 function grad(g,stops){stops.forEach((s,i)=>g.addColorStop(i/(stops.length-1),s));return g}
 function rect(color,x=0,y=0,a=w,b=h){c.fillStyle=color;c.fillRect(x,y,a,b)}
 function glow(x,y,r,col){rect(grad(c.createRadialGradient(x,y,0,x,y,r),col),x-r,y-r,2*r,2*r)}
 function dot(x,y,r,col){c.beginPath();c.arc(x,y,r,0,tau);c.fillStyle=col;c.fill()}
 rect(grad(c.createLinearGradient(0,0,0,L),['#658ee5','#98bcfa','#c8ddff','#ffe4d9']));
 glow(w*.9,L*.4,w*.68,['#a0e8f9','#b9ebff88','#cdeeff00']);
 glow(X,L,R*3.6,['#fff9e5','#ffede9ab','#ffecdf00']);
 for(let i=0;i<275;i++){let x=rand()*w,y=rand()*L*.85;dot(x,y,rand()**5*1.25+.3,'rgba(255,255,255,'+rand()*.8+')')}
 const stars=document.getElementById('stars');stars.replaceChildren();
 function star(x,y,r,spark){
  const s=document.createElement('i');if(spark)s.className='spark';
  Object.assign(s.style,{left:(x-r)+'px',top:(y-r)+'px',width:2*r+'px',height:2*r+'px',animationDuration:(3.8+rand()*4)+'s',animationDelay:(-rand()*8)+'s'});
  stars.append(s);
 }
 const saved=seed;
 for(let [a,b,r] of [[-1.55,-.67,.056],[1.13,-1.43,.044],[1.47,.55,.065],[-.71,-1.65,.028],[-2,.4,.038]])star(X+a*R,Y+b*R,Math.max(3,R*r),true);
 for(let j=0;j<(mobile?12:29);j++)star(rand()*w,rand()*L*.78,.7+rand()*.9,false);
 seed=saved;
 function terrain(n,base,amp,col,end){
 let a=Array.from({length:1500},rand);
 function interp(u){let i=Math.floor(u),t=u-i;return a[i]+(a[i+1]-a[i])*t*t*(3-2*t)}
 c.beginPath();c.moveTo(0,L);
 for(let x=0;x<=w;x++){let u=x/w,j=0;for(let i=1;i<10;i++)j+=(interp(u*2**i+i*50)-.5)/Math.pow(1.77,i-1);
 let y=L-R*(base+amp*(j+Math.min(1.1,Math.abs(x-X)/R*.45)));c.lineTo(x,Math.min(L,y))}
 c.lineTo(w,L);c.closePath();c.fillStyle=grad(c.createLinearGradient(0,L-R*(base+amp*1.3),0,L),[col,end]);c.fill()
 }
 terrain(1,.32,.86,'#afbfee','#fff0ed');terrain(2,.15,.7,'#87aae5','#dee6fc');terrain(3,-.12,.67,'#5a8dd5','#bdd6f6');terrain(4,-.45,.72,'#456eb6','#92b5e6');
 rect(grad(c.createLinearGradient(0,L,0,h),['#ffeadd','#c7dafa','#8eb6ef','#618dd6']),0,L);
 c.save();c.beginPath();c.rect(0,L,w,h-L);c.clip();glow(X,L,R*1.7,['#fff7eab0','#ffe9dc00']);c.restore();
 for(let i=0;i<8000;i++){let t=rand(),x=rand()*w,y=L+t*t*(h-L),near=Math.exp(-Math.abs(x-X)/(R*(.4+t)));
 rect('rgba(255,255,255,'+(rand()*(.1+near*.85))+')',x,y,rand()*(1+t*35),.3+t*.8)}
 let pixels=c.getImageData(0,0,cv.width,cv.height);for(let i=0;i<pixels.data.length;i+=4){let v=(rand()-.5)*5;for(let j=0;j<3;j++)pixels.data[i+j]+=v}c.putImageData(pixels,0,0);
 const orb=document.getElementById('planet'),ow=R*5.4,oh=R*3.6;
 Object.assign(orb.style,{width:ow+'px',height:oh+'px',left:X-ow/2+'px',top:Y-oh/2+'px'});
 orb.width=Math.ceil(ow*d);orb.height=Math.ceil(oh*d);c=orb.getContext('2d');c.scale(d,d);
 c.save();c.translate(ow/2,oh/2);c.scale(R,R);c.rotate(-.44);
 function ring(a,b,start,end,col,width){c.beginPath();c.ellipse(0,0,a,b,0,start,end);c.strokeStyle=col;c.lineWidth=width;c.stroke()}
 ring(2.45,.96,0,tau,'#ffffff66',.006);
 ring(1.95,.56,Math.PI,tau,'#ffffffcb',.017);
 c.save();c.shadowColor='#ffffffab';c.shadowBlur=R*.5;dot(0,0,1,'#e2efff');c.restore();
 dot(0,0,1,grad(c.createRadialGradient(-.33,-.59,.03,-.09,-.18,1.24),['#ffffff','#e3f9ff','#b7d8ff','#8caef8','#eefaff']));
 c.save();c.beginPath();c.arc(0,0,1,0,tau);c.clip();
 glow(-.7,.62,1.1,['#ffebeb','#f1ddfeaa','#eedafd00']);
 glow(.8,-.2,.82,['#75ecff8f','#68dfff00']);
 c.restore();
 ring(1,1,0,tau,'#ffffffaa',.009);
 c.shadowColor='#495cec88';c.shadowBlur=R*.06;c.shadowOffsetY=R*.045;
 ring(1.95,.56,0,Math.PI,'#ffffff',.023);c.shadowBlur=c.shadowOffsetY=0;
 c.restore();
 const layer=document.getElementById('satellites');
 layer.style.cssText=orb.style.cssText;
 layer.replaceChildren();
 const moons=[[1.95,.56,5.9,.11,42],[2.45,.96,2.47,.052,68],[1.95,.56,1.2,.041,42]].map(([a,b,t,r,sec])=>{
   const el=document.createElement('i');layer.append(el);
   el.style.width=el.style.height=2*r*R+'px';
   return function(s){
    const angle=t+s*tau/sec,x=a*Math.cos(angle),y=b*Math.sin(angle);
    el.style.transform='translate(-50%,-50%) rotate(-.44rad) translate('+x*R+'px,'+y*R+'px) scale('+(1+.13*Math.sin(angle))+')';
    el.style.opacity=y>=0?1:Math.min(1,Math.max(0,(Math.hypot(x,y)-1+r)/(2*r)));
   }
 });
 cancelAnimationFrame(frame);
 function move(now){
   moons.forEach(f=>f(quiet.matches?0:now*.001));
   if(!quiet.matches)frame=requestAnimationFrame(move);
 }
 move(performance.now());
}
const quiet=matchMedia('(prefers-reduced-motion:reduce)');
let frame;quiet.addEventListener('change',draw);
let redraw;window.addEventListener("resize",()=>{clearTimeout(redraw);redraw=setTimeout(draw,140)});draw();
function returnFromHub(){
 let exit;
 try{
  const raw=sessionStorage.getItem('orbitHub.exit.v1');
  sessionStorage.removeItem('orbitHub.exit.v1');
  exit=JSON.parse(raw);
 }catch{return}
 if(!exit||!Number.isFinite(exit.at)||Math.abs(Date.now()-exit.at)>30000||quiet.matches||!document.body.animate||location.pathname!=='/login'||performance.getEntriesByType('navigation')[0]?.type!=='navigate')return;
 const ease='cubic-bezier(.22,.75,.25,1)';
 const sky=document.createElement('div');
 sky.style.cssText='position:fixed;inset:0;pointer-events:none;background:'+(exit.dark?'radial-gradient(ellipse at center,#395a81,#0d203b)':'radial-gradient(ellipse at 40% 60%,#fff4ed,transparent 54%),linear-gradient(140deg,#84aff8,#dceaff 60%,#aff0fa)');
 document.getElementById('scene').insertBefore(sky,document.getElementById('planet'));
 sky.animate([{opacity:1},{opacity:0}],{duration:520,easing:ease}).finished.then(()=>sky.remove(),()=>sky.remove());
 for(const el of document.querySelectorAll('#planet,#satellites')){
  const rect=el.getBoundingClientRect(),dx=innerWidth/2-rect.left-rect.width/2,dy=innerHeight/2-rect.top-rect.height/2;
  el.animate([{translate:dx+'px '+dy+'px',scale:'.68'},{translate:'0px 0px',scale:'1'}],{duration:570,easing:ease});
 }
 document.querySelector('article').animate([{opacity:0,transform:'translateY(12px) scale(.98)'},{opacity:1,transform:'none'}],{duration:370,delay:170,fill:'backwards',easing:ease});
}
returnFromHub();
