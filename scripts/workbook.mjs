import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Workbook, SpreadsheetFile } from '@oai/artifact-tool';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const docs = path.join(root, 'docs');
const data = JSON.parse(await fs.readFile(path.join(docs, 'data.json'), 'utf8'));
const site = 'https://suliaosrc.github.io/guangzhou-photo-atlas/';
const wb = Workbook.create();
const usedPhotos = new Map();

const infoText = sources => (sources || []).map(s => s.label + '\n' + s.url).join('\n');
const link = (target, label) => ({target, label});
const nav = (target, precision) => link(target, ({coordinate:'打开坐标', landmark:'打开附近地标', place:'导航到地点'})[precision] || '打开高德地图');
const photoLink = (photo, referenceUrl, referenceLabel) => photo
  ? link(photo.page, '原图与许可')
  : referenceUrl ? link(referenceUrl, referenceLabel || '打开原始参考') : '';
const credit = photo => photo ? [photo.author, photo.license, photo.changes].filter(Boolean).join(' · ') : '';
const urlFor = (kind, id) => site + '?' + kind + '=' + encodeURIComponent(id);
const batch = (place, shot) => {
  if (place.newWorkshop || shot?.lesson) return '教学新增';
  if (shot?.angleAdded) return '机位更新';
  if (place.importBatch || shot?.importBatch) return '附件补录';
  return place.edition ? '此前新增' : '首版';
};
const linkedCells = [];

async function loadPhoto(file) {
  if (!usedPhotos.has(file)) {
    usedPhotos.set(file, fs.readFile(path.join(docs, file)).then(bytes => 'data:image/jpeg;base64,' + bytes.toString('base64')));
  }
  return usedPhotos.get(file);
}

async function addSheet({name, tableName, title, intro, headers, rows, widths, photoRows}) {
  const sheet = wb.worksheets.add(name);
  sheet.showGridLines = false;
  sheet.tabColor = '#138172';
  const count = headers.length;
  const titleBand = sheet.getRangeByIndexes(0, 0, 1, Math.min(6,count));
  titleBand.merge();
  titleBand.values = [[title]];
  titleBand.format.fill = '#0F2D36';
  titleBand.format.font.color = '#ffffff';
  titleBand.format.font.bold = true;
  titleBand.format.font.size = 20;
  titleBand.format.rowHeight = 34;
  titleBand.format.verticalAlignment = 'center';
  const introBand = sheet.getRangeByIndexes(1, 0, 1, Math.min(6,count));
  introBand.merge();
  introBand.values = [[intro]];
  introBand.format.fill = '#DDEDE9';
  introBand.format.font.color = '#173E42';
  introBand.format.rowHeight = 23;
  introBand.format.verticalAlignment = 'center';
  const values = [headers, ...rows].map((row, index) => row.map((cell, col) => {
    if (cell && typeof cell === 'object' && cell.target) {
      linkedCells.push({sheet: name, row: index + 3, col: col + 1, target: cell.target});
      return cell.label;
    }
    return cell ?? '';
  }));
  const tableArea = sheet.getRangeByIndexes(2, 0, values.length, count);
  tableArea.values = values;
  tableArea.format.font.name = 'Microsoft YaHei';
  tableArea.format.font.size = 10;
  tableArea.format.horizontalAlignment = 'left';
  tableArea.format.verticalAlignment = 'center';
  tableArea.format.wrapText = true;
  tableArea.format.rowHeight = name === '串游路线' ? 92 : 64;
  sheet.getRangeByIndexes(2, 0, 1, count).format.rowHeight = 28;
  for (const [index, width] of widths.entries()) {
    sheet.getRangeByIndexes(2, index, values.length, 1).format.columnWidthPx = width;
  }
  const table = sheet.tables.add(tableArea.address.split('!').at(-1), true, tableName);
  table.style = 'TableStyleMedium2';
  table.showBandedRows = true;
  sheet.freezePanes.freezeRows(3);
  for (const [index, row] of rows.entries()) {
    for (const [col, cell] of row.entries()) {
      if (!cell?.target) continue;
      const target = sheet.getCell(index + 3, col);
      target.format.font.color = '#006E76';
      target.format.font.bold = true;
    }
  }
  for (const [index, photo] of (photoRows || []).entries()) {
    if (!photo?.src) continue;
    const photoWidth = photo.width || 400;
    const photoHeight = photo.height || 266;
    const scale = Math.min(112 / photoWidth, 74 / photoHeight);
    const widthPx = Math.round(photoWidth * scale);
    const heightPx = Math.round(photoHeight * scale);
    sheet.images.add({
      dataUrl: await loadPhoto(photo.src),
      anchor: {from: {row: index + 3, col: 0, offsetXPx: 3, offsetYPx: 3}, extent: {widthPx, heightPx}},
    });
  }
  return sheet;
}

