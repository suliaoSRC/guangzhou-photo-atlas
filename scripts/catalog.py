import argparse
import collections
import concurrent.futures
import io
import json
import re
import subprocess
from pathlib import Path
from urllib.parse import quote, unquote, urlparse

import openpyxl
import pymupdf
import requests
from bs4 import BeautifulSoup
from PIL import Image, ImageOps
from pypinyin import lazy_pinyin


ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / '.cache'
DOCS = ROOT / 'docs'
DISTRICTS = '荔湾 越秀 海珠 天河 白云 黄埔 番禺 花都 南沙 从化 增城'.split()
USER_AGENT = 'GuangzhouPhotoAtlas/1.0 (https://github.com/suliaoSRC/guangzhou-photo-atlas)'
COMMONS_API = 'https://commons.wikimedia.org/w/api.php'
WIKI_API = 'https://zh.wikipedia.org/w/api.php'
COMMONS_FILE = 'https://commons.wikimedia.org/wiki/'
EXTRA_PHOTOS = {
    'https://www.pexels.com/zh-cn/photo/37516888/': {
        'url': 'https://images.pexels.com/photos/37516888/pexels-photo-37516888.jpeg?auto=compress&cs=tinysrgb&w=1000',
        'author': 'Yuko Photography', 'license': 'Pexels License', 'licenseUrl': 'https://www.pexels.com/license/',
        'description': '广州融创大剧院红色外墙，原图未记录精确站位', 'date': '2026-02-18',
    },
}
SOURCES = {
    'scenic.html': ('广州市文化广电旅游局 · 2026年11月A级景区名录', 'https://wglj.gz.gov.cn/ztmb/gzhyn/ajjq/jqml/content/post_11108636.html'),
    'parks.pdf': ('广州市林业和园林局 · 公园名录（截至2020年底）', 'https://lyylj.gz.gov.cn/attachment/6/6806/6806818/7295518.pdf'),
    'heritage.html': ('广州市人民政府 · 历史文化名城保护规划', 'https://ghzyj.gz.gov.cn/sjb/zw/zcfg/content/post_10604962.html'),
    'nansha.xlsx': ('南沙区园林绿化局 · 第一、二批公共休闲场地名录', 'https://www.gzns.gov.cn/attachment/7/7929/7929891/10538226.xlsx'),
    'culture.html': ('广州市文化广电旅游局 · 市级以上公共文化设施目录', 'https://wglj.gz.gov.cn/ggfw/lyl/lydwcx/content/post_10276260.html'),
}
SCENIC_EXCLUSIONS = re.compile(r'酒店|度假村|露营|博览园|科普馆|购物|高尔夫|水上乐园|水世界|科普基地|总部|展贸|电玩城|展销|正佳')
PARK_EXCLUSIONS = re.compile(r'口袋|街心|桥底|学雷锋|儿童|体育(广场|场)|小区|志愿者|广场绿化|社区文化|市民广场')
NAME_CLEANUP = {
    '华南植物园': '华南国家植物园', '广州市人民公园': '人民公园', '中山纪念堂': '广州中山纪念堂',
    '广州兰圃公园': '广州兰圃', '沙面公园': '沙面', '广州塔景区': '广州塔',
    '白云山风景名胜区': '白云山', '海珠国家湿地公园': '海珠湿地', '广州海珠国家湿地公园': '海珠湿地',
    '广东海珠国家湿地公园': '海珠湿地', '广东南沙滨海湿地景区': '南沙湿地',
    '南沙滨海湿地': '南沙湿地', '广州南沙湿地': '南沙湿地', '沙湾北村': '沙湾古镇', '沙湾西村': '沙湾古镇',
    '沙湾镇': '沙湾古镇', '莲花山旅游区': '莲花山', '广州长隆旅游度假区': '长隆旅游度假区',
    '广州沙湾古镇': '沙湾古镇', '广州宝墨园': '宝墨园', '广州余荫山房': '余荫山房',
    '广州黄埔军校旧址纪念馆': '黄埔军校旧址纪念馆', '莲花山旅游区': '莲花山',
    '广东天鹿湖森林公园': '天鹿湖森林公园', '南海神庙及古码头遗址': '南海神庙',
    '广州南沙天后宫': '南沙天后宫', '南越王宫博物馆': '南越王博物院（王宫展区）',
    '西汉南越王博物馆': '南越王博物院（王墓展区）', '宝墨园和南粤苑': '宝墨园',
    '琶洲街道黄埔村': '黄埔古港', '黄埔村': '黄埔古港', '珠江琶醍啤酒文化创意艺术区': '珠江琶醍',
    '东山口': '东山口新河浦', '东湖公园': '东山湖公园', '广州文化公园': '广州文化公园',
    '广东民间工艺博物馆': '陈家祠', '黄埔军校旧址纪念馆旅游区': '黄埔军校旧址纪念馆',
    '南沙滨海湿地': '南沙湿地', '大湾区中央湿地公园': '南沙湿地',
    '南沙十八罗汉山森林公园': '十八罗汉山森林公园',
    '蕉门公园（北段）': '蕉门公园', '星海文化公园': '榄核星海公园',
    '大岗体育公园': '大岗镇体育公园', '滨海公园': '大角山滨海公园',
    '潘鹤艺术园': '潘鹤雕塑艺术园', '海心沙亚运公园': '海心沙',
    '沙面岛': '沙面', '永庆坊旅游区': '永庆坊', '余荫园': '余荫山房',
    '广州艺术博物院': '广州艺术博物院（广州美术馆）',
    '广州艺术博物院新馆': '广州艺术博物院（广州美术馆）',
    '广东省博物馆新馆': '广东省博物馆', '广州市文化馆新馆': '广州市文化馆',
    '广州市文化馆': '广州市文化馆', '云溪生态公园': '云溪植物园',
    '钱岗村': '钱岗古村', '广州市广州起义纪念馆旅游区': '广州起义纪念馆',
    '广州市西关永庆坊旅游区': '永庆坊', '广州市沙面·西堤旅游区': '沙面',
    '潘鹤雕塑艺术公园': '潘鹤雕塑艺术园',
    '广州市海珠湿地公园景区': '海珠湿地', '广州水博苑景区': '琶洲塔',
    '广州市文化馆旅游区': '广州市文化馆', '猎德现代化都市旅游区': '猎德村',
    '广州市中国共产党第三次全国代表大会会址纪念馆旅游区': '中共三大会址纪念馆',
    '毛泽东同志主办农民运动讲习所旧址纪念馆': '广州农民运动讲习所旧址',
    '广州市毛泽东同志主办农民运动讲习所旧址纪念馆旅游区': '广州农民运动讲习所旧址',
    '黄花岗公园': '黄花岗七十二烈士墓园', '广州烈士陵园': '广州起义烈士陵园',
    '广州近代史博物馆': '广东革命历史博物馆',
    '东山口新河浦': '东山口新河浦', '新河浦': '东山口新河浦',
    '黄埔古村': '黄埔古港', '黄埔古港古村': '黄埔古港',
    '南越王博物院王宫展区': '南越王博物院（王宫展区）',
    '南越王博物院王墓展区': '南越王博物院（王墓展区）',
    '滨海绿道湿地公园': '南沙滨海绿道湿地公园', '广州市南沙十八罗汉山森林公园': '十八罗汉山森林公园',
    '紫泥堂文化创意园': '紫坭堂文化创意园', '广州市紫泥堂文化创意园景区': '紫坭堂文化创意园',
    '西坊大院文化旅游': '西坊大院', '广州西坊大院文化旅游景区': '西坊大院',
    '广州市文物考古研究院': '南汉二陵博物馆',
    '福山循环经济产业环保 公园': '福山循环经济产业园',
    '大岗循环经济产业环保 公园': '大岗循环经济产业园',
}
RECOGNIZED_NAMES = set(NAME_CLEANUP.values())
DISTRICT_FIXES = {'流花湖公园': '越秀', '十香园纪念馆': '海珠', '十香园': '海珠'}
NESTED_PLACES = {
    '沙面露德圣母堂': '沙面', '沙面堂': '沙面',
    '五羊石像': '越秀公园', '镇海楼': '越秀公园', '中山纪念碑': '越秀公园',
    '广州古城墙': '越秀公园', '广州博物馆': '越秀公园',
    '天河体育场': '天河体育中心', '荔枝湾大戏台': '荔湾湖公园',
    '骆驼峰': '白云山', '白云山摩星岭': '白云山', '春阳台': '塱头古村',
    '第十甫路': '上下九步行街', '中山大学北门广场': '中山大学南校园',
    '恩宁路': '永庆坊', '西关大屋': '永庆坊', '黄埔古村': '黄埔古港',
}
UNSUITABLE_ANGLES = {
    'File:Liede Village and Xiancun Village in Canton (1966).png',
    'File:Nan Fung International Convention & Exhibition Center 20230519-01.jpg',
    'File:Interior, Guangzhou Museum of Art 20231215-08.jpg',
}


