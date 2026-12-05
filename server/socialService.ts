import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface SocialComment {
  id: string;
  author: string;
  text: string;
  createdAt: string;
}

export interface SocialPost {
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

export interface SocialStory {
  id: string;
  author: string;
  text: string;
  imageDataUrl?: string;
  gradient: string;
  createdAt: string;
}

export interface SocialUserRecord {
  username: string;
  fullName: string;
  bio: string;
  avatarUrl?: string;
  avatarGradient: string;
  passwordHash: string;
  followers: string[];
  following: string[];
  verified?: boolean;
  createdAt: string;
}

export type PublicSocialUser = Omit<SocialUserRecord, 'passwordHash'>;

export interface SocialNotification {
  id: string;
  recipient: string;
  actor: string;
  type: 'like' | 'comment' | 'follow' | 'dm';
  text: string;
  postId?: string;
  read: boolean;
  createdAt: string;
}

export interface SocialDmMessage {
  id: string;
  threadKey: string;
  from: string;
  to: string;
  text: string;
  createdAt: string;
}

export interface SocialStore {
  users: SocialUserRecord[];
  posts: SocialPost[];
  stories: SocialStory[];
  notifications: SocialNotification[];
  dms: SocialDmMessage[];
}

const DATA_DIR = process.env.VERCEL
  ? path.join(os.tmpdir(), 'vanicare-data')
  : path.resolve(process.cwd(), 'data');
const SOCIAL_FILE = path.join(DATA_DIR, 'social-feed.json');

let socialMemory: SocialStore | null = null;

export function hashSocialPassword(password: string): string {
  return crypto.createHash('sha256').update(password).digest('hex');
}

export function sanitizeUsername(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9._]/g, '_')
    .slice(0, 24);
}

export function toPublicUser(user: SocialUserRecord): PublicSocialUser {
  const { passwordHash: _omit, ...pub } = user;
  return pub;
}

export function makeThreadKey(a: string, b: string): string {
  if (a === 'all' || b === 'all') return 'group:all';
  return [sanitizeUsername(a), sanitizeUsername(b)].sort().join('::');
}

