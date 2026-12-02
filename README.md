# 穗影 · 广州摄影图鉴

[打开广州摄影图鉴](https://suliaosrc.github.io/guangzhou-photo-atlas/) · [下载 Excel](https://suliaosrc.github.io/guangzhou-photo-atlas/guangzhou-photo-atlas.xlsx)

图鉴覆盖广州 11 区。地点页标明可用的实拍、原始参考和站位细节。仅有地点资料的记录标为「资料索引」。原图页保留作者和单图许可，园区开放、交通、花况和灯光以现场安排为准。

在地点索引可按「有小红书原帖」和「有抖音原帖」分别查找，也可按收录批次或本轮机位更新筛选。长攻略的机位目录可直达单条，分享链接和 Excel 里的机位链接也支持直接跳转。机位复核用 `data/angle-review-*.json` 补充已发布站位的参考出处，新增站位接在各地点原有机位之后。

「摄影练习」按构图、光线、运动和故事提供现场对照与自检。网页和 Excel 的练习表都从机位记录的 `lesson` 字段生成。

GitHub Pages 读取 `main` 分支的 `docs/`。编辑 `data/` 中的地点和路线后，在项目根目录生成网站数据和表格。

```powershell
python scripts/catalog.py
node scripts/workbook.mjs
python scripts/workbook-links.py
python -m http.server 8765 --directory docs
```

目录生成使用 Python 的 Beautiful Soup、openpyxl、PyMuPDF、Requests、Pillow 和 pypinyin。Excel 生成使用 `@oai/artifact-tool`。
