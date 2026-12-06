import { createClient } from '@supabase/supabase-js';

const env = import.meta.env;
const configured = Boolean(env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY &&
  !env.VITE_SUPABASE_URL.includes('YOUR_PROJECT_ID') &&
  !env.VITE_SUPABASE_ANON_KEY.includes('YOUR_SUPABASE'));
const supabase = configured ? createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY) : null;

const $ = (id) => document.getElementById(id);
const dialogs = ['authDialog','nameDialog','createDialog','chatDialog'];
let session = null, guestName = localStorage.getItem('hs_guest_name') || '', activeRoom = null, messageChannel = null, messageSubscription = null;
let authMode = 'signin';
const seedRooms = [
  {id:'sample-toronto',name:'Toronto After Hours',country:'Canada',city:'Toronto',description:'Meet locals, share stories and discover the city.',emoji:'🍁',sample:true},
  {id:'sample-vancouver',name:'Vancouver Connect',country:'Canada',city:'Vancouver',description:'West coast conversations, coffee and community.',emoji:'🌊',sample:true},
  {id:'sample-nyc',name:'New York City',country:'United States',city:'New York',description:'The city that never runs out of stories.',emoji:'🗽',sample:true},
  {id:'sample-london',name:'London Lounge',country:'United Kingdom',city:'London',description:'A friendly corner for Londoners and visitors.',emoji:'☕',sample:true},
  {id:'sample-mumbai',name:'Mumbai Meetup',country:'India',city:'Mumbai',description:'Big city energy. New people. Good conversations.',emoji:'🌆',sample:true},
  {id:'sample-sydney',name:'Sydney Social',country:'Australia',city:'Sydney',description:'Say g’day and find your local crowd.',emoji:'☀️',sample:true}
];
let rooms = [...seedRooms];
const icons = {'Canada':'🍁','United States':'🗽','United Kingdom':'☕','India':'🌆','Australia':'☀️'};
function toast(message){$('toast').textContent=message;$('toast').classList.add('show');setTimeout(()=>$('toast').classList.remove('show'),2600)}
function currentName(){return session?.user?.email?.split('@')[0] || guestName || 'Guest'}
function updateIdentity(){$('identity').textContent=session ? `Signed in · ${currentName()}` : guestName ? `Guest · ${guestName}` : 'Browsing as guest';$('authButton').textContent=session?'Sign out':'Sign in';}
function safe(s=''){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function renderRooms(){
 const query=$('searchInput').value.trim().toLowerCase(), country=$('countryFilter').value;
 const filtered=rooms.filter(r=>(!country||r.country===country)&&(!query||`${r.name} ${r.city} ${r.country} ${r.description||''}`.toLowerCase().includes(query)));
 $('roomGrid').innerHTML=filtered.length?filtered.map(r=>`<article class="room-card"><div class="room-top"><span class="room-emoji">${safe(r.emoji||icons[r.country]||'💬')}</span><span class="room-location">${safe(r.city)}, ${safe(r.country)}</span></div><h3>${safe(r.name)}</h3><p>${safe(r.description||'A place to meet and talk.')}</p><div class="room-bottom"><span class="room-members">${r.sample?'Community preview':'Public room'}</span><button class="join-link" data-room="${safe(r.id)}">Join room ↗</button></div></article>`).join(''):'<div class="empty-state">No rooms found. Try another search or create a new room.</div>';
 document.querySelectorAll('[data-room]').forEach(b=>b.addEventListener('click',()=>joinRoom(b.dataset.room)));
}
async function loadRooms(){
 if(!supabase){$('roomNote').textContent='Preview mode: connect Supabase to enable accounts, room creation and live chat.';renderRooms();return}
 const {data,error}=await supabase.from('rooms').select('*').eq('is_public',true).order('created_at',{ascending:false});
 if(error){console.error(error);$('roomNote').textContent='Could not load live rooms. Check the Supabase setup steps in README.';renderRooms();return}
 const liveRooms=data.map(r=>({...r,emoji:icons[r.country]||'💬'}));const liveNames=new Set(liveRooms.map(r=>r.name));rooms=[...liveRooms,...seedRooms.filter(r=>!liveNames.has(r.name))];renderRooms();
}
async function refreshSession(){if(!supabase){updateIdentity();return}const {data}=await supabase.auth.getSession();session=data.session;updateIdentity()}
function openAuth(mode='signin'){authMode=mode;$('authTitle').textContent=mode==='signin'?'Come on in.':'Create your account.';$('authSubtitle').textContent=mode==='signin'?'Sign in to keep your conversations connected.':'Join HelloStranger and keep your conversations connected.';$('authSubmit').textContent=mode==='signin'?'Sign in':'Create account';$('authMode').textContent=mode==='signin'?'New here? Create an account':'Already have an account? Sign in';$('authMessage').textContent='';$('authDialog').showModal()}
async function joinRoom(id){
 if(!session&&!guestName){$('nameDialog').showModal();$('guestForm').dataset.pendingRoom=id;return}
 activeRoom=rooms.find(r=>r.id===id);if(!activeRoom)return;
 $('chatTitle').textContent=activeRoom.name;$('chatSubtitle').textContent=`${activeRoom.city}, ${activeRoom.country} · Be kind. Keep it welcoming.`;$('messages').innerHTML='<div class="empty-chat">Loading conversation…</div>';$('chatDialog').showModal();
 if(messageChannel){await supabase?.removeChannel(messageChannel);messageChannel=null}
 if(!supabase||activeRoom.sample){$('messages').innerHTML='<div class="empty-chat">This is a room preview. Connect Supabase and create a live room to start messaging.</div>';return}
 await loadMessages(activeRoom.id);
 messageChannel=supabase.channel(`room-${activeRoom.id}`).on('postgres_changes',{event:'INSERT',schema:'public',table:'messages',filter:`room_id=eq.${activeRoom.id}`},payload=>appendMessage(payload.new)).subscribe();
}
function appendMessage(m){
 if($('messages').querySelector('.empty-chat'))$('messages').innerHTML='';
 const mine=session&&m.user_id===session.user.id;
 const div=document.createElement('div');div.className=`message${mine?' mine':''}`;
 const meta=document.createElement('div');meta.className='message-meta';meta.textContent=`${m.display_name||'Guest'} · ${new Date(m.created_at).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}`;
 const bubble=document.createElement('div');bubble.className='bubble';bubble.textContent=m.body;
 div.append(meta,bubble);$('messages').append(div);$('messages').scrollTop=$('messages').scrollHeight;
}
async function loadMessages(roomId){
 const {data,error}=await supabase.from('messages').select('*').eq('room_id',roomId).order('created_at',{ascending:true}).limit(100);
 if(error){$('messages').innerHTML='<div class="empty-chat">Unable to load messages. Check your database policies.</div>';return}
 $('messages').innerHTML='';if(!data.length)$('messages').innerHTML='<div class="empty-chat">No messages yet. Be the first to say hello.</div>';else data.forEach(appendMessage);
}
$('searchInput').addEventListener('input',renderRooms);$('countryFilter').addEventListener('change',renderRooms);
$('authButton').addEventListener('click',async()=>{if(session&&supabase){await supabase.auth.signOut();session=null;updateIdentity();toast('You have signed out.')}else openAuth()});
$('authMode').addEventListener('click',()=>openAuth(authMode==='signin'?'signup':'signin'));
$('authForm').addEventListener('submit',async e=>{e.preventDefault();if(!supabase){$('authMessage').textContent='Add your Supabase project URL and publishable/anon key to enable sign-in.';return}
 const email=$('email').value,password=$('password').value;$('authSubmit').disabled=true;
 const result=authMode==='signup'?await supabase.auth.signUp({email,password}):await supabase.auth.signInWithPassword({email,password});
 $('authSubmit').disabled=false;if(result.error){$('authMessage').textContent=result.error.message;return}
 if(authMode==='signup'&&!result.data.session){$('authMessage').textContent='Account created. Check your email to confirm, then sign in.';return}
 session=result.data.session;$('authDialog').close();updateIdentity();toast(authMode==='signup'?'Account created. Welcome!':'Welcome back!');
});
$('guestButton').addEventListener('click',()=>{if(guestName){toast(`You're joining as ${guestName}`);document.querySelector('#explore').scrollIntoView({behavior:'smooth'});}else $('nameDialog').showModal()});
$('guestForm').addEventListener('submit',e=>{e.preventDefault();guestName=$('guestName').value.trim();if(!guestName)return;localStorage.setItem('hs_guest_name',guestName);$('nameDialog').close();updateIdentity();const pending=e.currentTarget.dataset.pendingRoom;delete e.currentTarget.dataset.pendingRoom;toast(`Welcome, ${guestName}`);if(pending)joinRoom(pending)});
$('createRoomButton').addEventListener('click',()=>{if(!session){toast('Please create an account and sign in to create a room.');openAuth('signup');return}$('createDialog').showModal()});
$('createForm').addEventListener('submit',async e=>{e.preventDefault();if(!supabase){$('createMessage').textContent='Supabase is not configured yet.';return}
 const payload={name:$('newRoomName').value.trim(),country:$('newRoomCountry').value,city:$('newRoomCity').value.trim(),description:$('newRoomDescription').value.trim(),created_by:session.user.id,is_public:true};
 const {data,error}=await supabase.from('rooms').insert(payload).select().single();if(error){$('createMessage').textContent=error.message;return}
 rooms.unshift({...data,emoji:icons[data.country]||'💬'});renderRooms();$('createDialog').close();e.currentTarget.reset();toast('Your room is live!');joinRoom(data.id);
});
$('messageForm').addEventListener('submit',async e=>{e.preventDefault();const body=$('messageInput').value.trim();if(!body||!activeRoom)return;if(!supabase||activeRoom.sample){toast('Live messaging is available after setup and in live rooms.');return}
 const {error}=await supabase.from('messages').insert({room_id:activeRoom.id,user_id:session?.user?.id||null,display_name:currentName(),body});
 if(error){toast(error.message);return}$('messageInput').value='';
});
$('closeChat').addEventListener('click',()=>{$('chatDialog').close();if(messageChannel&&supabase){supabase.removeChannel(messageChannel);messageChannel=null}});
$('year').textContent=new Date().getFullYear();
if(supabase){supabase.auth.onAuthStateChange((_event,s)=>{session=s;updateIdentity()})}
async function initializeApp() {
  await refreshSession();
  updateIdentity();
  await loadRooms();
}

initializeApp();
