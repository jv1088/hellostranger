import '../style.css';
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

const $ = id => document.getElementById(id);

let session = null;
let guestName = localStorage.getItem('hs_guest_name') || '';
let activeRoom = null;
let messageChannel = null;
let privateChannel = null;
let activePrivateUser = null;
let authMode = 'signin';
let rooms = [];

let pendingPrivateInbox = false;

const presenceKey = globalThis.crypto?.randomUUID
  ? globalThis.crypto.randomUUID()
  : `hs-${Date.now()}-${Math.random().toString(36).slice(2)}`;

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

function isAnonymousSession() {
  return Boolean(session?.user?.is_anonymous);
}

function isRegisteredSession() {
  return Boolean(session?.user && !isAnonymousSession());
}

function currentName() {
  if (isRegisteredSession()) {
    return (
      session.user.user_metadata?.display_name ||
      session.user.email?.split('@')[0] ||
      'Member'
    ).trim().slice(0, 24);
  }

  return (guestName || 'Guest').trim().slice(0, 24);
}

function updateIdentity() {
  $('identity').textContent = isRegisteredSession()
    ? `Signed in · ${currentName()}`
    : guestName
      ? `Guest · ${guestName}`
      : 'Browsing as guest';

  $('authButton').textContent =
    isRegisteredSession() ? 'Sign out' : 'Sign in';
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

function validUserId(id) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    String(id || '')
  );
}

function formatTime(value) {
  return new Date(value).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit'
  });
}

// ------------------------------------
// GUEST AUTHENTICATION
// ------------------------------------

async function ensureGuestSession() {
  if (!supabase) {
    toast('Chat is currently unavailable. Please try again later.');
    return false;
  }

  if (session?.user?.id) return true;

  if (!guestName) return false;

  const { data, error } = await supabase.auth.signInAnonymously();

  if (error) {
    console.error('Anonymous sign-in error:', error);
    toast(`Guest access error: ${error.message}`);
    return false;
  }

  session = data.session;

  updateIdentity();

  console.log('Guest session created:', session?.user?.id);

  return Boolean(session?.user?.id);
}

// ------------------------------------
// LIVE PRESENCE
// ------------------------------------

function getPresenceUsers(roomId) {
  const state = presenceData.get(roomId) || {};
  const users = Object.values(state).flat();
  const unique = new Map();

  users.forEach(user => {
    if (!user || !user.display_name || !user.user_id) return;

    if (!unique.has(user.user_id)) {
      unique.set(user.user_id, user);
    }
  });

  return [...unique.values()];
}

function getOnlineCount(roomId) {
  return getPresenceUsers(roomId).length;
}

function renderPresencePanel(roomId) {
  if (!roomId || activeRoom?.id !== roomId) return;

  const countElement = $('presenceCount');
  const usersElement = $('presenceUsers');

  if (!countElement || !usersElement) return;

  const users = getPresenceUsers(roomId);

  countElement.textContent = `${users.length} online`;

  usersElement.innerHTML = users.length
    ? users.map(user => {
        const isMe = user.user_id === session?.user?.id;

        return `
          <button
            type="button"
            class="presence-user"
            data-private-user="${safe(user.user_id)}"
            data-private-name="${safe(user.display_name)}"
            ${isMe ? 'disabled aria-label="You"' : 'aria-label="Message ' + safe(user.display_name) + '"'}
            title="${isMe ? 'You' : 'Send a private message'}"
          >
            <span class="presence-user-dot"></span>
            <span>${safe(user.display_name)}${isMe ? ' (You)' : ''}</span>
          </button>
        `;
      }).join('')
    : '<span class="presence-empty">No one is here yet.</span>';
}

async function trackPresence(roomId) {
  const channel = presenceChannels.get(roomId);

  if (!channel || !presenceSubscribed.has(roomId)) return;

  if (!session?.user?.id) return;

  const visitor = {
    display_name: currentName(),
    user_id: session.user.id,
    online_at: new Date().toISOString()
  };

  const { error } = await channel.track(visitor);

  if (error) {
    console.error('PRESENCE TRACK ERROR:', error);
  }
}

