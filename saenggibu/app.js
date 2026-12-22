{
const $=i=>document.getElementById(i),esc=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt()+';');
const AREAS=[['과목별 세특',1500],['자율·자치활동',1500],['동아리활동',1500],['진로활동',1500],['행동특성 및 종합의견',900],['직접 입력',0]];
const CHECKS={dot:'가운뎃점',eng:'영어',url:'인터넷 주소',paren:'괄호 속 숫자',comma:'쉼표 많은 문장',end:'문장 끝맺음',space:'띄어쓰기·줄바꿈',word:'확인할 낱말',rep:'반복되는 말',dup:'학생 간 겹침'};
const KO={AI:'인공지능',CHATGPT:'생성형 인공지능',GPT:'생성형 인공지능',CEO:'최고경영자',SNS:'누리소통망',PPT:'발표 자료',ESG:'환경 사회 지배구조',IT:'정보기술',VR:'가상현실',AR:'증강현실',SDGS:'지속가능발전목표',GIS:'지리정보시스템',APP:'앱',DNA:'유전자',GDP:'국내총생산',UN:'국제연합',CO2:'이산화탄소'};
const WORDS=[
['기관·상호 이름',/[가-힣]*(?:대학교|재단|협회|연구원|교육청|기상청|통계청|환경부)|유튜브|네이버|카카오톡?|구글|인스타그램|패들렛|캔바|챗지피티|클로드|제미나이|노션|위키백과|넷플릭스/g],
['성적·시험',/모의고사|모의평가|학력평가|수능|석차|백분위|원점수|\d\s?등급|토익|토플|텝스|자격증/g],
['수상·실적',/수상(?:함|하|작|자|을)|입상|장학금|장학생|특허|실용신안|소논문|논문|출간|출판/g],
['가정·학교 밖',/아버지|어머니|부모님?|(?<!대)학원|과외|어학연수|해외\s?봉사|영재교육원|방과후학교/g]];
const DEF={area:0,limit:1500,ban:'',allow:'km, kg, cm',min:0,comma:3,gram:4,on:Object.keys(CHECKS),ok:[]};
let cfg={...DEF};try{cfg={...DEF,...JSON.parse(localStorage.getItem('sgb-rules')||'{}')}}catch{}
const save=()=>{try{localStorage.setItem('sgb-rules',JSON.stringify(cfg))}catch{}};
const SAMPLE=[
['예시 1','기후 위기 자료를 분석하는 활동에서 우리 지역의 열섬 현상을 주제로 정하고 AI를 활용하여 10년간의 기온 변화를 정리함. 인공지능이 제시한 예측값을 그대로 받아들이지 않고 실제 관측 자료와 비교하여 오차가 생긴 까닭을 찾음. 녹지·건물·도로의 분포를 지도에 겹쳐 보며 원인을 공간적으로 설명한 점이 돋보임. 친구들의 질문을 받아 해결 방안을 수정하고 학교 옥상 녹화 계획을 구체적으로 제안하는 모습을 보임.'],
['예시 2','해수면 상승이 섬 지역에 미치는 영향을 조사하고 피해 주민의 입장에서 해결 방안을 탐색함. 처음에는 피해 규모를 나열하는 데 그쳤으나, 자료를 다시 찾고, 지역별 차이를 비교하고, 대응 방식의 한계를 정리하며 탐구의 깊이를 더함. 실제 관측 자료와 비교하여 오차가 생긴 까닭을 찾음. 유튜브 영상의 수치가 부정확하다는 사실을 발견하고 출처를 확인하는 습관을 갖게 되었다.'],
['예시 3','음식물 쓰레기 문제를 해결하기 위해 급식 잔반량을 일주일간 기록하고 요일에 따른 차이를 분석함.  조사 결과를 바탕으로 학생들이 쉽게 참여할 수 있는 실천 활동을 설계함. 참여율(62%)이 기대보다 낮게 나타나자 안내 방식을 바꾸어 다시 운영하며 끈기 있게 문제를 해결함.']];
let S=SAMPLE.map(([n,t])=>({n,t})),cur=0,sample=true,undo=[],F=[],R=[],D=[];
const bytes=s=>{let b=0;for(const c of s)b+=c.codePointAt(0)<128?1:3;return b};
const list=s=>s.split(/[,\n]/).map(x=>x.trim()).filter(Boolean);
const lim=()=>AREAS[cfg.area][1]||+cfg.limit||1500,on=k=>cfg.on.includes(k);
const toks=t=>[...t.matchAll(/[^\s,.!?·'"‘’“”()]+/g)].map(m=>({w:m[0],s:m.index,e:m.index+m[0].length}));
const bat=c=>{const n=c.charCodeAt()-0xAC00;return n>=0&&n<11172?n%28:0};

function check(t){
 const f=[],allow=list(cfg.allow).map(x=>x.toLowerCase()),put=(k,c,title,why,hits)=>{hits=hits.filter(h=>!allow.includes(t.slice(h.s,h.e).trim().toLowerCase()));if(hits.length)f.push({k,c,title,why,hits})};
 const all=(re,to)=>[...t.matchAll(re)].map(m=>({s:m.index,e:m.index+m[0].length,to:to&&to(m[0])}));
 const urls=all(/(?:https?:\/\/|www\.)[^\s가-힣)]+|[a-z0-9-]+\.(?:com|net|org|kr|io|app)(?:\/[^\s가-힣)]*)?/gi),inU=h=>urls.some(u=>h.s<u.e&&h.e>u.s);
 if(on('url'))put('url','r','인터넷 주소','주소는 빼고 자료의 성격만 써 주세요.',urls);
 if(on('dot'))put('dot','r','가운뎃점','쉼표로 바꾸거나 풀어 써 주세요.',all(/\s*[·•ㆍ・‧∙]\s*/g,()=>', '));
 if(on('eng'))put('eng','r','영어','우리말로 바꿔 주세요.',all(/[A-Za-z](?:[A-Za-z0-9&+-]*[A-Za-z0-9])?/g,w=>KO[w.toUpperCase()]).filter(h=>!inU(h)));
 if(on('paren'))put('paren','y','괄호 속 숫자','수치는 문장 안에 풀어 쓰면 자연스러워요.',all(/[(（][^()（）]*\d[^()（）]*[)）]/g));
 if(on('space')){put('space','r','띄어쓰기','빈칸이 여러 번 들어갔거나 위치가 어긋났어요.',all(/[ \t\u00a0]{2,}|[ \t]+(?=[.,])/g,()=>' ').map(h=>/[.,]/.test(t[h.e]||'')?{...h,to:''}:h));
  put('space','r','줄바꿈','한 문단으로 이어 주세요.',all(/\s*\n\s*/g,()=>' ').map(h=>h.e>=t.length?{...h,to:''}:h))}
 const flat=[...t].length===t.length?t:t;let mask=flat;for(const u of urls)mask=mask.slice(0,u.s)+'x'.repeat(u.e-u.s)+mask.slice(u.e);
 const ends=[],badE=[],noDot=[],com=[];
 for(const m of mask.matchAll(/(?:[^.!?\n]|\.(?=\d))+[.!?]*/g)){const raw=m[0];if(!/[가-힣]/.test(raw))continue;
  const body=raw.replace(/[.!?\s'"’”)]+$/,''),w=body.match(/\S+$/)[0],e=m.index+body.length,h={s:e-w.length,e};
  if(bat(body.at(-1))!==16)badE.push(h);else if(!/[.!?]/.test(raw))noDot.push({...h,to:w+'.'});
  ends.push({...h,w});
  const cs=[...raw.matchAll(/,/g)];if(cs.length>=cfg.comma)com.push(...cs.map(c=>({s:m.index+c.index,e:m.index+c.index+1,g:m.index,label:`쉼표 ${cs.length}개: ${raw.trim().slice(0,16)}…`})))}
 if(on('end')){put('end','r','문장 끝맺음','~함, ~임, ~음처럼 명사형으로 끝나지 않았어요.',badE);put('end','r','마침표 빠짐','문장 끝에 마침표를 넣어 주세요.',noDot)}
 if(on('comma'))put('comma','y','쉼표 많은 문장','문장을 나누거나 이어 써 보세요.',com);
 if(on('word')){for(const[n,re]of WORDS)put('word','y',n,'기재할 수 있는 내용인지 확인해 주세요.',all(re));
 }
 const ban=list(cfg.ban);if(ban.length)put('ban','r','쓰지 않을 말','내 규칙에 넣은 말이에요.',all(new RegExp(ban.sort((a,b)=>b.length-a.length).map(x=>x.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|'),'gi')));
 if(on('rep')){const by=new Map,ad=(k,h)=>by.set(k,[...(by.get(k)||[]),h]),es=new Set(ends.map(x=>x.s));
  for(const x of ends)ad('끝 '+x.w,x);
  for(const x of toks(t)){if(es.has(x.s))continue;const w=x.w.replace(/(?:으로|에서|에게|까지|부터|하여|하고|하며|하는|이나|[을를이가은는의에로와과도])$/,'');if(/^[가-힣]{2,}$/.test(w)&&!/^(?:통해|대한|위해|대해|있는|다양)/.test(w))ad(w,{s:x.s,e:x.s+w.length})}
  const h=[];for(const[k,v]of by)if(v.length>=(k.startsWith('끝 ')?3:4))v.forEach(x=>h.push({s:x.s,e:x.e,g:k,label:k.startsWith('끝 ')?`문장 끝 '${k.slice(2)}' ${v.length}번`:`'${k}' ${v.length}번`}));
  put('rep','y','반복되는 말','다른 표현으로 바꿀 수 있는지 살펴보세요.',h)}
 return f}

function overlap(){D=[];R=S.map(()=>[]);if(!on('dup')||S.length<2)return;
 const n=Math.max(2,+cfg.gram||4),T=S.map(s=>toks(s.t)),G=new Map;
 const key=(a,i)=>a.slice(i,i+n).map(x=>x.w).join(' ');
 T.forEach((a,i)=>{for(let j=0;j+n<=a.length;j++){const k=key(a,j);G.has(k)||G.set(k,new Set);G.get(k).add(i)}});
 const P=new Map;
 T.forEach((a,i)=>{let j=0;while(j+n<=a.length){const g=G.get(key(a,j));if(g.size<2){j++;continue}
  const sig=[...g].join();let z=j;while(z+1+n<=a.length&&[...G.get(key(a,z+1))].join()===sig)z++;
  const run=a.slice(j,z+n),ph=run.map(x=>x.w).join(' ');
  if(!cfg.ok.includes(ph)){R[i].push({s:run[0].s,e:run.at(-1).e,label:ph,who:[...g].filter(x=>x!==i)});P.set(ph,g)}j=z+1}});
 D=[...P].map(([p,g])=>({p,g:[...g]})).sort((a,b)=>b.g.length-a.g.length||b.p.length-a.p.length)}

function scan(){overlap();F=S.map((s,i)=>{const f=check(s.t);if(R[i].length)f.push({k:'dup',c:'b',title:'다른 학생과 겹침',why:'',hits:R[i].map(h=>({...h,label:`${h.label} (${h.who.map(x=>S[x].n).join(', ')})`}))});return f})}
const cnt=f=>f.reduce((a,x)=>a+new Set(x.hits.map(h=>h.g??h.s)).size,0);
function cut(t,L){let b=0,i=0;for(const c of t){b+=c.codePointAt(0)<128?1:3;if(b>L)return i;i+=c.length}return t.length}

function draw(){scan();const L=lim(),s=S[cur],f=F[cur],B=bytes(s.t),ov=B>L,mn=+cfg.min||0;
 $('tiles').innerHTML=S.map((x,i)=>{const b=bytes(x.t),c=cnt(F[i]);return`<button data-i="${i}" aria-pressed="${i===cur}" class="${b>L?'ov':''}"><b>${esc(x.n)}</b><i><i style="width:${Math.min(100,b/L*100)}%"></i></i><span>${b>L?`${(b-L).toLocaleString()} 초과`:!x.t?'빈 글':c?`표시 ${c}곳`:mn&&b<mn?'분량 부족':'이상 없음'}</span></button>`}).join('');
 $('num').textContent=B.toLocaleString();$('num').className=ov?'ov':'';$('den').textContent=`/ ${L.toLocaleString()}바이트`;
 $('bar').className='bar'+(ov?' ov':'');$('bar').innerHTML=`<i style="width:${Math.min(100,B/L*100)}%"></i>`+(mn&&mn<L?`<u style="left:${mn/L*100}%"></u>`:'');
 $('count').textContent=`공백 포함 ${[...s.t].length.toLocaleString()}자, `+(ov?`${(B-L).toLocaleString()}바이트 넘쳤어요. 넘친 부분에 취소선을 그었어요.`:mn&&B<mn?`최소 분량까지 ${(mn-B).toLocaleString()}바이트 부족해요.`:`한글 약 ${Math.floor((L-B)/3).toLocaleString()}자 더 쓸 수 있어요.`);
 const t=s.t,C=Array(t.length).fill(''),rank={'':0,b:1,y:2,r:3};for(const x of f)for(const h of x.hits)for(let i=h.s;i<h.e;i++)if(rank[x.c]>rank[C[i]])C[i]=x.c;
 const k=cut(t,L);let h='';for(let i=0;i<t.length;){let j=i;const c=C[i]+(i>=k?' o':'');while(j<t.length&&C[j]+(j>=k?' o':'')===c)j++;h+=c?`<mark class="${c}" data-s="${i}" data-e="${j}">${esc(t.slice(i,j))}</mark>`:esc(t.slice(i,j));i=j}
 $('back').innerHTML=h+'\n';
 const n=cnt(f);$('fh').textContent=!t?'글을 넣어 주세요':n?`살펴볼 곳 ${n}곳`:ov?'분량만 줄이면 돼요':'걸리는 표현이 없어요';
 $('finds').innerHTML=f.map((x,a)=>{const seen=new Set,hs=x.hits.map((v,b)=>({v,b})).filter(({v})=>{const q=v.g??v.s;return!seen.has(q)&&seen.add(q)}),fx=x.hits.filter(v=>v.to!=null).length;
  return`<li><b><em class="${x.c}">${esc(x.title)}</em>${hs.length}곳</b>${x.why?`<div class="m">${esc(x.why)}</div>`:''}<div class="hits">${hs.map(({v,b})=>{const w=t.slice(v.s,v.e).trim();return`<button data-a="${a}" data-b="${b}">${esc(v.label||(x.title==='띄어쓰기'||x.title==='줄바꿈'||x.k==='dot'?'…'+t.slice(Math.max(0,v.s-5),v.e+5).replace(/\n/g,'↵')+'…':v.to&&x.k==='eng'?w+' → '+v.to:w))}</button>`}).join('')}${fx?`<button class="fix" data-fix="${a}">${fx}곳 고치기</button>`:''}</div></li>`}).join('');
 $('dh').textContent=S.length<2?'학생을 두 명 이상 넣으면 겹치는 표현을 찾아요':D.length?`학생끼리 겹치는 표현 ${D.length}개`:'학생끼리 겹치는 표현이 없어요';
 $('dups').innerHTML=D.map((d,i)=>`<div><q>${esc(d.p)}</q><div class="hits">${d.g.map(g=>`<button data-go="${g}" data-d="${i}">${esc(S[g].n)}</button>`).join('')}<button class="fix" data-ok="${i}">괜찮음</button></div></div>`).join('');
 $('sample').hidden=!sample;$('undo').disabled=!undo.length;$('del').disabled=S.length<2&&!t}
function show(i){cur=Math.max(0,Math.min(i,S.length-1));$('text').value=S[cur].t;$('name').value=S[cur].n;$('msg').textContent='';draw()}
function jump(s,e){const x=$('text');x.focus({preventScroll:true});x.setSelectionRange(s,e);const m=[...document.querySelectorAll('#back mark')].find(m=>+m.dataset.s<=s&&+m.dataset.e>s);(m||x).scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'auto':'smooth'})}
function josa(rest,w){const j=bat(w.at(-1)),P=[['을','를'],['이','가'],['은','는'],['과','와']],m=rest.match(/^(으로|로|[을를이가은는과와])(?![가-힣])/);if(!m)return rest;const q=m[1];let r=q;
 if(q==='로'||q==='으로')r=j&&j!==8?'으로':'로';else{const p=P.find(p=>p.includes(q));r=j?p[0]:p[1]}return r+rest.slice(q.length)}
function fix(a){const x=F[cur][a],s=S[cur];undo.push({i:cur,t:s.t});let t=s.t;for(const h of x.hits.filter(h=>h.to!=null).sort((p,q)=>q.s-p.s)){let rest=t.slice(h.e);if(x.k==='eng')rest=josa(rest,h.to);t=t.slice(0,h.s)+h.to+rest}s.t=t;show(cur)}
async function copy(v,m){try{await navigator.clipboard.writeText(v);$('msg').textContent=m}catch{$('text').focus();$('text').select();$('msg').textContent='복사가 막혔어요. 선택된 글을 Ctrl+C로 복사해 주세요.'}}

function parse(raw){raw=raw.replace(/\r\n?/g,'\n').trim();if(!raw)return[];
 if(raw.includes('\t')){const rows=[];let r=[],c='',q=false;for(let i=0;i<raw.length;i++){const x=raw[i];if(q){if(x==='"'){if(raw[i+1]==='"'){c+='"';i++}else q=false}else c+=x}else if(x==='"'&&!c)q=true;else if(x==='\t'){r.push(c);c=''}else if(x==='\n'){r.push(c);rows.push(r);r=[];c=''}else c+=x}r.push(c);rows.push(r);
  const w=Math.max(...rows.map(x=>x.length)),len=[...Array(w)].map((_,k)=>rows.reduce((a,x)=>a+(x[k]||'').length,0)),k=len.indexOf(Math.max(...len));
  return rows.map((x,i)=>({n:x.slice(0,k).map(y=>y.trim()).filter(y=>y&&y.length<16).slice(0,2).join(' ')||`${i+1}번`,t:(x[k]||'').trim(),h:x})).filter((x,i)=>x.t&&!(i===0&&x.t.length<20&&!/[.]$/.test(x.t))).map(({n,t})=>({n:n.slice(0,20),t}))}
 return raw.split(/\n\s*\n/).map((b,i)=>{const l=b.trim().split('\n');return l.length>1&&l[0].length<=15&&!/\.$/.test(l[0])?{n:l[0].trim(),t:l.slice(1).join('\n').trim()}:{n:`${i+1}번`,t:b.trim()}})}

$('area').innerHTML=AREAS.map(([n,b],i)=>`<option value="${i}">${n}${b?` (${b/3}자)`:''}</option>`).join('');
$('cks').innerHTML=Object.entries(CHECKS).map(([k,n])=>`<label><input type="checkbox" id="ck-${k}" data-k="${k}">${n}</label>`).join('');
function sync(){for(const k of['area','limit','ban','allow','min','comma','gram'])$(k).value=cfg[k];document.querySelectorAll('[data-k]').forEach(e=>e.checked=on(e.dataset.k));$('limL').hidden=!!AREAS[cfg.area][1]}
for(const k of['area','limit','ban','allow','min','comma','gram'])$(k).addEventListener('input',e=>{const v=e.target.value;if(k==='ban'||k==='allow')cfg[k]=v;else cfg[k]=k==='min'||k==='area'?+v||0:+v||DEF[k];$('limL').hidden=!!AREAS[cfg.area][1];save();draw()});
$('cks').addEventListener('change',e=>{const k=e.target.dataset.k;cfg.on=e.target.checked?[...cfg.on,k]:cfg.on.filter(x=>x!==k);save();draw()});
$('text').addEventListener('input',e=>{S[cur].t=e.target.value;draw()});
$('name').addEventListener('input',e=>{S[cur].n=e.target.value||'이름 없음';draw()});
$('tiles').addEventListener('click',e=>{const b=e.target.closest('[data-i]');if(b){const i=+b.dataset.i;show(i);$('tiles').querySelector(`[data-i="${i}"]`).focus()}});
$('finds').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.fix)return fix(+b.dataset.fix);const h=F[cur][b.dataset.a].hits[b.dataset.b];jump(h.s,h.e)});
$('dups').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.ok){cfg.ok.push(D[b.dataset.ok].p);save();return draw()}const p=D[b.dataset.d].p;show(+b.dataset.go);const h=R[cur].find(x=>x.label===p);if(h)jump(h.s,h.e)});
$('openP').onclick=()=>{$('paste').hidden=false;$('bulk').focus()};$('noP').onclick=()=>$('paste').hidden=true;
$('doP').onclick=()=>{const a=parse($('bulk').value);if(!a.length)return $('pMsg').textContent='붙여넣은 글이 없어요.';S=sample||S.every(x=>!x.t)?a:[...S,...a];const at=S.length-a.length;sample=false;undo=[];$('bulk').value='';$('pMsg').textContent='';$('paste').hidden=true;show(at);$('msg').textContent=`${a.length}명을 넣었어요.`};
$('add').onclick=()=>{if(sample){S=[];sample=false;undo=[]}S.push({n:`${S.length+1}번`,t:''});show(S.length-1);$('text').focus()};
let arm=0;$('clear').onclick=()=>{const b=$('clear');if(!sample&&!arm){arm=setTimeout(()=>{arm=0;b.textContent='모두 비우기'},4000);b.textContent='한 번 더 누르면 비워요';return}clearTimeout(arm);arm=0;b.textContent='모두 비우기';sample=false;undo=[];S=[{n:'1번',t:''}];show(0)};
$('del').onclick=()=>{S.splice(cur,1);undo=[];if(!S.length)S=[{n:'1번',t:''}];show(cur)};
$('undo').onclick=()=>{const u=undo.pop();S[u.i].t=u.t;show(u.i)};
$('copy').onclick=()=>copy(S[cur].t,'복사했어요.');
$('copyAll').onclick=()=>copy(S.map(x=>x.n.replace(/[\t\n]/g,' ')+'\t'+x.t.replace(/\s*[\n\t]\s*/g,' ')).join('\n'),'전체를 복사했어요. 엑셀에 붙여넣으면 두 열로 들어가요.');
const h=window.claude?.hot,start=d=>{if(d?.S?.length){S=d.S;sample=d.sample;cur=d.cur|0}sync();show(cur)};
h?.snapshot?.(()=>({S,sample,cur}));h?.ready?h.ready(start):start(h?.data);
}
