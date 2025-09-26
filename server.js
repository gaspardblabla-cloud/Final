// Swiftalk iMessage — JSUI v8 (FINAL COMPLETE)
const path = require('path');
const fs = require('fs');
const http = require('http');
const express = require('express');
const WebSocket = require('ws');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const cors = require('cors');
const sqlite3 = require('sqlite3').verbose();

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server, path: '/ws' });
const PORT = process.env.PORT || 3000;
const UPLOADS = path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOADS)) fs.mkdirSync(UPLOADS, { recursive: true });

// --- SQLite
const db = new sqlite3.Database(path.join(__dirname, 'swiftalk.db'));
db.serialize(()=>{
  db.run(`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, pseudo TEXT UNIQUE, hash TEXT, createdAt INTEGER)`);
  db.run(`CREATE TABLE IF NOT EXISTS rooms (id TEXT PRIMARY KEY, type TEXT, name TEXT, members TEXT, createdAt INTEGER)`);
  db.run(`CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, roomId TEXT, authorId TEXT, authorPseudo TEXT, text TEXT, attachment TEXT, createdAt INTEGER)`);
  db.get("SELECT id FROM rooms WHERE id=?", ['general'], (err,row)=>{
    if(!row){ db.run("INSERT INTO rooms VALUES (?,?,?,?,?)",['general','room','Général','[]',Date.now()]); }
  });
});
function hash(s){ let h=0; for(let i=0;i<s.length;i++) h=(h*31+s.charCodeAt(i))>>>0; return h.toString(16); }
function toJSON(v){ try{return JSON.parse(v)}catch{return null} }

app.use(cors());
app.use(express.json({limit:'20mb'}));
app.use('/uploads', express.static(UPLOADS));

// --- Multer
const upload = multer({ storage: multer.diskStorage({
  destination: (req,file,cb)=>cb(null, UPLOADS),
  filename: (req,file,cb)=> cb(null, Date.now()+'_'+file.originalname.replace(/[^a-zA-Z0-9_\.-]/g,'_'))
})});
app.post('/api/upload', upload.single('file'), (req,res)=>{
  if(!req.file) return res.status(400).json({error:'no file'});
  res.json({ok:true,url:'/uploads/'+req.file.filename,mime:req.file.mimetype});
});

// --- Auth
app.post('/api/register',(req,res)=>{
  const {pseudo,password}=req.body||{};
  if(!pseudo||!password) return res.status(400).json({error:'need'});
  const id=uuidv4();
  db.run("INSERT INTO users VALUES (?,?,?,?)",[id,pseudo,hash(password),Date.now()],err=>{
    if(err) return res.status(409).json({error:'exists'});
    res.json({ok:true,user:{id,pseudo}});
  });
});
app.post('/api/login',(req,res)=>{
  const {pseudo,password}=req.body||{};
  db.get("SELECT * FROM users WHERE pseudo=?",[pseudo],(err,row)=>{
    if(!row||row.hash!==hash(password)) return res.status(401).json({error:'invalid'});
    res.json({ok:true,user:{id:row.id,pseudo:row.pseudo}});
  });
});

// --- HTML shell
app.get('/',(req,res)=>res.send('<!DOCTYPE html><html><head><meta charset=utf-8><title>Swiftalk</title></head><body><div id=root></div><script src=/app.js></script></body></html>'));

