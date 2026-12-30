"use strict";
// Track order runs from the top of each drawing to the bottom. For numbered
// yards keep that order without reflecting the two approaches. Group nodes by
// their track tangent within 500 m of the station, before any line splits.
// Each entry gives the labels and the adjacent routing nodes on the same side.
const yardApproaches = {
  武汉:     [["咸宁北·肖马杨", "横店东·丹水池"], ["咸宁北向", "肖马杨"], ["横店东", "丹水池"]],
  汉口:     [["后湖·丹水池", "汉西·新墩"], ["后湖", "丹水池"], ["汉西", "新墩"]],
  武昌:     [["余家湾", "汉阳"], ["咸宁向", "南湖东", "武汉东"], ["汉西"]],
  武汉东:   [["武昌·汤逊湖", "武昌东·花山所"], ["武昌", "南湖东", "汤逊湖"], ["武昌东", "花山所", "何刘"]],
  后湖:     [["金银潭", "汉口"], ["金银潭"], ["汉口"]],
  金银潭:   [["盘龙城", "后湖"], ["盘龙城"], ["后湖"]],
  盘龙城:   [["天河机场", "金银潭"], ["天河机场"], ["金银潭"]],
  天河机场: [["天河街", "盘龙城"], ["天河街"], ["盘龙城"]],
  天河街:   [["孝感东", "天河机场"], ["孝感东向"], ["天河机场"]],
  花山南:   [["花山所", "左岭"], ["花山所"], ["左岭"]],
  左岭:     [["花山南", "葛店南"], ["花山南"], ["葛店南向"]],
  南湖东:   [["武昌", "武汉东·汤逊湖"], ["武昌"], ["武汉东", "汤逊湖"]],
  汤逊湖:   [["庙山", "南湖东·武汉东"], ["庙山"], ["南湖东", "武汉东"]],
  庙山:     [["普安", "汤逊湖"], ["普安"], ["汤逊湖"]],
  普安:     [["纸坊东", "庙山"], ["纸坊东"], ["庙山"]],
  纸坊东:   [["乌龙泉南", "普安"], ["乌龙泉南"], ["普安"]],
  乌龙泉南: [["土地堂东", "纸坊东"], ["土地堂东"], ["纸坊东"]],
  土地堂东: [["山坡东", "乌龙泉南"], ["山坡东"], ["乌龙泉南"]],
  山坡东:   [["土地堂东", "咸宁南"], ["土地堂东"], ["咸宁南向"]]
};

function yardEnds(name) {
  return yardApproaches[name]?.[0] || ["", ""];
}

function yardDirections({name, prev, next}) {
  const [,left,right] = yardApproaches[name] || [null, [], []];
  const side = node => left.includes(node) ? -1 : right.includes(node) ? 1 : 0;
  // Incoming movement points away from its entry end. A same-end departure
  // reverses the train, including moves between two different branches.
  const arrive = -side(prev), depart = side(next);
  return {arrive:arrive || depart || 1, depart:depart || arrive || 1};
}

// A lane is the path on the drawing. A through train never reserves a platform.
function passageRoute(station,pass) {
  const {name,layout}=station,{from,to}=pass;
  const {arrive,depart}=yardDirections({name,prev:from,next:to});
  if(arrive!==depart)throw Error(name+" 通过进路折返 "+pass.code);
  const via=(lane,route)=>({...pass,name,lane,route,dir:depart});
  if(!pass.inside)return via(depart>0?"out+":"out-","京广正线 · 汉口北侧");
  const pair=(a,b)=>from===a&&to===b||from===b&&to===a;
  if(name==="武汉"&&pair("咸宁北向","横店东")){
    return to==="横店东"?via("7","京广高速上行 · 7 道"):via("8","京广高速下行 · 8 道");
  }
  if(name==="汉口"&&pair("汉西","后湖")){
    return to==="后湖"?via("16","城际场 · 18 道"):via("15","城际场 · 17 道");
  }
  if(name==="武昌"&&pair("汉西","南湖东")){
    return to==="汉西"?via("jg-up","京广上行 · Ⅱ 道"):via("jg-down","京广下行 · Ⅰ 道");
  }
  if(name==="武汉东"){
    if(pair("何刘","武昌"))return via(to==="何刘"?"south-east":"south-west","普速场 · 武昌南环线");
    if(pair("花山所","南湖东"))return via(to==="南湖东"?"4":"3","城际场 · 余花联络线");
  }
  const lane=(layout.throughToward||layout.toward)?.[to];
  if(lane){
    return via(lane,layout.numbered?"正线 · "+lane+" 台旁":"正线 · 暂编 "+lane+" 侧");
  }
  throw Error(name+" 缺少通过进路 "+from+" → "+to);
}

if (typeof module !== "undefined") module.exports = {yardDirections, yardEnds, passageRoute};
