# 武汉枢纽 · 第三方资料与许可

本项目免费提供计划运行回放。[MIT 许可](LICENSE)适用于项目自主编写的程序。时刻表、车辆与站场资料、地图和第三方图标沿用各自的使用条件。源码、离线包、界面截图和导出文件中的相关内容也遵循这个区分。

## 客运时刻和站台

- [RailGo 数据服务](https://api.railgo.dev/)用于核对部分车次、站台和车型。使用相关信息时请在显著位置保留来源和链接。请遵守服务条款，不提供接口转发、收费数据服务，也不以数据本身直接牟利。
- [车次罗盘 · et4f/train-compass](https://github.com/et4f/train-compass)提供逐日开行和时刻资料。此处对区域内行程进行筛选，统一跨日时刻、站名和方向，保留[上游 MIT 许可及数据说明](sources/train-compass-LICENSE.txt)。

  > 数据说明：data/app.json 中的列车时刻来自中国铁路 12306 公开发布的时刻表，
  > 仅作出行参考，与 12306 无任何关联。转载或再分发本数据时请保留此说明。

- [中国铁路全景 · linkboyx/railway-panorama](https://github.com/linkboyx/railway-panorama)的开行索引用于交叉比对。请依照来源要求，仅作个人学习和研究，避免商业使用和高频抓取。
- [全国铁路 GTFS · Jeremy Gao / wensimehrp](https://github.com/wensimehrp/chinese-railway-gtfs)按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 提供。项目按运行日与区域筛选比对，处理跨日列车、车次变更和差异。仓库内的 GTFS 为本项目重新生成的区域数据，各组成资料仍按相应来源使用。

[历史数据说明](docs/历史时刻表.md)和[本地更新说明](docs/本地更新.md)记录了数据版本、覆盖范围和核对方法。公开时刻可能调整，出行请以铁路部门和车站公告为准。

## 车辆与站场

- [Open CRH Tracker](https://crh.lihugang.top/docs/api) 和 [Rail.re](https://rail.re/)用于按日期比对交路、车型和编组。[去哪儿火车票](https://train.qunar.com/)的车厢信息仅供非商业核对，相关内容权利归原权利人所有，参见[去哪儿网服务协议](https://user.qunar.com/rules.html)。
- [中国动车组](https://www.china-emu.cn/)用于核对车长、车辆数和站场参数。具体型号与原始页面见[参数表](sources/stock-dimensions.json)。依据[网站声明](https://www.china-emu.cn/About/Agreement/)，除特别标明外，其文字资料及相应改编内容按 [CC BY-NC-SA 3.0 中国大陆](https://creativecommons.org/licenses/by-nc-sa/3.0/cn/) 提供。项目归纳参数、换算图示长度，自行绘制列车和站场，未收录该站摄影或绘画作品。
- [车型与编组](docs/车型与编组.md)说明实录、参考与待核的区别。停车位置、占用时段和车体图形均为回放示意。

## 底图和线路

地理数据 © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)，依照 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 提供。使用 [Geofabrik 湖北提取数据](https://download.geofabrik.de/asia/china/hubei/index.html)及[本地轨道摘录](sources/osm-rail-20261226.zip)，按区域裁剪、筛选地物、简化几何并连接轨道。

源自 OSM 的衍生数据库，包括相应底图、线路几何和导出数据中的相关几何，继续依照 ODbL 1.0 提供。可在仓库中取得[地图数据](web/land.js)、[底图处理说明](docs/底图来源.md)及[处理工具](tools/)。公开使用地图时请保留署名和许可链接。

## 货运和界面

- [EUAIRC 国际物流开放数据](https://www.euairc.com/open-data/)的中欧班列班期按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 提供。本项目筛选本地班次、统一站名并提取到发时刻。其他货运事件按公开报道提取时间、地点及列车信息，见[逐条来源](web/freight-data.js)和[货运回放说明](docs/货运回放.md)。
- [Lucide](https://lucide.dev/) 图标及其所含的 Feather 图标保留[原始版权和许可文本](web/lucide-LICENSE.txt)。

## 再使用

发布或修改时请随附相关署名、原许可和修改说明。部分公开查询服务没有给出其全部数据的开放再分发许可。本项目只整理与区域回放、核验有关的记录，不包含浏览器配置或请求缓存。需要复用资料、批量查询或商用时，请先核查相应来源的最新条款，按需取得授权。任何来源均未为本项目背书。
