import{p as at}from"./chunk-JWPE2WC7-fmDInv_W.js";import{f as rt,h as nt,g as it,b as ot,e as st,d as lt,_ as d,l as B,n as ct,c as pt,s as ut,p as dt,a as gt,k as ht,j as ft}from"./chunk-KQW6MTUR-C9orJwy6.js";import{p as mt}from"./cynefin-EF2NZ3EQ-BeJjXwXi.js";import{c as T,t as G,a as vt,d as q}from"./step-CbUrjqEN.js";import{o as xt}from"./ordinal-BCPUnjIF.js";import"./logo-BWKVBTdh.js";import"./vendor-react-DQsF4KPt.js";import"./vendor-icons-ClxterlH.js";import"./locale-en-CrjGPAdY.js";import"./engine-rail-Ra16gfvY.js";import"./inbox-u3qnbKLq.js";import"./move-changes-lo0RU5mo.js";import"./phone-link-Cy-AOp4_.js";import"./usage-1VntqpUh.js";import"./office-limits-DRo5yXuq.js";import"./glass-popup--neX2N4X.js";import"./SiteFrame-BQbq0wLi.js";import"./vendor-markdown-D2nRv8Y-.js";import"./colors-D5oZWyhW.js";import"./mascot-BUlxmCy9.js";import"./Avatar-BY8RTZDD.js";import"./UndoToast-CU9e-1rU.js";import"./init-C2nQZlP5.js";import"./connector-poll-BzTDaH8m.js";import"./AdminOnly-BOWZ6G3I.js";function St(t,n){return n<t?-1:n>t?1:n>=t?0:NaN}function yt(t){return t}function wt(){var t=yt,n=St,y=null,b=T(0),l=T(G),g=T(0);function i(e){var r,s=(e=vt(e)).length,h,w,$=0,f=new Array(s),o=new Array(s),D=+b.apply(this,arguments),E=Math.min(G,Math.max(-G,l.apply(this,arguments)-D)),k,L=Math.min(Math.abs(E)/s,g.apply(this,arguments)),p=L*(E<0?-1:1),A;for(r=0;r<s;++r)(A=o[f[r]=r]=+t(e[r],r,e))>0&&($+=A);for(n!=null?f.sort(function(M,m){return n(o[M],o[m])}):y!=null&&f.sort(function(M,m){return y(e[M],e[m])}),r=0,w=$?(E-s*p)/$:0;r<s;++r,D=k)h=f[r],A=o[h],k=D+(A>0?A*w:0)+p,o[h]={data:e[h],index:r,value:A,startAngle:D,endAngle:k,padAngle:L};return o}return i.value=function(e){return arguments.length?(t=typeof e=="function"?e:T(+e),i):t},i.sortValues=function(e){return arguments.length?(n=e,y=null,i):n},i.sort=function(e){return arguments.length?(y=e,n=null,i):y},i.startAngle=function(e){return arguments.length?(b=typeof e=="function"?e:T(+e),i):b},i.endAngle=function(e){return arguments.length?(l=typeof e=="function"?e:T(+e),i):l},i.padAngle=function(e){return arguments.length?(g=typeof e=="function"?e:T(+e),i):g},i}var At=ft.pie,I={sections:new Map,showData:!1},F=I.sections,V=I.showData,Ct=structuredClone(At),$t=d(()=>structuredClone(Ct),"getConfig"),Dt=d(()=>{F=new Map,V=I.showData,ht()},"clear"),Tt=d(({label:t,value:n})=>{if(n<0)throw new Error(`"${t}" has invalid value: ${n}. Negative values are not allowed in pie charts. All slice values must be >= 0.`);F.has(t)||(F.set(t,n),B.debug(`added new section: ${t}, with value: ${n}`))},"addSection"),bt=d(()=>F,"getSections"),kt=d(t=>{V=t},"setShowData"),zt=d(()=>V,"getShowData"),J={getConfig:$t,clear:Dt,setDiagramTitle:lt,getDiagramTitle:st,setAccTitle:ot,getAccTitle:it,setAccDescription:nt,getAccDescription:rt,addSection:Tt,getSections:bt,setShowData:kt,getShowData:zt},Et=d((t,n)=>{at(t,n),n.setShowData(t.showData),t.sections.map(n.addSection)},"populateDb"),Mt={parse:d(async t=>{const n=await mt("pie",t);B.debug(n),Et(n,J)},"parse")},Rt=d(t=>`
  .pieCircle{
    stroke: ${t.pieStrokeColor};
    stroke-width : ${t.pieStrokeWidth};
    opacity : ${t.pieOpacity};
  }
  .pieCircle.highlighted{
    scale: 1.05;
    opacity: 1;
  }
  .pieCircle.highlightedOnHover:hover{
    transition-duration: 250ms;
    scale: 1.05;
    opacity: 1;
  }
  .pieOuterCircle{
    stroke: ${t.pieOuterStrokeColor};
    stroke-width: ${t.pieOuterStrokeWidth};
    fill: none;
  }
  .pieTitleText {
    text-anchor: middle;
    font-size: ${t.pieTitleTextSize};
    fill: ${t.pieTitleTextColor};
    font-family: ${t.fontFamily};
  }
  .slice {
    font-family: ${t.fontFamily};
    fill: ${t.pieSectionTextColor};
    font-size:${t.pieSectionTextSize};
    // fill: white;
  }
  .legend text {
    fill: ${t.pieLegendTextColor};
    font-family: ${t.fontFamily};
    font-size: ${t.pieLegendTextSize};
  }
`,"getStyles"),Lt=Rt,Wt=d(t=>{const n=[...t.values()].reduce((l,g)=>l+g,0),y=[...t.entries()].map(([l,g])=>({label:l,value:g})).filter(l=>l.value/n*100>=1);return wt().value(l=>l.value).sort(null)(y)},"createPieArcs"),_t=d((t,n,y,b)=>{B.debug(`rendering pie chart
`+t);const l=b.db,g=ct(),i=pt(l.getConfig(),g.pie),e=40,r=18,s=4,h=450,w=h,$=ut(n),f=$.append("g");f.attr("transform","translate("+w/2+","+h/2+")");const{themeVariables:o}=g;let[D]=dt(o.pieOuterStrokeWidth);D??=2;const E=i.legendPosition,k=i.textPosition,L=i.donutHole>0&&i.donutHole<=.9?i.donutHole:0,p=Math.min(w,h)/2-e,A=q().innerRadius(L*p).outerRadius(p),M=q().innerRadius(p*k).outerRadius(p*k),m=f.append("g");m.append("circle").attr("cx",0).attr("cy",0).attr("r",p+D/2).attr("class","pieOuterCircle");const W=l.getSections(),K=Wt(W),Q=[o.pie1,o.pie2,o.pie3,o.pie4,o.pie5,o.pie6,o.pie7,o.pie8,o.pie9,o.pie10,o.pie11,o.pie12];let H=0;W.forEach(a=>{H+=a});const j=K.filter(a=>(a.data.value/H*100).toFixed(0)!=="0"),N=xt(Q).domain([...W.keys()]);m.selectAll("mySlices").data(j).enter().append("path").attr("d",A).attr("fill",a=>N(a.data.label)).attr("class",a=>{let c="pieCircle";return i.highlightSlice==="hover"?c+=" highlightedOnHover":i.highlightSlice===a.data.label&&(c+=" highlighted"),c}),m.selectAll("mySlices").data(j).enter().append("text").text(a=>(a.data.value/H*100).toFixed(0)+"%").attr("transform",a=>"translate("+M.centroid(a)+")").style("text-anchor","middle").attr("class","slice");const Y=f.append("text").text(l.getDiagramTitle()).attr("x",0).attr("y",-400/2).attr("class","pieTitleText"),R=[...W.entries()].map(([a,c])=>({label:a,value:c})),C=f.selectAll(".legend").data(R).enter().append("g").attr("class","legend");C.append("rect").attr("width",r).attr("height",r).style("fill",a=>N(a.label)).style("stroke",a=>N(a.label)),C.append("text").attr("x",r+s).attr("y",r-s).text(a=>l.getShowData()?`${a.label} [${a.value}]`:a.label);const z=Math.max(...C.selectAll("text").nodes().map(a=>a?.getBoundingClientRect().width??0));let _=h,O=w+e;const u=r+s,P=R.length*u;switch(E){case"center":C.attr("transform",(a,c)=>{const v=u*R.length/2,x=-z/2-(r+s),S=c*u-v;return"translate("+x+","+S+")"});break;case"top":_+=P,C.attr("transform",(a,c)=>{const v=p,x=-z/2-(r+s),S=c*u-v;return`translate(${x}, ${S})`}),m.attr("transform",()=>`translate(0, ${P+u})`);break;case"bottom":_+=P,C.attr("transform",(a,c)=>{const v=-p-u,x=-z/2-(r+s),S=c*u-v;return"translate("+x+","+S+")"});break;case"left":O+=r+s+z,C.attr("transform",(a,c)=>{const v=u*R.length/2,x=-p-(r+s),S=c*u-v;return"translate("+x+","+S+")"}),m.attr("transform",()=>`translate(${z+r+s}, 0)`);break;default:O+=r+s+z,C.attr("transform",(a,c)=>{const v=u*R.length/2,x=12*r,S=c*u-v;return"translate("+x+","+S+")"});break}const U=Y.node()?.getBoundingClientRect().width??0,tt=w/2-U/2,et=w/2+U/2,X=Math.min(0,tt),Z=Math.max(O,et)-X;$.attr("viewBox",`${X} 0 ${Z} ${_}`),gt($,_,Z,i.useMaxWidth)},"draw"),Ft={draw:_t},ce={parser:Mt,db:J,renderer:Ft,styles:Lt};export{ce as diagram};