async function untrackPresence(roomId) {
  const channel = presenceChannels.get(roomId);

  if (!channel || !presenceSubscribed.has(roomId)) return;

  const { error } = await channel.untrack();

  if (error) {
    console.error('PRESENCE UNTRACK ERROR:', error);
  }
}

function createPresenceChannel(room) {
  if (!supabase || presenceChannels.has(room.id)) return;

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

  channel.on('presence', { event: 'sync' }, () => {
    presenceData.set(room.id, channel.presenceState());

    renderRooms();

    if (activeRoom?.id === room.id) {
      renderPresencePanel(room.id);
    }
  });

  channel.subscribe(async status => {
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
      console.error('Presence connection problem:', room.name, status);
      presenceSubscribed.delete(room.id);
    }
  });

  presenceChannels.set(room.id, channel);
}

function ensurePresenceChannels() {
  if (!supabase) return;
  rooms.forEach(createPresenceChannel);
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
    : '<div class="empty-state">No public rooms found. Try another search or create a new one.</div>';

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
    $('roomNote').textContent = `Unable to load rooms: ${error.message}`;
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
    mode === 'signin' ? 'Come on in.' : 'Create your account.';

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
// JOIN PUBLIC ROOM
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

  if (!session && !(await ensureGuestSession())) return;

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
        toast('Live message updates are unavailable.');
      }
    });

  renderPresencePanel(room.id);
}

// ------------------------------------
// PUBLIC MESSAGES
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
    `${m.display_name || 'Guest'} · ${formatTime(m.created_at)}`;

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
// PRIVATE MESSAGING: INBOX
// ------------------------------------

async function openPrivateInbox() {
  if (!supabase) {
    toast('Private messaging is currently unavailable.');
    return;
  }

  if (!session?.user?.id) {
    if (!guestName) {
      pendingPrivateInbox = true;
      $('nameDialog').showModal();
      return;
    }

    if (!(await ensureGuestSession())) return;
  }

  $('privateDialog').showModal();
  showInbox();
  subscribePrivateMessages();
  await loadInbox();
}

function showInbox() {
  activePrivateUser = null;

  $('inboxView').hidden = false;
  $('privateChatView').hidden = true;

  $('privateMessages').innerHTML = '';
  $('privateMessageInput').value = '';
}

async function showPrivateConversation(userId, name) {
  if (!validUserId(userId) || userId === session?.user?.id) return;

  activePrivateUser = {
    id: userId,
    name: String(name || 'HelloStranger').slice(0, 24)
  };

  $('inboxView').hidden = true;
  $('privateChatView').hidden = false;

  $('privateChatTitle').textContent = activePrivateUser.name;
  $('privateMessages').innerHTML =
    '<div class="empty-chat">Loading private conversation...</div>';

  await loadPrivateConversation();
}

async function loadInbox() {
  if (!session?.user?.id || !supabase) return;

  const list = $('conversationList');
  const uid = session.user.id;

  list.innerHTML =
    '<div class="empty-chat">Loading conversations...</div>';

  const { data, error } = await supabase
    .from('private_messages')
    .select('*')
    .or(`sender_id.eq.${uid},recipient_id.eq.${uid}`)
    .order('created_at', { ascending: false })
    .limit(200);

  if (error) {
    console.error('Private inbox error:', error);
    list.innerHTML =
      `<div class="empty-chat">Unable to load inbox: ${safe(error.message)}</div>`;
    return;
  }

  // Ignore a response if the account changed while it was loading.
  if (session?.user?.id !== uid) return;

  const latestByUser = new Map();

  (data || []).forEach(message => {
    const otherId =
      message.sender_id === uid
        ? message.recipient_id
        : message.sender_id;

    const otherName =
      message.sender_id === uid
        ? message.recipient_name
        : message.sender_name;

    if (!latestByUser.has(otherId)) {
      latestByUser.set(otherId, {
        id: otherId,
        name: otherName || 'HelloStranger',
        body: message.body,
        created_at: message.created_at
      });
    }
  });

  const conversations = [...latestByUser.values()];

  if (!conversations.length) {
    list.innerHTML =
      '<div class="empty-chat">No private conversations yet. Select someone online to say hello.</div>';
    return;
  }

  list.innerHTML = conversations.map(conversation => `
    <button
      type="button"
      class="inbox-conversation"
      data-inbox-user="${safe(conversation.id)}"
      data-inbox-name="${safe(conversation.name)}"
    >
      <span class="inbox-avatar">${safe(conversation.name.charAt(0).toUpperCase())}</span>
      <span class="inbox-conversation-content">
        <strong>${safe(conversation.name)}</strong>
        <span>${safe(conversation.body)}</span>
      </span>
      <time>${formatTime(conversation.created_at)}</time>
    </button>
  `).join('');
}

