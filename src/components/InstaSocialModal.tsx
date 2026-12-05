import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Bookmark,
  Camera,
  Check,
  Compass,
  Grid,
  Heart,
  Home,
  Image as ImageIcon,
  LogOut,
  MessageCircle,
  PlusSquare,
  Search,
  Send,
  Sparkles,
  Trash2,
  User as UserIcon,
  UserPlus,
  X,
} from 'lucide-react';

interface SocialComment {
  id: string;
  author: string;
  text: string;
  createdAt: string;
}

interface SocialPost {
  id: string;
  author: string;
  location?: string;
  caption: string;
  imageDataUrl?: string;
  gradient?: string;
  likedBy: string[];
  comments: SocialComment[];
  createdAt: string;
}

interface SocialStory {
  id: string;
  author: string;
  text: string;
  imageDataUrl?: string;
  gradient: string;
  createdAt: string;
}

interface PublicSocialUser {
  username: string;
  fullName: string;
  bio: string;
  avatarUrl?: string;
  avatarGradient: string;
  followers: string[];
  following: string[];
  verified?: boolean;
  createdAt: string;
}

interface SocialNotification {
  id: string;
  recipient: string;
  actor: string;
  type: 'like' | 'comment' | 'follow' | 'dm';
  text: string;
  postId?: string;
  read: boolean;
  createdAt: string;
}

interface SocialDmMessage {
  id: string;
  threadKey: string;
  from: string;
  to: string;
  text: string;
  createdAt: string;
}

interface InstaSocialModalProps {
  passcode: string;
  onClose: () => void;
}

type MainTab = 'home' | 'explore' | 'create' | 'activity' | 'profile' | 'dms';

const SESSION_USER_KEY = 'vanicare_instaban_current_user';
const SAVED_KEY = 'vanicare_social_saved_v1';

const GRADIENTS = [
  'from-amber-500 via-rose-500 to-purple-600',
  'from-teal-500 via-cyan-500 to-indigo-600',
  'from-fuchsia-600 via-purple-600 to-slate-900',
  'from-orange-500 via-amber-500 to-pink-500',
];

async function compressImageFile(file: File, maxSide = 880): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result || ''));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.8));
      };
      img.onerror = () => resolve(String(reader.result || ''));
      img.src = String(reader.result || '');
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function makeThreadKey(a: string, b: string): string {
  if (a === 'all' || b === 'all') return 'group:all';
  return [a.toLowerCase(), b.toLowerCase()].sort().join('::');
}