def plain(value):
    return re.sub(r'\s+', ' ', str(value or '')).strip()


def html_text(value):
    return plain(BeautifulSoup(value or '', 'html.parser').get_text(' ', strip=True))


def name_key(name, district):
    if name in NAME_CLEANUP or name in RECOGNIZED_NAMES:
        return re.sub(r'[^\w\u3400-\u9fff]', '', NAME_CLEANUP.get(name, name)), district
    base = re.sub(r'（(?:中国|广东省|广州市|全国).*?）', '', name)
    base = re.sub(r'^(广州市|广东省|广东|广州)(?!塔|大剧院|图书馆|博物馆|美术馆|科学中心|艺术博物院|文化馆|动物园|兰圃|起义|文化公园|中山纪念堂)', '', base)
    base = re.sub(r'(?:风景名胜区|旅游景区|景区|风景区|旅游度假区)$', lambda m: '' if '长隆' not in base else m[0], base)
    base = NAME_CLEANUP.get(name, NAME_CLEANUP.get(base, base))
    return re.sub(r'[^\w\u3400-\u9fff]', '', base), district


def district_at(value):
    return next((d for d in DISTRICTS if d + '区' in value), '')


def classify(label):
    if re.search(r'湿地|水库|湖|江|滨水|涌|码头|溪|海湾|沙滩', label):
        return '水岸与湿地'
    if re.search(r'古|遗址|故居|纪念|祠|寺|庙|村|学宫|园林', label):
        return '岭南与古建'
    if re.search(r'公园|山|田园|森林|绿地|植物|郊野|农场|生态', label):
        return '公园与山野'
    if re.search(r'博物|文化|工业|展览|美术|创意|图书|展馆|艺术', label):
        return '艺术与人文'
    return '建筑与街拍'


