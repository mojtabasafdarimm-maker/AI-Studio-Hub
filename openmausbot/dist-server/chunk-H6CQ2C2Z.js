import { createRequire as __ombCreateRequire } from "node:module";
const require = __ombCreateRequire(import.meta.url);
import{DATA_LIMITS}from"./chunk-S7SILQ2G.js";import{DataFailure}from"./chunk-UW4AVMLV.js";var CHART_SQL_LIMIT=DATA_LIMITS.chartMaxMarks+1,TOP_N_DEFAULT=20,BINS_DEFAULT=30,TIME_BUCKETS_TARGET=500,M4_WIDTH=800,SAMPLE_SEED=42;function columnClass(type){let t=type.trim().toUpperCase();return t.includes("[")||/^(STRUCT|MAP|LIST|UNION)\b/.test(t)?"categorical":t==="BOOLEAN"||t==="BOOL"?"boolean":/^(DATE|TIMESTAMP)/.test(t)?"temporal":/^(U?TINYINT|U?SMALLINT|U?INTEGER|U?INT\d*|U?BIGINT|U?HUGEINT|FLOAT|REAL|DOUBLE|DECIMAL|NUMERIC)\b/.test(t)?"numeric":"categorical"}var quoteIdentifier=name=>`\
"${name.replaceAll('"','""')}"`,CHART_TYPES=new Set(["bar","line","area","scatter","histogram","pie","heatmap"]),AGGS=new Set(["count","sum","avg","min","max","median"]),SORTS=new Set(["x","-x","y","-y"]),TIME_UNITS={hour:"INTERVAL 1 HOUR",day:"INTERVAL 1 DAY",week:"INTERVAL 1 WEEK",month:"INTERVAL 1 MONTH",quarter:"INTERVAL 3 MONTH",year:"INTERVAL 1 YEAR"},IDENTIFIER=String.raw`(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)`,FROM_TARGET=new RegExp(`^(?:\\([\\s\\S]+\\)|${IDENTIFIER}(?:\\.${IDENTIFIER}\
){0,2})$`);function fail(message,extra={}){throw new DataFailure({code:"spec_invalid",message,...extra})}function candidatesFor(name,columns){let needle=name.toLowerCase(),score=c=>{let h=c.toLowerCase();return h===needle?0:h.includes(needle)||needle.includes(h)?1:h[0]===needle[0]?2:3};return columns.map(c=>c.name).sort((a,b)=>score(a)-score(b)||a.localeCompare(b)).slice(0,8)}function resolve(role,name,columns){(typeof name!="string"||name.length===0)&&fail(`${role} must name a column`);let column=columns.
find(c=>c.name===name);if(!column){let candidates=candidatesFor(name,columns);fail(`Column "${name}" (${role}) is not in the result`,{hint:candidates.length?`Columns: ${candidates.join(", ")}`:"The result has no columns",candidates})}return{column,cls:columnClass(column.type),id:`src.${quoteIdentifier(column.name)}`}}var vegaType=c=>c.cls==="numeric"?"quantitative":c.cls==="temporal"?"temporal":"nominal",TIME_AXIS={formatType:"time",format:{year:"%Y",quarter:"%b",month:"%b",week:"%b %-d",date:"%\
b %-d",hours:"%-I %p",minutes:"%-I:%M %p",seconds:"%-I:%M:%S",milliseconds:"%-I:%M:%S.%L"}};function categorical(x,channel,spec){let sort=spec.sort==="-x"?"descending":spec.sort==="y"||spec.sort==="-y"?spec.sort:void 0;return{expr:`CAST(${x.id} AS VARCHAR)`,encoding:{field:channel,type:"nominal",title:x.column.name,...sort?{sort}:{}},tooltip:[{field:channel,type:"nominal",title:x.column.name}],reduction:{method:"group",note:`grouped by ${x.column.name}`}}}var INTEGER_TYPE=/^U?(TINYINT|SMALLINT|INTEGER|INT\d*|BIGINT|HUGEINT)$/;
function binned(x,channel,bins,bars){let v=`CAST(${x.id} AS DOUBLE)`,whole=INTEGER_TYPE.test(x.column.type.trim().toUpperCase()),width=whole?`greatest(1, ceil((max(${v}) - min(${v}) + 1) / ${bins}))`:`CASE WHEN max(${v}) = min(${v}) THEN 1 ELSE (max(${v}) - min(${v})) / ${bins} END`,cte={name:`bins_${channel}`,body:`
  SELECT min(${v}) AS lo,
         ${width} AS width
  FROM src
  WHERE isfinite(${v})
`},bin=`CASE WHEN isfinite(${v}) THEN least(floor((${v} - ${cte.name}.lo) / ${cte.name}.width), ${bins-1}) ELSE NULL END`,start=`${cte.name}.lo + ${bin} * ${cte.name}.width`,end=`${channel}2`;return bars?{expr:start,end:{channel:end,expr:`${cte.name}.lo + (${bin} + 1) * ${cte.name}.width`},cte,encoding:{field:channel,type:"quantitative",title:x.column.name,bin:"binned",...whole?{axis:{format:"d"}}:{}},endEncoding:{field:end},tooltip:[{field:channel,type:"quantitative",title:`${x.column.name} fro\
m`,format:".4~g"},{field:end,type:"quantitative",title:"to",format:".4~g"}],reduction:{method:"bins",note:`${bins} equal-width bins of ${x.column.name}`}}:{expr:`${start} + ${cte.name}.width / 2`,cte,encoding:{field:channel,type:"quantitative",title:x.column.name},tooltip:[{field:channel,type:"quantitative",title:x.column.name,format:".4~g"}],reduction:{method:"bins",note:`${bins} equal-width bins of ${x.column.name}`}}}function timeBucketed(x,channel,spec,bars){let isDate=x.column.type.trim().toUpperCase()===
"DATE",unit,cte;if(spec.timeUnit)unit=TIME_UNITS[spec.timeUnit];else{cte={name:`span_${channel}`,body:""},unit=`${cte.name}.unit`;let whens=[{interval:"INTERVAL 1 HOUR",seconds:3600,next:86400},{interval:"INTERVAL 1 DAY",seconds:86400,next:7*86400},{interval:"INTERVAL 1 WEEK",seconds:604800,next:28*86400},{interval:"INTERVAL 1 MONTH",seconds:2629800,next:89*86400},{interval:"INTERVAL 3 MONTH",seconds:7889400,next:365*86400}].filter(({interval})=>!(isDate&&interval==="INTERVAL 1 HOUR")).map(({interval,
seconds,next})=>`    WHEN span <= ${TIME_BUCKETS_TARGET*seconds} AND step < ${next} THEN ${interval}`).join(`
`);cte.body=`
  SELECT CASE
${whens}
    ELSE INTERVAL 1 YEAR END AS unit
  FROM (
    SELECT epoch(max(v) - min(v)) AS span, coalesce(min(gap), 0) AS step
    FROM (
      SELECT v, epoch(v - lag(v) OVER (ORDER BY v)) AS gap
      FROM (SELECT DISTINCT CAST(${x.id} AS TIMESTAMP) AS v FROM src WHERE ${x.id} IS NOT NULL)
    )
  )
`}let bucket=`time_bucket(${unit}, ${x.id})`,end=`${channel}2`,unitNote=spec.timeUnit?`by ${spec.timeUnit}`:`by hour, day, week, month, quarter or year, whichever keeps under ${TIME_BUCKETS_TARGET} buckets`;return{expr:bucket,...bars?{end:{channel:end,expr:`${bucket} + ${unit}`},endEncoding:{field:end}}:{},cte,encoding:{field:channel,type:"temporal",title:x.column.name,axis:TIME_AXIS},tooltip:[{field:channel,type:"temporal",title:x.column.name}],reduction:{method:"timeBucket",note:`${x.column.name}\
 bucketed ${unitNote}`}}}function dimension(x,channel,spec,bars){return x.cls==="numeric"?binned(x,channel,spec.bins??BINS_DEFAULT,bars):x.cls==="temporal"?timeBucketed(x,channel,spec,bars):categorical(x,channel,spec)}function measure(spec,y){let agg=spec.agg??(y?"sum":"count");return agg==="count"?y?{expr:`count(${y.id})`,title:`count of ${y.column.name}`,type:"quantitative"}:{expr:"count(*)",title:"count",type:"quantitative"}:(y||fail(`agg "${agg}" needs y`,{hint:"Name the column to aggregate \
in y, or drop agg to count rows"}),agg==="min"||agg==="max"?(y.cls!=="numeric"&&y.cls!=="temporal"&&fail(`agg "${agg}" needs a numeric or date y; "${y.column.name}" is ${y.column.type}`,{hint:"Use count, or pick a numeric or date column"}),{expr:`${agg}(${y.id})`,title:`${agg}(${y.column.name})`,type:vegaType(y)}):(y.cls!=="numeric"&&fail(`agg "${agg}" needs a numeric y; "${y.column.name}" is ${y.column.type}`,{hint:"Use count, min or max, or pick a numeric column"}),{expr:`${agg}(${y.id})`,title:`${agg}\
(${y.column.name})`,type:"quantitative"}))}function colorEncoding(color){return{field:"color",type:vegaType(color),title:color.column.name}}function vegaLiteSpec(mark,encoding,tooltip){let ranged=mark==="bar"&&encoding.x2!==void 0;return{$schema:"https://vega.github.io/schema/vega-lite/v6.json",width:"container",height:280,data:{name:"table"},mark:ranged?{type:mark,orient:"vertical"}:{type:mark},encoding:{...encoding,tooltip}}}var money=",.4~g";function checkSpec(spec){(!spec||typeof spec!="obje\
ct")&&fail("chart must be an object"),CHART_TYPES.has(spec.type)||fail(`chart.type must be one of ${[...CHART_TYPES].join(", ")}`),spec.agg!==void 0&&!AGGS.has(spec.agg)&&fail(`chart.agg must be one of ${[...AGGS].join(", ")}`),spec.sort!==void 0&&!SORTS.has(spec.sort)&&fail(`chart.sort must be one of ${[...SORTS].join(", ")}`),spec.timeUnit!==void 0&&!(spec.timeUnit in TIME_UNITS)&&fail(`chart.timeUnit must be one of ${Object.keys(TIME_UNITS).join(", ")}`);for(let key of["limit","bins"]){let value=spec[key];
value!==void 0&&(!Number.isInteger(value)||value<1||value>DATA_LIMITS.chartMaxMarks)&&fail(`chart.${key} must be a whole number from 1 to ${DATA_LIMITS.chartMaxMarks}`)}spec.stack!==void 0&&typeof spec.stack!="boolean"&&fail("chart.stack must be true or false")}function topNCtes(xExpr,measureExpr,n){return[{name:"kept",body:`
  SELECT ${xExpr} AS x
  FROM src
  GROUP BY ALL
  ORDER BY ${measureExpr} DESC NULLS LAST, x
  LIMIT ${n}
`},{name:"other_bucket",body:`
  SELECT label
  FROM (
    SELECT i, CASE WHEN i = 0 THEN 'other' ELSE 'other (' || CAST(i + 1 AS VARCHAR) || ')' END AS label
    FROM range(${n+1}) candidates(i)
  ) labels
  WHERE NOT EXISTS (SELECT 1 FROM kept WHERE x = label)
  ORDER BY i
  LIMIT 1
`}]}function foldToOther(xExpr){return`CASE WHEN ${xExpr} IN (SELECT x FROM kept) THEN ${xExpr} ELSE (SELECT label FROM other_bucket) END`}function planCartesian(spec,x,y,color){let bars=spec.type==="bar"||spec.type==="histogram",mark=bars?"bar":spec.type;if(!bars&&x.cls==="temporal"&&y&&y.cls==="numeric"&&!spec.agg&&!spec.timeUnit)return planM4(x,y,color,mark);let m=measure(spec,y),dim=dimension(x,"x",spec,bars),ctes=dim.cte?[dim.cte]:[],xExpr=dim.expr,reduction=dim.reduction;if(x.cls==="catego\
rical"||x.cls==="boolean"){let n=spec.limit??TOP_N_DEFAULT;ctes.push(...topNCtes(xExpr,m.expr,n)),xExpr=foldToOther(xExpr),reduction={method:"topN",note:`top ${n} of ${x.column.name} by ${m.title}, the rest grouped separately`}}let selects=[`${xExpr} AS x`];dim.end&&selects.push(`${dim.end.expr} AS ${dim.end.channel}`),color&&selects.push(`CAST(${color.id} AS VARCHAR) AS color`),selects.push(`${m.expr} AS y`);let from=dim.cte?`src, ${dim.cte.name}`:"src",orderBy=spec.sort==="-y"?"y DESC":spec.sort===
"y"?"y":spec.sort==="-x"?"x DESC":"x",body=`SELECT ${selects.join(`,
       `)}
FROM ${from}
GROUP BY ALL
ORDER BY ${orderBy}`,yEncoding={field:"y",type:m.type,title:m.title},encoding={x:dim.encoding,y:yEncoding};dim.endEncoding&&(encoding.x2=dim.endEncoding);let tooltip=[...dim.tooltip];return color&&(encoding.color={field:"color",type:"nominal",title:color.column.name},tooltip.push({field:"color",type:"nominal",title:color.column.name}),spec.stack===!1&&(yEncoding.stack=null,bars&&(x.cls==="categorical"||x.cls==="boolean")?encoding.xOffset={field:"color"}:mark!=="line"&&(encoding.opacity={value:.6})),
reduction={...reduction,note:`${reduction.note}, by ${color.column.name}`}),tooltip.push({field:"y",type:m.type,title:m.title,...m.type==="quantitative"?{format:money}:{}}),{ctes,body,vegaLite:vegaLiteSpec(mark,encoding,tooltip),reduction}}function planM4(x,y,color,mark){let t=`epoch_ms(CAST(${x.id} AS TIMESTAMP))`,partition=color?"px, color":"px",selects=[`${x.id} AS x`,`CAST(${y.id} AS DOUBLE) AS y`];color&&selects.push(`CAST(${color.id} AS VARCHAR) AS color`);let ctes=[{name:"span",body:`
  SELECT min(${t}) AS t0, max(${t}) AS t1
  FROM src
  WHERE ${x.id} IS NOT NULL AND ${y.id} IS NOT NULL
`},{name:"px",body:`
  SELECT least(floor(${M4_WIDTH} * (${t} - span.t0) / greatest(span.t1 - span.t0, 1)), ${M4_WIDTH-1}) AS px,
         ${selects.join(`,
         `)}
  FROM src, span
  WHERE ${x.id} IS NOT NULL AND ${y.id} IS NOT NULL
`}],windows=["ORDER BY x","ORDER BY x DESC","ORDER BY y, x","ORDER BY y DESC, x"].map(order=>`row_number() OVER (PARTITION BY ${partition} ${order}) = 1`).join(`
     OR `),body=`SELECT x, y${color?", color":""}
FROM px
QUALIFY ${windows}
ORDER BY ${color?"color, x":"x"}`,encoding={x:{field:"x",type:"temporal",title:x.column.name,axis:TIME_AXIS},y:{field:"y",type:"quantitative",title:y.column.name,...mark==="area"?{stack:null}:{}}},tooltip=[{field:"x",type:"temporal",title:x.column.name},{field:"y",type:"quantitative",title:y.column.name,format:money}];return color&&(encoding.color=colorEncoding(color),tooltip.push({field:"color",type:"nominal",title:color.column.name})),{ctes,body,vegaLite:vegaLiteSpec(mark,encoding,tooltip),reduction:{
method:"m4",note:`M4: first, last, lowest and highest ${y.column.name} per pixel column at ${M4_WIDTH} px${color?`, by ${color.column.name}`:""}`}}}function planPie(spec,x,y){let m=measure(spec,y),n=spec.limit??TOP_N_DEFAULT,xExpr=`CAST(${x.id} AS VARCHAR)`,ctes=topNCtes(xExpr,m.expr,n),folded=foldToOther(xExpr),orderBy=spec.sort==="y"?"y":spec.sort==="-x"?"x DESC":spec.sort==="x"?"x":"y DESC",categoryOrder=spec.sort==="x"||spec.sort==="-x",body=`SELECT ${folded} AS x,
       ${m.expr} AS y
FROM src
GROUP BY ALL
ORDER BY ${orderBy}`,encoding={theta:{field:"y",type:"quantitative",title:m.title},color:{field:"x",type:"nominal",title:x.column.name},order:{field:categoryOrder?"x":"y",type:categoryOrder?"nominal":"quantitative",sort:spec.sort==="x"||spec.sort==="y"?"ascending":"descending"}},tooltip=[{field:"x",type:"nominal",title:x.column.name},{field:"y",type:"quantitative",title:m.title,format:money}];return{ctes,body,vegaLite:vegaLiteSpec("arc",encoding,tooltip),reduction:{method:"topN",note:`top ${n} o\
f ${x.column.name} by ${m.title}, the rest grouped separately`}}}function planScatter(x,y,color,size){y||fail("scatter needs y",{hint:"Name the column for the y axis"}),size&&size.cls!=="numeric"&&fail(`size needs a numeric column; "${size.column.name}" is ${size.column.type}`);let selects=[`${x.id} AS x`,`${y.id} AS y`];color&&selects.push(`${color.id} AS color`),size&&selects.push(`${size.id} AS size`);let required=[x,y].filter(axis=>axis.cls==="numeric"||axis.cls==="temporal"),source=required.
length?`(SELECT * FROM src WHERE ${required.map(axis=>`${axis.id} IS NOT NULL`).join(" AND ")}) AS src`:"src",body=`SELECT ${selects.join(`,
       `)}
FROM ${source} USING SAMPLE reservoir(${DATA_LIMITS.chartMaxMarks} ROWS) REPEATABLE (${SAMPLE_SEED})`,encoding={x:{field:"x",type:vegaType(x),title:x.column.name},y:{field:"y",type:vegaType(y),title:y.column.name}},tooltip=[{field:"x",type:vegaType(x),title:x.column.name},{field:"y",type:vegaType(y),title:y.column.name}];return color&&(encoding.color=colorEncoding(color),tooltip.push({field:"color",type:vegaType(color),title:color.column.name})),size&&(encoding.size={field:"size",type:"quantitat\
ive",title:size.column.name},tooltip.push({field:"size",type:"quantitative",title:size.column.name})),{ctes:[],body,vegaLite:vegaLiteSpec("point",encoding,tooltip),reduction:{method:"sample",note:`reservoir sample of up to ${DATA_LIMITS.chartMaxMarks.toLocaleString("en-US")} rows (seed ${SAMPLE_SEED})`}}}function planHeatmap(spec,x,y,color){color||fail("heatmap needs color: the column for the second axis",{hint:"x and color are the two axes; y (or count) colours the cells"});let m=measure(spec,y),
unsorted={...spec,sort:void 0},dx=dimension(x,"x",unsorted,!0),dy=dimension(color,"y",unsorted,!0),ctes=[dx.cte,dy.cte].filter(c=>c!==void 0),selects=[`${dx.expr} AS x`];dx.end&&selects.push(`${dx.end.expr} AS ${dx.end.channel}`),selects.push(`${dy.expr} AS y`),dy.end&&selects.push(`${dy.end.expr} AS ${dy.end.channel}`),selects.push(`${m.expr} AS color`);let from=["src",...ctes.map(c=>c.name)].join(", "),body=`SELECT ${selects.join(`,
       `)}
FROM ${from}
GROUP BY ALL
ORDER BY x, y`,encoding={x:dx.encoding,y:dy.encoding,color:{field:"color",type:m.type,title:m.title}};dx.endEncoding&&(encoding.x2=dx.endEncoding),dy.endEncoding&&(encoding.y2=dy.endEncoding);let tooltip=[...dx.tooltip,...dy.tooltip,{field:"color",type:m.type,title:m.title,...m.type==="quantitative"?{format:money}:{}}];return{ctes,body,vegaLite:vegaLiteSpec("rect",encoding,tooltip),reduction:{method:"group",note:`${m.title} by ${x.column.name} and ${color.column.name}`}}}var compileChart=(spec,columns,from)=>{
checkSpec(spec);let source=typeof from=="string"?from.trim():"";if(!FROM_TARGET.test(source))throw new DataFailure({code:"invalid_input",message:"from must be a table name or a parenthesised subquery"});let x=resolve("x",spec.x,columns),y=spec.y===void 0?void 0:resolve("y",spec.y,columns),color=spec.color===void 0?void 0:resolve("color",spec.color,columns),size=spec.size===void 0?void 0:resolve("size",spec.size,columns);size&&spec.type!=="scatter"&&fail(`size applies to scatter only, not ${spec.
type}`),spec.type==="pie"&&color&&fail("pie takes x (slices) and y (size) only; drop color",{hint:"For a series per colour use bar"});let plan;switch(spec.type){case"pie":plan=planPie(spec,x,y);break;case"scatter":plan=planScatter(x,y,color,size);break;case"heatmap":plan=planHeatmap(spec,x,y,color);break;default:plan=planCartesian(spec,x,y,color)}return{sql:`WITH ${[{name:"src",body:`SELECT * FROM ${source}`},...plan.ctes].map(c=>`${c.name} AS (${c.body})`).join(`,
`)}
${plan.body}
LIMIT ${CHART_SQL_LIMIT}`,vegaLite:plan.vegaLite,reduction:plan.reduction}};export{columnClass,compileChart};
