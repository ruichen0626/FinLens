// Explanation only. Classification always comes from the unmodified uploaded scorer.
export function explain(model, rawText) {
  const initial = []; const lowerChars = [];
  for (let i=0;i<rawText.length;) {
    let ch = String.fromCodePoint(rawText.codePointAt(i)); let end=i+ch.length;
    if (ch==='\r') { if(rawText[end]==='\n')end++; ch='\n'; }
    for (const c of Array.from(ch.toLowerCase())) { lowerChars.push(c); initial.push({start:i,end}); }
    i=end;
  }
  const ws=/[\t-\r\u001c-\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/u;
  const chars=[];const positions=[];
  for(let i=0;i<lowerChars.length;) {
    let end=i+1;
    if(ws.test(lowerChars[i]))while(end<lowerChars.length&&ws.test(lowerChars[end]))end++;
    if(end-i>1){chars.push(' ');positions.push({start:initial[i].start,end:initial[end-1].end});}
    else {chars.push(lowerChars[i]);positions.push(initial[i]);}
    i=end;
  }
  const vocab=new Map(model.terms.map((t,i)=>[t,i]));const counts=new Map();const occurrences=new Map();
  for(let n=2;n<=5;n++)for(let i=0;i<=chars.length-n;i++) {
    const idx=vocab.get(chars.slice(i,i+n).join(''));
    if(idx===undefined)continue;
    counts.set(idx,(counts.get(idx)||0)+1);
    if(!occurrences.has(idx))occurrences.set(idx,[]);
    if(occurrences.get(idx).length<6)occurrences.get(idx).push({start:positions[i].start,end:positions[i+n-1].end});
  }
  const f32=Math.fround;let norm2=0;const values=[];
  for(const [idx,count]of counts){const value=f32(f32(f32(Math.log(count))+1)*model.idf[idx]);values.push([idx,value]);norm2+=value*value;}
  const norm=Math.sqrt(norm2);
  const all=values.map(([idx,value])=>({idx,term:model.terms[idx],tfidf:f32(value/norm),weight:model.weights[idx],contribution:f32(value/norm)*model.weights[idx]}));
  const visible=all.filter(f=>/[\p{L}\p{N}]/u.test(f.term)&&!/[\u0000-\u0008\u000e-\u001f]/u.test(f.term));
  const chosen=[...visible.filter(f=>f.contribution>0).sort((a,b)=>b.contribution-a.contribution).slice(0,12),...visible.filter(f=>f.contribution<0).sort((a,b)=>a.contribution-b.contribution).slice(0,12)];
  const spans=chosen.flatMap(f=>(occurrences.get(f.idx)||[]).map(o=>({...o,contribution:f.contribution/(counts.get(f.idx)||1)}))).sort((a,b)=>a.start-b.start||a.end-b.end);
  const merged=[];
  for(const s of spans){const prev=merged.at(-1);if(prev&&s.start<prev.end){prev.end=Math.max(prev.end,s.end);prev.contribution+=s.contribution;}else merged.push({...s});}
  return {features:chosen.map(({idx,...f})=>f),spans:merged.map(s=>({...s,text:rawText.slice(s.start,s.end)}))};
}