// ------------------------------------
// PRIVATE MESSAGING: CONVERSATION
// ------------------------------------

async function loadPrivateConversation() {
  if (!activePrivateUser || !session?.user?.id || !supabase) return;

  const uid = session.user.id;
  const targetId = activePrivateUser.id;

  const { data, error } = await supabase
    .from('private_messages')
    .select('*')
    .or(
      `and(sender_id.eq.${uid},recipient_id.eq.${targetId}),and(sender_id.eq.${targetId},recipient_id.eq.${uid})`
    )
    .order('created_at', { ascending: true })
    .limit(300);

  if (error) {
    console.error('Private conversation error:', error);
    $('privateMessages').innerHTML =
      `<div class="empty-chat">Unable to load messages: ${safe(error.message)}</div>`;
    return;
  }

  // Prevent an older request from replacing a newer conversation.
  if (
    session?.user?.id !== uid ||
    activePrivateUser?.id !== targetId
  ) return;

  renderPrivateMessages(data || []);
}

function renderPrivateMessages(messages) {
  const container = $('privateMessages');

  container.innerHTML = '';

  if (!messages.length) {
    container.innerHTML =
      '<div class="empty-chat">Say hello and start a private conversation.</div>';
    return;
  }

  messages.forEach(message => {
    const mine = message.sender_id === session?.user?.id;

    const item = document.createElement('div');
    item.className = `private-message${mine ? ' mine' : ''}`;

    const meta = document.createElement('div');
    meta.className = 'private-message-meta';
    meta.textContent =
      `${mine ? 'You' : message.sender_name} · ${formatTime(message.created_at)}`;

    const bubble = document.createElement('div');
    bubble.className = 'private-message-bubble';
    bubble.textContent = message.body;

    item.append(meta, bubble);
    container.append(item);
  });

  container.scrollTop = container.scrollHeight;
}

async function sendPrivateMessage(event) {
  event.preventDefault();

  if (!activePrivateUser || !session?.user?.id || !supabase) return;

  const input = $('privateMessageInput');
  const body = input.value.trim();

  if (!body) return;

  if (body.length > 1000) {
    toast('Private messages must be 1,000 characters or fewer.');
    return;
  }

  const button = event.currentTarget.querySelector('button[type="submit"]');

  if (button) button.disabled = true;

  const payload = {
    sender_id: session.user.id,
    recipient_id: activePrivateUser.id,
    sender_name: currentName(),
    recipient_name: activePrivateUser.name,
    body
  };

  try {
    const { error } = await supabase
      .from('private_messages')
      .insert(payload);

    if (error) {
      console.error('Private message sending error:', error);
      toast(`Message not sent: ${error.message}`);
      return;
    }

    input.value = '';

    await loadPrivateConversation();
    await loadInbox();
  } catch (error) {
    console.error('Unexpected private message error:', error);
    toast('Something went wrong while sending your private message.');
  } finally {
    if (button) button.disabled = false;
  }
}

// ------------------------------------
// PRIVATE MESSAGE REALTIME
// ------------------------------------

async function removePrivateSubscription() {
  if (!privateChannel || !supabase) return;

  const oldChannel = privateChannel;
  privateChannel = null;

  await supabase.removeChannel(oldChannel);
}

