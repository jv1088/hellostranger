
import { createClient } from '@supabase/supabase-js';

const env = import.meta.env;

const configured = Boolean(
  env.VITE_SUPABASE_URL &&
  env.VITE_SUPABASE_ANON_KEY &&
  !env.VITE_SUPABASE_URL.includes('YOUR_PROJECT_ID') &&
  !env.VITE_SUPABASE_ANON_KEY.includes('YOUR_SUPABASE')
);

const supabase = configured
  ? createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY)
  : null;

const $ = (id) => document.getElementById(id);

let session = null;
let guestName = localStorage.getItem('hs_guest_name') || '';
let activeRoom = null;
let messageChannel = null;
let authMode = 'signin';
let rooms = [];

// Unique identity for each browser tab.
const presenceKey = globalThis.crypto?.randomUUID
  ? globalThis.crypto.randomUUID()
  : `hs-${Date.now()}-${Math.random().toString(36).slice(2)}`;

// Presence channels, one per public room.
const presenceChannels = new Map();
const presenceData = new Map();
const presenceSubscribed = new Set();

const icons = {
  Canada: '🍁',
  'United States': '🗽',
  'United Kingdom': '☕',
  India: '🌆',
  Australia: '☀️'
};

// ------------------------------------
// GENERAL HELPERS
// ------------------------------------

function toast(message) {
  $('toast').textContent = message;
  $('toast').classList.add('show');
  setTimeout(() => $('toast').classList.remove('show'), 3000);
}

function currentName() {
  return (
    session?.user?.email?.split('@')[0] ||
    guestName ||
    'Guest'
  ).trim().slice(0, 24);
}

function updateIdentity() {
  $('identity').textContent = session
    ? `Signed in · ${currentName()}`
    : guestName
      ? `Guest · ${guestName}`
      : 'Browsing as guest';

  $('authButton').textContent = session ? 'Sign out' : 'Sign in';
}