def map_link(name, district, shot=None):
    if shot:
        coords = re.search(r'(?<!\d)(2[23]\.\d{4,})\s*[,，]\s*(11[23]\.\d{4,})', shot.get('stand', ''))
        if coords:
            return ('https://uri.amap.com/marker?position=' + coords[2] + ',' + coords[1] +
                    '&coordinate=wgs84&name=' + quote(shot['name']) + '&src=guangzhou-photo-atlas')
        name = shot.get('mapName') or name
    return ('https://uri.amap.com/search?keyword=' + quote(name + ' ' + district) +
            '&city=广州&view=map&src=guangzhou-photo-atlas&callnative=0')


STYLE = {
    '水岸与湿地': ('水岸风光、环境纪实', '清晨｜日落前', '沿开放步道往水面较开阔处走，先拍岸线，再找倒影。'),
    '岭南与古建': ('岭南建筑、街巷纪实', '上午｜阴天', '从对公众开放的入口进入，先拍外部全景，再沿公共通道找门楼和细节。'),
    '公园与山野': ('自然风光、环境人像', '清晨｜下午', '从入口看导览，沿主步道留出往返时间，在可停留处找树影、路径转角和层次。'),
    '艺术与人文': ('人文纪实、建筑几何', '上午｜下午', '先拍公共外部空间。入馆前看开放公告和拍摄规则，再按参观动线走。'),
    '建筑与街拍': ('城市纪实、建筑几何', '下午｜蓝调', '从公共入口或临街立面起步，沿人行道寻找能交代场所环境的视角。'),
}


def catalog_rows():
    for file, (label, url) in SOURCES.items():
        path = CACHE / file
        if not path.is_file():
            subprocess.run(['curl.exe', '-fsSL', '--max-time', '50', '-o', str(path), url], check=True)
        source = {'label': label, 'url': url}
        if file == 'parks.pdf':
            active_district = ''
            with pymupdf.open(path) as pdf:
                for page in pdf:
                    for table in page.find_tables().tables:
                        for row in table.extract():
                            if len(row) != 7:
                                continue
                            number, name, kind, address, hectares, _, entry = map(plain, row)
                            if not number.isdecimal():
                                active_district = district_at(name + ' ' + number) or active_district
                                continue
                            if active_district and name and '限' not in entry and not PARK_EXCLUSIONS.search(name):
                                yield name, active_district, address, kind, source
        elif file == 'nansha.xlsx':
            book = openpyxl.load_workbook(path, read_only=True)
            for sheet in book:
                for row in sheet.values:
                    if isinstance(row[0], int) and row[3] and not PARK_EXCLUSIONS.search(str(row[3])):
                        yield plain(row[3]), '南沙', plain(row[6]) or plain(row[2]), plain(row[4]), source
            book.close()
        else:
            soup = BeautifulSoup(path.read_bytes(), 'html.parser', from_encoding='utf-8')
            active_district = ''
            for tr in soup.find_all('tr'):
                row = [plain(cell.get_text(' ', strip=True)) for cell in tr.find_all('td', recursive=False)]
                if file == 'scenic.html' and len(row) >= 7 and row[0].isdecimal() and row[2] in DISTRICTS:
                    if not SCENIC_EXCLUSIONS.search(row[3]):
                        yield row[3], row[2], row[4], row[6], source
                if file == 'heritage.html' and len(row) in (3, 4):
                    number, region, name = row[-3:]
                    if number.isdecimal():
                        active_district = district_at(region) or active_district
                        if active_district and re.search('村|圩|庄|街区|沙湾镇', name):
                            yield name.split('（')[0], active_district, active_district + '区' + name.split('（')[0], '传统村落', source
                if file == 'heritage.html' and len(row) == 2 and row[0].isdecimal() and active_district:
                    if re.search('村|圩|庄|街区', row[1]):
                        yield row[1].split('（')[0], active_district, active_district + '区' + row[1].split('（')[0], '传统村落', source
                if file == 'culture.html' and len(row) >= 6 and row[0].isdecimal() and district_at(row[2]):
                    if re.search('博物馆|纪念馆|艺术|图书馆|科技馆|文化馆|展览|美术|剧院', row[1]):
                        yield row[1].split('（')[0], district_at(row[2]), row[2], '公共文化场馆', source