function subscribePrivateMessages() {
  if (
    !supabase ||
    !session?.user?.id ||
    !$('privateDialog').open
  ) return;

  const uid = session.user.id;

  if (privateChannel) {
    removePrivateSubscription();
  }

  privateChannel = supabase
    .channel(`private-messages-${uid}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'private_messages',
        filter: `recipient_id=eq.${uid}`
      },
      payload => handlePrivateMessageUpdate(payload.new)
    )
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'private_messages',
        filter: `sender_id=eq.${uid}`
      },
      payload => handlePrivateMessageUpdate(payload.new)
    )
    .subscribe(status => {
      if (status === 'CHANNEL_ERROR') {
        console.error('Private messaging Realtime subscription failed.');
        toast('Private message live updates are unavailable.');
      }
    });
}

async function handlePrivateMessageUpdate(message) {
  if (!message || !session?.user?.id) return;

  await loadInbox();

  if (
    activePrivateUser &&
    (
      message.sender_id === activePrivateUser.id ||
      message.recipient_id === activePrivateUser.id
    )
  ) {
    await loadPrivateConversation();
  }

  if (
    message.recipient_id === session.user.id &&
    $('privateDialog').open
  ) {
    toast(`New private message from ${message.sender_name}`);
  }
}

// ------------------------------------
// SEARCH AND FILTERS
// ------------------------------------

$('searchInput').addEventListener('input', renderRooms);
$('countryFilter').addEventListener('change', renderRooms);

// ------------------------------------
// ONLINE USER CLICK: OPEN PRIVATE CHAT
// ------------------------------------

$('presenceUsers').addEventListener('click', async event => {
  const button = event.target.closest('[data-private-user]');

  if (!button || button.disabled) return;

  if (!session?.user?.id) {
    toast('Please join as a guest or sign in first.');
    return;
  }

  if (!$('privateDialog').open) {
    $('privateDialog').showModal();
    subscribePrivateMessages();
  }

  await showPrivateConversation(
    button.dataset.privateUser,
    button.dataset.privateName
  );
});

// ------------------------------------
// INBOX EVENTS
// ------------------------------------

$('inboxButton').addEventListener('click', openPrivateInbox);

$('privateClose').addEventListener('click', () => {
  $('privateDialog').close();
});

$('backToInbox').addEventListener('click', async () => {
  showInbox();
  await loadInbox();
});

$('privateMessageForm').addEventListener(
  'submit',
  sendPrivateMessage
);

$('conversationList').addEventListener('click', async event => {
  const button = event.target.closest('[data-inbox-user]');

  if (!button) return;

  await showPrivateConversation(
    button.dataset.inboxUser,
    button.dataset.inboxName
  );
});

// ------------------------------------
// SIGN IN / SIGN OUT
// ------------------------------------

$('authButton').addEventListener('click', async () => {
  if (isRegisteredSession() && supabase) {
    const { error } = await supabase.auth.signOut();

    if (error) {
      toast(error.message);
      return;
    }

    session = null;
    updateIdentity();

    if ($('privateDialog').open) {
      $('privateDialog').close();
    }

    if (activeRoom) {
      await untrackPresence(activeRoom.id);
    }

    toast('You have signed out.');
  } else {
    openAuth();
  }
});

$('authMode').addEventListener('click', () => {
  openAuth(authMode === 'signin' ? 'signup' : 'signin');
});

$('authForm').addEventListener('submit', async event => {
  event.preventDefault();

  if (!supabase) {
    $('authMessage').textContent = 'Supabase is not configured.';
    return;
  }

  const email = $('email').value.trim();
  const password = $('password').value;

  $('authSubmit').disabled = true;

  let result;

  try {
    if (authMode === 'signup' && isAnonymousSession()) {
      result = await supabase.auth.updateUser({
        email,
        password
      });
    } else if (authMode === 'signup') {
      result = await supabase.auth.signUp({ email, password });
    } else {
      result = await supabase.auth.signInWithPassword({
        email,
        password
      });
    }
  } catch (error) {
    $('authSubmit').disabled = false;
    $('authMessage').textContent = error.message || 'Authentication failed.';
    return;
  }

  $('authSubmit').disabled = false;

  if (result.error) {
    $('authMessage').textContent = result.error.message;
    return;
  }

  if (authMode === 'signup' && !result.data.session) {
    $('authMessage').textContent =
      'Account created. Check your email to confirm your address, then sign in.';
    return;
  }

  if (result.data.session) {
    session = result.data.session;
  } else if (result.data.user) {
    const { data } = await supabase.auth.getSession();
    session = data.session;
  }

  $('authDialog').close();

  updateIdentity();

  if (activeRoom) {
    await trackPresence(activeRoom.id);
    renderPresencePanel(activeRoom.id);
  }

  if ($('privateDialog').open) {
    subscribePrivateMessages();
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

$('guestForm').addEventListener('submit', async event => {
  event.preventDefault();

  guestName = $('guestName').value.trim().slice(0, 24);

  if (!guestName) return;

  localStorage.setItem('hs_guest_name', guestName);

  if (!(await ensureGuestSession())) return;

  $('nameDialog').close();

  updateIdentity();

  const pendingRoom = event.currentTarget.dataset.pendingRoom;
  delete event.currentTarget.dataset.pendingRoom;

  const shouldOpenInbox = pendingPrivateInbox;
  pendingPrivateInbox = false;

  toast(`Welcome, ${guestName}`);

  if (pendingRoom) {
    joinRoom(pendingRoom);
  } else if (shouldOpenInbox) {
    openPrivateInbox();
  }
});

// ------------------------------------
// CREATE A ROOM
// ------------------------------------

$('createRoomButton').addEventListener('click', () => {
  if (!isRegisteredSession()) {
    toast('Please create an account and sign in to create a room.');
    openAuth('signup');
    return;
  }

  $('createDialog').showModal();
});

$('createForm').addEventListener('submit', async event => {
  event.preventDefault();

  if (!supabase || !isRegisteredSession()) {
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
  event.currentTarget.reset();

  toast('Your room is live!');
  joinRoom(data.id);
});

// ------------------------------------
// SEND PUBLIC MESSAGE
// ------------------------------------

$('messageForm').addEventListener('submit', async event => {
  event.preventDefault();

  const input = $('messageInput');
  const body = input.value.trim();

  if (!body || !activeRoom) return;

  if (!supabase || !session?.user?.id) {
    toast('Please join as a guest or sign in before sending messages.');
    return;
  }

  if (body.length > 1000) {
    toast('Messages must be 1,000 characters or fewer.');
    return;
  }

  const button = event.currentTarget.querySelector('button[type="submit"]');

  if (button) button.disabled = true;

  const payload = {
    room_id: activeRoom.id,
    user_id: session.user.id,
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
    if (button) button.disabled = false;
  }
});

// ------------------------------------
// CLOSE PUBLIC CHAT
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
// CLOSE PRIVATE CHAT
// ------------------------------------

$('privateDialog').addEventListener('close', async () => {
  activePrivateUser = null;
  await removePrivateSubscription();
});

// ------------------------------------
// AUTH STATE CHANGES
// ------------------------------------

if (supabase) {
  supabase.auth.onAuthStateChange((_event, newSession) => {
    session = newSession;

    updateIdentity();

    if (activeRoom) {
      setTimeout(async () => {
        if (activeRoom) {
          await trackPresence(activeRoom.id);
          renderPresencePanel(activeRoom.id);
        }
      }, 0);
    }

    if ($('privateDialog').open && session?.user?.id) {
      setTimeout(() => {
        subscribePrivateMessages();
      }, 0);
    } else if (!session?.user?.id && privateChannel) {
      setTimeout(() => {
        removePrivateSubscription();
      }, 0);
    }
  });
}

// ------------------------------------
// PAGE CLEANUP
// ------------------------------------

window.addEventListener('beforeunload', () => {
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
