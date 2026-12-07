/* Ported from SPOD_PROM / SPOD-Web / app/core. */
/* Screenshot annotations in image pixels. The same painter serves the editor and exported PNG. */
(function(root){
'use strict';
function items(report){
 if(Array.isArray(report.annotations))return report.annotations.map((a,i)=>({...a,number:a.number||i+1}));
 return report.region?[{id:'legacy-region',number:1,type:'rectangle',...report.region,comment:report.comment||''}]:[];
}
function paint(ctx,annotations,selected=null){
 const w=ctx.canvas.width,h=ctx.canvas.height,line=Math.max(3,w/500),radius=Math.max(18,w/65);
 ctx.save();ctx.lineJoin='round';ctx.lineCap='round';ctx.font='bold '+Math.round(radius)+'px system-ui, sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
 annotations.forEach((a,i)=>{
  const color=a.id===selected?'#315ac8':'#d54b0c';ctx.strokeStyle=color;ctx.fillStyle='rgba(231,104,22,.10)';ctx.lineWidth=line;
  if(a.type==='rectangle'){ctx.fillRect(a.x,a.y,a.width,a.height);ctx.strokeRect(a.x,a.y,a.width,a.height);}
  if(a.type==='arrow'){const angle=Math.atan2(a.y2-a.y,a.x2-a.x),head=Math.max(16,w/70);ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(a.x2,a.y2);ctx.stroke();ctx.beginPath();ctx.moveTo(a.x2-head*Math.cos(angle-.45),a.y2-head*Math.sin(angle-.45));ctx.lineTo(a.x2,a.y2);ctx.lineTo(a.x2-head*Math.cos(angle+.45),a.y2-head*Math.sin(angle+.45));ctx.stroke();}
  const x=Math.max(radius+2,Math.min(w-radius-2,a.x)),y=Math.max(radius+2,Math.min(h-radius-2,a.y));ctx.beginPath();ctx.arc(x,y,radius,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();ctx.strokeStyle='#fff';ctx.lineWidth=Math.max(2,line/2);ctx.stroke();ctx.fillStyle='#fff';ctx.fillText(String(a.number||i+1),x,y+1);
 });ctx.restore();
}
function mount(canvas,{onAdd,onSelect,nextNumber}){
 let image=null,annotations=[],tool='rectangle',selected=null,drag=null,revision=0;
 const ctx=canvas.getContext('2d');
 function render(){ctx.clearRect(0,0,canvas.width,canvas.height);if(!image)return;ctx.drawImage(image,0,0,canvas.width,canvas.height);paint(ctx,[...annotations,...(drag?.shape?[{...drag.shape,number:nextNumber?.()??annotations.length+1}]:[])],selected);}
 function point(event){const b=canvas.getBoundingClientRect();return{x:Math.round(Math.max(0,Math.min(canvas.width,(event.clientX-b.left)/b.width*canvas.width))),y:Math.round(Math.max(0,Math.min(canvas.height,(event.clientY-b.top)/b.height*canvas.height)))};}
 function shape(a,b){return tool==='rectangle'?{type:tool,x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y)}:tool==='arrow'?{type:tool,x:a.x,y:a.y,x2:b.x,y2:b.y}:{type:'pin',x:b.x,y:b.y};}
 canvas.addEventListener('pointerdown',event=>{if(!image||event.button!==0)return;event.preventDefault();canvas.focus({preventScroll:true});drag={start:point(event),pointer:event.pointerId};canvas.setPointerCapture(event.pointerId);});
 canvas.addEventListener('pointermove',event=>{if(!drag||event.pointerId!==drag.pointer)return;drag.shape=shape(drag.start,point(event));render();});
 canvas.addEventListener('pointerup',event=>{if(!drag||event.pointerId!==drag.pointer)return;const start=drag.start,end=point(event),a=shape(start,end),scale=canvas.width/canvas.getBoundingClientRect().width;drag=null;render();if(tool==='pin'||(Math.hypot(end.x-start.x,end.y-start.y)>=8*scale&&(tool!=='rectangle'||a.width>=4*scale&&a.height>=4*scale)))onAdd(a);});
 canvas.addEventListener('pointercancel',()=>{drag=null;render();});
 canvas.addEventListener('keydown',event=>{if(event.key==='Escape'&&drag){event.preventDefault();event.stopPropagation();drag=null;render();}});
 return{
  async setImage(blob){const current=++revision;image=null;drag=null;render();if(!blob)return;const url=URL.createObjectURL(blob),next=new Image();try{next.src=url;await next.decode();if(current!==revision)return;image=next;canvas.width=next.naturalWidth;canvas.height=next.naturalHeight;render();}finally{URL.revokeObjectURL(url);}},
  setAnnotations(next){annotations=next;render();},setTool(next){tool=next;drag=null;render();},select(id){selected=id;onSelect?.(id);render();},
  addCentered(){if(!image)return;const a={x:Math.round(canvas.width*.35),y:Math.round(canvas.height*.35)},b={x:Math.round(canvas.width*.65),y:Math.round(canvas.height*.65)};onAdd(shape(a,b),true);},
  clear(){++revision;image=null;annotations=[];drag=null;selected=null;render();}
 };
}
root.SpodBugAnnotations={items,paint,mount};
})(globalThis);
