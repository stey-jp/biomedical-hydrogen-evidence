// Local preparation only. No artwork or credential is put in the public bundle.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import layout from "../config/navi/layout.json" with {type:"json"};
const {default: sharp} = await import(process.env.SHARP_MODULE || "sharp");
const {width, height, art, text} = layout;
const dir = ".generated/navi";
await mkdir(dir, {recursive:true});
function rect([x,y,w,h],color,rx=0) {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${color}"/>`;
}
const regions = [...Object.values(art),...Object.values(text)];
for(const [i,[x,y,w,h]] of regions.entries()){
  if (x<0||y<0||w<=0||h<=0||x+w>width||y+h>height||
      regions.slice(i+1).some(([a,b,c,d])=>a<x+w && b<y+h && a+c>x && b+d>y)) throw Error("Overlapping layout regions");
}
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
${rect([0,0,width,height],"white")}${rect([0,0,width,art.hero[3]],"#b9e6ff")}
${Object.values(art).map(r=>rect(r,"#4695cf",22)).join("")}
${Object.values(text).map(r=>rect(r,"#eeeeee",9)).join("")}</svg>`;
await writeFile(dir+"/guide.svg",svg);
const [woman, example] = process.argv.slice(2);
const refs = {
  guide: await sharp(Buffer.from(svg)).png().toBuffer(),
  style: await readFile(woman),
  example: await sharp(example).resize({width:900,withoutEnlargement:true}).webp({quality:85}).toBuffer(),
};
let sql = "";
for(const [name,bytes] of Object.entries(refs)){
  console.log(name,bytes.length);
  sql += `DELETE FROM navi_art_references WHERE name='${name}';\n`;
  for(let start=0;start<bytes.length;start+=30000){
    sql += `INSERT INTO navi_art_references(name,offset,chunk) VALUES('${name}',${start},X'${bytes.subarray(start,start+30000).toString("hex")}');\n`;
  }
}
await writeFile(dir+"/guide.png",refs.guide);
await writeFile(dir+"/references.sql",sql,{mode:0o600});