function createSeedSocialStore(): SocialStore {
  const now = Date.now();
  const demoHash = hashSocialPassword('demo');
  return {
    users: [
      {
        username: 'campus_vibes',
        fullName: 'Campus Vibes',
        bio: 'Rural tech, student stories & late-night builds.',
        avatarGradient: 'from-amber-500 via-pink-500 to-purple-600',
        passwordHash: demoHash,
        followers: ['night_owl', 'pixel_craft'],
        following: ['night_owl'],
        verified: true,
        createdAt: new Date(now - 7200_000).toISOString(),
      },
      {
        username: 'night_owl',
        fullName: 'Night Owl Dev',
        bio: 'Shipping prototypes at 2 AM.',
        avatarGradient: 'from-teal-500 via-cyan-500 to-indigo-600',
        passwordHash: demoHash,
        followers: ['campus_vibes'],
        following: ['campus_vibes', 'pixel_craft'],
        createdAt: new Date(now - 6800_000).toISOString(),
      },
      {
        username: 'pixel_craft',
        fullName: 'Pixel Craft',
        bio: 'Colors, snapshots & clean UI.',
        avatarGradient: 'from-rose-500 via-fuchsia-500 to-indigo-600',
        passwordHash: demoHash,
        followers: ['night_owl'],
        following: ['campus_vibes'],
        createdAt: new Date(now - 6400_000).toISOString(),
      },
    ],
    stories: [
      {
        id: 'story-welcome-1',
        author: 'campus_vibes',
        text: 'Welcome to InstaBan! Sign in or create an account to follow friends, post photos, and DM.',
        gradient: 'from-amber-500 via-pink-500 to-purple-600',
        createdAt: new Date(now - 3600_000).toISOString(),
      },
      {
        id: 'story-welcome-2',
        author: 'night_owl',
        text: 'Hackathon sprint mode ON.',
        gradient: 'from-teal-500 via-cyan-500 to-indigo-600',
        createdAt: new Date(now - 1800_000).toISOString(),
      },
    ],
    posts: [
      {
        id: 'post-welcome-1',
        author: 'campus_vibes',
        location: 'Hackathon Desk',
        caption: 'Welcome to the full InstaBan feed! Follow creators, double-tap posts to like, drop comments, and DM anyone directly.',
        gradient: 'from-rose-500 via-fuchsia-600 to-indigo-700',
        likedBy: ['night_owl', 'pixel_craft'],
        comments: [
          {
            id: 'cmt-1',
            author: 'night_owl',
            text: 'Love the Following feed and profile pages!',
            createdAt: new Date(now - 1500_000).toISOString(),
          },
        ],
        createdAt: new Date(now - 3200_000).toISOString(),
      },
      {
        id: 'post-welcome-2',
        author: 'pixel_craft',
        location: 'Coastal Karnataka',
        caption: 'Golden hour gradients and clean code.',
        gradient: 'from-amber-500 via-orange-500 to-rose-600',
        likedBy: ['campus_vibes'],
        comments: [],
        createdAt: new Date(now - 2400_000).toISOString(),
      },
    ],
    notifications: [
      {
        id: 'notif-seed-1',
        recipient: 'campus_vibes',
        actor: 'night_owl',
        type: 'like',
        text: 'liked your post.',
        postId: 'post-welcome-1',
        read: false,
        createdAt: new Date(now - 1400_000).toISOString(),
      },
    ],
    dms: [
      {
        id: 'dm-seed-1',
        threadKey: 'group:all',
        from: 'campus_vibes',
        to: 'all',
        text: 'Welcome to InstaBan Group DMs! Tap any user profile to start a 1-on-1 chat too.',
        createdAt: new Date(now - 1200_000).toISOString(),
      },
    ],
  };
}

export function loadSocialStore(): SocialStore {
  if (socialMemory) return socialMemory;
  try {
    if (fs.existsSync(SOCIAL_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SOCIAL_FILE, 'utf-8')) as Partial<SocialStore>;
      if (Array.isArray(parsed.posts) && Array.isArray(parsed.stories)) {
        const seed = createSeedSocialStore();
        socialMemory = {
          users: Array.isArray(parsed.users) && parsed.users.length > 0 ? parsed.users : seed.users,
          posts: parsed.posts.slice(0, 80),
          stories: parsed.stories.slice(0, 40),
          notifications: Array.isArray(parsed.notifications) ? parsed.notifications.slice(0, 120) : [],
          dms: Array.isArray(parsed.dms) ? parsed.dms.slice(-150) : seed.dms,
        };
        return socialMemory;
      }
    }
  } catch {
    // fall back to seed
  }
  socialMemory = createSeedSocialStore();
  return socialMemory;
}

export function saveSocialStore(store: SocialStore): void {
  socialMemory = {
    users: store.users.slice(0, 200),
    posts: store.posts.slice(0, 80),
    stories: store.stories.slice(0, 40),
    notifications: store.notifications.slice(0, 120),
    dms: store.dms.slice(-150),
  };
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(SOCIAL_FILE, JSON.stringify(socialMemory, null, 2), 'utf-8');
  } catch {
    // ignore read-only disk errors on Vercel
  }
}

export function buildPublicSocialSnapshot(store: SocialStore, viewer?: string) {
  const cleanViewer = viewer ? sanitizeUsername(viewer) : '';
  return {
    users: store.users.map(toPublicUser),
    posts: store.posts,
    stories: store.stories,
    notifications: cleanViewer
      ? store.notifications.filter((n) => n.recipient === cleanViewer)
      : [],
    dms: cleanViewer
      ? store.dms.filter(
          (d) => d.threadKey === 'group:all' || d.from === cleanViewer || d.to === cleanViewer
        )
      : store.dms.filter((d) => d.threadKey === 'group:all'),
  };
}