function formatRelativeTime(iso: string): string {
  const diffSec = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

export const InstaSocialModal: React.FC<InstaSocialModalProps> = ({ passcode, onClose }) => {
  // Auth state
  const [currentUsername, setCurrentUsername] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem(SESSION_USER_KEY);
    } catch {
      return null;
    }
  });
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [authUsername, setAuthUsername] = useState('');
  const [authFullName, setAuthFullName] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authBio, setAuthBio] = useState('');
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  // Social data state
  const [users, setUsers] = useState<PublicSocialUser[]>([]);
  const [posts, setPosts] = useState<SocialPost[]>([]);
  const [stories, setStories] = useState<SocialStory[]>([]);
  const [notifications, setNotifications] = useState<SocialNotification[]>([]);
  const [dms, setDms] = useState<SocialDmMessage[]>([]);
  const [savedIds, setSavedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(SAVED_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  // Navigation & UI state
  const [tab, setTab] = useState<MainTab>('home');
  const [feedFilter, setFeedFilter] = useState<'all' | 'following'>('all');
  const [viewingProfileUsername, setViewingProfileUsername] = useState<string | null>(null);
  const [profileSubTab, setProfileSubTab] = useState<'posts' | 'saved'>('posts');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeDmTarget, setActiveDmTarget] = useState<string | null>(null); // 'all' or username
  const [dmDraft, setDmDraft] = useState('');

  // Overlays
  const [expandedComments, setExpandedComments] = useState<Record<string, boolean>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [heartPopId, setHeartPopId] = useState<string | null>(null);
  const [likesModalPost, setLikesModalPost] = useState<SocialPost | null>(null);
  const [followListModal, setFollowListModal] = useState<{
    title: string;
    usernames: string[];
  } | null>(null);
  const [activeStory, setActiveStory] = useState<SocialStory | null>(null);
  const [showStoryComposer, setShowStoryComposer] = useState(false);
  const [storyText, setStoryText] = useState('');
  const [storyImage, setStoryImage] = useState<string | undefined>(undefined);
  const [storyGradient, setStoryGradient] = useState(GRADIENTS[0]);

  // Edit Profile modal
  const [showEditProfile, setShowEditProfile] = useState(false);
  const [editFullName, setEditFullName] = useState('');
  const [editBio, setEditBio] = useState('');
  const [editAvatar, setEditAvatar] = useState<string | undefined>(undefined);
  const [savingProfile, setSavingProfile] = useState(false);

  // Create Post form
  const [newCaption, setNewCaption] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const [newImage, setNewImage] = useState<string | undefined>(undefined);
  const [newGradient, setNewGradient] = useState(GRADIENTS[0]);
  const [posting, setPosting] = useState(false);

  const dmBottomRef = useRef<HTMLDivElement | null>(null);

  const applySnapshot = (data: {
    users?: PublicSocialUser[];
    posts?: SocialPost[];
    stories?: SocialStory[];
    notifications?: SocialNotification[];
    dms?: SocialDmMessage[];
  }) => {
    if (Array.isArray(data.users)) setUsers(data.users);
    if (Array.isArray(data.posts)) setPosts(data.posts);
    if (Array.isArray(data.stories)) setStories(data.stories);
    if (Array.isArray(data.notifications)) setNotifications(data.notifications);
    if (Array.isArray(data.dms)) setDms(data.dms);
  };

  const fetchFeed = async (viewer = currentUsername) => {
    if (!viewer) return;
    try {
      const res = await fetch(`/api/social/feed?viewer=${encodeURIComponent(viewer)}`, {
        headers: { 'x-secret-passcode': passcode },
      });
      if (!res.ok) return;
      const data = await res.json();
      applySnapshot(data);
    } catch {
      // ignore transient network errors
    }
  };

  useEffect(() => {
    if (!currentUsername) return;
    fetchFeed(currentUsername);
    const timer = window.setInterval(() => fetchFeed(currentUsername), 3500);
    return () => window.clearInterval(timer);
  }, [currentUsername, passcode]);

  useEffect(() => {
    if (tab === 'dms' && activeDmTarget) {
      dmBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [dms.length, tab, activeDmTarget]);

  const currentUser = useMemo(
    () => users.find((u) => u.username === currentUsername) || null,
    [users, currentUsername]
  );

  const userMap = useMemo(() => {
    const map = new Map<string, PublicSocialUser>();
    for (const u of users) map.set(u.username, u);
    return map;
  }, [users]);

  const unreadNotifCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const loginSuccess = (username: string, snapshot: Parameters<typeof applySnapshot>[0]) => {
    setCurrentUsername(username);
    try {
      sessionStorage.setItem(SESSION_USER_KEY, username);
    } catch {
      // ignore
    }
    applySnapshot(snapshot);
    setTab('home');
    setViewingProfileUsername(null);
    setAuthError('');
    setAuthPassword('');
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    setAuthBusy(true);
    setAuthError('');

    const endpoint = authMode === 'signup' ? '/api/social/auth/register' : '/api/social/auth/login';
    const body =
      authMode === 'signup'
        ? {
            passcode,
            username: authUsername,
            fullName: authFullName,
            password: authPassword,
            bio: authBio,
          }
        : {
            passcode,
            username: authUsername,
            password: authPassword,
          };

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as {
        user?: PublicSocialUser;
        error?: string;
      } & Parameters<typeof applySnapshot>[0];

      if (!res.ok || !data.user) {
        setAuthError(data.error || 'Authentication failed.');
      } else {
        loginSuccess(data.user.username, data);
      }
    } catch {
      setAuthError('Unable to reach server.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleDemoLogin = async () => {
    setAuthBusy(true);
    setAuthError('');
    try {
      const res = await fetch('/api/social/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode, username: 'campus_vibes', password: 'demo' }),
      });
      const data = await res.json();
      if (res.ok && data.user) {
        loginSuccess(data.user.username, data);
      } else {
        setAuthError(data.error || 'Demo sign-in unavailable.');
      }
    } catch {
      setAuthError('Unable to reach server.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = () => {
    setCurrentUsername(null);
    try {
      sessionStorage.removeItem(SESSION_USER_KEY);
    } catch {
      // ignore
    }
    setViewingProfileUsername(null);
    setActiveDmTarget(null);
    setTab('home');
  };

  const handleToggleFollow = async (targetUsername: string) => {
    if (!currentUsername || targetUsername === currentUsername) return;
    try {
      const res = await fetch('/api/social/follow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          passcode,
          actor: currentUsername,
          target: targetUsername,
        }),
      });
      if (res.ok) {
        applySnapshot(await res.json());
      }
    } catch {
      // ignore
    }
  };

  const handleToggleLike = async (postId: string, onlyLike = false) => {
    if (!currentUsername) return;
    const target = posts.find((p) => p.id === postId);
    if (!target) return;
    if (onlyLike && target.likedBy.includes(currentUsername)) {
      setHeartPopId(postId);
      setTimeout(() => setHeartPopId(null), 650);
      return;
    }

    if (!target.likedBy.includes(currentUsername)) {
      setHeartPopId(postId);
      setTimeout(() => setHeartPopId(null), 650);
    }

    try {
      const res = await fetch(`/api/social/posts/${encodeURIComponent(postId)}/like`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode, actor: currentUsername }),
      });
      if (res.ok) applySnapshot(await res.json());
    } catch {
      // ignore
    }
  };

  const handleAddComment = async (postId: string) => {
    if (!currentUsername) return;
    const text = (commentDrafts[postId] || '').trim();
    if (!text) return;
    setCommentDrafts((prev) => ({ ...prev, [postId]: '' }));
    setExpandedComments((prev) => ({ ...prev, [postId]: true }));

    try {
      const res = await fetch(`/api/social/posts/${encodeURIComponent(postId)}/comment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode, author: currentUsername, text }),
      });
      if (res.ok) applySnapshot(await res.json());
    } catch {
      // ignore
    }
  };

  const handleDeletePost = async (postId: string) => {
    if (!currentUsername) return;
    try {
      const res = await fetch(`/api/social/posts/${encodeURIComponent(postId)}/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode, actor: currentUsername }),
      });
      if (res.ok) applySnapshot(await res.json());
    } catch {
      // ignore
    }
  };

  const toggleSavePost = (id: string) => {
    setSavedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try {
        localStorage.setItem(SAVED_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUsername || (!newCaption.trim() && !newImage) || posting) return;
    setPosting(true);
    try {
      const res = await fetch('/api/social/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          passcode,
          author: currentUsername,
          caption: newCaption.trim(),
          location: newLocation.trim() || undefined,
          imageDataUrl: newImage,
          gradient: newGradient,
        }),
      });
      if (res.ok) applySnapshot(await res.json());
      setNewCaption('');
      setNewLocation('');
      setNewImage(undefined);
      setTab('home');
    } finally {
      setPosting(false);
    }
  };

  const handleCreateStory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUsername || (!storyText.trim() && !storyImage)) return;
    try {
      const res = await fetch('/api/social/stories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          passcode,
          author: currentUsername,
          text: storyText.trim(),
          imageDataUrl: storyImage,
          gradient: storyGradient,
        }),
      });
      if (res.ok) applySnapshot(await res.json());
    } finally {
      setShowStoryComposer(false);
      setStoryText('');
      setStoryImage(undefined);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUsername || savingProfile) return;
    setSavingProfile(true);
    try {
      const res = await fetch('/api/social/profile/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          passcode,
          username: currentUsername,
          fullName: editFullName,
          bio: editBio,
          avatarUrl: editAvatar ?? '',
        }),
      });
      if (res.ok) applySnapshot(await res.json());
      setShowEditProfile(false);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleOpenActivity = async () => {
    setViewingProfileUsername(null);
    setTab('activity');
    if (currentUsername && unreadNotifCount > 0) {
      try {
        const res = await fetch('/api/social/notifications/read', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passcode, username: currentUsername }),
        });
        if (res.ok) applySnapshot(await res.json());
      } catch {
        // ignore
      }
    }
  };

  const handleSendDm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUsername || !activeDmTarget || !dmDraft.trim()) return;
    const text = dmDraft.trim();
    setDmDraft('');
    try {
      const res = await fetch('/api/social/dms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          passcode,
          from: currentUsername,
          to: activeDmTarget,
          text,
        }),
      });
      if (res.ok) applySnapshot(await res.json());
    } catch {
      // ignore
    }
  };

  const openProfile = (username: string) => {
    setViewingProfileUsername(username);
    setProfileSubTab('posts');
    setTab('profile');
  };

  const renderAvatar = (username: string, sizeClass = 'w-9 h-9 text-sm') => {
    const profile = userMap.get(username);
    if (profile?.avatarUrl) {
      return (
        <img
          src={profile.avatarUrl}
          alt={username}
          className={`${sizeClass} rounded-full object-cover shrink-0 border border-slate-200`}
        />
      );
    }
    return (
      <div
        className={`${sizeClass} rounded-full bg-gradient-to-tr ${
          profile?.avatarGradient || GRADIENTS[0]
        } text-white font-black flex items-center justify-center shrink-0`}
      >
        {username.slice(0, 1).toUpperCase()}
      </div>
    );
  };

  // ================= AUTH SCREEN (INSTAGRAM SIGN IN / SIGN UP) =================
  if (!currentUsername) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="InstaBan Sign In"
        className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
      >
        <div className="bg-white text-slate-900 rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-slate-200 space-y-5 relative">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close InstaBan"
            className="absolute top-4 right-4 p-1.5 rounded-full hover:bg-slate-100 text-slate-500"
          >
            <X className="w-5 h-5" />
          </button>

          <div className="text-center space-y-2 pt-1">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-tr from-amber-500 via-pink-500 to-purple-600 text-white flex items-center justify-center shadow-lg">
              <Camera className="w-7 h-7" />
            </div>
            <h2 className="text-2xl font-black tracking-tight bg-gradient-to-r from-pink-600 via-rose-500 to-amber-500 bg-clip-text text-transparent">
              InstaBan
            </h2>
            <p className="text-xs font-medium text-slate-500">
              {authMode === 'login'
                ? 'Sign in to follow creators, post photos & DM'
                : 'Create your account to join InstaBan'}
            </p>
          </div>

          <form onSubmit={handleAuthSubmit} className="space-y-3">
            <div>
              <input
                type="text"
                required
                value={authUsername}
                onChange={(e) => setAuthUsername(e.target.value)}
                placeholder="Username (e.g. ayush_nayak)"
                className="w-full rounded-xl bg-slate-50 border border-slate-300 focus:border-pink-500 focus:outline-none px-3.5 py-2.5 text-sm"
              />
            </div>

            {authMode === 'signup' && (
              <>
                <input
                  type="text"
                  required
                  value={authFullName}
                  onChange={(e) => setAuthFullName(e.target.value)}
                  placeholder="Full Name"
                  className="w-full rounded-xl bg-slate-50 border border-slate-300 focus:border-pink-500 focus:outline-none px-3.5 py-2.5 text-sm"
                />
                <input
                  type="text"
                  value={authBio}
                  onChange={(e) => setAuthBio(e.target.value)}
                  placeholder="Bio (optional)"
                  className="w-full rounded-xl bg-slate-50 border border-slate-300 focus:border-pink-500 focus:outline-none px-3.5 py-2.5 text-sm"
                />
              </>
            )}

            <input
              type="password"
              required
              value={authPassword}
              onChange={(e) => setAuthPassword(e.target.value)}
              placeholder="Password (min 3 characters)"
              className="w-full rounded-xl bg-slate-50 border border-slate-300 focus:border-pink-500 focus:outline-none px-3.5 py-2.5 text-sm"
            />

            {authError && (
              <p className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                {authError}
              </p>
            )}

            <button
              type="submit"
              disabled={authBusy}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-pink-600 via-rose-500 to-amber-500 text-white font-extrabold text-sm shadow-md disabled:opacity-50"
            >
              {authBusy
                ? 'Please wait...'
                : authMode === 'login'
                ? 'Log In'
                : 'Sign Up'}
            </button>
          </form>

          <div className="relative flex py-1 items-center">
            <div className="flex-grow border-t border-slate-200" />
            <span className="flex-shrink mx-3 text-[11px] font-bold text-slate-400">OR</span>
            <div className="flex-grow border-t border-slate-200" />
          </div>

          <button
            type="button"
            disabled={authBusy}
            onClick={handleDemoLogin}
            className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs shadow transition"
          >
            Quick Demo Sign In (@campus_vibes)
          </button>

          <div className="text-center text-xs text-slate-600 pt-1">
            {authMode === 'login' ? (
              <>
                Don&apos;t have an account?{' '}
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('signup');
                    setAuthError('');
                  }}
                  className="font-extrabold text-pink-600"
                >
                  Sign up
                </button>
              </>
            ) : (
              <>
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('login');
                    setAuthError('');
                  }}
                  className="font-extrabold text-pink-600"
                >
                  Log in
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Computed lists for signed-in UI
  const visibleFeedPosts =
    feedFilter === 'following' && currentUser
      ? posts.filter(
          (p) => p.author === currentUser.username || currentUser.following.includes(p.author)
        )
      : posts;

  const profileTargetUsername = viewingProfileUsername || currentUsername;
  const profileUser = userMap.get(profileTargetUsername);
  const isOwnProfile = profileTargetUsername === currentUsername;
  const profilePosts =
    isOwnProfile && profileSubTab === 'saved'
      ? posts.filter((p) => savedIds.includes(p.id))
      : posts.filter((p) => p.author === profileTargetUsername);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredUsers = users.filter(
    (u) =>
      u.username !== currentUsername &&
      (!normalizedQuery ||
        u.username.toLowerCase().includes(normalizedQuery) ||
        u.fullName.toLowerCase().includes(normalizedQuery))
  );
  const filteredExplorePosts = posts.filter(
    (p) =>
      !normalizedQuery ||
      p.caption.toLowerCase().includes(normalizedQuery) ||
      p.author.toLowerCase().includes(normalizedQuery) ||
      (p.location || '').toLowerCase().includes(normalizedQuery)
  );

  const activeThreadKey = activeDmTarget
    ? makeThreadKey(currentUsername, activeDmTarget)
    : null;
  const activeThreadMessages = activeThreadKey
    ? dms.filter((d) => d.threadKey === activeThreadKey)
    : [];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="InstaBan App"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center sm:p-4"
    >
      <div className="bg-white text-slate-900 w-full h-full sm:h-[92vh] sm:max-h-[780px] sm:max-w-md sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden border border-slate-200">
        {/* Top Instagram Bar */}
        <header className="px-4 py-3 border-b border-slate-200 bg-white flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            {tab === 'profile' && !isOwnProfile ? (
              <button
                type="button"
                onClick={() => {
                  setViewingProfileUsername(null);
                  setTab('home');
                }}
                className="p-1 rounded-full hover:bg-slate-100 text-slate-700"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            ) : tab === 'dms' && activeDmTarget ? (
              <button
                type="button"
                onClick={() => setActiveDmTarget(null)}
                className="p-1 rounded-full hover:bg-slate-100 text-slate-700"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            ) : (
              <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-amber-500 via-pink-500 to-purple-600 text-white flex items-center justify-center shadow">
                <Camera className="w-4 h-4" />
              </div>
            )}

            <span className="font-black text-lg tracking-tight bg-gradient-to-r from-pink-600 via-rose-500 to-amber-500 bg-clip-text text-transparent">
              {tab === 'profile' && !isOwnProfile
                ? `@${profileTargetUsername}`
                : tab === 'dms' && activeDmTarget
                ? activeDmTarget === 'all'
                  ? 'Community Group'
                  : `@${activeDmTarget}`
                : 'InstaBan'}
            </span>

            {tab === 'home' && (
              <div className="flex items-center bg-slate-100 rounded-full p-0.5 ml-1">
                <button
                  type="button"
                  onClick={() => setFeedFilter('all')}
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold transition ${
                    feedFilter === 'all' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
                  }`}
                >
                  For You
                </button>
                <button
                  type="button"
                  onClick={() => setFeedFilter('following')}
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold transition ${
                    feedFilter === 'following'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-500'
                  }`}
                >
                  Following
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleOpenActivity}
              aria-label="Activity"
              className="relative p-2 rounded-full hover:bg-slate-100 text-slate-700"
            >
              <Heart className={`w-5 h-5 ${tab === 'activity' ? 'fill-rose-500 text-rose-500' : ''}`} />
              {unreadNotifCount > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-rose-500" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setViewingProfileUsername(null);
                setTab('dms');
              }}
              aria-label="Direct Messages"
              className="p-2 rounded-full hover:bg-slate-100 text-slate-700"
            >
              <Send className={`w-5 h-5 ${tab === 'dms' ? 'text-pink-600' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close InstaBan"
              className="p-2 rounded-full hover:bg-slate-100 text-slate-500"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto bg-slate-50">
          {/* ================= HOME FEED ================= */}
          {tab === 'home' && (
            <div className="pb-4">
              {/* Stories Bar */}
              <div className="bg-white border-b border-slate-200 px-3 py-3 flex items-center gap-3 overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setShowStoryComposer(true)}
                  className="flex flex-col items-center gap-1 shrink-0"
                >
                  <div className="w-16 h-16 rounded-full border-2 border-dashed border-pink-400 bg-pink-50 flex items-center justify-center text-pink-600">
                    <PlusSquare className="w-6 h-6" />
                  </div>
                  <span className="text-[11px] font-semibold text-slate-700">Your Story</span>
                </button>

                {stories.map((story) => (
                  <button
                    key={story.id}
                    type="button"
                    onClick={() => setActiveStory(story)}
                    className="flex flex-col items-center gap-1 shrink-0 max-w-[70px]"
                  >
                    <div className="p-[2.5px] rounded-full bg-gradient-to-tr from-amber-400 via-pink-500 to-purple-600">
                      <div className="w-14 h-14 rounded-full bg-white p-0.5 overflow-hidden flex items-center justify-center">
                        {story.imageDataUrl ? (
                          <img
                            src={story.imageDataUrl}
                            alt={story.author}
                            className="w-full h-full object-cover rounded-full"
                          />
                        ) : (
                          <div
                            className={`w-full h-full rounded-full bg-gradient-to-br ${story.gradient} text-white flex items-center justify-center font-black text-base`}
                          >
                            {story.author.slice(0, 1).toUpperCase()}
                          </div>
                        )}
                      </div>
                    </div>
                    <span className="text-[11px] font-medium text-slate-700 truncate w-full text-center">
                      {story.author}
                    </span>
                  </button>
                ))}
              </div>

              {/* Posts */}
              {visibleFeedPosts.length === 0 ? (
                <div className="text-center py-14 px-6 space-y-2 text-slate-500">
                  <p className="font-bold text-sm text-slate-700">
                    No posts in your Following feed yet.
                  </p>
                  <p className="text-xs">
                    Follow people in Explore or switch to For You!
                  </p>
                  <button
                    type="button"
                    onClick={() => setTab('explore')}
                    className="mt-2 px-4 py-2 rounded-xl bg-pink-600 text-white text-xs font-bold"
                  >
                    Find People to Follow
                  </button>
                </div>
              ) : (
                <div className="space-y-3 pt-2">
                  {visibleFeedPosts.map((post) => {
                    const isLiked = post.likedBy.includes(currentUsername);
                    const isSaved = savedIds.includes(post.id);
                    const isOpenComments = Boolean(expandedComments[post.id]);
                    const isOwn = post.author === currentUsername;
                    const authorObj = userMap.get(post.author);
                    const isFollowingAuthor = Boolean(
                      currentUser?.following.includes(post.author)
                    );

                    return (
                      <article
                        key={post.id}
                        className="bg-white border-y border-slate-200 overflow-hidden"
                      >
                        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => openProfile(post.author)}
                            className="flex items-center gap-2.5 text-left min-w-0"
                          >
                            {renderAvatar(post.author, 'w-9 h-9 text-sm')}
                            <div className="min-w-0">
                              <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1">
                                <span className="truncate">@{post.author}</span>
                                {authorObj?.verified && (
                                  <BadgeCheck className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">
                                {post.location ? `${post.location} • ` : ''}
                                {formatRelativeTime(post.createdAt)}
                              </div>
                            </div>
                          </button>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {!isOwn && (
                              <button
                                type="button"
                                onClick={() => handleToggleFollow(post.author)}
                                className={`px-3 py-1 rounded-lg text-xs font-extrabold transition ${
                                  isFollowingAuthor
                                    ? 'bg-slate-100 text-slate-700 border border-slate-200'
                                    : 'bg-sky-500 hover:bg-sky-600 text-white'
                                }`}
                              >
                                {isFollowingAuthor ? 'Following' : 'Follow'}
                              </button>
                            )}
                            {isOwn && (
                              <button
                                type="button"
                                onClick={() => handleDeletePost(post.id)}
                                aria-label="Delete your post"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div
                          onDoubleClick={() => handleToggleLike(post.id, true)}
                          className="relative select-none cursor-pointer bg-slate-900"
                        >
                          {post.imageDataUrl ? (
                            <img
                              src={post.imageDataUrl}
                              alt={post.caption || 'Social post'}
                              className="w-full max-h-[380px] object-cover"
                            />
                          ) : (
                            <div
                              className={`w-full min-h-[240px] bg-gradient-to-br ${
                                post.gradient || GRADIENTS[0]
                              } p-6 flex items-center justify-center text-center`}
                            >
                              <p className="text-white font-extrabold text-lg leading-snug drop-shadow">
                                {post.caption}
                              </p>
                            </div>
                          )}

                          {heartPopId === post.id && (
                            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                              <Heart className="w-20 h-20 text-white fill-rose-500 drop-shadow-2xl animate-ping" />
                            </div>
                          )}
                        </div>

                        <div className="px-3.5 pt-2.5 pb-1 flex items-center justify-between">
                          <div className="flex items-center gap-4">
                            <button
                              type="button"
                              onClick={() => handleToggleLike(post.id)}
                              aria-label="Like post"
                              className="hover:scale-105 transition"
                            >
                              <Heart
                                className={`w-6 h-6 ${
                                  isLiked ? 'fill-rose-500 text-rose-500' : 'text-slate-800'
                                }`}
                              />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedComments((prev) => ({
                                  ...prev,
                                  [post.id]: !prev[post.id],
                                }))
                              }
                              aria-label="Toggle comments"
                              className="text-slate-800 hover:text-pink-600 transition"
                            >
                              <MessageCircle className="w-6 h-6" />
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => toggleSavePost(post.id)}
                            aria-label="Save post"
                            className="text-slate-800 hover:text-amber-600 transition"
                          >
                            <Bookmark
                              className={`w-6 h-6 ${
                                isSaved ? 'fill-slate-900 text-slate-900' : 'text-slate-800'
                              }`}
                            />
                          </button>
                        </div>

                        <div className="px-3.5 pb-3 space-y-1.5">
                          <button
                            type="button"
                            onClick={() => setLikesModalPost(post)}
                            className="text-xs font-extrabold text-slate-900 hover:underline"
                          >
                            {post.likedBy.length}{' '}
                            {post.likedBy.length === 1 ? 'like' : 'likes'}
                          </button>

                          {post.imageDataUrl && post.caption && (
                            <p className="text-xs text-slate-800 leading-relaxed">
                              <button
                                type="button"
                                onClick={() => openProfile(post.author)}
                                className="font-extrabold mr-1.5 hover:underline"
                              >
                                @{post.author}
                              </button>
                              {post.caption}
                            </p>
                          )}

                          {post.comments.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedComments((prev) => ({
                                  ...prev,
                                  [post.id]: !isOpenComments,
                                }))
                              }
                              className="block text-xs font-semibold text-slate-500"
                            >
                              {isOpenComments
                                ? 'Hide comments'
                                : `View all ${post.comments.length} comment${
                                    post.comments.length === 1 ? '' : 's'
                                  }`}
                            </button>
                          )}

                          {isOpenComments && (
                            <div className="space-y-1 pt-1">
                              {post.comments.map((cmt) => (
                                <p key={cmt.id} className="text-xs text-slate-800">
                                  <button
                                    type="button"
                                    onClick={() => openProfile(cmt.author)}
                                    className="font-extrabold mr-1.5 hover:underline"
                                  >
                                    @{cmt.author}
                                  </button>
                                  {cmt.text}
                                </p>
                              ))}
                            </div>
                          )}

                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleAddComment(post.id);
                            }}
                            className="flex items-center gap-2 pt-1.5 border-t border-slate-100"
                          >
                            <input
                              type="text"
                              value={commentDrafts[post.id] || ''}
                              onChange={(e) =>
                                setCommentDrafts((prev) => ({
                                  ...prev,
                                  [post.id]: e.target.value,
                                }))
                              }
                              placeholder="Add a comment..."
                              className="flex-1 text-xs bg-transparent focus:outline-none text-slate-800 placeholder:text-slate-400"
                            />
                            <button
                              type="submit"
                              disabled={!(commentDrafts[post.id] || '').trim()}
                              className="text-xs font-extrabold text-pink-600 disabled:opacity-40"
                            >
                              Post
                            </button>
                          </form>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ================= SEARCH & EXPLORE TAB ================= */}
          {tab === 'explore' && (
            <div className="p-3 space-y-4">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search people, captions, or locations..."
                  className="w-full rounded-xl bg-white border border-slate-300 pl-9 pr-3 py-2 text-xs font-semibold focus:outline-none focus:border-pink-500"
                />
              </div>

              {/* Accounts / Suggested */}
              <div className="space-y-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                  {normalizedQuery ? 'Matching Accounts' : 'Suggested For You'}
                </h3>
                <div className="space-y-1.5">
                  {filteredUsers.map((u) => {
                    const isFollowing = Boolean(currentUser?.following.includes(u.username));
                    return (
                      <div
                        key={u.username}
                        className="bg-white border border-slate-200 rounded-2xl px-3 py-2.5 flex items-center justify-between gap-2"
                      >
                        <button
                          type="button"
                          onClick={() => openProfile(u.username)}
                          className="flex items-center gap-2.5 text-left min-w-0"
                        >
                          {renderAvatar(u.username, 'w-10 h-10 text-sm')}
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1">
                              <span className="truncate">@{u.username}</span>
                              {u.verified && <BadgeCheck className="w-3.5 h-3.5 text-sky-500" />}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">{u.fullName}</div>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleToggleFollow(u.username)}
                          className={`px-3.5 py-1.5 rounded-xl text-xs font-extrabold shrink-0 transition ${
                            isFollowing
                              ? 'bg-slate-100 text-slate-800 border border-slate-200'
                              : 'bg-sky-500 hover:bg-sky-600 text-white'
                          }`}
                        >
                          {isFollowing ? 'Following' : 'Follow'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Explore Grid */}
              <div className="space-y-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                  Explore Posts ({filteredExplorePosts.length})
                </h3>
                <div className="grid grid-cols-3 gap-1.5">
                  {filteredExplorePosts.map((post) => (
                    <button
                      key={post.id}
                      type="button"
                      onClick={() => {
                        setFeedFilter('all');
                        setTab('home');
                      }}
                      className="aspect-square rounded-lg overflow-hidden bg-slate-200 relative"
                    >
                      {post.imageDataUrl ? (
                        <img
                          src={post.imageDataUrl}
                          alt={post.caption}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div
                          className={`w-full h-full bg-gradient-to-br ${
                            post.gradient || GRADIENTS[0]
                          } p-2 flex items-center justify-center`}
                        >
                          <p className="text-[10px] font-bold text-white line-clamp-4">
                            {post.caption}
                          </p>
                        </div>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ================= CREATE POST TAB ================= */}
          {tab === 'create' && (
            <form onSubmit={handleCreatePost} className="p-4 space-y-4">
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-pink-600" />
                <h3 className="text-base font-extrabold text-slate-900">Create New Post</h3>
              </div>

              <label className="block border-2 border-dashed border-slate-300 hover:border-pink-400 rounded-2xl p-4 text-center cursor-pointer bg-white transition">
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      setNewImage(await compressImageFile(file));
                    }
                  }}
                />
                {newImage ? (
                  <div className="space-y-2">
                    <img
                      src={newImage}
                      alt="Preview"
                      className="max-h-52 mx-auto rounded-xl object-cover"
                    />
                    <span className="inline-block text-xs font-bold text-pink-600">
                      Tap to change photo
                    </span>
                  </div>
                ) : (
                  <div className="py-4 space-y-1.5 text-slate-500">
                    <ImageIcon className="w-8 h-8 mx-auto text-pink-500" />
                    <div className="text-sm font-bold text-slate-800">
                      Upload Photo (or post a text card below)
                    </div>
                    <div className="text-xs">PNG / JPG automatically optimized</div>
                  </div>
                )}
              </label>

              {!newImage && (
                <div className="space-y-1.5">
                  <span className="text-xs font-bold text-slate-700">Card Background</span>
                  <div className="flex gap-2">
                    {GRADIENTS.map((grad) => (
                      <button
                        key={grad}
                        type="button"
                        onClick={() => setNewGradient(grad)}
                        className={`w-10 h-10 rounded-xl bg-gradient-to-br ${grad} ${
                          newGradient === grad ? 'ring-4 ring-pink-300 scale-105' : ''
                        }`}
                      />
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Caption *</label>
                <textarea
                  rows={3}
                  value={newCaption}
                  onChange={(e) => setNewCaption(e.target.value)}
                  placeholder="Write a caption..."
                  className="w-full rounded-xl border border-slate-300 focus:border-pink-500 focus:outline-none p-3 text-sm bg-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Location (optional)
                </label>
                <input
                  type="text"
                  value={newLocation}
                  onChange={(e) => setNewLocation(e.target.value)}
                  placeholder="e.g., Campus Courtyard"
                  className="w-full rounded-xl border border-slate-300 focus:border-pink-500 focus:outline-none px-3 py-2 text-sm bg-white"
                />
              </div>

              <button
                type="submit"
                disabled={posting || (!newCaption.trim() && !newImage)}
                className="w-full py-3 rounded-2xl bg-gradient-to-r from-pink-600 via-rose-500 to-amber-500 text-white font-extrabold text-sm shadow-md disabled:opacity-40"
              >
                {posting ? 'Sharing...' : 'Share Post'}
              </button>
            </form>
          )}

          {/* ================= ACTIVITY / NOTIFICATIONS TAB ================= */}
          {tab === 'activity' && (
            <div className="p-3 space-y-2.5">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 px-1">
                Notifications
              </h3>
              {notifications.length === 0 ? (
                <div className="text-center py-14 text-slate-500 text-xs">
                  No activity yet. Likes, comments, follows, and DMs appear here.
                </div>
              ) : (
                notifications.map((notif) => (
                  <button
                    key={notif.id}
                    type="button"
                    onClick={() => openProfile(notif.actor)}
                    className="w-full bg-white border border-slate-200 rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-left"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {renderAvatar(notif.actor, 'w-9 h-9 text-xs')}
                      <p className="text-xs text-slate-800 leading-snug">
                        <span className="font-extrabold">@{notif.actor}</span> {notif.text}{' '}
                        <span className="text-slate-400">
                          • {formatRelativeTime(notif.createdAt)}
                        </span>
                      </p>
                    </div>
                    {!notif.read && <span className="w-2 h-2 rounded-full bg-pink-500 shrink-0" />}
                  </button>
                ))
              )}
            </div>
          )}

          {/* ================= PROFILE TAB (SELF OR VISITING USER) ================= */}
          {tab === 'profile' && profileUser && (
            <div className="pb-6">
              <div className="bg-white border-b border-slate-200 p-4 space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div className="p-1 rounded-full bg-gradient-to-tr from-amber-400 via-pink-500 to-purple-600">
                    <div className="p-0.5 rounded-full bg-white">
                      {renderAvatar(profileUser.username, 'w-16 h-16 text-xl')}
                    </div>
                  </div>

                  <div className="flex-1 grid grid-cols-3 text-center">
                    <div>
                      <div className="text-base font-black text-slate-900">
                        {posts.filter((p) => p.author === profileUser.username).length}
                      </div>
                      <div className="text-[11px] text-slate-500 font-semibold">Posts</div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setFollowListModal({
                          title: 'Followers',
                          usernames: profileUser.followers,
                        })
                      }
                      className="hover:bg-slate-50 rounded-xl py-1"
                    >
                      <div className="text-base font-black text-slate-900">
                        {profileUser.followers.length}
                      </div>
                      <div className="text-[11px] text-slate-500 font-semibold">Followers</div>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setFollowListModal({
                          title: 'Following',
                          usernames: profileUser.following,
                        })
                      }
                      className="hover:bg-slate-50 rounded-xl py-1"
                    >
                      <div className="text-base font-black text-slate-900">
                        {profileUser.following.length}
                      </div>
                      <div className="text-[11px] text-slate-500 font-semibold">Following</div>
                    </button>
                  </div>
                </div>

                <div>
                  <div className="text-sm font-extrabold text-slate-900 flex items-center gap-1">
                    <span>{profileUser.fullName}</span>
                    {profileUser.verified && <BadgeCheck className="w-4 h-4 text-sky-500" />}
                  </div>
                  <div className="text-xs text-slate-500 font-semibold">@{profileUser.username}</div>
                  {profileUser.bio && (
                    <p className="text-xs text-slate-700 mt-1.5 leading-relaxed">
                      {profileUser.bio}
                    </p>
                  )}
                </div>

                {isOwnProfile ? (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditFullName(profileUser.fullName);
                        setEditBio(profileUser.bio);
                        setEditAvatar(profileUser.avatarUrl);
                        setShowEditProfile(true);
                      }}
                      className="py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-900 text-xs font-extrabold"
                    >
                      Edit Profile
                    </button>
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-extrabold flex items-center justify-center gap-1.5"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Log Out</span>
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleToggleFollow(profileUser.username)}
                      className={`py-2 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition ${
                        currentUser?.following.includes(profileUser.username)
                          ? 'bg-slate-100 text-slate-800 border border-slate-300'
                          : 'bg-sky-500 hover:bg-sky-600 text-white'
                      }`}
                    >
                      {currentUser?.following.includes(profileUser.username) ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Following</span>
                        </>
                      ) : (
                        <>
                          <UserPlus className="w-3.5 h-3.5" />
                          <span>Follow</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveDmTarget(profileUser.username);
                        setTab('dms');
                      }}
                      className="py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-900 text-xs font-extrabold flex items-center justify-center gap-1.5"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>Message</span>
                    </button>
                  </div>
                )}
              </div>

              {isOwnProfile && (
                <div className="grid grid-cols-2 bg-white border-b border-slate-200">
                  <button
                    type="button"
                    onClick={() => setProfileSubTab('posts')}
                    className={`py-2.5 flex items-center justify-center gap-1.5 text-xs font-bold border-b-2 ${
                      profileSubTab === 'posts'
                        ? 'border-slate-900 text-slate-900'
                        : 'border-transparent text-slate-400'
                    }`}
                  >
                    <Grid className="w-4 h-4" />
                    <span>Posts</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setProfileSubTab('saved')}
                    className={`py-2.5 flex items-center justify-center gap-1.5 text-xs font-bold border-b-2 ${
                      profileSubTab === 'saved'
                        ? 'border-slate-900 text-slate-900'
                        : 'border-transparent text-slate-400'
                    }`}
                  >
                    <Bookmark className="w-4 h-4" />
                    <span>Saved</span>
                  </button>
                </div>
              )}

              {profilePosts.length === 0 ? (
                <div className="text-center py-12 text-xs text-slate-500">
                  No posts yet.
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-1 p-1">
                  {profilePosts.map((post) => (
                    <button
                      key={post.id}
                      type="button"
                      onClick={() => {
                        setFeedFilter('all');
                        setTab('home');
                      }}
                      className="aspect-square bg-slate-200 overflow-hidden"
                    >
                      {post.imageDataUrl ? (
                        <img
                          src={post.imageDataUrl}
                          alt={post.caption}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div
                          className={`w-full h-full bg-gradient-to-br ${
                            post.gradient || GRADIENTS[0]
                          } p-2 flex items-center justify-center`}
                        >
                          <p className="text-[10px] font-bold text-white line-clamp-4">
                            {post.caption}
                          </p>
                        </div>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ================= DIRECT MESSAGES (1-ON-1 & GROUP) ================= */}
          {tab === 'dms' && (
            <div className="flex flex-col h-full">
              {!activeDmTarget ? (
                <div className="p-3 space-y-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 px-1">
                    Messages
                  </h3>
                  <button
                    type="button"
                    onClick={() => setActiveDmTarget('all')}
                    className="w-full bg-white border border-slate-200 rounded-2xl px-3.5 py-3 flex items-center justify-between text-left hover:bg-slate-50"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-pink-600 to-amber-500 text-white font-black text-sm flex items-center justify-center">
                        #
                      </div>
                      <div>
                        <div className="text-xs font-extrabold text-slate-900">
                          Community Group Chat
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Everyone on InstaBan
                        </div>
                      </div>
                    </div>
                  </button>

                  {users
                    .filter((u) => u.username !== currentUsername)
                    .map((u) => {
                      const tk = makeThreadKey(currentUsername, u.username);
                      const lastMsg = dms.filter((d) => d.threadKey === tk).slice(-1)[0];
                      return (
                        <button
                          key={u.username}
                          type="button"
                          onClick={() => setActiveDmTarget(u.username)}
                          className="w-full bg-white border border-slate-200 rounded-2xl px-3.5 py-2.5 flex items-center justify-between text-left hover:bg-slate-50"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            {renderAvatar(u.username, 'w-10 h-10 text-sm')}
                            <div className="min-w-0">
                              <div className="text-xs font-extrabold text-slate-900">
                                @{u.username}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">
                                {lastMsg ? lastMsg.text : `Message ${u.fullName}`}
                              </div>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                </div>
              ) : (
                <>
                  <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                    {activeThreadMessages.length === 0 ? (
                      <div className="text-center py-14 text-slate-500 text-xs">
                        No messages yet. Say hi!
                      </div>
                    ) : (
                      activeThreadMessages.map((dm) => {
                        const isMine = dm.from === currentUsername;
                        return (
                          <div
                            key={dm.id}
                            className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                          >
                            <span className="text-[10px] font-bold text-slate-500 px-1 mb-0.5">
                              @{dm.from}
                            </span>
                            <div
                              className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-xs leading-snug ${
                                isMine
                                  ? 'bg-gradient-to-r from-pink-600 to-rose-500 text-white rounded-br-sm'
                                  : 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm'
                              }`}
                            >
                              {dm.text}
                            </div>
                          </div>
                        );
                      })
                    )}
                    <div ref={dmBottomRef} />
                  </div>

                  <form
                    onSubmit={handleSendDm}
                    className="p-2.5 bg-white border-t border-slate-200 flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={dmDraft}
                      onChange={(e) => setDmDraft(e.target.value)}
                      placeholder="Message..."
                      className="flex-1 rounded-full bg-slate-100 border border-slate-200 px-3.5 py-2 text-xs focus:outline-none focus:border-pink-400"
                    />
                    <button
                      type="submit"
                      disabled={!dmDraft.trim()}
                      className="p-2 rounded-full bg-pink-600 text-white disabled:opacity-40"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </form>
                </>
              )}
            </div>
          )}
        </div>

        {/* Bottom 5-Tab Instagram Navigation */}
        <nav
          aria-label="Instagram Navigation"
          className="bg-white border-t border-slate-200 px-5 py-2 flex items-center justify-between shrink-0"
        >
          <button
            type="button"
            onClick={() => {
              setViewingProfileUsername(null);
              setTab('home');
            }}
            aria-label="Home"
            className={`p-1.5 rounded-xl ${
              tab === 'home' ? 'text-pink-600' : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            <Home className={`w-6 h-6 ${tab === 'home' ? 'fill-pink-100' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => {
              setViewingProfileUsername(null);
              setTab('explore');
            }}
            aria-label="Search and Explore"
            className={`p-1.5 rounded-xl ${
              tab === 'explore' ? 'text-pink-600' : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            <Compass className="w-6 h-6" />
          </button>
          <button
            type="button"
            onClick={() => {
              setViewingProfileUsername(null);
              setTab('create');
            }}
            aria-label="Create Post"
            className={`p-1.5 rounded-xl ${
              tab === 'create' ? 'text-pink-600' : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            <PlusSquare className="w-6 h-6" />
          </button>
          <button
            type="button"
            onClick={handleOpenActivity}
            aria-label="Notifications"
            className={`relative p-1.5 rounded-xl ${
              tab === 'activity' ? 'text-pink-600' : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            <Heart className={`w-6 h-6 ${tab === 'activity' ? 'fill-pink-100' : ''}`} />
            {unreadNotifCount > 0 && (
              <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-rose-500" />
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setViewingProfileUsername(currentUsername);
              setTab('profile');
            }}
            aria-label="Profile"
            className={`p-1 rounded-full border-2 ${
              tab === 'profile' && isOwnProfile ? 'border-pink-600' : 'border-transparent'
            }`}
          >
            {currentUser ? renderAvatar(currentUser.username, 'w-6 h-6 text-[10px]') : <UserIcon className="w-6 h-6" />}
          </button>
        </nav>

        {/* Story Viewer Overlay */}
        {activeStory && (
          <div className="fixed inset-0 z-60 bg-black/95 flex items-center justify-center p-4">
            <div
              className={`relative w-full max-w-sm h-[76vh] rounded-3xl overflow-hidden bg-gradient-to-br ${activeStory.gradient} flex flex-col justify-between p-5 text-white shadow-2xl`}
            >
              <div className="flex items-center justify-between z-10">
                <button
                  type="button"
                  onClick={() => {
                    setActiveStory(null);
                    openProfile(activeStory.author);
                  }}
                  className="flex items-center gap-2"
                >
                  {renderAvatar(activeStory.author, 'w-8 h-8 text-xs')}
                  <span className="text-sm font-extrabold">@{activeStory.author}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveStory(null)}
                  className="p-1.5 rounded-full bg-black/30 hover:bg-black/50"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {activeStory.imageDataUrl && (
                <img
                  src={activeStory.imageDataUrl}
                  alt={activeStory.author}
                  className="absolute inset-0 w-full h-full object-cover opacity-80"
                />
              )}

              <div className="relative z-10 my-auto text-center">
                {activeStory.text && (
                  <p className="text-xl font-extrabold drop-shadow-lg bg-black/30 rounded-2xl p-4">
                    {activeStory.text}
                  </p>
                )}
              </div>

              <div className="relative z-10 text-center text-xs text-white/80 font-semibold">
                {formatRelativeTime(activeStory.createdAt)} ago
              </div>
            </div>
          </div>
        )}

        {/* Story Composer Overlay */}
        {showStoryComposer && (
          <div className="fixed inset-0 z-60 bg-black/75 flex items-center justify-center p-4">
            <form
              onSubmit={handleCreateStory}
              className="bg-white rounded-3xl max-w-sm w-full p-5 space-y-3 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h4 className="font-extrabold text-base text-slate-900">Add to Your Story</h4>
                <button
                  type="button"
                  onClick={() => setShowStoryComposer(false)}
                  className="p-1 rounded-full hover:bg-slate-100"
                >
                  <X className="w-5 h-5 text-slate-600" />
                </button>
              </div>

              <input
                type="file"
                accept="image/*"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (file) setStoryImage(await compressImageFile(file));
                }}
                className="w-full text-xs text-slate-600"
              />

              <textarea
                rows={3}
                value={storyText}
                onChange={(e) => setStoryText(e.target.value)}
                placeholder="Write a story update..."
                className="w-full rounded-xl border border-slate-300 p-3 text-sm"
              />

              <div className="flex gap-2">
                {GRADIENTS.map((grad) => (
                  <button
                    key={grad}
                    type="button"
                    onClick={() => setStoryGradient(grad)}
                    className={`w-8 h-8 rounded-full bg-gradient-to-br ${grad} ${
                      storyGradient === grad ? 'ring-2 ring-offset-2 ring-pink-500' : ''
                    }`}
                  />
                ))}
              </div>

              <button
                type="submit"
                disabled={!storyText.trim() && !storyImage}
                className="w-full py-2.5 rounded-xl bg-gradient-to-r from-pink-600 to-amber-500 text-white font-extrabold text-sm disabled:opacity-40"
              >
                Post Story
              </button>
            </form>
          </div>
        )}

        {/* Likes Modal */}
        {likesModalPost && (
          <div className="fixed inset-0 z-60 bg-black/65 flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl max-w-xs w-full p-4 shadow-2xl space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <h4 className="font-extrabold text-sm text-slate-900">Likes</h4>
                <button
                  type="button"
                  onClick={() => setLikesModalPost(null)}
                  className="p-1 rounded-full hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {likesModalPost.likedBy.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">No likes yet.</p>
              ) : (
                <div className="max-h-60 overflow-y-auto space-y-2">
                  {likesModalPost.likedBy.map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => {
                        setLikesModalPost(null);
                        openProfile(u);
                      }}
                      className="w-full flex items-center gap-2.5 text-left hover:bg-slate-50 p-1.5 rounded-xl"
                    >
                      {renderAvatar(u, 'w-8 h-8 text-xs')}
                      <span className="text-xs font-extrabold text-slate-900">@{u}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Followers / Following Modal */}
        {followListModal && (
          <div className="fixed inset-0 z-60 bg-black/65 flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl max-w-xs w-full p-4 shadow-2xl space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <h4 className="font-extrabold text-sm text-slate-900">{followListModal.title}</h4>
                <button
                  type="button"
                  onClick={() => setFollowListModal(null)}
                  className="p-1 rounded-full hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {followListModal.usernames.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">No accounts yet.</p>
              ) : (
                <div className="max-h-60 overflow-y-auto space-y-2">
                  {followListModal.usernames.map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => {
                        setFollowListModal(null);
                        openProfile(u);
                      }}
                      className="w-full flex items-center gap-2.5 text-left hover:bg-slate-50 p-1.5 rounded-xl"
                    >
                      {renderAvatar(u, 'w-8 h-8 text-xs')}
                      <span className="text-xs font-extrabold text-slate-900">@{u}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Edit Profile Modal */}
        {showEditProfile && (
          <div className="fixed inset-0 z-60 bg-black/70 flex items-center justify-center p-4">
            <form
              onSubmit={handleSaveProfile}
              className="bg-white rounded-3xl max-w-sm w-full p-5 space-y-3 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h4 className="font-extrabold text-base text-slate-900">Edit Profile</h4>
                <button
                  type="button"
                  onClick={() => setShowEditProfile(false)}
                  className="p-1 rounded-full hover:bg-slate-100"
                >
                  <X className="w-5 h-5 text-slate-600" />
                </button>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Profile Photo
                </label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (file) setEditAvatar(await compressImageFile(file, 320));
                  }}
                  className="w-full text-xs text-slate-600"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={editFullName}
                  onChange={(e) => setEditFullName(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Bio</label>
                <textarea
                  rows={3}
                  value={editBio}
                  onChange={(e) => setEditBio(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 p-2.5 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={savingProfile}
                className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-sm"
              >
                {savingProfile ? 'Saving...' : 'Save Profile'}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};