function safe(s = '') {
  return String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

// ------------------------------------
// LIVE PRESENCE
// ------------------------------------

function getPresenceUsers(roomId) {
  const state = presenceData.get(roomId) || {};

  return Object.values(state)
    .flat()
    .filter(user => user && user.display_name);
}

function getOnlineCount(roomId) {
  return getPresenceUsers(roomId).length;
}

function renderPresencePanel(roomId) {
  if (!roomId || activeRoom?.id !== roomId) return;

  const countElement = $('presenceCount');
  const usersElement = $('presenceUsers');

  if (!countElement || !usersElement) {
    console.error('Presence HTML elements are missing.');
    return;
  }

  const users = getPresenceUsers(roomId);

  countElement.textContent = `${users.length} online`;

  usersElement.innerHTML = users.length
    ? users.map(user => `
        <span class="presence-user">
          <span class="presence-user-dot"></span>
          ${safe(user.display_name)}
        </span>
      `).join('')
    : '<span class="presence-empty">No one is here yet.</span>';
}

async function trackPresence(roomId) {
  const channel = presenceChannels.get(roomId);

  if (!channel || !presenceSubscribed.has(roomId)) {
    console.log('Presence not ready yet:', roomId);
    return;
  }

  const visitor = {
    display_name: currentName(),
    user_id: session?.user?.id || null,
    online_at: new Date().toISOString()
  };

  console.log('Tracking visitor:', visitor);

  const { error } = await channel.track(visitor);

  if (error) {
    console.error('PRESENCE TRACK ERROR:', error);
  } else {
    console.log('PRESENCE TRACK SUCCESS:', visitor.display_name);
  }
}

async function untrackPresence(roomId) {
  const channel = presenceChannels.get(roomId);

  if (!channel || !presenceSubscribed.has(roomId)) return;

  const { error } = await channel.untrack();

  if (error) {
    console.error('PRESENCE UNTRACK ERROR:', error);
  } else {
    console.log('PRESENCE UNTRACK SUCCESS:', roomId);
  }
}

function createPresenceChannel(room) {
  if (!supabase || presenceChannels.has(room.id)) return;

  console.log('Creating Presence channel:', room.name);

  const channel = supabase.channel(
    `room-presence-${room.id}`,
    {
      config: {
        presence: {
          key: presenceKey
        }
      }
    }
  );

  channel.on(
    'presence',
    { event: 'sync' },
    () => {
      const state = channel.presenceState();

      console.log('PRESENCE SYNC:', room.name, state);

      presenceData.set(room.id, state);

      renderRooms();

      if (activeRoom?.id === room.id) {
        renderPresencePanel(room.id);
      }
    }
  );

  channel.subscribe(async status => {
    console.log('PRESENCE STATUS:', room.name, status);

    if (status === 'SUBSCRIBED') {
      presenceSubscribed.add(room.id);

      presenceData.set(room.id, channel.presenceState());

      renderRooms();

      if (activeRoom?.id === room.id) {
        await trackPresence(room.id);
        renderPresencePanel(room.id);
      }
    }

    if (
      status === 'CHANNEL_ERROR' ||
      status === 'TIMED_OUT' ||
      status === 'CLOSED'
    ) {
      console.error(
        'PRESENCE CONNECTION PROBLEM:',
        room.name,
        status
      );

      presenceSubscribed.delete(room.id);
    }
  });

  presenceChannels.set(room.id, channel);
}

function ensurePresenceChannels() {
  if (!supabase) return;

  rooms.forEach(room => {
    createPresenceChannel(room);
  });
}

// ------------------------------------
// ROOM LIST
// ------------------------------------

function renderRooms() {
  const query = $('searchInput').value.trim().toLowerCase();
  const country = $('countryFilter').value;

  const filtered = rooms.filter(r =>
    (!country || r.country === country) &&
    (!query ||
      `${r.name} ${r.city} ${r.country} ${r.description || ''}`
        .toLowerCase()
        .includes(query))
  );

  $('roomGrid').innerHTML = filtered.length
    ? filtered.map(r => {
        const onlineCount = getOnlineCount(r.id);

        return `
          <article class="room-card">
            <div class="room-top">
              <span class="room-emoji">${safe(r.emoji || icons[r.country] || '💬')}</span>
              <span class="room-location">${safe(r.city)}, ${safe(r.country)}</span>
            </div>

            <h3>${safe(r.name)}</h3>

            <p>${safe(r.description || 'A place to meet and talk.')}</p>

            <div class="room-bottom">
              <span class="room-members">
                <span class="room-online-dot"></span>
                ${onlineCount} online
              </span>

              <button class="join-link" data-room="${safe(r.id)}">
                Join room ↗
              </button>
            </div>
          </article>
        `;
      }).join('')
    : '<div class="empty-state">No public rooms found. Try another search or create a new room.</div>';

  document.querySelectorAll('[data-room]').forEach(button => {
    button.addEventListener('click', () => {
      joinRoom(button.dataset.room);
    });
  });
}

async function loadRooms() {
  if (!supabase) {
    rooms = [];

    $('roomNote').textContent =
      'Supabase is not configured. Check your Vercel environment variables.';

    renderRooms();
    return;
  }

  $('roomNote').textContent = 'Loading communities...';

  const { data, error } = await supabase
    .from('rooms')
    .select('*')
    .eq('is_public', true)
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Room loading error:', error);

    rooms = [];

    $('roomNote').textContent =
      `Unable to load rooms: ${error.message}`;

    renderRooms();
    return;
  }

  rooms = (data || []).map(room => ({
    ...room,
    emoji: icons[room.country] || '💬'
  }));

  $('roomNote').textContent = rooms.length
    ? `${rooms.length} communities available. Find your people.`
    : 'No communities found yet. Create the first one.';

  renderRooms();

  // Subscribe to Presence in every public room.
  ensurePresenceChannels();
}

// ------------------------------------
// AUTHENTICATION
// ------------------------------------

async function refreshSession() {
  if (!supabase) {
    updateIdentity();
    return;
  }

  const { data, error } = await supabase.auth.getSession();

  if (error) console.error('Session error:', error);

  session = data?.session || null;

  updateIdentity();
}

function openAuth(mode = 'signin') {
  authMode = mode;

  $('authTitle').textContent =
    mode === 'signin'
      ? 'Come on in.'
      : 'Create your account.';

  $('authSubtitle').textContent =
    mode === 'signin'
      ? 'Sign in to keep your conversations connected.'
      : 'Join HelloStranger and keep your conversations connected.';

  $('authSubmit').textContent =
    mode === 'signin' ? 'Sign in' : 'Create account';

  $('authMode').textContent =
    mode === 'signin'
      ? 'New here? Create an account'
      : 'Already have an account? Sign in';

  $('authMessage').textContent = '';

  $('authDialog').showModal();
}

// ------------------------------------
// JOIN ROOM
// ------------------------------------