def make_places():
    selected = {}
    for name, district, address, kind, source in catalog_rows():
        district = DISTRICT_FIXES.get(name, district)
        key = name_key(name, district)
        useful_name = NAME_CLEANUP.get(name, name)
        if district == '白云' and name == '广州博物馆':
            continue
        if key in selected:
            item = selected[key]
            if source not in item['sources']:
                item['sources'].append(source)
            continue
        tag = classify(kind + name)
        style, light, walk = STYLE[tag]
        selected[key] = {
            'name': useful_name, 'district': district + '区', 'address': address or district + '区',
            'tag': tag, 'style': style, 'light': light, 'walk': walk,
            'transit': '以导航规划到入口的公共交通；出发前复核车次和开放公告。',
            'quality': '资料索引', 'directoryType': kind, 'sources': [source], 'shots': [],
        }
    nested = []
    for file in ('urban.json', 'north.json', 'south.json', 'southern-walks.json', 'supplement.json',
                 'north-extra.json', 'south-extra.json', 'city-extra.json', 'city-walks.json', 'featured.json'):
        path = ROOT / 'data' / file
        if not path.exists():
            continue
        with path.open(encoding='utf-8-sig') as reader:
            records = json.load(reader)
        for item in records:
            district = item['district'].removesuffix('区')
            district = DISTRICT_FIXES.get(item['name'], district)
            if item['name'] in NESTED_PLACES:
                nested.append((district, item, NESTED_PLACES[item['name']]))
                continue
            key = name_key(item['name'], district)
            existing = selected.get(key, {})
            sources = item.get('sources', []) + existing.get('sources', [])
            unique = {source['url']: source for source in reversed(sources)}
            tag = item.get('tag')
            if tag not in STYLE:
                tag = classify(item['name'] + ' ' + (tag or ''))
            if existing.get('feature'):
                item = {**item, **existing}
            old_shots = existing.get('shots', [])
            new_shots = item.get('shots', [])
            if new_shots:
                taken = {shot['name'] for shot in new_shots}
                item['shots'] = new_shots + [shot for shot in old_shots if shot['name'] not in taken]
            selected[key] = {**existing, **item, 'district': district + '区', 'tag': tag,
                             'sources': list(unique.values())[::-1],
                             'quality': item.get('quality') or ('详查' if item.get('shots') else '资料索引')}
    for district, item, parent in nested:
        child_key = name_key(item['name'], district)
        parent_key = name_key(parent, district)
        item_name = item['name']
        if parent_key not in selected or parent_key == child_key:
            continue
        record = selected[parent_key]
        sources = {source['url']: source for source in record['sources'] + item['sources']}
        record['sources'] = list(sources.values())
        for shot in item['shots']:
            shot_name = shot.get('name')
            shot['name'] = item_name + ' · ' + shot_name
            shot.setdefault('mapName', item_name)
        record['shots'] += item['shots']
        record['quality'] = '详查'
        selected.pop(child_key, None)
    return list(selected.values())


def api(url, **query):
    result = requests.get(url, params={'action': 'query', 'format': 'json', 'formatversion': 2, **query},
                          timeout=16, headers={'User-Agent': USER_AGENT})
    result.raise_for_status()
    return result.json()['query']


def file_key(page):
    if page in EXTRA_PHOTOS:
        return page
    return unquote(urlparse(page).path.split('/wiki/', 1)[-1]).replace('_', ' ')


def commons_pages(batch):
    query = api(COMMONS_API, titles='|'.join(batch), redirects=1, prop='imageinfo',
                iiprop='url|extmetadata|size', iiurlwidth=960,
                iiextmetadatafilter='Artist|LicenseShortName|LicenseUrl|ImageDescription|Credit|ObjectName|DateTimeOriginal|Restrictions')
    renamed = {entry['from']: entry['to'] for entry in query.get('normalized', []) + query.get('redirects', [])}
    pages = {item['title']: item for item in query['pages']}
    return {name: pages.get(renamed.get(renamed.get(name, name), renamed.get(name, name)), {}) for name in batch}


def wiki_pages(batch):
    query = api(WIKI_API, titles='|'.join(batch), redirects=1, prop='pageimages|coordinates|extracts',
                piprop='name', pilicense='free', pilimit='max', colimit='max', exintro=1, explaintext=1, exlimit='max')
    renamed = {entry['from']: entry['to'] for entry in query.get('normalized', []) + query.get('redirects', [])}
    pages = {item['title']: item for item in query['pages'] if not item.get('missing')}
    return {name: pages.get(renamed.get(renamed.get(name, name), renamed.get(name, name))) for name in batch}


def batches(values, count):
    return [values[start:start + count] for start in range(0, len(values), count)]


