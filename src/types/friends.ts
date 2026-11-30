import type { Song, QueueItem } from './index';

export type InvitationWorkflowState =
  | 'INVITED'
  | 'REQUEST_PENDING'
  | 'APPROVED'
  | 'JOINING'
  | 'JOINED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'ROOM_FULL'
  | 'FAILED';

export interface RoomParticipant {
  id: string;
  displayName: string;
  email: string;
  photoURL?: string;
  role: 'host' | 'listener';
  joinedAt: number;
  lastHeartbeat: number;
  playbackState?: 'idle' | 'buffering' | 'playing' | 'paused' | 'failed';
  serverHeartbeat?: unknown; // Firestore server timestamp (used for clock-offset estimation)
  /** Host has allowed this member to control playback (only the host can set this). */
  canControl?: boolean;
  /** This member has asked the host for control (set by the member themselves). */
  wantsControl?: boolean;
}

/** An action a co-controller asks the host's player to perform. */
export type RoomControlAction =
  | 'PLAY_SONG'
  | 'PLAY_LIST'
  | 'PAUSE'
  | 'RESUME'
  | 'NEXT'
  | 'PREVIOUS'
  | 'SEEK'
  | 'ADD_TO_QUEUE'
  | 'PLAY_NEXT'
  | 'JUMP';

export interface RoomControlCommand {
  id: string;
  by: string; // uid of the member who sent it
  byName: string;
  action: RoomControlAction;
  song?: Song;
  songs?: Song[];
  index?: number;
  itemId?: string; // queue item id for JUMP
  position?: number;
  /** Sender's estimate of the server clock (ms) at the moment of the tap, so the host can
   *  make up for the time the command spent travelling. */
  serverAt?: number;
  /** SEEK sent automatically by a member's phone once the song it started is sounding:
   *  the host (and everyone) lines up with that phone. */
  align?: boolean;
  /** Song the align refers to */
  trackId?: string;
  createdAt: number;
}

export interface ListeningRoom {
  id: string;
  name: string;
  hostId: string;
  hostName: string;
  hostPhotoURL?: string;
  status: 'active' | 'ended';
  currentTrack: Song | null;
  playbackState: 'playing' | 'paused';
  basePosition: number; // authoritative position in seconds
  baseTimestamp: number; // ms timestamp (host clock) when basePosition was authoritative
  baseServerTime?: unknown; // Firestore server timestamp of the same moment (clock-skew free)
  stateVersion: number;
  queue: QueueItem[];
  queueIndex: number;
  participants: Record<string, RoomParticipant>;
  memberUids?: string[];
  trackId?: string;
  providerId?: string;
  trackTitle?: string;
  artistName?: string;
  albumId?: string;
  shuffleEnabled?: boolean;
  repeatMode?: 'off' | 'all' | 'one';
  lastCommandId?: string;
  maxCapacity?: number; // Default 10
  /** Latest command from a co-controller; the host's device executes it and broadcasts the result. */
  controlCommand?: RoomControlCommand | null;
  /** 4-digit code friends can type to join straight away (host's phone lets them in) */
  joinCode?: string;
  /** The host gave the room their own name */
  customName?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface RoomInvitation {
  id: string; // unique inviteToken
  roomId: string;
  hostId: string;
  hostName: string;
  hostEmail: string;
  roomTitle: string;
  status: 'active' | 'revoked' | 'expired';
  createdAt: number;
  expiresAt: number;
  /** This "invitation" is a 4-digit room code (document id code_1234) */
  isCode?: boolean;
}

export interface RoomJoinRequest {
  id: string; // `${roomId}_${userId}`
  roomId: string;
  /** Set when the guest typed the room code: the host's phone admits them without asking */
  joinCode?: string;
  inviteToken: string;
  hostId: string;
  userId: string;
  userDisplayName: string;
  userEmail: string;
  userPhotoURL?: string;
  status: 'pending' | 'accepted' | 'rejected';
  createdAt: number;
  updatedAt: number;
}

export interface Friendship {
  id: string; // sorted `userA_userB`
  users: [string, string];
  userA: {
    id: string;
    displayName: string;
    email: string;
    photoURL?: string;
  };
  userB: {
    id: string;
    displayName: string;
    email: string;
    photoURL?: string;
  };
  status: 'accepted' | 'blocked';
  createdAt: number;
  updatedAt: number;
}

export interface FriendRequest {
  id: string; // `${fromId}_${toEmail}`
  fromId: string;
  fromName: string;
  fromEmail: string;
  fromPhotoURL?: string;
  toEmail: string; // always lowercased
  status: 'pending' | 'accepted' | 'declined';
  createdAt: number;
  updatedAt: number;
}

export interface RoomMessage {
  id: string;
  roomId: string;
  userId: string;
  displayName: string;
  photoURL?: string;
  type: 'text' | 'reaction';
  text: string; // message text, or the emoji for reactions
  createdAt: number;
}