const c = data.counts;
const overview = await addSheet({
  name: '地点总表', tableName: 'GuangzhouPlaces', title: '穗影  /  广州摄影地点总表',
  intro: `${c.places} 处地点 · 附件补录 ${c.importedPlaces || 0} 处 · ${c.photos} 处有站内实拍。用表头筛选行政区、时段与收录批次。`,
  headers: ['实拍缩略图','地点','行政区','题材','建议光线','详细位置','适合风格','交通与抵达','游览顺序','已整理机位','资料进度','地图','网页攻略','原图','摄影者与许可','检索来源','收录批次','拍摄主题','入口与交通','详细游览动线','现场实用信息','同址机位'],
  widths: [120,177,85,115,125,240,235,315,345,95,100,120,110,120,230,360,98,370,370,425,370,145],
  rows: data.places.map(p => [
    p.photo ? '' : p.referenceUrl ? '参考图见原始出处' : '暂无站内样片', p.name, p.district, p.tag, p.light, p.address, p.style, p.transit, p.walk,
    p.shots.length, p.quality, nav(p.nav), link(urlFor('place',p.id),'查看地点页'), photoLink(p.photo, p.referenceUrl, p.referenceLabel),
    credit(p.photo), infoText(p.sources), batch(p), p.intro, p.access, p.visit, p.practical,
    p.angleAliasId ? link(urlFor('place',p.angleAliasId)+'#camera-positions','查看同址机位') : '',
  ]),
  photoRows: data.places.map(p => p.photo),
});
const shots = data.places.flatMap(place => place.shots.map((shot,index) => ({place, shot, index})));
await addSheet({
  name: '机位明细', tableName: 'CameraPositions', title: '穗影  /  广州摄影机位明细',
  intro: `${shots.length} 个机位 · ${c.shotPhotos} 个带站内实拍 · ${c.originals} 个需打开原始参考 · ${c.missing} 个暂缺可核对实拍。`,
  headers: ['实拍缩略图','地点','行政区','机位','站位及找法','预期画面','构图建议','光线','地图','网页攻略','原图或原帖','摄影者与许可','参考图说明','查证资料','限定展期','收录批次','参考判定','机位更新'],
  widths: [120,170,85,215,355,310,290,125,120,110,245,235,365,240,260,98,125,125],
  rows: shots.map(({place:p,shot:s,index}) => [
    s.photo ? '' : s.referenceUrl || s.photoPage ? '参考见原页' : '暂无可核对实拍',p.name,p.district,s.name,s.stand,s.subject,s.frame,s.light,
    nav(s.nav,s.navPrecision),link(urlFor('place',p.id)+'#shot-'+(index+1),'打开机位攻略'),photoLink(s.photo,s.referenceUrl || s.photoPage,s.referenceLabel),credit(s.photo),s.evidence,
    s.referenceArticle || s.basisUrl ? link(s.referenceArticle || s.basisUrl,s.basisLabel || '阅读原文') : '',s.season,batch(p,s),
    s.evidenceLevel || s.referenceType || '', s.angleAdded ? '本轮新增站位' : s.angleReviewed ? '本轮复核' : '',
  ]),
  photoRows: shots.map(({shot}) => shot.photo),
});
await addSheet({
  name: '串游路线', tableName: 'PhotoWalks', title: '穗影  /  广州摄影串游路线',
  intro: `${data.routes.length} 条路线。从起点到终点逐站看路线、拍摄要点和换乘时间。`,
  headers: ['路线','建议用时','起点','终点','拍摄主题','站点顺序与移动','路线详情','参考来源'],
  widths: [205,106,195,255,315,535,115,345],
  rows: data.routes.map(r => [
    r.title,r.duration,r.entry,r.exit,r.summary,r.stops.map((s,i) => (i+1)+' '+s.name+'　'+s.leg+'。'+s.tip).join('\n'),
    link(urlFor('route',r.id),'打开路线页'),infoText(r.sources),
  ]),
});
const lessons = shots.filter(({shot}) => shot.lesson);
if (lessons.length) {
  await addSheet({
    name: '摄影练习', tableName: 'FieldPractice', title: '穗影  /  广州摄影练习',
    intro: `${lessons.length} 项练习 · 选一个主题，到机位先拍基准照，再拍对照并自检。`,
    headers: ['练习主题','行政区','地点','机位','人站在哪里','现场对照练习','拍完自检','网页机位','参考原帖或照片'],
    widths: [115,98,180,215,340,420,350,145,220],
    rows: lessons.map(({place,shot,index}) => [
      shot.lesson.topic,place.district,place.name,shot.name,shot.stand,shot.lesson.exercise,shot.lesson.check,
      link(urlFor('place',place.id)+'#shot-'+(index+1),'打开机位和练习'),
      photoLink(shot.photo,shot.referenceUrl || shot.photoPage,shot.referenceLabel),
    ]),
  });
}
if (process.argv.includes('--preview')) {
  await fs.mkdir(path.join(root,'.cache'),{recursive:true});
  const image = await wb.render({sheetName:overview.name,range:'A1:F8',format:'png',scale:1});
  await fs.writeFile(path.join(root,'.cache','workbook-preview.png'),new Uint8Array(await image.arrayBuffer()));
}
await (await SpreadsheetFile.exportXlsx(wb)).save(path.join(docs, 'guangzhou-photo-atlas.xlsx'));
await fs.rm(path.join(docs, 'guangzhou-photo-atlas.xlsx.inspect.ndjson'), {force:true});
await fs.writeFile(path.join(root, '.cache', 'workbook-links.json'), JSON.stringify(linkedCells));