def search_batch(function, groups):
    output = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        futures = [pool.submit(function, group) for group in groups]
        for future in concurrent.futures.as_completed(futures):
            try:
                output.update(future.result())
            except (requests.RequestException, KeyError, ValueError) as error:
                print('Metadata batch:', str(error)[:220], flush=True)
    return output


def verified_wiki(record, wiki, unique_name):
    if not wiki:
        return False
    description = wiki.get('extract', '')
    if '消歧義' in description or '可以指' in description[:70] or '可指' in description[:45]:
        return False
    if re.search(r'(佛山市|東莞市|东莞市|深圳市|清遠市|清远市|中山市|珠海市|惠州市)', description[:120]) and not re.search(r'广州市|廣州市', description[:120]):
        return False
    coords = (wiki.get('coordinates') or [{}])[0]
    regional = 22.55 < coords.get('lat', 0) < 23.98 and 112.75 < coords.get('lon', 0) < 114.2
    bare = record['district'].removesuffix('区')
    traditional = {'荔湾': '荔灣', '越秀': '越秀', '海珠': '海珠', '天河': '天河', '白云': '白雲',
                   '黄埔': '黃埔', '番禺': '番禺', '花都': '花都', '南沙': '南沙', '从化': '從化', '增城': '增城'}
    label = re.findall(r'(?<![\w])([\u4e00-\u9fff]{2})区', description[:150])
    explicit = bare + '区' in description[:250] or traditional[bare] + '區' in description[:250]
    if not unique_name:
        return explicit
    has_context = any(d + '区' in description[:100] or traditional[d] + '區' in description[:100] for d in DISTRICTS)
    if has_context and not explicit:
        return False
    # Use location evidence as well as the name match. Common park names repeat across cities.
    return regional or explicit or any(term in description[:400] for term in ('广州', '廣州'))


def accepted_photo(page):
    infos = page.get('imageinfo', [])
    if not infos:
        return None
    info = infos[0]
    data = {key: value['value'] for key, value in info.get('extmetadata', {}).items()}
    license_ = html_text(data.get('LicenseShortName'))
    title = page.get('title', '')
    if title in UNSUITABLE_ANGLES:
        return None
    if not re.search(r'\.(?:jpg|jpeg|png|webp)$', title, re.I) or re.search(r'logo|\bmap\b|locator|标志|標誌|地图|地圖|路线图|路線圖|行政区划|行政區劃|imagined|绘图', title, re.I):
        return None
    if not re.match(r'^(CC BY(?:-SA)? \d|CC0|Public domain|PDM)', license_, re.I):
        return None
    author = html_text(data.get('Artist'))
    if not author and license_.startswith('CC BY'):
        return None
    source = info.get('descriptionurl')
    thumb = info.get('thumburl') or info.get('url')
    if not source or not thumb:
        return None
    return (thumb, info['url'], {'author': author or '原文件未署名', 'page': source,
            'license': license_, 'licenseUrl': data.get('LicenseUrl', ''),
            'caption': '',
            'date': html_text(data.get('DateTimeOriginal'))[:100]})


def photo_assets(key, page):
    if key in EXTRA_PHOTOS:
        extra = EXTRA_PHOTOS[key]
        photo = (extra['url'], extra['url'], {**extra, 'page': key})
    else:
        photo = accepted_photo(page)
    if not photo:
        return None
    thumb, original, metadata = photo
    from hashlib import sha256
    slug = sha256(key.encode()).hexdigest()[:16]
    small_path = DOCS / 'photos' / (slug + '-sm.jpg')
    large_path = DOCS / 'photos' / (slug + '.jpg')
    try:
        if not small_path.is_file() or not large_path.is_file():
            for url in dict.fromkeys([thumb, original]):
                try:
                    with requests.get(url, timeout=16, headers={'User-Agent': USER_AGENT}, stream=True) as response:
                        response.raise_for_status()
                        if int(response.headers.get('Content-Length') or 0) > 55_000_000:
                            continue
                        image = ImageOps.exif_transpose(Image.open(io.BytesIO(response.content))).convert('RGB')
                        break
                except (requests.RequestException, OSError, ValueError):
                    continue
            else:
                return None
            if min(image.size) < 150:
                return None
            image.thumbnail((1152, 1152), Image.Resampling.LANCZOS)
            image.save(large_path, 'JPEG', optimize=True, quality=83)
            image.thumbnail((490, 490), Image.Resampling.LANCZOS)
            image.save(small_path, 'JPEG', optimize=True, quality=79)
        with Image.open(small_path) as thumbnail:
            metadata['width'], metadata['height'] = thumbnail.size
        metadata.update(src=small_path.relative_to(DOCS).as_posix(), large=large_path.relative_to(DOCS).as_posix(),
                        changes='按原构图缩放并压缩')
        return metadata
    except (OSError, ValueError) as error:
        print('Photo processing:', key, repr(error), flush=True)
        return None


