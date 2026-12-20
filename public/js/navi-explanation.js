import { action } from "./ui.js";

const labels = {
  queued:"生成待ち", running:"解説と画像を作成・検査しています", failed:"生成処理が止まりました",
  review:"公開前の確認が必要です", blocked:"検査で問題が見つかりました。公開できません", approved:"解説を公開中です",
};

export function showExplanation({card, host, api, post, text, reviewerValue}) {
  const path="explanations/"+card.publicId;
  const panel = text("section","","wcard");
  host.append(panel);
  async function display() {
    try {
      const job=await api("/api/review/v1/navi/"+path);
      if (!panel.isConnected || job.state==="none") return panel.remove();
      panel.replaceChildren(text("h2","イラスト付き解説"),text("p",labels[job.state]));
      if (job.report?.failedAt) panel.append(text("p","停止した工程　"+job.report.failedAt));
      if (job.report?.checks) panel.append(text("p",job.report.checks.note));
      panel.append(action("状態を更新",display));
      let loaded=false;
      if (job.body && job.revision) {
        const {layout,summary}=job.body;
        const sheet=document.createElementNS("http://www.w3.org/2000/svg","svg");
        sheet.setAttribute("viewBox","0 0 "+layout.width+" "+layout.height);
        sheet.setAttribute("width","100%");
        const img=document.createElementNS(sheet.namespaceURI,"image");
        img.setAttribute("width",layout.width);
        img.setAttribute("height",layout.height);
        img.addEventListener("load",()=>{loaded=true});
        img.setAttribute("href","/api/review/v1/navi/"+path+"/image?revision="+job.revision);
        sheet.append(img);
        const fields={ badges:"人の研究　水素水　"+card.publicationYear+"年", title:summary.title,
          how:"どうやって調べたの？", overview:summary.overview, one:summary.steps[0],
          two:summary.steps[1], three:summary.steps[2], found:"どんな結果だった？", results:summary.results,
          unknown:"まだ分からないこと　"+summary.limitations };
        for (const [key,[x,y,width,height]] of Object.entries(layout.text)) {
          const box=document.createElementNS(sheet.namespaceURI,"foreignObject");
          for (const [k,v] of Object.entries({x,y,width,height})) box.setAttribute(k,v);
          const caption=text("div",fields[key]);
          caption.style.font="bold "+(key==="title"?54:height>70?36:26)+"px/1.3 sans-serif";
          box.append(caption);
          sheet.append(box);
        }
        panel.append(sheet);
        const copy=text("details","");
        copy.append(text("summary","解説の全文を確認"),...Object.values(fields).map(value=>text("p",value)));
        panel.append(copy);
      }
      if (job.state==="review") {
        const reviewer=document.createElement("input");
        reviewer.placeholder="確認者名";
        reviewer.value=reviewerValue()||"";
        panel.append(reviewer,action("内容と配置を確認して公開", async()=>{
          if (!loaded || !reviewer.value.trim()) return alert("画像の表示を確認し、確認者名を入力してください。");
          if (window.confirm("原著、解説、絵と文字の配置を確認した上で、この版を公開しますか？"))
            await decide("approve",reviewer.value);
        },"btn btn-primary"));
      }
      if (["failed","blocked","review"].includes(job.state) || (job.state==="running" && job.stale)) {
        panel.append(action("再生成する",async()=>{
          if (window.confirm("現在の下書きを破棄し、OpenAI APIをもう一度利用します。追加費用が発生します。"))
            await decide("regenerate");
        }));
      }
      async function decide(operation,reviewer) {
        try {
          await post(path,{action:operation,confirm:true,reviewer,revision:job.revision,attempt:job.attempt});
          await display();
        } catch { panel.append(text("p","処理できませんでした。状態を更新してください。")); }
      }
    } catch { panel.replaceChildren(text("p","解説の状態を取得できませんでした。"),action("再試行",display)); }
  }
  display();
}