async function joinRoom(id) {
  if (!session && !guestName) {
    $('nameDialog').showModal();
    $('guestForm').dataset.pendingRoom = id;
    return;
  }

  const room = rooms.find(r => r.id === id);

  if (!room) {
    toast('This room could not be found. Refresh and try again.');
    return;
  }

  if (activeRoom && activeRoom.id !== room.id) {
    await untrackPresence(activeRoom.id);
  }

  activeRoom = room;

  createPresenceChannel(room);

  $('chatTitle').textContent = room.name;

  $('chatSubtitle').textContent =
    `${room.city}, ${room.country} · Be kind. Keep it welcoming.`;

  $('messages').innerHTML =
    '<div class="empty-chat">Loading conversation...</div>';

  $('presenceCount').textContent = 'Connecting...';

  $('presenceUsers').innerHTML =
    '<span class="presence-empty">Connecting to room...</span>';

  $('chatDialog').showModal();

  if (messageChannel && supabase) {
    const oldChannel = messageChannel;
    messageChannel = null;
    await supabase.removeChannel(oldChannel);
  }

  if (!supabase) {
    $('messages').innerHTML =
      '<div class="empty-chat">Chat is unavailable because Supabase is not configured.</div>';
    return;
  }

  // Track immediately if already subscribed.
  // Otherwise the SUBSCRIBED callback will track the visitor.
  await trackPresence(room.id);

  await loadMessages(room.id);

  messageChannel = supabase
    .channel(`room-${room.id}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'messages',
        filter: `room_id=eq.${room.id}`
      },
      payload => {
        if (activeRoom?.id === room.id) {
          appendMessage(payload.new);
        }
      }
    )
    .subscribe(status => {
      if (status === 'CHANNEL_ERROR') {
        console.error('Realtime message subscription failed.');
        toast('Live message updates are unavailable. Check Supabase Realtime settings.');
      }
    });

  renderPresencePanel(room.id);
}

// ------------------------------------
// MESSAGES
// ------------------------------------

function appendMessage(m) {
  if (!m || !m.body) return;

  const messages = $('messages');

  if (messages.querySelector('.empty-chat')) {
    messages.innerHTML = '';
  }

  const mine = session && m.user_id === session.user.id;

  const div = document.createElement('div');
  div.className = `message${mine ? ' mine' : ''}`;

  const meta = document.createElement('div');
  meta.className = 'message-meta';

  meta.textContent =
    `${m.display_name || 'Guest'} · ${new Date(m.created_at).toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit'
    })}`;

  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.textContent = m.body;

  div.append(meta, bubble);

  messages.append(div);

  messages.scrollTop = messages.scrollHeight;
}

async function loadMessages(roomId) {
  const { data, error } = await supabase
    .from('messages')
    .select('*')
    .eq('room_id', roomId)
    .order('created_at', { ascending: true })
    .limit(100);

  if (error) {
    console.error('Message loading error:', error);

    $('messages').innerHTML =
      `<div class="empty-chat">Unable to load messages: ${safe(error.message)}</div>`;

    return;
  }

  $('messages').innerHTML = '';

  if (!data || !data.length) {
    $('messages').innerHTML =
      '<div class="empty-chat">No messages yet. Be the first to say hello.</div>';

    return;
  }

  data.forEach(appendMessage);
}

// ------------------------------------
// SEARCH AND FILTERS
// ------------------------------------

$('searchInput').addEventListener('input', renderRooms);
$('countryFilter').addEventListener('change', renderRooms);

// ------------------------------------
// SIGN IN / SIGN OUT
// ------------------------------------

$('authButton').addEventListener('click', async () => {
  if (session && supabase) {
    const { error } = await supabase.auth.signOut();

    if (error) {
      toast(error.message);
      return;
    }

    session = null;

    updateIdentity();

    if (activeRoom) {
      await trackPresence(activeRoom.id);
    }

    toast('You have signed out.');
  } else {
    openAuth();
  }
});

$('authMode').addEventListener('click', () => {
  openAuth(authMode === 'signin' ? 'signup' : 'signin');
});

$('authForm').addEventListener('submit', async e => {
  e.preventDefault();

  if (!supabase) {
    $('authMessage').textContent = 'Supabase is not configured.';
    return;
  }

  const email = $('email').value.trim();
  const password = $('password').value;

  $('authSubmit').disabled = true;

  const result = authMode === 'signup'
    ? await supabase.auth.signUp({ email, password })
    : await supabase.auth.signInWithPassword({ email, password });

  $('authSubmit').disabled = false;

  if (result.error) {
    $('authMessage').textContent = result.error.message;
    return;
  }

  if (authMode === 'signup' && !result.data.session) {
    $('authMessage').textContent =
      'Account created. Check your email to confirm, then sign in.';
    return;
  }

  session = result.data.session;

  $('authDialog').close();

  updateIdentity();

  if (activeRoom) {
    await trackPresence(activeRoom.id);
  }

  toast(authMode === 'signup'
    ? 'Account created. Welcome!'
    : 'Welcome back!');
});

// ------------------------------------
// GUEST ACCESS
// ------------------------------------

$('guestButton').addEventListener('click', () => {
  if (guestName) {
    toast(`You're joining as ${guestName}`);

    document.querySelector('#explore').scrollIntoView({
      behavior: 'smooth'
    });
  } else {
    $('nameDialog').showModal();
  }
});