def enrich(places):
    cache = CACHE / 'wiki.json'
    wiki = json.loads(cache.read_text(encoding='utf-8')) if cache.exists() else {}
    missing = list(dict.fromkeys(x['name'] for x in places if x['name'] not in wiki))
    wiki.update(search_batch(wiki_pages, batches(missing, 14)))
    cache.write_text(json.dumps(wiki, ensure_ascii=False), encoding='utf-8')
    photo_keys = set()
    repeated = collections.Counter(x['name'] for x in places)
    for item in places:
        if item['name'] == '广州融创大剧院':
            file = next(iter(EXTRA_PHOTOS))
            item['photoPage'] = file
            item['caption'] = '广州融创大剧院红色外墙特写 · 原图未记录精确站位'
        if item['name'] in ('广州艺术博物院新馆', '广州艺术博物院（广州美术馆）'):
            item['photoPage'] = COMMONS_FILE + 'File:Exterior,_Guangzhou_Museum_of_Art_20231215-02.jpg'
            for shot in item['shots']:
                if '室内' in shot['name'] and not (shot.get('angleAdded') or shot.get('angleReviewed')):
                    shot.pop('photoPage', None)
        if item['name'] == '猎德村':
            reference = 'https://huacheng.gz-cmc.com/pages/2024/01/26/SF114483465b8b5e0d9d434b808c7d7c.html'
            item['sources'].insert(0, {'label': '广州日报 · 猎德宗祠群实拍', 'url': reference})
            for shot in item['shots']:
                if shot.get('angleAdded') or shot.get('angleReviewed'):
                    continue
                shot['referenceUrl'] = reference
                shot['referenceLabel'] = '广州日报 · 猎德宗祠群照片组'
        page = wiki.get(item['name'])
        if verified_wiki(item, page, repeated[item['name']] == 1):
            url = 'https://zh.wikipedia.org/wiki/' + quote(page['title'].replace(' ', '_'))
            if url not in {source['url'] for source in item['sources']}:
                item['sources'].append({'label': '地点条目 · ' + page['title'], 'url': url})
            if page.get('pageimage') and not item.get('photoPage') and item['name'] != '增城广场':
                item['photoPage'] = COMMONS_FILE + quote('File:' + page['pageimage'].replace(' ', '_'), safe=':')
                item['_wikiCover'] = True
        for holder in [item, *item['shots']]:
            if holder.get('photoPage') and file_key(holder['photoPage']) in UNSUITABLE_ANGLES:
                holder.pop('photoPage')
            if holder.get('photoPage') and (urlparse(holder['photoPage']).hostname == 'commons.wikimedia.org'
                                            or holder['photoPage'] in EXTRA_PHOTOS):
                photo_keys.add(file_key(holder['photoPage']))
    image_cache = CACHE / 'commons.json'
    pages = json.loads(image_cache.read_text(encoding='utf-8')) if image_cache.exists() else {}
    pages.update(search_batch(commons_pages, batches(sorted(photo_keys - pages.keys() - EXTRA_PHOTOS.keys()), 15)))
    image_cache.write_text(json.dumps(pages, ensure_ascii=False), encoding='utf-8')
    print('Image candidates:', len(photo_keys), 'metadata:', len(pages), flush=True)
    (DOCS / 'photos').mkdir(exist_ok=True)
    def download(key):
        return key, photo_assets(key, pages.get(key, {}))
    photos = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        for key, photo in pool.map(download, sorted(photo_keys)):
            if photo:
                photos[key] = photo
    for item in places:
        if item['quality'] == '资料索引':
            item['walk'] = '取景建议｜' + item['walk']
        for holder in [item, *item['shots']]:
            if holder.get('photoPage') and (photo := photos.get(file_key(holder['photoPage']))):
                holder['photo'] = {**photo, 'caption': holder.get('caption') or holder['name']}
        shot_photo = next((shot['photo'] for shot in item['shots'] if shot.get('photo')), None)
        wiki_cover = item.pop('_wikiCover', False)
        if shot_photo and (wiki_cover or not item.get('photo')):
            item['photo'] = shot_photo
            item['photoPage'] = shot_photo['page']
        if item.get('photo') and not item.get('photoPage'):
            item['photoPage'] = item['photo']['page']
        if not item.get('photo') and not item.get('referenceUrl'):
            available = next((shot for shot in item['shots'] if shot.get('referenceUrl') or shot.get('photoPage')), None)
            if available:
                item['referenceUrl'] = available.get('referenceUrl') or available['photoPage']
                item['referenceLabel'] = available.get('referenceLabel') or '查看机位参考照片原页'


def published_baseline(catalog):
    records = {(item['district'], item['name']): item for item in catalog}
    roster = json.loads((ROOT / 'data' / 'baseline-places.json').read_text(encoding='utf-8-sig'))
    places = []
    for district, name, place_id in roster:
        item = records[district, name]
        item['id'] = place_id
        places.append(item)
    return places


LESSON_TOPICS = {'构图', '光线', '运动', '故事'}


