import React, { useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  Camera,
  Compass,
  Heart,
  Home,
  Image as ImageIcon,
  MessageCircle,
  PlusSquare,
  Send,
  Sparkles,
  Trash2,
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

interface DmMessage {
  id: string;
  sender: string;
  text: string;
  createdAt: string;
}

interface InstaSocialModalProps {
  passcode: string;
  onClose: () => void;
}

type SocialTab = 'home' | 'explore' | 'create' | 'dms';

const POSTS_KEY = 'vanicare_social_posts_v1';
const STORIES_KEY = 'vanicare_social_stories_v1';
const SAVED_KEY = 'vanicare_social_saved_v1';
const DM_KEY = 'vanicare_secret_chat_room2_v1';
const HANDLE_KEY = 'vanicare_social_handle';

const GRADIENTS = [
  'from-amber-500 via-rose-500 to-purple-600',
  'from-teal-500 via-cyan-500 to-indigo-600',
  'from-fuchsia-600 via-purple-600 to-slate-900',
  'from-orange-500 via-amber-500 to-pink-500',
];

function getInitialHandle(): string {
  try {
    const existing = sessionStorage.getItem(HANDLE_KEY);
    if (existing) return existing;
    const created = `user_${Math.floor(1000 + Math.random() * 9000)}`;
    sessionStorage.setItem(HANDLE_KEY, created);
    return created;
  } catch {
    return 'guest_user';
  }
}

async function compressImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxSide = 880;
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

function getAvatarColor(handle: string): string {
  const palette = [
    'from-pink-500 to-amber-500',
    'from-purple-500 to-indigo-600',
    'from-teal-500 to-emerald-600',
    'from-rose-500 to-orange-500',
  ];
  let hash = 0;
  for (let i = 0; i < handle.length; i += 1) {
    hash = (hash * 31 + handle.charCodeAt(i)) % palette.length;
  }
  return palette[Math.abs(hash) % palette.length];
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
  const [tab, setTab] = useState<SocialTab>('home');
  const [handle, setHandle] = useState<string>(() => getInitialHandle());
  const [posts, setPosts] = useState<SocialPost[]>(() => {
    try {
      const raw = localStorage.getItem(POSTS_KEY);
      return raw ? (JSON.parse(raw) as SocialPost[]) : [];
    } catch {
      return [];
    }
  });
  const [stories, setStories] = useState<SocialStory[]>(() => {
    try {
      const raw = localStorage.getItem(STORIES_KEY);
      return raw ? (JSON.parse(raw) as SocialStory[]) : [];
    } catch {
      return [];
    }
  });
  const [savedIds, setSavedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(SAVED_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  // UI interactions
  const [expandedComments, setExpandedComments] = useState<Record<string, boolean>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [heartPopId, setHeartPopId] = useState<string | null>(null);
  const [activeStory, setActiveStory] = useState<SocialStory | null>(null);
  const [showStoryComposer, setShowStoryComposer] = useState(false);
  const [storyText, setStoryText] = useState('');
  const [storyImage, setStoryImage] = useState<string | undefined>(undefined);
  const [storyGradient, setStoryGradient] = useState(GRADIENTS[0]);
  const [exploreSavedOnly, setExploreSavedOnly] = useState(false);

  // Create Post form
  const [newCaption, setNewCaption] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const [newImage, setNewImage] = useState<string | undefined>(undefined);
  const [newGradient, setNewGradient] = useState(GRADIENTS[0]);
  const [posting, setPosting] = useState(false);

  // DMs state (isolated secondary room)
  const [dms, setDms] = useState<DmMessage[]>(() => {
    try {
      const raw = localStorage.getItem(DM_KEY);
      return raw ? (JSON.parse(raw) as DmMessage[]) : [];
    } catch {
      return [];
    }
  });
  const [dmDraft, setDmDraft] = useState('');
  const dmBottomRef = useRef<HTMLDivElement | null>(null);

  const cleanHandle = handle.replace(/^@+/, '').trim() || 'guest_user';

  const saveFeedLocal = (nextPosts: SocialPost[], nextStories: SocialStory[]) => {
    try {
      localStorage.setItem(POSTS_KEY, JSON.stringify(nextPosts.slice(0, 60)));
      localStorage.setItem(STORIES_KEY, JSON.stringify(nextStories.slice(0, 30)));
    } catch {
      // ignore storage quota errors
    }
  };

  const fetchSocialFeed = async () => {
    try {
      const res = await fetch('/api/social/feed', {
        headers: { 'x-secret-passcode': passcode },
      });
      if (!res.ok) return;
      const data = (await res.json()) as { posts?: SocialPost[]; stories?: SocialStory[] };
      if (Array.isArray(data.posts) && Array.isArray(data.stories)) {
        setPosts(data.posts);
        setStories(data.stories);
        saveFeedLocal(data.posts, data.stories);
      }
    } catch {
      // Offline fallback uses localStorage
    }
  };

  const fetchDms = async () => {
    try {
      const res = await fetch('/api/secret-chat?room=secondary', {
        headers: {
          'x-secret-passcode': passcode,
          'x-secret-room': 'secondary',
        },
      });
      if (!res.ok) return;
      const data = (await res.json()) as { messages?: DmMessage[] };
      if (Array.isArray(data.messages)) {
        setDms(data.messages);
        try {
          localStorage.setItem(DM_KEY, JSON.stringify(data.messages.slice(-100)));
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    fetchSocialFeed();
    fetchDms();
    const timer = window.setInterval(() => {
      fetchSocialFeed();
      if (tab === 'dms') fetchDms();
    }, 3500);
    return () => window.clearInterval(timer);
  }, [passcode, tab]);

  useEffect(() => {
    if (tab === 'dms') {
      dmBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [dms.length, tab]);

  const handleUpdateHandle = (val: string) => {
    const cleaned = val.replace(/\s+/g, '_').replace(/^@+/, '');
    setHandle(cleaned);
    try {
      sessionStorage.setItem(HANDLE_KEY, cleaned || 'guest_user');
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

  const handleToggleLike = async (postId: string, onlyLike = false) => {
    const target = posts.find((p) => p.id === postId);
    if (!target) return;
    if (onlyLike && target.likedBy.includes(cleanHandle)) {
      setHeartPopId(postId);
      setTimeout(() => setHeartPopId(null), 650);
      return;
    }

    if (!target.likedBy.includes(cleanHandle)) {
      setHeartPopId(postId);
      setTimeout(() => setHeartPopId(null), 650);
    }

    const optimistic = posts.map((p) => {
      if (p.id !== postId) return p;
      const liked = p.likedBy.includes(cleanHandle);
      return {
        ...p,
        likedBy: liked ? p.likedBy.filter((u) => u !== cleanHandle) : [...p.likedBy, cleanHandle],
      };
    });
    setPosts(optimistic);
    saveFeedLocal(optimistic, stories);

    try {
      const res = await fetch(`/api/social/posts/${encodeURIComponent(postId)}/like`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode, actor: cleanHandle }),
      });
      if (res.ok) {
        const data = (await res.json()) as { posts?: SocialPost[]; stories?: SocialStory[] };
        if (data.posts) {
          setPosts(data.posts);
          saveFeedLocal(data.posts, data.stories || stories);
        }
      }
    } catch {
      // optimistic local like kept
    }
  };

  const handleAddComment = async (postId: string) => {
    const text = (commentDrafts[postId] || '').trim();
    if (!text) return;

    setCommentDrafts((prev) => ({ ...prev, [postId]: '' }));
    setExpandedComments((prev) => ({ ...prev, [postId]: true }));

    const newCmt: SocialComment = {
      id: `cmt-${Date.now()}`,
      author: cleanHandle,
      text,
      createdAt: new Date().toISOString(),
    };
    const optimistic = posts.map((p) =>
      p.id === postId ? { ...p, comments: [...p.comments, newCmt] } : p
    );
    setPosts(optimistic);
    saveFeedLocal(optimistic, stories);

    try {
      const res = await fetch(`/api/social/posts/${encodeURIComponent(postId)}/comment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode, author: cleanHandle, text }),
      });
      if (res.ok) {
        const data = (await res.json()) as { posts?: SocialPost[]; stories?: SocialStory[] };
        if (data.posts) {
          setPosts(data.posts);
          saveFeedLocal(data.posts, data.stories || stories);
        }
      }
    } catch {
      // optimistic comment kept
    }
  };

  const handleDeletePost = async (postId: string) => {
    const next = posts.filter((p) => p.id !== postId);
    setPosts(next);
    saveFeedLocal(next, stories);

    try {
      await fetch(`/api/social/posts/${encodeURIComponent(postId)}/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
    } catch {
      // ignore
    }
  };

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!newCaption.trim() && !newImage) || posting) return;
    setPosting(true);

    const tempPost: SocialPost = {
      id: `post-${Date.now()}`,
      author: cleanHandle,
      location: newLocation.trim() || undefined,
      caption: newCaption.trim(),
      imageDataUrl: newImage,
      gradient: newGradient,
      likedBy: [],
      comments: [],
      createdAt: new Date().toISOString(),
    };
    const optimistic = [tempPost, ...posts];
    setPosts(optimistic);
    saveFeedLocal(optimistic, stories);

    try {
      const res = await fetch('/api/social/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          passcode,
          author: cleanHandle,
          caption: newCaption.trim(),
          location: newLocation.trim() || undefined,
          imageDataUrl: newImage,
          gradient: newGradient,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { posts?: SocialPost[]; stories?: SocialStory[] };
        if (data.posts) {
          setPosts(data.posts);
          saveFeedLocal(data.posts, data.stories || stories);
        }
      }
    } catch {
      // optimistic post kept
    } finally {
      setPosting(false);
      setNewCaption('');
      setNewLocation('');
      setNewImage(undefined);
      setTab('home');
    }
  };

  const handleCreateStory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storyText.trim() && !storyImage) return;

    const tempStory: SocialStory = {
      id: `story-${Date.now()}`,
      author: cleanHandle,
      text: storyText.trim(),
      imageDataUrl: storyImage,
      gradient: storyGradient,
      createdAt: new Date().toISOString(),
    };
    const optimistic = [tempStory, ...stories];
    setStories(optimistic);
    saveFeedLocal(posts, optimistic);
    setShowStoryComposer(false);
    setStoryText('');
    setStoryImage(undefined);

    try {
      const res = await fetch('/api/social/stories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          passcode,
          author: cleanHandle,
          text: tempStory.text,
          imageDataUrl: tempStory.imageDataUrl,
          gradient: tempStory.gradient,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { posts?: SocialPost[]; stories?: SocialStory[] };
        if (data.stories) {
          setStories(data.stories);
          saveFeedLocal(data.posts || posts, data.stories);
        }
      }
    } catch {
      // optimistic story kept
    }
  };

  const handleSendDm = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = dmDraft.trim();
    if (!text) return;
    setDmDraft('');

    const optimistic: DmMessage = {
      id: `dm-${Date.now()}`,
      sender: `@${cleanHandle}`,
      text,
      createdAt: new Date().toISOString(),
    };
    const nextDms = [...dms, optimistic];
    setDms(nextDms);
    try {
      localStorage.setItem(DM_KEY, JSON.stringify(nextDms.slice(-100)));
    } catch {
      // ignore
    }

    try {
      const res = await fetch('/api/secret-chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-secret-room': 'secondary',
        },
        body: JSON.stringify({
          room: 'secondary',
          passcode,
          sender: `@${cleanHandle}`,
          text,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { messages?: DmMessage[] };
        if (Array.isArray(data.messages)) {
          setDms(data.messages);
          localStorage.setItem(DM_KEY, JSON.stringify(data.messages.slice(-100)));
        }
      }
    } catch {
      // ignore
    }
  };

  const explorePosts = exploreSavedOnly ? posts.filter((p) => savedIds.includes(p.id)) : posts;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="InstaBan Social Feed"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center sm:p-4"
    >
      <div className="bg-white text-slate-900 w-full h-full sm:h-[90vh] sm:max-h-[760px] sm:max-w-md sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden border border-slate-200">
        {/* Top Instagram-Style App Bar */}
        <header className="px-4 py-3 border-b border-slate-200 bg-white flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-amber-500 via-pink-500 to-purple-600 text-white flex items-center justify-center shadow">
              <Camera className="w-4 h-4" />
            </div>
            <span className="font-black text-lg tracking-tight bg-gradient-to-r from-pink-600 via-rose-500 to-amber-500 bg-clip-text text-transparent">
              InstaBan
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <div className="flex items-center bg-slate-100 rounded-full px-2.5 py-1 border border-slate-200">
              <span className="text-xs font-bold text-slate-400">@</span>
              <input
                type="text"
                value={handle}
                onChange={(e) => handleUpdateHandle(e.target.value)}
                maxLength={20}
                aria-label="Your handle"
                className="w-24 bg-transparent text-xs font-bold text-slate-800 focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close social app"
              className="p-1.5 rounded-full hover:bg-slate-100 text-slate-600"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Main Scrollable Content */}
        <div className="flex-1 overflow-y-auto bg-slate-50">
          {/* HOME FEED TAB */}
          {tab === 'home' && (
            <div className="pb-4">
              {/* Stories Row */}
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

              {/* Posts Feed */}
              <div className="space-y-3 pt-2">
                {posts.map((post) => {
                  const isLiked = post.likedBy.includes(cleanHandle);
                  const isSaved = savedIds.includes(post.id);
                  const isOpenComments = Boolean(expandedComments[post.id]);
                  const isOwn = post.author === cleanHandle;

                  return (
                    <article
                      key={post.id}
                      className="bg-white border-y border-slate-200 overflow-hidden"
                    >
                      {/* Post Header */}
                      <div className="px-3.5 py-2.5 flex items-center justify-between">
                        <div className="flex items-center gap-2.5">
                          <div
                            className={`w-9 h-9 rounded-full bg-gradient-to-tr ${getAvatarColor(
                              post.author
                            )} text-white font-black text-sm flex items-center justify-center`}
                          >
                            {post.author.slice(0, 1).toUpperCase()}
                          </div>
                          <div>
                            <div className="text-xs font-extrabold text-slate-900">
                              @{post.author}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {post.location ? `${post.location} • ` : ''}
                              {formatRelativeTime(post.createdAt)}
                            </div>
                          </div>
                        </div>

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

                      {/* Post Visual (Double Tap to Like) */}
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

                      {/* Action Bar */}
                      <div className="px-3.5 pt-2.5 pb-1 flex items-center justify-between">
                        <div className="flex items-center gap-4">
                          <button
                            type="button"
                            onClick={() => handleToggleLike(post.id)}
                            aria-label="Like post"
                            className="flex items-center gap-1 text-slate-800 hover:scale-105 transition"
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

                      {/* Likes, Caption & Comments */}
                      <div className="px-3.5 pb-3 space-y-1.5">
                        <div className="text-xs font-extrabold text-slate-900">
                          {post.likedBy.length}{' '}
                          {post.likedBy.length === 1 ? 'like' : 'likes'}
                        </div>

                        {post.imageDataUrl && post.caption && (
                          <p className="text-xs text-slate-800 leading-relaxed">
                            <span className="font-extrabold mr-1.5">@{post.author}</span>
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
                            className="text-xs font-semibold text-slate-500"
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
                                <span className="font-extrabold mr-1.5">@{cmt.author}</span>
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
            </div>
          )}

          {/* EXPLORE / SAVED GRID TAB */}
          {tab === 'explore' && (
            <div className="p-3 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-slate-900">
                  {exploreSavedOnly ? 'Saved Posts' : 'Explore Grid'}
                </h3>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setExploreSavedOnly(false)}
                    className={`px-3 py-1 rounded-full text-xs font-bold ${
                      !exploreSavedOnly
                        ? 'bg-slate-900 text-white'
                        : 'bg-white border border-slate-300 text-slate-700'
                    }`}
                  >
                    All ({posts.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setExploreSavedOnly(true)}
                    className={`px-3 py-1 rounded-full text-xs font-bold ${
                      exploreSavedOnly
                        ? 'bg-slate-900 text-white'
                        : 'bg-white border border-slate-300 text-slate-700'
                    }`}
                  >
                    Saved ({savedIds.length})
                  </button>
                </div>
              </div>

              {explorePosts.length === 0 ? (
                <div className="text-center py-14 text-slate-500 text-sm">
                  No posts here yet.
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-1.5">
                  {explorePosts.map((post) => (
                    <button
                      key={post.id}
                      type="button"
                      onClick={() => setTab('home')}
                      className="aspect-square rounded-lg overflow-hidden bg-slate-200 relative group"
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

          {/* CREATE POST TAB */}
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
                      const compressed = await compressImageFile(file);
                      setNewImage(compressed);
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

          {/* DIRECT MESSAGES TAB */}
          {tab === 'dms' && (
            <div className="flex flex-col h-full">
              <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                {dms.length === 0 ? (
                  <div className="text-center py-14 text-slate-500 text-xs">
                    No DMs yet. Say hi to anyone in InstaBan!
                  </div>
                ) : (
                  dms.map((dm) => {
                    const isMine = dm.sender === `@${cleanHandle}`;
                    return (
                      <div
                        key={dm.id}
                        className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                      >
                        <span className="text-[10px] font-bold text-slate-500 px-1 mb-0.5">
                          {dm.sender}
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
            </div>
          )}
        </div>

        {/* Bottom Instagram Navigation */}
        <nav
          aria-label="Social Navigation"
          className="bg-white border-t border-slate-200 px-6 py-2.5 flex items-center justify-between shrink-0"
        >
          <button
            type="button"
            onClick={() => setTab('home')}
            aria-label="Home Feed"
            className={`p-1.5 rounded-xl ${
              tab === 'home' ? 'text-pink-600' : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            <Home className={`w-6 h-6 ${tab === 'home' ? 'fill-pink-100' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setTab('explore')}
            aria-label="Explore Grid"
            className={`p-1.5 rounded-xl ${
              tab === 'explore' ? 'text-pink-600' : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            <Compass className="w-6 h-6" />
          </button>
          <button
            type="button"
            onClick={() => setTab('create')}
            aria-label="Create Post"
            className={`p-1.5 rounded-xl ${
              tab === 'create' ? 'text-pink-600' : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            <PlusSquare className="w-6 h-6" />
          </button>
          <button
            type="button"
            onClick={() => setTab('dms')}
            aria-label="Direct Messages"
            className={`p-1.5 rounded-xl ${
              tab === 'dms' ? 'text-pink-600' : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            <Send className="w-6 h-6" />
          </button>
        </nav>

        {/* Story Viewer Overlay */}
        {activeStory && (
          <div className="fixed inset-0 z-60 bg-black/95 flex items-center justify-center p-4">
            <div
              className={`relative w-full max-w-sm h-[76vh] rounded-3xl overflow-hidden bg-gradient-to-br ${activeStory.gradient} flex flex-col justify-between p-5 text-white shadow-2xl`}
            >
              <div className="flex items-center justify-between z-10">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-full bg-white/25 font-black text-xs flex items-center justify-center">
                    {activeStory.author.slice(0, 1).toUpperCase()}
                  </div>
                  <span className="text-sm font-extrabold">@{activeStory.author}</span>
                </div>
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
      </div>
    </div>
  );
};
