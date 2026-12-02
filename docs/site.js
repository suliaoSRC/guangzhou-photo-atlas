'use strict';

const main = document.getElementById('main');
const box = document.getElementById('lightbox');
const initialFilters = {q:'', district:'', tag:'', light:'', coverage:'', transport:'', edition:'', sort:'', page:1};
const state = {...initialFilters, view:'grid'};
const pageSize = 24;
const places = new Map();
const routes = new Map();
let atlas, sortedPlaces, districtOptions, tagOptions, lightOptions;
let activePhotos = [];
let openPhotoIndex = 0;
let photoTouchX;
let stopObserver;
let toastTimer;
const display = value => Array.isArray(value) ? value.filter(Boolean).join('、') : String(value ?? '').trim();
const esc = value => display(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const attr = esc;
const tags = value => [...new Set((Array.isArray(value) ? value : display(value).split(/[、，,｜|；;]/)).map(display).filter(Boolean))];
const external = value => {
  try {const u = new URL(display(value)); return ['http:','https:'].includes(u.protocol) ? u.href : '';} catch {return '';}
};
const asset = value => {
  if (!value) return '';
  try {const u = new URL(display(value),location.href); return ['http:','https:'].includes(u.protocol) ? u.href : '';} catch {return '';}
};
const extLink = (url, label, extra='') => external(url) ? '<a href="'+attr(external(url))+'" target="_blank" rel="noopener noreferrer" '+extra+'>'+esc(label)+'</a>' : '';
const itemUrl = (type,id) => '?'+type+'='+encodeURIComponent(id);
const anchor = (type,id,label,extra='') => '<a href="'+attr(itemUrl(type,id))+'" data-item="'+type+'" data-id="'+attr(id)+'" '+extra+'>'+esc(label)+'</a>';
const placeImage = p => p?.photo?.src ? p.photo : (p?.shots || []).find(s=>s.photo?.src)?.photo;
const shotCount = p => (p.shots || []).length;
const hasAngleUpdate = p => p.shots.some(s=>s.angleAdded || s.angleReviewed);
const platformFilters = {xiaohongshu:'有小红书原帖', douyin:'有抖音原帖'};
const lessonTopics = [
  {id:'composition',name:'构图',intro:'先用手机 1× 建立基准。每次只改变站位、机身高度或画幅中的一项，比较主体周围的留白与遮挡。'},
  {id:'light',name:'光线',intro:'尽量保持同一构图，比较受光面、阴影和高光。手机可长按锁定曝光，再用亮度滑杆做一组对照。'},
  {id:'motion',name:'运动',intro:'先开连拍，寻找动作最清楚的一帧。有快门控制时，再拍一张保留动感的版本，检查画面有没有清楚的参照物。'},
  {id:'story',name:'故事',intro:'用一张远景交代地点，一张中景拍人与环境的关系，一张近景留下细节。重排顺序，看看哪一组更容易读懂。'}
];
function socialPlatforms(p) {
  const values=[p.referenceUrl,...(p.sources || []).map(s=>s.url),...(p.shots || []).map(s=>s.referenceUrl)];
  return new Set(values.map(value=>{
    const url = external(value);
    if (!url) return '';
    const {hostname, pathname, searchParams} = new URL(url);
    if (/(^|\.)douyin\.com$/.test(hostname) &&
        (/^\/(?:m\/)?(?:video|note)\/\d+\/?$/.test(pathname) || /^\d+$/.test(searchParams.get('modal_id') || ''))) return 'douyin';
    if (/(^|\.)(xiaohongshu|rednote)\.com$/.test(hostname) &&
        /^\/(?:explore|discovery\/item)\/[a-f0-9]{24}\/?$/i.test(pathname)) return 'xiaohongshu';
    return '';
  }).filter(Boolean));
}
const detailRow = (label, value) => display(value) ? '<div><dt>'+esc(label)+'</dt><dd>'+esc(value)+'</dd></div>' : '';
const lens = '<i aria-hidden="true"></i>';
const missingImage = '<div class="no-image">'+lens+'<span>站内暂无实拍图</span></div>';
const lightGroups = [
  ['清晨',/晨|日出|朝霞|破晓|早上/], ['白天',/白天|日间|上午|中午|午后|下午|日照|晴天|白昼/],
  ['日落',/晚霞|日落|傍晚|黄昏|夕阳|金色时刻/], ['蓝调与夜景',/入夜|夜|灯光|亮灯|蓝调/],
  ['阴雨天',/阴天|阴雨|雨后|雨天|雾天/], ['室内',/室内|展厅|馆内/]
];
function getLights(p) {
  const value = [p.light,...(p.shots || []).map(s=>s.light)].map(display).join(' ');
  return lightGroups.filter(([,pattern])=>pattern.test(value)).map(([name])=>name);
}
function unique(values) {return [...new Set(values.filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-Hans-CN'));}
function opt(values, title, selected) {
  return '<option value="">'+esc(title)+'</option>'+values.map(v=>'<option value="'+attr(v)+'"'+(selected===v?' selected':'')+'>'+esc(v)+'</option>').join('');
}
function credit(photo, cls='credit') {
  const author = photo.author ? '摄影 · '+esc(photo.author) : '';
  const license = extLink(photo.licenseUrl,photo.license || '图片许可') || esc(photo.license);
  const source = extLink(photo.page,'照片原页');
  return '<figcaption class="'+cls+'">'+(photo.caption ? '<span>'+esc(photo.caption)+'</span>' : '')+
    [author,license,source,esc(photo.changes)].filter(Boolean).join('　·　')+'</figcaption>';
}
function thumbCredit(photo) {
  if (!photo) return '';
  const details=[esc(photo.author),extLink(photo.licenseUrl,photo.license || '许可') || esc(photo.license),extLink(photo.page,'照片原页'),esc(photo.changes)].filter(Boolean).join(' · ');
  return details?'<details class="thumb-credit"><summary>图片署名</summary><p>'+details+'</p></details>':'';
}
function photoFigure(photo, alt) {
  const id = activePhotos.push({photo,alt})-1;
  const dimensions = photo.width && photo.height ? ' width="'+attr(photo.width)+'" height="'+attr(photo.height)+'"' : '';
  return '<figure><button class="photo-button" type="button" data-photo="'+id+'" aria-label="放大'+attr(alt)+'的参考图"><img src="'+attr(asset(photo.src))+
    '" alt="'+attr(photo.caption || alt)+'"'+dimensions+' loading="lazy"><span class="zoom">放大</span></button>'+credit(photo)+'</figure>';
}
function fallback(shotOrPlace, isShot) {
  const links = [];
  if (shotOrPlace.photoPage) links.push(extLink(shotOrPlace.photoPage,'打开原图出处'));
  if (shotOrPlace.referenceUrl && shotOrPlace.referenceUrl !== shotOrPlace.photoPage) links.push(extLink(shotOrPlace.referenceUrl,shotOrPlace.referenceLabel || '查看原始参考'));
  return '<div class="fallback"><p>'+ (links.some(Boolean)?'站内暂无可展示的实拍图。':'本条暂缺可核对的参考图。')+'</p>'+
    (links.some(Boolean)?'<p>'+links.filter(Boolean).join('　·　')+'</p>':'')+
    (isShot && shotOrPlace.subject ? '<p>可拍画面 · '+esc(shotOrPlace.subject)+'</p>' : '')+'</div>';
}
function hero() {
  const source = extLink('https://commons.wikimedia.org/wiki/File:Pearl_River_Guangzhou.jpg','Azwari Nugraha')+
    ' · '+extLink('https://creativecommons.org/licenses/by/2.0/','CC BY 2.0')+' · 缩放与裁切';
  return '<section class="hero" aria-labelledby="hero-title"><div class="hero-inner">'+
    '<figure class="hero-film"><img class="hero-image" src="./media/pearl-river-night-960.webp" '+
    'srcset="./media/pearl-river-night-560.webp 560w, ./media/pearl-river-night-960.webp 960w, ./media/pearl-river-night-1600.webp 1600w" '+
    'sizes="(max-width: 650px) 100vw, (max-width: 1500px) 72vw, 1130px" '+
    'width="960" height="638" alt="夜色中的珠江、广州塔和沿江天际线" fetchpriority="high">'+
    '<figcaption class="hero-credit"><strong>珠江夜景</strong><span>'+source+'</span></figcaption></figure>'+
    '<div class="hero-copy"><h1 id="hero-title"><span>广州</span><span>摄影图鉴</span></h1>'+
    '<p>查实拍、找机位，规划广州摄影路线。</p><div class="hero-actions">'+
    '<a class="button primary" href="#explore">探索拍摄机位</a><a class="button ghost" href="?view=learn" data-nav="learn">选一个机位练习</a></div>'+
    '</div></div></section>';
}
function stats() {
  const c=atlas.counts || {};
  const items=[[c.places ?? places.size,'摄影地点'],[c.shots ?? atlas.places.reduce((n,p)=>n+shotCount(p),0),'拍摄机位'],[routes.size,'串游路线']];
  const format=new Intl.NumberFormat('zh-CN');
  return '<div class="stats"><dl class="stats-inner">'+items.map(([n,label])=>'<div class="stat"><dt>'+esc(label)+'</dt><dd>'+esc(format.format(n))+'</dd></div>').join('')+'</dl></div>';
}
function cardVisual(p, cls='card-visual') {
  const photo=placeImage(p);
  return '<a class="'+cls+'" aria-label="查看'+attr(p.name)+'攻略" href="'+attr(itemUrl('place',p.id))+'" data-item="place" data-id="'+attr(p.id)+'">'+
    (photo?'<img loading="lazy" decoding="async" src="'+attr(asset(photo.src))+'" alt="'+attr(photo.caption || p.name)+'">':missingImage)+'</a>';
}
function card(p) {
  const meta=[p.district,tags(p.tag)[0]].filter(Boolean).map(v=>'<span>'+esc(v)+'</span>').join('');
  return '<article class="card">'+cardVisual(p)+'<div class="card-body"><div class="card-meta">'+meta+'</div><h3>'+
    anchor('place',p.id,p.name)+'</h3><p class="card-desc">'+esc(p.shots?.[0]?.subject || p.style || p.address)+'</p>'+
    '<p class="coverage">'+[shotCount(p)?shotCount(p)+' 个机位':'',p.quality].filter(Boolean).map(esc).join(' · ')+'</p>'+thumbCredit(placeImage(p))+'</div></article>';
}
function table(list) {
  return '<div class="table-wrap" tabindex="0" aria-label="可横向滚动的地点表格"><table class="atlas-table"><thead><tr><th scope="col">参考图</th><th scope="col">地点</th><th scope="col">区域</th><th scope="col">拍摄题材</th><th scope="col">站位与画面</th><th scope="col">交通</th></tr></thead><tbody>'+
    list.map(p=>'<tr><td>'+cardVisual(p,'table-img')+thumbCredit(placeImage(p))+'</td><td>'+anchor('place',p.id,p.name,'class="table-name"')+'<span class="table-note">'+esc(p.quality)+'</span></td><td>'+esc(p.district)+'</td><td>'+esc(p.tag)+'</td><td>'+esc(p.shots?.[0]?.name || p.style || '见攻略')+'</td><td>'+esc(p.transit || '见原始资料')+'</td></tr>').join('')+'</tbody></table></div>';
}
function filtered() {
  const words=state.q.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const list=sortedPlaces.filter(p=>(!state.district || p.district===state.district) && (!state.tag || tags(p.tag).includes(state.tag)) &&
    (!state.light || p._lights.includes(state.light)) && words.every(w=>p._search.includes(w)) &&
    (state.coverage!=='详查' || p.quality==='详查') && (state.coverage!=='有实拍' || placeImage(p)) &&
    (state.coverage!=='有抖音或小红书原作' || p._socialPlatforms.size) &&
    (state.coverage!==platformFilters.xiaohongshu || p._socialPlatforms.has('xiaohongshu')) &&
    (state.coverage!==platformFilters.douyin || p._socialPlatforms.has('douyin')) &&
    (state.coverage!=='本轮机位更新' || hasAngleUpdate(p)) &&
    (state.coverage!=='有摄影练习' || p.shots.some(s=>s.lesson)) &&
    (!state.edition || (state.edition==='教学新增' ? p.newWorkshop :
      state.edition==='附件补录' ? p.importBatch : p.edition && !p.importBatch && !p.newWorkshop)) &&
    (state.transport!=='已查地铁或电车' || /地铁|有轨电车|APM/.test(p.transit)));
  if (state.sort==='名称') list.sort((a,b)=>a.name.localeCompare(b.name,'zh-Hans-CN'));
  if (state.sort==='区域') list.sort((a,b)=>a.district.localeCompare(b.district,'zh-Hans-CN') || a.name.localeCompare(b.name,'zh-Hans-CN'));
  if (state.sort==='机位最多') list.sort((a,b)=>shotCount(b)-shotCount(a));
  return list;
}
function paintResults() {
  const target=document.getElementById('results');
  if (!target) return;
  const list=filtered(), pages=Math.max(1,Math.ceil(list.length/pageSize));
  state.page=Math.max(1,Math.min(state.page,pages));
  const current=list.slice((state.page-1)*pageSize,state.page*pageSize);
  document.getElementById('result-count').innerHTML='找到 <strong>'+list.length+'</strong> 个地点';
  document.querySelectorAll('[data-layout]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.layout===state.view)));
  target.innerHTML=list.length?(state.view==='table'?table(current):'<div class="grid">'+current.map(card).join('')+'</div>'):'<div class="empty"><p>没有找到符合条件的地点。</p><button class="button" data-reset>清除筛选</button></div>';
  document.getElementById('paging').innerHTML=pages>1?'<button type="button" data-page="-1" '+(state.page===1?'disabled':'')+'>上一页</button><span>'+state.page+' / '+pages+'</span><button type="button" data-page="1" '+(state.page===pages?'disabled':'')+'>下一页</button>':'';
}
function routeCard(r) {
  const stops=r.stops || [], p=stops.map(s=>places.get(String(s.placeId))).find(p=>placeImage(p));
  return '<article class="route-card">'+(p?'<a href="'+attr(itemUrl('route',r.id))+'" data-item="route" data-id="'+attr(r.id)+'" aria-label="查看'+attr(r.title)+'"><img class="route-thumb route-cover" loading="lazy" src="'+attr(asset(placeImage(p).src))+'" alt="'+attr(placeImage(p).caption || p.name)+'"></a>':'')+
    '<div class="card-meta"><span>'+stops.length+' 站</span>'+(r.duration?'<span>'+esc(r.duration)+'</span>':'')+'</div><h3>'+anchor('route',r.id,r.title)+'</h3><p>'+esc(r.summary)+'</p>'+thumbCredit(placeImage(p))+'</article>';
}
function home() {
  const counts=atlas.counts || {};
  const latestBatch=counts.importedPlaces?'附件补录':'本次新增';
  const batchOptions=[...(counts.workshopPlaces?['教学新增']:[]),...(counts.importedPlaces?['附件补录','此前新增']:['本次新增'])];
  const latestPlaces=counts.importedPlaces || counts.expansionPlaces;
  const latestShots=counts.importedPlaces ? counts.importedShots : counts.expansionShots;
  main.innerHTML=hero()+stats()+'<section class="content" id="explore"><div class="section-top"><div><span class="overline">Location index</span><h2>地点与机位</h2></div>'+
    '<a class="quiet-link" href="./guangzhou-photo-atlas.xlsx" download>下载 Excel</a></div><div class="filter-bar">'+
    '<label class="search-wrap"><span class="sr">搜索地点、机位或交通</span><input id="search" type="search" placeholder="搜索地点、机位或交通" value="'+attr(state.q)+'" autocomplete="off"></label>'+
    '<label class="select-wrap"><span class="sr">按区域筛选</span><select data-filter="district">'+opt(districtOptions,'全部区域',state.district)+'</select></label>'+
    '<label class="select-wrap"><span class="sr">按题材筛选</span><select data-filter="tag">'+opt(tagOptions,'全部题材',state.tag)+'</select></label>'+
    '<label class="select-wrap"><span class="sr">按光线筛选</span><select data-filter="light">'+opt(lightOptions,'全部光线',state.light)+'</select></label></div>'+
    '<div class="secondary-filters">'+
    (latestPlaces?'<label class="select-wrap"><span class="sr">收录批次</span><select data-filter="edition">'+opt(batchOptions,'全部批次',state.edition)+'</select></label>':'')+
    '<label class="select-wrap"><span class="sr">参考资料</span><select data-filter="coverage">'+opt([...(counts.lessonCount?['有摄影练习']:[]),...Object.values(platformFilters),'有抖音或小红书原作','有实拍','详查',...(counts.anglePlaces?['本轮机位更新']:[])],'全部资料',state.coverage)+'</select></label>'+
    '<label class="select-wrap"><span class="sr">交通条件</span><select data-filter="transport">'+opt(['已查地铁或电车'],'全部交通',state.transport)+'</select></label>'+
    '<label class="select-wrap"><span class="sr">排序</span><select data-filter="sort">'+opt(['机位最多','名称','区域'],'默认排序',state.sort)+'</select></label></div>'+
    '<p class="coverage-note">'+(counts.lessonCount?'<a class="quiet-link" href="?view=learn" data-nav="learn">'+esc(counts.lessonCount)+' 项摄影练习</a>。':'')+
    (latestPlaces?'<button class="edition-link" type="button" data-expansion="'+attr(latestBatch)+'" aria-pressed="'+String(state.edition===latestBatch)+'">查看'+esc(latestBatch)+' '+esc(latestPlaces)+' 处</button>，共 '+esc(latestShots)+' 个机位。':'')+
    (counts.anglePlaces?'<a class="quiet-link" href="?review=angles#explore">本轮机位更新</a> · '+esc(counts.angleAdded)+' 个新站位、'+esc(counts.angleReviewedWithMedia)+' 个原机位补上参考。':'')+
    (counts.attachmentShots?'此前为原有地点补充 '+esc(counts.attachmentShots)+' 个机位。':'')+esc(counts.detailed||0)+' 处有详细机位资料，'+esc(counts.photos||0)+' 处可在站内看实拍。机位中 '+esc(counts.shotPhotos||0)+' 个可站内看图、'+esc(counts.originals||0)+' 个提供原始参考、'+esc(counts.missing||0)+' 个暂缺可核对实拍。</p>'+
    '<div class="result-bar" id="result-bar"><p id="result-count" aria-live="polite"></p><div class="segmented" role="group" aria-label="浏览方式"><button type="button" data-layout="grid">图册</button><button type="button" data-layout="table">表格</button></div></div>'+
    '<div id="results"></div><div class="paging" id="paging"></div></section>'+
    (atlas.routes.length?'<section class="routes-preview"><div class="content"><div class="section-top"><div><span class="overline">Photo walks</span><h2>串游路线</h2></div><a class="quiet-link" href="?view=routes" data-nav="routes">查看全部</a></div><div class="route-grid">'+atlas.routes.slice(0,3).map(routeCard).join('')+'</div></div></section>':'');
  paintResults();
}
function sources(list) {
  const links=(list || []).filter(s=>external(s.url));
  return links.length?'<section class="subsection"><h2 class="section-caption">检索来源</h2><div class="source-links">'+links.map(s=>extLink(s.url,s.label || new URL(s.url).hostname)).join('')+'</div></section>':'';
}
function shareButton() {return '<button class="button" type="button" data-share>复制本页链接</button>';}
function photoSource(s) {
  return s.referenceUrl && s.referenceUrl!==s.photo?.page ? extLink(s.referenceUrl,s.referenceLabel || '原始机位参考','class="quiet-link"') : '';
}
function lessonBox(lesson) {
  if (!lesson) return '';
  return '<section class="shot-lesson" aria-label="现场练习"><h4>现场练习 · '+esc(lesson.topic)+'</h4>'+
    '<dl>'+detailRow('拍一组对照',lesson.exercise)+detailRow('拍完自检',lesson.check)+'</dl></section>';
}
function shot(s, i) {
  const rows=detailRow('人站在哪里',s.stand)+detailRow('画面里有什么',s.subject)+detailRow('如何构图',s.frame)+detailRow('推荐光线',s.light)+detailRow('限定展期',s.season)+detailRow('参考图说明',s.evidence);
  const navLabels={coordinate:'在地图上打开坐标',landmark:'查看附近地标',place:'导航到这个地点'};
  const evidenceType=[s.angleAdded?'本轮新增站位':s.angleReviewed?'本轮复核':'',s.evidenceLevel || s.referenceType].filter(Boolean).join(' · ');
  const reading=s.referenceArticle || s.basisUrl;
  return '<article class="shot" id="shot-'+(i+1)+'" tabindex="-1"><div class="shot-heading"><h3>'+esc(s.name || '机位 '+(i+1))+'</h3>'+(evidenceType?'<p class="shot-evidence">'+esc(evidenceType)+'</p>':'')+'</div>'+
    (s.photo?.src?photoFigure(s.photo,s.name || '机位参考'):fallback(s,true))+
    '<div class="shot-copy"><dl>'+rows+'</dl>'+lessonBox(s.lesson)+extLink(s.nav,navLabels[s.navPrecision] || '查看地图定位','class="quiet-link"')+
    (s.photo?.src?photoSource(s):'')+(reading && reading!==s.referenceUrl ?extLink(reading,s.basisLabel || '阅读原文','class="quiet-link"'):'')+'</div></article>';
}
function guide(p) {
  const sections=[['这里适合怎么拍',p.intro],['从哪儿进',p.access],['到了怎么走',p.visit],['现场实用信息',p.practical]].filter(([,value])=>display(value));
  if (!sections.length) return '';
  return '<section class="subsection visit-guide" aria-labelledby="visit-guide"><h2 id="visit-guide" class="section-caption">游览与拍摄攻略</h2><div class="guide-sections">'+
    sections.map(([label,value])=>'<div><h3>'+esc(label)+'</h3>'+display(value).split(/\n+/).map(paragraph=>'<p>'+esc(paragraph)+'</p>').join('')+'</div>').join('')+'</div></section>';
}
function shotIndex(shots) {
  if (shots.length<5) return '';
  return '<nav class="shot-index" aria-label="机位目录" id="shot-index"><ol>'+
    shots.map((s,i)=>'<li><a href="#shot-'+(i+1)+'">'+esc(s.name)+'</a></li>').join('')+'</ol></nav>';
}
function crumb(type,label) {
  const route=type==='routes';
  return '<div class="crumb"><a href="./" data-home>首页</a><span>/</span><a href="'+(route?'?view=routes':'./#explore')+'" data-nav="'+(route?'routes':'explore')+'">'+(route?'串游路线':'地点与机位')+'</a>'+(label?'<span>/</span><span>'+esc(label)+'</span>':'')+'</div>';
}
function placeDetail(p) {
  const photo=placeImage(p), nav=typeof p.nav==='object' ? p.nav?.url : p.nav;
  const alternate=places.get(p.angleAliasId);
  const emptyShots=alternate
    ? '<p class="fallback">可查同址收录的 '+shotCount(alternate)+' 个机位 · <a href="'+attr(itemUrl('place',alternate.id))+'#camera-positions">'+esc(alternate.name)+'</a></p>'
    : '<p class="fallback">可在下方查阅地点原始资料。</p>';
  const related=atlas.routes.filter(r=>(r.stops || []).some(s=>String(s.placeId)===String(p.id)));
  const rows=detailRow('具体位置',p.address)+detailRow('如何到达',p.transit)+detailRow('游览顺序',p.walk)+detailRow('适合风格',p.style)+detailRow('推荐光线',p.light);
  main.innerHTML='<div class="content">'+crumb('place',p.name)+'<header class="page-intro"><div class="overline">'+esc([p.district,p.tag].filter(Boolean).map(display).join(' / '))+'</div>'+
    '<h1 class="page-title">'+esc(p.name)+'</h1><div class="actions">'+extLink(nav,'打开地图导航','class="button dark-button"')+shareButton()+(shotCount(p)?'<a class="button" href="#camera-positions">查看 '+shotCount(p)+' 个机位</a>':'')+'</div></header>'+
    '<div class="detail-grid"><div class="detail-media">'+(photo?photoFigure(photo,p.name):fallback(p,false))+'</div><aside class="detail-text"><h2>到达与游览</h2><dl>'+rows+'</dl></aside></div>'+
    guide(p)+'<section class="subsection" id="camera-positions"><h2 class="section-caption">拍摄机位'+(shotCount(p)?' · '+shotCount(p):'')+'</h2>'+
    (shotCount(p)?shotIndex(p.shots)+'<div class="shot-grid">'+p.shots.map(shot).join('')+'</div>':emptyShots)+'</section>'+
    (related.length?'<section class="subsection"><h2 class="section-caption">包含此地的串游路线</h2><div class="route-grid">'+related.map(routeCard).join('')+'</div></section>':'')+sources(p.sources)+'</div>';
}
function routesPage() {
  main.innerHTML='<section class="content">'+crumb('routes','')+'<header class="page-intro"><span class="overline">Photo walks</span><h1 class="page-title">串游路线</h1>'+
    '<p class="intro-copy">按站看样片、沿途拍摄顺序和建议用时。</p></header><div class="route-grid">'+atlas.routes.map(routeCard).join('')+'</div></section>';
}
function lessonsPage() {
  const groups=new Map(lessonTopics.map(topic=>[topic.name,[]]));
  for (const place of atlas.places) {
    place.shots.forEach((shot,index)=>{
      if (shot.lesson) groups.get(shot.lesson.topic)?.push({place,shot,index});
    });
  }
  const populated=lessonTopics.filter(topic=>groups.get(topic.name).length);
  const sections=populated.map(topic=>{
    const items=groups.get(topic.name).map(({place,shot,index})=>
      '<li><span class="lesson-location">'+esc(place.district)+' · '+esc(place.name)+'</span>'+
      '<a href="'+attr(itemUrl('place',place.id))+'#shot-'+(index+1)+'">'+esc(shot.name)+'</a></li>').join('');
    return '<section class="lesson-topic" id="practice-'+topic.id+'"><h2>'+esc(topic.name)+'</h2>'+
      '<p>'+esc(topic.intro)+'</p><ul class="lesson-list">'+items+'</ul></section>';
  }).join('');
  main.innerHTML='<section class="content learn"><div class="crumb"><a href="./" data-home>首页</a><span>/</span>摄影练习</div>'+
    '<header class="page-intro"><h1 class="page-title">摄影练习</h1><p class="intro-copy">选一个你想练的主题，到对应机位先拍一张基准照片，再按提示比较。最后用自检问题选出一张，并记下自己改了哪里。</p>'+
    '<div class="actions"><a class="button primary" href="?learn=1#explore">按地区找练习机位</a>'+
    (routes.has('old-city-photo-practice')?anchor('route','old-city-photo-practice','走一条练习路线','class="button"'):'')+
    (atlas.counts?.workshopPlaces?'<a class="button" href="?batch=workshop#explore">查看 '+esc(atlas.counts.workshopPlaces)+' 个新增地点</a>':'')+'</div></header>'+
    '<nav class="lesson-nav" aria-label="练习主题">'+populated.map(topic=>'<a class="button" href="#practice-'+topic.id+'">'+esc(topic.name)+' '+groups.get(topic.name).length+'</a>').join('')+'</nav>'+
    sections+'</section>';
}
function routeDetail(r) {
  main.innerHTML='<div class="content route-detail">'+crumb('routes',r.title)+'<header class="page-intro"><span class="overline">Photo walk</span><h1 class="page-title">'+esc(r.title)+'</h1>'+
    '<p class="intro-copy">'+esc(r.summary)+'</p><div class="trip-logistics">'+[r.duration && '建议用时 · '+r.duration,r.entry && '起点 · '+r.entry,r.exit && '终点 · '+r.exit].filter(Boolean).map(v=>'<span>'+esc(v)+'</span>').join('')+'</div><div class="actions">'+shareButton()+'</div></header>'+
    '<section class="subsection"><h2 class="section-caption">拍摄顺序</h2><ol class="timeline">'+(r.stops || []).map((s,i)=>{
      const p=places.get(String(s.placeId)), ph=placeImage(p);
      return '<li'+(i===0?' class="current-stop"':'')+'><span class="num" aria-hidden="true">'+(i+1)+'</span><div><h3>'+(p?anchor('place',p.id,s.name || p.name,'class="place-link"'):esc(s.name))+'</h3>'+
        (s.leg?'<p>'+esc(s.leg)+'</p>':'')+(s.tip?'<p>'+esc(s.tip)+'</p>':'')+(ph?photoFigure(ph,s.name || p.name):'')+'</div></li>';
    }).join('')+'</ol></section>'+sources(r.sources)+'</div>';
  if ('IntersectionObserver' in window) {
    stopObserver=new IntersectionObserver(entries=>{
      for(const entry of entries) {
        if (!entry.isIntersecting) continue;
        main.querySelector('.current-stop')?.classList.remove('current-stop');
        entry.target.classList.add('current-stop');
      }
    },{rootMargin:'-10% 0px -65% 0px'});
    main.querySelectorAll('.timeline li').forEach(stop=>stopObserver.observe(stop));
  }
}
function notFound() {
  main.innerHTML='<div class="content"><h1 class="page-title">未找到这条攻略</h1><p class="intro-copy"><a class="quiet-link" href="./#explore" data-nav="explore">返回地点索引</a></p></div>';
}
function restoreSaved() {
  if (history.state?.atlasFilters) Object.assign(state,history.state.atlasFilters);
}
function render(moved=false) {
  if (!atlas) return;
  const query=new URLSearchParams(location.search);
  const p=places.get(query.get('place')),r=routes.get(query.get('route'));
  stopObserver?.disconnect();
  activePhotos=[];
  if (box.open) box.close();
  let title='穗影 · 广州摄影图鉴', section='explore';
  if (query.has('place')) {if (p) {placeDetail(p);title=p.name+' · 穗影';} else notFound();}
  else if (query.has('route')) {section='routes';if (r) {routeDetail(r);title=r.title+' · 穗影';} else notFound();}
  else if (query.get('view')==='routes') {section='routes';routesPage();title='串游路线 · 穗影';}
  else if (query.get('view')==='learn') {section='learn';lessonsPage();title='摄影练习 · 穗影';}
  else {
    restoreSaved();
    if (!history.state?.atlasFilters && query.get('batch')==='attachments' && atlas.counts?.importedPlaces) state.edition='附件补录';
    if (!history.state?.atlasFilters && query.get('review')==='angles' && atlas.counts?.anglePlaces) state.coverage='本轮机位更新';
    if (!history.state?.atlasFilters && Object.hasOwn(platformFilters,query.get('platform'))) state.coverage=platformFilters[query.get('platform')];
    if (!history.state?.atlasFilters && query.get('learn')==='1' && atlas.counts?.lessonCount) state.coverage='有摄影练习';
    if (!history.state?.atlasFilters && query.get('batch')==='workshop' && atlas.counts?.workshopPlaces) state.edition='教学新增';
    home();
  }
  document.title=title;
  document.querySelectorAll('.bar [data-nav]').forEach(a=>{if (a.dataset.nav===section) a.setAttribute('aria-current','page'); else a.removeAttribute('aria-current');});
  if (moved) main.focus({preventScroll:true});
}
function storeView() {
  history.replaceState({...history.state,atlasFilters:{...state},scrollY:window.scrollY},'');
}
function go(url, scrollTarget='') {
  storeView();
  const target=new URL(url,location.href);
  history.pushState({atlasFilters:{...state}},'',target);
  render(true);
  requestAnimationFrame(()=>{if (scrollTarget) document.getElementById(scrollTarget)?.scrollIntoView();else window.scrollTo({top:0,behavior:'instant'});});
}
function say(text) {
  const el=document.getElementById('toast');el.textContent=text;
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>{el.textContent='';},2400);
}
async function share() {
  try {await navigator.clipboard.writeText(location.href);say('已复制本页链接');}
  catch {const input=document.createElement('textarea');input.value=location.href;document.body.append(input);input.select();const copied=document.execCommand('copy');input.remove();say(copied?'已复制本页链接':'请复制浏览器地址栏中的链接');}
}
function openPhoto(id) {
  const entry=activePhotos[id];if (!entry) return;
  const {photo,alt}=entry, img=document.getElementById('lb-image');
  openPhotoIndex=id;
  img.src=asset(photo.large || photo.src);img.alt=display(photo.caption || alt);
  document.getElementById('lb-caption').innerHTML=credit(photo,'lightbox-credit');
  if (!box.open) {box.showModal();document.getElementById('lb-close').focus();}
}
function movePhoto(delta) {
  const index=openPhotoIndex+delta;
  if(index>=0 && index<activePhotos.length) openPhoto(index);
}
box.addEventListener('keydown',event=>{
  const direction={'ArrowLeft':-1,'ArrowRight':1}[event.key];
  if(direction){event.preventDefault();movePhoto(direction);}
});
box.addEventListener('touchstart',event=>{photoTouchX=event.changedTouches[0].clientX;},{passive:true});
box.addEventListener('touchend',event=>{
  const distance=event.changedTouches[0].clientX-photoTouchX;
  if(Math.abs(distance)>64) movePhoto(distance<0?1:-1);
},{passive:true});
document.getElementById('lb-close').addEventListener('click',()=>box.close());
document.addEventListener('error',e=>{
  const img=e.target;
  if (!(img instanceof HTMLImageElement)) return;
  const tile=img.closest('.card-visual,.table-img'),button=img.closest('.photo-button');
  if(tile){tile.innerHTML=missingImage;tile.querySelector('span').textContent='图片暂未加载';}
  else if(button){const entry=activePhotos[Number(button.dataset.photo)];button.outerHTML='<div class="fallback">照片暂未加载。'+(entry?extLink(entry.photo.page,'在来源页查看'):'')+'</div>';}
  else if(img.classList.contains('hero-image') || img.classList.contains('route-cover'))img.hidden=true;
},true);
box.addEventListener('click',e=>{if(e.target===box){const r=box.getBoundingClientRect();if(e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom)box.close();}});
document.addEventListener('input',e=>{if(e.target.id==='search'){state.q=e.target.value;state.page=1;paintResults();}});
document.addEventListener('change',e=>{if(e.target.matches('[data-filter]')){
  state[e.target.dataset.filter]=e.target.value;
  state.page=1;
  const batchButton=document.querySelector('[data-expansion]');
  if(batchButton) batchButton.setAttribute('aria-pressed',String(state.edition===batchButton.dataset.expansion));
  paintResults();
}});
document.addEventListener('click',e=>{
  if(e.defaultPrevented || e.ctrlKey || e.shiftKey || e.metaKey || e.altKey || e.button!==0) return;
  const t=e.target.closest('button,a');if(!t || !atlas)return;
  if(t.hasAttribute('data-home')){e.preventDefault();go('./');}
  else if(t.dataset.nav){
    e.preventDefault();
    if(t.dataset.nav==='explore') go('./#explore','explore');
    else go(t.getAttribute('href'));
  }
  else if(t.dataset.item){e.preventDefault();go(itemUrl(t.dataset.item,t.dataset.id));}
  else if(t.dataset.layout){state.view=t.dataset.layout;paintResults();}
  else if(t.dataset.page){state.page+=Number(t.dataset.page);paintResults();document.getElementById('result-bar').scrollIntoView({behavior:'instant'});}
  else if(t.hasAttribute('data-expansion')){
    state.edition=state.edition===t.dataset.expansion?'':t.dataset.expansion;
    state.page=1;
    document.querySelector('[data-filter="edition"]').value=state.edition;
    t.setAttribute('aria-pressed',String(state.edition===t.dataset.expansion));
    paintResults();
  }
  else if(t.hasAttribute('data-reset')){Object.assign(state,initialFilters);home();document.getElementById('explore').scrollIntoView();}
  else if(t.hasAttribute('data-photo'))openPhoto(Number(t.dataset.photo));
  else if(t.hasAttribute('data-share'))share();
});
function scrollToAnchor() {
  const target=document.getElementById(location.hash.slice(1));
  target?.scrollIntoView({behavior:'instant'});
  return Boolean(target);
}
window.addEventListener('popstate',()=>{render();requestAnimationFrame(()=>{if(history.state?.scrollY!=null)window.scrollTo({top:history.state.scrollY,behavior:'instant'});else if(!scrollToAnchor())window.scrollTo({top:0,behavior:'instant'});});});
async function init() {
  try {
    const response=await fetch('./data.json');
    if (!response.ok) throw new Error('data');
    atlas=await response.json();
    if(!Array.isArray(atlas.places) || !Array.isArray(atlas.routes)) throw new Error('format');
    for(const p of atlas.places){
      p._lights=getLights(p);
      p._socialPlatforms=socialPlatforms(p);
      const shots=(p.shots || []).map(s=>[s.name,s.stand,s.subject,s.frame,s.light].map(display).join(' '));
      p._search=[p.name,p.district,p.address,p.tag,p.light,p.transit,p.style,p.intro,p.visit,...shots].map(display).join(' ').toLocaleLowerCase();
      places.set(String(p.id),p);
    }
    atlas.routes.forEach(r=>routes.set(String(r.id),r));
    sortedPlaces=[...atlas.places].sort((a,b)=>(Number(Boolean(placeImage(b)))-Number(Boolean(placeImage(a)))) || (Number(b.quality==='详查')-Number(a.quality==='详查')));
    districtOptions=unique(atlas.places.map(p=>p.district));tagOptions=unique(atlas.places.flatMap(p=>tags(p.tag)));
    lightOptions=lightGroups.map(([name])=>name).filter(name=>atlas.places.some(p=>p._lights.includes(name)));
    render();
    if (location.hash) requestAnimationFrame(scrollToAnchor);
  } catch {
    main.innerHTML='<section class="startup"><h1>图鉴资料暂时未能加载</h1><p>可以刷新网页重试，或先<a class="quiet-link" href="./guangzhou-photo-atlas.xlsx" download>下载完整表格</a>。</p></section>';
  } finally {main.setAttribute('aria-busy','false');}
}
init();