def validate_shots(path, name, shots):
    for field in ('name', 'stand', 'subject', 'frame', 'light'):
        if any(not shot.get(field) for shot in shots):
            raise ValueError(f'{path.name}: {name} 有机位缺少 {field}')
    for field in ('name', 'stand'):
        if len({shot[field].strip() for shot in shots}) != len(shots):
            raise ValueError(f'{path.name}: {name} 有重复机位 {field}')
    for shot in shots:
        if 'lesson' in shot:
            lesson = shot['lesson']
            if not isinstance(lesson, dict) or lesson.get('topic') not in LESSON_TOPICS or any(
                not isinstance(lesson.get(key), str) or not lesson[key].strip()
                for key in ('exercise', 'check')
            ):
                raise ValueError(f'{path.name}: {name} 的 {shot["name"]} 缺少有效的现场练习')
        if shot.get('referenceKind') == 'subject-text' and shot.get('referenceUrl'):
            shot['basisUrl'] = shot.pop('referenceUrl')
            shot['basisLabel'] = shot.pop('referenceLabel', '查看地物资料')


def expanded_places(baseline):
    keys = {name_key(p['name'], p['district'][:-1]) for p in baseline}
    places = []
    fields = ('name', 'district', 'address', 'style', 'light', 'transit', 'walk',
              'intro', 'access', 'visit', 'practical', 'sources', 'shots')
    paths = sorted((ROOT / 'data').glob('expansion-*.json'),
                   key=lambda path: (path.name.startswith('expansion-workshop-'),
                                     path.name.startswith('expansion-import-'), path.name))
    for path in paths:
        for item in json.loads(path.read_text(encoding='utf-8-sig')):
            if article := item.pop('article', None):
                item = {**article, **item}
            name = item.get('name', '(未命名)')
            missing = [field for field in fields if not item.get(field)]
            if missing:
                raise ValueError(f'{path.name}: {name} 缺少 {", ".join(missing)}')
            district = item['district'].removesuffix('区')
            if district not in DISTRICTS:
                raise ValueError(f'{path.name}: {name} 的行政区有误')
            key = name_key(name, district)
            if key in keys:
                raise ValueError(f'{path.name}: 地点重复 {name}（{district}区）')
            keys.add(key)
            validate_shots(path, name, item['shots'])
            if item.get('newWorkshop') and any(not shot.get('lesson') for shot in item['shots']):
                raise ValueError(f'{path.name}: {name} 的新机位缺少现场练习')
            item['district'] = district + '区'
            if item.get('tag') not in STYLE:
                item['tag'] = classify(name + ' ' + (item.get('tag') or ''))
            item['quality'] = '详查'
            item['edition'] = ('2026-12-workshop' if item.get('newWorkshop') else
                               'attachment-import' if item.get('importBatch') else '2026-11-expansion')
            places.append(item)
    return places


def add_attachment_shots(places):
    by_id = {p['id']: p for p in places}
    count = 0
    for path in sorted((ROOT / 'data').glob('attachment-shots*.json')):
        for addition in json.loads(path.read_text(encoding='utf-8-sig')):
            place = by_id[addition['placeId']]
            validate_shots(path, place['name'], addition['shots'])
            existing_names = {s['name'].strip() for s in place['shots']}
            existing_stands = {s['stand'].strip() for s in place['shots']}
            for shot in addition['shots']:
                if shot['name'].strip() in existing_names or shot['stand'].strip() in existing_stands:
                    raise ValueError(f"{path.name}: {place['name']} 已收录 {shot['name']}")
                shot['importBatch'] = True
                place['shots'].append(shot)
                count += 1
            old_urls = {source['url'] for source in place['sources']}
            place['sources'].extend(source for source in addition.get('sources', []) if source['url'] not in old_urls)
            place['quality'] = '详查'
    return count


def apply_angle_reviews(places):
    by_id = {item['id']: item for item in places}
    review_fields = {'referenceUrl', 'referenceLabel', 'referenceType', 'evidenceLevel', 'evidence',
                     'basisUrl', 'basisLabel', 'photoPage', 'caption'}
    review_paths = (ROOT / 'data').glob('angle-review-*.json')
    # Append lesson angles after the earlier reviews to preserve published shot links.
    for path in sorted(review_paths, key=lambda path: (path.name.startswith('angle-review-lessons-'), path.name)):
        for entry in json.loads(path.read_text(encoding='utf-8-sig')):
            place = by_id[entry['placeId']]
            current = {shot['name']: shot for shot in place['shots']}
            for review in entry.get('reviews', []):
                name = review['shotName']
                shot = current[name]
                updates = {key: value for key, value in review.items() if key in review_fields and value}
                if not updates.get('evidence') or not (updates.get('referenceUrl') or updates.get('photoPage') or updates.get('basisUrl')):
                    raise ValueError(f'{path.name}: {place["name"]} 的 {name} 缺少复核说明或来源')
                if shot.get('angleReviewed') or shot.get('referenceUrl') or shot.get('photoPage'):
                    raise ValueError(f'{path.name}: {place["name"]} 的 {name} 已有参考或已复核')
                shot.pop('referenceKind', None)
                shot.update(updates, angleReviewed=True)
            added = entry.get('shots', [])
            if added:
                validate_shots(path, place['name'], [*place['shots'], *added])
                for shot in added:
                    shot['angleAdded'] = True
                place['shots'].extend(added)
                place['quality'] = '详查'