$('guestForm').addEventListener('submit', e => {
  e.preventDefault();

  guestName = $('guestName').value.trim().slice(0, 24);

  if (!guestName) return;

  localStorage.setItem('hs_guest_name', guestName);

  $('nameDialog').close();

  updateIdentity();

  const pendingRoom = e.currentTarget.dataset.pendingRoom;

  delete e.currentTarget.dataset.pendingRoom;

  toast(`Welcome, ${guestName}`);

  if (pendingRoom) {
    joinRoom(pendingRoom);
  }
});

// ------------------------------------
// CREATE A ROOM
// ------------------------------------

$('createRoomButton').addEventListener('click', () => {
  if (!session) {
    toast('Please create an account and sign in to create a room.');
    openAuth('signup');
    return;
  }

  $('createDialog').showModal();
});

$('createForm').addEventListener('submit', async e => {
  e.preventDefault();

  if (!supabase || !session) {
    $('createMessage').textContent = 'Please sign in first.';
    return;
  }

  const payload = {
    name: $('newRoomName').value.trim(),
    country: $('newRoomCountry').value,
    city: $('newRoomCity').value.trim(),
    description: $('newRoomDescription').value.trim(),
    created_by: session.user.id,
    is_public: true
  };

  const { data, error } = await supabase
    .from('rooms')
    .insert(payload)
    .select()
    .single();

  if (error) {
    $('createMessage').textContent = error.message;
    return;
  }

  rooms.unshift({
    ...data,
    emoji: icons[data.country] || '💬'
  });

  renderRooms();

  ensurePresenceChannels();

  $('createDialog').close();

  e.currentTarget.reset();

  toast('Your room is live!');

  joinRoom(data.id);
});

// ------------------------------------
// SEND MESSAGE
// ------------------------------------

$('messageForm').addEventListener('submit', async e => {
  e.preventDefault();

  const input = $('messageInput');
  const body = input.value.trim();

  if (!body || !activeRoom) return;

  if (!supabase) {
    toast('Chat is unavailable. Check your Supabase configuration.');
    return;
  }

  if (body.length > 1000) {
    toast('Messages must be 1,000 characters or fewer.');
    return;
  }

  const sendButton =
    e.currentTarget.querySelector('button[type="submit"]');

  if (sendButton) sendButton.disabled = true;

  const payload = {
    room_id: activeRoom.id,
    user_id: session?.user?.id || null,
    display_name: currentName(),
    body
  };

  try {
    const { error } = await supabase
      .from('messages')
      .insert(payload);

    if (error) {
      console.error('Message sending error:', error);
      toast(`Message not sent: ${error.message}`);
      return;
    }

    input.value = '';
  } catch (error) {
    console.error('Unexpected message error:', error);
    toast('Something went wrong while sending your message.');
  } finally {
    if (sendButton) sendButton.disabled = false;
  }
});

// ------------------------------------
// CLOSE CHAT
// ------------------------------------

$('chatDialog').addEventListener('close', async () => {
  const roomId = activeRoom?.id;

  if (roomId) {
    await untrackPresence(roomId);
  }

  activeRoom = null;

  if (messageChannel && supabase) {
    const oldChannel = messageChannel;
    messageChannel = null;

    await supabase.removeChannel(oldChannel);
  }
});

$('closeChat').addEventListener('click', () => {
  $('chatDialog').close();
});

// ------------------------------------
// AUTH STATE CHANGES
// ------------------------------------

if (supabase) {
  supabase.auth.onAuthStateChange((_event, s) => {
    session = s;
    updateIdentity();

    if (activeRoom) {
      // Defer tracking outside the auth callback.
      setTimeout(() => {
        if (activeRoom) {
          trackPresence(activeRoom.id);
        }
      }, 0);
    }
  });
}

// ------------------------------------
// PAGE CLEANUP
// ------------------------------------

window.addEventListener('beforeunload', () => {
  // Supabase also removes presence automatically when
  // the connection closes or the browser disconnects.
  if (activeRoom) {
    untrackPresence(activeRoom.id);
  }
});

// ------------------------------------
// INITIALIZE
// ------------------------------------

$('year').textContent = new Date().getFullYear();

async function initializeApp() {
  await refreshSession();
  updateIdentity();
  await loadRooms();
}

initializeApp();