// --- UI in JS
app.get('/app.js',(req,res)=>{
  res.type('application/javascript').send(`(function(){
    var style=document.createElement('style');
    style.textContent=\`
      body{margin:0;font:15px -apple-system,sans-serif;background:#0b1025;color:#fff}
      #app{display:flex;height:100vh;overflow:hidden}
      .sidebar{width:260px;background:#111;border-right:1px solid #333;transform:translateX(-100%);transition:.2s}
      .sidebar.open{transform:translateX(0)}
      .chat{flex:1;display:flex;flex-direction:column}
      .topbar{display:flex;justify-content:space-between;align-items:center;padding:10px;background:#1a1a1a}
      .messages{flex:1;overflow:auto;padding:10px;display:flex;flex-direction:column;gap:8px}
      .bubble{padding:8px 12px;border-radius:18px;max-width:70%;word-wrap:break-word}
      .me{align-self:flex-end;background:#3ae374;color:#000}
      .other{align-self:flex-start;background:#444;color:#fff}
      .composer{display:flex;gap:8px;padding:10px;background:#1a1a1a}
      .composer input{flex:1;padding:8px;border-radius:16px;border:none}
      .btn{padding:6px 10px;border-radius:8px;border:none;cursor:pointer}
      .ghost{background:#333;color:#fff}
      .primary{background:#3b82f6;color:#fff}
    \`; document.head.appendChild(style);

    var root=document.getElementById('root');
    var app=document.createElement('div'); app.id='app'; root.appendChild(app);
    var sidebar=document.createElement('div'); sidebar.className='sidebar'; app.appendChild(sidebar);
    sidebar.innerHTML='<h3 style="padding:10px">Salons</h3><div id="rooms"></div><h3 style="padding:10px">DMs</h3><div id="dms"></div>';

    var chat=document.createElement('div'); chat.className='chat'; app.appendChild(chat);
    var top=document.createElement('div'); top.className='topbar'; chat.appendChild(top);
    var burger=document.createElement('button'); burger.className='ghost btn'; burger.textContent='☰'; top.appendChild(burger);
    var title=document.createElement('div'); title.id='chatTitle'; title.textContent='Swiftalk'; top.appendChild(title);
    var btnSettings=document.createElement('button'); btnSettings.className='ghost btn'; btnSettings.textContent='⚙'; top.appendChild(btnSettings);

    var messages=document.createElement('div'); messages.className='messages'; chat.appendChild(messages);
    var composer=document.createElement('div'); composer.className='composer'; chat.appendChild(composer);
    var fileBtn=document.createElement('button'); fileBtn.textContent='📎'; composer.appendChild(fileBtn);
    var camBtn=document.createElement('button'); camBtn.textContent='📷'; composer.appendChild(camBtn);
    var micBtn=document.createElement('button'); micBtn.textContent='🎤'; composer.appendChild(micBtn);
    var textInput=document.createElement('input'); textInput.placeholder='Message…'; composer.appendChild(textInput);
    var sendBtn=document.createElement('button'); sendBtn.className='primary btn'; sendBtn.textContent='Envoyer'; composer.appendChild(sendBtn);

    var user=null, ws=null, current='general';
    function renderMessage(m){
      var d=document.createElement('div');
      d.className='bubble '+(m.authorId===user.id?'me':'other');
      d.innerHTML='<b>'+m.authorPseudo+'</b><br>'+(m.text||'');
      if(m.attachment){ try{ var att=JSON.parse(m.attachment); if(att&&att.url){ if(att.mime.startsWith('image/')) d.innerHTML+='<br><img src="'+att.url+'" style="max-width:100%">'; if(att.mime.startsWith('video/')) d.innerHTML+='<br><video controls src="'+att.url+'" style="max-width:100%"></video>'; if(att.mime.startsWith('audio/')) d.innerHTML+='<br><audio controls src="'+att.url+'"></audio>'; }}catch{} }
      d.innerHTML+='<div style="font-size:11px;opacity:.6">'+new Date(m.createdAt).toLocaleTimeString()+'</div>';
      messages.appendChild(d); messages.scrollTop=messages.scrollHeight;
    }
    function connectWS(){
      ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws');
      ws.onopen=function(){ ws.send(JSON.stringify({type:'AUTH',token:user.id,pseudo:user.pseudo})); ws.send(JSON.stringify({type:'JOIN',threadId:current})); };
      ws.onmessage=function(e){ var msg=JSON.parse(e.data); if(msg.type==='JOIN_OK'){ messages.innerHTML=''; (msg.history||[]).forEach(renderMessage); } if(msg.type==='MESSAGE'){ renderMessage(msg.message); } };
    }
    sendBtn.onclick=function(){ var text=textInput.value.trim(); if(!text) return; ws.send(JSON.stringify({type:'MESSAGE',threadId:current,text:text})); textInput.value=''; };
    async function auth(){ var login=confirm('OK=Connexion, Annuler=Création'); var pseudo=prompt('Pseudo?'); var pass=prompt('Mot de passe?'); if(login){ var r=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pseudo,password:pass})}).then(r=>r.json()); if(r.ok){ user=r.user; connectWS(); } else auth(); } else { var r2=await fetch('/api/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pseudo,password:pass})}).then(r=>r.json()); if(r2.ok){ user=r2.user; connectWS(); } else auth(); } }
    auth();
  })();`);
});

// --- WebSocket
const clients=new Map();
function send(ws,o){try{ws.send(JSON.stringify(o))}catch{}}
wss.on('connection',ws=>{
  clients.set(ws,{userId:null,pseudo:null,threadId:null});
  ws.on('message',raw=>{
    let msg; try{msg=JSON.parse(raw)}catch{return}
    const st=clients.get(ws);
    if(msg.type==='AUTH'){ db.get("SELECT * FROM users WHERE id=? AND pseudo=?",[msg.token,msg.pseudo],(err,u)=>{
      if(!u) return send(ws,{type:'AUTH_NOK'}); st.userId=u.id; st.pseudo=u.pseudo; clients.set(ws,st); return; }); return; }
    if(!st.userId) return;
    if(msg.type==='JOIN'){ st.threadId=msg.threadId; db.all("SELECT * FROM messages WHERE roomId=?",[st.threadId],(err,rows)=>{ send(ws,{type:'JOIN_OK',thread:{id:st.threadId},history:rows||[]}); }); return; }
    if(msg.type==='MESSAGE'&&st.threadId){ const m={id:uuidv4(),roomId:st.threadId,authorId:st.userId,authorPseudo:st.pseudo,text:msg.text,attachment:msg.attachment?JSON.stringify(msg.attachment):null,createdAt:Date.now()}; db.run("INSERT INTO messages VALUES (?,?,?,?,?,?,?)",[m.id,m.roomId,m.authorId,m.authorPseudo,m.text,m.attachment,m.createdAt]); for(const [sock,st2] of clients.entries()){ if(st2.threadId===st.threadId) send(sock,{type:'MESSAGE',message:m}); } }
  });
  ws.on('close',()=>clients.delete(ws));
});
server.listen(PORT,()=>console.log('Swiftalk JSUI v8 FINAL on http://localhost:'+PORT));