def link_angle_aliases(places):
    path = ROOT / 'data' / 'angle-aliases.json'
    if not path.is_file():
        return
    by_id = {item['id']: item for item in places}
    for alias_id, guide_id in json.loads(path.read_text(encoding='utf-8-sig')).items():
        alias, guide = by_id[alias_id], by_id[guide_id]
        if alias['shots'] or not guide['shots'] or alias['district'] != guide['district']:
            raise ValueError(f'{path.name}: {alias_id} 与 {guide_id} 的机位关联有误')
        alias['angleAliasId'] = guide_id


def build(skip_images):
    CACHE.mkdir(exist_ok=True)
    baseline = published_baseline(make_places())
    expansion = expanded_places(baseline)
    places = baseline + expansion
    ids = set()
    for item in places:
        item['id'] = item.get('id') or '-'.join(lazy_pinyin(item['district'][:-1] + item['name'])).lower()
        item['id'] = re.sub(r'[^a-z0-9]+', '-', item['id']).strip('-')
        unique = item['id']
        index = 2
        while unique in ids:
            unique = f"{item['id']}-{index}"
            index += 1
        ids.add(unique)
        item['id'] = unique
    supplements = add_attachment_shots(places)
    apply_angle_reviews(places)
    link_angle_aliases(places)
    if not skip_images:
        enrich(places)
    for item in places:
        item['nav'] = map_link(item['name'], item['district'])
        for shot in item['shots']:
            shot['nav'] = map_link(item['name'], item['district'], shot)
            if item.get('edition') or shot.get('importBatch') or shot.get('angleAdded'):
                shot['navPrecision'] = ('coordinate' if '/marker?' in shot['nav'] else
                                        'landmark' if shot.get('mapName') else 'place')
    aliases = {p['name']: p['id'] for p in places}
    route_path = ROOT / 'data' / 'routes.json'
    routes = json.loads(route_path.read_text(encoding='utf-8-sig')) if route_path.exists() else []
    for route in routes:
        for stop in route['stops']:
            stop['placeId'] = aliases.get(stop.pop('place', stop['name']), '')
    photos_count = sum(bool(p.get('photo')) for p in places)
    shots = [shot for item in places for shot in item['shots']]
    shot_photos = sum(bool(shot.get('photo')) for shot in shots)
    originals = sum(bool(shot.get('referenceUrl') or shot.get('photoPage')) and not shot.get('photo') for shot in shots)
    prior_expansion = [item for item in expansion if not item.get('newWorkshop')]
    expansion_shots = [shot for item in prior_expansion for shot in item['shots'] if not shot.get('angleAdded')]
    imports = [item for item in expansion if item.get('importBatch')]
    data = {'places': places, 'routes': routes, 'counts': {'places': len(places), 'shots': len(shots),
             'photos': photos_count, 'shotPhotos': shot_photos, 'originals': originals,
             'missing': len(shots) - shot_photos - originals,
             'expansionPlaces': len(prior_expansion), 'expansionShots': len(expansion_shots),
             'expansionWithFive': sum(len(p['shots']) >= 5 for p in expansion),
             'expansionWithTwenty': sum(len(p['shots']) >= 20 for p in expansion),
             'importedPlaces': len(imports),
             'importedShots': sum(not shot.get('angleAdded') for item in imports for shot in item['shots']),
             'attachmentShots': supplements,
             'angleAdded': sum(bool(shot.get('angleAdded')) for shot in shots),
             'angleReviewed': sum(bool(shot.get('angleReviewed')) for shot in shots),
             'angleReviewedWithMedia': sum(bool(shot.get('angleReviewed') and
                 (shot.get('photo') or shot.get('referenceUrl') or shot.get('photoPage'))) for shot in shots),
             'anglePlaces': sum(any(s.get('angleAdded') or s.get('angleReviewed') for s in item['shots'])
                                for item in places),
             'angleAliases': sum('angleAliasId' in item for item in places),
             'workshopPlaces': sum(bool(item.get('newWorkshop')) for item in places),
             'lessonCount': sum('lesson' in shot for shot in shots),
             'lessonPlaces': sum(any('lesson' in shot for shot in item['shots']) for item in places),
             'detailed': sum(p['quality'] == '详查' for p in places)}, 'updated': '2026-12-02'}
    out = DOCS / 'data.json.new'
    out.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    out.replace(DOCS / 'data.json')
    print(data['counts'], dict(collections.Counter(x['district'] for x in places)), flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--skip-images', action='store_true')
    build(parser.parse_args().skip_images)
