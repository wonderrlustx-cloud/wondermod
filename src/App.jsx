import { useEffect, useMemo, useRef, useState } from "react";
import { signOut, onAuthStateChanged, getIdToken } from "firebase/auth";
import {
  addDoc, collection, doc, getDoc, onSnapshot, orderBy, query,
  serverTimestamp, updateDoc, where
} from "firebase/firestore";
import {
  Activity, ArrowLeft, Bell, Check, ChevronDown, CircleHelp, Cloud,
  FileText, FolderOpen, Home, LogOut, Menu, MessageCircle, MoreHorizontal,
  Plus, Search, Send, Settings, ShieldCheck, UserPlus, Users, WifiOff, X,
  Ban, UserCheck, UserX, Copy, ExternalLink
} from "lucide-react";
import { auth, db, firebaseConfigured, signInWithCustomToken } from "./firebase";

const DRIVE_URL = "https://drive.google.com/drive/folders/1997evx4FfczvTNv79_7xm3U3vZgt0X_4?usp=sharing";
const initials = (s="W") => s.trim().split(/\s+/).slice(0,2).map(x=>x[0]).join("").toUpperCase();
const fmt = ts => ts?.toDate ? ts.toDate().toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"}) : "";

function AccessLogin({ onLogin }) {
  const [name,setName]=useState("");
  const [code,setCode]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  async function submit(e){
    e.preventDefault();setBusy(true);setError("");
    try {
      const response=await fetch("/api/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name,accessCode:code})});
      const data=await response.json();
      if(!response.ok) throw new Error(data.error||"Unable to sign in.");
      await signInWithCustomToken(auth,data.token);
      sessionStorage.setItem("wondermodSessionId",data.sessionId);
      onLogin(data);
    } catch(err){setError(err.message||"Could not sign in.");}
    finally{setBusy(false);}
  }
  return <div className="login-screen"><div className="login-glow glow-a"/><div className="login-glow glow-b"/>
    <div className="login-card">
      <div className="wm-logo"><span>W</span></div><div className="login-brand">wondermod</div>
      <div className="login-heading"><span className="overline">WORKSPACE ACCESS</span><h1>Welcome back</h1><p>Sign in to continue to your workspace</p></div>
      <form onSubmit={submit}>
        <label>Your name <input value={name} onChange={e=>setName(e.target.value)} placeholder="Enter your name" maxLength={50} required/></label>
        <label>Access code <input value={code} onChange={e=>setCode(e.target.value)} placeholder="Enter your access code" autoComplete="one-time-code" required/></label>
        {error&&<div className="form-error">{error}</div>}
        <button className="blue-btn wide" disabled={busy}>{busy?"Signing in...":"Continue"} <ArrowLeft className="arrow-right" size={16}/></button>
      </form>
      <div className="login-secure"><ShieldCheck size={14}/> Secure workspace sign in</div>
    </div><div className="login-footer">WONDERMOD WORKSPACE <span>•</span> PRIVATE ACCESS</div>
  </div>;
}

function OfflineScreen(){
  return <div className="state-screen"><div className="state-card"><div className="state-icon"><WifiOff size={30}/></div><span className="overline">CONNECTION LOST</span><h1>No internet connection</h1><p>Wondermod needs an internet connection to keep your workspace up to date. Check your Wi-Fi and reconnect.</p><div className="connection-status"><span className="red-dot"/> You are currently offline</div><button className="blue-btn" onClick={()=>location.reload()}>Try again</button></div></div>;
}
function MultiDeviceScreen({onSignOut}){
  return <div className="state-screen"><div className="state-card"><div className="state-icon warning"><Activity size={30}/></div><span className="overline">SESSION SECURITY</span><h1>Another device is active</h1><p>You are now logged in on more then one device. Please close the tab or sign out on the other device to continue using Wondermod.</p><button className="blue-btn" onClick={onSignOut}>Sign out of this device</button></div></div>;
}

function App(){
  const [user,setUser]=useState(null),[loginInfo,setLoginInfo]=useState(null),[profile,setProfile]=useState(null);
  const [online,setOnline]=useState(navigator.onLine),[sessionConflict,setSessionConflict]=useState(false);
  const [page,setPage]=useState("Home"),[activeId,setActiveId]=useState(null);
  const [conversations,setConversations]=useState([]),[people,setPeople]=useState([]),[messages,setMessages]=useState([]);
  const [draft,setDraft]=useState(""),[search,setSearch]=useState(""),[showNewDm,setShowNewDm]=useState(false);
  const [dmEmail,setDmEmail]=useState(""),[showGroup,setShowGroup]=useState(false),[groupName,setGroupName]=useState(""),[groupEmails,setGroupEmails]=useState("");
  const [adminUsers,setAdminUsers]=useState([]),[newName,setNewName]=useState(""),[newCode,setNewCode]=useState(""),[adminError,setAdminError]=useState("");
  const [toast,setToast]=useState(""),[mobileNav,setMobileNav]=useState(false);
  const bottomRef=useRef(null);
  const isAdmin=!!loginInfo?.isAdmin;

  useEffect(()=>{const up=()=>setOnline(true),down=()=>setOnline(false);window.addEventListener("online",up);window.addEventListener("offline",down);return()=>{window.removeEventListener("online",up);window.removeEventListener("offline",down)}},[]);
  useEffect(()=>onAuthStateChanged(auth,async u=>{
    setUser(u);
    if(u){
      const snap=await getDoc(doc(db,"users",u.uid));
      if(snap.exists())setProfile(snap.data());
    } else {setProfile(null);setLoginInfo(null);setSessionConflict(false);}
  }),[]);

  useEffect(()=>{
    if(!user)return;
    const ref=doc(db,"users",user.uid);
    return onSnapshot(ref,snap=>{
      if(!snap.exists())return;
      setProfile(snap.data());
      const current=sessionStorage.getItem("wondermodSessionId");
      if(current && snap.data().activeSessionId && snap.data().activeSessionId!==current)setSessionConflict(true);
    });
  },[user]);

  useEffect(()=>{
    if(!user || !navigator.onLine)return;
    const q=query(collection(db,"conversations"),where("members","array-contains",user.uid));
    return onSnapshot(q,snap=>{
      const rows=snap.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>(b.updatedAt?.seconds||0)-(a.updatedAt?.seconds||0));
      setConversations(rows);
    },e=>setToast(e.message));
  },[user]);

  useEffect(()=>{
    if(!user)return;
    const q=query(collection(db,"users"));
    return onSnapshot(q,snap=>setPeople(snap.docs.map(d=>d.data()).filter(p=>p.uid!==user.uid)));
  },[user]);

  useEffect(()=>{
    if(!activeId){setMessages([]);return}
    const q=query(collection(db,"conversations",activeId,"messages"),orderBy("createdAt","asc"));
    return onSnapshot(q,snap=>setMessages(snap.docs.map(d=>({id:d.id,...d.data()}))));
  },[activeId]);
  useEffect(()=>bottomRef.current?.scrollIntoView({behavior:"smooth"}),[messages]);

  async function api(path,options={}){
    const token=await getIdToken(user);
    const res=await fetch(path,{...options,headers:{"Content-Type":"application/json",Authorization:`Bearer ${token}`,...options.headers}});
    const data=await res.json();if(!res.ok)throw new Error(data.error||"Request failed");return data;
  }
  async function loadAdmin(){try{const d=await api("/api/admin/users");setAdminUsers(d.users)}catch(e){setAdminError(e.message)}}
  useEffect(()=>{if(user&&isAdmin&&page==="User Management")loadAdmin()},[user,isAdmin,page]);

  async function logout(){
    try{
      const sid=sessionStorage.getItem("wondermodSessionId");
      const token=await getIdToken(user);
      await fetch("/api/logout",{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${token}`},body:JSON.stringify({sessionId:sid})});
    }catch{}
    sessionStorage.removeItem("wondermodSessionId");await signOut(auth);setLoginInfo(null);setSessionConflict(false);
  }
  async function createUser(e){
    e.preventDefault();setAdminError("");
    try{const d=await api("/api/admin/users",{method:"POST",body:JSON.stringify({displayName:newName})});setNewCode(d.accessCode);setNewName("");await loadAdmin();}
    catch(e){setAdminError(e.message)}
  }
  async function setUserStatus(uid,status){
    try{await api(`/api/admin/users/${uid}`,{method:"PATCH",body:JSON.stringify({status})});await loadAdmin();}
    catch(e){setAdminError(e.message)}
  }
  async function startDm(e){
    e.preventDefault();const person=people.find(p=>p.email?.toLowerCase()===dmEmail.trim().toLowerCase());
    if(!person){setToast("No user found with that email address.");return}
    const existing=conversations.find(c=>c.type==="dm"&&c.members?.includes(person.uid));
    if(existing)setActiveId(existing.id);
    else{const ref=await addDoc(collection(db,"conversations"),{type:"dm",name:"",members:[user.uid,person.uid],createdBy:user.uid,createdAt:serverTimestamp(),updatedAt:serverTimestamp(),lastMessage:""});setActiveId(ref.id)}
    setShowNewDm(false);setDmEmail("");setPage("Messaging");
  }
  async function createGroup(e){
    e.preventDefault();const emails=groupEmails.split(",").map(s=>s.trim().toLowerCase()).filter(Boolean);
    const ids=[...new Set([user.uid,...emails.map(email=>people.find(p=>p.email?.toLowerCase()===email)?.uid).filter(Boolean)])];
    if(ids.length<3){setToast("Add at least two other existing users.");return}
    const ref=await addDoc(collection(db,"conversations"),{type:"group",name:groupName.trim(),members:ids,createdBy:user.uid,createdAt:serverTimestamp(),updatedAt:serverTimestamp(),lastMessage:""});
    setActiveId(ref.id);setPage("Messaging");setShowGroup(false);setGroupName("");setGroupEmails("");
  }
  async function send(e){
    e.preventDefault();const text=draft.trim();if(!text||!activeId)return;setDraft("");
    await addDoc(collection(db,"conversations",activeId,"messages"),{text,senderId:user.uid,senderName:profile?.displayName||loginInfo?.displayName||"User",createdAt:serverTimestamp()});
    await updateDoc(doc(db,"conversations",activeId),{lastMessage:text.slice(0,100),updatedAt:serverTimestamp()});
  }
  const active=conversations.find(c=>c.id===activeId);
  const others=active?.members?.filter(id=>id!==user?.uid).map(id=>people.find(p=>p.uid===id)).filter(Boolean)||[];
  const chatTitle=active?.type==="group"?active.name:others[0]?.displayName||"Direct message";
  const visibleConversations=useMemo(()=>conversations.filter(c=>{
    const names=c.members?.filter(id=>id!==user?.uid).map(id=>people.find(p=>p.uid===id)?.displayName||"").join(" ");
    return `${c.name||""} ${names} ${c.lastMessage||""}`.toLowerCase().includes(search.toLowerCase());
  }),[conversations,people,search,user]);

  if(!firebaseConfigured)return <div className="state-screen"><div className="state-card"><h1>Firebase setup required</h1><p>Add the Firebase web configuration values to your Render environment variables.</p></div></div>;
  if(!online)return <OfflineScreen/>;
  if(!user)return <AccessLogin onLogin={setLoginInfo}/>;
  if(sessionConflict)return <MultiDeviceScreen onSignOut={logout}/>;

  const navItems=[{name:"Home",icon:Home},{name:"Messaging",icon:MessageCircle},{name:"Drive Index",icon:FolderOpen}];
  if(isAdmin)navItems.push({name:"User Management",icon:Users});
  return <div className="panel-layout">
    <aside className={`panel-sidebar ${mobileNav?"nav-open":""}`}>
      <div className="sidebar-brand"><div className="wm-logo small"><span>W</span></div><div><b>wondermod</b><small>WORKSPACE</small></div><button className="mobile-close" onClick={()=>setMobileNav(false)}><X/></button></div>
      <div className="workspace-label">WORKSPACE</div>
      <nav>{navItems.map(item=><button key={item.name} className={`nav-item ${page===item.name?"active":""}`} onClick={()=>{setPage(item.name);setMobileNav(false)}}><item.icon size={18}/><span>{item.name}</span>{item.name==="Messaging"&&conversations.length>0&&<small className="nav-count">{conversations.length}</small>}</button>)}</nav>
      <div className="sidebar-bottom">
        <div className="help-card"><div className="help-icon"><CircleHelp size={17}/></div><b>Need a hand?</b><p>Contact your workspace administrator for support.</p></div>
        <div className="account-row"><div className="user-avatar">{initials(profile?.displayName||loginInfo?.displayName||"W")}</div><div className="account-name"><b>{profile?.displayName||loginInfo?.displayName||"Welcome"}</b><small>{isAdmin?"Administrator":"Workspace member"}</small></div><button title="Sign out" onClick={logout}><LogOut size={17}/></button></div>
      </div>
    </aside>
    <main className="panel-main">
      <header className="panel-topbar"><div className="top-left"><button className="hamburger" onClick={()=>setMobileNav(true)}><Menu/></button><span>Workspace</span><b>/</b><strong>{page}</strong></div><div className="top-right"><span className="live-status"><i/> Connected</span><button className="top-icon"><Bell size={18}/></button><div className="top-avatar">{initials(profile?.displayName||"W")}</div></div></header>
      {page==="Home"&&<section className="page-content">
        <div className="welcome-banner"><div><span className="overline">YOUR WORKSPACE</span><h1>Welcome back, {profile?.displayName||loginInfo?.displayName||"there"}</h1><p>Everything you need, all in one place.</p></div><div className="banner-art"><div className="banner-orbit"/><div className="banner-tile"><MessageCircle size={30}/></div><span>✦</span></div></div>
        <div className="section-heading"><div><h2>Your applications</h2><p>Choose an application to get started</p></div><span className="app-count">03 APPLICATIONS</span></div>
        <div className="app-grid">
          <button className="app-card" onClick={()=>setPage("Messaging")}><div className="app-icon messaging"><MessageCircle size={23}/></div><div className="app-card-title"><h3>Messaging</h3><span className="launch">↗</span></div><p>Private conversations and group chats with your workspace.</p><div className="app-card-foot"><span className="app-dot"/> Available <span className="card-arrow">Open application →</span></div></button>
          <button className="app-card" onClick={()=>setPage("Drive Index")}><div className="app-icon drive"><FolderOpen size={23}/></div><div className="app-card-title"><h3>Drive Index</h3><span className="launch">↗</span></div><p>Access shared documents, resources and workspace files.</p><div className="app-card-foot"><span className="app-dot"/> Available <span className="card-arrow">Open application →</span></div></button>
          {isAdmin&&<button className="app-card" onClick={()=>setPage("User Management")}><div className="app-icon users"><Users size={23}/></div><div className="app-card-title"><h3>User Management</h3><span className="launch">↗</span></div><p>Create access codes and manage workspace accounts.</p><div className="app-card-foot"><span className="app-dot"/> Admin only <span className="card-arrow">Open application →</span></div></button>}
        </div>
        <div className="home-note"><ShieldCheck size={17}/><div><b>Your workspace is connected</b><p>You're signed in securely. Your applications are ready to use.</p></div><span>SECURE SESSION</span></div>
      </section>}
      {page==="Messaging"&&<section className="messaging-page">
        <div className="messaging-sidebar"><div className="messaging-heading"><div><h2>Messaging</h2><p>Your conversations</p></div><button className="square-action" onClick={()=>setShowNewDm(true)} title="New direct message"><Plus size={18}/></button></div>
          <div className="message-search"><Search size={15}/><input placeholder="Search messages" value={search} onChange={e=>setSearch(e.target.value)}/></div>
          <div className="conversation-label">DIRECT & GROUP CHATS <button onClick={()=>setShowGroup(true)} title="Create group"><Plus size={15}/></button></div>
          <div className="chat-list">{visibleConversations.map(c=>{const names=c.members?.filter(id=>id!==user.uid).map(id=>people.find(p=>p.uid===id)).filter(Boolean);const label=c.type==="group"?c.name:names[0]?.displayName||"Direct message";return <button key={c.id} className={`chat-list-item ${activeId===c.id?"chosen":""}`} onClick={()=>setActiveId(c.id)}><div className={`chat-avatar ${c.type==="group"?"group":""}`}>{c.type==="group"?<Users size={17}/>:initials(label)}</div><div className="chat-list-meta"><b>{label}</b><small>{c.lastMessage||"Start a conversation"}</small></div></button>})}
            {!visibleConversations.length&&<div className="no-chats">No chats yet<br/>Start a new conversation</div>}</div>
          <button className="new-group-btn" onClick={()=>setShowGroup(true)}><Users size={16}/> Create a group</button>
        </div>
        <div className="message-workspace">{active?<><div className="active-chat-head"><div className={`chat-avatar big ${active.type==="group"?"group":""}`}>{active.type==="group"?<Users size={18}/>:initials(chatTitle)}</div><div><b>{chatTitle}</b><small>{active.type==="group"?`${active.members.length} members`:(others[0]?.status==="online"?"Workspace member":"Direct message")}</small></div><button className="top-icon"><MoreHorizontal/></button></div>
          <div className="message-stream">{messages.map((m,i)=>{const mine=m.senderId===user.uid;const show=!mine&&(!messages[i-1]||messages[i-1].senderId!==m.senderId);return <div className={`msg-row ${mine?"mine":""}`} key={m.id}>{!mine&&<div className="msg-avatar">{show?initials(m.senderName):""}</div>}<div className="msg-content">{show&&<div className="msg-meta"><b>{m.senderName}</b><span>{fmt(m.createdAt)}</span></div>}<div className="msg-bubble">{m.text}</div>{mine&&<small className="msg-time">{fmt(m.createdAt)} <Check size={11}/></small>}</div></div>})}{!messages.length&&<div className="empty-chat"><div><MessageCircle size={25}/></div><h3>Start the conversation</h3><p>Send a message to get things going.</p></div>}<div ref={bottomRef}/></div>
          <form className="message-composer" onSubmit={send}><textarea value={draft} onChange={e=>setDraft(e.target.value)} placeholder={`Message ${chatTitle}...`} rows={1} maxLength={4000} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();send(e)}}}/><div><span>Enter to send · Shift + Enter for a new line</span><button disabled={!draft.trim()}><Send size={16}/></button></div></form>
        </>:<div className="no-active-chat"><div><MessageCircle size={29}/></div><h2>Your messages, in one place</h2><p>Select a conversation or start a new one.</p><button className="blue-btn" onClick={()=>setShowNewDm(true)}><Plus size={16}/> New message</button></div>}</div>
      </section>}
      {page==="Drive Index"&&<section className="drive-page"><div className="drive-toolbar"><div><span className="overline">WORKSPACE FILES</span><h1>Drive Index</h1><p>Shared documents and resources for your workspace.</p></div><a className="drive-open" href={DRIVE_URL} target="_blank" rel="noreferrer">Open in Google Drive <ExternalLink size={15}/></a></div><div className="drive-frame-wrap"><div className="drive-frame-top"><div><span className="drive-file-icon"><FolderOpen size={16}/></span><b>Shared Drive Index</b><small>Google Drive</small></div><a href={DRIVE_URL} target="_blank" rel="noreferrer"><ExternalLink size={16}/></a></div><iframe title="Wondermod Drive Index" src="https://drive.google.com/embeddedfolderview?id=1997evx4FfczvTNv79_7xm3U3vZgt0X_4#list" allow="clipboard-read; clipboard-write"/></div><p className="drive-hint">If Google Drive does not display in the embedded view, use “Open in Google Drive”. The folder's sharing settings must allow your account to view it.</p></section>}
      {page==="User Management"&&isAdmin&&<section className="page-content admin-page"><div className="admin-heading"><div><span className="overline">ADMINISTRATION</span><h1>User Management</h1><p>Create, disable, terminate and manage workspace access.</p></div><div className="admin-pill"><ShieldCheck size={15}/> ADMIN ACCESS</div></div>
        <div className="admin-create-card"><div className="create-icon"><UserPlus size={21}/></div><div className="create-copy"><h3>Add a workspace user</h3><p>Create a new account and generate a unique access code.</p><form onSubmit={createUser}><input value={newName} onChange={e=>setNewName(e.target.value)} placeholder="Enter their name" required maxLength={50}/><button className="blue-btn"><Plus size={15}/> Create user</button></form>{newCode&&<div className="generated-code"><div><small>NEW USER ACCESS CODE</small><b>{newCode}</b></div><button onClick={()=>navigator.clipboard.writeText(newCode)}><Copy size={15}/> Copy code</button></div>}{adminError&&<div className="form-error">{adminError}</div>}</div></div>
        <div className="users-table-card"><div className="table-heading"><div><h2>Workspace users</h2><p>{adminUsers.length} accounts</p></div><button className="outline-small" onClick={loadAdmin}>Refresh</button></div><div className="users-table"><div className="user-table-head"><span>USER</span><span>ROLE</span><span>STATUS</span><span>ACTIONS</span></div>{adminUsers.map(u=><div className="user-table-row" key={u.uid}><div className="table-user"><div className="table-avatar">{initials(u.displayName||"U")}</div><b>{u.displayName}</b></div><span className="role-tag">{u.role||"User"}</span><span><i className={`status-pill ${u.status}`}>{u.status}</i></span><div className="user-actions">{u.status==="active"?<><button title="Disable account" onClick={()=>setUserStatus(u.uid,"disabled")}><Ban size={15}/></button><button title="Terminate account" onClick={()=>setUserStatus(u.uid,"terminated")}><UserX size={15}/></button></>:<button title="Reactivate account" onClick={()=>setUserStatus(u.uid,"active")}><UserCheck size={15}/></button>}<button title="Remove account" onClick={()=>setUserStatus(u.uid,"removed")}><X size={15}/></button></div></div>)}{!adminUsers.length&&<div className="no-users">No user accounts have been created yet.</div>}</div></div>
        <div className="admin-footnote"><ShieldCheck size={16}/> User access codes are only shown once when created. Store them securely and share them directly with the intended user.</div>
      </section>}
    </main>
    {toast&&<div className="toast"><span>{toast}</span><button onClick={()=>setToast("")}><X size={15}/></button></div>}
    {(showNewDm||showGroup)&&<div className="modal-overlay" onClick={()=>{setShowNewDm(false);setShowGroup(false)}}><div className="modal-card" onClick={e=>e.stopPropagation()}><div className="modal-head"><div><span className="overline">{showNewDm?"MESSAGING":"GROUP CHAT"}</span><h2>{showNewDm?"New direct message":"Create a group"}</h2></div><button onClick={()=>{setShowNewDm(false);setShowGroup(false)}}><X/></button></div>{showNewDm?<form onSubmit={startDm}><label>Workspace email<input type="email" value={dmEmail} onChange={e=>setDmEmail(e.target.value)} placeholder="person@example.com" required/></label><p className="modal-help">The person must already have a Wondermod account.</p><button className="blue-btn wide">Start conversation</button></form>:<form onSubmit={createGroup}><label>Group name<input value={groupName} onChange={e=>setGroupName(e.target.value)} placeholder="e.g. Design Team" required/></label><label>Member emails<input value={groupEmails} onChange={e=>setGroupEmails(e.target.value)} placeholder="alex@example.com, sam@example.com" required/></label><p className="modal-help">Add at least two existing users. Separate email addresses with commas.</p><button className="blue-btn wide">Create group</button></form>}</div></div>}
  </div>;
}
export default App;