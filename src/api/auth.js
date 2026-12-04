import { put, list } from "@vercel/blob";
import { initializeApp, cert, getApps } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

function firebaseAdminAuth() {
  const raw=process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if(!raw)throw Error("Firebase server credentials are missing from this Preview deployment.");
  let service;
  try { service=JSON.parse(raw); } catch { throw Error("Firebase server credentials are not valid JSON."); }
  const app=getApps().find(x=>x.name==="neart4sk") || initializeApp({credential:cert(service)}, "neart4sk");
  return getAuth(app);
}
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual, createCipheriv, createDecipheriv } from "node:crypto";

const SECRET = () => process.env.NEARTASK_AUTH_SECRET || "";
const hash = s => createHash("sha256").update(String(s)).digest("hex");
const mac = s => createHmac("sha256", SECRET()).update(String(s)).digest("hex");
const json = (res, status, data) => { res.statusCode=status; res.setHeader("Content-Type","application/json; charset=utf-8"); res.setHeader("Cache-Control","no-store"); res.end(JSON.stringify(data)); };
const key = () => createHash("sha256").update(SECRET()).digest();
function seal(value) {
  const iv=randomBytes(12), cipher=createCipheriv("aes-256-gcm",key(),iv);
  const body=Buffer.concat([cipher.update(JSON.stringify(value),"utf8"),cipher.final()]);
  return JSON.stringify({iv:iv.toString("base64"),tag:cipher.getAuthTag().toString("base64"),data:body.toString("base64")});
}
function open(value) {
  const x=JSON.parse(value),dec=createDecipheriv("aes-256-gcm",key(),Buffer.from(x.iv,"base64"));
  dec.setAuthTag(Buffer.from(x.tag,"base64"));
  return JSON.parse(Buffer.concat([dec.update(Buffer.from(x.data,"base64")),dec.final()]).toString("utf8"));
}
async function read(path) {
  const {blobs=[]}=await list({prefix:path,limit:20});
  const b=blobs.find(x=>x.pathname===path); if(!b)return null;
  const r=await fetch(b.url,{cache:"no-store"}); if(!r.ok)return null;
  return open(await r.text());
}
async function write(path,value,overwrite=true) {
  return put(path,seal(value),{access:"public",addRandomSuffix:false,allowOverwrite:overwrite,contentType:"application/json"});
}
const phoneHash=phone=>hash(phone);
function normalizePhone(raw) {
  let s=String(raw||"").trim().replace(/[\s()-]/g,"");
  if(/^04\d{8}$/.test(s))s="+61"+s.slice(1);
  else if(/^4\d{8}$/.test(s))s="+61"+s;
  else if(/^61\d{9}$/.test(s))s="+"+s;
  if(!/^\+614\d{8}$/.test(s))throw Error("Enter a valid Australian mobile number.");
  return s;
}
const emailNorm=e=>String(e||"").trim().toLowerCase();
const validEmail=e=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)&&e.length<=254;
function sessionToken(user) {
  const payload=Buffer.from(JSON.stringify({h:user.id,e:Date.now()+30*24*60*60*1000})).toString("base64url");
  return payload+"."+createHmac("sha256",SECRET()).update(payload).digest("base64url");
}
function setSession(res,user) {
  const token=sessionToken(user);
  res.setHeader("Set-Cookie","nt_session="+token+"; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000");
}
function cookies(req) {
  return Object.fromEntries(String(req.headers.cookie||"").split(";").map(x=>x.trim().split("=")).filter(x=>x.length>=2).map(([k,...v])=>[k,v.join("=")]));
}
function getSession(req) {
  try {
    const [p,s]=String(cookies(req).nt_session||"").split(".");
    if(!p||!s||!SECRET())return null;
    const expected=createHmac("sha256",SECRET()).update(p).digest(),actual=Buffer.from(s,"base64url");
    if(actual.length!==expected.length||!timingSafeEqual(actual,expected))return null;
    const v=JSON.parse(Buffer.from(p,"base64url").toString("utf8"));
    return v.e>Date.now()&&typeof v.h==="string"?v:null;
  } catch { return null; }
}
async function getUser(id){return read("auth/users/"+id+".json");}
async function dataFlowsSender(token) {
  const configured=String(process.env.DATAFLOWS_SENDER_ID||"").trim();
  if(configured)return configured;
  const r=await fetch("https://sms.dataflows.com.au/api/http/sender-ids",{headers:{Authorization:"Bearer "+token,Accept:"application/json"}});
  const raw=await r.text();
  let body={};
  try { body=JSON.parse(raw); } catch {}
  if(!r.ok||body.status!=="success") {
    const detail=String(body.message||body.error||body.error_message||body.errors?.[0]?.message||"").trim();
    const apiStatus=String(body.status||"missing status");
    const excerpt=!detail&&!body.status?raw.replace(/\\s+/g," ").trim().slice(0,180):"";
    throw Error("DataFlows sender list failed (HTTP "+r.status+", API status "+apiStatus+")"+(detail?": "+detail:excerpt?": response "+excerpt:"")+". Use an approved sender ID from DataFlows in Vercel as DATAFLOWS_SENDER_ID to bypass this lookup, or check the API token/access.");
  }
  const data=body.data;
  const list=Array.isArray(data)?data:(data?.sender_ids||data?.senderIds||data?.items||body.sender_ids||body.senderIds||[]);
  const first=Array.isArray(list)?list[0]:null;
  const value=typeof first==="string"?first:(first?.sender_id||first?.sender||first?.name||first?.value||first?.number||data?.sender_id||data?.senderId);
  if(!value)throw Error("DataFlows returned no sender ID. Set DATAFLOWS_SENDER_ID in Vercel to the approved sender name or number from your DataFlows account.");
  return String(value);
}
async function sendSms(to,code) {
  const token=process.env.DATAFLOWS_API_TOKEN;
  if(!token)throw Error("DataFlows SMS is not connected to this deployment.");
  const sender_id=await dataFlowsSender(token);
  const r=await fetch("https://sms.dataflows.com.au/api/http/sms/send",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify({recipient:String(to).replace(/^\\+/,""),sender_id,type:"plain",message:"Your NearT4sk verification code is "+code+". It expires in 10 minutes."})});
  const body=await r.json().catch(()=>({}));
  if(!r.ok||body.status!=="success")throw Error("DataFlows could not send the verification text. Check SMS credits, API access and sender ID.");
}
async function sendEmail(to,subject,textBody,htmlBody) {
  const api=process.env.RESEND_API_KEY,from=process.env.NEARTASK_FROM_EMAIL;
  if(!api||!from)throw Error("Email verification is not configured yet. Add a verified sender address in Vercel.");
  const r=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+api,"Content-Type":"application/json"},body:JSON.stringify({from,to:[to],subject,text:textBody,html:htmlBody})});
  if(!r.ok)throw Error("Could not send verification email. Check the email provider and verified sender.");
}
async function startEmailVerification(user) {
  const token=randomBytes(32).toString("base64url"),tokenHash=hash(token),expires=Date.now()+24*60*60*1000;
  await write("auth/email-challenges/"+tokenHash+".json",{phoneHash:user.id,email:user.email,expires});
  const url=(process.env.NEARTASK_SITE_URL||"https://neartask-local-jobs-board.vercel.app")+"/sign-up/?emailToken="+encodeURIComponent(token);
  await sendEmail(user.email,"Verify your NearT4sk email","Verify your email for NearT4sk by opening: "+url,"<p>Verify your email for NearT4sk notifications.</p><p><a href=\""+url+"\">Verify email address</a></p><p>This link expires in 24 hours.</p>");
}
export default async function handler(req,res) {
  try {
    if(!SECRET())return json(res,500,{error:"Authentication is not configured."});
    const action=String(req.query?.action||"");
    if(req.method==="GET"&&action==="unsubscribe") {
      try {
        const [p,s]=String(req.query?.token||"").split(".");
        const id=Buffer.from(p||"","base64url").toString("utf8");
        if(!id||!s||!SECRET())throw Error();
        const expected=createHmac("sha256",SECRET()).update("unsubscribe:"+id).digest(),actual=Buffer.from(s,"base64url");
        if(actual.length!==expected.length||!timingSafeEqual(actual,expected))throw Error();
        const user=await getUser(id);if(user){user.emailAlerts=false;user.updatedAt=Date.now();await write("auth/users/"+id+".json",user,true);}
        res.setHeader("Content-Type","text/html; charset=utf-8");res.setHeader("Cache-Control","no-store");return res.end("<!doctype html><title>Unsubscribed | NearT4sk</title><p>You have been unsubscribed from NearT4sk job alert emails.</p><p><a href='/'>Return to NearT4sk</a></p>");
      } catch {res.setHeader("Content-Type","text/html; charset=utf-8");return res.end("<!doctype html><title>Unsubscribe | NearT4sk</title><p>This unsubscribe link is invalid.</p>");}
    }
    if(req.method==="GET"&&action==="session") {
      const s=getSession(req); if(!s)return json(res,200,{signedIn:false});
      const user=await getUser(s.h); return json(res,200,user?{signedIn:true,name:user.name,email:user.email,emailVerified:!!user.emailVerified,emailAlerts:!!user.emailAlerts}:{signedIn:false});
    }
    if(req.method!=="POST") {res.setHeader("Allow","GET, POST");return json(res,405,{error:"Method not allowed."});}
    const body=req.body&&typeof req.body==="object"?req.body:{};
    if(action==="firebase-session") {
      const idToken=String(body.idToken||"");
      if(idToken.length<100)return json(res,400,{error:"Firebase sign-in token is missing. Please verify your number again."});
      const decoded=await firebaseAdminAuth().verifyIdToken(idToken);
      const phone=normalizePhone(decoded.phone_number||"");
      const id=phoneHash(phone);
      await write("auth/verified/"+id+".json",{phone,expires:Date.now()+10*60*1000});
      const user=await getUser(id);
      if(user){setSession(res,user);return json(res,200,{registered:true,emailVerified:!!user.emailVerified});}
      return json(res,200,{registered:false});
    }
    if(action==="send") {
      const phone=normalizePhone(body.phone),id=phoneHash(phone),now=Date.now();
      const previous=await read("auth/otp/"+id+".json");
      if(previous&&now-previous.sentAt<60_000)return json(res,429,{error:"Please wait a minute before requesting another code."});
      const code=String(randomInt(100000,1000000));
      await write("auth/otp/"+id+".json",{phone,codeHash:mac(phone+":"+code),expires:now+10*60*1000,sentAt:now,attempts:0});
      try { await sendSms(phone,code); } catch(e) { await write("auth/otp/"+id+".json",{phone,codeHash:"",expires:0,sentAt:now,attempts:0}); return json(res,503,{error:e.message}); }
      return json(res,200,{sent:true});
    }
    if(action==="verify") {
      const phone=normalizePhone(body.phone),id=phoneHash(phone),path="auth/otp/"+id+".json",challenge=await read(path);
      if(!challenge||challenge.expires<Date.now()||challenge.attempts>=5)return json(res,400,{error:"Code expired. Request a new code."});
      const supplied=mac(phone+":"+String(body.code||"").trim());
      const a=Buffer.from(supplied),b=Buffer.from(challenge.codeHash||"");
      if(a.length!==b.length||!timingSafeEqual(a,b)){challenge.attempts++;await write(path,challenge);return json(res,400,{error:"That code is incorrect. Try again."});}
      await write("auth/verified/"+id+".json",{phone,expires:Date.now()+10*60*1000});
      await write(path,{phone,codeHash:"",expires:0,sentAt:challenge.sentAt,attempts:5});
      const user=await getUser(id);
      if(user){setSession(res,user);return json(res,200,{registered:true,emailVerified:!!user.emailVerified});}
      return json(res,200,{registered:false});
    }
    if(action==="register") {
      const s=getSession(req); if(s)return json(res,200,{registered:true});
      const phone=normalizePhone(body.phone),id=phoneHash(phone),verified=await read("auth/verified/"+id+".json");
      if(!verified||verified.expires<Date.now())return json(res,401,{error:"Verify your mobile number first."});
      const name=String(body.name||"").trim(),email=emailNorm(body.email);
      if(name.length<2||name.length>60)return json(res,400,{error:"Enter your name (2–60 characters)."});
      if(!validEmail(email))return json(res,400,{error:"Enter a valid email address."});
      const existing=await getUser(id); if(existing){setSession(res,existing);return json(res,200,{registered:true,emailVerified:!!existing.emailVerified});}
      const emailId=hash(email),emailPath="auth/email-index/"+emailId+".json",emailOwner=await read(emailPath);
      if(emailOwner&&emailOwner.phoneHash!==id)return json(res,409,{error:"That email is already linked to another account."});
      const user={id,phone,name,email,emailVerified:false,emailAlerts:body.emailAlerts===true,createdAt:Date.now(),updatedAt:Date.now()};
      try{await write("auth/users/"+id+".json",user,false);}catch{return json(res,409,{error:"An account already exists for this mobile number. Sign in instead."});}
      try{await write(emailPath,{phoneHash:id},false);}catch{const owner=await read(emailPath);if(owner&&owner.phoneHash!==id)return json(res,409,{error:"That email is already linked to another account."});}
      setSession(res,user);
      let emailSent=false,emailError="";
      try{await startEmailVerification(user);emailSent=true;}catch(e){emailError=e.message;}
      return json(res,201,{registered:true,emailVerificationSent:emailSent,emailError,emailVerified:false});
    }
    if(action==="send-email") {
      const s=getSession(req);if(!s)return json(res,401,{error:"Sign in first."});
      const user=await getUser(s.h);if(!user)return json(res,401,{error:"Account not found."});
      if(user.emailVerified)return json(res,200,{emailVerified:true});
      try{await startEmailVerification(user);return json(res,200,{sent:true});}catch(e){return json(res,503,{error:e.message});}
    }
    if(action==="verify-email") {
      const token=String(body.token||"");if(token.length<20)return json(res,400,{error:"Invalid verification link."});
      const tokenHash=hash(token),path="auth/email-challenges/"+tokenHash+".json",challenge=await read(path);
      if(!challenge||challenge.expires<Date.now())return json(res,400,{error:"Verification link expired. Request a new one."});
      const user=await getUser(challenge.phoneHash);if(!user||user.email!==challenge.email)return json(res,400,{error:"This verification link is no longer valid."});
      user.emailVerified=true;user.updatedAt=Date.now();await write("auth/users/"+user.id+".json",user,true);
      await write(path,{expires:0,used:true},true);
      const s=getSession(req);if(s&&s.h===user.id)setSession(res,user);
      return json(res,200,{emailVerified:true});
    }
    if(action==="logout") {
      res.setHeader("Set-Cookie","nt_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0");return json(res,200,{signedOut:true});
    }
    return json(res,400,{error:"Unknown auth action."});
  } catch(e) { return json(res,500,{error:e?.message||"Unexpected authentication error."}); }
}