import { put, list } from "@vercel/blob";
import { randomUUID, createHmac, timingSafeEqual, createHash, createDecipheriv } from "node:crypto";

const json=(res,status,data)=>{res.statusCode=status;res.setHeader("Content-Type","application/json; charset=utf-8");res.setHeader("Cache-Control","no-store");res.end(JSON.stringify(data));};
function signed(req) {
  try {
    const key=process.env.NEARTASK_AUTH_SECRET;if(!key)return false;
    const cookies=Object.fromEntries(String(req.headers.cookie||"").split(";").map(x=>x.trim().split("=")).filter(x=>x.length>=2).map(([k,...v])=>[k,v.join("=")]));
    const [p,s]=String(cookies.nt_session||"").split(".");if(!p||!s)return false;
    const expected=createHmac("sha256",key).update(p).digest(),actual=Buffer.from(s,"base64url");
    if(actual.length!==expected.length||!timingSafeEqual(actual,expected))return false;
    const v=JSON.parse(Buffer.from(p,"base64url").toString("utf8"));return v.e>Date.now()&&typeof v.h==="string";
  } catch{return false;}
}
const escText=x=>String(x||"").trim();
function decodeUser(raw) {
  const secret=process.env.NEARTASK_AUTH_SECRET;if(!secret)return null;
  const key=createHash("sha256").update(secret).digest();
  const x=JSON.parse(raw),dec=createDecipheriv("aes-256-gcm",key,Buffer.from(x.iv,"base64"));
  dec.setAuthTag(Buffer.from(x.tag,"base64"));
  return JSON.parse(Buffer.concat([dec.update(Buffer.from(x.data,"base64")),dec.final()]).toString("utf8"));
}
async function notifyVerifiedSubscribers(job) {
  try {
    const api=process.env.RESEND_API_KEY,from=process.env.NEARTASK_FROM_EMAIL;
    if(!api||!from)return;
    const {blobs=[]}=await list({prefix:"auth/users/",limit:1000});
    const site=process.env.NEARTASK_SITE_URL||"https://neartask-local-jobs-board.vercel.app";
    const link=site+"/job/?id="+encodeURIComponent(job.id);
    const safe=s=>String(s||"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
    for(let i=0;i<blobs.length;i+=8) {
      const batch=blobs.slice(i,i+8);
      await Promise.all(batch.map(async b=>{
        try {
          const r=await fetch(b.url,{cache:"no-store"});if(!r.ok)return;
          const user=decodeUser(await r.text());if(!user||!user.emailVerified||!user.emailAlerts||!user.email)return;
          const payload=Buffer.from(user.id).toString("base64url"),sig=createHmac("sha256",process.env.NEARTASK_AUTH_SECRET||"").update("unsubscribe:"+user.id).digest("base64url"),unsubscribe=site+"/api/auth?action=unsubscribe&token="+encodeURIComponent(payload+"."+sig);
          await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+api,"Content-Type":"application/json"},body:JSON.stringify({from,to:[user.email],subject:"New local job on NearT4sk: "+job.title,text:"A new job was posted near "+job.location+". View it: "+link+" Unsubscribe: "+unsubscribe,html:"<p>A new local job was posted near "+safe(job.location)+".</p><h2>"+safe(job.title)+"</h2><p>"+safe(job.description.slice(0,500))+"</p><p><a href=\""+link+"\"">View job</a></p><p>You opted in to NearT4sk job alerts. <a href='"+unsubscribe+"'>Unsubscribe</a></p>"})});
        }catch{}
      }));
    }
  }catch{}
}

export default async function handler(req,res) {
  try {
    if(req.method==="GET") {
      const {blobs=[]}=await list({prefix:"jobs/data/",limit:1000});
      const records=await Promise.all(blobs.map(async b=>{try{const r=await fetch(b.url,{cache:"no-store"});return r.ok?await r.json():null;}catch{return null;}}));
      const jobs=records.filter(Boolean).sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
      const id=typeof req.query?.id==="string"?req.query.id:null;
      if(id){const job=jobs.find(x=>x.id===id);return job?json(res,200,job):json(res,404,{error:"Job not found."});}
      return json(res,200,jobs.slice(0,100));
    }
    if(req.method!=="POST"){res.setHeader("Allow","GET, POST");return json(res,405,{error:"Method not allowed."});}
    if(!signed(req))return json(res,401,{error:"Sign in with your verified mobile number to post a job."});
    const b=req.body&&typeof req.body==="object"?req.body:{};
    const title=escText(b.title),category=escText(b.category),location=escText(b.location),description=escText(b.description),contact=escText(b.contact);
    if(title.length<3||title.length>90)return json(res,400,{error:"Job title must be 3–90 characters."});
    if(!["Everyday job","Skilled work","Urgent help"].includes(category))return json(res,400,{error:"Choose a valid job type."});
    if(location.length<2||location.length>70)return json(res,400,{error:"Enter a town or area (2–70 characters)."});
    if(description.length<10||description.length>1800)return json(res,400,{error:"Job description must be 10–1,800 characters."});
    if(contact.length<3||contact.length>120)return json(res,400,{error:"Enter a contact detail (3–120 characters)."});
    const id=randomUUID(),createdAt=Date.now();let photo="";
    if(b.photo) {
      const match=String(b.photo).match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
      if(!match)return json(res,400,{error:"Photo must be a JPG, PNG or WebP image."});
      const bytes=Buffer.from(match[2],"base64");if(bytes.length>2*1024*1024)return json(res,400,{error:"Photo must be 2 MB or smaller."});
      const ext=match[1]==="image/jpeg"?"jpg":match[1].split("/")[1];
      const blob=await put("jobs/photos/"+id+"."+ext,new Blob([bytes],{type:match[1]}),{access:"public",addRandomSuffix:false,contentType:match[1]});photo=blob.url;
    }
    const job={id,title,category,location,description,contact,photo,createdAt};
    await put("jobs/data/"+id+".json",JSON.stringify(job),{access:"public",addRandomSuffix:false,contentType:"application/json"});
    await notifyVerifiedSubscribers(job);
    return json(res,201,{id});
  } catch(e) {return json(res,500,{error:e?.message||"Could not process this request."});}
}